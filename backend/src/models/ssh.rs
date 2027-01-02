use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

use super::AccessLevel;

#[derive(Debug, Clone, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct SshAccount {
    pub access_level: AccessLevel,
    pub host: String,
    pub port: i32,
    pub username: String,
    pub host_key: Option<String>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SshSecret {
    Password(String),
    PrivateKey(String),
    GoogleCloud(Option<GcpInstance>),
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GcpInstance {
    pub project_id: String,
    pub zone: String,
    pub instance_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveSshAccountDto {
    #[serde(default)]
    pub host: String,
    #[serde(default)]
    pub port: u16,
    #[serde(default)]
    pub username: String,
    pub secret: SshSecret,
}
