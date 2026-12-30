//! Live GCP asset discovery using a service-account key (Compute Engine, Cloud SQL, GKE).

use std::sync::OnceLock;

use jsonwebtoken::{encode, Algorithm, EncodingKey, Header};
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};

use crate::models::DiscoveredResource;

const DEFAULT_TOKEN_URI: &str = "https://oauth2.googleapis.com/token";
const ALLOWED_TOKEN_URIS: &[&str] = &[
    "https://oauth2.googleapis.com/token",
    "https://accounts.google.com/o/oauth2/token",
];

pub struct DiscoveryOutcome {
    pub project_id: String,
    pub account_email: String,
    pub resources: Vec<DiscoveredResource>,
    /// Per-API failures that did not abort the whole discovery (e.g. API disabled).
    pub warnings: Vec<String>,
}

struct ServiceAccount {
    project_id: String,
    client_email: String,
    private_key: String,
    private_key_id: Option<String>,
    token_uri: String,
}

#[derive(Serialize)]
struct AssertionClaims<'a> {
    iss: &'a str,
    sub: &'a str,
    aud: &'a str,
    scope: &'a str,
    iat: i64,
    exp: i64,
}

/// Validates a GCP project ID (6-30 chars, lowercase letters, digits, hyphens).
pub fn is_valid_gcp_project_id(id: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[a-z][a-z0-9-]{4,28}[a-z0-9]$").unwrap())
        .is_match(id)
}

fn validate_token_uri(uri: &str) -> Result<String, String> {
    let trimmed = uri.trim();
    if ALLOWED_TOKEN_URIS.contains(&trimmed) {
        Ok(trimmed.to_string())
    } else {
        Err(format!(
            "Unsupported service-account token_uri \"{trimmed}\"; only official Google OAuth token endpoints are permitted."
        ))
    }
}

fn parse_service_account(creds: &Value) -> Result<ServiceAccount, String> {
    let s = |k: &str| {
        creds
            .get(k)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_string)
    };
    if s("type").as_deref() != Some("service_account") {
        return Err("The credential is not a GCP service-account JSON key (type must be \"service_account\").".to_string());
    }
    let missing = |k: &str| format!("Service-account key is missing \"{k}\".");
    let project_id = s("project_id").ok_or_else(|| missing("project_id"))?;
    if !is_valid_gcp_project_id(&project_id) {
        return Err(format!(
            "Service-account key has an invalid project_id \"{project_id}\"."
        ));
    }
    let token_uri = match s("token_uri") {
        Some(uri) => validate_token_uri(&uri)?,
        None => DEFAULT_TOKEN_URI.to_string(),
    };

    Ok(ServiceAccount {
        project_id,
        client_email: s("client_email").ok_or_else(|| missing("client_email"))?,
        private_key: s("private_key")
            .ok_or_else(|| missing("private_key"))?
            .trim_matches('"')
            .replace("\\n", "\n")
            .replace("\r\n", "\n"),
        private_key_id: s("private_key_id"),
        token_uri,
    })
}

async fn access_token(http: &reqwest::Client, sa: &ServiceAccount) -> Result<String, String> {
    let now = chrono::Utc::now().timestamp();
    let mut header = Header::new(Algorithm::RS256);
    header.kid = sa.private_key_id.clone();
    let claims = AssertionClaims {
        iss: &sa.client_email,
        sub: &sa.client_email,
        aud: &sa.token_uri,
        scope: "https://www.googleapis.com/auth/cloud-platform",
        iat: now,
        exp: now + 3600,
    };
    let key = EncodingKey::from_rsa_pem(sa.private_key.as_bytes())
        .map_err(|e| format!("Invalid service-account private key: {e}"))?;
    let assertion =
        encode(&header, &claims, &key).map_err(|e| format!("Failed to sign GCP assertion: {e}"))?;

    let res = http
        .post(&sa.token_uri)
        .form(&[
            ("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"),
            ("assertion", assertion.as_str()),
        ])
        .send()
        .await
        .map_err(|e| format!("Could not reach Google OAuth endpoint: {e}"))?;
    let status = res.status();
    let body: Value = res.json().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("GCP authentication failed ({status}): {body}"));
    }
    body.get("access_token")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .ok_or_else(|| "GCP authentication returned no access token".to_string())
}

