//! PulseOps: checks whether deployed services are up and announces changes on Telegram.

use std::collections::HashMap;
use std::error::Error;
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use chrono::{DateTime, NaiveDateTime, Utc};
use reqwest::tls::TlsInfo;
use sqlx::PgPool;
use teloxide::prelude::*;
use tokio::net::TcpStream;
use tokio::task::{JoinHandle, JoinSet};
use uuid::Uuid;

use crate::config::AppConfig;
use crate::models::{MonitorServer, MonitorService, MonitorServiceDto, MonitorSettings};
use crate::state::AppState;

/// Shortest allowed interval; the loop wakes this often to see whether a check is due.
const TICK: Duration = Duration::from_secs(5);
const CERT_WARNING_DAYS: i64 = 14;
/// Telegram rejects messages over 4096 characters.
const MAX_MESSAGE_CHARS: usize = 4000;

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        // Servers are registered by IP, which certificates rarely name, so only the expiry is checked.
        .danger_accept_invalid_certs(true)
        .tls_info(true)
        .redirect(reqwest::redirect::Policy::none())
        .pool_max_idle_per_host(0)
        .no_proxy()
        .build()
        .expect("static HTTP client configuration is valid")
});

#[derive(Debug, Clone)]
pub struct CheckResult {
    pub up: bool,
    pub detail: String,
    pub warning: String,
    pub latency_ms: i32,
    pub checked_at: DateTime<Utc>,
}

pub async fn check(
    host: &str,
    port: i32,
    path: &str,
    https: bool,
    timeout: Duration,
) -> CheckResult {
    let checked_at = Utc::now();
    let started = Instant::now();
    let outcome = if path.is_empty() && !https {
        check_tcp(host, port, timeout).await
    } else {
        check_http(host, port, path, https, timeout, checked_at).await
    };
    let latency_ms = started.elapsed().as_millis() as i32;
    let (up, detail, warning) = match outcome {
        Ok((detail, warning)) => (true, detail, warning),
        Err(detail) => (false, detail, String::new()),
    };
    CheckResult {
        up,
        detail,
        warning,
        latency_ms,
        checked_at,
    }
}

async fn check_tcp(host: &str, port: i32, timeout: Duration) -> Result<(String, String), String> {
    let port = u16::try_from(port).map_err(|_| "Invalid port".to_string())?;
    match tokio::time::timeout(timeout, TcpStream::connect((host, port))).await {
        Ok(Ok(_)) => Ok(("Port open".into(), String::new())),
        Ok(Err(e)) => Err(e.to_string()),
        Err(_) => Err("Timed out".into()),
    }
}

async fn check_http(
    host: &str,
    port: i32,
    path: &str,
    https: bool,
    timeout: Duration,
    now: DateTime<Utc>,
) -> Result<(String, String), String> {
    let scheme = if https { "https" } else { "http" };
    let host = if host.contains(':') {
        format!("[{host}]")
    } else {
        host.to_string()
    };
    let resp = CLIENT
        .get(format!("{scheme}://{host}:{port}{path}"))
        .timeout(timeout)
        .send()
        .await
        .map_err(|e| reason(&e))?;

    let status = resp.status();
    let detail = format!("HTTP {}", status.as_u16());
    if !(status.is_success() || status.is_redirection()) {
        return Err(detail);
    }
    let expires = resp
        .extensions()
        .get::<TlsInfo>()
        .and_then(TlsInfo::peer_certificate)
        .and_then(certificate_expiry);
    match expires {
        Some(at) if at <= now => Err(format!("Certificate expired on {}", at.format("%Y-%m-%d"))),
        Some(at) if at - now < chrono::Duration::days(CERT_WARNING_DAYS) => Ok((
            detail,
            format!("Certificate expires on {}", at.format("%Y-%m-%d")),
        )),
        _ => Ok((detail, String::new())),
    }
}

/// The innermost error, without reqwest's "error sending request for url" prefixes.
fn reason(err: &reqwest::Error) -> String {
    if err.is_timeout() {
        return "Timed out".into();
    }
    let mut inner: &dyn Error = err;
    while let Some(next) = inner.source() {
        inner = next;
    }
    inner.to_string()
}

