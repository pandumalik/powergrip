use axum::{
    extract::State,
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
/// The app sends at most 128x128 pixels, which stays below this even when nothing compresses.
const MAX_LOGO_CHARS: usize = 100_000;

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
    /// PNG data URL, or empty. Missing in configurations saved before logos existed.
    #[serde(default)]
    logo: String,
}

/// Public: the sign-in page shows the name and colors too.
pub fn public_router() -> Router<AppState> {
    Router::new().route("/tenant-config", get(get_config))
}

pub fn router() -> Router<AppState> {
    Router::new().route("/tenant-config", put(save_config))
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
    let logo = &config.branding.logo;
    let is_png = logo
        .strip_prefix("data:image/png;base64,")
        .is_some_and(|data| {
            // Every PNG starts with the same eight bytes.
            data.starts_with("iVBORw0KGgo")
                && data
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='))
        });
    if !logo.is_empty() && (!is_png || logo.len() > MAX_LOGO_CHARS) {
        return Err(AppError::BadRequest(
            "The logo must be a small PNG image. Upload it on the Company tab.".to_string(),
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
                logo: String::new(),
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

    #[test]
    fn accepts_only_small_png_logos() {
        let with_logo = |logo: String| {
            let mut config = config("Grip", "#22c55e");
            config.branding.logo = logo;
            validate(config)
        };
        let png = "data:image/png;base64,iVBORw0KGgo";
        assert!(with_logo(format!("{png}AAAA+/==")).is_ok());
        for bad in [
            "https://example.com/logo.png".to_string(),
            "data:image/svg+xml;base64,PHN2Zz4=".to_string(),
            "data:image/png;base64,PHN2Zz4=".to_string(),
            format!("{png}\" onerror=\"x"),
            format!("{png}{}", "A".repeat(MAX_LOGO_CHARS)),
        ] {
            assert!(with_logo(bad).is_err());
        }
        // Saved before logos existed
        let old = json!({"appName": "a", "tagline": "b", "company": {"name": "c"}, "branding": {"primaryColor": "#22c55e"}});
        assert!(serde_json::from_value::<TenantConfig>(old).is_ok());
    }
}
