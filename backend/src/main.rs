mod auth;
mod config;
mod crypto;
mod db;
mod error;
mod input;
mod models;
mod patch;
mod routes;
mod services;
mod state;

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::http::{header, HeaderValue, Method};
use tokio::sync::watch;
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

    let db_host = config::extract_db_display_host(&config.database_url);
    let pool =
        db::connect_with_retry(&config.database_url, &db_host, config.db_max_connections).await?;

    sqlx::migrate!("./migrations").run(&pool).await?;
    tracing::info!("Database migrations applied.");

    let cipher = CredentialCipher::new(&config.credentials_key);
    services::encrypt_legacy_credentials(&pool, &cipher).await?;

    let state = AppState {
        pool: pool.clone(),
        config: Arc::new(config),
        http: reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .build()?,
        cipher,
        bots_changed: Arc::default(),
    };

    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let bg_handle = services::spawn_background_jobs(state.clone(), shutdown_rx.clone());
    let monitor_handle = services::spawn_monitor(state.clone());
    let bots_handle = services::spawn_bots(state.clone(), shutdown_rx);

    let mut origins: Vec<HeaderValue> = Vec::with_capacity(state.config.cors_origins.len());
    for origin in &state.config.cors_origins {
        match origin.parse::<HeaderValue>() {
            Ok(hv) => origins.push(hv),
            Err(e) => tracing::warn!("Ignoring invalid CORS origin '{}': {}", origin, e),
        }
    }
    let cors = CorsLayer::new()
        .allow_origin(origins)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
        ])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE])
        .expose_headers([header::CONTENT_DISPOSITION]);

    let addr: SocketAddr = format!("{}:{}", state.config.host, state.config.port).parse()?;
    let app = routes::create_api_router(state)
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    tracing::info!(
        "PowerGrip backend listening on http://{} (API base /api/v1)",
        addr
    );

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    let _ = shutdown_tx.send(true);
    monitor_handle.abort(); // only reads and overwrites check results, so it is safe to cut off
    match tokio::time::timeout(Duration::from_secs(10), bg_handle).await {
        Ok(Ok(())) => tracing::info!("Background maintenance task stopped cleanly."),
        Ok(Err(e)) => tracing::warn!("Background maintenance task ended with join error: {}", e),
        Err(_) => tracing::warn!("Timed out waiting for background maintenance task to stop."),
    }

    match tokio::time::timeout(Duration::from_secs(10), bots_handle).await {
        Ok(Ok(())) => tracing::info!("Telegram bots stopped cleanly."),
        Ok(Err(e)) => tracing::warn!("Telegram bot task ended with join error: {}", e),
        Err(_) => tracing::warn!("Timed out waiting for the Telegram bots to stop."),
    }

    pool.close().await;
    tracing::info!("Database pool closed. PowerGrip backend shutdown complete.");

    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        if let Err(e) = tokio::signal::ctrl_c().await {
            tracing::error!("Failed to install Ctrl+C handler: {}", e);
            std::future::pending::<()>().await;
        }
    };

    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut sig) => {
                sig.recv().await;
            }
            Err(e) => {
                tracing::error!("Failed to install SIGTERM handler: {}", e);
                std::future::pending::<()>().await;
            }
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {
            tracing::info!("Ctrl+C received, gracefully terminating PowerGrip backend...");
        }
        () = terminate => {
            tracing::info!("SIGTERM received, gracefully terminating PowerGrip backend...");
        }
    }
}
