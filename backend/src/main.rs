mod auth;
mod config;
mod crypto;
mod db;
mod error;
mod models;
mod patch;
mod routes;
mod services;
mod state;

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::http::{header, HeaderValue, Method};
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

use crate::crypto::CredentialCipher;
use crate::state::AppState;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "powergrip_backend=info,tower_http=info,sqlx=warn".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let config = match config::AppConfig::from_env() {
        Ok(c) => c,
        Err(e) => {
            tracing::error!("Configuration error: {}", e);
            std::process::exit(1);
        }
    };

    let db_host = config.database_url.split('@').last().unwrap_or("localhost").to_string();
    let pool = db::connect_with_retry(&config.database_url, &db_host).await?;

    sqlx::migrate!("./migrations").run(&pool).await?;
    tracing::info!("Database migrations applied.");

    let cipher = CredentialCipher::new(&config.credentials_key);
    services::encrypt_legacy_credentials(&pool, &cipher).await?;

    let state = AppState {
        pool,
        config: Arc::new(config),
        http: reqwest::Client::builder().timeout(Duration::from_secs(30)).build()?,
        cipher,
    };

    services::spawn_background_jobs(state.clone());

    let origins: Vec<HeaderValue> = state
        .config
        .cors_origins
        .iter()
        .filter_map(|o| o.parse().ok())
        .collect();
    let cors = CorsLayer::new()
        .allow_origin(origins)
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::PATCH, Method::DELETE])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);

    let addr: SocketAddr = format!("{}:{}", state.config.host, state.config.port).parse()?;
    let app = routes::create_api_router(state)
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    tracing::info!("PowerGrip backend listening on http://{} (API base /api/v1)", addr);

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    Ok(())
}

async fn shutdown_signal() {
    tokio::signal::ctrl_c()
        .await
        .expect("Failed to listen for Ctrl+C shutdown signal");
    tracing::info!("Shutdown signal received, gracefully terminating PowerGrip backend...");
}
