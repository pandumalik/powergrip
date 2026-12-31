use axum::{
    extract::State,
    response::IntoResponse,
    routing::{get, patch, post},
    Json, Router,
};
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::auth::{is_active_employment_status, issue_token, load_user, CurrentUser, Role};
use crate::error::AppError;
use crate::patch::Patch;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
}

/// Result of the browser redirect to Keycloak (authorization code flow with PKCE).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeycloakCodeRequest {
    pub code: String,
    pub code_verifier: String,
    pub redirect_uri: String,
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
    pub first_name: String,
    pub last_name: String,
    pub department: Option<String>,
    pub manager: Option<String>,
    pub email: String,
    pub role: &'static str,
    pub job_title: String,
    pub avatar: String,
    pub hierarchy_path: Option<String>,
    pub directory_fields: Vec<String>,
    pub auth_provider: String,
    pub preferences: Value,
}

impl AuthUser {
    async fn load(pool: &PgPool, u: &CurrentUser) -> Result<Self, AppError> {
        let row = sqlx::query(
            r#"
            SELECT e.first_name, e.last_name, e.directory_fields, d.name AS department,
                   TRIM(m.first_name || ' ' || m.last_name) AS manager,
                   COALESCE(p.preferences, '{}'::jsonb) AS preferences
            FROM employees e
            LEFT JOIN departments d ON d.id = e.department_id
            LEFT JOIN employees m ON m.id = e.manager_id
            LEFT JOIN user_preferences p ON p.employee_id = e.id
            WHERE e.id = $1
            "#,
        )
        .bind(u.id)
        .fetch_one(pool)
        .await?;
        Ok(AuthUser {
            id: u.id.to_string(),
            name: u.name.clone(),
            first_name: row.get("first_name"),
            last_name: row.get("last_name"),
            department: row.get("department"),
            manager: row.get("manager"),
            email: u.email.clone(),
            role: u.role.as_str(),
            job_title: u.job_title.clone(),
            avatar: u.avatar.clone().unwrap_or_default(),
            hierarchy_path: u.hierarchy_path.clone(),
            directory_fields: row.get("directory_fields"),
            auth_provider: u.auth_provider.clone(),
            preferences: row.get("preferences"),
        })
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
        .route("/auth/keycloak", post(keycloak_code_handler))
        .route("/auth/google", post(google_auth_handler))
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/auth/me", get(get_current_user).patch(update_profile))
        .route("/auth/me/preferences", patch(update_preferences))
}

async fn auth_config(State(state): State<AppState>) -> impl IntoResponse {
    let cfg = &state.config;
    let keycloak = cfg.keycloak_public_url.as_ref().map(|url| {
        json!({
            "authUrl": format!("{url}/realms/{}/protocol/openid-connect/auth", cfg.keycloak_realm),
            "clientId": cfg.keycloak_client_id,
        })
    });
    Json(json!({ "googleClientId": cfg.google_client_id, "keycloak": keycloak }))
}

async fn get_current_user(
    State(pool): State<PgPool>,
    user: CurrentUser,
) -> Result<impl IntoResponse, AppError> {
    Ok(Json(AuthUser::load(&pool, &user).await?))
}

/// What people may change about themselves. Role, email and the rest stay with Admins.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProfileUpdate {
    first_name: String,
    /// May be empty: some people have a single name.
    last_name: String,
    /// An uploaded picture as a data URL; `null` removes it.
    #[serde(default)]
    avatar: Patch<String>,
}

const MAX_NAME_CHARS: usize = 100;
// shortcut: pictures live in employees.metadata, move them to file storage if they need to be larger.
const MAX_AVATAR_BYTES: usize = 64 * 1024;

