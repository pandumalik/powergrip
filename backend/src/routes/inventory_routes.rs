use std::str::FromStr;

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use ipnetwork::IpNetwork;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

use crate::auth::{CurrentUser, ADMIN, ADMIN_MANAGER};
use crate::error::{in_use, AppError};
use crate::input::{generated_code, non_blank, required, required_if_sent};
use crate::models::{
    BulkImportRequest, CreateInventoryDto, DiscoverCloudRequest, DiscoverCloudResponse,
    DiscoveredResource, Inventory, InventoryHistory, UpdateInventoryDto,
};
use crate::patch::Patch;
use crate::services::gcp_discovery;
use crate::state::AppState;

const MAX_BULK_IMPORT_ITEMS: usize = 500;

#[derive(Debug, Deserialize)]
pub struct InventoryFilterQuery {
    pub scope: Option<String>,
    pub r#type: Option<String>,
    pub provider: Option<String>,
    #[serde(rename = "clientId")]
    pub client_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub struct HistoryQuery {
    pub limit: Option<i64>,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/inventories", get(list_inventories).post(create_inventory))
        .route("/inventories/discover-cloud", post(discover_cloud))
        .route("/inventories/bulk-import", post(bulk_import))
        .route("/inventories/history/recent", get(get_recent_history))
        .route(
            "/inventories/:id",
            get(get_inventory)
                .put(update_inventory)
                .delete(delete_inventory),
        )
        .route("/inventories/:id/history", get(get_inventory_history))
}

/// `{history_limit}` is substituted with the number of embedded history entries.
/// Embedded `access_grants` are filtered by `($1 = false OR ag.employee_id = $2)` so
/// non-privileged employees never see colleagues' privileged access grants.
const INVENTORY_SELECT: &str = r#"
    SELECT
        i.id, i.client_id, i.project_id, i.asset_tag, i.name,
        i.asset_scope::text as asset_scope, i.asset_type::text as asset_type,
        i.environment::text as environment, i.status::text as status,
        i.provider::text as provider, i.region, host(i.primary_ip) as primary_ip,
        i.specs, i.connection_info, i.tags, i.created_at, i.updated_at,
        COALESCE((
            SELECT to_json(c) FROM (
                SELECT id, code, name, status::text as status, billing_email, country
                FROM clients WHERE id = i.client_id
            ) c
        )::json, 'null'::json) AS client,
        COALESCE((
            SELECT to_json(p) FROM (
                SELECT id, code, name, project_type::text as project_type, status::text as status
                FROM projects WHERE id = i.project_id
            ) p
        )::json, 'null'::json) AS project,
        COALESCE((
            SELECT json_agg(json_build_object(
                'id', ag.id,
                'employeeId', ag.employee_id,
                'accessLevel', ag.access_level::text,
                'status', ag.status::text,
                'validFrom', ag.valid_from,
                'validUntil', ag.valid_until
            )) FROM access_grants ag
            WHERE ag.inventory_id = i.id AND ($1 = false OR ag.employee_id = $2)
        ), '[]'::json) AS access_grants,
        COALESCE((
            SELECT json_agg(json_build_object(
                'id', h.id,
                'changeType', h.change_type,
                'changeSummary', h.change_summary,
                'previousState', h.previous_state,
                'newState', h.new_state,
                'source', h.source,
                'createdAt', h.created_at
            ) ORDER BY h.created_at DESC) FROM (
                SELECT * FROM inventory_history WHERE inventory_id = i.id ORDER BY created_at DESC LIMIT {history_limit}
            ) h
        ), '[]'::json) AS history
    FROM inventories i
"#;

fn inventory_select(history_limit: u32) -> String {
    INVENTORY_SELECT.replace("{history_limit}", &history_limit.to_string())
}

fn not_found(id: Uuid) -> AppError {
    AppError::NotFound(format!("Inventory item {id} not found"))
}

fn validate_optional_ip(raw: Option<String>) -> Result<Option<String>, AppError> {
    let ip = non_blank(raw);
    if let Some(ip) = ip.as_deref().filter(|ip| IpNetwork::from_str(ip).is_err()) {
        return Err(AppError::BadRequest(format!(
            "primaryIp '{ip}' is not a valid IP address or CIDR."
        )));
    }
    Ok(ip)
}

async fn list_inventories(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Query(filters): Query<InventoryFilterQuery>,
) -> Result<impl IntoResponse, AppError> {
    let own_only = !user.is_privileged();
    let query = format!(
        r#"{}
        WHERE ($3::text IS NULL OR i.asset_scope::text = $3)
          AND ($4::text IS NULL OR i.asset_type::text = $4)
          AND ($5::text IS NULL OR i.provider::text = $5)
          AND ($6::uuid IS NULL OR i.client_id = $6)
        ORDER BY i.created_at DESC"#,
        inventory_select(10)
    );

    let rows = sqlx::query_as::<_, Inventory>(&query)
        .bind(own_only)
        .bind(user.id)
        .bind(filters.scope)
        .bind(filters.r#type)
        .bind(filters.provider)
        .bind(filters.client_id)
        .fetch_all(&pool)
        .await?;

    Ok(Json(rows))
}

async fn fetch_inventory_by_id_scoped(
    pool: &PgPool,
    id: Uuid,
    viewer: Option<&CurrentUser>,
) -> Result<Inventory, AppError> {
    let own_only = viewer.is_some_and(|u| !u.is_privileged());
    let viewer_id = viewer.map(|u| u.id);

    sqlx::query_as::<_, Inventory>(&format!("{} WHERE i.id = $3", inventory_select(25)))
        .bind(own_only)
        .bind(viewer_id)
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| not_found(id))
}

async fn fetch_inventory_by_id(pool: &PgPool, id: Uuid) -> Result<Inventory, AppError> {
    fetch_inventory_by_id_scoped(pool, id, None).await
}

async fn get_inventory(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Inventory>, AppError> {
    Ok(Json(
        fetch_inventory_by_id_scoped(&pool, id, Some(&user)).await?,
    ))
}

#[allow(clippy::too_many_arguments)]
pub async fn record_history(
    tx: &mut Transaction<'_, Postgres>,
    inventory_id: Uuid,
    service_account_id: Option<Uuid>,
    change_type: &str,
    summary: &str,
    previous_state: Option<&Value>,
    new_state: &Value,
    source: &str,
) -> Result<(), AppError> {
    sqlx::query(
        r#"
        INSERT INTO inventory_history (inventory_id, service_account_id, change_type, change_summary, previous_state, new_state, source)
        VALUES ($1, $2, $3, $4, COALESCE($5, '{}'::jsonb), $6, $7)
        "#,
    )
    .bind(inventory_id)
    .bind(service_account_id)
    .bind(change_type)
    .bind(summary)
    .bind(previous_state)
    .bind(new_state)
    .bind(source)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// CLIENT-scoped assets must name their client; INTERNAL assets never have one.
fn resolve_client_scope(scope: &str, client_id: Option<Uuid>) -> Result<Option<Uuid>, AppError> {
    match scope {
        "INTERNAL" => Ok(None),
        "CLIENT" => client_id.map(Some).ok_or_else(|| {
            AppError::BadRequest("clientId is required for CLIENT-scoped assets".to_string())
        }),
        other => Err(AppError::BadRequest(format!(
            "Invalid assetScope '{other}'; expected INTERNAL or CLIENT."
        ))),
    }
}

async fn create_inventory(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Json(dto): Json<CreateInventoryDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let name = required(&dto.name, "name")?;
    let asset_tag = non_blank(dto.asset_tag).unwrap_or_else(|| generated_code("INV"));
    let asset_scope = dto.asset_scope.unwrap_or_else(|| "CLIENT".to_string());
    let client_id = resolve_client_scope(&asset_scope, dto.client_id)?;
    let asset_type = dto
        .asset_type
        .unwrap_or_else(|| "VIRTUAL_MACHINE".to_string());
    let environment = dto.environment.unwrap_or_else(|| "PROD".to_string());
    let status = dto.status.unwrap_or_else(|| "ACTIVE".to_string());
    let provider = required(&dto.provider.unwrap_or_default(), "provider")?;
    let region = non_blank(dto.region).unwrap_or_else(|| "unspecified".to_string());
    let primary_ip = validate_optional_ip(dto.primary_ip)?;
    let specs = dto.specs.unwrap_or_else(|| json!({}));
    let connection_info = dto.connection_info.unwrap_or_else(|| json!({}));
    let tags = dto.tags.unwrap_or_else(|| json!({}));

    let mut tx = pool.begin().await?;
    let new_id: Uuid = sqlx::query_scalar(
        r#"
        INSERT INTO inventories (
            client_id, project_id, asset_tag, name,
            asset_scope, asset_type, environment, status,
            provider, region, primary_ip, specs, connection_info, tags
        )
        VALUES (
            $1, $2, $3, $4,
            $5::asset_scope_enum, $6::asset_type_enum, $7::environment_enum, $8::asset_status_enum,
            $9::cloud_provider_enum, $10, $11::inet, $12, $13, $14
        )
        RETURNING id
        "#,
    )
    .bind(client_id)
    .bind(dto.project_id)
    .bind(&asset_tag)
    .bind(&name)
    .bind(&asset_scope)
    .bind(&asset_type)
    .bind(&environment)
    .bind(&status)
    .bind(&provider)
    .bind(&region)
    .bind(&primary_ip)
    .bind(&specs)
    .bind(&connection_info)
    .bind(&tags)
    .fetch_one(&mut *tx)
    .await?;

    record_history(
        &mut tx,
        new_id,
        None,
        "CREATED",
        &format!(
            "Asset registered: {} ({}) [{} {}]",
            name, asset_tag, provider, asset_type
        ),
        None,
        &json!({
            "name": name,
            "assetTag": asset_tag,
            "assetType": asset_type,
            "provider": provider,
            "region": region,
            "specs": specs,
            "status": status,
            "registeredBy": user.email,
        }),
        "MANUAL",
    )
    .await?;
    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(fetch_inventory_by_id(&pool, new_id).await?),
    ))
}

async fn update_inventory(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<UpdateInventoryDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let asset_tag = required_if_sent(dto.asset_tag, "assetTag")?;
    let name = required_if_sent(dto.name, "name")?;
    let primary_ip_set = dto.primary_ip.is_set();
    let primary_ip = validate_optional_ip(dto.primary_ip.value())?;

    let mut tx = pool.begin().await?;
    let before: Value =
        sqlx::query_scalar("SELECT to_jsonb(i) FROM inventories i WHERE id = $1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| not_found(id))?;

    let cur_scope = before["asset_scope"].as_str().unwrap_or_default();
    let effective_scope = dto.asset_scope.as_deref().unwrap_or(cur_scope);
    let candidate_client_id = match &dto.client_id {
        Patch::Missing => before["client_id"].as_str().and_then(|s| s.parse().ok()),
        Patch::Null => None,
        Patch::Value(cid) => Some(*cid),
    };
    let resolved_client_id = resolve_client_scope(effective_scope, candidate_client_id)?;

    let query = r#"
        UPDATE inventories SET
            client_id = $2,
            project_id = CASE WHEN $16 THEN $3 ELSE project_id END,
            asset_tag = COALESCE($4, asset_tag),
            name = COALESCE($5, name),
            asset_scope = COALESCE($6::asset_scope_enum, asset_scope),
            asset_type = COALESCE($7::asset_type_enum, asset_type),
            environment = COALESCE($8::environment_enum, environment),
            status = COALESCE($9::asset_status_enum, status),
            provider = COALESCE($10::cloud_provider_enum, provider),
            region = COALESCE($11, region),
            primary_ip = CASE WHEN $17 THEN $12::inet ELSE primary_ip END,
            specs = COALESCE($13, specs),
            connection_info = COALESCE($14, connection_info),
            tags = COALESCE($15, tags),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING to_jsonb(inventories)
    "#;

    let after: Value = sqlx::query_scalar(query)
        .bind(id)
        .bind(resolved_client_id)
        .bind(dto.project_id.as_ref().value())
        .bind(asset_tag)
        .bind(name)
        .bind(dto.asset_scope)
        .bind(dto.asset_type)
        .bind(dto.environment)
        .bind(dto.status)
        .bind(dto.provider)
        .bind(dto.region)
        .bind(primary_ip)
        .bind(dto.specs)
        .bind(dto.connection_info)
        .bind(dto.tags)
        .bind(dto.project_id.is_set())
        .bind(primary_ip_set)
        .fetch_one(&mut *tx)
        .await?;
    if let Some((change_type, summary, previous, new)) = describe_edit(&before, &after) {
        record_history(
            &mut tx,
            id,
            None,
            change_type,
            &summary,
            Some(&previous),
            &new,
            "MANUAL_EDIT",
        )
        .await?;
    }
    tx.commit().await?;

    Ok(Json(fetch_inventory_by_id(&pool, id).await?))
}

/// The history entry for an edit: type, summary, and the changed columns before and after.
fn describe_edit(before: &Value, after: &Value) -> Option<(&'static str, String, Value, Value)> {
    let changed: Vec<&String> = after
        .as_object()?
        .iter()
        .filter(|(column, value)| *column != "updated_at" && before[column.as_str()] != **value)
        .map(|(column, _)| column)
        .collect();
    let has = |column: &str| changed.iter().any(|c| *c == column);
    let change_type = if has("status") {
        "STATUS_CHANGED"
    } else if has("specs") {
        "SPECS_CHANGED"
    } else if changed.is_empty() {
        return None;
    } else {
        "UPDATED"
    };
    let names: Vec<String> = changed.iter().map(|c| c.replace('_', " ")).collect();
    // Connection details may hold secrets, which must not stay in the history.
    let values = |row: &Value| {
        let kept = changed.iter().filter(|c| **c != "connection_info");
        kept.map(|c| ((*c).clone(), row[c.as_str()].clone()))
            .collect::<Value>()
    };
    Some((
        change_type,
        format!("Changed {}", names.join(", ")),
        values(before),
        values(after),
    ))
}

async fn delete_inventory(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;

    let deleted = sqlx::query("DELETE FROM inventories WHERE id = $1")
        .bind(id)
        .execute(&pool)
        .await
        .map_err(in_use("Cannot delete this inventory resource because it is referenced by access grants or audit logs. Decommission the asset instead."))?;
    if deleted.rows_affected() == 0 {
        return Err(not_found(id));
    }
    Ok(Json(json!({ "success": true, "id": id })))
}

/// An inventory row as needed for matching against discovered cloud resources.
#[derive(sqlx::FromRow)]
pub struct ExistingAsset {
    pub id: Uuid,
    pub asset_tag: String,
    pub name: String,
    pub asset_type: String,
    pub primary_ip: Option<String>,
    pub specs: Value,
    pub cloud_project_id: Option<String>,
}

pub async fn load_existing_assets(pool: &PgPool) -> Result<Vec<ExistingAsset>, AppError> {
    let rows = sqlx::query_as(
        r#"
        SELECT id, asset_tag, name, asset_type::text AS asset_type,
               host(primary_ip) AS primary_ip, specs,
               connection_info->'cloud_metadata'->>'projectId' AS cloud_project_id
        FROM inventories
        "#,
    )
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// Matches a discovered resource to an existing asset by tag, else by name or primary IP.
/// Names and private IPs repeat between cloud projects, so assets of another project do not count.
pub fn find_existing<'a>(
    existing: &'a [ExistingAsset],
    c: &DiscoveredResource,
) -> Option<&'a ExistingAsset> {
    let same = |a: &str, b: &str| !b.trim().is_empty() && a.trim().eq_ignore_ascii_case(b.trim());
    let project = c.cloud_metadata["projectId"].as_str();
    existing
        .iter()
        .find(|e| same(&e.asset_tag, &c.asset_tag))
        .or_else(|| {
            existing.iter().find(|e| {
                (e.cloud_project_id.is_none() || e.cloud_project_id.as_deref() == project)
                    && ((e.asset_type == c.asset_type && same(&e.name, &c.name))
                        || (c.primary_ip.is_some() && e.primary_ip == c.primary_ip))
            })
        })
}

async fn discover_cloud(
    State(state): State<AppState>,
    user: CurrentUser,
    Json(payload): Json<DiscoverCloudRequest>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let (provider, creds) = match payload.credential_id {
        Some(cred_id) => {
            let row = sqlx::query(
                "SELECT provider::text as provider, key_blob FROM cloud_credentials WHERE id = $1",
            )
            .bind(cred_id)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Cloud credential {} not found", cred_id)))?;
            let blob: Value = row.get("key_blob");
            (
                row.get::<String, _>("provider"),
                state.cipher.decrypt(&blob).map_err(AppError::Internal)?,
            )
        }
        None => (
            payload.provider.unwrap_or_else(|| "GCP".to_string()),
            payload.credentials.ok_or_else(|| {
                AppError::BadRequest("credentials or credentialId is required".to_string())
            })?,
        ),
    };

    let outcome = gcp_discovery::discover_assets(&state.http, &provider, &creds)
        .await
        .map_err(AppError::BadRequest)?;

    let existing = load_existing_assets(&state.pool).await?;
    let mut duplicate_count = 0;
    let mut resources = outcome.resources;
    for candidate in &mut resources {
        if let Some(ex) = find_existing(&existing, candidate) {
            duplicate_count += 1;
            candidate.is_duplicate = true;
            candidate.duplicate_reason = Some(match &candidate.primary_ip {
                Some(ip) if ex.primary_ip.as_ref() == Some(ip) => {
                    format!("Matches IP {} (\"{}\")", ip, ex.name)
                }
                _ => format!("Matches existing asset \"{}\"", ex.name),
            });
            candidate.existing_asset_tag = Some(ex.asset_tag.clone());
            candidate.existing_id = Some(ex.id.to_string());
        }
    }

    Ok(Json(DiscoverCloudResponse {
        provider,
        project_id: Some(outcome.project_id),
        account_email: Some(outcome.account_email),
        discovered_count: resources.len(),
        duplicate_count,
        resources,
        warnings: outcome.warnings,
    }))
}

async fn bulk_import(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Json(payload): Json<BulkImportRequest>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    if payload.items.is_empty() {
        return Err(AppError::BadRequest(
            "No items specified for bulk import".to_string(),
        ));
    }
    if payload.items.len() > MAX_BULK_IMPORT_ITEMS {
        return Err(AppError::BadRequest(format!(
            "Bulk import is limited to {MAX_BULK_IMPORT_ITEMS} items per request."
        )));
    }

    // All-or-nothing: a failure on any item rolls back the whole import.
    let mut tx = pool.begin().await?;
    let mut imported_ids = Vec::with_capacity(payload.items.len());

    for item in payload.items {
        let name = required(&item.name, "The name of every item")?;
        let prov = item.provider.unwrap_or_else(|| "GCP".to_string());
        let tag =
            non_blank(item.asset_tag).unwrap_or_else(|| generated_code(&format!("AST-{prov}")));
        let scope = item.asset_scope.unwrap_or_else(|| "CLIENT".to_string());
        let client_id = resolve_client_scope(&scope, item.client_id).map_err(|e| match e {
            AppError::BadRequest(why) => AppError::BadRequest(format!("\"{name}\": {why}")),
            e => e,
        })?;
        let a_type = item
            .asset_type
            .unwrap_or_else(|| "VIRTUAL_MACHINE".to_string());
        let reg = non_blank(item.region).unwrap_or_else(|| "unspecified".to_string());
        let ip = validate_optional_ip(item.primary_ip)?;
        let specs = item.specs.unwrap_or_else(|| json!({}));
        let tags = json!(item
            .tags
            .unwrap_or_else(|| vec![prov.clone(), "Cloud-Imported".to_string()]));
        let conn_info =
            json!({ "cloud_metadata": item.cloud_metadata.unwrap_or_else(|| json!({})) });

        let new_id: Uuid = sqlx::query_scalar(
            r#"
            INSERT INTO inventories (
                client_id, asset_tag, name, asset_scope, asset_type,
                environment, status, provider, region, primary_ip,
                specs, connection_info, tags
            )
            VALUES (
                $1, $2, $3, $4::asset_scope_enum, $5::asset_type_enum,
                'PROD'::environment_enum, 'ACTIVE'::asset_status_enum, $6::cloud_provider_enum, $7, $8::inet,
                $9, $10, $11
            )
            RETURNING id
            "#,
        )
        .bind(client_id)
        .bind(&tag)
        .bind(&name)
        .bind(&scope)
        .bind(&a_type)
        .bind(&prov)
        .bind(&reg)
        .bind(&ip)
        .bind(&specs)
        .bind(&conn_info)
        .bind(&tags)
        .fetch_one(&mut *tx)
        .await?;

        record_history(
            &mut tx,
            new_id,
            None,
            "CREATED",
            &format!("Cloud asset imported: {} ({}) [{}]", name, tag, prov),
            None,
            &json!({ "name": name, "assetTag": tag, "provider": prov, "region": reg, "primaryIp": ip, "specs": specs }),
            "CLOUD_IMPORT",
        )
        .await?;
        imported_ids.push(new_id);
    }
    tx.commit().await?;

    let imported = sqlx::query_as::<_, Inventory>(&format!(
        "{} WHERE i.id = ANY($3) ORDER BY i.created_at DESC",
        inventory_select(25)
    ))
    .bind(false)
    .bind(user.id)
    .bind(&imported_ids)
    .fetch_all(&pool)
    .await?;

    Ok(Json(json!({
        "importedCount": imported.len(),
        "items": imported
    })))
}

async fn get_inventory_history(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    let rows = sqlx::query_as::<_, InventoryHistory>(
        r#"
        SELECT
            h.id, h.inventory_id, h.service_account_id, h.change_type, h.change_summary,
            h.previous_state, h.new_state, h.source, h.created_at,
            (
                SELECT to_json(cc) FROM (
                    SELECT id, name, provider::text as provider FROM cloud_credentials WHERE id = h.service_account_id
                ) cc
            ) as service_account
        FROM inventory_history h
        WHERE h.inventory_id = $1
        ORDER BY h.created_at DESC
        "#,
    )
    .bind(id)
    .fetch_all(&pool)
    .await?;

    Ok(Json(rows))
}

async fn get_recent_history(
    State(pool): State<PgPool>,
    Query(query_params): Query<HistoryQuery>,
) -> Result<impl IntoResponse, AppError> {
    let limit = query_params.limit.unwrap_or(50).clamp(1, 500);

    let rows = sqlx::query_as::<_, InventoryHistory>(
        r#"
        SELECT
            h.id, h.inventory_id, h.service_account_id, h.change_type, h.change_summary,
            h.previous_state, h.new_state, h.source, h.created_at,
            (
                SELECT to_json(i) FROM (
                    SELECT id, asset_tag, name, provider::text as provider, region, host(primary_ip) as primary_ip
                    FROM inventories WHERE id = h.inventory_id
                ) i
            ) as inventory,
            (
                SELECT to_json(cc) FROM (
                    SELECT id, name, provider::text as provider FROM cloud_credentials WHERE id = h.service_account_id
                ) cc
            ) as service_account
        FROM inventory_history h
        ORDER BY h.created_at DESC
        LIMIT $1
        "#,
    )
    .bind(limit)
    .fetch_all(&pool)
    .await?;

    Ok(Json(rows))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_client_scope_invariants() {
        let cid = Uuid::new_v4();
        assert_eq!(resolve_client_scope("INTERNAL", Some(cid)).unwrap(), None);
        assert_eq!(resolve_client_scope("INTERNAL", None).unwrap(), None);
        assert_eq!(
            resolve_client_scope("CLIENT", Some(cid)).unwrap(),
            Some(cid)
        );
        assert!(resolve_client_scope("CLIENT", None).is_err());
        assert!(resolve_client_scope("BOGUS", Some(cid)).is_err());
    }

    #[test]
    fn validates_optional_ip_addresses() {
        assert_eq!(validate_optional_ip(None).unwrap(), None);
        assert_eq!(validate_optional_ip(Some("   ".into())).unwrap(), None);
        assert_eq!(
            validate_optional_ip(Some(" 10.0.1.5 ".into())).unwrap(),
            Some("10.0.1.5".into())
        );
        assert_eq!(
            validate_optional_ip(Some("10.0.0.0/24".into())).unwrap(),
            Some("10.0.0.0/24".into())
        );
        assert!(validate_optional_ip(Some("999.999.999.999".into())).is_err());
        assert!(validate_optional_ip(Some("not-an-ip".into())).is_err());
    }

    #[test]
    fn describes_what_an_edit_changed() {
        let before = json!({ "name": "a", "status": "ACTIVE", "specs": {}, "connection_info": {}, "updated_at": 1 });
        let edit = |column: &str, value: Value| {
            let mut after = before.clone();
            after["updated_at"] = json!(2);
            after[column] = value;
            describe_edit(&before, &after)
        };
        assert_eq!(edit("name", json!("a")), None);
        assert_eq!(
            edit("name", json!("b")),
            Some((
                "UPDATED",
                "Changed name".to_string(),
                json!({ "name": "a" }),
                json!({ "name": "b" })
            ))
        );
        assert_eq!(
            edit("status", json!("ISOLATED")).unwrap().0,
            "STATUS_CHANGED"
        );
        assert_eq!(
            edit("specs", json!({ "cpu": 2 })).unwrap().0,
            "SPECS_CHANGED"
        );
        let secret = edit("connection_info", json!({ "password": "x" })).unwrap();
        assert_eq!(secret.1, "Changed connection info");
        assert_eq!((secret.2, secret.3), (json!({}), json!({})));
    }

    #[test]
    fn find_existing_matches_tag_name_or_ip() {
        let existing = vec![ExistingAsset {
            id: Uuid::new_v4(),
            asset_tag: "AST-GCP-VM-01".into(),
            name: "prod-api-1".into(),
            asset_type: "VIRTUAL_MACHINE".into(),
            primary_ip: Some("10.10.0.12".into()),
            specs: json!({}),
            cloud_project_id: Some("project-a".into()),
        }];
        let base = DiscoveredResource {
            candidate_id: "c1".into(),
            name: "other".into(),
            asset_tag: "ast-gcp-vm-01".into(),
            asset_type: "VIRTUAL_MACHINE".into(),
            provider: "GCP".into(),
            region: "us-central1".into(),
            zone: None,
            primary_ip: None,
            specs: json!({}),
            cloud_metadata: json!({ "projectId": "project-a" }),
            is_duplicate: false,
            duplicate_reason: None,
            existing_asset_tag: None,
            existing_id: None,
        };
        assert!(find_existing(&existing, &base).is_some());

        let mut by_ip = base.clone();
        by_ip.asset_tag = "AST-NEW".into();
        by_ip.primary_ip = Some("10.10.0.12".into());
        assert!(find_existing(&existing, &by_ip).is_some());
        // The same private IP or name in another project is another machine.
        by_ip.name = "prod-api-1".into();
        by_ip.cloud_metadata = json!({ "projectId": "project-b" });
        assert!(find_existing(&existing, &by_ip).is_none());

        let mut by_name = base.clone();
        by_name.asset_tag = "AST-NEW".into();
        by_name.name = "Prod-API-1".into();
        assert!(find_existing(&existing, &by_name).is_some());
        by_name.asset_type = "KUBERNETES".into();
        assert!(find_existing(&existing, &by_name).is_none());

        let mut miss = base;
        miss.asset_tag = "AST-NEW".into();
        assert!(find_existing(&existing, &miss).is_none());
    }
}
