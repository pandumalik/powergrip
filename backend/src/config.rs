use std::path::PathBuf;
use std::str::FromStr;
use std::{env, fmt};

use chrono::{NaiveDate, Utc};
use chrono_tz::Tz;

const MIN_JWT_SECRET_LEN: usize = 32;
const MIN_SESSION_TTL_HOURS: i64 = 1;
const MAX_SESSION_TTL_HOURS: i64 = 24 * 30;

#[derive(Clone)]
pub struct AppConfig {
    pub port: u16,
    pub host: String,
    pub database_url: String,
    pub cors_origins: Vec<String>,
    pub jwt_secret: String,
    pub session_ttl_hours: i64,
    /// 32-byte AES-256-GCM key used to encrypt stored cloud credentials.
    pub credentials_key: [u8; 32],
    pub keycloak_url: String,
    pub keycloak_realm: String,
    pub keycloak_client_id: String,
    /// Keycloak address as browsers reach it; single sign-on is offered only when set.
    pub keycloak_public_url: Option<String>,
    /// Client ID and secret of the service account that reads users; sync is off when unset.
    pub keycloak_sync_client: Option<(String, String)>,
    /// OAuth client ID for Google sign-in; Google sign-in is disabled when unset.
    pub google_client_id: Option<String>,
    /// Email domains whose Google users are auto-registered as employees on first sign-in.
    pub google_allowed_domains: Vec<String>,
    /// Emails that are registered with the Admin role on first sign-in.
    pub bootstrap_admin_emails: Vec<String>,
    /// Fallback bot for every purpose without a bot chosen in Settings > Telegram.
    pub timebot_telegram_token: Option<String>,
    /// Bot API server; `None` is Telegram's own.
    pub telegram_api_url: Option<reqwest::Url>,
    /// Extra Telegram user IDs granted TimeBot admin commands, EOD recaps and monitoring alerts.
    pub timebot_admin_chat_ids: Vec<i64>,
    /// Optional Telegram group/channel ID for EOD Excel recaps (defaults to `timebot_admin_chat_ids`,
    /// then to the connected Admins and Managers).
    pub timebot_recap_chat_id: Option<i64>,
    /// IANA timezone for TimeBot weekday schedules and daily grouping (default: `Asia/Jakarta`).
    pub timebot_timezone: Tz,
    pub timebot_morning_cron: String,
    pub timebot_afternoon_cron: String,
    pub timebot_eod_recap_cron: String,
    pub timebot_export_dir: PathBuf,
}

impl fmt::Debug for AppConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AppConfig")
            .field("port", &self.port)
            .field("host", &self.host)
            .field("database_url", &"[REDACTED]")
            .field("cors_origins", &self.cors_origins)
            .field("jwt_secret", &"[REDACTED]")
            .field("session_ttl_hours", &self.session_ttl_hours)
            .field("credentials_key", &"[REDACTED]")
            .field("keycloak_url", &self.keycloak_url)
            .field("keycloak_realm", &self.keycloak_realm)
            .field("keycloak_client_id", &self.keycloak_client_id)
            .field("keycloak_public_url", &self.keycloak_public_url)
            .field(
                "keycloak_sync_client",
                &self.keycloak_sync_client.as_ref().map(|(id, _)| id),
            )
            .field("google_client_id", &self.google_client_id)
            .field("google_allowed_domains", &self.google_allowed_domains)
            .field("bootstrap_admin_emails", &self.bootstrap_admin_emails)
            .field(
                "timebot_telegram_token",
                &self.timebot_telegram_token.as_ref().map(|_| "[REDACTED]"),
            )
            .field("timebot_admin_chat_ids", &self.timebot_admin_chat_ids)
            .field("timebot_recap_chat_id", &self.timebot_recap_chat_id)
            .field("timebot_timezone", &self.timebot_timezone)
            .field("timebot_morning_cron", &self.timebot_morning_cron)
            .field("timebot_afternoon_cron", &self.timebot_afternoon_cron)
            .field("timebot_eod_recap_cron", &self.timebot_eod_recap_cron)
            .field("timebot_export_dir", &self.timebot_export_dir)
            .finish()
    }
}

fn list(name: &str) -> Vec<String> {
    env::var(name)
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .collect()
}

fn optional(name: &str) -> Option<String> {
    env::var(name)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn required(name: &str) -> Result<String, String> {
    env::var(name)
        .ok()
        .filter(|v| !v.trim().is_empty())
        .ok_or_else(|| {
            format!("Missing required environment variable {name} (see backend/.env.example)")
        })
}

pub fn validate_jwt_secret(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.len() < MIN_JWT_SECRET_LEN {
        return Err(format!(
            "JWT_SECRET must be at least {MIN_JWT_SECRET_LEN} non-whitespace characters"
        ));
    }
    Ok(trimmed.to_string())
}

pub fn parse_credentials_key(raw: &str) -> Result<[u8; 32], String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(raw.trim())
        .map_err(|_| "CREDENTIALS_ENCRYPTION_KEY must be base64".to_string())?;
    <[u8; 32]>::try_from(bytes.as_slice())
        .map_err(|_| "CREDENTIALS_ENCRYPTION_KEY must decode to exactly 32 bytes".to_string())
}

