use std::sync::Arc;

use powergrip_backend::auth::issue_token_with_secret;
use powergrip_backend::config::AppConfig;
use powergrip_backend::crypto::CredentialCipher;
use powergrip_backend::routes::create_api_router;
use powergrip_backend::state::AppState;
use reqwest::Method;
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

const JWT_SECRET: &str = "test-only-secret-that-is-long-enough";
const KEY: [u8; 32] = [7; 32];

pub fn state(pool: PgPool) -> AppState {
    AppState {
        pool,
        config: Arc::new(AppConfig {
            port: 0,
            host: "127.0.0.1".into(),
            database_url: String::new(),
            db_max_connections: 5,
            cors_origins: vec![],
            jwt_secret: JWT_SECRET.into(),
            session_ttl_hours: 1,
            credentials_key: KEY,
            keycloak_url: "http://127.0.0.1:9".into(),
            keycloak_realm: "test".into(),
            keycloak_client_id: "test".into(),
            keycloak_public_url: None,
            keycloak_sync_client: None,
            google_client_id: Some("test-client".into()),
            google_allowed_domains: vec![],
            bootstrap_admin_emails: vec![],
            timebot_telegram_token: None,
            telegram_api_url: None,
            timebot_admin_chat_ids: vec![],
            timebot_recap_chat_id: None,
            timebot_timezone: chrono_tz::UTC,
            timebot_morning_cron: String::new(),
            timebot_afternoon_cron: String::new(),
            timebot_eod_recap_cron: String::new(),
            timebot_export_dir: std::env::temp_dir(),
        }),
        http: reqwest::Client::new(),
        cipher: CredentialCipher::new(&KEY),
        bots_changed: Arc::default(),
    }
}

pub async fn add_employee(pool: &PgPool, name: &str, role: &str) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO employees (employee_number, first_name, last_name, email, job_title, metadata)
         VALUES ($1, $1, 'Test', $1 || '@example.test', 'Engineer', $2) RETURNING id",
    )
    .bind(name)
    .bind(json!({ "role": role }))
    .fetch_one(pool)
    .await
    .unwrap()
}

pub fn token(user: Uuid) -> String {
    issue_token_with_secret(JWT_SECRET, 1, user, "test").unwrap()
}

pub struct Api {
    base: String,
    http: reqwest::Client,
    pub port: u16,
    pub admin: Uuid,
    pub manager: Uuid,
    pub employee: Uuid,
}

impl Api {
    pub async fn start(pool: &PgPool) -> Api {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let base = format!("http://127.0.0.1:{port}/api/v1");
        let app = create_api_router(state(pool.clone()));
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Api {
            base,
            http: reqwest::Client::new(),
            port,
            admin: add_employee(pool, "admin", "Admin").await,
            manager: add_employee(pool, "manager", "Manager").await,
            employee: add_employee(pool, "employee", "Employee").await,
        }
    }

    pub async fn call(
        &self,
        user: Option<Uuid>,
        method: Method,
        path: &str,
        body: Value,
    ) -> (u16, Value) {
        let mut request = self.http.request(method, format!("{}{path}", self.base));
        if let Some(id) = user {
            request = request.bearer_auth(token(id));
        }
        if !body.is_null() {
            request = request.json(&body);
        }
        let response = request.send().await.unwrap();
        let status = response.status().as_u16();
        let bytes = response.bytes().await.unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    pub async fn get(&self, user: Uuid, path: &str) -> Value {
        let (status, body) = self.call(Some(user), Method::GET, path, Value::Null).await;
        assert_eq!(status, 200, "GET {path}: {body}");
        body
    }

    pub async fn send(
        &self,
        user: Uuid,
        method: Method,
        path: &str,
        body: Value,
        expected: u16,
    ) -> Value {
        let (status, response) = self.call(Some(user), method.clone(), path, body).await;
        assert_eq!(status, expected, "{method} {path}: {response}");
        response
    }
}
