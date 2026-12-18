use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::patch::Patch;

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct TelegramProfile {
    pub telegram_id: i64,
    pub employee_id: Option<Uuid>,
    pub username: Option<String>,
    pub full_name: String,
    pub is_active: bool,
    pub is_admin: bool,
    #[serde(default)]
    #[sqlx(default)]
    pub linked_employee_name: Option<String>,
    #[serde(default)]
    #[sqlx(default)]
    pub linked_employee_email: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct TimesheetEntry {
    pub id: i64,
    pub telegram_id: Option<i64>,
    pub employee_id: Option<Uuid>,
    pub employee_name: String,
    pub employee_username: Option<String>,
    pub work_date: NaiveDate,
    pub client_name: String,
    pub activity: String,
    pub duration_raw: String,
    pub duration_minutes: Option<i32>,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimesheetFilter {
    pub from_date: Option<String>,
    pub to_date: Option<String>,
    pub telegram_id: Option<i64>,
    pub employee_id: Option<Uuid>,
    pub client: Option<String>,
    pub status: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimesheetSummary {
    pub date: String,
    pub timezone: String,
    pub bot_enabled: bool,
    pub total_entries: usize,
    pub total_minutes: i64,
    pub active_profiles: usize,
    pub submitted_profiles: usize,
    pub missing_profiles: Vec<TelegramProfile>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTimesheetEntryDto {
    pub work_date: Option<NaiveDate>,
    pub client_name: String,
    pub activity: String,
    pub duration_raw: String,
    pub status: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTelegramProfileDto {
    pub is_active: Option<bool>,
    pub full_name: Option<String>,
    #[serde(default)]
    pub employee_id: Patch<Uuid>,
}
