use std::sync::OnceLock;

use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use regex::Regex;
use serde_json::{json, Value};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::auth::{CurrentUser, ADMIN, ADMIN_MANAGER};
use crate::crypto::CredentialCipher;
use crate::error::AppError;
use crate::models::{
    BatchCreateCloudCredentialDto, CloudCredential, CreateCloudCredentialDto, DriftEvent,
    ReScanSummaryResult, UpdateCloudCredentialDto,
};
use crate::routes::inventory_routes::{find_existing, load_existing_assets, record_history};
use crate::services::gcp_discovery;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/cloud-credentials",
            get(list_credentials).post(create_credential),
        )
        .route("/cloud-credentials/batch", post(batch_create_credentials))
        .route("/cloud-credentials/scan-all", post(scan_all_credentials))
        .route("/cloud-credentials/gcp-local/status", get(get_gcp_local_status))
        .route("/cloud-credentials/gcp-local/projects", get(get_gcp_local_projects))
        .route("/cloud-credentials/gcp-local/sync", post(sync_gcp_local_resources))
        .route(
            "/cloud-credentials/:id",
            get(get_credential)
                .put(update_credential)
                .delete(delete_credential),
        )
        .route("/cloud-credentials/:id/scan", post(scan_credential))
}

const CREDENTIAL_SELECT: &str = r#"
    SELECT
        cc.id, cc.name, cc.provider::text as provider, cc.key_blob, cc.client_id,
        cc.metadata, cc.auto_scan_interval, (cc.is_active = 1) as is_active,
        cc.last_scanned_at, cc.scan_status, cc.last_scan_error, cc.last_scan_summary,
        cc.created_at, cc.updated_at,
        COALESCE((
            SELECT to_json(c) FROM (
                SELECT id, code, name FROM clients WHERE id = cc.client_id
            ) c
        )::json, 'null'::json) AS client
    FROM cloud_credentials cc
"#;

/// Replaces secret material with placeholders; identifying fields (project, email) stay visible.
fn mask_key_blob(blob: &Value) -> Value {
    let mut masked = blob.clone();
    if let Some(obj) = masked.as_object_mut() {
        for secret in ["private_key", "secret_access_key", "client_secret", "refresh_token"] {
            if obj.contains_key(secret) {
                obj.insert(secret.to_string(), json!("[ENCRYPTED_AT_REST]"));
            }
        }
    }
    masked
}

fn present(cipher: &CredentialCipher, mut item: CloudCredential) -> CloudCredential {
    item.key_blob = match cipher.decrypt(&item.key_blob) {
        Ok(plain) => mask_key_blob(&plain),
        Err(e) => {
            tracing::error!("Credential {} could not be decrypted: {}", item.id, e);
            json!({ "error": "undecryptable" })
        }
    };
    item
}