fn validate_profile(mut p: ProfileUpdate) -> Result<ProfileUpdate, AppError> {
    let bad = |msg: &str| Err(AppError::BadRequest(msg.to_string()));
    p.first_name = p.first_name.trim().to_string();
    p.last_name = p.last_name.trim().to_string();
    if p.first_name.is_empty() {
        return bad("First name is required.");
    }
    if [&p.first_name, &p.last_name]
        .iter()
        .any(|n| n.chars().count() > MAX_NAME_CHARS)
    {
        return bad("Names can be at most 100 characters.");
    }
    if let Patch::Value(url) = &p.avatar {
        if url.len() > MAX_AVATAR_BYTES {
            return bad("The picture is too large.");
        }
        let is_jpeg = url
            .strip_prefix("data:image/jpeg;base64,")
            .and_then(|data| STANDARD.decode(data).ok())
            .is_some_and(|bytes| bytes.starts_with(&[0xFF, 0xD8, 0xFF]));
        if !is_jpeg {
            return bad("The picture must be a JPEG image.");
        }
    }
    Ok(p)
}

async fn update_profile(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Json(payload): Json<ProfileUpdate>,
) -> Result<impl IntoResponse, AppError> {
    let p = validate_profile(payload)?;
    sqlx::query(
        r#"
        UPDATE employees SET
            -- Names that come from Keycloak stay as they are.
            first_name = CASE WHEN 'firstName' = ANY(directory_fields) THEN first_name ELSE $2 END,
            last_name = CASE WHEN 'lastName' = ANY(directory_fields) THEN last_name ELSE $3 END,
            metadata = CASE
                WHEN NOT $4 THEN metadata
                WHEN $5::text IS NULL THEN metadata - 'avatar'
                ELSE COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('avatar', $5::text)
            END
        WHERE id = $1
        "#,
    )
    .bind(user.id)
    .bind(&p.first_name)
    .bind(&p.last_name)
    .bind(p.avatar.is_set())
    .bind(p.avatar.value())
    .execute(&pool)
    .await?;
    let user = load_user(&pool, user.id, &user.auth_provider).await?;
    Ok(Json(AuthUser::load(&pool, &user).await?))
}

const MAX_PREFERENCES_BYTES: usize = 16 * 1024;

/// Checks a partial update; `null` resets a setting.
fn validate_preferences(changes: &Value) -> Result<(), AppError> {
    let bad = |msg: &str| Err(AppError::BadRequest(msg.to_string()));
    let Some(entries) = changes.as_object() else {
        return bad("Preferences must be a JSON object.");
    };
    for (key, value) in entries {
        let valid = value.is_null()
            || match key.as_str() {
                "navOrder" => value
                    .as_array()
                    .is_some_and(|ids| ids.iter().all(Value::is_string)),
                "config" => value.is_object(),
                _ => return bad(&format!("Unknown preference: {key}.")),
            };
        if !valid {
            return bad(&format!("Invalid value for preference: {key}."));
        }
    }
    if changes.to_string().len() > MAX_PREFERENCES_BYTES {
        return bad("Preferences are too large.");
    }
    Ok(())
}

/// Saves only the settings that were sent, so two devices changing different ones do not clash.
async fn update_preferences(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Json(changes): Json<Value>,
) -> Result<impl IntoResponse, AppError> {
    validate_preferences(&changes)?;
    let saved: Value = sqlx::query_scalar(
        r#"
        INSERT INTO user_preferences (employee_id, preferences) VALUES ($1, jsonb_strip_nulls($2))
        ON CONFLICT (employee_id) DO UPDATE SET
            preferences = jsonb_strip_nulls(user_preferences.preferences || $2),
            updated_at = CURRENT_TIMESTAMP
        RETURNING preferences
        "#,
    )
    .bind(user.id)
    .bind(&changes)
    .fetch_one(&pool)
    .await?;
    Ok(Json(saved))
}

async fn find_employee_by_email(
    state: &AppState,
    email: &str,
) -> Result<Option<(Uuid, String)>, AppError> {
    let row = sqlx::query(
        "SELECT id, employment_status::text AS employment_status FROM employees WHERE LOWER(email) = LOWER($1)",
    )
    .bind(email)
    .fetch_optional(&state.pool)
    .await?;
    Ok(row.map(|r| (r.get("id"), r.get("employment_status"))))
}