/// Splits one DER element into (tag, content, rest).
fn der_element(input: &[u8]) -> Option<(u8, &[u8], &[u8])> {
    let (&tag, rest) = input.split_first()?;
    let (&first, mut rest) = rest.split_first()?;
    let mut len = usize::from(first);
    if first & 0x80 != 0 {
        let count = usize::from(first & 0x7f);
        if count == 0 || count > 4 {
            return None;
        }
        len = rest
            .get(..count)?
            .iter()
            .fold(0, |n, b| (n << 8) | usize::from(*b));
        rest = &rest[count..];
    }
    Some((tag, rest.get(..len)?, &rest[len..]))
}

/// Reads `notAfter` from an X.509 certificate in DER form.
fn certificate_expiry(der: &[u8]) -> Option<DateTime<Utc>> {
    let (_, certificate, _) = der_element(der)?;
    let (_, mut fields, _) = der_element(certificate)?;
    // [0] version is optional; then serial, signature algorithm and issuer precede the validity.
    if fields.first() == Some(&0xa0) {
        fields = der_element(fields)?.2;
    }
    for _ in 0..3 {
        fields = der_element(fields)?.2;
    }
    let (_, validity, _) = der_element(fields)?;
    let (tag, not_after, _) = der_element(der_element(validity)?.2)?;
    let text = std::str::from_utf8(not_after).ok()?;
    let full = match tag {
        // UTCTime has a two-digit year; RFC 5280 puts 50-99 in the 1900s.
        0x17 => format!("{}{text}", if text.get(..2)? < "50" { "20" } else { "19" }),
        _ => text.to_string(),
    };
    NaiveDateTime::parse_from_str(&full, "%Y%m%d%H%M%SZ")
        .ok()
        .map(|t| t.and_utc())
}

pub async fn load_settings(pool: &PgPool) -> Result<MonitorSettings, sqlx::Error> {
    sqlx::query_as("SELECT interval_seconds, timeout_seconds, alerts_enabled FROM monitor_settings")
        .fetch_one(pool)
        .await
}

pub async fn load_servers(pool: &PgPool) -> Result<Vec<MonitorServer>, sqlx::Error> {
    let mut servers: Vec<MonitorServer> =
        sqlx::query_as("SELECT id, name, host FROM monitor_servers ORDER BY name, host")
            .fetch_all(pool)
            .await?;
    let services: Vec<MonitorService> = sqlx::query_as(
        "SELECT id, server_id, name, port, path, https, up, detail, warning, latency_ms, checked_at
         FROM monitor_services ORDER BY name, port",
    )
    .fetch_all(pool)
    .await?;
    for service in services {
        if let Some(server) = servers.iter_mut().find(|s| s.id == service.server_id) {
            server.services.push(service);
        }
    }
    Ok(servers)
}

/// Checks the services of every server, or of one, at the same time and stores the results.
pub async fn check_all(pool: &PgPool, only_server: Option<Uuid>) -> Result<(), sqlx::Error> {
    let timeout = Duration::from_secs(load_settings(pool).await?.timeout_seconds as u64);
    let mut tasks = JoinSet::new();
    for server in load_servers(pool).await? {
        if only_server.is_some_and(|id| id != server.id) {
            continue;
        }
        for s in server.services {
            let (pool, host) = (pool.clone(), server.host.clone());
            tasks.spawn(async move {
                let result = check(&host, s.port, &s.path, s.https, timeout).await;
                // Drops the result if the service or its server was edited during the check.
                sqlx::query(
                    "UPDATE monitor_services s
                     SET up = $1, detail = $2, warning = $3, latency_ms = $4, checked_at = $5
                     FROM monitor_servers v
                     WHERE s.id = $6 AND v.id = s.server_id AND v.host = $7
                       AND s.port = $8 AND s.path = $9 AND s.https = $10",
                )
                .bind(result.up)
                .bind(result.detail)
                .bind(result.warning)
                .bind(result.latency_ms)
                .bind(result.checked_at)
                .bind(s.id)
                .bind(host)
                .bind(s.port)
                .bind(s.path)
                .bind(s.https)
                .execute(&pool)
                .await
            });
        }
    }
    while let Some(done) = tasks.join_next().await {
        match done {
            Ok(saved) => {
                saved?;
            }
            Err(e) => tracing::error!("Service check task failed: {}", e),
        }
    }
    Ok(())
}

pub async fn check_new(
    pool: &PgPool,
    host: &str,
    dto: &MonitorServiceDto,
) -> Result<CheckResult, sqlx::Error> {
    let timeout = Duration::from_secs(load_settings(pool).await?.timeout_seconds as u64);
    Ok(check(host, dto.port, &dto.path, dto.https, timeout).await)
}

