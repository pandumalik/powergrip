use std::sync::Arc;

use axum::extract::FromRef;
use sqlx::PgPool;

use crate::config::AppConfig;
use crate::crypto::CredentialCipher;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub config: Arc<AppConfig>,
    pub http: reqwest::Client,
    pub cipher: CredentialCipher,
}

impl FromRef<AppState> for PgPool {
    fn from_ref(state: &AppState) -> Self {
        state.pool.clone()
    }
}