/// The Keycloak ID wins, so sign-in keeps working when someone's email changes.
async fn find_keycloak_employee(
    state: &AppState,
    sub: Option<Uuid>,
    email: &str,
) -> Result<Option<(Uuid, String)>, AppError> {
    let row = sqlx::query(
        "SELECT id, employment_status::text AS employment_status FROM employees WHERE user_id = $1",
    )
    .bind(sub)
    .fetch_optional(&state.pool)
    .await?;
    match row {
        Some(r) => Ok(Some((r.get("id"), r.get("employment_status")))),
        None => find_employee_by_email(state, email).await,
    }
}

fn ensure_active_employee(status: &str) -> Result<(), AppError> {
    if is_active_employment_status(status) {
        Ok(())
    } else {
        Err(AppError::Forbidden(format!(
            "Your employment status is {status}; access to PowerGrip is disabled."
        )))
    }
}

async fn finish_login(
    state: &AppState,
    employee_id: Uuid,
    provider: &str,
) -> Result<Json<AuthResponse>, AppError> {
    let user = load_user(&state.pool, employee_id, provider).await?;
    let token = issue_token(state, employee_id, provider)?;
    tracing::info!(
        "{} signed in via {} as {}",
        user.email,
        provider,
        user.role.as_str()
    );
    let user = AuthUser::load(&state.pool, &user).await?;
    Ok(Json(AuthResponse { token, user }))
}

/// Decodes the payload of a JWT that was received directly from the issuer over a
/// server-to-server call (so its signature does not need re-checking here).
fn jwt_payload(token: &str) -> Option<Value> {
    let part = token.split('.').nth(1)?;
    serde_json::from_slice(&URL_SAFE_NO_PAD.decode(part).ok()?).ok()
}

/// Extracts the highest-precedence PowerGrip role from Keycloak realm_access claims.
fn extract_keycloak_role(claims: &Value) -> Option<Role> {
    claims
        .pointer("/realm_access/roles")
        .and_then(|r| r.as_array())
        .and_then(|roles| {
            let has = |name: &str| {
                roles
                    .iter()
                    .any(|r| r.as_str().is_some_and(|s| s.eq_ignore_ascii_case(name)))
            };
            [Role::Admin, Role::Manager, Role::Employee]
                .into_iter()
                .find(|r| has(r.as_str()))
        })
}

fn is_google_email_allowed(
    email: &str,
    bootstrap_admin_emails: &[String],
    allowed_domains: &[String],
) -> (bool, bool) {
    let is_bootstrap_admin = bootstrap_admin_emails.iter().any(|e| e == email);
    let domain = email.rsplit_once('@').map(|(_, d)| d).unwrap_or_default();
    let allowed =
        is_bootstrap_admin || (!domain.is_empty() && allowed_domains.iter().any(|d| d == domain));
    (allowed, is_bootstrap_admin)
}

async fn login_handler(
    State(state): State<AppState>,
    Json(payload): Json<LoginRequest>,
) -> Result<impl IntoResponse, AppError> {
    let email = payload.email.trim().to_lowercase();
    if email.is_empty() || payload.password.is_empty() {
        return Err(AppError::BadRequest(
            "Email and password are required.".to_string(),
        ));
    }

    let rejected = if state.config.keycloak_public_url.is_some() {
        "Invalid email or password. If your account uses two-step verification, use single sign-on."
    } else {
        "Invalid email or password."
    };
    let claims = keycloak_claims(
        &state,
        &[
            ("client_id", state.config.keycloak_client_id.as_str()),
            ("grant_type", "password"),
            ("scope", "openid"),
            ("username", email.as_str()),
            ("password", payload.password.as_str()),
        ],
        rejected,
    )
    .await?;
    sign_in_keycloak_user(&state, &claims, &email).await
}

