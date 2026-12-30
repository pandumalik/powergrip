use std::net::IpAddr;
use std::sync::LazyLock;

use axum::{
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post, put},
    Json, Router,
};
use regex::Regex;
use sqlx::PgPool;
use uuid::Uuid;

use crate::auth::{CurrentUser, ADMIN, ADMIN_MANAGER};
use crate::error::AppError;
use crate::models::{MonitorServerDto, MonitorServiceDto, MonitorSettings, MonitorState};
use crate::services::monitoring;
use crate::services::telegram::{self, Purpose};
use crate::state::AppState;

// The last label starts with a letter, so a mistyped IP such as 10.0.0.999 is not taken for a hostname.
static HOSTNAME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^([a-z0-9-]+\.)*[a-z][a-z0-9-]*$").expect("valid hostname regex")
});

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/monitoring", get(get_state))
        .route("/monitoring/check", post(check_now))
        .route("/monitoring/settings", put(update_settings))
        .route("/monitoring/servers", post(create_server))
        .route(
            "/monitoring/servers/:id",
            put(update_server).delete(delete_server),
        )
        .route("/monitoring/servers/:id/services", post(create_service))
        .route(
            "/monitoring/services/:id",
            put(update_service).delete(delete_service),
        )
}

async fn load_state(state: &AppState) -> Result<Json<MonitorState>, AppError> {
    Ok(Json(MonitorState {
        servers: monitoring::load_servers(&state.pool).await?,
        settings: monitoring::load_settings(&state.pool).await?,
        alerts_available: telegram::load_bots(state)
            .await?
            .token(Purpose::Monitoring)
            .is_some()
            && !telegram::alert_recipients(&state.pool, &state.config)
                .await?
                .is_empty(),
    }))
}

async fn get_state(
    State(state): State<AppState>,
    _user: CurrentUser,
) -> Result<Json<MonitorState>, AppError> {
    load_state(&state).await
}

async fn check_now(
    State(state): State<AppState>,
    user: CurrentUser,
) -> Result<Json<MonitorState>, AppError> {
    user.require(ADMIN_MANAGER)?;
    monitoring::check_all(&state.pool, None).await?;
    load_state(&state).await
}

async fn update_settings(
    State(state): State<AppState>,
    user: CurrentUser,
    Json(dto): Json<MonitorSettings>,
) -> Result<Json<MonitorState>, AppError> {
    user.require(ADMIN_MANAGER)?;
    if !(5..=3600).contains(&dto.interval_seconds) || !(1..=30).contains(&dto.timeout_seconds) {
        return Err(AppError::BadRequest(
            "Interval must be 5-3600 seconds and timeout 1-30 seconds.".into(),
        ));
    }
    // Alerts are only turned on once a test message arrives.
    if dto.alerts_enabled && !monitoring::load_settings(&state.pool).await?.alerts_enabled {
        monitoring::send_alert(&state, "PowerGrip monitoring alerts are on.")
            .await
            .map_err(|e| match e {
                AppError::BadRequest(e) | AppError::ServiceUnavailable(e) => AppError::BadRequest(
                    format!("Alerts not enabled, the test message failed: {e}"),
                ),
                e => e,
            })?;
    }
    sqlx::query("UPDATE monitor_settings SET interval_seconds = $1, timeout_seconds = $2, alerts_enabled = $3")
        .bind(dto.interval_seconds)
        .bind(dto.timeout_seconds)
        .bind(dto.alerts_enabled)
        .execute(&state.pool)
        .await?;
    load_state(&state).await
}

fn clean_name(name: &str) -> Result<String, AppError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 100 || name.chars().any(char::is_control) {
        return Err(AppError::BadRequest(
            "Enter a name of up to 100 characters.".into(),
        ));
    }
    Ok(name.to_string())
}

