use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderValue, StatusCode},
    response::Response,
    routing::{delete, get, patch, post},
    Json, Router,
};
use chrono::NaiveDate;
use serde::Deserialize;
use serde_json::{json, Value};
use teloxide::Bot;

use crate::auth::{CurrentUser, ADMIN_MANAGER};
use crate::error::AppError;
use crate::models::{
    CreateTimesheetEntryDto, TelegramProfile, TimesheetEntry, TimesheetFilter, TimesheetSummary,
    UpdateTelegramProfileDto,
};
use crate::services::{timebot, timesheet_excel, timesheet_parser};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/timesheets", get(list_entries).post(create_entry))
        .route("/timesheets/summary", get(get_summary))
        .route("/timesheets/export.xlsx", get(export_excel))
        .route("/timesheets/:id", delete(delete_entry))
        .route("/timesheets/profiles", get(list_profiles))
        .route("/timesheets/profiles/:telegram_id", patch(update_profile))
        .route("/timesheets/actions/blast/:kind", post(trigger_blast))
        .route("/timesheets/actions/recap", post(trigger_recap))
}

#[derive(Deserialize)]
struct SummaryQuery {
    date: Option<String>,
}

async fn get_summary(
    State(state): State<AppState>,
    user: CurrentUser,
    Query(q): Query<SummaryQuery>,
) -> Result<Json<TimesheetSummary>, AppError> {
    let date = match q.date.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => NaiveDate::parse_from_str(raw, "%Y-%m-%d")
            .map_err(|_| AppError::BadRequest("Invalid date, expected YYYY-MM-DD".into()))?,
        None => state.config.timebot_today(),
    };
    let date_str = date.format("%Y-%m-%d").to_string();

    let entries = timebot::query_entries(
        &state.pool,
        &TimesheetFilter {
            from_date: Some(date_str.clone()),
            to_date: Some(date_str.clone()),
            employee_id: if user.is_privileged() {
                None
            } else {
                Some(user.id)
            },
            ..Default::default()
        },
    )
    .await?;

    let (active_profiles, submitted_profiles, missing_profiles) = if user.is_privileged() {
        let active = timebot::list_active_telegram_profiles(&state.pool).await?;
        let missing = timebot::missing_profiles_for_date(&state.pool, date).await?;
        let submitted = active.len().saturating_sub(missing.len());
        (active.len(), submitted, missing)
    } else {
        (0, 0, Vec::new())
    };

    let total_minutes: i64 = entries
        .iter()
        .filter_map(|e| e.duration_minutes.map(i64::from))
        .sum();

    Ok(Json(TimesheetSummary {
        date: date_str,
        timezone: state.config.timebot_timezone.to_string(),
        bot_enabled: state.config.timebot_telegram_token.is_some(),
        total_entries: entries.len(),
        total_minutes,
        active_profiles,
        submitted_profiles,
        missing_profiles,
    }))
}

async fn list_entries(
    State(state): State<AppState>,
    user: CurrentUser,
    Query(mut filter): Query<TimesheetFilter>,
) -> Result<Json<Vec<TimesheetEntry>>, AppError> {
    // Non-privileged employees only see their own timesheet entries unless admin/manager.
    if !user.is_privileged() {
        filter.employee_id = Some(user.id);
    }
    let entries = timebot::query_entries(&state.pool, &filter).await?;
    Ok(Json(entries))
}

async fn create_entry(
    State(state): State<AppState>,
    user: CurrentUser,
    Json(dto): Json<CreateTimesheetEntryDto>,
) -> Result<(StatusCode, Json<TimesheetEntry>), AppError> {
    if dto.client_name.trim().is_empty()
        || dto.activity.trim().is_empty()
        || dto.duration_raw.trim().is_empty()
        || dto.status.trim().is_empty()
    {
        return Err(AppError::BadRequest(
            "clientName, activity, durationRaw, and status are required.".into(),
        ));
    }

    let work_date = dto.work_date.unwrap_or_else(|| state.config.timebot_today());
    let duration_minutes = timesheet_parser::parse_duration_minutes(&dto.duration_raw);

    let created = timebot::insert_web_entry(
        &state.pool,
        user.id,
        work_date,
        &dto.client_name,
        &dto.activity,
        &dto.duration_raw,
        duration_minutes,
        &dto.status,
    )
    .await?;

    Ok((StatusCode::CREATED, Json(created)))
}