/// What alerting remembers about one service between scheduled checks.
#[derive(Debug, Clone, Default, PartialEq)]
struct Incident {
    fails: u32,
    since: Option<DateTime<Utc>>,
    /// A "down" message was sent and no recovery yet.
    alerted: bool,
    /// The certificate warning already sent.
    warned: String,
}

impl Incident {
    /// Returns the state after a check and the news to announce, if any.
    fn next(
        &self,
        up: bool,
        detail: &str,
        warning: &str,
        at: DateTime<Utc>,
    ) -> (Incident, Option<String>) {
        let mut now = self.clone();
        if !up {
            now.fails += 1;
            if now.fails == 1 {
                now.since = Some(at);
            }
            // One failed check is often just a restart during a deployment.
            if now.fails >= 2 && !now.alerted {
                now.alerted = true;
                return (now, Some(format!("is down: {detail}")));
            }
            return (now, None);
        }
        now.fails = 0;
        if now.alerted {
            now.alerted = false;
            let seconds = now.since.map_or(0, |since| (at - since).num_seconds());
            let down_for = if seconds < 60 {
                format!("{seconds}s")
            } else {
                super::timesheet_parser::format_minutes(seconds / 60)
            };
            return (now, Some(format!("is back up after {down_for}")));
        }
        if now.warned != warning {
            now.warned = warning.to_string();
            if !warning.is_empty() {
                return (now, Some(format!("needs a new certificate: {warning}")));
            }
        }
        (now, None)
    }
}

/// Sends `text` to every TimeBot admin. Succeeds if at least one receives it.
pub async fn send_alert(config: &AppConfig, text: &str) -> Result<(), String> {
    let token = config
        .timebot_telegram_token
        .as_deref()
        .ok_or("TIMEBOT_TELEGRAM_TOKEN is not set")?;
    let bot = Bot::new(token);
    let text: String = text.chars().take(MAX_MESSAGE_CHARS).collect();
    let mut last_error = "TIMEBOT_ADMIN_CHAT_IDS is empty".to_string();
    let mut delivered = false;
    for &chat_id in &config.timebot_admin_chat_ids {
        match bot.send_message(ChatId(chat_id), &text).await {
            Ok(_) => delivered = true,
            Err(e) => {
                tracing::warn!(chat_id, error = %e, "Failed to send monitoring alert");
                last_error = e.to_string();
            }
        }
    }
    if delivered {
        Ok(())
    } else {
        Err(last_error)
    }
}

/// Announces changes since the previous scheduled check in one message.
async fn announce(
    state: &AppState,
    seen: &HashMap<Uuid, Incident>,
) -> Result<HashMap<Uuid, Incident>, sqlx::Error> {
    let mut now = HashMap::new();
    let mut lines = Vec::new();
    let mut announced = Vec::new();
    for server in load_servers(&state.pool).await? {
        for s in server.services {
            let before = seen.get(&s.id).cloned().unwrap_or_default();
            let (Some(up), Some(at)) = (s.up, s.checked_at) else {
                now.insert(s.id, before);
                continue;
            };
            let (after, news) = before.next(up, &s.detail, &s.warning, at);
            now.insert(s.id, after);
            if let Some(news) = news {
                lines.push(format!(
                    "{} {news}\n{} ({}:{})",
                    s.name, server.name, server.host, s.port
                ));
                announced.push(s.id);
            }
        }
    }
    if !lines.is_empty()
        && send_alert(&state.config, &lines.join("\n\n"))
            .await
            .is_err()
    {
        // Not delivered: announce again after the next check.
        for id in announced {
            let before = seen.get(&id).cloned().unwrap_or_default();
            if let Some(incident) = now.get_mut(&id) {
                incident.alerted = before.alerted;
                incident.warned = before.warned;
            }
        }
    }
    Ok(now)
}

