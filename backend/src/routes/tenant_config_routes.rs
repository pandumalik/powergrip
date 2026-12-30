use axum::{
    extract::State,
    http::StatusCode,
    routing::{get, put},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::PgPool;

use crate::auth::{CurrentUser, ADMIN};
use crate::error::AppError;
use crate::state::AppState;

const MAX_TEXT_CHARS: usize = 100;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TenantConfig {
    app_name: String,
    tagline: String,
    company: Company,
    branding: Branding,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Company {
    name: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Branding {
    primary_color: String,
}

/// Public: the sign-in page shows the name and colors too.
pub fn public_router() -> Router<AppState> {
    Router::new().route("/tenant-config", get(get_config))
}

pub fn router() -> Router<AppState> {
    Router::new().route("/tenant-config", put(save_config).delete(reset_config))
}

fn validate(mut config: TenantConfig) -> Result<TenantConfig, AppError> {
    for (label, text) in [
        ("Application name", &mut config.app_name),
        ("Tagline", &mut config.tagline),
        ("Company name", &mut config.company.name),
    ] {
        *text = text.trim().to_string();
        if text.is_empty() || text.chars().count() > MAX_TEXT_CHARS {
            return Err(AppError::BadRequest(format!(
                "{label} must be between 1 and {MAX_TEXT_CHARS} characters."
            )));
        }
    }
    let is_hex = config
        .branding
        .primary_color
        .strip_prefix('#')
        .is_some_and(|hex| hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()));
    if !is_hex {
        return Err(AppError::BadRequest(
            "The primary color must be a hex value such as #22c55e.".to_string(),
        ));
    }
    Ok(config)
}

/// `null` until an Admin saves something.
async fn get_config(State(pool): State<PgPool>) -> Result<Json<Option<Value>>, AppError> {
    let config = sqlx::query_scalar("SELECT config FROM tenant_config")
        .fetch_optional(&pool)
        .await?;
    Ok(Json(config))
}

async fn save_config(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Json(payload): Json<TenantConfig>,
) -> Result<Json<Value>, AppError> {
    user.require(ADMIN)?;
    let config = json!(validate(payload)?);
    sqlx::query(
        r#"
        INSERT INTO tenant_config (config) VALUES ($1)
        ON CONFLICT (id) DO UPDATE SET config = EXCLUDED.config, updated_at = CURRENT_TIMESTAMP
        "#,
    )
    .bind(&config)
    .execute(&pool)
    .await?;
    Ok(Json(config))
}

async fn reset_config(
    State(pool): State<PgPool>,
    user: CurrentUser,
) -> Result<StatusCode, AppError> {
    user.require(ADMIN)?;
    sqlx::query("DELETE FROM tenant_config")
        .execute(&pool)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(name: &str, color: &str) -> TenantConfig {
        TenantConfig {
            app_name: name.to_string(),
            tagline: "Tagline".to_string(),
            company: Company {
                name: "Company".to_string(),
            },
            branding: Branding {
                primary_color: color.to_string(),
            },
        }
    }

    #[test]
    fn validates_company_details() {
        assert_eq!(
            validate(config(" Grip ", "#22C55e")).unwrap().app_name,
            "Grip"
        );
        assert!(validate(config("  ", "#22c55e")).is_err());
        assert!(validate(config(&"x".repeat(101), "#22c55e")).is_err());
        for color in ["22c55e", "#22c", "#22c55g", "red; }"] {
            assert!(validate(config("Grip", color)).is_err(), "{color}");
        }
    }
}
