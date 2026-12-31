//! TimeBot: PostgreSQL timesheet repository, Telegram message handlers, and weekday cron scheduler.
//! Which bot is used, who is connected and the polling tasks are in `telegram.rs`.

use std::path::PathBuf;

use chrono::NaiveDate;
use sqlx::{PgConnection, PgPool};
use teloxide::prelude::*;
use teloxide::types::InputFile;
use tokio_cron_scheduler::{Job, JobScheduler};
use uuid::Uuid;

use crate::config::AppConfig;
use crate::input::non_blank;
use crate::models::{total_minutes, TelegramProfile, TimesheetEntry, TimesheetFilter};
use crate::services::telegram::{self, deliver, Purpose, EMPLOYED, PRIVILEGED};
use crate::services::timesheet_excel;
use crate::services::timesheet_parser::{self, ParsedEntry, TEMPLATE_TEXT};
use crate::state::AppState;

/// Telegram rejects captions over 1024 characters.
const MAX_CAPTION_CHARS: usize = 1000;

#[derive(Debug, Default)]
pub struct BlastReport {
    pub sent: usize,
    pub failed: usize,
}

#[derive(Debug)]
pub struct RecapReport {
    pub path: PathBuf,
    pub sent: usize,
    pub failed: usize,
}

/// Reads profiles with `is_active` meaning "connected by a current employee"; append `WHERE`.
fn select_profiles(rest: &str) -> String {
    format!(
        r#"
        SELECT * FROM (
            SELECT
                tp.telegram_id,
                tp.employee_id,
                tp.username,
                tp.full_name,
                COALESCE(tp.is_active AND {EMPLOYED}, FALSE) AS is_active,
                COALESCE({PRIVILEGED}, FALSE) AS is_admin,
                CASE WHEN e.id IS NOT NULL THEN TRIM(e.first_name || ' ' || e.last_name) ELSE NULL END AS linked_employee_name,
                e.email AS linked_employee_email,
                tp.created_at,
                tp.updated_at
            FROM telegram_profiles tp
            LEFT JOIN employees e ON e.id = tp.employee_id
        ) p {rest}
        "#
    )
}

pub async fn get_telegram_profile(
    pool: &PgPool,
    telegram_id: i64,
) -> Result<Option<TelegramProfile>, sqlx::Error> {
    sqlx::query_as(&select_profiles("WHERE telegram_id = $1"))
        .bind(telegram_id)
        .fetch_optional(pool)
        .await
}

pub async fn list_telegram_profiles(pool: &PgPool) -> Result<Vec<TelegramProfile>, sqlx::Error> {
    sqlx::query_as(&select_profiles("ORDER BY is_active DESC, full_name"))
        .fetch_all(pool)
        .await
}

pub async fn list_active_telegram_profiles(
    pool: &PgPool,
) -> Result<Vec<TelegramProfile>, sqlx::Error> {
    sqlx::query_as(&select_profiles("WHERE is_active ORDER BY full_name"))
        .fetch_all(pool)
        .await
}

async fn insert_entry(
    db: &mut PgConnection,
    telegram_id: Option<i64>,
    employee_id: Option<Uuid>,
    work_date: NaiveDate,
    entry: &ParsedEntry,
) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar(
        r#"
        INSERT INTO timesheet_entries
            (telegram_id, employee_id, work_date, client_name, activity, duration_raw, duration_minutes, status)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id
        "#,
    )
    .bind(telegram_id)
    .bind(employee_id)
    .bind(work_date)
    .bind(&entry.client)
    .bind(&entry.activity)
    .bind(&entry.duration_raw)
    .bind(entry.duration_minutes)
    .bind(&entry.status)
    .fetch_one(db)
    .await
}

async fn insert_telegram_entries(
    pool: &PgPool,
    telegram_id: i64,
    employee_id: Option<Uuid>,
    work_date: NaiveDate,
    entries: &[ParsedEntry],
) -> Result<Vec<i64>, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let mut ids = Vec::with_capacity(entries.len());
    for entry in entries {
        ids.push(insert_entry(&mut tx, Some(telegram_id), employee_id, work_date, entry).await?);
    }
    tx.commit().await?;
    Ok(ids)
}

