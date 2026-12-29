//! TimeBot: PostgreSQL timesheet repository, Telegram bot handlers, and weekday cron scheduler.

use std::path::PathBuf;

use chrono::NaiveDate;
use sqlx::{PgPool, Postgres, QueryBuilder};
use teloxide::prelude::*;
use teloxide::types::InputFile;
use tokio::sync::watch;
use tokio::task::JoinHandle;
use tokio_cron_scheduler::{Job, JobScheduler};
use uuid::Uuid;

use crate::config::AppConfig;
use crate::models::{TelegramProfile, TimesheetEntry, TimesheetFilter};
use crate::patch::Patch;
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

pub async fn upsert_telegram_profile(
    pool: &PgPool,
    telegram_id: i64,
    username: Option<&str>,
    full_name: &str,
    default_active: bool,
    is_admin: bool,
) -> Result<(TelegramProfile, bool), sqlx::Error> {
    let existing = get_telegram_profile(pool, telegram_id).await?;
    if let Some(emp) = existing {
        let active = if is_admin { true } else { emp.is_active };
        let admin = emp.is_admin || is_admin;
        sqlx::query(
            r#"
            UPDATE telegram_profiles
            SET username = $2, is_active = $3, is_admin = $4, updated_at = CURRENT_TIMESTAMP
            WHERE telegram_id = $1
            "#,
        )
        .bind(telegram_id)
        .bind(username)
        .bind(active)
        .bind(admin)
        .execute(pool)
        .await?;

        let updated = get_telegram_profile(pool, telegram_id)
            .await?
            .ok_or(sqlx::Error::RowNotFound)?;
        Ok((updated, false))
    } else {
        let active = is_admin || default_active;
        sqlx::query(
            r#"
            INSERT INTO telegram_profiles (telegram_id, username, full_name, is_active, is_admin)
            VALUES ($1, $2, $3, $4, $5)
            "#,
        )
        .bind(telegram_id)
        .bind(username)
        .bind(full_name)
        .bind(active)
        .bind(is_admin)
        .execute(pool)
        .await?;

        let created = get_telegram_profile(pool, telegram_id)
            .await?
            .ok_or(sqlx::Error::RowNotFound)?;
        Ok((created, true))
    }
}

pub async fn get_telegram_profile(
    pool: &PgPool,
    telegram_id: i64,
) -> Result<Option<TelegramProfile>, sqlx::Error> {
    sqlx::query_as::<_, TelegramProfile>(
        r#"
        SELECT
            tp.telegram_id,
            tp.employee_id,
            tp.username,
            tp.full_name,
            tp.is_active,
            tp.is_admin,
            CASE WHEN e.id IS NOT NULL THEN TRIM(e.first_name || ' ' || e.last_name) ELSE NULL END AS linked_employee_name,
            e.email AS linked_employee_email,
            tp.created_at,
            tp.updated_at
        FROM telegram_profiles tp
        LEFT JOIN employees e ON e.id = tp.employee_id
        WHERE tp.telegram_id = $1
        "#,
    )
    .bind(telegram_id)
    .fetch_optional(pool)
    .await
}

pub async fn list_telegram_profiles(pool: &PgPool) -> Result<Vec<TelegramProfile>, sqlx::Error> {
    sqlx::query_as::<_, TelegramProfile>(
        r#"
        SELECT
            tp.telegram_id,
            tp.employee_id,
            tp.username,
            tp.full_name,
            tp.is_active,
            tp.is_admin,
            CASE WHEN e.id IS NOT NULL THEN TRIM(e.first_name || ' ' || e.last_name) ELSE NULL END AS linked_employee_name,
            e.email AS linked_employee_email,
            tp.created_at,
            tp.updated_at
        FROM telegram_profiles tp
        LEFT JOIN employees e ON e.id = tp.employee_id
        ORDER BY tp.is_active DESC, tp.full_name ASC
        "#,
    )
    .fetch_all(pool)
    .await
}

pub async fn list_active_telegram_profiles(
    pool: &PgPool,
) -> Result<Vec<TelegramProfile>, sqlx::Error> {
    sqlx::query_as::<_, TelegramProfile>(
        r#"
        SELECT
            tp.telegram_id,
            tp.employee_id,
            tp.username,
            tp.full_name,
            tp.is_active,
            tp.is_admin,
            CASE WHEN e.id IS NOT NULL THEN TRIM(e.first_name || ' ' || e.last_name) ELSE NULL END AS linked_employee_name,
            e.email AS linked_employee_email,
            tp.created_at,
            tp.updated_at
        FROM telegram_profiles tp
        LEFT JOIN employees e ON e.id = tp.employee_id
        WHERE tp.is_active = TRUE
        ORDER BY tp.full_name ASC
        "#,
    )
    .fetch_all(pool)
    .await
}

