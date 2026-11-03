use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, patch, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

use crate::auth::{CurrentUser, ADMIN, ADMIN_MANAGER};
use crate::error::AppError;
use crate::models::{
    BulkImportRequest, CreateInventoryDto, DiscoverCloudRequest, DiscoverCloudResponse,
    DiscoveredResource, Inventory, InventoryHistory, UpdateInventoryDto,
};
use crate::services::gcp_discovery;
use crate::state::AppState;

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
        .route("/inventories/:id/specs", patch(update_specs))
        .route("/inventories/:id/status", patch(update_status))
        .route("/inventories/:id/history", get(get_inventory_history))
}

/// `{history_limit}` is substituted with the number of embedded history entries.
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
            )) FROM access_grants ag WHERE ag.inventory_id = i.id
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

async fn list_inventories(
    State(pool): State<PgPool>,
    Query(filters): Query<InventoryFilterQuery>,
) -> Result<impl IntoResponse, AppError> {
    let query = format!(
        r#"{}
        WHERE ($1::text IS NULL OR i.asset_scope::text = $1)
          AND ($2::text IS NULL OR i.asset_type::text = $2)
          AND ($3::text IS NULL OR i.provider::text = $3)
          AND ($4::uuid IS NULL OR i.client_id = $4)
        ORDER BY i.created_at DESC"#,
        inventory_select(10)
    );

    let rows = sqlx::query_as::<_, Inventory>(&query)
        .bind(filters.scope)
        .bind(filters.r#type)
        .bind(filters.provider)
        .bind(filters.client_id)
        .fetch_all(&pool)
        .await?;

    Ok(Json(rows))
}

pub async fn fetch_inventory_by_id(pool: &PgPool, id: Uuid) -> Result<Inventory, AppError> {
    sqlx::query_as::<_, Inventory>(&format!("{} WHERE i.id = $1", inventory_select(25)))
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Inventory item {} not found", id)))
}

async fn get_inventory(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
) -> Result<Json<Inventory>, AppError> {
    Ok(Json(fetch_inventory_by_id(&pool, id).await?))
}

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
        _ => client_id
            .map(Some)
            .ok_or_else(|| AppError::BadRequest("clientId is required for CLIENT-scoped assets".to_string())),
    }
}

