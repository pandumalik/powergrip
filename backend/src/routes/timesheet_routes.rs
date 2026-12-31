use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderValue, StatusCode},
    response::Response,
    routing::{delete, get, post},
    Json, Router,
};
use chrono::NaiveDate;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::{CurrentUser, ADMIN_MANAGER};
use crate::error::AppError;
use crate::input::required;
use crate::models::{
    optional_date, total_minutes, CreateTimesheetEntryDto, TelegramProfile, TimesheetEntry,
    TimesheetFilter, TimesheetSummary,
};
use crate::services::telegram::{self, Purpose};
use crate::services::timebot::{self, Blast};
use crate::services::timesheet_excel;
use crate::services::timesheet_parser::{self, ParsedEntry};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/timesheets", get(list_entries).post(create_entry))
        .route("/timesheets/summary", get(get_summary))
        .route("/timesheets/export.xlsx", get(export_excel))
        .route("/timesheets/:id", delete(delete_entry))
        .route("/timesheets/profiles", get(list_profiles))
        .route(
            "/timesheets/profiles/:telegram_id",
            delete(disconnect_profile),
        )
        .route("/timesheets/actions/blast/:kind", post(trigger_blast))
        .route("/timesheets/actions/recap", post(trigger_recap))
}

#[derive(Deserialize)]
struct SummaryQuery {
    #[serde(default, deserialize_with = "optional_date")]
    date: Option<NaiveDate>,
}

async fn get_summary(
    State(state): State<AppState>,
    user: CurrentUser,
    Query(q): Query<SummaryQuery>,
) -> Result<Json<TimesheetSummary>, AppError> {
    let date = q.date.unwrap_or_else(|| state.config.timebot_today());
    let employee_id = (!user.is_privileged()).then_some(user.id);
    let entries = timebot::entries_on(&state.pool, employee_id, date).await?;

    let (active_profiles, submitted_profiles, missing_profiles) = if user.is_privileged() {
        let active = timebot::list_active_telegram_profiles(&state.pool).await?;
        let missing = timebot::missing_profiles_for_date(&state.pool, date).await?;
        let submitted = active.len().saturating_sub(missing.len());
        (active.len(), submitted, missing)
    } else {
        (0, 0, Vec::new())
    };

    Ok(Json(TimesheetSummary {
        date: date.to_string(),
        timezone: state.config.timebot_timezone.to_string(),
        bot_enabled: telegram::load_bots(&state)
            .await?
            .token(Purpose::Timesheet)
            .is_some(),
        total_entries: entries.len(),
        total_minutes: total_minutes(&entries),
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
    let entry = ParsedEntry {
        client: required(&dto.client_name, "clientName")?,
        activity: required(&dto.activity, "activity")?,
        duration_minutes: timesheet_parser::parse_duration_minutes(&dto.duration_raw),
        duration_raw: required(&dto.duration_raw, "durationRaw")?,
        status: required(&dto.status, "status")?,
    };
    let work_date = dto
        .work_date
        .unwrap_or_else(|| state.config.timebot_today());

    let created = timebot::insert_web_entry(&state.pool, user.id, work_date, &entry).await?;

    Ok((StatusCode::CREATED, Json(created)))
}

async fn delete_entry(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<i64>,
) -> Result<StatusCode, AppError> {
    let Some(owner_id) = timebot::get_entry_owner(&state.pool, id).await? else {
        return Err(AppError::NotFound(format!(
            "Timesheet entry #{id} not found."
        )));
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

/// Turns the reminders off for someone. Only they can turn them on again, from Settings.
async fn disconnect_profile(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(telegram_id): Path<i64>,
) -> Result<StatusCode, AppError> {
    user.require(ADMIN_MANAGER)?;
    if telegram::disconnect_account(&state.pool, telegram_id, Purpose::Timesheet).await? {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(AppError::NotFound(
            "This Telegram account is not connected.".into(),
        ))
    }
}

async fn export_excel(
    State(state): State<AppState>,
    user: CurrentUser,
    Query(mut filter): Query<TimesheetFilter>,
) -> Result<Response, AppError> {
    if !user.is_privileged() {
        filter.employee_id = Some(user.id);
    }

    let entries = timebot::query_entries(&state.pool, &filter).await?;

    let label = match (filter.from_date, filter.to_date) {
        (Some(from), Some(to)) if from == to => from.to_string(),
        (Some(from), Some(to)) => format!("{from}_to_{to}"),
        (Some(from), None) => format!("from_{from}"),
        (None, Some(to)) => format!("until_{to}"),
        (None, None) => state.config.timebot_today().to_string(),
    };
    // Who did not submit only makes sense for a single day.
    let missing = match filter.from_date {
        Some(day) if filter.to_date == Some(day) && user.is_privileged() => {
            timebot::missing_profiles_for_date(&state.pool, day).await?
        }
        _ => Vec::new(),
    };

    let bytes = timesheet_excel::build_workbook_bytes(&entries, &missing, &label)
        .map_err(|e| AppError::Internal(e.to_string()))?;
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
    let blast = Blast::parse(&kind).ok_or_else(|| {
        AppError::BadRequest("Blast kind must be 'morning' or 'afternoon'.".into())
    })?;
    let bot = telegram::bot_for(&state, Purpose::Timesheet).await?;
    let report = timebot::send_blast(&bot, &state.pool, &state.config, blast).await?;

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
    let bot = telegram::bot_for(&state, Purpose::Timesheet).await?;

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