async fn get_json(
    http: &reqwest::Client,
    token: &str,
    url: &str,
    api: &str,
) -> Result<Value, String> {
    let res = http
        .get(url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("{api}: request failed: {e}"))?;
    let status = res.status();
    let body: Value = res.json().await.unwrap_or_default();
    if !status.is_success() {
        let msg = body
            .pointer("/error/message")
            .and_then(|v| v.as_str())
            .unwrap_or("unknown error");
        return Err(format!("{api} ({status}): {msg}"));
    }
    Ok(body)
}

/// "asia-southeast2-a" -> "asia-southeast2"
fn region_of(location: &str) -> String {
    location.split('-').take(2).collect::<Vec<_>>().join("-")
}

fn tag_suffix(s: &str, n: usize) -> String {
    let clean: String = s.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    let start = clean.len().saturating_sub(n);
    clean[start..].to_uppercase()
}

#[allow(clippy::too_many_arguments)]
fn candidate(
    id: String,
    name: &str,
    asset_tag: String,
    asset_type: &str,
    region: String,
    zone: Option<String>,
    primary_ip: Option<String>,
    specs: Value,
    cloud_metadata: Value,
) -> DiscoveredResource {
    DiscoveredResource {
        candidate_id: id,
        name: name.to_string(),
        asset_tag,
        asset_type: asset_type.to_string(),
        provider: "GCP".to_string(),
        region,
        zone,
        primary_ip,
        specs,
        cloud_metadata,
        is_duplicate: false,
        duplicate_reason: None,
        existing_asset_tag: None,
        existing_id: None,
    }
}

async fn compute_instances(
    http: &reqwest::Client,
    token: &str,
    project: &str,
) -> Result<Vec<DiscoveredResource>, String> {
    let url = format!(
        "https://compute.googleapis.com/compute/v1/projects/{project}/aggregated/instances"
    );
    let data = get_json(http, token, &url, "Compute Engine API").await?;
    let mut out = Vec::new();
    let Some(items) = data.get("items").and_then(|v| v.as_object()) else {
        return Ok(out);
    };
    for (zone_key, zone_data) in items {
        let zone = zone_key.trim_start_matches("zones/").to_string();
        for inst in zone_data
            .get("instances")
            .and_then(|v| v.as_array())
            .into_iter()
            .flatten()
        {
            let name = inst
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("unnamed-instance");
            let inst_id = inst.get("id").and_then(|v| v.as_str()).unwrap_or(name);
            let nic = inst.pointer("/networkInterfaces/0");
            let private_ip = nic
                .and_then(|n| n.get("networkIP"))
                .and_then(|v| v.as_str())
                .map(str::to_string);
            let public_ip = nic
                .and_then(|n| n.pointer("/accessConfigs/0/natIP"))
                .and_then(|v| v.as_str());
            let machine_type = inst
                .get("machineType")
                .and_then(|v| v.as_str())
                .and_then(|m| m.rsplit('/').next())
                .unwrap_or("custom");
            let disk_gb = inst.pointer("/disks/0/diskSizeGb").and_then(|v| {
                v.as_str()
                    .and_then(|s| s.parse::<i64>().ok())
                    .or_else(|| v.as_i64())
            });
            let status = inst.get("status").cloned().unwrap_or(Value::Null);

            out.push(candidate(
                format!("gcp-vm-{inst_id}"),
                name,
                format!("AST-GCP-VM-{}", tag_suffix(inst_id, 6)),
                "VIRTUAL_MACHINE",
                region_of(&zone),
                Some(zone.clone()),
                private_ip,
                json!({
                    "machine_type": machine_type,
                    "disk_gb": disk_gb,
                    "status": status,
                    "public_ip": public_ip,
                    "cpu_platform": inst.get("cpuPlatform"),
                }),
                json!({
                    "projectId": project,
                    "zone": zone,
                    "instanceId": inst_id,
                    "status": status,
                    "creationTimestamp": inst.get("creationTimestamp"),
                    "tags": inst.pointer("/tags/items").cloned().unwrap_or(json!([])),
                }),
            ));
        }
    }
    Ok(out)
}

