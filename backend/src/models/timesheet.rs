use chrono::{DateTime, NaiveDate, Utc};
use serde::{de::Error, Deserialize, Deserializer, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct TelegramProfile {
    pub telegram_id: i64,
    pub employee_id: Option<Uuid>,
    pub username: Option<String>,
    pub full_name: String,
    pub is_active: bool,
    pub is_admin: bool,
    #[sqlx(default)]
    pub linked_employee_name: Option<String>,
    #[sqlx(default)]
    pub linked_employee_email: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl TelegramProfile {
    pub fn display_name(&self) -> &str {
        self.linked_employee_name
            .as_deref()
            .unwrap_or(&self.full_name)
    }
}

#[derive(Debug, Clone, Serialize, FromRow)]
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
    #[serde(default, deserialize_with = "optional_date")]
    pub from_date: Option<NaiveDate>,
    #[serde(default, deserialize_with = "optional_date")]
    pub to_date: Option<NaiveDate>,
    pub telegram_id: Option<i64>,
    pub employee_id: Option<Uuid>,
    pub client: Option<String>,
    pub status: Option<String>,
}

/// A date in a query string; an empty value counts as missing.
pub fn optional_date<'de, D: Deserializer<'de>>(d: D) -> Result<Option<NaiveDate>, D::Error> {
    match String::deserialize(d)?.trim() {
        "" => Ok(None),
        raw => NaiveDate::parse_from_str(raw, "%Y-%m-%d")
            .map(Some)
            .map_err(|_| D::Error::custom(format!("invalid date '{raw}', expected YYYY-MM-DD"))),
    }
}

/// Entries without a readable duration count as zero.
pub fn total_minutes<'a>(entries: impl IntoIterator<Item = &'a TimesheetEntry>) -> i64 {
    entries
        .into_iter()
        .filter_map(|e| e.duration_minutes.map(i64::from))
        .sum()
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

#[cfg(test)]
mod tests {
    use super::TimesheetFilter;
    use axum::{extract::Query, http::Uri};

    #[test]
    fn a_wrong_date_is_refused_instead_of_ignored() {
        let parse = |query: &str| {
            let uri: Uri = format!("/timesheets?{query}").parse().unwrap();
            Query::<TimesheetFilter>::try_from_uri(&uri).map(|q| q.0)
        };
        let filter = parse("fromDate=2026-12-18&toDate=").unwrap();
        assert_eq!(filter.from_date.unwrap().to_string(), "2026-12-18");
        assert_eq!(filter.to_date, None);
        assert!(parse("").unwrap().from_date.is_none());
        assert!(parse("fromDate=18-12-2026").is_err());
    }
}