pub async fn set_profile_active(
    pool: &PgPool,
    telegram_id: i64,
    is_active: bool,
) -> Result<bool, sqlx::Error> {
    let res = sqlx::query(
        "UPDATE telegram_profiles SET is_active = $2, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = $1",
    )
    .bind(telegram_id)
    .bind(is_active)
    .execute(pool)
    .await?;
    Ok(res.rows_affected() > 0)
}

pub async fn update_profile(
    pool: &PgPool,
    telegram_id: i64,
    is_active: Option<bool>,
    full_name: Option<&str>,
    employee_id: &Patch<Uuid>,
) -> Result<Option<TelegramProfile>, sqlx::Error> {
    if let Some(active) = is_active {
        sqlx::query(
            "UPDATE telegram_profiles SET is_active = $2, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = $1",
        )
        .bind(telegram_id)
        .bind(active)
        .execute(pool)
        .await?;
    }
    if let Some(name) = full_name.map(str::trim).filter(|s| !s.is_empty()) {
        sqlx::query(
            "UPDATE telegram_profiles SET full_name = $2, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = $1",
        )
        .bind(telegram_id)
        .bind(name)
        .execute(pool)
        .await?;
    }
    match employee_id {
        Patch::Missing => {}
        Patch::Null => {
            sqlx::query(
                "UPDATE telegram_profiles SET employee_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = $1",
            )
            .bind(telegram_id)
            .execute(pool)
            .await?;
        }
        Patch::Value(eid) => {
            sqlx::query(
                "UPDATE telegram_profiles SET employee_id = $2, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = $1",
            )
            .bind(telegram_id)
            .bind(eid)
            .execute(pool)
            .await?;
        }
    }

    get_telegram_profile(pool, telegram_id).await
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
    if let Some(client) = filter.client.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        qb.push(" AND LOWER(t.client_name) LIKE LOWER(")
            .push_bind(format!("%{client}%"))
            .push(")");
    }
    if let Some(status) = filter.status.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        qb.push(" AND LOWER(t.status) LIKE LOWER(")
            .push_bind(format!("%{status}%"))
            .push(")");
    }

    qb.push(" ORDER BY t.work_date DESC, employee_name ASC, t.id ASC");

    qb.build_query_as::<TimesheetEntry>().fetch_all(pool).await
}

pub async fn list_entries_for_telegram_on_date(
    pool: &PgPool,
    telegram_id: i64,
    work_date: NaiveDate,
) -> Result<Vec<TimesheetEntry>, sqlx::Error> {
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
        WHERE t.work_date = $1
          AND (
              t.telegram_id = $2
              OR t.employee_id = (
                  SELECT employee_id FROM telegram_profiles
                  WHERE telegram_id = $2 AND employee_id IS NOT NULL
              )
          )
        ORDER BY t.id ASC
        "#,
    )
    .bind(work_date)
    .bind(telegram_id)
    .fetch_all(pool)
    .await
}

