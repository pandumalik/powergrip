//! TimeBot: PostgreSQL timesheet repository, Telegram message handlers, and weekday cron scheduler.
//! Which bot is used, who is connected and the polling tasks are in `telegram.rs`.

use std::path::PathBuf;

use chrono::NaiveDate;
use sqlx::{PgPool, Postgres, QueryBuilder};
use teloxide::prelude::*;
use teloxide::types::InputFile;
use tokio_cron_scheduler::{Job, JobScheduler};
use uuid::Uuid;

use crate::config::AppConfig;
use crate::models::{TelegramProfile, TimesheetEntry, TimesheetFilter};
use crate::services::telegram::{self, deliver, Purpose, EMPLOYED, PRIVILEGED};
use crate::services::timesheet_excel;
use crate::services::timesheet_parser::{self, ParsedEntry, TEMPLATE_TEXT};
use crate::state::AppState;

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

// ============================================================================
// PostgreSQL Repository Functions
// ============================================================================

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

pub async fn insert_telegram_entries(
    pool: &PgPool,
    telegram_id: i64,
    employee_id: Option<Uuid>,
    work_date: NaiveDate,
    entries: &[ParsedEntry],
) -> Result<Vec<i64>, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let mut ids = Vec::with_capacity(entries.len());

    for entry in entries {
        let id: i64 = sqlx::query_scalar(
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
        .fetch_one(&mut *tx)
        .await?;

        ids.push(id);
    }

    tx.commit().await?;
    Ok(ids)
}

