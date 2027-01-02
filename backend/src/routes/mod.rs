pub mod access_routes;
pub mod auth_routes;
pub mod client_routes;
pub mod cloud_credential_routes;
pub mod employee_routes;
pub mod inventory_routes;
pub mod misc_routes;
pub mod monitoring_routes;
pub mod project_routes;
pub mod ssh_routes;
pub mod telegram_routes;
pub mod tenant_config_routes;
pub mod timesheet_routes;

use std::time::Duration;

use axum::{
    extract::State, http::StatusCode, middleware, response::IntoResponse, routing::get, Json,
    Router,
};
use serde_json::json;

use crate::auth::require_auth;
use crate::state::AppState;

pub fn create_api_router(state: AppState) -> Router {
    let protected = Router::new()
        .merge(auth_routes::router())
        .merge(client_routes::router())
        .merge(project_routes::router())
        .merge(inventory_routes::router())
        .merge(cloud_credential_routes::router())
        .merge(access_routes::router())
        .merge(ssh_routes::router())
        .merge(employee_routes::router())
        .merge(timesheet_routes::router())
        .merge(monitoring_routes::router())
        .merge(telegram_routes::router())
        .merge(misc_routes::router())
        .merge(tenant_config_routes::router())
        .route_layer(middleware::from_fn_with_state(state.clone(), require_auth));

    let api_v1 = auth_routes::public_router()
        .merge(tenant_config_routes::public_router())
        .merge(ssh_routes::public_router())
        .route("/health", get(health_check))
        .merge(protected);

    Router::new()
        .route("/health", get(health_check))
        .nest("/api/v1", api_v1)
        .with_state(state)
}

async fn health_check(State(state): State<AppState>) -> impl IntoResponse {
    let db_ok = tokio::time::timeout(
        Duration::from_secs(2),
        sqlx::query_scalar::<_, i32>("SELECT 1").fetch_one(&state.pool),
    )
    .await
    .is_ok_and(|res| res.is_ok());

    let (status_code, status, db_status) = if db_ok {
        (StatusCode::OK, "healthy", "connected")
    } else {
        tracing::warn!("Health check failed: PostgreSQL unreachable");
        (StatusCode::SERVICE_UNAVAILABLE, "degraded", "unreachable")
    };

    (
        status_code,
        Json(json!({
            "status": status,
            "database": db_status,
            "service": "powergrip-backend-rust",
            "timestamp": chrono::Utc::now().to_rfc3339(),
            "version": env!("CARGO_PKG_VERSION")
        })),
    )
}