pub async fn delete_entry_for_telegram(
    pool: &PgPool,
    entry_id: i64,
    telegram_id: i64,
) -> Result<bool, sqlx::Error> {
    let res =
        sqlx::query("DELETE FROM timesheet_entries WHERE id = $1 AND telegram_id = $2")
            .bind(entry_id)
            .bind(telegram_id)
            .execute(pool)
            .await?;
    Ok(res.rows_affected() > 0)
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
    sqlx::query_as::<_, TelegramProfile>(
        r#"
        SELECT
            tp.telegram_id,
            tp.employee_id,
            tp.username,
            tp.full_name,
            tp.is_active,
            tp.is_admin,
            CASE WHEN e.id IS NOT NULL THEN TRIM(e.first_name || ' ' || e.last_name) ELSE NULL END AS linked_employee_name,
            e.email AS linked_employee_email,
            tp.created_at,
            tp.updated_at
        FROM telegram_profiles tp
        LEFT JOIN employees e ON e.id = tp.employee_id
        WHERE tp.is_active = TRUE
          AND NOT EXISTS (
              SELECT 1 FROM timesheet_entries t
              WHERE t.work_date = $1
                AND (
                    t.telegram_id = tp.telegram_id
                    OR (tp.employee_id IS NOT NULL AND t.employee_id = tp.employee_id)
                )
          )
        ORDER BY tp.full_name ASC
        "#,
    )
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
        let name = emp.linked_employee_name.as_deref().unwrap_or(&emp.full_name);
        let text = format!(
            "Good morning, {name}! ({today})\n\
             Have a productive workday ahead. Don't forget to note your work timesheet as you go.\n\n\
             Reply anytime using this format:\n\n{TEMPLATE_TEXT}"
        );

        match bot.send_message(ChatId(emp.telegram_id), text).await {
            Ok(_) => report.sent += 1,
            Err(err) => {
                tracing::warn!(telegram_id = emp.telegram_id, error = %err, "Failed to send morning reminder");
                report.failed += 1;
            }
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
        let name = emp.linked_employee_name.as_deref().unwrap_or(&emp.full_name);
        let existing = list_entries_for_telegram_on_date(pool, emp.telegram_id, today)
            .await
            .unwrap_or_default();

        let text = if existing.is_empty() {
            format!(
                "Afternoon reminder, {name}! ({today})\n\
                 It's 4:30 PM and you haven't logged any timesheet entries today yet.\n\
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

        match bot.send_message(ChatId(emp.telegram_id), text).await {
            Ok(_) => report.sent += 1,
            Err(err) => {
                tracing::warn!(telegram_id = emp.telegram_id, error = %err, "Failed to send afternoon reminder");
                report.failed += 1;
            }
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
    let targets = config.timebot_recap_targets();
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
// Telegram Bot & Scheduler Runtime
// ============================================================================

/// Spawns the TimeBot Telegram dispatcher and weekday cron scheduler if `TIMEBOT_TELEGRAM_TOKEN` is set.
pub fn spawn_timebot(
    state: AppState,
    mut shutdown_rx: watch::Receiver<bool>,
) -> Option<JoinHandle<()>> {
    let Some(token) = state.config.timebot_telegram_token.clone() else {
        tracing::info!("TimeBot Telegram integration disabled (TIMEBOT_TELEGRAM_TOKEN not set).");
        return None;
    };

    let bot = Bot::new(token);

    Some(tokio::spawn(async move {
        let scheduler = match start_scheduler(bot.clone(), state.clone()).await {
            Ok(s) => Some(s),
            Err(err) => {
                tracing::error!("Failed to start TimeBot cron scheduler: {}", err);
                None
            }
        };

        let handler = Update::filter_message().endpoint(handle_message);
        let mut dispatcher = Dispatcher::builder(bot, handler)
            .dependencies(dptree::deps![state])
            .build();
        let token_handle = dispatcher.shutdown_token();

        let shutdown_watcher = tokio::spawn(async move {
            loop {
                if *shutdown_rx.borrow() {
                    break;
                }
                if shutdown_rx.changed().await.is_err() {
                    break;
                }
            }
            if let Ok(fut) = token_handle.shutdown() {
                fut.await;
            }
        });

        tracing::info!("TimeBot Telegram bot started (long polling).");
        dispatcher.dispatch().await;
        shutdown_watcher.abort();

        if let Some(mut sched) = scheduler {
            if let Err(err) = sched.shutdown().await {
                tracing::warn!("Error shutting down TimeBot scheduler: {}", err);
            }
        }
        tracing::info!("TimeBot stopped cleanly.");
    }))
}

async fn start_scheduler(bot: Bot, state: AppState) -> Result<JobScheduler, String> {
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

async fn handle_message(bot: Bot, msg: Message, state: AppState) -> ResponseResult<()> {
    let Some(text) = msg.text() else {
        return Ok(());
    };
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(());
    }

    if trimmed.starts_with('/') {
        if let Err(err) = handle_command(&bot, &msg, trimmed, &state).await {
            tracing::error!(error = %err, chat_id = msg.chat.id.0, "TimeBot command failed");
            let _ = bot
                .send_message(msg.chat.id, format!("Something went wrong: {err}"))
                .await;
        }
        return Ok(());
    }

    if let Err(err) = handle_timesheet_submission(&bot, &msg, trimmed, &state).await {
        tracing::error!(error = %err, chat_id = msg.chat.id.0, "Timesheet submission failed");
        let _ = bot
            .send_message(msg.chat.id, format!("Could not save timesheet: {err}"))
            .await;
    }

    Ok(())
}

async fn handle_command(
    bot: &Bot,
    msg: &Message,
    text: &str,
    state: &AppState,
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
    let is_admin = state.config.is_timebot_admin(chat_id);

    match cmd.as_str() {
        "/start" => {
            let (username, full_name) = extract_user_identity(msg);
            let (emp, is_new) = upsert_telegram_profile(
                &state.pool,
                chat_id,
                username.as_deref(),
                &full_name,
                state.config.timebot_auto_approve,
                is_admin,
            )
            .await
            .map_err(|e| e.to_string())?;

            let status_note = if emp.is_active {
                "You are active and will receive weekday reminders at 09:00 and 16:30."
            } else {
                "Your registration is pending admin approval. Once approved, you can submit timesheets and receive reminders."
            };

            let reply = format!(
                "Welcome to PowerGrip TimeBot, {}!\nYour Telegram ID: {}\n{}\n\n\
                 To log your work anytime, reply using this format:\n\n{}\n\n\
                 Use /help to see all commands.",
                emp.full_name, emp.telegram_id, status_note, TEMPLATE_TEXT
            );
            bot.send_message(msg.chat.id, reply)
                .await
                .map_err(|e| e.to_string())?;

            if is_new && !emp.is_active {
                for &admin_id in &state.config.timebot_admin_chat_ids {
                    let notice = format!(
                        "New TimeBot employee registered (pending approval):\nName: {}\nUsername: {}\nID: {}\n\nApprove with: /approve {}",
                        emp.full_name,
                        emp.username
                            .as_deref()
                            .map(|u| format!("@{u}"))
                            .unwrap_or_else(|| "-".to_string()),
                        emp.telegram_id,
                        emp.telegram_id
                    );
                    let _ = bot.send_message(ChatId(admin_id), notice).await;
                }
            }
        }

        "/template" => {
            bot.send_message(msg.chat.id, TEMPLATE_TEXT)
                .await
                .map_err(|e| e.to_string())?;
        }

        "/today" => {
            let today = state.config.timebot_today();
            let entries = list_entries_for_telegram_on_date(&state.pool, chat_id, today)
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

            let deleted = if is_admin {
                delete_entry_by_id(&state.pool, entry_id)
                    .await
                    .map_err(|e| e.to_string())?
            } else {
                delete_entry_for_telegram(&state.pool, entry_id, chat_id)
                    .await
                    .map_err(|e| e.to_string())?
            };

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
                 /start - Register with TimeBot\n\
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
                     /approve <telegram_id> - Activate an employee\n\
                     /deactivate <telegram_id> - Pause reminders for an employee\n\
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
                let mut lines = vec![format!("Registered Telegram profiles ({}):", profiles.len())];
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

        "/approve" => {
            if !require_admin(bot, msg, is_admin).await? {
                return Ok(());
            }
            let Some(id_str) = args.first() else {
                bot.send_message(msg.chat.id, "Usage: /approve <telegram_id>")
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
            if set_profile_active(&state.pool, target_id, true)
                .await
                .map_err(|e| e.to_string())?
            {
                bot.send_message(msg.chat.id, format!("Employee {target_id} activated."))
                    .await
                    .map_err(|e| e.to_string())?;
                let _ = bot
                    .send_message(
                        ChatId(target_id),
                        "Your TimeBot account has been approved! You can now submit timesheets and will receive daily reminders.",
                    )
                    .await;
            } else {
                bot.send_message(msg.chat.id, format!("Employee {target_id} not found."))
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
            if set_profile_active(&state.pool, target_id, false)
                .await
                .map_err(|e| e.to_string())?
            {
                bot.send_message(msg.chat.id, format!("Employee {target_id} deactivated."))
                    .await
                    .map_err(|e| e.to_string())?;
            } else {
                bot.send_message(msg.chat.id, format!("Employee {target_id} not found."))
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
    else {
        bot.send_message(
            msg.chat.id,
            "Please send /start first to register with TimeBot before submitting a timesheet.",
        )
        .await
        .map_err(|e| e.to_string())?;
        return Ok(());
    };

    if !emp.is_active {
        bot.send_message(
            msg.chat.id,
            "Your account is not active yet. Please wait for an admin to approve your registration.",
        )
        .await
        .map_err(|e| e.to_string())?;
        return Ok(());
    }

    match timesheet_parser::parse_timesheet_message(text) {
        Ok(parsed) => {
            let today = state.config.timebot_today();
            let ids =
                insert_telegram_entries(&state.pool, chat_id, emp.employee_id, today, &parsed)
                    .await
                    .map_err(|e| e.to_string())?;
            let today_entries = list_entries_for_telegram_on_date(&state.pool, chat_id, today)
                .await
                .map_err(|e| e.to_string())?;
            let total_mins: i64 = today_entries
                .iter()
                .filter_map(|e| e.duration_minutes.map(i64::from))
                .sum();

            let mut lines = vec![format!(
                "Saved {} timesheet {} for {today}:",
                parsed.len(),
                if parsed.len() == 1 { "entry" } else { "entries" },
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
