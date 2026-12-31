//! Background maintenance: grant expiry, the Keycloak sync and scheduled cloud-credential scans.

use std::time::Duration;

use sqlx::{PgPool, Row};
use tokio::sync::watch;
use tokio::task::JoinHandle;
use tokio::time::MissedTickBehavior;
use uuid::Uuid;

use crate::crypto::CredentialCipher;
use crate::routes::cloud_credential_routes::scan_credential_internal;
use crate::services::directory_sync;
use crate::state::AppState;

const TICK: Duration = Duration::from_secs(60);
const MAX_INTERVAL_DAYS: i64 = 365;

pub fn spawn_background_jobs(
    state: AppState,
    mut shutdown_rx: watch::Receiver<bool>,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        // A crash mid-scan would otherwise leave credentials stuck in SCANNING forever.
        if let Err(e) = sqlx::query(
            "UPDATE cloud_credentials SET scan_status = 'IDLE' WHERE scan_status = 'SCANNING'",
        )
        .execute(&state.pool)
        .await
        {
            tracing::warn!("Could not reset stale scan statuses: {}", e);
        }

        let mut interval = tokio::time::interval(TICK);
        interval.set_missed_tick_behavior(MissedTickBehavior::Skip);

        loop {
            tokio::select! {
                changed = shutdown_rx.changed() => {
                    if changed.is_err() || *shutdown_rx.borrow() {
                        tracing::info!("Stopping background maintenance loop...");
                        break;
                    }
                }
                _ = interval.tick() => {
                    if *shutdown_rx.borrow() {
                        break;
                    }
                    match expire_grants(&state.pool).await {
                        Ok(0) => {}
                        Ok(n) => tracing::info!("Expired {} access grant(s)", n),
                        Err(e) => tracing::error!("Grant expiry job failed: {}", e),
                    }
                    if *shutdown_rx.borrow() {
                        break;
                    }
                    if let Err(e) = directory_sync::run_if_due(&state).await {
                        tracing::error!("Scheduled Keycloak sync failed: {:?}", e);
                    }
                    if *shutdown_rx.borrow() {
                        break;
                    }
                    if let Err(e) = run_due_scans(&state, &shutdown_rx).await {
                        tracing::error!("Scheduled scan job failed: {}", e);
                    }
                }
            }
        }
    })
}

/// Moves ACTIVE grants past `valid_until` to EXPIRED and audits each one, atomically.
pub async fn expire_grants(pool: &PgPool) -> Result<u64, sqlx::Error> {
    let res = sqlx::query(
        r#"
        WITH expired AS (
            UPDATE access_grants
            SET status = 'EXPIRED'::access_status_enum, updated_at = CURRENT_TIMESTAMP
            WHERE status = 'ACTIVE' AND valid_until IS NOT NULL AND valid_until <= CURRENT_TIMESTAMP
            RETURNING id, employee_id, inventory_id, valid_until
        )
        INSERT INTO access_audit_logs (grant_id, employee_id, inventory_id, action, metadata)
        SELECT id, employee_id, inventory_id, 'ACCESS_EXPIRED', jsonb_build_object('validUntil', valid_until)
        FROM expired
        "#,
    )
    .execute(pool)
    .await?;
    Ok(res.rows_affected())
}

/// Parses the UI's interval values ("15m", "1h", "24h", "7d"); "OFF" or anything else disables scanning.
pub fn parse_scan_interval(raw: &str) -> Option<chrono::Duration> {
    let raw = raw.trim().to_ascii_lowercase();
    if !raw.is_ascii() || raw.len() < 2 {
        return None;
    }
    let (num, unit) = raw.split_at(raw.len() - 1);
    let n: i64 = num.parse().ok().filter(|n| *n > 0)?;
    let duration = match unit {
        "m" => chrono::Duration::try_minutes(n)?,
        "h" => chrono::Duration::try_hours(n)?,
        "d" => chrono::Duration::try_days(n)?,
        _ => return None,
    };
    if duration > chrono::Duration::days(MAX_INTERVAL_DAYS) {
        return None;
    }
    Some(duration)
}

async fn run_due_scans(
    state: &AppState,
    shutdown_rx: &watch::Receiver<bool>,
) -> Result<(), sqlx::Error> {
    let rows = sqlx::query(
        "SELECT id, auto_scan_interval, last_scanned_at FROM cloud_credentials WHERE is_active = 1 AND scan_status <> 'SCANNING'",
    )
    .fetch_all(&state.pool)
    .await?;

    let now = chrono::Utc::now();
    for row in rows {
        if *shutdown_rx.borrow() {
            break;
        }
        let interval: String = row.get("auto_scan_interval");
        let Some(every) = parse_scan_interval(&interval) else {
            continue;
        };
        let last: Option<chrono::DateTime<chrono::Utc>> = row.get("last_scanned_at");
        if last.is_some_and(|t| t + every > now) {
            continue;
        }
        let id: Uuid = row.get("id");
        match scan_credential_internal(state, id).await {
            Ok(r) => tracing::info!(
                "Scheduled scan of credential {} discovered {} resources",
                id,
                r.total_discovered
            ),
            Err(e) => tracing::warn!("Scheduled scan of credential {} failed: {:?}", id, e),
        }
    }
    Ok(())
}

/// Encrypts any credential rows still stored as plaintext (written before encryption existed).
pub async fn encrypt_legacy_credentials(
    pool: &PgPool,
    cipher: &CredentialCipher,
) -> Result<(), Box<dyn std::error::Error>> {
    let rows = sqlx::query("SELECT id, key_blob FROM cloud_credentials")
        .fetch_all(pool)
        .await?;
    let mut migrated = 0;
    for row in rows {
        let blob: serde_json::Value = row.get("key_blob");
        let is_empty = blob.as_object().is_some_and(|o| o.is_empty());
        if CredentialCipher::is_encrypted(&blob) || is_empty {
            continue;
        }
        let id: Uuid = row.get("id");
        sqlx::query("UPDATE cloud_credentials SET key_blob = $2 WHERE id = $1")
            .bind(id)
            .bind(cipher.encrypt(&blob)?)
            .execute(pool)
            .await?;
        migrated += 1;
    }
    if migrated > 0 {
        tracing::info!(
            "Encrypted {} legacy plaintext cloud credential(s)",
            migrated
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::parse_scan_interval;

    #[test]
    fn parses_ui_intervals() {
        assert_eq!(
            parse_scan_interval("15m"),
            Some(chrono::Duration::minutes(15))
        );
        assert_eq!(
            parse_scan_interval("24h"),
            Some(chrono::Duration::hours(24))
        );
        assert_eq!(parse_scan_interval("7d"), Some(chrono::Duration::days(7)));
        assert_eq!(
            parse_scan_interval(" 1H "),
            Some(chrono::Duration::hours(1))
        );
        assert_eq!(parse_scan_interval("OFF"), None);
        assert_eq!(parse_scan_interval(""), None);
        assert_eq!(parse_scan_interval("0h"), None);
        assert_eq!(parse_scan_interval("-5m"), None);
        assert_eq!(parse_scan_interval("99999999999999999d"), None);
        assert_eq!(parse_scan_interval("500d"), None);
        assert_eq!(parse_scan_interval("15µ"), None);
    }
}
