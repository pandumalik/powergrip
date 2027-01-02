use std::time::Duration;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, State,
    },
    response::Response,
    routing::{get, put},
    Json, Router,
};
use chrono::{DateTime, Utc};
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use russh::{client::Msg, ChannelMsg, ChannelReadHalf, ChannelWriteHalf, Disconnect};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::PgPool;
use tokio::time::timeout;
use uuid::Uuid;

use super::inventory_routes::record_history;
use crate::auth::{load_user, verify_token, CurrentUser, ADMIN};
use crate::error::AppError;
use crate::input::required;
use crate::models::{AccessLevel, GcpInstance, SaveSshAccountDto, SshAccount, SshSecret};
use crate::services::gcp_ssh;
use crate::services::ssh::{open_shell, server_username, validate_private_key, SshTarget};
use crate::state::AppState;

const ACCESS_CHANGED: &str = "Your access changed. Open the terminal again.";
const MAX_MESSAGE_BYTES: usize = 1024 * 1024;
const REPLY_TIMEOUT: Duration = Duration::from_secs(10);
const GOOGLE_SIGN_IN_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const MIN_RECHECK: Duration = Duration::from_millis(200);
const MAX_RECHECK: Duration = Duration::from_secs(5);

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/inventories/:id/ssh-accounts", get(list_accounts))
        .route(
            "/inventories/:id/ssh-accounts/:level",
            put(save_account).delete(delete_account),
        )
}

pub fn public_router() -> Router<AppState> {
    Router::new().route("/accesses/:id/terminal", get(open_terminal))
}

async fn list_accounts(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(inventory_id): Path<Uuid>,
) -> Result<Json<Vec<SshAccount>>, AppError> {
    user.require(ADMIN)?;
    let accounts = sqlx::query_as(
        r#"
        SELECT access_level, host, port, username, host_key, updated_at
        FROM ssh_accounts WHERE inventory_id = $1 ORDER BY access_level
        "#,
    )
    .bind(inventory_id)
    .fetch_all(&pool)
    .await?;
    Ok(Json(accounts))
}

async fn save_account(
    State(state): State<AppState>,
    user: CurrentUser,
    Path((inventory_id, level)): Path<(Uuid, AccessLevel)>,
    Json(dto): Json<SaveSshAccountDto>,
) -> Result<Json<SshAccount>, AppError> {
    user.require(ADMIN)?;
    let dto = match dto.secret {
        SshSecret::GoogleCloud(_) => google_cloud_account(&state.pool, inventory_id).await?,
        _ => dto,
    };
    let host = required(&dto.host, "host")?;
    let username = required(&dto.username, "username")?;
    match &dto.secret {
        SshSecret::Password(password) => {
            required(password, "password")?;
        }
        SshSecret::PrivateKey(key) => validate_private_key(key)?,
        SshSecret::GoogleCloud(_) => {}
    }
    let secret = state
        .cipher
        .encrypt(&json!(dto.secret))
        .map_err(AppError::Internal)?;

    let mut tx = state.pool.begin().await?;
    let account: SshAccount = sqlx::query_as(
        r#"
        INSERT INTO ssh_accounts (inventory_id, access_level, host, port, username, secret)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (inventory_id, access_level) DO UPDATE SET
            host = EXCLUDED.host, port = EXCLUDED.port, username = EXCLUDED.username,
            secret = EXCLUDED.secret, host_key = NULL, updated_at = CURRENT_TIMESTAMP
        RETURNING access_level, host, port, username, host_key, updated_at
        "#,
    )
    .bind(inventory_id)
    .bind(level)
    .bind(&host)
    .bind(i32::from(dto.port))
    .bind(&username)
    .bind(secret)
    .fetch_one(&mut *tx)
    .await?;
    record_history(
        &mut tx,
        inventory_id,
        None,
        "SSH_ACCOUNT_SAVED",
        &format!("SSH account for {level} saved by {}", user.email),
        None,
        &json!({ "accessLevel": level, "host": host, "port": dto.port, "username": username }),
        "MANUAL",
    )
    .await?;
    tx.commit().await?;
    Ok(Json(account))
}

