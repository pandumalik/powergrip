use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use chrono::{NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::auth::{CurrentUser, ADMIN, ADMIN_MANAGER};
use crate::error::AppError;
use crate::models::{AssignMemberDto, CreateProjectDto, Project, UpdateProjectDto};
use crate::patch::Patch;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/projects", get(list_projects).post(create_project))
        .route(
            "/projects/:id",
            get(get_project).put(update_project).delete(delete_project),
        )
        .route("/projects/:id/assign", post(assign_member))
        .route("/projects/:id/remove-member", post(remove_member))
}

fn validate_project_dates(start: NaiveDate, end: Option<NaiveDate>) -> Result<(), AppError> {
    if let Some(end_date) = end {
        if end_date < start {
            return Err(AppError::BadRequest(
                "endDate must be on or after startDate.".to_string(),
            ));
        }
    }
    Ok(())
}

fn roster_entry_matches(entry: &Value, target_id: &str) -> bool {
    entry
        .get("employee_id")
        .and_then(|v| v.as_str())
        .is_some_and(|s| s.trim().eq_ignore_ascii_case(target_id))
        || entry
            .get("employeeId")
            .and_then(|v| v.as_str())
            .is_some_and(|s| s.trim().eq_ignore_ascii_case(target_id))
}

fn upsert_roster_member(
    current: &Value,
    employee_id: Uuid,
    role: &str,
    assigned_at: String,
) -> Value {
    let canonical = employee_id.to_string();
    let mut members: Vec<Value> = current.as_array().cloned().unwrap_or_default();
    members.retain(|m| !roster_entry_matches(m, &canonical));
    members.push(json!({
        "employeeId": canonical,
        "role": role,
        "assignedAt": assigned_at,
        "isActive": true
    }));
    Value::Array(members)
}

fn remove_roster_member(current: &Value, target_id: &str) -> Value {
    let target = target_id.trim();
    let mut members: Vec<Value> = current.as_array().cloned().unwrap_or_default();
    members.retain(|m| !roster_entry_matches(m, target));
    Value::Array(members)
}

pub async fn fetch_project_by_id(pool: &PgPool, id: Uuid) -> Result<Project, AppError> {
    let query = r#"
        SELECT 
            p.id, p.client_id, p.contract_id, p.project_manager_id, p.code, p.name,
            p.project_type::text as project_type, p.status::text as status,
            p.start_date, p.end_date, p.description, p.assigned_members, p.tags, p.version,
            p.created_at, p.updated_at,
            (
                SELECT to_json(c) FROM (
                    SELECT id, code, name, status::text as status, billing_email, country, timezone
                    FROM clients WHERE id = p.client_id
                ) c
            ) AS client,
            COALESCE((
                SELECT to_json(ct) FROM (
                    SELECT id, contract_number, title, contract_type::text as contract_type, status::text as status
                    FROM contracts WHERE id = p.contract_id
                ) ct
            )::json, 'null'::json) AS contract,
            COALESCE((
                SELECT to_json(e) FROM (
                    SELECT id, employee_number, first_name, last_name, email, job_title
                    FROM employees WHERE id = p.project_manager_id
                ) e
            )::json, 'null'::json) AS project_manager,
            COALESCE((
                SELECT json_agg(json_build_object(
                    'id', i.id,
                    'assetTag', i.asset_tag,
                    'name', i.name,
                    'assetScope', i.asset_scope::text,
                    'assetType', i.asset_type::text,
                    'environment', i.environment::text,
                    'status', i.status::text,
                    'provider', i.provider::text,
                    'region', i.region,
                    'primaryIp', host(i.primary_ip),
                    'specs', i.specs,
                    'createdAt', i.created_at,
                    'updatedAt', i.updated_at
                )) FROM inventories i WHERE i.project_id = p.id
            ), '[]'::json) AS inventories
        FROM projects p
        WHERE p.id = $1
    "#;

    sqlx::query_as::<_, Project>(query)
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Project with ID {} not found", id)))
}

async fn list_projects(State(pool): State<PgPool>) -> Result<Json<Vec<Project>>, AppError> {
    let query = r#"
        SELECT 
            p.id, p.client_id, p.contract_id, p.project_manager_id, p.code, p.name,
            p.project_type::text as project_type, p.status::text as status,
            p.start_date, p.end_date, p.description, p.assigned_members, p.tags, p.version,
            p.created_at, p.updated_at,
            (
                SELECT to_json(c) FROM (
                    SELECT id, code, name, status::text as status, billing_email, country, timezone
                    FROM clients WHERE id = p.client_id
                ) c
            ) AS client,
            COALESCE((
                SELECT to_json(ct) FROM (
                    SELECT id, contract_number, title, contract_type::text as contract_type, status::text as status
                    FROM contracts WHERE id = p.contract_id
                ) ct
            )::json, 'null'::json) AS contract,
            COALESCE((
                SELECT to_json(e) FROM (
                    SELECT id, employee_number, first_name, last_name, email, job_title
                    FROM employees WHERE id = p.project_manager_id
                ) e
            )::json, 'null'::json) AS project_manager,
            COALESCE((
                SELECT json_agg(json_build_object(
                    'id', i.id,
                    'assetTag', i.asset_tag,
                    'name', i.name,
                    'assetScope', i.asset_scope::text,
                    'assetType', i.asset_type::text,
                    'environment', i.environment::text,
                    'status', i.status::text,
                    'provider', i.provider::text,
                    'region', i.region,
                    'primaryIp', host(i.primary_ip),
                    'specs', i.specs,
                    'createdAt', i.created_at,
                    'updatedAt', i.updated_at
                )) FROM inventories i WHERE i.project_id = p.id
            ), '[]'::json) AS inventories
        FROM projects p
        ORDER BY p.created_at DESC
    "#;

    let rows = sqlx::query_as::<_, Project>(query).fetch_all(&pool).await?;

    Ok(Json(rows))
}