pub fn parse_session_ttl_hours(raw: Option<&str>) -> Result<i64, String> {
    let Some(raw) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(8);
    };
    let hours: i64 = raw
        .parse()
        .map_err(|_| "SESSION_TTL_HOURS must be an integer".to_string())?;
    if !(MIN_SESSION_TTL_HOURS..=MAX_SESSION_TTL_HOURS).contains(&hours) {
        return Err(format!(
            "SESSION_TTL_HOURS must be between {MIN_SESSION_TTL_HOURS} and {MAX_SESSION_TTL_HOURS}"
        ));
    }
    Ok(hours)
}

pub fn extract_db_display_host(database_url: &str) -> String {
    database_url
        .rsplit_once('@')
        .map(|(_, host)| host)
        .unwrap_or("localhost")
        .split('?')
        .next()
        .unwrap_or("localhost")
        .to_string()
}

impl AppConfig {
    pub fn from_env() -> Result<Self, String> {
        dotenvy::dotenv().ok();

        let port = env::var("PORT")
            .ok()
            .and_then(|p| p.parse::<u16>().ok())
            .unwrap_or(4000);

        let host = env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_string());

        let database_url = env::var("DATABASE_URL").unwrap_or_else(|_| {
            "postgresql://powergrip_user:powergrip_secure_password_2026@localhost:5432/powergrip_db"
                .to_string()
        });

        let mut cors_origins: Vec<String> = env::var("CORS_ORIGINS")
            .unwrap_or_else(|_| "http://localhost:5173".to_string())
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        cors_origins.dedup();

        let jwt_secret = validate_jwt_secret(&required("JWT_SECRET")?)?;
        let credentials_key = parse_credentials_key(&required("CREDENTIALS_ENCRYPTION_KEY")?)?;
        let session_ttl_hours =
            parse_session_ttl_hours(env::var("SESSION_TTL_HOURS").ok().as_deref())?;

