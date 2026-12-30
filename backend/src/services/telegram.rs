//! Telegram bots: which bot serves which purpose, who is connected, and the running bot tasks.

use std::collections::HashMap;
use std::sync::LazyLock;
use std::time::Duration;

use chrono::{DateTime, Utc};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{PgConnection, PgPool};
use teloxide::error_handlers::LoggingErrorHandler;
use teloxide::prelude::*;
use teloxide::types::Me;
use teloxide::update_listeners::polling_default;
use teloxide::{ApiError, RequestError};
use tokio::sync::watch;
use tokio::task::{JoinHandle, JoinSet};
use uuid::Uuid;

use super::timebot;
use crate::config::AppConfig;
use crate::error::AppError;
use crate::state::AppState;

/// SQL condition on `employees e`; keep in line with `auth::is_active_employment_status`.
pub const EMPLOYED: &str = "e.employment_status::text IN ('ACTIVE', 'PROBATION', 'ON_LEAVE')";
/// SQL condition on `employees e`; keep in line with `auth::Role::parse`.
pub const PRIVILEGED: &str = "LOWER(TRIM(e.metadata->>'role')) IN ('admin', 'manager')";

const LINK_MINUTES: i32 = 15;
const RETRY: Duration = Duration::from_secs(30);

// The token becomes part of the request URL, so its shape is checked first.
static TOKEN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\d{5,20}:[A-Za-z0-9_-]{30,60}$").expect("valid token regex"));

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Purpose {
    Timesheet,
    Monitoring,
}

impl Purpose {
    pub const ALL: [Purpose; 2] = [Purpose::Timesheet, Purpose::Monitoring];

    pub fn as_str(self) -> &'static str {
        match self {
            Purpose::Timesheet => "timesheet",
            Purpose::Monitoring => "monitoring",
        }
    }

    pub fn parse(raw: &str) -> Option<Purpose> {
        Self::ALL.into_iter().find(|p| p.as_str() == raw)
    }

    pub fn label(self) -> &'static str {
        match self {
            Purpose::Timesheet => "Timesheets",
            Purpose::Monitoring => "Monitoring",
        }
    }
}

// ============================================================================
// Which bot serves which purpose
// ============================================================================

pub struct RegisteredBot {
    pub id: Uuid,
    pub nickname: String,
    /// None when it cannot be decrypted, e.g. after CREDENTIALS_ENCRYPTION_KEY changed.
    pub token: Option<String>,
}

#[derive(Default)]
pub struct Bots {
    pub list: Vec<RegisteredBot>,
    uses: HashMap<Purpose, Uuid>,
    /// `TIMEBOT_TELEGRAM_TOKEN`, used for every purpose without a chosen bot.
    env: Option<String>,
}

impl Bots {
    /// The registered bot an Admin chose for a purpose.
    pub fn chosen(&self, purpose: Purpose) -> Option<Uuid> {
        self.uses.get(&purpose).copied()
    }

    pub fn token(&self, purpose: Purpose) -> Option<&str> {
        match self.chosen(purpose) {
            Some(id) => self.list.iter().find(|b| b.id == id)?.token.as_deref(),
            None => self.env.as_deref(),
        }
    }

    pub fn has_env(&self) -> bool {
        self.env.is_some()
    }

    fn bot_id(&self, purpose: Purpose) -> Option<&str> {
        self.token(purpose).map(bot_id)
    }

    /// One entry per distinct bot, with everything it is used for.
    fn distinct(&self) -> Vec<(String, Vec<Purpose>)> {
        let mut bots: Vec<(String, Vec<Purpose>)> = Vec::new();
        for purpose in Purpose::ALL {
            let Some(token) = self.token(purpose) else {
                continue;
            };
            match bots.iter_mut().find(|(t, _)| bot_id(t) == bot_id(token)) {
                Some((_, purposes)) => purposes.push(purpose),
                None => bots.push((token.to_string(), vec![purpose])),
            }
        }
        bots
    }
}

/// A token is `<bot id>:<secret>`; the id stays the same when the secret is replaced.
fn bot_id(token: &str) -> &str {
    token.split(':').next().unwrap_or(token)
}