async fn fetch_credential(state: &AppState, id: Uuid) -> Result<CloudCredential, AppError> {
    let item = sqlx::query_as::<_, CloudCredential>(&format!("{CREDENTIAL_SELECT} WHERE cc.id = $1"))
        .bind(id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Cloud credential {} not found", id)))?;
    Ok(present(&state.cipher, item))
}

fn extract_metadata(key_blob: &Value, explicit_provider: Option<&str>) -> (String, Value) {
    let s = |k: &str| key_blob.get(k).and_then(|v| v.as_str()).map(str::to_string);
    let is_gcp = s("type").as_deref() == Some("service_account") || key_blob.get("private_key_id").is_some();
    let is_aws = key_blob.get("aws_access_key_id").is_some() || key_blob.get("access_key_id").is_some();

    let (provider, project_id, account, key_type) = if is_gcp {
        ("GCP".to_string(), s("project_id"), s("client_email"), "gcp_service_account")
    } else if is_aws {
        ("AWS".to_string(), s("account_id"), s("access_key_id"), "aws_iam_key")
    } else {
        (explicit_provider.unwrap_or("GCP").to_string(), s("project_id"), None, "unknown")
    };

    let meta = json!({
        "projectId": project_id,
        "accountEmail": account,
        "keyType": key_type,
        "importedAt": Utc::now().to_rfc3339()
    });
    (provider, meta)
}

async fn insert_credential(state: &AppState, dto: CreateCloudCredentialDto) -> Result<Uuid, AppError> {
    let (detected_provider, meta) = extract_metadata(&dto.key_blob, dto.provider.as_deref());
    let provider = dto.provider.unwrap_or(detected_provider);

    let name = dto.name.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| {
        let proj = meta.get("projectId").and_then(|v| v.as_str()).unwrap_or("cloud");
        let account = meta.get("accountEmail").and_then(|v| v.as_str()).unwrap_or("key");
        format!("{}-{}.json", proj, account.split('@').next().unwrap_or("key"))
    });
    let auto_scan_interval = dto.auto_scan_interval.unwrap_or_else(|| "1h".to_string());
    let is_active_int: i32 = if dto.is_active.unwrap_or(true) { 1 } else { 0 };
    let encrypted = state.cipher.encrypt(&dto.key_blob).map_err(AppError::Internal)?;

    let id = sqlx::query_scalar(
        r#"
        INSERT INTO cloud_credentials (
            name, provider, key_blob, client_id, metadata,
            auto_scan_interval, is_active, scan_status, last_scan_summary
        )
        VALUES ($1, $2::cloud_provider_enum, $3, $4, $5, $6, $7, 'IDLE', '{}'::jsonb)
        RETURNING id
        "#,
    )
    .bind(name)
    .bind(provider)
    .bind(encrypted)
    .bind(dto.client_id)
    .bind(meta)
    .bind(auto_scan_interval)
    .bind(is_active_int)
    .fetch_one(&state.pool)
    .await?;
    Ok(id)
}

async fn list_credentials(
    State(state): State<AppState>,
    user: CurrentUser,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let rows = sqlx::query_as::<_, CloudCredential>(&format!("{CREDENTIAL_SELECT} ORDER BY cc.created_at DESC"))
        .fetch_all(&state.pool)
        .await?;
    let rows: Vec<_> = rows.into_iter().map(|r| present(&state.cipher, r)).collect();
    Ok(Json(rows))
}

async fn get_credential(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;
    Ok(Json(fetch_credential(&state, id).await?))
}

async fn create_credential(
    State(state): State<AppState>,
    user: CurrentUser,
    Json(dto): Json<CreateCloudCredentialDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;
    let id = insert_credential(&state, dto).await?;
    Ok((StatusCode::CREATED, Json(fetch_credential(&state, id).await?)))
}

async fn batch_create_credentials(
    State(state): State<AppState>,
    user: CurrentUser,
    Json(payload): Json<BatchCreateCloudCredentialDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;
    if payload.items.is_empty() {
        return Err(AppError::BadRequest("No credentials provided for batch import".to_string()));
    }

    let mut created = Vec::new();
    for item in payload.items {
        let id = insert_credential(&state, item).await?;
        created.push(fetch_credential(&state, id).await?);
    }

    Ok(Json(json!({
        "importedCount": created.len(),
        "credentials": created
    })))
}

async fn update_credential(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<UpdateCloudCredentialDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let encrypted_blob = match &dto.key_blob {
        Some(blob) => Some(state.cipher.encrypt(blob).map_err(AppError::Internal)?),
        None => None,
    };

    sqlx::query(
        r#"
        UPDATE cloud_credentials SET
            name = COALESCE($2, name),
            provider = COALESCE($3::cloud_provider_enum, provider),
            client_id = CASE WHEN $4 THEN $5 ELSE client_id END,
            auto_scan_interval = COALESCE($6, auto_scan_interval),
            is_active = COALESCE($7, is_active),
            key_blob = COALESCE($8, key_blob),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING id
        "#,
    )
    .bind(id)
    .bind(dto.name)
    .bind(dto.provider)
    .bind(dto.client_id.is_set())
    .bind(dto.client_id.value())
    .bind(dto.auto_scan_interval)
    .bind(dto.is_active.map(|b| if b { 1 } else { 0 }))
    .bind(encrypted_blob)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Cloud credential {} not found", id)))?;

    Ok(Json(fetch_credential(&state, id).await?))
}