pub async fn insert_web_entry(
    pool: &PgPool,
    employee_id: Uuid,
    work_date: NaiveDate,
    entry: &ParsedEntry,
) -> Result<TimesheetEntry, sqlx::Error> {
    let mut tx = pool.begin().await?;
    // Someone who changed Telegram accounts has more than one; the connected one counts.
    let telegram_id: Option<i64> = sqlx::query_scalar(
        "SELECT telegram_id FROM telegram_profiles WHERE employee_id = $1
         ORDER BY is_active DESC, updated_at DESC LIMIT 1",
    )
    .bind(employee_id)
    .fetch_optional(&mut *tx)
    .await?;
    let id = insert_entry(&mut tx, telegram_id, Some(employee_id), work_date, entry).await?;
    let saved = sqlx::query_as(&format!("{ENTRY_SELECT} WHERE t.id = $1"))
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(saved)
}

const ENTRY_SELECT: &str = r#"
    SELECT
        t.id,
        t.telegram_id,
        COALESCE(t.employee_id, tp.employee_id) AS employee_id,
        COALESCE(
            NULLIF(TRIM(e.first_name || ' ' || e.last_name), ''),
            tp.full_name,
            'Unknown'
        ) AS employee_name,
        tp.username AS employee_username,
        t.work_date,
        t.client_name,
        t.activity,
        t.duration_raw,
        t.duration_minutes,
        t.status,
        t.created_at
    FROM timesheet_entries t
    LEFT JOIN telegram_profiles tp ON tp.telegram_id = t.telegram_id
    LEFT JOIN employees e ON e.id = COALESCE(t.employee_id, tp.employee_id)
"#;

/// Lists entries; blank filters are ignored.
pub async fn query_entries(
    pool: &PgPool,
    filter: &TimesheetFilter,
) -> Result<Vec<TimesheetEntry>, sqlx::Error> {
    let contains = |text: &Option<String>| non_blank(text.clone()).map(|t| format!("%{t}%"));
    sqlx::query_as(&format!(
        r#"{ENTRY_SELECT}
        WHERE ($1::date IS NULL OR t.work_date >= $1)
          AND ($2::date IS NULL OR t.work_date <= $2)
          AND ($3::bigint IS NULL OR t.telegram_id = $3)
          AND ($4::uuid IS NULL OR COALESCE(t.employee_id, tp.employee_id) = $4)
          AND ($5::text IS NULL OR t.client_name ILIKE $5)
          AND ($6::text IS NULL OR t.status ILIKE $6)
        ORDER BY t.work_date DESC, employee_name ASC, t.id ASC"#
    ))
    .bind(filter.from_date)
    .bind(filter.to_date)
    .bind(filter.telegram_id)
    .bind(filter.employee_id)
    .bind(contains(&filter.client))
    .bind(contains(&filter.status))
    .fetch_all(pool)
    .await
}

/// The entries of one day, of everyone or of one employee.
pub async fn entries_on(
    pool: &PgPool,
    employee_id: Option<Uuid>,
    date: NaiveDate,
) -> Result<Vec<TimesheetEntry>, sqlx::Error> {
    let filter = TimesheetFilter {
        from_date: Some(date),
        to_date: Some(date),
        employee_id,
        ..Default::default()
    };
    query_entries(pool, &filter).await
}

pub async fn delete_entry_by_id(pool: &PgPool, entry_id: i64) -> Result<bool, sqlx::Error> {
    let res = sqlx::query("DELETE FROM timesheet_entries WHERE id = $1")
        .bind(entry_id)
        .execute(pool)
        .await?;
    Ok(res.rows_affected() > 0)
}

pub async fn get_entry_owner(
    pool: &PgPool,
    entry_id: i64,
) -> Result<Option<Option<Uuid>>, sqlx::Error> {
    sqlx::query_scalar(
        r#"
        SELECT COALESCE(t.employee_id, tp.employee_id)
        FROM timesheet_entries t
        LEFT JOIN telegram_profiles tp ON tp.telegram_id = t.telegram_id
        WHERE t.id = $1
        "#,
    )
    .bind(entry_id)
    .fetch_optional(pool)
    .await
}