async fn load(state: &AppState, db: &mut PgConnection) -> Result<Bots, sqlx::Error> {
    let rows: Vec<(Uuid, String, Value)> =
        sqlx::query_as("SELECT id, nickname, token FROM telegram_bots ORDER BY LOWER(nickname)")
            .fetch_all(&mut *db)
            .await?;
    let uses: Vec<(String, Uuid)> = sqlx::query_as("SELECT purpose, bot_id FROM telegram_bot_uses")
        .fetch_all(&mut *db)
        .await?;
    let list = rows
        .into_iter()
        .map(|(id, nickname, stored)| {
            let token = match state.cipher.decrypt(&stored) {
                Ok(Value::String(token)) => Some(token),
                Ok(_) => None,
                Err(e) => {
                    tracing::error!("Cannot read the token of bot {id}: {e}");
                    None
                }
            };
            RegisteredBot {
                id,
                nickname,
                token,
            }
        })
        .collect();
    Ok(Bots {
        list,
        uses: uses
            .into_iter()
            .filter_map(|(p, id)| Some((Purpose::parse(&p)?, id)))
            .collect(),
        env: state.config.timebot_telegram_token.clone(),
    })
}

pub async fn load_bots(state: &AppState) -> Result<Bots, sqlx::Error> {
    load(state, &mut *state.pool.acquire().await?).await
}

fn build_bot(config: &AppConfig, token: &str) -> Bot {
    let bot = Bot::new(token);
    match &config.telegram_api_url {
        Some(url) => bot.set_api_url(url.clone()),
        None => bot,
    }
}

pub async fn bot_for(state: &AppState, purpose: Purpose) -> Result<Bot, AppError> {
    load_bots(state)
        .await?
        .token(purpose)
        .map(|token| build_bot(&state.config, token))
        .ok_or_else(|| {
            AppError::ServiceUnavailable(format!(
                "No Telegram bot is set up for {}. An Admin can choose one in Settings > Telegram.",
                purpose.label().to_lowercase()
            ))
        })
}

/// Asks Telegram who the bot is, which also proves that its token works.
pub async fn identify(bot: &Bot) -> Result<Me, AppError> {
    match tokio::time::timeout(Duration::from_secs(8), bot.get_me().send()).await {
        Ok(Ok(me)) => Ok(me),
        Ok(Err(RequestError::Api(ApiError::InvalidToken))) => Err(AppError::BadRequest(
            "Telegram does not recognize this bot token. Copy it again from @BotFather.".into(),
        )),
        Ok(Err(e)) => {
            tracing::warn!("Telegram getMe failed: {e}");
            Err(AppError::ServiceUnavailable(
                "Telegram could not be reached. Try again in a moment.".into(),
            ))
        }
        Err(_) => Err(AppError::ServiceUnavailable(
            "Telegram did not answer in time. Try again in a moment.".into(),
        )),
    }
}

pub async fn identify_token(state: &AppState, token: &str) -> Result<Me, AppError> {
    if !TOKEN.is_match(token) {
        return Err(AppError::BadRequest(
            "This is not a bot token. It looks like 123456789:AAE... and comes from @BotFather."
                .into(),
        ));
    }
    identify(&build_bot(&state.config, token)).await
}

/// The unique constraints on `telegram_bots`, as messages people can act on.
fn on_duplicate(e: sqlx::Error) -> AppError {
    match &e {
        sqlx::Error::Database(db) if db.is_unique_violation() => {
            AppError::Conflict(if db.constraint() == Some("idx_telegram_bots_nickname") {
                "Another bot already has this nickname.".into()
            } else {
                "This bot is already in the list.".into()
            })
        }
        _ => e.into(),
    }
}

/// Adds a bot whose token was accepted by Telegram.
pub async fn add_bot(
    state: &AppState,
    nickname: &str,
    token: &str,
    me: &Me,
) -> Result<(), AppError> {
    let encrypted = state
        .cipher
        .encrypt(&json!(token))
        .map_err(AppError::Internal)?;
    sqlx::query("INSERT INTO telegram_bots (nickname, telegram_id, token) VALUES ($1, $2, $3)")
        .bind(nickname)
        .bind(me.id.0 as i64)
        .bind(encrypted)
        .execute(&state.pool)
        .await
        .map_err(on_duplicate)?;
    Ok(())
}