async fn get_project(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
) -> Result<Json<Project>, AppError> {
    let project = fetch_project_by_id(&pool, id).await?;
    Ok(Json(project))
}

async fn create_project(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Json(dto): Json<CreateProjectDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let name = dto.name.trim();
    if name.is_empty() {
        return Err(AppError::BadRequest("Project name is required".to_string()));
    }
    let client_id = dto.client_id.ok_or_else(|| {
        AppError::BadRequest("clientId is required to create a project".to_string())
    })?;

    let code = dto
        .code
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("PRJ-{}", Uuid::new_v4().to_string()[..8].to_uppercase()));

    let project_type = dto
        .project_type
        .unwrap_or_else(|| "MANAGED_DEVOPS".to_string());
    let status = dto.status.unwrap_or_else(|| "IN_PROGRESS".to_string());
    let start_date = dto.start_date.unwrap_or_else(|| Utc::now().date_naive());
    validate_project_dates(start_date, dto.end_date)?;

    let assigned_members = dto.assigned_members.unwrap_or_else(|| json!([]));
    if !assigned_members.is_array() {
        return Err(AppError::BadRequest(
            "assignedMembers must be a JSON array.".to_string(),
        ));
    }
    let tags = dto.tags.unwrap_or_else(|| json!([]));

    let query = r#"
        INSERT INTO projects (
            client_id, contract_id, project_manager_id, code, name,
            project_type, status, start_date, end_date, description,
            assigned_members, tags
        )
        VALUES (
            $1, $2, $3, $4, $5,
            $6::project_type_enum, $7::project_status_enum, $8, $9, $10,
            $11, $12
        )
        RETURNING id
    "#;

    let row = sqlx::query(query)
        .bind(client_id)
        .bind(dto.contract_id)
        .bind(dto.project_manager_id)
        .bind(code)
        .bind(name)
        .bind(project_type)
        .bind(status)
        .bind(start_date)
        .bind(dto.end_date)
        .bind(dto.description)
        .bind(assigned_members)
        .bind(tags)
        .fetch_one(&pool)
        .await?;

    let new_id: Uuid = row.get("id");
    let full = fetch_project_by_id(&pool, new_id).await?;
    Ok((StatusCode::CREATED, Json(full)))
}

async fn update_project(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<UpdateProjectDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let name = match dto.name {
        Some(n) => {
            let trimmed = n.trim().to_string();
            if trimmed.is_empty() {
                return Err(AppError::BadRequest(
                    "Project name cannot be empty".to_string(),
                ));
            }
            Some(trimmed)
        }
        None => None,
    };
    if let Some(ref members) = dto.assigned_members {
        if !members.is_array() {
            return Err(AppError::BadRequest(
                "assignedMembers must be a JSON array.".to_string(),
            ));
        }
    }

    let mut tx = pool.begin().await?;
    let existing =
        sqlx::query("SELECT start_date, end_date FROM projects WHERE id = $1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Project with ID {} not found", id)))?;
    let cur_start: NaiveDate = existing.get("start_date");
    let cur_end: Option<NaiveDate> = existing.get("end_date");

    let effective_start = dto.start_date.unwrap_or(cur_start);
    let effective_end = match &dto.end_date {
        Patch::Missing => cur_end,
        Patch::Null => None,
        Patch::Value(d) => Some(*d),
    };
    validate_project_dates(effective_start, effective_end)?;

    let query = r#"
        UPDATE projects SET
            client_id = COALESCE($2, client_id),
            contract_id = CASE WHEN $14 THEN $3 ELSE contract_id END,
            project_manager_id = CASE WHEN $15 THEN $4 ELSE project_manager_id END,
            code = COALESCE($5, code),
            name = COALESCE($6, name),
            project_type = COALESCE($7::project_type_enum, project_type),
            status = COALESCE($8::project_status_enum, status),
            start_date = COALESCE($9, start_date),
            end_date = CASE WHEN $16 THEN $10 ELSE end_date END,
            description = CASE WHEN $17 THEN $11 ELSE description END,
            assigned_members = COALESCE($12, assigned_members),
            tags = COALESCE($13, tags),
            version = version + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
    "#;

    sqlx::query(query)
        .bind(id)
        .bind(dto.client_id)
        .bind(dto.contract_id.as_ref().value().copied())
        .bind(dto.project_manager_id.as_ref().value().copied())
        .bind(
            dto.code
                .map(|c| c.trim().to_string())
                .filter(|c| !c.is_empty()),
        )
        .bind(name)
        .bind(dto.project_type)
        .bind(dto.status)
        .bind(dto.start_date)
        .bind(dto.end_date.as_ref().value().copied())
        .bind(dto.description.as_ref().value().cloned())
        .bind(dto.assigned_members)
        .bind(dto.tags)
        .bind(dto.contract_id.is_set())
        .bind(dto.project_manager_id.is_set())
        .bind(dto.end_date.is_set())
        .bind(dto.description.is_set())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    let full = fetch_project_by_id(&pool, id).await?;
    Ok(Json(full))
}