async fn keycloak_code_handler(
    State(state): State<AppState>,
    Json(payload): Json<KeycloakCodeRequest>,
) -> Result<impl IntoResponse, AppError> {
    let claims = keycloak_claims(
        &state,
        &[
            ("client_id", state.config.keycloak_client_id.as_str()),
            ("grant_type", "authorization_code"),
            ("code", payload.code.as_str()),
            ("code_verifier", payload.code_verifier.as_str()),
            ("redirect_uri", payload.redirect_uri.as_str()),
        ],
        "Single sign-on expired or was already used. Please try again.",
    )
    .await?;
    sign_in_keycloak_user(&state, &claims, "").await
}

/// Calls Keycloak's token endpoint and returns the claims of the access token.
async fn keycloak_claims(
    state: &AppState,
    form: &[(&str, &str)],
    rejected: &str,
) -> Result<Value, AppError> {
    let token_url = state.config.keycloak_token_url();
    let res = state
        .http
        .post(&token_url)
        .form(form)
        .send()
        .await
        .map_err(|e| {
            tracing::error!("Keycloak unreachable at {}: {}", token_url, e);
            AppError::ServiceUnavailable(
                "The identity provider (Keycloak) is unreachable. Please try again later."
                    .to_string(),
            )
        })?;

    let status = res.status();
    let body: Value = res.json().await.unwrap_or_default();
    if status.as_u16() == 400 || status.as_u16() == 401 {
        return Err(AppError::Unauthorized(rejected.to_string()));
    }
    if !status.is_success() {
        tracing::error!("Keycloak token endpoint returned {}: {}", status, body);
        return Err(AppError::ServiceUnavailable(
            "The identity provider (Keycloak) returned an unexpected error.".to_string(),
        ));
    }

    body.get("access_token")
        .and_then(|t| t.as_str())
        .and_then(jwt_payload)
        .ok_or_else(|| AppError::Internal("Keycloak returned no usable access token.".to_string()))
}

