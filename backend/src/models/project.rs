use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use uuid::Uuid;

use crate::patch::Patch;

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: Uuid,
    pub client_id: Uuid,
    pub contract_id: Option<Uuid>,
    pub project_manager_id: Option<Uuid>,
    pub code: String,
    pub name: String,
    pub project_type: String,
    pub status: String,
    pub start_date: NaiveDate,
    pub end_date: Option<NaiveDate>,
    pub description: Option<String>,
    #[serde(default)]
    #[sqlx(json)]
    pub assigned_members: Value,
    #[sqlx(json(nullable))]
    pub tags: Option<Value>,
    pub version: i32,
    #[serde(default)]
    #[sqlx(json(nullable))]
    #[sqlx(default)]
    pub client: Option<Value>,
    #[serde(default)]
    #[sqlx(json(nullable))]
    #[sqlx(default)]
    pub contract: Option<Value>,
    #[serde(default)]
    #[sqlx(json(nullable))]
    #[sqlx(default)]
    pub project_manager: Option<Value>,
    #[serde(default)]
    #[sqlx(json(nullable))]
    #[sqlx(default)]
    pub inventories: Option<Vec<Value>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateProjectDto {
    pub client_id: Option<Uuid>,
    pub contract_id: Option<Uuid>,
    pub project_manager_id: Option<Uuid>,
    pub code: Option<String>,
    pub name: String,
    pub project_type: Option<String>,
    pub status: Option<String>,
    pub start_date: Option<NaiveDate>,
    pub end_date: Option<NaiveDate>,
    pub description: Option<String>,
    pub assigned_members: Option<Value>,
    pub tags: Option<Value>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProjectDto {
    pub client_id: Option<Uuid>,
    #[serde(default)]
    pub contract_id: Patch<Uuid>,
    #[serde(default)]
    pub project_manager_id: Patch<Uuid>,
    pub code: Option<String>,
    pub name: Option<String>,
    pub project_type: Option<String>,
    pub status: Option<String>,
    pub start_date: Option<NaiveDate>,
    #[serde(default)]
    pub end_date: Patch<NaiveDate>,
    #[serde(default)]
    pub description: Patch<String>,
    pub assigned_members: Option<Value>,
    pub tags: Option<Value>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignMemberDto {
    pub employee_id: String,
    pub role: String,
}