/// Renames a bot and optionally replaces its token with a new one for the same bot.
pub async fn update_bot(
    state: &AppState,
    id: Uuid,
    nickname: &str,
    new_token: Option<(&str, &Me)>,
) -> Result<(), AppError> {
    let telegram_id: i64 =
        sqlx::query_scalar("SELECT telegram_id FROM telegram_bots WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(bot_not_found)?;
    if new_token.is_some_and(|(_, me)| me.id.0 as i64 != telegram_id) {
        return Err(AppError::BadRequest(
            "This token belongs to a different bot. Add it as a new bot instead.".into(),
        ));
    }
    let encrypted = new_token
        .map(|(token, _)| state.cipher.encrypt(&json!(token)))
        .transpose()
        .map_err(AppError::Internal)?;
    sqlx::query(
        "UPDATE telegram_bots SET nickname = $2, token = COALESCE($3, token) WHERE id = $1",
    )
    .bind(id)
    .bind(nickname)
    .bind(encrypted)
    .execute(&state.pool)
    .await
    .map_err(on_duplicate)?;
    if new_token.is_some() {
        state.bots_changed.notify_one();
    }
    Ok(())
}

fn bot_not_found() -> AppError {
    AppError::NotFound("Bot not found. It may have been removed already.".into())
}

/// Removes a bot that no purpose uses.
pub async fn remove_bot(state: &AppState, id: Uuid) -> Result<(), AppError> {
    let done = sqlx::query("DELETE FROM telegram_bots WHERE id = $1")
        .bind(id)
        .execute(&state.pool)
        .await
        .map_err(|e| match &e {
            sqlx::Error::Database(db) if db.is_foreign_key_violation() => AppError::Conflict(
                "This bot is in use. Choose another bot or None for its messages first.".into(),
            ),
            _ => e.into(),
        })?;
    if done.rows_affected() == 0 {
        return Err(bot_not_found());
    }
    Ok(())
}

/// Chooses which bot serves a purpose, or none. If that changes the bot, the people connected for
/// the purpose are disconnected, because a bot can only write to people who started it.
pub async fn choose_bot(
    state: &AppState,
    purpose: Purpose,
    bot: Option<Uuid>,
) -> Result<(), AppError> {
    let mut tx = state.pool.begin().await?;
    sqlx::query("LOCK TABLE telegram_bot_uses IN EXCLUSIVE MODE")
        .execute(&mut *tx)
        .await?;
    let before = load(state, &mut tx).await?;
    if let Some(id) = bot {
        if !before.list.iter().any(|b| b.id == id) {
            return Err(bot_not_found());
        }
        sqlx::query(
            "INSERT INTO telegram_bot_uses (purpose, bot_id) VALUES ($1, $2)
             ON CONFLICT (purpose) DO UPDATE SET bot_id = $2",
        )
        .bind(purpose.as_str())
        .bind(id)
        .execute(&mut *tx)
        .await?;
    } else {
        sqlx::query("DELETE FROM telegram_bot_uses WHERE purpose = $1")
            .bind(purpose.as_str())
            .execute(&mut *tx)
            .await?;
    }
    let after = load(state, &mut tx).await?;
    if before.bot_id(purpose) != after.bot_id(purpose) {
        disconnect_everyone(&mut tx, purpose).await?;
    }
    tx.commit().await?;
    state.bots_changed.notify_one();
    Ok(())
}

async fn disconnect_everyone(tx: &mut PgConnection, purpose: Purpose) -> Result<(), sqlx::Error> {
    let sql = match purpose {
        Purpose::Timesheet => "UPDATE telegram_profiles SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP WHERE is_active",
        Purpose::Monitoring => "DELETE FROM telegram_alert_subscribers",
    };
    sqlx::query(sql).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM telegram_link_codes WHERE purpose = $1")
        .bind(purpose.as_str())
        .execute(&mut *tx)
        .await?;
    Ok(())
}

// ============================================================================
// Who is connected
// ============================================================================

/// The Telegram account an employee has connected for a purpose.
pub async fn connected_account(
    pool: &PgPool,
    employee_id: Uuid,
    purpose: Purpose,
) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar(match purpose {
        Purpose::Timesheet => {
            "SELECT COALESCE('@' || username, full_name) FROM telegram_profiles
             WHERE employee_id = $1 AND is_active LIMIT 1"
        }
        Purpose::Monitoring => {
            "SELECT account FROM telegram_alert_subscribers WHERE employee_id = $1"
        }
    })
    .bind(employee_id)
    .fetch_optional(pool)
    .await
}

