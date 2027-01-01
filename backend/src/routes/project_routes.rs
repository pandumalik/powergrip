use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::IntoResponse,
    routing::get,
    Json, Router,
};
use chrono::{NaiveDate, Utc};
use serde_json::{json, Value};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::auth::{CurrentUser, ADMIN, ADMIN_MANAGER};
use crate::error::AppError;
use crate::input::{generated_code, non_blank, required, required_if_sent};
use crate::models::{CreateProjectDto, Project, UpdateProjectDto};
use crate::patch::Patch;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/projects", get(list_projects).post(create_project))
        .route(
            "/projects/:id",
            get(get_project).put(update_project).delete(delete_project),
        )
}

fn validate_project_dates(start: NaiveDate, end: Option<NaiveDate>) -> Result<(), AppError> {
    if end.is_some_and(|end| end < start) {
        return Err(AppError::BadRequest(
            "endDate must be on or after startDate.".to_string(),
        ));
    }
    Ok(())
}

fn validate_roster(members: Value) -> Result<Value, AppError> {
    if !members.is_array() {
        return Err(AppError::BadRequest(
            "assignedMembers must be a JSON array.".to_string(),
        ));
    }
    Ok(members)
}

const PROJECT_COLUMNS: &str = r#"
        p.id, p.client_id, p.contract_id, p.project_manager_id, p.code, p.name,
        p.project_type::text as project_type, p.status::text as status,
        p.start_date, p.end_date, p.description, p.assigned_members, p.tags, p.version,
        p.created_at, p.updated_at,
        (
            SELECT to_json(c) FROM (
                SELECT id, code, name, status::text as status, billing_email, country, timezone
                FROM clients WHERE id = p.client_id
            ) c
        ) AS client
"#;

const PROJECT_DETAILS: &str = r#"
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
"#;

fn not_found(id: Uuid) -> AppError {
    AppError::NotFound(format!("Project with ID {id} not found"))
}

async fn fetch_project_by_id(pool: &PgPool, id: Uuid) -> Result<Project, AppError> {
    sqlx::query_as::<_, Project>(&format!(
        "SELECT {PROJECT_COLUMNS}, {PROJECT_DETAILS} FROM projects p WHERE p.id = $1"
    ))
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| not_found(id))
}

async fn list_projects(State(pool): State<PgPool>) -> Result<Json<Vec<Project>>, AppError> {
    let query = format!("SELECT {PROJECT_COLUMNS} FROM projects p ORDER BY p.created_at DESC");
    let rows = sqlx::query_as::<_, Project>(&query)
        .fetch_all(&pool)
        .await?;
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

    let name = required(&dto.name, "name")?;
    let client_id = dto.client_id.ok_or_else(|| {
        AppError::BadRequest("clientId is required to create a project".to_string())
    })?;

    let code = non_blank(dto.code).unwrap_or_else(|| generated_code("PRJ"));
    let project_type = dto
        .project_type
        .unwrap_or_else(|| "MANAGED_DEVOPS".to_string());
    let status = dto.status.unwrap_or_else(|| "IN_PROGRESS".to_string());
    let start_date = dto.start_date.unwrap_or_else(|| Utc::now().date_naive());
    validate_project_dates(start_date, dto.end_date)?;

    let assigned_members = validate_roster(dto.assigned_members.unwrap_or_else(|| json!([])))?;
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

    let new_id: Uuid = sqlx::query_scalar(query)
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

    let name = required_if_sent(dto.name, "name")?;
    let assigned_members = dto.assigned_members.map(validate_roster).transpose()?;

    let mut tx = pool.begin().await?;
    let existing =
        sqlx::query("SELECT start_date, end_date FROM projects WHERE id = $1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| not_found(id))?;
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
        .bind(dto.contract_id.as_ref().value())
        .bind(dto.project_manager_id.as_ref().value())
        .bind(non_blank(dto.code))
        .bind(name)
        .bind(dto.project_type)
        .bind(dto.status)
        .bind(dto.start_date)
        .bind(dto.end_date.as_ref().value())
        .bind(dto.description.as_ref().value())
        .bind(assigned_members)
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

async fn delete_project(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;

    let deleted = sqlx::query("DELETE FROM projects WHERE id = $1")
        .bind(id)
        .execute(&pool)
        .await?;
    if deleted.rows_affected() == 0 {
        return Err(not_found(id));
    }
    Ok(Json(json!({ "success": true, "id": id })))
}

#[cfg(test)]
mod tests {
    use super::*;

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