pub async fn missing_profiles_for_date(
    pool: &PgPool,
    work_date: NaiveDate,
) -> Result<Vec<TelegramProfile>, sqlx::Error> {
    sqlx::query_as(&select_profiles(
        "WHERE is_active AND NOT EXISTS (
             SELECT 1 FROM timesheet_entries t
             WHERE t.work_date = $1
               AND (t.telegram_id = p.telegram_id OR t.employee_id = p.employee_id)
         )
         ORDER BY full_name",
    ))
    .bind(work_date)
    .fetch_all(pool)
    .await
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Blast {
    Morning,
    Afternoon,
}

impl Blast {
    pub fn parse(raw: &str) -> Option<Blast> {
        match raw.to_ascii_lowercase().as_str() {
            "morning" => Some(Blast::Morning),
            "afternoon" => Some(Blast::Afternoon),
            _ => None,
        }
    }

    fn text(self, name: &str, today: NaiveDate, logged: &[&TimesheetEntry]) -> String {
        match (self, logged) {
            (Blast::Morning, _) => format!(
                "Good morning, {name}! ({today})\n\
                 Have a productive workday ahead. Don't forget to note your work timesheet as you go.\n\n\
                 Reply anytime using this format:\n\n{TEMPLATE_TEXT}"
            ),
            (Blast::Afternoon, []) => format!(
                "Afternoon reminder, {name}! ({today})\n\
                 You haven't logged any timesheet entries today yet.\n\
                 Please submit your timesheet before end of day:\n\n{TEMPLATE_TEXT}"
            ),
            (Blast::Afternoon, logged) => {
                let minutes = total_minutes(logged.iter().copied());
                let duration = if minutes > 0 {
                    format!(" ({})", timesheet_parser::format_minutes(minutes))
                } else {
                    String::new()
                };
                format!(
                    "Afternoon reminder, {name}! ({today})\n\
                     You currently have {} today{duration}.\n\
                     If you have additional tasks to add, send them before EOD, or check /today to review.",
                    count(logged.len(), "logged ")
                )
            }
        }
    }
}

/// `1 entry`, `2 entries`, with an optional word before the noun.
fn count(n: usize, word: &str) -> String {
    format!("{n} {word}{}", if n == 1 { "entry" } else { "entries" })
}

/// Sends the morning or afternoon reminder to everyone who is connected.
pub async fn send_blast(
    bot: &Bot,
    pool: &PgPool,
    config: &AppConfig,
    blast: Blast,
) -> Result<BlastReport, sqlx::Error> {
    let today = config.timebot_today();
    let entries = entries_on(pool, None, today).await?;
    let mut report = BlastReport::default();
    for person in list_active_telegram_profiles(pool).await? {
        let logged: Vec<&TimesheetEntry> = entries
            .iter()
            .filter(|e| e.employee_id == person.employee_id)
            .collect();
        let text = blast.text(person.display_name(), today, &logged);
        match deliver(bot, pool, Purpose::Timesheet, person.telegram_id, &text).await {
            Ok(()) => report.sent += 1,
            Err(_) => report.failed += 1,
        }
    }
    tracing::info!(
        ?blast,
        sent = report.sent,
        failed = report.failed,
        "TimeBot reminder blast finished"
    );
    Ok(report)
}

pub async fn send_eod_recap(
    bot: &Bot,
    pool: &PgPool,
    config: &AppConfig,
) -> Result<RecapReport, String> {
    let today = config.timebot_today();
    let mut targets = config.timebot_recap_targets();
    if targets.is_empty() {
        targets = list_active_telegram_profiles(pool)
            .await
            .map_err(|e| e.to_string())?
            .iter()
            .filter(|p| p.is_admin)
            .map(|p| p.telegram_id)
            .collect();
    }
    send_eod_recap_to_targets(bot, pool, config, today, &targets).await
}

