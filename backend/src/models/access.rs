use std::fmt;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use uuid::Uuid;

use crate::patch::Patch;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[sqlx(type_name = "access_status_enum", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AccessStatus {
    Pending,
    Endorsed,
    Active,
    Rejected,
    Expired,
    Revoked,
    Cancelled,
}

impl fmt::Display for AccessStatus {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.serialize(f)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[sqlx(type_name = "access_level_enum", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AccessLevel {
    ReadOnly,
    Operator,
    ReadWrite,
    Admin,
    RootSuperadmin,
}

impl fmt::Display for AccessLevel {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.serialize(f)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[sqlx(
    type_name = "access_grant_type_enum",
    rename_all = "SCREAMING_SNAKE_CASE"
)]
pub enum GrantType {
    Permanent,
    TemporaryTimed,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct AccessGrant {
    pub id: Uuid,
    pub employee_id: Uuid,
    pub inventory_id: Uuid,
    pub project_id: Option<Uuid>,
    pub access_level: AccessLevel,
    pub grant_type: GrantType,
    pub status: AccessStatus,
    pub justification: String,
    pub requested_start_time: DateTime<Utc>,
    pub requested_end_time: Option<DateTime<Utc>>,
    pub valid_from: Option<DateTime<Utc>>,
    pub valid_until: Option<DateTime<Utc>>,
    pub reviewed_by: Option<Uuid>,
    pub reviewed_at: Option<DateTime<Utc>>,
    pub review_notes: Option<String>,
    pub revoked_by: Option<Uuid>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub revocation_reason: Option<String>,
    #[sqlx(json(nullable))]
    pub metadata: Option<Value>,
    #[sqlx(json(nullable))]
    #[sqlx(default)]
    pub employee: Option<Value>,
    #[sqlx(json(nullable))]
    #[sqlx(default)]
    pub inventory: Option<Value>,
    #[sqlx(json(nullable))]
    #[sqlx(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project: Option<Value>,
    pub has_terminal: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct AccessAuditLog {
    pub id: Uuid,
    pub grant_id: Option<Uuid>,
    pub employee_id: Uuid,
    pub inventory_id: Uuid,
    pub action: String,
    pub ip_address: Option<String>,
    pub session_id: Option<String>,
    #[sqlx(json(nullable))]
    pub metadata: Option<Value>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestAccessDto {
    pub employee_id: Option<String>,
    pub inventory_id: String,
    pub project_id: Option<String>,
    pub access_level: Option<AccessLevel>,
    pub grant_type: Option<GrantType>,
    pub duration_hours: Option<i64>,
    pub justification: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAccessGrantDto {
    pub access_level: Option<AccessLevel>,
    pub grant_type: Option<GrantType>,
    pub justification: Option<String>,
    pub valid_from: Option<DateTime<Utc>>,
    pub valid_until: Option<DateTime<Utc>>,
    #[serde(default)]
    pub review_notes: Patch<String>,
    pub revocation_reason: Option<String>,
    pub metadata: Option<Value>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewNotesDto {
    pub notes: Option<String>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RevokeReasonDto {
    pub reason: Option<String>,
}