async fn delete_credential(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;

    let res = sqlx::query("DELETE FROM cloud_credentials WHERE id = $1")
        .bind(id)
        .execute(&pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound(format!("Cloud credential {} not found", id)));
    }
    Ok(Json(json!({ "success": true, "id": id })))
}

/// Spec keys whose change between scans counts as configuration drift.
fn spec_changes(previous: &Value, current: &Value) -> Vec<String> {
    let Some(cur) = current.as_object() else { return Vec::new() };
    cur.iter()
        .filter(|(_, v)| !v.is_null())
        .filter_map(|(k, v)| {
            let old = previous.get(k).unwrap_or(&Value::Null);
            (old != v).then(|| format!("{k}: {} -> {}", old, v))
        })
        .collect()
}

pub async fn scan_credential_internal(state: &AppState, id: Uuid) -> Result<ReScanSummaryResult, AppError> {
    let pool = &state.pool;
    let row = sqlx::query("SELECT name, provider::text as provider, key_blob FROM cloud_credentials WHERE id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Cloud credential {} not found", id)))?;
    let name: String = row.get("name");
    let provider: String = row.get("provider");
    let stored_blob: Value = row.get("key_blob");

    sqlx::query("UPDATE cloud_credentials SET scan_status = 'SCANNING', updated_at = CURRENT_TIMESTAMP WHERE id = $1")
        .bind(id)
        .execute(pool)
        .await?;

    let discovery = match state.cipher.decrypt(&stored_blob) {
        Ok(creds) => gcp_discovery::discover_assets(&state.http, &provider, &creds).await,
        Err(e) => Err(e),
    };
    let outcome = match discovery {
        Ok(o) => o,
        Err(err) => {
            // Record the failure so the UI shows it and the scheduler waits a full interval.
            sqlx::query(
                "UPDATE cloud_credentials SET scan_status = 'FAILED', last_scan_error = $2, last_scanned_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $1",
            )
            .bind(id)
            .bind(&err)
            .execute(pool)
            .await?;
            return Err(AppError::BadRequest(err));
        }
    };

    let existing = load_existing_assets(pool).await?;
    let now = Utc::now();
    let mut new_assets_count = 0;
    let mut updated_assets_count = 0;
    let mut unchanged_assets_count = 0;
    let mut matched_ids = Vec::new();
    let mut drift_events = Vec::new();

    let mut tx = pool.begin().await?;
    for candidate in &outcome.resources {
        let Some(ex) = find_existing(&existing, candidate) else {
            new_assets_count += 1;
            drift_events.push(DriftEvent {
                inventory_id: "unregistered".to_string(),
                asset_tag: candidate.asset_tag.clone(),
                asset_name: candidate.name.clone(),
                change_type: "DISCOVERED_NEW".to_string(),
                change_summary: format!(
                    "New cloud resource \"{}\" ({}) found in project \"{}\"",
                    candidate.name, candidate.asset_type, outcome.project_id
                ),
            });
            continue;
        };
        matched_ids.push(ex.id);

        let mut changes = spec_changes(&ex.specs, &candidate.specs);
        let ip_changed = candidate.primary_ip.is_some() && ex.primary_ip != candidate.primary_ip;
        if ip_changed {
            changes.push(format!(
                "primary IP: {} -> {}",
                ex.primary_ip.as_deref().unwrap_or("none"),
                candidate.primary_ip.as_deref().unwrap_or("none")
            ));
        }
        if changes.is_empty() {
            unchanged_assets_count += 1;
            continue;
        }

        let mut merged = ex.specs.clone();
        if let (Some(m), Some(c)) = (merged.as_object_mut(), candidate.specs.as_object()) {
            for (k, v) in c.iter().filter(|(_, v)| !v.is_null()) {
                m.insert(k.clone(), v.clone());
            }
        }
        sqlx::query(
            "UPDATE inventories SET specs = $2, primary_ip = COALESCE($3::inet, primary_ip), updated_at = CURRENT_TIMESTAMP WHERE id = $1",
        )
        .bind(ex.id)
        .bind(&merged)
        .bind(&candidate.primary_ip)
        .execute(&mut *tx)
        .await?;

        let summary = format!("[Auto Re-Scan] {}", changes.join("; "));
        record_history(&mut tx, ex.id, Some(id), "SPECS_CHANGED", &summary, Some(&ex.specs), &merged, "AUTOMATED_SCAN").await?;

        updated_assets_count += 1;
        drift_events.push(DriftEvent {
            inventory_id: ex.id.to_string(),
            asset_tag: ex.asset_tag.clone(),
            asset_name: ex.name.clone(),
            change_type: "SPECS_CHANGED".to_string(),
            change_summary: summary,
        });
    }

    // Assets previously imported from this project that the cloud no longer reports.
    // Only meaningful when every API answered; they are reported, not modified.
    let mut decommissioned_assets_count = 0;
    if outcome.warnings.is_empty() {
        for ex in existing.iter().filter(|e| {
            e.cloud_project_id.as_deref() == Some(outcome.project_id.as_str()) && !matched_ids.contains(&e.id)
        }) {
            decommissioned_assets_count += 1;
            drift_events.push(DriftEvent {
                inventory_id: ex.id.to_string(),
                asset_tag: ex.asset_tag.clone(),
                asset_name: ex.name.clone(),
                change_type: "MISSING_IN_CLOUD".to_string(),
                change_summary: format!(
                    "\"{}\" was not found in project \"{}\"; it may have been deleted.",
                    ex.name, outcome.project_id
                ),
            });
        }
    }

    let summary = json!({
        "totalDiscovered": outcome.resources.len(),
        "newAssetsCount": new_assets_count,
        "updatedAssetsCount": updated_assets_count,
        "unchangedAssetsCount": unchanged_assets_count,
        "decommissionedAssetsCount": decommissioned_assets_count,
        "warnings": outcome.warnings,
        "lastScannedAt": now.to_rfc3339()
    });
    sqlx::query(
        "UPDATE cloud_credentials SET scan_status = 'SUCCESS', last_scanned_at = $2, last_scan_summary = $3, last_scan_error = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1",
    )
    .bind(id)
    .bind(now)
    .bind(summary)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(ReScanSummaryResult {
        credential_id: id,
        credential_name: name,
        provider,
        project_id: Some(outcome.project_id),
        scanned_at: now.to_rfc3339(),
        total_discovered: outcome.resources.len(),
        new_assets_count,
        updated_assets_count,
        unchanged_assets_count,
        decommissioned_assets_count,
        drift_events,
        warnings: outcome.warnings,
    })
}