pub async fn send_eod_recap_to_targets(
    bot: &Bot,
    pool: &PgPool,
    config: &AppConfig,
    date: NaiveDate,
    targets: &[i64],
) -> Result<RecapReport, String> {
    let entries = entries_on(pool, None, date)
        .await
        .map_err(|e| e.to_string())?;
    let missing = missing_profiles_for_date(pool, date)
        .await
        .map_err(|e| e.to_string())?;
    let xlsx_path =
        timesheet_excel::write_daily_export(&config.timebot_export_dir, date, &entries, &missing)?;

    let mut summary = format!(
        "PowerGrip Daily Timesheet Recap — {date}\n\
         Entries logged: {}\n\
         Total duration: {}\n\
         Missing submissions: {}",
        entries.len(),
        timesheet_parser::format_minutes(total_minutes(&entries)),
        missing.len()
    );
    if !missing.is_empty() {
        let names: Vec<_> = missing.iter().map(TelegramProfile::display_name).collect();
        summary.push_str("\nNot submitted: ");
        summary.push_str(&names.join(", "));
    }
    // The workbook lists everyone, so a long list may be cut off here.
    let summary: String = summary.chars().take(MAX_CAPTION_CHARS).collect();

    let mut sent = 0usize;
    let mut failed = 0usize;

    for &target_id in targets {
        let doc = InputFile::file(&xlsx_path);
        match bot
            .send_document(ChatId(target_id), doc)
            .caption(summary.clone())
            .await
        {
            Ok(_) => sent += 1,
            Err(err) => {
                tracing::warn!(target_id, error = %err, "Failed to send EOD Excel recap");
                failed += 1;
            }
        }
    }

    Ok(RecapReport {
        path: xlsx_path,
        sent,
        failed,
    })
}

pub async fn start_scheduler(bot: Bot, state: AppState) -> Result<JobScheduler, String> {
    let sched = JobScheduler::new().await.map_err(|e| e.to_string())?;
    let config = &state.config;
    // `None` is the recap at the end of the day.
    for (variable, cron, blast) in [
        (
            "TIMEBOT_MORNING_CRON",
            &config.timebot_morning_cron,
            Some(Blast::Morning),
        ),
        (
            "TIMEBOT_AFTERNOON_CRON",
            &config.timebot_afternoon_cron,
            Some(Blast::Afternoon),
        ),
        (
            "TIMEBOT_EOD_RECAP_CRON",
            &config.timebot_eod_recap_cron,
            None,
        ),
    ] {
        let (bot, state) = (bot.clone(), state.clone());
        let job = Job::new_async_tz(cron.as_str(), config.timebot_timezone, move |_, _| {
            Box::pin(run_scheduled(bot.clone(), state.clone(), blast))
        })
        .map_err(|e| format!("Invalid {variable} '{cron}': {e}"))?;
        sched.add(job).await.map_err(|e| e.to_string())?;
    }

    sched.start().await.map_err(|e| e.to_string())?;
    tracing::info!(
        timezone = %config.timebot_timezone,
        morning = %config.timebot_morning_cron,
        afternoon = %config.timebot_afternoon_cron,
        eod_recap = %config.timebot_eod_recap_cron,
        "TimeBot weekday scheduler started"
    );
    Ok(sched)
}

async fn run_scheduled(bot: Bot, state: AppState, blast: Option<Blast>) {
    if let Some(blast) = blast {
        if let Err(err) = send_blast(&bot, &state.pool, &state.config, blast).await {
            tracing::error!("Scheduled {blast:?} blast failed: {err}");
        }
        return;
    }
    match send_eod_recap(&bot, &state.pool, &state.config).await {
        Ok(report) => tracing::info!(
            path = %report.path.display(),
            sent = report.sent,
            failed = report.failed,
            "Scheduled EOD recap finished"
        ),
        Err(err) => tracing::error!("Scheduled EOD recap failed: {}", err),
    }
}

pub async fn handle_message(
    bot: Bot,
    msg: Message,
    state: AppState,
    purposes: Vec<Purpose>,
) -> ResponseResult<()> {
    // Timesheets are personal: never register or answer a group.
    if !msg.chat.is_private() {
        return Ok(());
    }
    let Some(text) = msg.text() else {
        return Ok(());
    };
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(());
    }

    if trimmed.starts_with('/') {
        if let Err(err) = handle_command(&bot, &msg, trimmed, &state, &purposes).await {
            tracing::error!(error = %err, chat_id = msg.chat.id.0, "TimeBot command failed");
            let _ = bot
                .send_message(msg.chat.id, "Something went wrong. Please try again later.")
                .await;
        }
        return Ok(());
    }

    if !purposes.contains(&Purpose::Timesheet) {
        bot.send_message(msg.chat.id, ALERTS_ONLY).await?;
        return Ok(());
    }

    if let Err(err) = handle_timesheet_submission(&bot, &msg, trimmed, &state).await {
        tracing::error!(error = %err, chat_id = msg.chat.id.0, "Timesheet submission failed");
        let _ = bot
            .send_message(
                msg.chat.id,
                "Could not save your timesheet. Please try again later.",
            )
            .await;
    }

    Ok(())
}