async fn google_cloud_account(
    pool: &PgPool,
    inventory_id: Uuid,
) -> Result<SaveSshAccountDto, AppError> {
    let metadata: Option<Value> = sqlx::query_scalar(
        "SELECT connection_info->'cloud_metadata' FROM inventories WHERE id = $1 AND provider = 'GCP'",
    )
    .bind(inventory_id)
    .fetch_optional(pool)
    .await?
    .flatten();
    let instance = metadata
        .and_then(|m| serde_json::from_value::<GcpInstance>(m).ok())
        .filter(gcp_ssh::is_valid_instance)
        .ok_or_else(|| {
            AppError::BadRequest(
                "This is not a VM that PowerGrip imported from Google Cloud.".to_string(),
            )
        })?;
    let GcpInstance {
        project_id,
        zone,
        instance_id,
    } = &instance;
    Ok(SaveSshAccountDto {
        host: format!("{project_id}/{zone}/{instance_id}"),
        port: 22,
        username: gcp_ssh::LOGIN_USER.to_string(),
        secret: SshSecret::GoogleCloud(Some(instance)),
    })
}

async fn delete_account(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path((inventory_id, level)): Path<(Uuid, AccessLevel)>,
) -> Result<Json<Value>, AppError> {
    user.require(ADMIN)?;
    let mut tx = pool.begin().await?;
    let deleted =
        sqlx::query("DELETE FROM ssh_accounts WHERE inventory_id = $1 AND access_level = $2")
            .bind(inventory_id)
            .bind(level)
            .execute(&mut *tx)
            .await?;
    if deleted.rows_affected() == 0 {
        return Err(AppError::NotFound(format!(
            "There is no SSH account for {level} on this server."
        )));
    }
    record_history(
        &mut tx,
        inventory_id,
        None,
        "SSH_ACCOUNT_DELETED",
        &format!("SSH account for {level} deleted by {}", user.email),
        None,
        &json!({ "accessLevel": level }),
        "MANUAL",
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({ "success": true })))
}