async fn sign_in_keycloak_user(
    state: &AppState,
    claims: &Value,
    typed_email: &str,
) -> Result<Json<AuthResponse>, AppError> {
    let kc_email = claims
        .get("email")
        .and_then(|v| v.as_str())
        .unwrap_or(typed_email)
        .to_lowercase();
    let kc_sub = claims
        .get("sub")
        .and_then(|v| v.as_str())
        .and_then(|s| Uuid::parse_str(s).ok());
    // Keycloak realm roles are authoritative for Keycloak users.
    let kc_role = extract_keycloak_role(claims);

    let (employee_id, emp_status) = find_keycloak_employee(state, kc_sub, &kc_email).await?.ok_or_else(|| {
        AppError::Forbidden(
            "Your Keycloak account has no PowerGrip employee profile. Ask an administrator to add you to the directory.".to_string(),
        )
    })?;
    ensure_active_employee(&emp_status)?;

    let mut tx = state.pool.begin().await?;
    // Losing every role in Keycloak ends Admin/Manager here too, except for bootstrap Admins:
    // a realm without these role names would lock everyone out.
    let new_role = kc_role.or_else(|| {
        (!state.config.bootstrap_admin_emails.contains(&kc_email)).then_some(Role::Employee)
    });
    if let Some(role) = new_role {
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

    finish_login(state, employee_id, "keycloak").await
}

async fn google_auth_handler(
    State(state): State<AppState>,
    Json(payload): Json<GoogleAuthRequest>,
) -> Result<impl IntoResponse, AppError> {
    let client_id = state.config.google_client_id.clone().ok_or_else(|| {
        AppError::ServiceUnavailable("Google sign-in is not configured on this server.".to_string())
    })?;

    let (query_key, token) = match (&payload.credential, &payload.access_token) {
        (Some(c), _) if !c.trim().is_empty() => ("id_token", c.trim().to_string()),
        (_, Some(a)) if !a.trim().is_empty() => ("access_token", a.trim().to_string()),
        _ => {
            return Err(AppError::BadRequest(
                "A Google credential or access token is required.".to_string(),
            ))
        }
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
        return Err(AppError::Unauthorized(
            "Google sign-in token is invalid or expired.".to_string(),
        ));
    }
    let info: Value = res.json().await.map_err(unreachable)?;

    let audience = info
        .get("aud")
        .or_else(|| info.get("azp"))
        .and_then(|v| v.as_str())
        .unwrap_or_default();
    if audience != client_id {
        return Err(AppError::Unauthorized(
            "Google token was not issued for PowerGrip.".to_string(),
        ));
    }
    let verified = matches!(info.get("email_verified"), Some(Value::Bool(true)))
        || info.get("email_verified").and_then(|v| v.as_str()) == Some("true");
    let email = info
        .get("email")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_lowercase())
        .filter(|e| verified && !e.is_empty())
        .ok_or_else(|| {
            AppError::Unauthorized("Your Google account email is not verified.".to_string())
        })?;

    // Access tokens carry no profile; fetch it with the (already verified) token.
    let profile: Value = if query_key == "access_token" {
        let userinfo_res = state
            .http
            .get("https://openidconnect.googleapis.com/v1/userinfo")
            .bearer_auth(&token)
            .send()
            .await
            .map_err(unreachable)?;
        if userinfo_res.status().is_success() {
            userinfo_res.json().await.unwrap_or_default()
        } else {
            tracing::warn!("Google userinfo returned {}", userinfo_res.status());
            Value::Null
        }
    } else {
        info.clone()
    };
    let name = profile
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let picture = profile
        .get("picture")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let sub = info
        .get("sub")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let employee_id = match find_employee_by_email(&state, &email).await? {
        Some((id, emp_status)) => {
            ensure_active_employee(&emp_status)?;
            sqlx::query(
                r#"
                UPDATE employees SET
                    metadata = COALESCE(metadata, '{}'::jsonb)
                        || jsonb_strip_nulls(jsonb_build_object(
                            -- A picture the person uploaded wins over the Google one.
                            'avatar', CASE WHEN metadata->>'avatar' LIKE 'data:%' THEN metadata->>'avatar' ELSE $2::text END,
                            'google_sub', $3::text,
                            'auth_provider', 'google',
                            'last_login', now()
                        )),
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = $1
                "#,
            )
            .bind(id)
            .bind(picture.as_deref())
            .bind(&sub)
            .execute(&state.pool)
            .await?;
            id
        }
        None => {
            register_google_employee(
                &state,
                &email,
                &name,
                picture.as_deref().unwrap_or(""),
                &sub,
            )
            .await?
        }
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
    let (allowed, is_bootstrap_admin) = is_google_email_allowed(
        email,
        &state.config.bootstrap_admin_emails,
        &state.config.google_allowed_domains,
    );
    if !allowed {
        return Err(AppError::Forbidden(
            "Your Google account is not registered in the PowerGrip employee directory."
                .to_string(),
        ));
    }

    let role = if is_bootstrap_admin {
        Role::Admin
    } else {
        Role::Employee
    };
    let local = email.split('@').next().unwrap_or("user");
    let mut parts = name.split_whitespace();
    let first_name = parts.next().unwrap_or(local).to_string();
    let last_name = parts.collect::<Vec<_>>().join(" ");
    let new_id = Uuid::new_v4();
    let emp_num = format!(
        "EMP-GGL-{}",
        new_id.simple().to_string()[..6].to_uppercase()
    );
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

    tracing::info!(
        "Registered new employee {} from Google sign-in with role {}",
        email,
        role.as_str()
    );
    Ok(new_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_profile() {
        let check = |v: Value| {
            serde_json::from_value::<ProfileUpdate>(v)
                .map_err(|e| AppError::BadRequest(e.to_string()))
                .and_then(validate_profile)
        };
        let with_avatar =
            |avatar: Value| json!({ "firstName": "A", "lastName": "", "avatar": avatar });
        let jpeg = format!(
            "data:image/jpeg;base64,{}",
            STANDARD.encode([0xFF, 0xD8, 0xFF, 0xE0])
        );

        let saved = check(json!({ "firstName": " Ana ", "lastName": " " })).unwrap();
        assert_eq!(
            (saved.first_name.as_str(), saved.last_name.as_str()),
            ("Ana", "")
        );
        assert_eq!(saved.avatar, Patch::Missing);
        assert_eq!(check(with_avatar(Value::Null)).unwrap().avatar, Patch::Null);
        assert_eq!(
            check(with_avatar(json!(jpeg))).unwrap().avatar,
            Patch::Value(jpeg)
        );

        for bad in [
            json!({ "firstName": " ", "lastName": "B" }),
            json!({ "firstName": "é".repeat(101), "lastName": "" }),
            json!({ "firstName": "A", "lastName": "", "role": "Admin" }),
            json!({ "firstName": "A", "lastName": "", "email": "x@example.com" }),
            with_avatar(json!("https://example.com/a.jpg")),
            with_avatar(json!("data:image/svg+xml;base64,PHN2Zz4=")),
            with_avatar(json!("data:image/jpeg;base64,PHN2Zz4=")),
            with_avatar(json!(format!(
                "data:image/jpeg;base64,{}",
                "/9j/".repeat(20_000)
            ))),
        ] {
            assert!(check(bad.clone()).is_err(), "{bad}");
        }
    }

    #[test]
    fn validates_preferences() {
        for ok in [
            json!({}),
            json!({ "navOrder": ["clients"], "config": { "appName": "X" } }),
            json!({ "config": null }),
        ] {
            assert!(validate_preferences(&ok).is_ok(), "{ok}");
        }
        for bad in [
            json!([]),
            json!({ "role": "Admin" }),
            json!({ "theme": "dark" }),
            json!({ "navOrder": [1] }),
            json!({ "config": "x" }),
            json!({ "config": { "appName": "x".repeat(MAX_PREFERENCES_BYTES) } }),
        ] {
            assert!(validate_preferences(&bad).is_err());
        }
    }

    #[test]
    fn extracts_highest_keycloak_role() {
        let claims = json!({ "realm_access": { "roles": ["employee", "MANAGER", "Admin"] } });
        assert_eq!(extract_keycloak_role(&claims), Some(Role::Admin));

        let mgr = json!({ "realm_access": { "roles": ["offline_access", "manager"] } });
        assert_eq!(extract_keycloak_role(&mgr), Some(Role::Manager));

        let none = json!({ "realm_access": { "roles": ["offline_access"] } });
        assert_eq!(extract_keycloak_role(&none), None);
    }

    #[test]
    fn decodes_valid_jwt_payload_and_rejects_malformed() {
        let payload = URL_SAFE_NO_PAD.encode(br#"{"email":"a@b.com"}"#);
        let token = format!("hdr.{payload}.sig");
        assert_eq!(jwt_payload(&token).unwrap()["email"], "a@b.com");
        assert!(jwt_payload("not-a-jwt").is_none());
        assert!(jwt_payload("hdr.!!!invalid!!!.sig").is_none());
    }

    #[test]
    fn google_allowlist_checks_bootstrap_and_domains() {
        let admins = vec!["ceo@external.org".to_string()];
        let domains = vec!["company.io".to_string()];

        assert_eq!(
            is_google_email_allowed("ceo@external.org", &admins, &domains),
            (true, true)
        );
        assert_eq!(
            is_google_email_allowed("dev@company.io", &admins, &domains),
            (true, false)
        );
        assert_eq!(
            is_google_email_allowed("dev@evilcompany.io", &admins, &domains),
            (false, false)
        );
        assert_eq!(
            is_google_email_allowed("no-at-sign", &admins, &domains),
            (false, false)
        );
    }
}