fn clean_host(host: &str) -> Result<String, AppError> {
    let host = host.trim().to_lowercase();
    if let Ok(ip) = host.parse::<IpAddr>() {
        return Ok(ip.to_string());
    }
    if host.len() > 253 || !HOSTNAME.is_match(&host) {
        return Err(AppError::BadRequest(
            "Enter a valid IP address or hostname, such as 10.0.0.12.".into(),
        ));
    }
    Ok(host)
}

fn clean_service(mut dto: MonitorServiceDto) -> Result<MonitorServiceDto, AppError> {
    dto.name = clean_name(&dto.name)?;
    if !(1..=65535).contains(&dto.port) {
        return Err(AppError::BadRequest(
            "Port must be between 1 and 65535.".into(),
        ));
    }
    dto.path = dto.path.trim().to_string();
    if dto.https && dto.path.is_empty() {
        dto.path = "/".into();
    }
    if !dto.path.is_empty() && !dto.path.starts_with('/') {
        return Err(AppError::BadRequest(
            "Health path must start with /.".into(),
        ));
    }
    Ok(dto)
}

/// Replaces the raw unique-constraint text with a message people can act on.
fn on_duplicate(message: &str) -> impl FnOnce(sqlx::Error) -> AppError + '_ {
    move |e| match &e {
        sqlx::Error::Database(db) if db.is_unique_violation() => {
            AppError::Conflict(message.to_string())
        }
        _ => e.into(),
    }
}

const DUPLICATE_HOST: &str = "This address is already registered.";
const DUPLICATE_SERVICE: &str = "This port and path are already registered on this server.";

fn server_not_found() -> AppError {
    AppError::NotFound("Server not found. It may have been removed already.".into())
}

fn service_not_found() -> AppError {
    AppError::NotFound("Service not found. It may have been removed already.".into())
}

async fn create_server(
    State(state): State<AppState>,
    user: CurrentUser,
    Json(dto): Json<MonitorServerDto>,
) -> Result<(StatusCode, Json<MonitorState>), AppError> {
    user.require(ADMIN_MANAGER)?;
    sqlx::query("INSERT INTO monitor_servers (name, host) VALUES ($1, $2)")
        .bind(clean_name(&dto.name)?)
        .bind(clean_host(&dto.host)?)
        .execute(&state.pool)
        .await
        .map_err(on_duplicate(DUPLICATE_HOST))?;
    Ok((StatusCode::CREATED, load_state(&state).await?))
}

