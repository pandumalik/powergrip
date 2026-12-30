use axum::{
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post, put},
    Json, Router,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::auth::{CurrentUser, ADMIN, ADMIN_MANAGER};
use crate::error::AppError;
use crate::services::telegram::{self, Purpose};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/telegram/bots", get(list_bots).post(add_bot))
        .route("/telegram/bots/:id", put(update_bot).delete(remove_bot))
        .route("/telegram/uses/:purpose", put(choose_bot))
        .route("/telegram/me", get(my_connections))
        .route("/telegram/me/:purpose", post(connect).delete(disconnect))
}

/// What an Admin sees. Tokens are never returned.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BotsView {
    bots: Vec<BotView>,
    uses: Vec<UseView>,
    /// A server environment token serves every purpose without a chosen bot.
    env_fallback: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BotView {
    id: Uuid,
    nickname: String,
    username: Option<String>,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct UseView {
    purpose: Purpose,
    bot_id: Option<Uuid>,
    connected: i64,
}

#[derive(Deserialize)]
struct BotDto {
    nickname: String,
    /// Required for a new bot; when editing, leaving it out keeps the current one.
    token: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UseDto {
    bot_id: Option<Uuid>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Connection {
    purpose: Purpose,
    available: bool,
    account: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Link {
    url: String,
    expires_at: DateTime<Utc>,
}

fn parse_purpose(raw: &str) -> Result<Purpose, AppError> {
    Purpose::parse(raw).ok_or_else(|| AppError::NotFound("Unknown bot purpose.".into()))
}

impl BotDto {
    fn nickname(&self) -> Result<&str, AppError> {
        let name = self.nickname.trim();
        if name.is_empty() || name.chars().count() > 50 || name.chars().any(char::is_control) {
            return Err(AppError::BadRequest(
                "Enter a nickname of up to 50 characters.".into(),
            ));
        }
        Ok(name)
    }

    fn token(&self) -> Option<&str> {
        self.token
            .as_deref()
            .map(str::trim)
            .filter(|t| !t.is_empty())
    }
}

async fn view(state: &AppState) -> Result<Json<BotsView>, AppError> {
    let loaded = telegram::load_bots(state).await?;
    // Asked at the same time, so slow answers do not add up over many bots.
    let checks: Vec<_> = loaded
        .list
        .iter()
        .map(|b| {
            let (state, token) = (state.clone(), b.token.clone());
            tokio::spawn(async move {
                match token {
                    Some(token) => telegram::identify_token(&state, &token).await,
                    None => Err(AppError::BadRequest(
                        "The stored token cannot be read. Edit the bot and enter its token again."
                            .into(),
                    )),
                }
            })
        })
        .collect();
    let mut bots = Vec::new();
    for (b, check) in loaded.list.iter().zip(checks) {
        let check = check.await.map_err(|e| AppError::Internal(e.to_string()))?;
        let (username, error) = match check {
            Ok(me) => (me.username.clone(), None),
            Err(AppError::BadRequest(e) | AppError::ServiceUnavailable(e)) => (None, Some(e)),
            Err(e) => return Err(e),
        };
        bots.push(BotView {
            id: b.id,
            nickname: b.nickname.clone(),
            username,
            error,
        });
    }
    let mut uses = Vec::new();
    for purpose in Purpose::ALL {
        uses.push(UseView {
            purpose,
            bot_id: loaded.chosen(purpose),
            connected: telegram::connected_count(&state.pool, purpose).await?,
        });
    }
    Ok(Json(BotsView {
        bots,
        uses,
        env_fallback: loaded.has_env(),
    }))
}

async fn list_bots(
    State(state): State<AppState>,
    user: CurrentUser,
) -> Result<Json<BotsView>, AppError> {
    user.require(ADMIN)?;
    view(&state).await
}

async fn add_bot(
    State(state): State<AppState>,
    user: CurrentUser,
    Json(dto): Json<BotDto>,
) -> Result<(StatusCode, Json<BotsView>), AppError> {
    user.require(ADMIN)?;
    let nickname = dto.nickname()?;
    let token = dto
        .token()
        .ok_or_else(|| AppError::BadRequest("Enter the bot token.".into()))?;
    let me = telegram::identify_token(&state, token).await?;
    telegram::add_bot(&state, nickname, token, &me).await?;
    tracing::info!(user = %user.id, bot = %me.id, "Telegram bot added");
    Ok((StatusCode::CREATED, view(&state).await?))
}

async fn update_bot(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<BotDto>,
) -> Result<Json<BotsView>, AppError> {
    user.require(ADMIN)?;
    let nickname = dto.nickname()?;
    let me = match dto.token() {
        Some(token) => Some((token, telegram::identify_token(&state, token).await?)),
        None => None,
    };
    telegram::update_bot(&state, id, nickname, me.as_ref().map(|(t, me)| (*t, me))).await?;
    tracing::info!(user = %user.id, bot = %id, "Telegram bot changed");
    view(&state).await
}

async fn remove_bot(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<Json<BotsView>, AppError> {
    user.require(ADMIN)?;
    telegram::remove_bot(&state, id).await?;
    tracing::info!(user = %user.id, bot = %id, "Telegram bot removed");
    view(&state).await
}

async fn choose_bot(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(purpose): Path<String>,
    Json(dto): Json<UseDto>,
) -> Result<Json<BotsView>, AppError> {
    user.require(ADMIN)?;
    let purpose = parse_purpose(&purpose)?;
    telegram::choose_bot(&state, purpose, dto.bot_id).await?;
    tracing::info!(user = %user.id, purpose = purpose.as_str(), "Telegram bot chosen");
    view(&state).await
}

async fn my_connections(
    State(state): State<AppState>,
    user: CurrentUser,
) -> Result<Json<Vec<Connection>>, AppError> {
    let bots = telegram::load_bots(&state).await?;
    let mut mine = Vec::new();
    for purpose in Purpose::ALL {
        if purpose == Purpose::Monitoring && !user.is_privileged() {
            continue;
        }
        mine.push(Connection {
            purpose,
            available: bots.token(purpose).is_some(),
            account: telegram::connected_account(&state.pool, user.id, purpose).await?,
        });
    }
    Ok(Json(mine))
}

async fn connect(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(purpose): Path<String>,
) -> Result<Json<Link>, AppError> {
    let purpose = parse_purpose(&purpose)?;
    if purpose == Purpose::Monitoring {
        user.require(ADMIN_MANAGER)?;
    }
    let bot = telegram::bot_for(&state, purpose).await?;
    let me = telegram::identify(&bot).await?;
    let (code, expires_at) = telegram::create_link_code(&state.pool, user.id, purpose).await?;
    Ok(Json(Link {
        url: format!("https://t.me/{}?start={code}", me.username()),
        expires_at,
    }))
}

async fn disconnect(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(purpose): Path<String>,
) -> Result<StatusCode, AppError> {
    telegram::disconnect(&state.pool, user.id, parse_purpose(&purpose)?).await?;
    Ok(StatusCode::NO_CONTENT)
}