async fn scan_credential(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;
    Ok(Json(scan_credential_internal(&state, id).await?))
}

async fn scan_all_credentials(
    State(state): State<AppState>,
    user: CurrentUser,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let ids: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM cloud_credentials WHERE is_active = 1")
        .fetch_all(&state.pool)
        .await?;

    let mut results = Vec::new();
    for id in ids {
        match scan_credential_internal(&state, id).await {
            Ok(res) => results.push(res),
            Err(e) => tracing::warn!("Scan of credential {} failed: {:?}", id, e),
        }
    }
    Ok(Json(results))
}

// ---------------------------------------------------------------------------
// Local gcloud CLI integration. These shell out on the *server*, so they only work
// where the backend runs next to an authenticated gcloud CLI (local development).
// ---------------------------------------------------------------------------

#[derive(Debug, serde::Deserialize)]
pub struct GcpSyncRequest {
    pub project_ids: Option<Vec<String>>,
}

/// GCP project IDs: 6-30 chars, lowercase letters, digits and hyphens. Validating
/// before building the command line prevents argument/shell injection.
fn is_valid_project_id(id: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[a-z][a-z0-9-]{4,28}[a-z0-9]$").unwrap())
        .is_match(id)
}

async fn execute_gcloud_json(args: &[&str]) -> Result<Value, String> {
    // On Windows gcloud is a .cmd shim, which must be started through cmd.exe.
    #[cfg(windows)]
    let mut cmd = {
        let mut c = tokio::process::Command::new("cmd");
        c.args(["/C", "gcloud"]);
        c
    };
    #[cfg(not(windows))]
    let mut cmd = tokio::process::Command::new("gcloud");

    let output = cmd
        .args(args)
        .output()
        .await
        .map_err(|e| format!("Failed to execute gcloud: {}", e))?;

    if !output.status.success() {
        return Err(format!("gcloud error: {}", String::from_utf8_lossy(&output.stderr).trim()));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    if stdout.trim().is_empty() {
        return Ok(json!([]));
    }
    serde_json::from_str(&stdout).map_err(|e| format!("Failed to parse gcloud JSON output: {}", e))
}

async fn active_gcloud_account() -> Result<Option<String>, String> {
    let accounts = execute_gcloud_json(&["auth", "list", "--format=json"]).await?;
    Ok(accounts.as_array().and_then(|arr| {
        arr.iter()
            .find(|a| a.get("status").and_then(|s| s.as_str()).is_some_and(|s| s.eq_ignore_ascii_case("ACTIVE")))
            .and_then(|a| a.get("account"))
            .and_then(|v| v.as_str())
            .map(str::to_string)
    }))
}

async fn get_gcp_local_status(user: CurrentUser) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;
    Ok(Json(match active_gcloud_account().await {
        Ok(Some(account)) => json!({ "available": true, "connected": true, "account": account }),
        Ok(None) => json!({
            "available": true,
            "connected": false,
            "account": null,
            "message": "No active gcloud account. Run 'gcloud auth login' on the backend host."
        }),
        Err(err) => json!({ "available": false, "connected": false, "account": null, "error": err }),
    }))
}