pub async fn connected_count(pool: &PgPool, purpose: Purpose) -> Result<i64, sqlx::Error> {
    let sql = match purpose {
        Purpose::Timesheet => format!(
            "SELECT COUNT(*) FROM telegram_profiles tp JOIN employees e ON e.id = tp.employee_id
             WHERE tp.is_active AND {EMPLOYED}"
        ),
        Purpose::Monitoring => format!(
            "SELECT COUNT(*) FROM telegram_alert_subscribers s JOIN employees e ON e.id = s.employee_id
             WHERE {EMPLOYED} AND {PRIVILEGED}"
        ),
    };
    sqlx::query_scalar(&sql).fetch_one(pool).await
}

/// Creates the one-time code for a personal link, replacing the previous one.
pub async fn create_link_code(
    pool: &PgPool,
    employee_id: Uuid,
    purpose: Purpose,
) -> Result<(String, DateTime<Utc>), sqlx::Error> {
    sqlx::query_as(
        "INSERT INTO telegram_link_codes (employee_id, purpose, code, expires_at)
         VALUES ($1, $2, $3, CURRENT_TIMESTAMP + make_interval(mins => $4))
         ON CONFLICT (employee_id, purpose) DO UPDATE SET code = $3, expires_at = EXCLUDED.expires_at
         RETURNING code, expires_at",
    )
    .bind(employee_id)
    .bind(purpose.as_str())
    .bind(Uuid::new_v4().simple().to_string())
    .bind(LINK_MINUTES)
    .fetch_one(pool)
    .await
}

/// Uses up a code sent as `/start <code>` and connects the sender to the employee who made it.
/// Returns the purpose and the employee's name, or None if the code is not valid for this bot.
pub async fn redeem_code(
    pool: &PgPool,
    code: &str,
    purposes: &[Purpose],
    telegram_id: i64,
    username: Option<&str>,
    full_name: &str,
) -> Result<Option<(Purpose, String)>, sqlx::Error> {
    let names: Vec<&str> = purposes.iter().map(|p| p.as_str()).collect();
    let mut tx = pool.begin().await?;
    let found: Option<(String, Uuid, String)> = sqlx::query_as(&format!(
        "DELETE FROM telegram_link_codes c USING employees e
         WHERE c.code = $1 AND c.purpose = ANY($2) AND c.expires_at > CURRENT_TIMESTAMP
           AND e.id = c.employee_id AND {EMPLOYED}
         RETURNING c.purpose, e.id, TRIM(e.first_name || ' ' || e.last_name)"
    ))
    .bind(code)
    .bind(names)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((purpose, employee_id, name)) = found else {
        return Ok(None);
    };
    let Some(purpose) = Purpose::parse(&purpose) else {
        return Ok(None);
    };
    match purpose {
        Purpose::Timesheet => {
            sqlx::query(
                "UPDATE telegram_profiles SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP
                 WHERE employee_id = $1 AND telegram_id <> $2",
            )
            .bind(employee_id)
            .bind(telegram_id)
            .execute(&mut *tx)
            .await?;
            sqlx::query(
                "INSERT INTO telegram_profiles (telegram_id, employee_id, username, full_name, is_active)
                 VALUES ($1, $2, $3, $4, TRUE)
                 ON CONFLICT (telegram_id) DO UPDATE
                 SET employee_id = $2, username = $3, full_name = $4, is_active = TRUE,
                     updated_at = CURRENT_TIMESTAMP",
            )
            .bind(telegram_id)
            .bind(employee_id)
            .bind(username)
            .bind(full_name)
            .execute(&mut *tx)
            .await?;
        }
        Purpose::Monitoring => {
            sqlx::query(
                "INSERT INTO telegram_alert_subscribers (employee_id, telegram_id, account)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (employee_id) DO UPDATE SET telegram_id = $2, account = $3",
            )
            .bind(employee_id)
            .bind(telegram_id)
            .bind(username.map_or_else(|| full_name.to_string(), |u| format!("@{u}")))
            .execute(&mut *tx)
            .await?;
        }
    }
    tx.commit().await?;
    Ok(Some((purpose, name)))
}