const CONNECT_HINT: &str = "This chat is not connected to PowerGrip. Open PowerGrip, go to Settings > Telegram, choose Enable and open the link.";
const ALERTS_ONLY: &str = "This bot only sends monitoring alerts. Send /stop to turn them off.";

async fn handle_command(
    bot: &Bot,
    msg: &Message,
    text: &str,
    state: &AppState,
    purposes: &[Purpose],
) -> Result<(), String> {
    let mut parts = text.split_whitespace();
    let raw_cmd = parts.next().unwrap_or("");
    let cmd = raw_cmd
        .split('@')
        .next()
        .unwrap_or(raw_cmd)
        .to_ascii_lowercase();
    let args: Vec<&str> = parts.collect();
    let chat_id = msg.chat.id.0;
    let profile = get_telegram_profile(&state.pool, chat_id)
        .await
        .map_err(|e| e.to_string())?
        .filter(|p| p.is_active);
    let is_admin =
        state.config.is_timebot_admin(chat_id) || profile.as_ref().is_some_and(|p| p.is_admin);

    if !matches!(cmd.as_str(), "/start" | "/stop") {
        if !purposes.contains(&Purpose::Timesheet) {
            return reply(bot, msg, ALERTS_ONLY).await;
        }
        if profile.is_none() && !is_admin {
            return reply(bot, msg, CONNECT_HINT).await;
        }
    }

    match cmd.as_str() {
        "/start" => {
            let (username, full_name) = extract_user_identity(msg);
            let linked = match args.first() {
                Some(code) => telegram::redeem_code(
                    &state.pool,
                    code,
                    purposes,
                    chat_id,
                    username.as_deref(),
                    &full_name,
                )
                .await
                .map_err(|e| e.to_string())?,
                None => None,
            };
            let text = match linked {
                Some((Purpose::Timesheet, name)) => format!(
                    "Connected, {name}. You will get a private reminder every weekday morning and afternoon.\n\n\
                     To log your work anytime, reply using this format:\n\n{TEMPLATE_TEXT}\n\n\
                     Use /help to see all commands, or /stop to turn this off."
                ),
                Some((Purpose::Monitoring, name)) => format!(
                    "Connected, {name}. Monitoring alerts will be sent here. Use /stop to turn them off."
                ),
                None if !args.is_empty() => "This link has expired or was already used. Open PowerGrip, go to Settings > Telegram and choose Enable to get a new one.".to_string(),
                None if profile.is_some() && purposes.contains(&Purpose::Timesheet) => {
                    "You are connected. Use /help to see all commands.".to_string()
                }
                None => CONNECT_HINT.to_string(),
            };
            reply(bot, msg, &text).await?;
        }

        "/stop" => {
            for &purpose in purposes {
                telegram::disconnect_account(&state.pool, chat_id, purpose)
                    .await
                    .map_err(|e| e.to_string())?;
            }
            reply(
                bot,
                msg,
                "Turned off. This bot will not message you anymore. You can enable it again in PowerGrip, under Settings > Telegram.",
            )
            .await?;
        }

        "/template" => {
            reply(bot, msg, TEMPLATE_TEXT).await?;
        }

        "/today" => {
            let today = state.config.timebot_today();
            let Some(profile) = &profile else {
                return reply(bot, msg, CONNECT_HINT).await;
            };
            let entries = entries_on(&state.pool, profile.employee_id, today)
                .await
                .map_err(|e| e.to_string())?;

            if entries.is_empty() {
                reply(bot, msg, &format!(
                        "You have not logged any timesheet entries for {today}.\n\nUse this format to log:\n{TEMPLATE_TEXT}"
                    )).await?;
            } else {
                let mut lines = vec![format!("Your timesheet for {today}:")];
                for e in &entries {
                    lines.push(format!(
                        "#{} | {} | {} | {} | {}",
                        e.id, e.client_name, e.activity, e.duration_raw, e.status
                    ));
                }
                let total_mins = total_minutes(&entries);
                if total_mins > 0 {
                    lines.push(format!(
                        "\nTotal tracked duration: {}",
                        timesheet_parser::format_minutes(total_mins)
                    ));
                }
                lines.push("Tip: use /delete <id> to remove an entry.".to_string());
                reply(bot, msg, &lines.join("\n")).await?;
            }
        }

        "/delete" => {
            let Some(id_str) = args.first() else {
                return reply(bot, msg, "Usage: /delete <entry_id>").await;
            };
            let Ok(entry_id) = id_str.parse::<i64>() else {
                return reply(bot, msg, "Entry ID must be a number.").await;
            };

            let owner = get_entry_owner(&state.pool, entry_id)
                .await
                .map_err(|e| e.to_string())?;
            let own = profile.as_ref().and_then(|p| p.employee_id);
            let allowed = is_admin || (own.is_some() && owner == Some(own));
            let deleted = allowed
                && delete_entry_by_id(&state.pool, entry_id)
                    .await
                    .map_err(|e| e.to_string())?;

            let text = if deleted {
                format!("Deleted entry #{entry_id}.")
            } else {
                format!("Entry #{entry_id} not found (or does not belong to you).")
            };
            reply(bot, msg, &text).await?;
        }

        "/help" => {
            let mut help = String::from(
                "PowerGrip TimeBot Commands:\n\
                 /stop - Stop reminders and disconnect\n\
                 /template - Get copy-pasteable timesheet format\n\
                 /today - View your entries logged today\n\
                 /delete <id> - Delete one of your entries\n\
                 /help - Show this help message\n\n\
                 Timesheet format (you can send multiple entries in one message):\n",
            );
            help.push_str(TEMPLATE_TEXT);

            if is_admin {
                help.push_str(
                    "\n\nAdmin Commands:\n\
                     /employees - List registered employees\n\
                     /deactivate <telegram_id> - Disconnect an employee\n\
                     /recap [YYYY-MM-DD] - Generate & send Excel recap\n\
                     /blast <morning|afternoon> - Send reminder blast now",
                );
            }
            reply(bot, msg, &help).await?;
        }

        "/employees" => {
            if !require_admin(bot, msg, is_admin).await? {
                return Ok(());
            }
            let profiles = list_telegram_profiles(&state.pool)
                .await
                .map_err(|e| e.to_string())?;
            if profiles.is_empty() {
                reply(bot, msg, "No employees registered yet.").await?;
            } else {
                let mut lines = vec![format!(
                    "Registered Telegram profiles ({}):",
                    profiles.len()
                )];
                for e in profiles {
                    let badge = if e.is_active { "ACTIVE" } else { "INACTIVE" };
                    let role = if e.is_admin { " [ADMIN]" } else { "" };
                    let uname = e
                        .username
                        .as_deref()
                        .map(|u| format!(" (@{u})"))
                        .unwrap_or_default();
                    lines.push(format!(
                        "- [{badge}]{role} {}{uname} — ID: {}",
                        e.full_name, e.telegram_id
                    ));
                }
                reply(bot, msg, &lines.join("\n")).await?;
            }
        }

        "/deactivate" => {
            if !require_admin(bot, msg, is_admin).await? {
                return Ok(());
            }
            let Some(id_str) = args.first() else {
                return reply(bot, msg, "Usage: /deactivate <telegram_id>").await;
            };
            let Ok(target_id) = id_str.parse::<i64>() else {
                return reply(bot, msg, "Telegram ID must be a number.").await;
            };
            if telegram::disconnect_account(&state.pool, target_id, Purpose::Timesheet)
                .await
                .map_err(|e| e.to_string())?
            {
                reply(bot, msg, &format!("Employee {target_id} disconnected.")).await?;
            } else {
                reply(bot, msg, &format!("Employee {target_id} is not connected.")).await?;
            }
        }

        "/recap" => {
            if !require_admin(bot, msg, is_admin).await? {
                return Ok(());
            }
            let date = match args.first().map(|raw| raw.parse::<NaiveDate>()) {
                Some(Ok(date)) => date,
                Some(Err(_)) => {
                    return reply(bot, msg, "Invalid date format. Use YYYY-MM-DD.").await;
                }
                None => state.config.timebot_today(),
            };

            let report =
                send_eod_recap_to_targets(bot, &state.pool, &state.config, date, &[chat_id])
                    .await?;
            tracing::info!(
                path = %report.path.display(),
                date = %date,
                sent = report.sent,
                failed = report.failed,
                "Manual TimeBot recap sent"
            );
        }

        "/blast" => {
            if !require_admin(bot, msg, is_admin).await? {
                return Ok(());
            }
            let kind = args.first().copied().unwrap_or("");
            let Some(blast) = Blast::parse(kind) else {
                return reply(bot, msg, "Usage: /blast morning  OR  /blast afternoon").await;
            };
            let report = send_blast(bot, &state.pool, &state.config, blast)
                .await
                .map_err(|e| e.to_string())?;
            reply(
                bot,
                msg,
                &format!(
                    "Blast ({kind}) complete: {} sent, {} failed.",
                    report.sent, report.failed
                ),
            )
            .await?;
        }

        _ => {
            reply(
                bot,
                msg,
                "Unknown command. Use /help to see available commands.",
            )
            .await?;
        }
    }

    Ok(())
}