async fn list_gcloud_project_ids() -> Result<Vec<String>, AppError> {
    let projects = execute_gcloud_json(&["projects", "list", "--format=json", "--quiet"])
        .await
        .map_err(|e| AppError::ServiceUnavailable(format!("Failed to list GCP projects: {}", e)))?;
    Ok(projects
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| p.get("projectId").and_then(|v| v.as_str()).map(str::to_string))
        .collect())
}

async fn get_gcp_local_projects(user: CurrentUser) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;
    execute_gcloud_json(&["projects", "list", "--format=json", "--quiet"])
        .await
        .map(Json)
        .map_err(|e| AppError::ServiceUnavailable(format!("Failed to list GCP projects: {}", e)))
}

/// Maps a GCE instance status onto the inventory status enum.
fn asset_status_for_vm(gce_status: &str) -> &'static str {
    match gce_status.to_ascii_uppercase().as_str() {
        "RUNNING" => "ACTIVE",
        "PROVISIONING" | "STAGING" => "PROVISIONING",
        _ => "MAINTENANCE", // STOPPING, TERMINATED, SUSPENDED, REPAIRING
    }
}

/// One asset found by the gcloud CLI, ready to upsert.
struct LocalAsset {
    asset_tag: String,
    name: String,
    asset_type: &'static str,
    status: &'static str,
    region: String,
    primary_ip: Option<String>,
    specs: Value,
    connection_info: Value,
    tags: Value,
}