/// Turns a purpose off for an employee, from Settings.
pub async fn disconnect(
    pool: &PgPool,
    employee_id: Uuid,
    purpose: Purpose,
) -> Result<(), sqlx::Error> {
    sqlx::query(match purpose {
        Purpose::Timesheet => {
            "UPDATE telegram_profiles SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP WHERE employee_id = $1"
        }
        Purpose::Monitoring => "DELETE FROM telegram_alert_subscribers WHERE employee_id = $1",
    })
    .bind(employee_id)
    .execute(pool)
    .await?;
    Ok(())
}

/// Turns a purpose off for a Telegram account. Returns whether it was on.
pub async fn disconnect_account(
    pool: &PgPool,
    telegram_id: i64,
    purpose: Purpose,
) -> Result<bool, sqlx::Error> {
    let done = sqlx::query(match purpose {
        Purpose::Timesheet => {
            "UPDATE telegram_profiles SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = $1 AND is_active"
        }
        Purpose::Monitoring => "DELETE FROM telegram_alert_subscribers WHERE telegram_id = $1",
    })
    .bind(telegram_id)
    .execute(pool)
    .await?;
    Ok(done.rows_affected() > 0)
}

/// Everyone who gets monitoring alerts: `TIMEBOT_ADMIN_CHAT_IDS` plus connected Admins and Managers.
pub async fn alert_recipients(pool: &PgPool, config: &AppConfig) -> Result<Vec<i64>, sqlx::Error> {
    let connected: Vec<i64> = sqlx::query_scalar(&format!(
        "SELECT s.telegram_id FROM telegram_alert_subscribers s
         JOIN employees e ON e.id = s.employee_id WHERE {EMPLOYED} AND {PRIVILEGED}"
    ))
    .fetch_all(pool)
    .await?;
    let mut all = config.timebot_admin_chat_ids.clone();
    all.extend(connected);
    all.sort_unstable();
    all.dedup();
    Ok(all)
}

/// Sends a private message. Someone who blocked or never started the bot is disconnected.
pub async fn deliver(
    bot: &Bot,
    pool: &PgPool,
    purpose: Purpose,
    telegram_id: i64,
    text: &str,
) -> Result<(), String> {
    let Err(error) = bot.send_message(ChatId(telegram_id), text).await else {
        return Ok(());
    };
    tracing::warn!(telegram_id, %error, "Failed to send a {} message", purpose.as_str());
    if matches!(
        error,
        RequestError::Api(
            ApiError::BotBlocked
                | ApiError::UserDeactivated
                | ApiError::ChatNotFound
                | ApiError::CantInitiateConversation
        )
    ) {
        if let Err(e) = disconnect_account(pool, telegram_id, purpose).await {
            tracing::error!("Could not disconnect Telegram account {telegram_id}: {e}");
        }
    }
    Err(error.to_string())
}

// ============================================================================
// Running bots
// ============================================================================

/// Runs one polling task per distinct bot and the reminder schedule, and restarts them when an
/// Admin changes a bot.
pub fn spawn_bots(state: AppState, mut shutdown: watch::Receiver<bool>) -> JoinHandle<()> {
    tokio::spawn(async move {
        loop {
            let (stop_tx, stop_rx) = watch::channel(false);
            let mut running = JoinSet::new();
            let mut scheduler = None;
            let loaded = load_bots(&state).await;
            let failed = loaded.is_err();
            match loaded {
                Ok(bots) => {
                    for (token, purposes) in bots.distinct() {
                        let bot = build_bot(&state.config, &token);
                        tracing::info!(bot_id = bot_id(&token), ?purposes, "Starting Telegram bot");
                        running.spawn(run_bot(bot, purposes, state.clone(), stop_rx.clone()));
                    }
                    if let Some(token) = bots.token(Purpose::Timesheet) {
                        let bot = build_bot(&state.config, token);
                        match timebot::start_scheduler(bot, state.clone()).await {
                            Ok(s) => scheduler = Some(s),
                            Err(e) => tracing::error!("Failed to start the reminder schedule: {e}"),
                        }
                    }
                }
                Err(e) => tracing::error!("Could not load the Telegram bots: {e}"),
            }

            let restart = tokio::select! {
                () = state.bots_changed.notified() => true,
                () = tokio::time::sleep(RETRY), if failed => true,
                () = stopped(&mut shutdown) => false,
            };

            if let Some(mut s) = scheduler {
                if let Err(e) = s.shutdown().await {
                    tracing::warn!("Error stopping the reminder schedule: {e}");
                }
            }
            let _ = stop_tx.send(true);
            while running.join_next().await.is_some() {}
            if !restart {
                return;
            }
        }
    })
}