#[allow(clippy::too_many_arguments)]
pub async fn insert_web_entry(
    pool: &PgPool,
    employee_id: Uuid,
    work_date: NaiveDate,
    client_name: &str,
    activity: &str,
    duration_raw: &str,
    duration_minutes: Option<i32>,
    status: &str,
) -> Result<TimesheetEntry, sqlx::Error> {
    let telegram_id: Option<i64> = sqlx::query_scalar(
        "SELECT telegram_id FROM telegram_profiles WHERE employee_id = $1 LIMIT 1",
    )
    .bind(employee_id)
    .fetch_optional(pool)
    .await?;

    let id: i64 = sqlx::query_scalar(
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
    .bind(client_name.trim())
    .bind(activity.trim())
    .bind(duration_raw.trim())
    .bind(duration_minutes)
    .bind(status.trim())
    .fetch_one(pool)
    .await?;

    sqlx::query_as::<_, TimesheetEntry>(
        r#"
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
        WHERE t.id = $1
        "#,
    )
    .bind(id)
    .fetch_one(pool)
    .await
}

pub async fn query_entries(
    pool: &PgPool,
    filter: &TimesheetFilter,
) -> Result<Vec<TimesheetEntry>, sqlx::Error> {
    let mut qb: QueryBuilder<Postgres> = QueryBuilder::new(
        r#"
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
        WHERE 1=1
        "#,
    );

    if let Some(from) = filter
        .from_date
        .as_deref()
        .and_then(|s| NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").ok())
    {
        qb.push(" AND t.work_date >= ").push_bind(from);
    }
    if let Some(to) = filter
        .to_date
        .as_deref()
        .and_then(|s| NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").ok())
    {
        qb.push(" AND t.work_date <= ").push_bind(to);
    }
    if let Some(tid) = filter.telegram_id {
        qb.push(" AND t.telegram_id = ").push_bind(tid);
    }
    if let Some(eid) = filter.employee_id {
        qb.push(" AND COALESCE(t.employee_id, tp.employee_id) = ")
            .push_bind(eid);
    }
    if let Some(client) = filter
        .client
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        qb.push(" AND LOWER(t.client_name) LIKE LOWER(")
            .push_bind(format!("%{client}%"))
            .push(")");
    }
    if let Some(status) = filter
        .status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        qb.push(" AND LOWER(t.status) LIKE LOWER(")
            .push_bind(format!("%{status}%"))
            .push(")");
    }

    qb.push(" ORDER BY t.work_date DESC, employee_name ASC, t.id ASC");

    qb.build_query_as::<TimesheetEntry>().fetch_all(pool).await
}

async fn entries_on(
    pool: &PgPool,
    employee_id: Option<Uuid>,
    date: NaiveDate,
) -> Result<Vec<TimesheetEntry>, sqlx::Error> {
    let day = Some(date.to_string());
    let filter = TimesheetFilter {
        from_date: day.clone(),
        to_date: day,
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

// ============================================================================
// Blasts & EOD Recaps
// ============================================================================

pub async fn send_morning_blast(
    bot: &Bot,
    pool: &PgPool,
    config: &AppConfig,
) -> Result<BlastReport, String> {
    let profiles = list_active_telegram_profiles(pool)
        .await
        .map_err(|e| e.to_string())?;
    let today = config.timebot_today();
    let mut report = BlastReport::default();

    for emp in profiles {
        let name = emp
            .linked_employee_name
            .as_deref()
            .unwrap_or(&emp.full_name);
        let text = format!(
            "Good morning, {name}! ({today})\n\
             Have a productive workday ahead. Don't forget to note your work timesheet as you go.\n\n\
             Reply anytime using this format:\n\n{TEMPLATE_TEXT}"
        );

        match deliver(bot, pool, Purpose::Timesheet, emp.telegram_id, &text).await {
            Ok(()) => report.sent += 1,
            Err(_) => report.failed += 1,
        }
    }

    tracing::info!(
        sent = report.sent,
        failed = report.failed,
        "TimeBot morning reminder blast finished"
    );
    Ok(report)
}

pub async fn send_afternoon_blast(
    bot: &Bot,
    pool: &PgPool,
    config: &AppConfig,
) -> Result<BlastReport, String> {
    let profiles = list_active_telegram_profiles(pool)
        .await
        .map_err(|e| e.to_string())?;
    let today = config.timebot_today();
    let mut report = BlastReport::default();

    for emp in profiles {
        let name = emp
            .linked_employee_name
            .as_deref()
            .unwrap_or(&emp.full_name);
        let existing = entries_on(pool, emp.employee_id, today)
            .await
            .unwrap_or_default();

        let text = if existing.is_empty() {
            format!(
                "Afternoon reminder, {name}! ({today})\n\
                 You haven't logged any timesheet entries today yet.\n\
                 Please submit your timesheet before end of day:\n\n{TEMPLATE_TEXT}"
            )
        } else {
            let total_mins: i64 = existing
                .iter()
                .filter_map(|e| e.duration_minutes.map(i64::from))
                .sum();
            let dur_hint = if total_mins > 0 {
                format!(" ({})", timesheet_parser::format_minutes(total_mins))
            } else {
                String::new()
            };
            format!(
                "Afternoon reminder, {name}! ({today})\n\
                 You currently have {} logged {} today{dur_hint}.\n\
                 If you have additional tasks to add, send them before EOD, or check /today to review.",
                existing.len(),
                if existing.len() == 1 { "entry" } else { "entries" }
            )
        };

        match deliver(bot, pool, Purpose::Timesheet, emp.telegram_id, &text).await {
            Ok(()) => report.sent += 1,
            Err(_) => report.failed += 1,
        }
    }

    tracing::info!(
        sent = report.sent,
        failed = report.failed,
        "TimeBot afternoon reminder blast finished"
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
    let date_str = date.format("%Y-%m-%d").to_string();
    let entries = query_entries(
        pool,
        &TimesheetFilter {
            from_date: Some(date_str.clone()),
            to_date: Some(date_str.clone()),
            ..Default::default()
        },
    )
    .await
    .map_err(|e| e.to_string())?;

    let missing = missing_profiles_for_date(pool, date)
        .await
        .map_err(|e| e.to_string())?;

    let xlsx_path =
        timesheet_excel::write_daily_export(&config.timebot_export_dir, date, &entries, &missing)?;

    let total_mins: i64 = entries
        .iter()
        .filter_map(|e| e.duration_minutes.map(i64::from))
        .sum();

    let mut summary = format!(
        "PowerGrip Daily Timesheet Recap — {date_str}\n\
         Entries logged: {}\n\
         Total duration: {}\n\
         Missing submissions: {}",
        entries.len(),
        timesheet_parser::format_minutes(total_mins),
        missing.len()
    );

    if !missing.is_empty() {
        let names = missing
            .iter()
            .map(|e| e.linked_employee_name.as_deref().unwrap_or(&e.full_name))
            .collect::<Vec<_>>()
            .join(", ");
        summary.push_str(&format!("\nNot submitted: {names}"));
    }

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

// ============================================================================
// Scheduler & Message Handlers
// ============================================================================

pub async fn start_scheduler(bot: Bot, state: AppState) -> Result<JobScheduler, String> {
    let sched = JobScheduler::new().await.map_err(|e| e.to_string())?;
    let tz = state.config.timebot_timezone;

    {
        let cron = state.config.timebot_morning_cron.clone();
        let b = bot.clone();
        let st = state.clone();
        let job = Job::new_async_tz(cron.as_str(), tz, move |_uuid, _lock| {
            let b = b.clone();
            let st = st.clone();
            Box::pin(async move {
                tracing::info!("Running scheduled TimeBot morning reminder blast");
                if let Err(err) = send_morning_blast(&b, &st.pool, &st.config).await {
                    tracing::error!("Scheduled morning blast failed: {}", err);
                }
            })
        })
        .map_err(|e| format!("Invalid TIMEBOT_MORNING_CRON '{cron}': {e}"))?;
        sched.add(job).await.map_err(|e| e.to_string())?;
    }

    {
        let cron = state.config.timebot_afternoon_cron.clone();
        let b = bot.clone();
        let st = state.clone();
        let job = Job::new_async_tz(cron.as_str(), tz, move |_uuid, _lock| {
            let b = b.clone();
            let st = st.clone();
            Box::pin(async move {
                tracing::info!("Running scheduled TimeBot afternoon reminder blast");
                if let Err(err) = send_afternoon_blast(&b, &st.pool, &st.config).await {
                    tracing::error!("Scheduled afternoon blast failed: {}", err);
                }
            })
        })
        .map_err(|e| format!("Invalid TIMEBOT_AFTERNOON_CRON '{cron}': {e}"))?;
        sched.add(job).await.map_err(|e| e.to_string())?;
    }

    {
        let cron = state.config.timebot_eod_recap_cron.clone();
        let b = bot.clone();
        let st = state.clone();
        let job = Job::new_async_tz(cron.as_str(), tz, move |_uuid, _lock| {
            let b = b.clone();
            let st = st.clone();
            Box::pin(async move {
                tracing::info!("Running scheduled TimeBot EOD Excel recap");
                match send_eod_recap(&b, &st.pool, &st.config).await {
                    Ok(report) => tracing::info!(
                        path = %report.path.display(),
                        sent = report.sent,
                        failed = report.failed,
                        "Scheduled EOD recap finished"
                    ),
                    Err(err) => tracing::error!("Scheduled EOD recap failed: {}", err),
                }
            })
        })
        .map_err(|e| format!("Invalid TIMEBOT_EOD_RECAP_CRON '{cron}': {e}"))?;
        sched.add(job).await.map_err(|e| e.to_string())?;
    }

    sched.start().await.map_err(|e| e.to_string())?;
    tracing::info!(
        timezone = %tz,
        morning = %state.config.timebot_morning_cron,
        afternoon = %state.config.timebot_afternoon_cron,
        eod_recap = %state.config.timebot_eod_recap_cron,
        "TimeBot weekday scheduler started"
    );
    Ok(sched)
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
            bot.send_message(msg.chat.id, TEMPLATE_TEXT)
                .await
                .map_err(|e| e.to_string())?;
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
                bot.send_message(
                    msg.chat.id,
                    format!(
                        "You have not logged any timesheet entries for {today}.\n\nUse this format to log:\n{TEMPLATE_TEXT}"
                    ),
                )
                .await
                .map_err(|e| e.to_string())?;
            } else {
                let mut total_mins = 0i64;
                let mut lines = vec![format!("Your timesheet for {today}:")];
                for e in &entries {
                    total_mins += i64::from(e.duration_minutes.unwrap_or(0));
                    lines.push(format!(
                        "#{} | {} | {} | {} | {}",
                        e.id, e.client_name, e.activity, e.duration_raw, e.status
                    ));
                }
                if total_mins > 0 {
                    lines.push(format!(
                        "\nTotal tracked duration: {}",
                        timesheet_parser::format_minutes(total_mins)
                    ));
                }
                lines.push("Tip: use /delete <id> to remove an entry.".to_string());
                bot.send_message(msg.chat.id, lines.join("\n"))
                    .await
                    .map_err(|e| e.to_string())?;
            }
        }

        "/delete" => {
            let Some(id_str) = args.first() else {
                bot.send_message(msg.chat.id, "Usage: /delete <entry_id>")
                    .await
                    .map_err(|e| e.to_string())?;
                return Ok(());
            };
            let Ok(entry_id) = id_str.parse::<i64>() else {
                bot.send_message(msg.chat.id, "Entry ID must be a number.")
                    .await
                    .map_err(|e| e.to_string())?;
                return Ok(());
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

            let reply = if deleted {
                format!("Deleted entry #{entry_id}.")
            } else {
                format!("Entry #{entry_id} not found (or does not belong to you).")
            };
            bot.send_message(msg.chat.id, reply)
                .await
                .map_err(|e| e.to_string())?;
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
            bot.send_message(msg.chat.id, help)
                .await
                .map_err(|e| e.to_string())?;
        }

        "/employees" => {
            if !require_admin(bot, msg, is_admin).await? {
                return Ok(());
            }
            let profiles = list_telegram_profiles(&state.pool)
                .await
                .map_err(|e| e.to_string())?;
            if profiles.is_empty() {
                bot.send_message(msg.chat.id, "No employees registered yet.")
                    .await
                    .map_err(|e| e.to_string())?;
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
                bot.send_message(msg.chat.id, lines.join("\n"))
                    .await
                    .map_err(|e| e.to_string())?;
            }
        }

        "/deactivate" => {
            if !require_admin(bot, msg, is_admin).await? {
                return Ok(());
            }
            let Some(id_str) = args.first() else {
                bot.send_message(msg.chat.id, "Usage: /deactivate <telegram_id>")
                    .await
                    .map_err(|e| e.to_string())?;
                return Ok(());
            };
            let Ok(target_id) = id_str.parse::<i64>() else {
                bot.send_message(msg.chat.id, "Telegram ID must be a number.")
                    .await
                    .map_err(|e| e.to_string())?;
                return Ok(());
            };
            if telegram::disconnect_account(&state.pool, target_id, Purpose::Timesheet)
                .await
                .map_err(|e| e.to_string())?
            {
                bot.send_message(msg.chat.id, format!("Employee {target_id} disconnected."))
                    .await
                    .map_err(|e| e.to_string())?;
            } else {
                bot.send_message(
                    msg.chat.id,
                    format!("Employee {target_id} is not connected."),
                )
                .await
                .map_err(|e| e.to_string())?;
            }
        }

        "/recap" => {
            if !require_admin(bot, msg, is_admin).await? {
                return Ok(());
            }
            let date = match args.first() {
                Some(raw) => match NaiveDate::parse_from_str(raw, "%Y-%m-%d") {
                    Ok(d) => d,
                    Err(_) => {
                        bot.send_message(msg.chat.id, "Invalid date format. Use YYYY-MM-DD.")
                            .await
                            .map_err(|e| e.to_string())?;
                        return Ok(());
                    }
                },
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
            let kind = args.first().copied().unwrap_or("").to_ascii_lowercase();
            let report = match kind.as_str() {
                "morning" => send_morning_blast(bot, &state.pool, &state.config).await?,
                "afternoon" => send_afternoon_blast(bot, &state.pool, &state.config).await?,
                _ => {
                    bot.send_message(msg.chat.id, "Usage: /blast morning  OR  /blast afternoon")
                        .await
                        .map_err(|e| e.to_string())?;
                    return Ok(());
                }
            };
            bot.send_message(
                msg.chat.id,
                format!(
                    "Blast ({kind}) complete: {} sent, {} failed.",
                    report.sent, report.failed
                ),
            )
            .await
            .map_err(|e| e.to_string())?;
        }

        _ => {
            bot.send_message(
                msg.chat.id,
                "Unknown command. Use /help to see available commands.",
            )
            .await
            .map_err(|e| e.to_string())?;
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
            let total_mins: i64 = today_entries
                .iter()
                .filter_map(|e| e.duration_minutes.map(i64::from))
                .sum();

            let mut lines = vec![format!(
                "Saved {} timesheet {} for {today}:",
                parsed.len(),
                if parsed.len() == 1 {
                    "entry"
                } else {
                    "entries"
                },
            )];
            for (id, entry) in ids.iter().zip(parsed.iter()) {
                lines.push(format!(
                    "- #{id} | {} | {} | {} | {}",
                    entry.client, entry.activity, entry.duration_raw, entry.status
                ));
            }
            if total_mins > 0 {
                lines.push(format!(
                    "\nTotal logged today: {} ({} entries)",
                    timesheet_parser::format_minutes(total_mins),
                    today_entries.len()
                ));
            }
            bot.send_message(msg.chat.id, lines.join("\n"))
                .await
                .map_err(|e| e.to_string())?;
        }
        Err(err) => {
            let reply = format!(
                "Could not parse your timesheet: {err}\n\nPlease use this format:\n{TEMPLATE_TEXT}"
            );
            bot.send_message(msg.chat.id, reply)
                .await
                .map_err(|e| e.to_string())?;
        }
    }

    Ok(())
}

async fn reply(bot: &Bot, msg: &Message, text: &str) -> Result<(), String> {
    bot.send_message(msg.chat.id, text)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

async fn require_admin(bot: &Bot, msg: &Message, is_admin: bool) -> Result<bool, String> {
    if !is_admin {
        bot.send_message(msg.chat.id, "This command is restricted to admins.")
            .await
            .map_err(|e| e.to_string())?;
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