        let timebot_telegram_token = env::var("TIMEBOT_TELEGRAM_TOKEN")
            .ok()
            .or_else(|| env::var("TELOXIDE_TOKEN").ok())
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());

        let telegram_api_url = env::var("TELOXIDE_API_URL")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .map(|v| v.trim().parse::<reqwest::Url>())
            .transpose()
            .map_err(|e| format!("Invalid TELOXIDE_API_URL: {e}"))?;

        let timebot_admin_chat_ids: Vec<i64> = env::var("TIMEBOT_ADMIN_CHAT_IDS")
            .unwrap_or_default()
            .split(',')
            .filter_map(|s| s.trim().parse::<i64>().ok())
            .collect();

        let timebot_recap_chat_id = env::var("TIMEBOT_RECAP_CHAT_ID")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .map(|s| {
                s.parse::<i64>()
                    .map_err(|_| "TIMEBOT_RECAP_CHAT_ID must be a valid integer".to_string())
            })
            .transpose()?;

        let tz_raw = env::var("TIMEBOT_TIMEZONE").unwrap_or_else(|_| "Asia/Jakarta".to_string());
        let timebot_timezone = Tz::from_str(tz_raw.trim()).map_err(|_| {
            format!("Invalid TIMEBOT_TIMEZONE '{tz_raw}'. Use an IANA name like Asia/Jakarta")
        })?;

        let timebot_morning_cron =
            env::var("TIMEBOT_MORNING_CRON").unwrap_or_else(|_| "0 30 11 * * Mon-Fri".to_string());
        let timebot_afternoon_cron = env::var("TIMEBOT_AFTERNOON_CRON")
            .unwrap_or_else(|_| "0 30 16 * * Mon-Fri".to_string());
        let timebot_eod_recap_cron =
            env::var("TIMEBOT_EOD_RECAP_CRON").unwrap_or_else(|_| "0 0 18 * * Mon-Fri".to_string());
        let timebot_export_dir =
            PathBuf::from(env::var("TIMEBOT_EXPORT_DIR").unwrap_or_else(|_| "exports".to_string()));

        let keycloak_sync_client =
            match (
                optional("KEYCLOAK_SYNC_CLIENT_ID"),
                optional("KEYCLOAK_SYNC_CLIENT_SECRET"),
            ) {
                (Some(id), Some(secret)) => Some((id, secret)),
                (None, None) => None,
                _ => return Err(
                    "Set both KEYCLOAK_SYNC_CLIENT_ID and KEYCLOAK_SYNC_CLIENT_SECRET, or neither"
                        .to_string(),
                ),
            };

        Ok(Self {
            port,
            host,
            database_url,
            cors_origins,
            jwt_secret,
            session_ttl_hours,
            credentials_key,
            keycloak_url: env::var("KEYCLOAK_URL")
                .unwrap_or_else(|_| "http://localhost:8080".to_string())
                .trim_end_matches('/')
                .to_string(),
            keycloak_realm: env::var("KEYCLOAK_REALM")
                .unwrap_or_else(|_| "powergrip-realm".to_string()),
            keycloak_client_id: env::var("KEYCLOAK_CLIENT_ID")
                .unwrap_or_else(|_| "powergrip-frontend".to_string()),
            keycloak_public_url: optional("KEYCLOAK_PUBLIC_URL")
                .map(|v| v.trim_end_matches('/').to_string()),
            keycloak_sync_client,
            google_client_id: env::var("GOOGLE_CLIENT_ID")
                .ok()
                .filter(|v| !v.trim().is_empty()),
            google_allowed_domains: list("GOOGLE_ALLOWED_DOMAINS"),
            bootstrap_admin_emails: list("BOOTSTRAP_ADMIN_EMAILS"),
            timebot_telegram_token,
            telegram_api_url,
            timebot_admin_chat_ids,
            timebot_recap_chat_id,
            timebot_timezone,
            timebot_morning_cron,
            timebot_afternoon_cron,
            timebot_eod_recap_cron,
            timebot_export_dir,
        })
    }

    pub fn keycloak_token_url(&self) -> String {
        format!(
            "{}/realms/{}/protocol/openid-connect/token",
            self.keycloak_url, self.keycloak_realm
        )
    }

    pub fn is_timebot_admin(&self, chat_id: i64) -> bool {
        self.timebot_admin_chat_ids.contains(&chat_id)
    }

    pub fn timebot_today(&self) -> NaiveDate {
        Utc::now()
            .with_timezone(&self.timebot_timezone)
            .date_naive()
    }

    pub fn timebot_recap_targets(&self) -> Vec<i64> {
        if let Some(id) = self.timebot_recap_chat_id {
            vec![id]
        } else {
            self.timebot_admin_chat_ids.clone()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;

    #[test]
    fn debug_redacts_secrets() {
        let cfg = AppConfig {
            port: 4000,
            host: "127.0.0.1".into(),
            database_url: "postgresql://user:super_secret_pw@db:5432/app".into(),
            cors_origins: vec!["http://localhost:5173".into()],
            jwt_secret: "0123456789abcdef0123456789abcdef".into(),
            session_ttl_hours: 8,
            credentials_key: [0xAB; 32],
            keycloak_url: "http://localhost:8080".into(),
            keycloak_realm: "powergrip-realm".into(),
            keycloak_client_id: "powergrip-frontend".into(),
            keycloak_public_url: None,
            keycloak_sync_client: Some(("sync".into(), "sync-secret-value".into())),
            google_client_id: None,
            google_allowed_domains: vec![],
            bootstrap_admin_emails: vec![],
            timebot_telegram_token: Some("123456:super_secret_bot_token".into()),
            telegram_api_url: None,
            timebot_admin_chat_ids: vec![],
            timebot_recap_chat_id: None,
            timebot_timezone: chrono_tz::Asia::Jakarta,
            timebot_morning_cron: "0 30 11 * * Mon-Fri".into(),
            timebot_afternoon_cron: "0 30 16 * * Mon-Fri".into(),
            timebot_eod_recap_cron: "0 0 18 * * Mon-Fri".into(),
            timebot_export_dir: PathBuf::from("exports"),
        };
        let rendered = format!("{cfg:?}");
        assert!(!rendered.contains("super_secret_pw"));
        assert!(!rendered.contains("0123456789abcdef"));
        assert!(!rendered.contains("super_secret_bot_token"));
        assert!(!rendered.contains("sync-secret-value"));
        assert!(!rendered.contains("171")); // 0xAB = 171
        assert!(rendered.contains("[REDACTED]"));
    }

    #[test]
    fn validates_jwt_secret_and_credentials_key() {
        assert!(validate_jwt_secret("   short   ").is_err());
        assert!(validate_jwt_secret(&" ".repeat(40)).is_err());
        assert!(validate_jwt_secret("a".repeat(32).as_str()).is_ok());

        let valid_b64 = base64::engine::general_purpose::STANDARD.encode([7u8; 32]);
        assert_eq!(parse_credentials_key(&valid_b64).unwrap(), [7u8; 32]);
        assert!(parse_credentials_key("not-base64!!!").is_err());
        let short_b64 = base64::engine::general_purpose::STANDARD.encode([7u8; 16]);
        assert!(parse_credentials_key(&short_b64).is_err());
    }

    #[test]
    fn validates_session_ttl_hours() {
        assert_eq!(parse_session_ttl_hours(None).unwrap(), 8);
        assert_eq!(parse_session_ttl_hours(Some("")).unwrap(), 8);
        assert_eq!(parse_session_ttl_hours(Some("24")).unwrap(), 24);
        assert!(parse_session_ttl_hours(Some("0")).is_err());
        assert!(parse_session_ttl_hours(Some("-4")).is_err());
        assert!(parse_session_ttl_hours(Some("9999")).is_err());
        assert!(parse_session_ttl_hours(Some("abc")).is_err());
    }

    #[test]
    fn extracts_safe_db_display_host() {
        assert_eq!(
            extract_db_display_host(
                "postgresql://u:pass@db.internal:5432/powergrip?sslmode=require"
            ),
            "db.internal:5432/powergrip"
        );
        assert_eq!(
            extract_db_display_host("postgresql://localhost/powergrip"),
            "localhost"
        );
    }
}