async fn stopped(signal: &mut watch::Receiver<bool>) {
    let _ = signal.wait_for(|stop| *stop).await;
}

async fn run_bot(
    bot: Bot,
    purposes: Vec<Purpose>,
    state: AppState,
    mut stop: watch::Receiver<bool>,
) {
    loop {
        let handler = Update::filter_message().endpoint(timebot::handle_message);
        let mut dispatcher = Dispatcher::builder(bot.clone(), handler)
            .dependencies(dptree::deps![state.clone(), purposes.clone()])
            .default_handler(|_| async {})
            .build();
        let shutdown = dispatcher.shutdown_token();
        let run = async {
            let listener = polling_default(bot.clone()).await;
            let on_error = LoggingErrorHandler::with_custom_text("Telegram polling failed");
            dispatcher
                .try_dispatch_with_listener(listener, on_error)
                .await
        };
        tokio::pin!(run);
        tokio::select! {
            result = &mut run => {
                if let Err(e) = result {
                    tracing::warn!("Telegram bot could not start, retrying in {}s: {e}", RETRY.as_secs());
                }
            }
            () = stopped(&mut stop) => {
                // Finishing the current poll confirms handled messages, so none is saved twice.
                // Fails when polling had not begun; then there is nothing to finish.
                if let Ok(done) = shutdown.shutdown() {
                    let _ = tokio::join!(run, done);
                }
                return;
            }
        }
        tokio::select! {
            () = tokio::time::sleep(RETRY) => {}
            () = stopped(&mut stop) => return,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Purpose::{Monitoring, Timesheet};

    #[test]
    fn resolves_which_bot_serves_each_purpose() {
        let (a, b, broken) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
        let bots = |uses: &[(Purpose, Uuid)], env: Option<&str>| Bots {
            list: [(a, Some("2:a")), (b, Some("3:b")), (broken, None)]
                .map(|(id, token)| RegisteredBot {
                    id,
                    nickname: "x".into(),
                    token: token.map(Into::into),
                })
                .into(),
            uses: uses.iter().copied().collect(),
            env: env.map(Into::into),
        };
        assert!(bots(&[], None).distinct().is_empty());
        assert_eq!(bots(&[], Some("1:env")).distinct().len(), 1);

        let two = bots(&[(Timesheet, a), (Monitoring, b)], Some("1:env"));
        assert_eq!(two.token(Timesheet), Some("2:a"));
        assert_eq!(two.token(Monitoring), Some("3:b"));
        assert_eq!(two.distinct().len(), 2);

        let shared = bots(&[(Timesheet, a), (Monitoring, a)], None);
        assert_eq!(
            shared.distinct(),
            vec![("2:a".into(), vec![Timesheet, Monitoring])],
            "a shared bot is polled once"
        );
        let unreadable = bots(&[(Timesheet, broken)], Some("1:env"));
        assert_eq!(
            unreadable.token(Timesheet),
            None,
            "never swaps in another bot"
        );
    }

    #[test]
    fn only_accepts_text_shaped_like_a_token() {
        assert!(TOKEN.is_match("123456789:AAEabcdefghijklmnopqrstuvwxyz_-12345"));
        for bad in [
            "",
            "123456789",
            "123456789:short",
            "123456789:../../../../../../../../../../../etc",
        ] {
            assert!(!TOKEN.is_match(bad), "{bad}");
        }
    }
}
