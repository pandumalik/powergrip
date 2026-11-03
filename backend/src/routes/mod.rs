pub mod access_routes;
pub mod auth_routes;
pub mod client_routes;
pub mod cloud_credential_routes;
pub mod employee_routes;
pub mod inventory_routes;
pub mod misc_routes;
pub mod project_routes;

use axum::{middleware, response::IntoResponse, routing::get, Json, Router};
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
        .merge(employee_routes::router())
        .merge(misc_routes::router())
        .route_layer(middleware::from_fn_with_state(state.clone(), require_auth));

    let api_v1 = auth_routes::public_router()
        .route("/health", get(health_check))
        .merge(protected);

    Router::new()
        .route("/health", get(health_check))
        .nest("/api/v1", api_v1)
        .with_state(state)
}

async fn health_check() -> impl IntoResponse {
    Json(json!({
        "status": "healthy",
        "service": "powergrip-backend-rust",
        "timestamp": chrono::Utc::now().to_rfc3339(),
        "version": env!("CARGO_PKG_VERSION")
    }))
}
