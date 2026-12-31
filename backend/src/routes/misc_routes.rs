use axum::{
    extract::{Path, State},
    response::IntoResponse,
    routing::get,
    Json, Router,
};
use serde_json::{json, Value};
use sqlx::PgPool;

use crate::auth::{CurrentUser, ADMIN_MANAGER};
use crate::error::AppError;
use crate::models::{MiscEntry, SetMiscDto};
use crate::state::AppState;

const MAX_MISC_KEY_LEN: usize = 128;

/// Industry taxonomy served until an INDUSTRIES entry is saved.
fn default_industries() -> Vec<Value> {
    [
        "Financial Services",
        "E-Commerce & Retail",
        "Healthcare & Pharma",
        "Telecommunications",
        "Logistics & Supply Chain",
        "Government & Public Sector",
        "Energy & Mining",
        "Media & Entertainment",
        "Software & SaaS",
    ]
    .into_iter()
    .map(|s| json!(s))
    .collect()
}

fn normalize_misc_key(key: &str) -> Result<String, AppError> {
    let normalized = key.trim().to_uppercase();
    if normalized.is_empty() || normalized.len() > MAX_MISC_KEY_LEN {
        return Err(AppError::BadRequest(format!(
            "Misc key must be between 1 and {MAX_MISC_KEY_LEN} characters."
        )));
    }
    Ok(normalized)
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/misc", get(list_misc))
        .route("/misc/:key", get(get_misc_key).post(set_misc_key))
}

async fn list_misc(State(pool): State<PgPool>) -> Result<impl IntoResponse, AppError> {
    let query =
        "SELECT id, key, value, description, created_at, updated_at FROM misc ORDER BY key ASC";
    let rows = sqlx::query_as::<_, MiscEntry>(query)
        .fetch_all(&pool)
        .await?;

    Ok(Json(rows))
}

async fn get_misc_key(
    State(pool): State<PgPool>,
    Path(key): Path<String>,
) -> Result<impl IntoResponse, AppError> {
    let upper_key = normalize_misc_key(&key)?;

    let query =
        "SELECT id, key, value, description, created_at, updated_at FROM misc WHERE key = $1";
    let entry = sqlx::query_as::<_, MiscEntry>(query)
        .bind(&upper_key)
        .fetch_optional(&pool)
        .await?;

    if let Some(e) = entry {
        return Ok(Json(e));
    }

    if upper_key == "INDUSTRIES" {
        let default_industries = Value::Array(default_industries());

        return Ok(Json(MiscEntry {
            id: uuid::Uuid::nil(),
            key: "INDUSTRIES".to_string(),
            value: default_industries,
            description: Some("Default standard industry taxonomy".to_string()),
            created_at: chrono::Utc::now(),
            updated_at: chrono::Utc::now(),
        }));
    }

    Err(AppError::NotFound(format!(
        "Misc entry with key {} not found",
        key
    )))
}

async fn set_misc_key(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(key): Path<String>,
    Json(dto): Json<SetMiscDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;
    let upper_key = normalize_misc_key(&key)?;

    let query = r#"
        INSERT INTO misc (key, value, description)
        VALUES ($1, $2, $3)
        ON CONFLICT (key) DO UPDATE SET
            value = EXCLUDED.value,
            description = COALESCE(EXCLUDED.description, misc.description),
            updated_at = CURRENT_TIMESTAMP
        RETURNING id, key, value, description, created_at, updated_at
    "#;

    let updated = sqlx::query_as::<_, MiscEntry>(query)
        .bind(&upper_key)
        .bind(&dto.value)
        .bind(&dto.description)
        .fetch_one(&pool)
        .await?;

    Ok(Json(updated))
}