async fn delete_entry(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> Result<StatusCode, AppError> {
    let Some(owner_id) = timebot::get_entry_owner(&state.pool, id).await? else {
        return Err(AppError::NotFound(format!("Timesheet entry #{id} not found.")));
    };

    if !user.is_privileged() && owner_id != Some(user.id) {
        return Err(AppError::Forbidden(
            "You can only delete your own timesheet entries.".into(),
        ));
    }

    timebot::delete_entry_by_id(&state.pool, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn list_profiles(
    State(state): State<AppState>,
    user: CurrentUser,
) -> Result<Json<Vec<TelegramProfile>>, AppError> {
    user.require(ADMIN_MANAGER)?;
    let profiles = timebot::list_telegram_profiles(&state.pool).await?;
    Ok(Json(profiles))
}

async fn update_profile(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(telegram_id): Path<i64>,
    Json(dto): Json<UpdateTelegramProfileDto>,
) -> Result<Json<TelegramProfile>, AppError> {
    user.require(ADMIN_MANAGER)?;
    let updated = timebot::update_profile(
        &state.pool,
        telegram_id,
        dto.is_active,
        dto.full_name.as_deref(),
        &dto.employee_id,
    )
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Telegram profile {telegram_id} not found.")))?;
    Ok(Json(updated))
}

async fn export_excel(
    State(state): State<AppState>,
    user: CurrentUser,
    Query(mut filter): Query<TimesheetFilter>,
) -> Result<Response, AppError> {
    if !user.is_privileged() {
        filter.employee_id = Some(user.id);
    }

    let parsed_from = filter
        .from_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            NaiveDate::parse_from_str(s, "%Y-%m-%d")
                .map_err(|_| AppError::BadRequest("Invalid fromDate, expected YYYY-MM-DD".into()))
        })
        .transpose()?;
    let parsed_to = filter
        .to_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            NaiveDate::parse_from_str(s, "%Y-%m-%d")
                .map_err(|_| AppError::BadRequest("Invalid toDate, expected YYYY-MM-DD".into()))
        })
        .transpose()?;

    let entries = timebot::query_entries(&state.pool, &filter).await?;

    let (label, missing) = match (parsed_from, parsed_to) {
        (Some(f), Some(t)) if f == t => {
            let missing = if user.is_privileged() {
                timebot::missing_profiles_for_date(&state.pool, f)
                    .await
                    .unwrap_or_default()
            } else {
                Vec::new()
            };
            (f.format("%Y-%m-%d").to_string(), missing)
        }
        (Some(f), Some(t)) => (
            format!("{}_to_{}", f.format("%Y-%m-%d"), t.format("%Y-%m-%d")),
            Vec::new(),
        ),
        (Some(f), None) => (format!("from_{}", f.format("%Y-%m-%d")), Vec::new()),
        (None, Some(t)) => (format!("until_{}", t.format("%Y-%m-%d")), Vec::new()),
        (None, None) => (
            state.config.timebot_today().format("%Y-%m-%d").to_string(),
            Vec::new(),
        ),
    };

    let bytes = timesheet_excel::build_workbook_bytes(&entries, &missing, &label)
        .map_err(AppError::Internal)?;
    let filename = format!("timesheet-{label}.xlsx");

    let mut resp = Response::new(axum::body::Body::from(bytes));
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ),
    );
    if let Ok(val) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, val);
    }

    Ok(resp)
}

async fn trigger_blast(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(kind): Path<String>,
) -> Result<Json<Value>, AppError> {
    user.require(ADMIN_MANAGER)?;
    let token = state.config.timebot_telegram_token.as_deref().ok_or_else(|| {
        AppError::ServiceUnavailable(
            "Telegram bot is not configured (set TIMEBOT_TELEGRAM_TOKEN).".into(),
        )
    })?;
    let bot = Bot::new(token);

    let report = match kind.to_ascii_lowercase().as_str() {
        "morning" => timebot::send_morning_blast(&bot, &state.pool, &state.config)
            .await
            .map_err(AppError::Internal)?,
        "afternoon" => timebot::send_afternoon_blast(&bot, &state.pool, &state.config)
            .await
            .map_err(AppError::Internal)?,
        _ => {
            return Err(AppError::BadRequest(
                "Blast kind must be 'morning' or 'afternoon'.".into(),
            ));
        }
    };

    Ok(Json(json!({
        "kind": kind,
        "sent": report.sent,
        "failed": report.failed
    })))
}

async fn trigger_recap(
    State(state): State<AppState>,
    user: CurrentUser,
) -> Result<Json<Value>, AppError> {
    user.require(ADMIN_MANAGER)?;
    let token = state.config.timebot_telegram_token.as_deref().ok_or_else(|| {
        AppError::ServiceUnavailable(
            "Telegram bot is not configured (set TIMEBOT_TELEGRAM_TOKEN).".into(),
        )
    })?;
    let bot = Bot::new(token);

    let report = timebot::send_eod_recap(&bot, &state.pool, &state.config)
        .await
        .map_err(AppError::Internal)?;

    Ok(Json(json!({
        "status": "ok",
        "file": report.path.display().to_string(),
        "sent": report.sent,
        "failed": report.failed
    })))
}
