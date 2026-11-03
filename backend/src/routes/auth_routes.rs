use axum::{
    extract::State,
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::Row;
use uuid::Uuid;

use crate::auth::{issue_token, load_user, CurrentUser, Role};
use crate::error::AppError;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleAuthRequest {
    /// Google Identity Services ID token.
    pub credential: Option<String>,
    /// OAuth2 access token from the Google token client flow.
    pub access_token: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthUser {
    pub id: String,
    pub name: String,
    pub email: String,
    pub role: &'static str,
    pub job_title: String,
    pub avatar: String,
    pub hierarchy_path: Option<String>,
    pub auth_provider: String,
}

impl From<&CurrentUser> for AuthUser {
    fn from(u: &CurrentUser) -> Self {
        AuthUser {
            id: u.id.to_string(),
            name: u.name.clone(),
            email: u.email.clone(),
            role: u.role.as_str(),
            job_title: u.job_title.clone(),
            avatar: u.avatar.clone().unwrap_or_default(),
            hierarchy_path: u.hierarchy_path.clone(),
            auth_provider: u.auth_provider.clone(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct AuthResponse {
    pub token: String,
    pub user: AuthUser,
}

/// Routes reachable without a session.
pub fn public_router() -> Router<AppState> {
    Router::new()
        .route("/auth/config", get(auth_config))
        .route("/auth/login", post(login_handler))
        .route("/auth/google", post(google_auth_handler))
}

pub fn router() -> Router<AppState> {
    Router::new().route("/auth/me", get(get_current_user))
}

async fn auth_config(State(state): State<AppState>) -> impl IntoResponse {
    Json(json!({ "googleClientId": state.config.google_client_id }))
}

async fn get_current_user(user: CurrentUser) -> impl IntoResponse {
    Json(AuthUser::from(&user))
}

async fn find_employee_by_email(state: &AppState, email: &str) -> Result<Option<(Uuid, Value)>, AppError> {
    let row = sqlx::query("SELECT id, COALESCE(metadata, '{}'::jsonb) AS metadata FROM employees WHERE LOWER(email) = LOWER($1)")
        .bind(email)
        .fetch_optional(&state.pool)
        .await?;
    Ok(row.map(|r| (r.get("id"), r.get("metadata"))))
}

async fn finish_login(state: &AppState, employee_id: Uuid, provider: &str) -> Result<Json<AuthResponse>, AppError> {
    let user = load_user(&state.pool, employee_id, provider).await?;
    let token = issue_token(state, employee_id, provider)?;
    tracing::info!("{} signed in via {} as {}", user.email, provider, user.role.as_str());
    Ok(Json(AuthResponse { token, user: AuthUser::from(&user) }))
}

/// Decodes the payload of a JWT that was received directly from the issuer over a
/// server-to-server call (so its signature does not need re-checking here).
fn jwt_payload(token: &str) -> Option<Value> {
    let part = token.split('.').nth(1)?;
    serde_json::from_slice(&URL_SAFE_NO_PAD.decode(part).ok()?).ok()
}

async fn login_handler(
    State(state): State<AppState>,
    Json(payload): Json<LoginRequest>,
) -> Result<impl IntoResponse, AppError> {
    let email = payload.email.trim().to_lowercase();
    if email.is_empty() || payload.password.is_empty() {
        return Err(AppError::BadRequest("Email and password are required.".to_string()));
    }

    let cfg = &state.config;
    let token_url = format!(
        "{}/realms/{}/protocol/openid-connect/token",
        cfg.keycloak_url, cfg.keycloak_realm
    );
    let res = state
        .http
        .post(&token_url)
        .form(&[
            ("client_id", cfg.keycloak_client_id.as_str()),
            ("grant_type", "password"),
            ("scope", "openid"),
            ("username", email.as_str()),
            ("password", payload.password.as_str()),
        ])
        .send()
        .await
        .map_err(|e| {
            tracing::error!("Keycloak unreachable at {}: {}", token_url, e);
            AppError::ServiceUnavailable(
                "The identity provider (Keycloak) is unreachable. Please try again later.".to_string(),
            )
        })?;

    let status = res.status();
    let body: Value = res.json().await.unwrap_or_default();
    if status.as_u16() == 400 || status.as_u16() == 401 {
        return Err(AppError::Unauthorized("Invalid email or password.".to_string()));
    }
    if !status.is_success() {
        tracing::error!("Keycloak token endpoint returned {}: {}", status, body);
        return Err(AppError::ServiceUnavailable(
            "The identity provider (Keycloak) returned an unexpected error.".to_string(),
        ));
    }

    let claims = body
        .get("access_token")
        .and_then(|t| t.as_str())
        .and_then(jwt_payload)
        .ok_or_else(|| AppError::Internal("Keycloak returned no usable access token.".to_string()))?;

    let kc_email = claims.get("email").and_then(|v| v.as_str()).unwrap_or(&email).to_lowercase();
    let kc_sub = claims.get("sub").and_then(|v| v.as_str()).and_then(|s| Uuid::parse_str(s).ok());
    // Keycloak realm roles are authoritative for Keycloak users.
    let kc_role = claims
        .pointer("/realm_access/roles")
        .and_then(|r| r.as_array())
        .and_then(|roles| {
            let has = |name: &str| roles.iter().any(|r| r.as_str().is_some_and(|s| s.eq_ignore_ascii_case(name)));
            [Role::Admin, Role::Manager, Role::Employee].into_iter().find(|r| has(r.as_str()))
        });

    let (employee_id, _) = find_employee_by_email(&state, &kc_email).await?.ok_or_else(|| {
        AppError::Forbidden(
            "Your Keycloak account has no PowerGrip employee profile. Ask an administrator to add you to the directory.".to_string(),
        )
    })?;

    let mut tx = state.pool.begin().await?;
    if let Some(role) = kc_role {
        sqlx::query(
            "UPDATE employees SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{role}', to_jsonb($2::text)) WHERE id = $1",
        )
        .bind(employee_id)
        .bind(role.as_str())
        .execute(&mut *tx)
        .await?;
    }
    if let Some(sub) = kc_sub {
        sqlx::query(
            "UPDATE employees SET user_id = $2 WHERE id = $1 AND user_id IS NULL AND NOT EXISTS (SELECT 1 FROM employees WHERE user_id = $2)",
        )
        .bind(employee_id)
        .bind(sub)
        .execute(&mut *tx)
        .await?;
    }
    sqlx::query(
        "UPDATE employees SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('last_login', now(), 'auth_provider', 'keycloak') WHERE id = $1",
    )
    .bind(employee_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    finish_login(&state, employee_id, "keycloak").await
}

async fn google_auth_handler(
    State(state): State<AppState>,
    Json(payload): Json<GoogleAuthRequest>,
) -> Result<impl IntoResponse, AppError> {
    let client_id = state
        .config
        .google_client_id
        .clone()
        .ok_or_else(|| AppError::ServiceUnavailable("Google sign-in is not configured on this server.".to_string()))?;

    let (query_key, token) = match (&payload.credential, &payload.access_token) {
        (Some(c), _) if !c.is_empty() => ("id_token", c.clone()),
        (_, Some(a)) if !a.is_empty() => ("access_token", a.clone()),
        _ => return Err(AppError::BadRequest("A Google credential or access token is required.".to_string())),
    };

    let unreachable = |e: reqwest::Error| {
        tracing::error!("Google token verification failed: {}", e);
        AppError::ServiceUnavailable("Could not reach Google to verify your sign-in.".to_string())
    };

    let res = state
        .http
        .get("https://oauth2.googleapis.com/tokeninfo")
        .query(&[(query_key, token.as_str())])
        .send()
        .await
        .map_err(unreachable)?;
    if !res.status().is_success() {
        return Err(AppError::Unauthorized("Google sign-in token is invalid or expired.".to_string()));
    }
    let info: Value = res.json().await.map_err(unreachable)?;

    let audience = info
        .get("aud")
        .or_else(|| info.get("azp"))
        .and_then(|v| v.as_str())
        .unwrap_or_default();
    if audience != client_id {
        return Err(AppError::Unauthorized("Google token was not issued for PowerGrip.".to_string()));
    }
    let verified = matches!(info.get("email_verified"), Some(Value::Bool(true)))
        || info.get("email_verified").and_then(|v| v.as_str()) == Some("true");
    let email = info
        .get("email")
        .and_then(|v| v.as_str())
        .map(|s| s.to_lowercase())
        .filter(|_| verified)
        .ok_or_else(|| AppError::Unauthorized("Your Google account email is not verified.".to_string()))?;

    // Access tokens carry no profile; fetch it with the (already verified) token.
    let profile: Value = if query_key == "access_token" {
        state
            .http
            .get("https://openidconnect.googleapis.com/v1/userinfo")
            .bearer_auth(&token)
            .send()
            .await
            .map_err(unreachable)?
            .json()
            .await
            .unwrap_or_default()
    } else {
        info.clone()
    };
    let name = profile.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let picture = profile.get("picture").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let sub = info.get("sub").and_then(|v| v.as_str()).unwrap_or("").to_string();

    let employee_id = match find_employee_by_email(&state, &email).await? {
        Some((id, _)) => {
            sqlx::query(
                "UPDATE employees SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('avatar', $2::text, 'google_sub', $3::text, 'auth_provider', 'google', 'last_login', now()), updated_at = CURRENT_TIMESTAMP WHERE id = $1",
            )
            .bind(id)
            .bind(&picture)
            .bind(&sub)
            .execute(&state.pool)
            .await?;
            id
        }
        None => register_google_employee(&state, &email, &name, &picture, &sub).await?,
    };

    finish_login(&state, employee_id, "google").await
}

async fn register_google_employee(
    state: &AppState,
    email: &str,
    name: &str,
    picture: &str,
    sub: &str,
) -> Result<Uuid, AppError> {
    let domain = email.rsplit('@').next().unwrap_or_default();
    let is_bootstrap_admin = state.config.bootstrap_admin_emails.iter().any(|e| e == email);
    if !is_bootstrap_admin && !state.config.google_allowed_domains.iter().any(|d| d == domain) {
        return Err(AppError::Forbidden(
            "Your Google account is not registered in the PowerGrip employee directory.".to_string(),
        ));
    }

    let role = if is_bootstrap_admin { Role::Admin } else { Role::Employee };
    let local = email.split('@').next().unwrap_or("user");
    let mut parts = name.split_whitespace();
    let first_name = parts.next().unwrap_or(local).to_string();
    let last_name = parts.collect::<Vec<_>>().join(" ");
    let new_id = Uuid::new_v4();
    let emp_num = format!("EMP-GGL-{}", &new_id.simple().to_string()[..6].to_uppercase());
    let label = emp_num.replace('-', "_");

    sqlx::query(
        r#"
        INSERT INTO employees (id, employee_number, first_name, last_name, email, job_title, hierarchy_path, metadata, employment_status)
        VALUES ($1, $2, $3, $4, $5, 'Unassigned', $6::ltree, $7, 'ACTIVE')
        "#,
    )
    .bind(new_id)
    .bind(&emp_num)
    .bind(&first_name)
    .bind(&last_name)
    .bind(email)
    .bind(&label)
    .bind(json!({
        "role": role.as_str(),
        "avatar": picture,
        "google_sub": sub,
        "auth_provider": "google",
        "created_via": "google_sign_in",
    }))
    .execute(&state.pool)
    .await?;

    tracing::info!("Registered new employee {} from Google sign-in with role {}", email, role.as_str());
    Ok(new_id)
}