async fn create_inventory(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Json(dto): Json<CreateInventoryDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    if dto.name.trim().is_empty() {
        return Err(AppError::BadRequest("name is required".to_string()));
    }
    let asset_tag = dto
        .asset_tag
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("INV-{}", &Uuid::new_v4().simple().to_string()[..8].to_uppercase()));

    let asset_scope = dto.asset_scope.unwrap_or_else(|| "CLIENT".to_string());
    let client_id = resolve_client_scope(&asset_scope, dto.client_id)?;
    let asset_type = dto.asset_type.unwrap_or_else(|| "VIRTUAL_MACHINE".to_string());
    let environment = dto.environment.unwrap_or_else(|| "PROD".to_string());
    let status = dto.status.unwrap_or_else(|| "ACTIVE".to_string());
    let provider = dto
        .provider
        .ok_or_else(|| AppError::BadRequest("provider is required".to_string()))?;
    let region = dto
        .region
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "unspecified".to_string());
    let primary_ip = dto.primary_ip.filter(|s| !s.trim().is_empty());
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
    .bind(dto.name.trim())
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
        &format!("Asset registered: {} ({}) [{} {}]", dto.name.trim(), asset_tag, provider, asset_type),
        None,
        &json!({
            "name": dto.name.trim(),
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

    Ok((StatusCode::CREATED, Json(fetch_inventory_by_id(&pool, new_id).await?)))
}

async fn update_inventory(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<UpdateInventoryDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let query = r#"
        UPDATE inventories SET
            client_id = CASE WHEN $16 THEN $2 ELSE client_id END,
            project_id = CASE WHEN $17 THEN $3 ELSE project_id END,
            asset_tag = COALESCE($4, asset_tag),
            name = COALESCE($5, name),
            asset_scope = COALESCE($6::asset_scope_enum, asset_scope),
            asset_type = COALESCE($7::asset_type_enum, asset_type),
            environment = COALESCE($8::environment_enum, environment),
            status = COALESCE($9::asset_status_enum, status),
            provider = COALESCE($10::cloud_provider_enum, provider),
            region = COALESCE($11, region),
            primary_ip = CASE WHEN $18 THEN $12::inet ELSE primary_ip END,
            specs = COALESCE($13, specs),
            connection_info = COALESCE($14, connection_info),
            tags = COALESCE($15, tags),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING id
    "#;

    sqlx::query(query)
        .bind(id)
        .bind(dto.client_id.as_ref().value().copied())
        .bind(dto.project_id.as_ref().value().copied())
        .bind(dto.asset_tag)
        .bind(dto.name)
        .bind(dto.asset_scope)
        .bind(dto.asset_type)
        .bind(dto.environment)
        .bind(dto.status)
        .bind(dto.provider)
        .bind(dto.region)
        .bind(dto.primary_ip.as_ref().value().filter(|s| !s.trim().is_empty()).cloned())
        .bind(dto.specs)
        .bind(dto.connection_info)
        .bind(dto.tags)
        .bind(dto.client_id.is_set())
        .bind(dto.project_id.is_set())
        .bind(dto.primary_ip.is_set())
        .fetch_optional(&pool)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Inventory item {} not found", id)))?;

    Ok(Json(fetch_inventory_by_id(&pool, id).await?))
}

#[derive(Debug, Deserialize)]
struct UpdateSpecsDto {
    specs: Value,
}

async fn update_specs(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<UpdateSpecsDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let mut tx = pool.begin().await?;
    let previous: Value = sqlx::query_scalar("SELECT specs FROM inventories WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Inventory item {} not found", id)))?;

    let mut merged = previous.clone();
    match (merged.as_object_mut(), dto.specs.as_object()) {
        (Some(cur), Some(new)) => {
            for (k, v) in new {
                cur.insert(k.clone(), v.clone());
            }
        }
        _ => merged = dto.specs.clone(),
    }

    sqlx::query("UPDATE inventories SET specs = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1")
        .bind(id)
        .bind(&merged)
        .execute(&mut *tx)
        .await?;
    record_history(&mut tx, id, None, "SPECS_CHANGED", "Resource specifications updated", Some(&previous), &merged, "MANUAL_EDIT").await?;
    tx.commit().await?;

    Ok(Json(fetch_inventory_by_id(&pool, id).await?))
}

#[derive(Debug, Deserialize)]
struct UpdateStatusDto {
    status: String,
}

async fn update_status(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<UpdateStatusDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let mut tx = pool.begin().await?;
    let previous: String = sqlx::query_scalar("SELECT status::text FROM inventories WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Inventory item {} not found", id)))?;

    sqlx::query("UPDATE inventories SET status = $2::asset_status_enum, updated_at = CURRENT_TIMESTAMP WHERE id = $1")
        .bind(id)
        .bind(&dto.status)
        .execute(&mut *tx)
        .await?;
    record_history(
        &mut tx,
        id,
        None,
        "STATUS_CHANGED",
        &format!("Status changed from {} to {}", previous, dto.status),
        Some(&json!({ "status": previous })),
        &json!({ "status": dto.status }),
        "MANUAL_EDIT",
    )
    .await?;
    tx.commit().await?;

    Ok(Json(fetch_inventory_by_id(&pool, id).await?))
}

async fn delete_inventory(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;

    let result = sqlx::query("DELETE FROM inventories WHERE id = $1")
        .bind(id)
        .execute(&pool)
        .await;

    match result {
        Ok(res) => {
            if res.rows_affected() == 0 {
                return Err(AppError::NotFound(format!("Inventory item {} not found", id)));
            }
            Ok(Json(json!({ "success": true, "id": id })))
        }
        Err(err) => {
            if let sqlx::Error::Database(ref db_err) = err {
                if db_err.code().as_deref() == Some("23503") {
                    return Err(AppError::Conflict(
                        "Cannot delete this inventory resource because it is referenced by access grants or audit logs. Decommission the asset instead.".to_string(),
                    ));
                }
            }
            Err(AppError::Database(err))
        }
    }
}

/// An inventory row as needed for matching against discovered cloud resources.
pub struct ExistingAsset {
    pub id: Uuid,
    pub asset_tag: String,
    pub name: String,
    pub primary_ip: Option<String>,
    pub specs: Value,
    pub cloud_project_id: Option<String>,
}

