use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct MonitorService {
    pub id: Uuid,
    pub server_id: Uuid,
    pub name: String,
    pub port: i32,
    /// Empty: TCP check only.
    pub path: String,
    pub https: bool,
    /// `None` until the first check.
    pub up: Option<bool>,
    pub detail: String,
    /// Set while up, such as a certificate about to expire.
    pub warning: String,
    pub latency_ms: Option<i32>,
    pub checked_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct MonitorServer {
    pub id: Uuid,
    pub name: String,
    pub host: String,
    #[sqlx(skip)]
    pub services: Vec<MonitorService>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct MonitorSettings {
    pub interval_seconds: i32,
    pub timeout_seconds: i32,
    pub alerts_enabled: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorState {
    pub servers: Vec<MonitorServer>,
    pub settings: MonitorSettings,
    /// The bot token and at least one admin chat are configured.
    pub alerts_available: bool,
}

#[derive(Debug, Deserialize)]
pub struct MonitorServerDto {
    pub name: String,
    pub host: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct MonitorServiceDto {
    pub name: String,
    pub port: i32,
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub https: bool,
}
