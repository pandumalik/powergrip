use std::env;

#[derive(Clone, Debug)]
pub struct AppConfig {
    pub port: u16,
    pub host: String,
    pub database_url: String,
    /// Origins allowed by CORS (comma-separated `CORS_ORIGINS`).
    pub cors_origins: Vec<String>,
    /// HMAC secret used to sign PowerGrip session tokens.
    pub jwt_secret: String,
    pub session_ttl_hours: i64,
    /// 32-byte AES-256-GCM key used to encrypt stored cloud credentials.
    pub credentials_key: [u8; 32],
    pub keycloak_url: String,
    pub keycloak_realm: String,
    pub keycloak_client_id: String,
    /// OAuth client ID for Google sign-in; Google sign-in is disabled when unset.
    pub google_client_id: Option<String>,
    /// Email domains whose Google users are auto-registered as employees on first sign-in.
    pub google_allowed_domains: Vec<String>,
    /// Emails that are registered with the Admin role on first sign-in.
    pub bootstrap_admin_emails: Vec<String>,
}

fn list(name: &str) -> Vec<String> {
    env::var(name)
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .collect()
}

fn required(name: &str) -> Result<String, String> {
    env::var(name)
        .ok()
        .filter(|v| !v.trim().is_empty())
        .ok_or_else(|| format!("Missing required environment variable {name} (see backend/.env.example)"))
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

        let jwt_secret = required("JWT_SECRET")?;
        if jwt_secret.len() < 32 {
            return Err("JWT_SECRET must be at least 32 characters".to_string());
        }

        let credentials_key = {
            use base64::Engine;
            let raw = required("CREDENTIALS_ENCRYPTION_KEY")?;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(raw.trim())
                .map_err(|_| "CREDENTIALS_ENCRYPTION_KEY must be base64".to_string())?;
            <[u8; 32]>::try_from(bytes.as_slice())
                .map_err(|_| "CREDENTIALS_ENCRYPTION_KEY must decode to exactly 32 bytes".to_string())?
        };

        let session_ttl_hours = env::var("SESSION_TTL_HOURS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(8);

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
            keycloak_realm: env::var("KEYCLOAK_REALM").unwrap_or_else(|_| "powergrip-realm".to_string()),
            keycloak_client_id: env::var("KEYCLOAK_CLIENT_ID")
                .unwrap_or_else(|_| "powergrip-frontend".to_string()),
            google_client_id: env::var("GOOGLE_CLIENT_ID").ok().filter(|v| !v.trim().is_empty()),
            google_allowed_domains: list("GOOGLE_ALLOWED_DOMAINS"),
            bootstrap_admin_emails: list("BOOTSTRAP_ADMIN_EMAILS"),
        })
    }
}
