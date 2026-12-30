use axum::{
    async_trait,
    extract::{FromRequestParts, Request, State},
    http::{header, request::Parts},
    middleware::Next,
    response::Response,
};
use jsonwebtoken::{decode, encode, Algorithm, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::error::AppError;
use crate::state::AppState;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Role {
    Admin,
    Manager,
    Employee,
}

impl Role {
    /// Exact, case-insensitive match; anything unrecognised is the least-privileged role.
    pub fn parse(raw: Option<&str>) -> Role {
        match raw.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
            Some("admin") => Role::Admin,
            Some("manager") => Role::Manager,
            _ => Role::Employee,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Role::Admin => "Admin",
            Role::Manager => "Manager",
            Role::Employee => "Employee",
        }
    }
}

/// The authenticated caller, loaded fresh from the database on every request.
#[derive(Debug, Clone)]
pub struct CurrentUser {
    pub id: Uuid,
    pub email: String,
    pub name: String,
    pub job_title: String,
    pub hierarchy_path: Option<String>,
    pub avatar: Option<String>,
    pub role: Role,
    pub auth_provider: String,
}

impl CurrentUser {
    pub fn require(&self, allowed: &[Role]) -> Result<(), AppError> {
        if allowed.contains(&self.role) {
            Ok(())
        } else {
            Err(AppError::Forbidden(format!(
                "Your role ({}) is not permitted to perform this action.",
                self.role.as_str()
            )))
        }
    }

    pub fn is_privileged(&self) -> bool {
        matches!(self.role, Role::Admin | Role::Manager)
    }
}

pub const ADMIN: &[Role] = &[Role::Admin];
pub const ADMIN_MANAGER: &[Role] = &[Role::Admin, Role::Manager];

#[derive(Debug, Serialize, Deserialize)]
struct Claims {
    sub: String,
    prov: String,
    iat: i64,
    exp: i64,
}

pub fn issue_token_with_secret(
    secret: &str,
    ttl_hours: i64,
    employee_id: Uuid,
    provider: &str,
) -> Result<String, AppError> {
    let now = chrono::Utc::now().timestamp();
    let exp = now
        .checked_add(ttl_hours.saturating_mul(3600))
        .ok_or_else(|| AppError::Internal("Session expiration timestamp overflow".to_string()))?;
    let claims = Claims {
        sub: employee_id.to_string(),
        prov: provider.to_string(),
        iat: now,
        exp,
    };
    encode(
        &Header::new(Algorithm::HS256),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|e| AppError::Internal(format!("Failed to sign session token: {e}")))
}

pub fn issue_token(
    state: &AppState,
    employee_id: Uuid,
    provider: &str,
) -> Result<String, AppError> {
    issue_token_with_secret(
        &state.config.jwt_secret,
        state.config.session_ttl_hours,
        employee_id,
        provider,
    )
}

pub fn verify_token(token: &str, secret: &str) -> Result<(Uuid, String), AppError> {
    let mut validation = Validation::new(Algorithm::HS256);
    validation.validate_exp = true;
    validation.leeway = 30;

    let data = decode::<Claims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &validation,
    )
    .map_err(|_| {
        AppError::Unauthorized("Session is invalid or expired. Please sign in again.".to_string())
    })?;

    let employee_id = Uuid::parse_str(&data.claims.sub)
        .map_err(|_| AppError::Unauthorized("Malformed session token.".to_string()))?;

    Ok((employee_id, data.claims.prov))
}

/// Statuses whose holders may still sign in and use the API.
const ACTIVE_STATUSES: &[&str] = &["ACTIVE", "PROBATION", "ON_LEAVE"];

pub fn is_active_employment_status(status: &str) -> bool {
    ACTIVE_STATUSES.contains(&status)
}