/// Runs the scheduled checks until the returned task is aborted.
pub fn spawn_monitor(state: AppState) -> JoinHandle<()> {
    tokio::spawn(async move {
        // shortcut: kept in memory, so services still down are announced again after a restart.
        let mut seen = HashMap::new();
        let mut last: Option<Instant> = None;
        let mut tick = tokio::time::interval(TICK);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tick.tick().await;
            let run = async {
                let settings = load_settings(&state.pool).await?;
                // The margin keeps timer jitter from pushing a due check to the next tick.
                let interval = Duration::from_secs(settings.interval_seconds as u64)
                    - Duration::from_millis(500);
                if last.is_some_and(|t| t.elapsed() < interval) {
                    return Ok(());
                }
                last = Some(Instant::now());
                check_all(&state.pool, None).await?;
                seen = if settings.alerts_enabled {
                    announce(&state, &seen).await?
                } else {
                    HashMap::new()
                };
                Ok::<_, sqlx::Error>(())
            };
            if let Err(e) = run.await {
                tracing::error!("Scheduled service check failed: {}", e);
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const SECOND: Duration = Duration::from_secs(2);

    #[test]
    fn announces_only_confirmed_changes() {
        let t0 = Utc::now();
        let (one, news) = Incident::default().next(false, "Timed out", "", t0);
        assert_eq!(news, None, "a single failure is not announced");
        let (two, news) = one.next(false, "Timed out", "", t0 + chrono::Duration::seconds(30));
        assert_eq!(news.as_deref(), Some("is down: Timed out"));
        let (three, news) = two.next(false, "Timed out", "", t0 + chrono::Duration::seconds(60));
        assert_eq!(news, None, "down is announced once");
        let (up, news) = three.next(true, "HTTP 200", "", t0 + chrono::Duration::seconds(45));
        assert_eq!(news.as_deref(), Some("is back up after 45s"));

        let (warned, news) = up.next(true, "HTTP 200", "Certificate expires on 2027-01-01", t0);
        assert!(news.unwrap().contains("needs a new certificate"));
        assert_eq!(
            warned
                .next(true, "HTTP 200", "Certificate expires on 2027-01-01", t0)
                .1,
            None
        );
    }

    #[test]
    fn reads_certificate_expiry_and_rejects_garbage() {
        let der = base64::engine::general_purpose::STANDARD
            .decode(TEST_CERT)
            .unwrap();
        assert_eq!(
            certificate_expiry(&der)
                .unwrap()
                .format("%Y-%m-%d")
                .to_string(),
            TEST_CERT_EXPIRY
        );
        for cut in 0..der.len().min(200) {
            let _ = certificate_expiry(&der[..cut]);
        }
        assert_eq!(
            certificate_expiry(&[0x30, 0x84, 0xff, 0xff, 0xff, 0xff]),
            None
        );
    }

    #[tokio::test]
    async fn checks_tcp_and_http() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = i32::from(listener.local_addr().unwrap().port());
        let server = tokio::spawn(async move {
            loop {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut buf = [0; 1024];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let status = if buf[..n].starts_with(b"GET /health ") {
                    "302 Found"
                } else {
                    "500 Oops"
                };
                let reply =
                    format!("HTTP/1.1 {status}\r\nLocation: /\r\nContent-Length: 0\r\n\r\n");
                let _ = socket.write_all(reply.as_bytes()).await;
            }
        });

        let tcp = check("127.0.0.1", port, "", false, SECOND).await;
        assert!(tcp.up && tcp.detail == "Port open", "{tcp:?}");
        let redirect = check("127.0.0.1", port, "/health", false, SECOND).await;
        assert!(redirect.up && redirect.detail == "HTTP 302", "{redirect:?}");
        let error = check("127.0.0.1", port, "/", false, SECOND).await;
        assert!(!error.up && error.detail == "HTTP 500", "{error:?}");

        server.abort();
        let _ = server.await;
        assert!(!check("127.0.0.1", port, "", false, SECOND).await.up);
    }

    /// Self-signed, public part only.
    const TEST_CERT: &str = "MIIBbTCCAROgAwIBAgIUJ9q5zy97jnZQKeur2/aJhxM5VOEwCgYIKoZIzj0EAwIwDDEKMAgGA1UEAwwBdDAeFw0yNjAxMDEwMDAwMDBaFw0zMDA2MTUxMjAwMDBaMAwxCjAIBgNVBAMMAXQwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQJVp42qsO7m39taBQ+K98vwxoVxACZ042lL55oeAIa6ck+TExuL0XtU0gZKrrVjd9Tt3Jqu+Tzog1MaOj6WVS4o1MwUTAdBgNVHQ4EFgQUvduabhI26NhTd3Kcnu1pNL1mHsEwHwYDVR0jBBgwFoAUvduabhI26NhTd3Kcnu1pNL1mHsEwDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNIADBFAiEAqBTsMTNzUzVZnWFu3VsR2aoVLuTOxZm0/xIRqQpzoN8CICj3yR4Gf7uxwMSxgvHp3So+ks9maRsc9VzlmW6x3UZm";
    const TEST_CERT_EXPIRY: &str = "2030-06-15";
}