#[derive(Deserialize)]
struct Hello {
    token: String,
    cols: u16,
    rows: u16,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleSignIn {
    google_token: String,
    cols: u16,
    rows: u16,
}

#[derive(Deserialize)]
struct Resize {
    cols: u16,
    rows: u16,
}

#[derive(sqlx::FromRow)]
struct TerminalAccess {
    employee_id: Uuid,
    email: String,
    inventory_id: Uuid,
    access_level: AccessLevel,
    valid_until: Option<DateTime<Utc>>,
    host: String,
    port: i32,
    username: String,
    secret: Value,
    updated_at: DateTime<Utc>,
}

impl TerminalAccess {
    fn is_same_as(&self, other: &Self) -> bool {
        self.access_level == other.access_level && self.updated_at == other.updated_at
    }
}

async fn open_terminal(
    State(state): State<AppState>,
    Path(grant_id): Path<Uuid>,
    ws: WebSocketUpgrade,
) -> Response {
    ws.max_message_size(MAX_MESSAGE_BYTES)
        .on_upgrade(move |socket| serve_terminal(state, grant_id, socket))
}

async fn serve_terminal(state: AppState, grant_id: Uuid, socket: WebSocket) {
    let (mut to_browser, from_browser) = socket.split();
    let reason = run_session(&state, grant_id, &mut to_browser, from_browser)
        .await
        .unwrap_or_else(public_reason);
    let ended = Message::Text(json!({ "ended": reason }).to_string());
    let _ = timeout(REPLY_TIMEOUT, async {
        to_browser.send(ended).await?;
        to_browser.close().await
    })
    .await;
}

fn public_reason(err: AppError) -> String {
    match err {
        AppError::NotFound(m)
        | AppError::Conflict(m)
        | AppError::BadRequest(m)
        | AppError::Unauthorized(m)
        | AppError::Forbidden(m)
        | AppError::ServiceUnavailable(m) => m,
        AppError::Database(_) | AppError::Internal(_) => {
            tracing::error!("Terminal session failed: {err:?}");
            "The terminal stopped because of a server error.".to_string()
        }
    }
}

async fn run_session(
    state: &AppState,
    grant_id: Uuid,
    to_browser: &mut SplitSink<WebSocket, Message>,
    mut from_browser: SplitStream<WebSocket>,
) -> Result<String, AppError> {
    let mut hello = match timeout(REPLY_TIMEOUT, from_browser.next()).await {
        Ok(Some(Ok(Message::Text(text)))) => serde_json::from_str::<Hello>(&text).ok(),
        _ => None,
    }
    .ok_or_else(|| AppError::Unauthorized("The terminal did not sign in.".to_string()))?;

    let access = current_access(state, grant_id, &hello.token).await?;
    let secret = state
        .cipher
        .decrypt(&access.secret)
        .and_then(|v| serde_json::from_value(v).map_err(|e| e.to_string()))
        .map_err(AppError::Internal)?;
    let mut google_token = None;
    if matches!(secret, SshSecret::GoogleCloud(_)) {
        let sign_in = ask_for_google(state, to_browser, &mut from_browser).await?;
        (hello.cols, hello.rows) = (sign_in.cols, sign_in.rows);
        google_token = Some(sign_in.google_token);
        let now = current_access(state, grant_id, &hello.token).await?;
        if !now.is_same_as(&access) {
            return Err(AppError::Forbidden(ACCESS_CHANGED.to_string()));
        }
    }
    let person = server_username(&access.email);
    let target = SshTarget {
        employee_id: access.employee_id,
        person: person.clone(),
        inventory_id: access.inventory_id,
        access_level: access.access_level,
        host: access.host.clone(),
        port: access.port as u16,
        username: access.username.clone(),
        secret,
        google_token,
    };
    let (ssh, channel) = open_shell(state, target, hello.cols, hello.rows).await?;

    let session_id = Uuid::new_v4();
    let audit = |action, details| {
        audit_session(&state.pool, grant_id, &access, session_id, action, details)
    };
    audit("SSH_SESSION_STARTED", json!({ "username": person })).await?;

    let (from_server, to_server) = channel.split();
    let reason = tokio::select! {
        reason = forward_input(from_browser, to_server) => reason,
        reason = forward_output(from_server, to_browser) => reason,
        reason = wait_for_access_end(state, grant_id, &hello.token, &access) => reason,
    };

    let _ = timeout(
        REPLY_TIMEOUT,
        ssh.disconnect(Disconnect::ByApplication, "", ""),
    )
    .await;
    audit("SSH_SESSION_ENDED", json!({ "reason": reason })).await?;
    Ok(reason)
}

async fn ask_for_google(
    state: &AppState,
    to_browser: &mut SplitSink<WebSocket, Message>,
    from_browser: &mut SplitStream<WebSocket>,
) -> Result<GoogleSignIn, AppError> {
    let client_id = state.config.google_client_id.as_ref().ok_or_else(|| {
        AppError::ServiceUnavailable(
            "Google sign-in is not set up. An Admin must set GOOGLE_CLIENT_ID on the PowerGrip server."
                .to_string(),
        )
    })?;
    let question = json!({ "googleClientId": client_id }).to_string();
    let answer = async {
        to_browser.send(Message::Text(question)).await.ok()?;
        while let Some(Ok(message)) = from_browser.next().await {
            if let Message::Text(text) = message {
                if let Ok(sign_in) = serde_json::from_str(&text) {
                    return Some(sign_in);
                }
            }
        }
        None
    };
    timeout(GOOGLE_SIGN_IN_TIMEOUT, answer)
        .await
        .ok()
        .flatten()
        .ok_or_else(|| AppError::Unauthorized("You did not sign in with Google.".to_string()))
}

async fn current_access(
    state: &AppState,
    grant_id: Uuid,
    token: &str,
) -> Result<TerminalAccess, AppError> {
    let (employee_id, provider) = verify_token(token, &state.config.jwt_secret)?;
    let user = load_user(&state.pool, employee_id, &provider).await?;
    sqlx::query_as(
        r#"
        SELECT ag.employee_id, e.email, ag.inventory_id, ag.access_level, ag.valid_until,
               s.host, s.port, s.username, s.secret, s.updated_at
        FROM access_grants ag
        JOIN employees e ON e.id = ag.employee_id
        JOIN inventories i ON i.id = ag.inventory_id
        JOIN ssh_accounts s ON s.inventory_id = ag.inventory_id AND s.access_level = ag.access_level
        WHERE ag.id = $1 AND ag.employee_id = $2 AND ag.status = 'ACTIVE'
          AND (ag.valid_from IS NULL OR ag.valid_from <= CURRENT_TIMESTAMP)
          AND (ag.valid_until IS NULL OR ag.valid_until > CURRENT_TIMESTAMP)
          AND i.status <> 'DECOMMISSIONED'
        "#,
    )
    .bind(grant_id)
    .bind(user.id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::Forbidden("You have no active terminal access here.".to_string()))
}

async fn wait_for_access_end(
    state: &AppState,
    grant_id: Uuid,
    token: &str,
    started_with: &TerminalAccess,
) -> String {
    let mut valid_until = started_with.valid_until;
    loop {
        let left = valid_until.map_or(MAX_RECHECK, |until| {
            (until - Utc::now()).to_std().unwrap_or_default()
        });
        tokio::time::sleep(left.clamp(MIN_RECHECK, MAX_RECHECK)).await;
        match current_access(state, grant_id, token).await {
            Ok(now) if now.is_same_as(started_with) => valid_until = now.valid_until,
            Ok(_) => return ACCESS_CHANGED.to_string(),
            Err(AppError::Forbidden(_)) => return "Your access has ended.".to_string(),
            Err(err) => return public_reason(err),
        }
    }
}

async fn forward_input(
    mut from_browser: SplitStream<WebSocket>,
    to_server: ChannelWriteHalf<Msg>,
) -> String {
    while let Some(Ok(message)) = from_browser.next().await {
        let sent = match message {
            Message::Binary(keys) => to_server.data_bytes(keys).await,
            Message::Text(text) => match serde_json::from_str::<Resize>(&text) {
                Ok(size) => {
                    to_server
                        .window_change(size.cols.into(), size.rows.into(), 0, 0)
                        .await
                }
                Err(_) => Ok(()),
            },
            Message::Close(_) => break,
            Message::Ping(_) | Message::Pong(_) => Ok(()),
        };
        if sent.is_err() {
            return "The server closed the connection.".to_string();
        }
    }
    "The terminal was closed in the browser.".to_string()
}

async fn forward_output(
    mut from_server: ChannelReadHalf,
    to_browser: &mut SplitSink<WebSocket, Message>,
) -> String {
    while let Some(message) = from_server.wait().await {
        match message {
            ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                if to_browser
                    .send(Message::Binary(data.to_vec()))
                    .await
                    .is_err()
                {
                    return "The browser disconnected.".to_string();
                }
            }
            ChannelMsg::Close => break,
            _ => {}
        }
    }
    "The session ended on the server.".to_string()
}

async fn audit_session(
    pool: &PgPool,
    grant_id: Uuid,
    access: &TerminalAccess,
    session_id: Uuid,
    action: &str,
    details: Value,
) -> Result<(), AppError> {
    sqlx::query(
        r#"
        INSERT INTO access_audit_logs (grant_id, employee_id, inventory_id, action, session_id, metadata)
        VALUES ((SELECT id FROM access_grants WHERE id = $1), $2, $3, $4, $5, $6)
        "#,
    )
    .bind(grant_id)
    .bind(access.employee_id)
    .bind(access.inventory_id)
    .bind(action)
    .bind(session_id.to_string())
    .bind(details)
    .execute(pool)
    .await?;
    Ok(())
}