async fn handle_timesheet_submission(
    bot: &Bot,
    msg: &Message,
    text: &str,
    state: &AppState,
) -> Result<(), String> {
    let chat_id = msg.chat.id.0;
    let Some(emp) = get_telegram_profile(&state.pool, chat_id)
        .await
        .map_err(|e| e.to_string())?
        .filter(|p| p.is_active)
    else {
        return reply(bot, msg, CONNECT_HINT).await;
    };

    match timesheet_parser::parse_timesheet_message(text) {
        Ok(parsed) => {
            let today = state.config.timebot_today();
            let ids =
                insert_telegram_entries(&state.pool, chat_id, emp.employee_id, today, &parsed)
                    .await
                    .map_err(|e| e.to_string())?;
            let today_entries = entries_on(&state.pool, emp.employee_id, today)
                .await
                .map_err(|e| e.to_string())?;
            let total_mins = total_minutes(&today_entries);

            let mut lines = vec![format!(
                "Saved {} for {today}:",
                count(parsed.len(), "timesheet "),
            )];
            for (id, entry) in ids.iter().zip(parsed.iter()) {
                lines.push(format!(
                    "- #{id} | {} | {} | {} | {}",
                    entry.client, entry.activity, entry.duration_raw, entry.status
                ));
            }
            if total_mins > 0 {
                lines.push(format!(
                    "\nTotal logged today: {} ({})",
                    timesheet_parser::format_minutes(total_mins),
                    count(today_entries.len(), "")
                ));
            }
            reply(bot, msg, &lines.join("\n")).await?;
        }
        Err(err) => {
            let text = format!(
                "Could not parse your timesheet: {err}\n\nPlease use this format:\n{TEMPLATE_TEXT}"
            );
            reply(bot, msg, &text).await?;
        }
    }

    Ok(())
}

async fn reply(bot: &Bot, msg: &Message, text: &str) -> Result<(), String> {
    let text: String = text.chars().take(telegram::MAX_MESSAGE_CHARS).collect();
    bot.send_message(msg.chat.id, text)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

async fn require_admin(bot: &Bot, msg: &Message, is_admin: bool) -> Result<bool, String> {
    if !is_admin {
        reply(bot, msg, "This command is restricted to admins.").await?;
        return Ok(false);
    }
    Ok(true)
}

fn extract_user_identity(msg: &Message) -> (Option<String>, String) {
    if let Some(user) = msg.from.as_ref() {
        let username = user.username.clone();
        let full_name = match &user.last_name {
            Some(last) if !last.is_empty() => format!("{} {}", user.first_name, last),
            _ => user.first_name.clone(),
        };
        (username, full_name)
    } else {
        (None, format!("User {}", msg.chat.id.0))
    }
}