pub async fn load_existing_assets(pool: &PgPool) -> Result<Vec<ExistingAsset>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT id, asset_tag, name, host(primary_ip) AS primary_ip, specs,
               connection_info->'cloud_metadata'->>'projectId' AS cloud_project_id
        FROM inventories
        "#,
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| ExistingAsset {
            id: r.get("id"),
            asset_tag: r.get("asset_tag"),
            name: r.get("name"),
            primary_ip: r.get("primary_ip"),
            specs: r.get("specs"),
            cloud_project_id: r.get("cloud_project_id"),
        })
        .collect())
}

/// Matches a discovered resource to an existing asset by tag, name, or primary IP.
pub fn find_existing<'a>(existing: &'a [ExistingAsset], c: &DiscoveredResource) -> Option<&'a ExistingAsset> {
    let name = c.name.trim();
    let tag = c.asset_tag.trim();
    existing.iter().find(|e| {
        (!tag.is_empty() && e.asset_tag.trim().eq_ignore_ascii_case(tag))
            || (!name.is_empty() && e.name.trim().eq_ignore_ascii_case(name))
            || (c.primary_ip.is_some() && e.primary_ip == c.primary_ip)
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
            let row = sqlx::query("SELECT provider::text as provider, key_blob FROM cloud_credentials WHERE id = $1")
                .bind(cred_id)
                .fetch_optional(&state.pool)
                .await?
                .ok_or_else(|| AppError::NotFound(format!("Cloud credential {} not found", cred_id)))?;
            let blob: Value = row.get("key_blob");
            (row.get::<String, _>("provider"), state.cipher.decrypt(&blob).map_err(AppError::Internal)?)
        }
        None => (
            payload.provider.unwrap_or_else(|| "GCP".to_string()),
            payload
                .credentials
                .ok_or_else(|| AppError::BadRequest("credentials or credentialId is required".to_string()))?,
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
                Some(ip) if ex.primary_ip.as_ref() == Some(ip) => format!("Matches IP {} (\"{}\")", ip, ex.name),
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
        return Err(AppError::BadRequest("No items specified for bulk import".to_string()));
    }

    // All-or-nothing: a failure on any item rolls back the whole import.
    let mut tx = pool.begin().await?;
    let mut imported_ids = Vec::with_capacity(payload.items.len());

    for item in payload.items {
        let prov = item.provider.unwrap_or_else(|| "GCP".to_string());
        let tag = item.asset_tag.filter(|t| !t.trim().is_empty()).unwrap_or_else(|| {
            format!("AST-{}-{}", prov, &Uuid::new_v4().simple().to_string()[..6].to_uppercase())
        });
        let scope = item.asset_scope.unwrap_or_else(|| "CLIENT".to_string());
        let client_id = resolve_client_scope(&scope, item.client_id)
            .map_err(|_| AppError::BadRequest(format!("\"{}\": clientId is required for CLIENT-scoped assets", item.name)))?;
        let a_type = item.asset_type.unwrap_or_else(|| "VIRTUAL_MACHINE".to_string());
        let reg = item.region.unwrap_or_else(|| "unspecified".to_string());
        let ip = item.primary_ip.filter(|s| !s.trim().is_empty());
        let specs = item.specs.unwrap_or_else(|| json!({}));
        let tags = json!(item.tags.unwrap_or_else(|| vec![prov.clone(), "Cloud-Imported".to_string()]));
        let conn_info = json!({ "cloud_metadata": item.cloud_metadata.unwrap_or_else(|| json!({})) });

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
        .bind(&item.name)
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
            &format!("Cloud asset imported: {} ({}) [{}]", item.name, tag, prov),
            None,
            &json!({ "name": item.name, "assetTag": tag, "provider": prov, "region": reg, "primaryIp": ip, "specs": specs }),
            "CLOUD_IMPORT",
        )
        .await?;
        imported_ids.push(new_id);
    }
    tx.commit().await?;

    let mut imported = Vec::with_capacity(imported_ids.len());
    for id in imported_ids {
        imported.push(fetch_inventory_by_id(&pool, id).await?);
    }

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