async fn assign_member(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<AssignMemberDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let employee_id = Uuid::parse_str(dto.employee_id.trim())
        .map_err(|_| AppError::BadRequest("employeeId must be a valid UUID".to_string()))?;
    let role = dto.role.trim();
    if role.is_empty() {
        return Err(AppError::BadRequest("role is required".to_string()));
    }

    let exists: Option<Uuid> = sqlx::query_scalar("SELECT id FROM employees WHERE id = $1")
        .bind(employee_id)
        .fetch_optional(&pool)
        .await?;
    if exists.is_none() {
        return Err(AppError::NotFound(format!(
            "Employee {} not found",
            employee_id
        )));
    }

    // Lock the row so concurrent roster edits cannot overwrite each other.
    let mut tx = pool.begin().await?;
    let row = sqlx::query("SELECT assigned_members FROM projects WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Project with ID {} not found", id)))?;

    let current_members_val: Value = row.get("assigned_members");
    let new_members_val = upsert_roster_member(
        &current_members_val,
        employee_id,
        role,
        Utc::now().to_rfc3339(),
    );

    sqlx::query(
        "UPDATE projects SET assigned_members = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1",
    )
    .bind(id)
    .bind(new_members_val)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let full = fetch_project_by_id(&pool, id).await?;
    Ok(Json(full))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoveMemberDto {
    #[serde(alias = "employeeId")]
    employee_id: Option<String>,
}

async fn remove_member(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<RemoveMemberDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let raw_id = dto
        .employee_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::BadRequest("employee_id is required".to_string()))?;
    let canonical_id = Uuid::parse_str(&raw_id)
        .map(|u| u.to_string())
        .unwrap_or(raw_id);

    let mut tx = pool.begin().await?;
    let row = sqlx::query("SELECT assigned_members FROM projects WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Project with ID {} not found", id)))?;

    let current_members_val: Value = row.get("assigned_members");
    let new_members_val = remove_roster_member(&current_members_val, &canonical_id);

    sqlx::query(
        "UPDATE projects SET assigned_members = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1",
    )
    .bind(id)
    .bind(new_members_val)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let full = fetch_project_by_id(&pool, id).await?;
    Ok(Json(full))
}

async fn delete_project(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;

    let result = sqlx::query("DELETE FROM projects WHERE id = $1")
        .bind(id)
        .execute(&pool)
        .await;

    match result {
        Ok(res) => {
            if res.rows_affected() == 0 {
                return Err(AppError::NotFound(format!(
                    "Project with ID {} not found",
                    id
                )));
            }
            Ok(Json(json!({ "success": true, "id": id })))
        }
        Err(err) => {
            if let sqlx::Error::Database(ref db_err) = err {
                if db_err.code().as_deref() == Some("23503") {
                    return Err(AppError::Conflict(
                        "Cannot delete project because it has assigned inventory resources, team member grants, or contract bindings.".to_string(),
                    ));
                }
            }
            Err(err.into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roster_upsert_deduplicates_across_case_and_snake_case() {
        let emp = Uuid::new_v4();
        let other = Uuid::new_v4();
        let initial = json!([
            { "employee_id": emp.to_string().to_uppercase(), "role": "DEVOPS_ENGINEER" },
            { "employeeId": other.to_string(), "role": "QA_ENGINEER" }
        ]);
        let updated =
            upsert_roster_member(&initial, emp, "SENIOR_SRE", "2026-11-25T00:00:00Z".into());
        let arr = updated.as_array().unwrap();
        assert_eq!(arr.len(), 2);
        assert!(arr
            .iter()
            .any(|m| m["employeeId"] == emp.to_string() && m["role"] == "SENIOR_SRE"));

        let removed =
            remove_roster_member(&updated, &format!("  {} ", emp.to_string().to_uppercase()));
        let arr_after = removed.as_array().unwrap();
        assert_eq!(arr_after.len(), 1);
        assert_eq!(arr_after[0]["employeeId"], other.to_string());
    }

    #[test]
    fn project_date_validation() {
        let start = NaiveDate::from_ymd_opt(2026, 3, 1).unwrap();
        let end = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
        assert!(validate_project_dates(start, None).is_ok());
        assert!(validate_project_dates(start, Some(start)).is_ok());
        assert!(validate_project_dates(start, Some(end)).is_ok());
        assert!(validate_project_dates(end, Some(start)).is_err());
    }
}