fn local_tag(kind: &str, project: &str, name: &str) -> String {
    // asset_tag is VARCHAR(100)
    format!("AST-{kind}-GCP-{}-{}", project, name).to_uppercase().chars().take(100).collect()
}

async fn discover_local_project(project: &str, account: &str) -> (Vec<LocalAsset>, Vec<String>) {
    let mut assets = Vec::new();
    let mut warnings = Vec::new();
    let project_flag = format!("--project={project}");

    match execute_gcloud_json(&["compute", "instances", "list", &project_flag, "--format=json", "--quiet"]).await {
        Ok(vms) => {
            for vm in vms.as_array().into_iter().flatten() {
                let name = vm.get("name").and_then(|v| v.as_str()).unwrap_or("vm-instance");
                let gce_status = vm.get("status").and_then(|v| v.as_str()).unwrap_or("UNKNOWN");
                let zone = vm.get("zone").and_then(|v| v.as_str()).and_then(|z| z.rsplit('/').next()).unwrap_or("");
                let region = zone.rsplitn(2, '-').last().unwrap_or("unspecified").to_string();
                let nic = vm.pointer("/networkInterfaces/0");
                assets.push(LocalAsset {
                    asset_tag: local_tag("VM", project, name),
                    name: name.to_string(),
                    asset_type: "VIRTUAL_MACHINE",
                    status: asset_status_for_vm(gce_status),
                    region,
                    primary_ip: nic.and_then(|n| n.get("networkIP")).and_then(|v| v.as_str()).map(str::to_string),
                    specs: json!({
                        "machine_type": vm.get("machineType").and_then(|v| v.as_str()).and_then(|m| m.rsplit('/').next()),
                        "zone": zone,
                        "status": gce_status,
                        "nat_ip": nic.and_then(|n| n.pointer("/accessConfigs/0/natIP")),
                    }),
                    connection_info: json!({
                        "cloud_metadata": { "projectId": project, "zone": zone, "selfLink": vm.get("selfLink") },
                        "discovered_by": account
                    }),
                    tags: json!(["GCP", "COMPUTE_VM", project]),
                });
            }
        }
        Err(e) => warnings.push(format!("{project}: Compute Engine: {e}")),
    }

    match execute_gcloud_json(&["storage", "buckets", "list", &project_flag, "--format=json", "--quiet"]).await {
        Ok(buckets) => {
            for b in buckets.as_array().into_iter().flatten() {
                let name = b.get("name").and_then(|v| v.as_str()).unwrap_or("bucket");
                let location = b.get("location").and_then(|v| v.as_str()).unwrap_or("unspecified");
                assets.push(LocalAsset {
                    asset_tag: local_tag("STG", project, name),
                    name: name.to_string(),
                    asset_type: "STORAGE_BUCKET",
                    status: "ACTIVE",
                    region: location.to_lowercase(),
                    primary_ip: None,
                    specs: json!({ "storage_class": b.get("storageClass"), "location": location }),
                    connection_info: json!({
                        "cloud_metadata": { "projectId": project, "bucketUrl": format!("gs://{name}") },
                        "discovered_by": account
                    }),
                    tags: json!(["GCP", "STORAGE_BUCKET", project]),
                });
            }
        }
        Err(e) => warnings.push(format!("{project}: Cloud Storage: {e}")),
    }

    match execute_gcloud_json(&["container", "clusters", "list", &project_flag, "--format=json", "--quiet"]).await {
        Ok(clusters) => {
            for c in clusters.as_array().into_iter().flatten() {
                let name = c.get("name").and_then(|v| v.as_str()).unwrap_or("gke-cluster");
                let location = c.get("location").and_then(|v| v.as_str()).unwrap_or("unspecified");
                assets.push(LocalAsset {
                    asset_tag: local_tag("K8S", project, name),
                    name: name.to_string(),
                    asset_type: "KUBERNETES",
                    status: "ACTIVE",
                    region: location.to_string(),
                    primary_ip: c.get("endpoint").and_then(|v| v.as_str()).map(str::to_string),
                    specs: json!({ "k8s_version": c.get("currentMasterVersion"), "location": location, "status": c.get("status") }),
                    connection_info: json!({
                        "cloud_metadata": { "projectId": project, "clusterName": name },
                        "discovered_by": account
                    }),
                    tags: json!(["GCP", "KUBERNETES", project]),
                });
            }
        }
        Err(e) => warnings.push(format!("{project}: Kubernetes Engine: {e}")),
    }

    (assets, warnings)
}

