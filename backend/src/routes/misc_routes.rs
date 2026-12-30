use axum::{
    extract::{Path, State},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use sqlx::PgPool;

use crate::auth::{CurrentUser, ADMIN_MANAGER};
use crate::error::AppError;
use crate::models::{AppendMiscDto, MiscEntry, SetMiscDto};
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
        .route("/misc/:key/append", post(append_misc_key))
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

async fn append_misc_key(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(key): Path<String>,
    Json(dto): Json<AppendMiscDto>,
) -> Result<Json<MiscEntry>, AppError> {
    user.require(ADMIN_MANAGER)?;
    let upper_key = normalize_misc_key(&key)?;

    // Lock inside a transaction so concurrent appends do not lose updates.
    let mut tx = pool.begin().await?;
    let seed_value = Value::Array(if upper_key == "INDUSTRIES" {
        default_industries()
    } else {
        Vec::new()
    });
    sqlx::query(
        r#"
        INSERT INTO misc (key, value, description)
        VALUES ($1, $2, 'Dynamic taxonomy list')
        ON CONFLICT (key) DO NOTHING
        "#,
    )
    .bind(&upper_key)
    .bind(seed_value)
    .execute(&mut *tx)
    .await?;

    let existing_entry = sqlx::query_as::<_, MiscEntry>(
        "SELECT id, key, value, description, created_at, updated_at FROM misc WHERE key = $1 FOR UPDATE",
    )
    .bind(&upper_key)
    .fetch_one(&mut *tx)
    .await?;

    let mut current_list = existing_entry.value.as_array().cloned().unwrap_or_default();
    if !current_list.contains(&dto.item) {
        current_list.push(dto.item);
    }

    let updated = sqlx::query_as::<_, MiscEntry>(
        r#"
        UPDATE misc
        SET value = $2, updated_at = CURRENT_TIMESTAMP
        WHERE key = $1
        RETURNING id, key, value, description, created_at, updated_at
        "#,
    )
    .bind(&upper_key)
    .bind(Value::Array(current_list))
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(Json(updated))
}