async fn update_server(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<MonitorServerDto>,
) -> Result<Json<MonitorState>, AppError> {
    user.require(ADMIN_MANAGER)?;
    let (name, host) = (clean_name(&dto.name)?, clean_host(&dto.host)?);
    let mut tx = state.pool.begin().await?;
    let old_host: String =
        sqlx::query_scalar("SELECT host FROM monitor_servers WHERE id = $1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(server_not_found)?;
    sqlx::query("UPDATE monitor_servers SET name = $2, host = $3 WHERE id = $1")
        .bind(id)
        .bind(name)
        .bind(&host)
        .execute(&mut *tx)
        .await
        .map_err(on_duplicate(DUPLICATE_HOST))?;
    if host != old_host {
        // The results described the old address.
        sqlx::query(
            "UPDATE monitor_services SET up = NULL, detail = '', warning = '', latency_ms = NULL, checked_at = NULL
             WHERE server_id = $1",
        )
        .bind(id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    if host != old_host {
        monitoring::check_all(&state.pool, Some(id)).await?;
    }
    load_state(&state).await
}

async fn delete_server(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    user.require(ADMIN)?;
    let res = sqlx::query("DELETE FROM monitor_servers WHERE id = $1")
        .bind(id)
        .execute(&pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(server_not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Only services that are up can be registered, which catches a wrong port or path early.
async fn require_up(
    pool: &PgPool,
    host: &str,
    dto: &MonitorServiceDto,
) -> Result<monitoring::CheckResult, AppError> {
    let result = monitoring::check_new(pool, host, dto).await?;
    if !result.up {
        return Err(AppError::BadRequest(format!(
            "Health check failed, service not saved: {}",
            result.detail
        )));
    }
    Ok(result)
}

async fn create_service(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(server_id): Path<Uuid>,
    Json(dto): Json<MonitorServiceDto>,
) -> Result<(StatusCode, Json<MonitorState>), AppError> {
    user.require(ADMIN_MANAGER)?;
    let dto = clean_service(dto)?;
    let host: String = sqlx::query_scalar("SELECT host FROM monitor_servers WHERE id = $1")
        .bind(server_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(server_not_found)?;
    let result = require_up(&state.pool, &host, &dto).await?;
    sqlx::query(
        "INSERT INTO monitor_services (server_id, name, port, path, https, up, detail, warning, latency_ms, checked_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
    )
    .bind(server_id)
    .bind(dto.name)
    .bind(dto.port)
    .bind(dto.path)
    .bind(dto.https)
    .bind(result.up)
    .bind(result.detail)
    .bind(result.warning)
    .bind(result.latency_ms)
    .bind(result.checked_at)
    .execute(&state.pool)
    .await
    .map_err(on_duplicate(DUPLICATE_SERVICE))?;
    Ok((StatusCode::CREATED, load_state(&state).await?))
}

async fn update_service(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<MonitorServiceDto>,
) -> Result<Json<MonitorState>, AppError> {
    user.require(ADMIN_MANAGER)?;
    let dto = clean_service(dto)?;
    let (host, port, path, https): (String, i32, String, bool) = sqlx::query_as(
        "SELECT v.host, s.port, s.path, s.https
         FROM monitor_services s JOIN monitor_servers v ON v.id = s.server_id WHERE s.id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(service_not_found)?;

    // A service that is down can still be renamed: only a new target has to pass the check.
    let updated = if (dto.port, &dto.path, dto.https) == (port, &path, https) {
        sqlx::query("UPDATE monitor_services SET name = $2 WHERE id = $1")
            .bind(id)
            .bind(dto.name)
            .execute(&state.pool)
            .await?
    } else {
        let result = require_up(&state.pool, &host, &dto).await?;
        sqlx::query(
            "UPDATE monitor_services SET name = $2, port = $3, path = $4, https = $5,
             up = $6, detail = $7, warning = $8, latency_ms = $9, checked_at = $10 WHERE id = $1",
        )
        .bind(id)
        .bind(dto.name)
        .bind(dto.port)
        .bind(dto.path)
        .bind(dto.https)
        .bind(result.up)
        .bind(result.detail)
        .bind(result.warning)
        .bind(result.latency_ms)
        .bind(result.checked_at)
        .execute(&state.pool)
        .await
        .map_err(on_duplicate(DUPLICATE_SERVICE))?
    };
    if updated.rows_affected() == 0 {
        return Err(service_not_found());
    }
    load_state(&state).await
}

async fn delete_service(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    user.require(ADMIN)?;
    let res = sqlx::query("DELETE FROM monitor_services WHERE id = $1")
        .bind(id)
        .execute(&pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(service_not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_hosts() {
        assert_eq!(clean_host(" 10.0.0.12 ").unwrap(), "10.0.0.12");
        assert_eq!(clean_host("API.Internal").unwrap(), "api.internal");
        assert_eq!(clean_host("0:0:0:0:0:0:0:1").unwrap(), "::1");
        for bad in [
            "",
            "10.0.0.999",
            "http://host",
            "host/path",
            "user@host",
            "a b",
        ] {
            assert!(clean_host(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn validates_services() {
        let dto = |port, path: &str, https| MonitorServiceDto {
            name: " api ".into(),
            port,
            path: path.into(),
            https,
        };
        assert_eq!(clean_service(dto(443, "", true)).unwrap().path, "/");
        assert_eq!(clean_service(dto(5432, "", false)).unwrap().name, "api");
        assert!(clean_service(dto(0, "", false)).is_err());
        assert!(clean_service(dto(65536, "", false)).is_err());
        assert!(clean_service(dto(80, "health", false)).is_err());
    }
}