async fn sync_gcp_local_resources(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Json(payload): Json<GcpSyncRequest>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let account = active_gcloud_account()
        .await
        .map_err(AppError::ServiceUnavailable)?
        .ok_or_else(|| AppError::ServiceUnavailable("No active gcloud account on the backend host.".to_string()))?;

    let requested: Vec<String> = payload.project_ids.unwrap_or_default().into_iter().map(|p| p.trim().to_string()).filter(|p| !p.is_empty()).collect();
    if let Some(bad) = requested.iter().find(|p| !is_valid_project_id(p)) {
        return Err(AppError::BadRequest(format!("Invalid GCP project ID: {bad}")));
    }
    let projects = if requested.is_empty() { list_gcloud_project_ids().await? } else { requested };

    let mut total = 0;
    let mut details = Vec::new();
    let mut warnings = Vec::new();

    for project in projects.iter().filter(|p| is_valid_project_id(p)) {
        let (assets, mut project_warnings) = discover_local_project(project, &account).await;
        warnings.append(&mut project_warnings);

        let mut tx = pool.begin().await?;
        for a in &assets {
            sqlx::query(
                r#"
                INSERT INTO inventories (
                    asset_tag, name, asset_scope, asset_type, environment, status,
                    provider, region, primary_ip, specs, connection_info, tags
                )
                VALUES ($1, $2, 'INTERNAL', $3::asset_type_enum, 'PROD', $4::asset_status_enum,
                        'GCP', $5, $6::inet, $7, $8, $9)
                ON CONFLICT (asset_tag) DO UPDATE SET
                    name = EXCLUDED.name,
                    status = EXCLUDED.status,
                    region = EXCLUDED.region,
                    primary_ip = EXCLUDED.primary_ip,
                    specs = EXCLUDED.specs,
                    connection_info = EXCLUDED.connection_info,
                    updated_at = CURRENT_TIMESTAMP
                "#,
            )
            .bind(&a.asset_tag)
            .bind(&a.name)
            .bind(a.asset_type)
            .bind(a.status)
            .bind(&a.region)
            .bind(&a.primary_ip)
            .bind(&a.specs)
            .bind(&a.connection_info)
            .bind(&a.tags)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;

        total += assets.len();
        details.push(json!({ "projectId": project, "discoveredCount": assets.len() }));
    }

    Ok(Json(json!({
        "status": "success",
        "account": account,
        "syncedProjectsCount": details.len(),
        "totalAssetsIngested": total,
        "details": details,
        "warnings": warnings
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_id_validation_rejects_injection() {
        assert!(is_valid_project_id("my-project-123"));
        assert!(!is_valid_project_id("proj & del *"));
        assert!(!is_valid_project_id("abc"));
        assert!(!is_valid_project_id("Project-Upper"));
    }

    #[test]
    fn spec_changes_ignores_null_and_equal_values() {
        let prev = json!({ "machine_type": "e2-small", "disk_gb": 50 });
        let cur = json!({ "machine_type": "e2-medium", "disk_gb": 50, "public_ip": null });
        assert_eq!(spec_changes(&prev, &cur), vec!["machine_type: \"e2-small\" -> \"e2-medium\"".to_string()]);
    }
}