async fn cloud_sql_instances(
    http: &reqwest::Client,
    token: &str,
    project: &str,
) -> Result<Vec<DiscoveredResource>, String> {
    let url = format!("https://sqladmin.googleapis.com/sql/v1beta4/projects/{project}/instances");
    let data = get_json(http, token, &url, "Cloud SQL Admin API").await?;
    let mut out = Vec::new();
    for sql in data
        .get("items")
        .and_then(|v| v.as_array())
        .into_iter()
        .flatten()
    {
        let name = sql
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("unnamed-sql");
        let ips = sql.get("ipAddresses").and_then(|v| v.as_array());
        let ip = ips
            .and_then(|a| {
                a.iter()
                    .find(|ip| ip.get("type").and_then(|t| t.as_str()) == Some("PRIVATE"))
                    .or(a.first())
            })
            .and_then(|ip| ip.get("ipAddress"))
            .and_then(|v| v.as_str())
            .map(str::to_string);
        let region = sql
            .get("region")
            .and_then(|v| v.as_str())
            .unwrap_or("global")
            .to_string();

        out.push(candidate(
            format!("gcp-sql-{name}"),
            name,
            format!("AST-GCP-DB-{}", tag_suffix(name, 8)),
            "DATABASE",
            region,
            sql.get("gceZone").and_then(|v| v.as_str()).map(str::to_string),
            ip,
            json!({
                "engine": sql.get("databaseVersion"),
                "tier": sql.pointer("/settings/tier"),
                "disk_gb": sql.pointer("/settings/dataDiskSizeGb").and_then(|v| v.as_str()).and_then(|s| s.parse::<i64>().ok()),
                "ha_enabled": sql.pointer("/settings/availabilityType").and_then(|v| v.as_str()) == Some("REGIONAL"),
                "state": sql.get("state"),
            }),
            json!({
                "projectId": project,
                "instanceType": "CloudSQL",
                "version": sql.get("databaseVersion"),
                "state": sql.get("state"),
                "backendType": sql.get("backendType"),
            }),
        ));
    }
    Ok(out)
}

async fn gke_clusters(
    http: &reqwest::Client,
    token: &str,
    project: &str,
) -> Result<Vec<DiscoveredResource>, String> {
    let url =
        format!("https://container.googleapis.com/v1/projects/{project}/locations/-/clusters");
    let data = get_json(http, token, &url, "Kubernetes Engine API").await?;
    let mut out = Vec::new();
    for cluster in data
        .get("clusters")
        .and_then(|v| v.as_array())
        .into_iter()
        .flatten()
    {
        let name = cluster
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("unnamed-cluster");
        let location = cluster
            .get("location")
            .and_then(|v| v.as_str())
            .unwrap_or("global");
        let node_pools = cluster.get("nodePools").and_then(|v| v.as_array());

        out.push(candidate(
            format!("gcp-gke-{name}"),
            name,
            format!("AST-GCP-K8S-{}", tag_suffix(name, 8)),
            "KUBERNETES",
            region_of(location),
            Some(location.to_string()),
            cluster
                .get("endpoint")
                .or_else(|| cluster.pointer("/privateClusterConfig/privateEndpoint"))
                .and_then(|v| v.as_str())
                .map(str::to_string),
            json!({
                "k8s_version": cluster.get("currentMasterVersion"),
                "total_nodes": cluster.get("currentNodeCount"),
                "node_pools": node_pools.map(|p| p.len()).unwrap_or(0),
                "status": cluster.get("status"),
                "autopilot": cluster.pointer("/autopilot/enabled").and_then(|v| v.as_bool()).unwrap_or(false),
            }),
            json!({
                "projectId": project,
                "endpoint": cluster.get("endpoint"),
                "status": cluster.get("status"),
                "nodePools": node_pools.map(|pools| pools.iter().map(|np| json!({
                    "name": np.get("name"),
                    "machineType": np.pointer("/config/machineType"),
                    "count": np.get("initialNodeCount"),
                })).collect::<Vec<_>>()).unwrap_or_default(),
            }),
        ));
    }
    Ok(out)
}