pub async fn load_user(
    pool: &PgPool,
    employee_id: Uuid,
    provider: &str,
) -> Result<CurrentUser, AppError> {
    let row = sqlx::query(
        r#"
        SELECT id, first_name, last_name, email, job_title,
               hierarchy_path::text AS hierarchy_path,
               employment_status::text AS employment_status, metadata
        FROM employees WHERE id = $1
        "#,
    )
    .bind(employee_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::Unauthorized("Your employee profile no longer exists.".to_string()))?;

    let status: String = row.get("employment_status");
    if !is_active_employment_status(&status) {
        return Err(AppError::Forbidden(format!(
            "Your employment status is {status}; access to PowerGrip is disabled."
        )));
    }

    let metadata: Option<Value> = row.get("metadata");
    let meta_str = |k: &str| {
        metadata
            .as_ref()
            .and_then(|m| m.get(k))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
    };
    let first: String = row.get("first_name");
    let last: String = row.get("last_name");

    Ok(CurrentUser {
        id: row.get("id"),
        email: row.get("email"),
        name: format!("{first} {last}").trim().to_string(),
        job_title: row.get("job_title"),
        hierarchy_path: row.get("hierarchy_path"),
        avatar: meta_str("avatar"),
        role: Role::parse(meta_str("role").as_deref()),
        auth_provider: provider.to_string(),
    })
}

/// Middleware for every protected route: validates the bearer token and stores the
/// caller in request extensions for the `CurrentUser` extractor.
pub async fn require_auth(
    State(state): State<AppState>,
    mut req: Request,
    next: Next,
) -> Result<Response, AppError> {
    let token = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "))
        .ok_or_else(|| {
            AppError::Unauthorized("Missing bearer token. Please sign in.".to_string())
        })?;

    let (employee_id, provider) = verify_token(token, &state.config.jwt_secret)?;
    let user = load_user(&state.pool, employee_id, &provider).await?;
    req.extensions_mut().insert(user);
    Ok(next.run(req).await)
}

#[async_trait]
impl<S: Send + Sync> FromRequestParts<S> for CurrentUser {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        parts
            .extensions
            .get::<CurrentUser>()
            .cloned()
            .ok_or_else(|| AppError::Unauthorized("Not authenticated.".to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_user(role: Role) -> CurrentUser {
        CurrentUser {
            id: Uuid::new_v4(),
            email: "alice@example.com".into(),
            name: "Alice".into(),
            job_title: "Engineer".into(),
            hierarchy_path: None,
            avatar: None,
            role,
            auth_provider: "keycloak".into(),
        }
    }

    #[test]
    fn role_parse_defaults_to_least_privilege() {
        assert_eq!(Role::parse(Some("Admin")), Role::Admin);
        assert_eq!(Role::parse(Some("  manager ")), Role::Manager);
        assert_eq!(Role::parse(Some("EMPLOYEE")), Role::Employee);
        assert_eq!(Role::parse(Some("superadmin")), Role::Employee);
        assert_eq!(Role::parse(None), Role::Employee);
    }

    #[test]
    fn rbac_require_enforces_allowed_roles() {
        let admin = test_user(Role::Admin);
        let manager = test_user(Role::Manager);
        let employee = test_user(Role::Employee);

        assert!(admin.require(ADMIN).is_ok());
        assert!(admin.require(ADMIN_MANAGER).is_ok());
        assert!(admin.is_privileged());

        assert!(manager.require(ADMIN).is_err());
        assert!(manager.require(ADMIN_MANAGER).is_ok());
        assert!(manager.is_privileged());

        assert!(employee.require(ADMIN).is_err());
        assert!(employee.require(ADMIN_MANAGER).is_err());
        assert!(!employee.is_privileged());
    }

    #[test]
    fn token_round_trip_and_rejection() {
        let secret = "a_very_strong_test_secret_of_at_least_32_bytes";
        let emp_id = Uuid::new_v4();
        let token = issue_token_with_secret(secret, 4, emp_id, "google").unwrap();

        let (parsed_id, prov) = verify_token(&token, secret).unwrap();
        assert_eq!(parsed_id, emp_id);
        assert_eq!(prov, "google");

        // Wrong secret must fail
        assert!(verify_token(&token, "different_secret_of_at_least_32_bytes!!").is_err());

        // Expired token must fail (beyond leeway)
        let expired = issue_token_with_secret(secret, -1, emp_id, "keycloak").unwrap();
        assert!(verify_token(&expired, secret).is_err());
    }

    #[test]
    fn active_employment_statuses_match_policy() {
        assert!(is_active_employment_status("ACTIVE"));
        assert!(is_active_employment_status("PROBATION"));
        assert!(is_active_employment_status("ON_LEAVE"));
        assert!(!is_active_employment_status("TERMINATED"));
        assert!(!is_active_employment_status("RESIGNED"));
    }
}