/// Runs live discovery for the given provider and credential.
pub async fn discover_assets(
    http: &reqwest::Client,
    provider: &str,
    creds: &Value,
) -> Result<DiscoveryOutcome, String> {
    if !provider.eq_ignore_ascii_case("GCP") {
        return Err(format!(
            "Live discovery for {provider} is not supported yet; only GCP service-account keys can be scanned."
        ));
    }

    let sa = parse_service_account(creds)?;
    let token = access_token(http, &sa).await?;
    let project = sa.project_id.as_str();

    let (vms, sql, gke) = tokio::join!(
        compute_instances(http, &token, project),
        cloud_sql_instances(http, &token, project),
        gke_clusters(http, &token, project),
    );

    let mut resources = Vec::new();
    let mut warnings = Vec::new();
    for result in [vms, sql, gke] {
        match result {
            Ok(mut found) => resources.append(&mut found),
            Err(e) => warnings.push(e),
        }
    }
    if warnings.len() == 3 {
        return Err(format!(
            "GCP discovery failed for project {project}: {}",
            warnings.join("; ")
        ));
    }

    tracing::info!(
        "GCP discovery for {} found {} resources ({} warnings)",
        project,
        resources.len(),
        warnings.len()
    );
    Ok(DiscoveryOutcome {
        project_id: sa.project_id,
        account_email: sa.client_email,
        resources,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_sa_json() -> Value {
        json!({
            "type": "service_account",
            "project_id": "powergrip-prod-01",
            "client_email": "scanner@powergrip-prod-01.iam.gserviceaccount.com",
            "private_key": "-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n",
            "token_uri": "https://oauth2.googleapis.com/token"
        })
    }

    #[test]
    fn parses_valid_service_account_and_unescapes_newlines() {
        let sa = parse_service_account(&valid_sa_json()).unwrap();
        assert_eq!(sa.project_id, "powergrip-prod-01");
        assert!(sa.private_key.contains('\n'));
        assert_eq!(sa.token_uri, DEFAULT_TOKEN_URI);
    }

    #[test]
    fn rejects_ssrf_token_uri() {
        let mut sa = valid_sa_json();
        sa["token_uri"] = json!("http://169.254.169.254/computeMetadata/v1/");
        assert!(parse_service_account(&sa).is_err());

        sa["token_uri"] = json!("https://evil.example.com/token");
        assert!(parse_service_account(&sa).is_err());
    }

    #[test]
    fn rejects_invalid_or_traversal_project_id() {
        let mut sa = valid_sa_json();
        sa["project_id"] = json!("../other-project");
        assert!(parse_service_account(&sa).is_err());

        sa["project_id"] = json!("bad");
        assert!(parse_service_account(&sa).is_err());
    }

    #[test]
    fn region_and_tag_helpers() {
        assert_eq!(region_of("asia-southeast2-a"), "asia-southeast2");
        assert_eq!(region_of("us-central1"), "us-central1");
        assert_eq!(tag_suffix("my-cluster-99", 6), "STER99");
    }
}
