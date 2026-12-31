use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, patch},
    Json, Router,
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

use crate::auth::{is_active_employment_status, CurrentUser, Role, ACTIVE_STATUSES, ADMIN};
use crate::error::AppError;
use crate::input::{email, generated_code, non_blank, required, required_if_sent};
use crate::models::{
    CreateDepartmentDto, CreateEmployeeDto, Department, Employee, OffboardEmployeeDto,
    UpdateEmployeeDto,
};
use crate::patch::Patch;
use crate::routes::access_routes::close_all_grants_for_employee;
use crate::services::directory_sync;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/employees", get(list_employees).post(create_employee))
        .route(
            "/employees/departments",
            get(list_departments).post(create_department),
        )
        .route(
            "/employees/directory-sync",
            get(directory_sync_status).post(run_directory_sync),
        )
        .route(
            "/employees/:id",
            get(get_employee)
                .put(update_employee)
                .delete(delete_employee),
        )
        .route("/employees/:id/offboard", patch(offboard_employee))
}

/// Embedded `access_grants` are filtered by `($1 = false OR ag.employee_id = $2)` so
/// non-privileged employees never see colleagues' privileged access grants.
const EMPLOYEE_SELECT_SCOPED: &str = r#"
    SELECT
        e.id, e.user_id, e.department_id, e.manager_id, e.employee_number,
        e.first_name, e.last_name, e.email, e.job_title,
        e.hierarchy_path::text as hierarchy_path,
        e.employment_status::text as employment_status,
        e.join_date, e.exit_date, e.metadata, e.directory_fields, e.created_at, e.updated_at,
        COALESCE((
            SELECT to_json(d) FROM (
                SELECT id, code, name FROM departments WHERE id = e.department_id
            ) d
        )::json, 'null'::json) AS department,
        COALESCE((
            SELECT to_json(m) FROM (
                SELECT id, employee_number, first_name, last_name, email, job_title
                FROM employees WHERE id = e.manager_id
            ) m
        )::json, 'null'::json) AS manager,
        COALESCE((
            SELECT json_agg(json_build_object(
                'id', ag.id,
                'inventoryId', ag.inventory_id,
                'accessLevel', ag.access_level::text,
                'status', ag.status::text,
                'validFrom', ag.valid_from,
                'validUntil', ag.valid_until
            )) FROM access_grants ag
            WHERE ag.employee_id = e.id AND ($1 = false OR ag.employee_id = $2)
        ), '[]'::json) AS access_grants
    FROM employees e
"#;

async fn fetch_employee_by_id_scoped(
    pool: &PgPool,
    id: Uuid,
    viewer: Option<&CurrentUser>,
) -> Result<Employee, AppError> {
    let own_only = viewer.is_some_and(|u| !u.is_privileged());
    let viewer_id = viewer.map(|u| u.id);

    sqlx::query_as::<_, Employee>(&format!("{EMPLOYEE_SELECT_SCOPED} WHERE e.id = $3"))
        .bind(own_only)
        .bind(viewer_id)
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| not_found(id))
}

async fn fetch_employee_by_id(pool: &PgPool, id: Uuid) -> Result<Employee, AppError> {
    fetch_employee_by_id_scoped(pool, id, None).await
}

/// Recomputes every employee's `hierarchy_path` from `manager_id`. Labels are the
/// employee number with characters outside [A-Za-z0-9_] replaced by '_'.
pub async fn rebuild_hierarchy(tx: &mut Transaction<'_, Postgres>) -> Result<(), AppError> {
    sqlx::query(
        r#"
        WITH RECURSIVE tree AS (
            SELECT id, regexp_replace(employee_number, '[^A-Za-z0-9_]', '_', 'g') AS path, 1 AS depth
            FROM employees WHERE manager_id IS NULL
            UNION ALL
            SELECT e.id, tree.path || '.' || regexp_replace(e.employee_number, '[^A-Za-z0-9_]', '_', 'g'), tree.depth + 1
            FROM employees e JOIN tree ON e.manager_id = tree.id
            WHERE tree.depth < 64
        )
        UPDATE employees e SET hierarchy_path = tree.path::ltree
        FROM tree
        WHERE e.id = tree.id AND e.hierarchy_path IS DISTINCT FROM tree.path::ltree
        "#,
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Walks up `manager_id` from `employee_id` inside the active transaction to detect any cycle.
async fn has_manager_cycle(
    tx: &mut Transaction<'_, Postgres>,
    employee_id: Uuid,
) -> Result<bool, AppError> {
    let cycle: bool = sqlx::query_scalar(
        r#"
        WITH RECURSIVE chain AS (
            SELECT manager_id AS next_id, 1 AS depth
            FROM employees WHERE id = $1
            UNION ALL
            SELECT e.manager_id, c.depth + 1
            FROM employees e
            JOIN chain c ON e.id = c.next_id
            WHERE c.next_id IS NOT NULL AND c.next_id <> $1 AND c.depth < 65
        )
        SELECT EXISTS (SELECT 1 FROM chain WHERE next_id = $1)
        "#,
    )
    .bind(employee_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(cycle)
}

/// Metadata must be an object, and a role in it exactly one of Admin / Manager / Employee.
fn normalize_metadata(mut metadata: Value) -> Result<Value, AppError> {
    let fields = metadata
        .as_object_mut()
        .ok_or_else(|| AppError::BadRequest("metadata must be a JSON object.".to_string()))?;
    if let Some(role) = fields.get_mut("role") {
        *role = json!(Role::parse(role.as_str()).as_str());
    }
    Ok(metadata)
}

fn not_found(id: Uuid) -> AppError {
    AppError::NotFound(format!("Employee {id} not found"))
}

#[derive(Deserialize)]
struct ListQuery {
    /// `true` lists only people who left; the default lists only current staff.
    #[serde(default)]
    archived: bool,
}

async fn list_employees(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Query(query): Query<ListQuery>,
) -> Result<impl IntoResponse, AppError> {
    let own_only = !user.is_privileged();
    let rows = sqlx::query_as::<_, Employee>(&format!(
        "{EMPLOYEE_SELECT_SCOPED} WHERE (e.employment_status::text = ANY($3)) <> $4 ORDER BY e.created_at DESC"
    ))
    .bind(own_only)
    .bind(user.id)
    .bind(ACTIVE_STATUSES)
    .bind(query.archived)
    .fetch_all(&pool)
    .await?;

    Ok(Json(rows))
}

async fn get_employee(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    let emp = fetch_employee_by_id_scoped(&pool, id, Some(&user)).await?;
    Ok(Json(emp))
}

async fn create_employee(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Json(dto): Json<CreateEmployeeDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;

    let first_name = required(&dto.first_name, "firstName")?;
    let last_name = required(&dto.last_name, "lastName")?;
    let email = email(&dto.email, "email")?.to_lowercase();
    let job_title = required(&dto.job_title, "jobTitle")?;
    let emp_num = non_blank(dto.employee_number).unwrap_or_else(|| generated_code("EMP"));
    let status = dto
        .employment_status
        .unwrap_or_else(|| "ACTIVE".to_string());
    let join_date = dto.join_date.unwrap_or_else(|| Utc::now().date_naive());
    let metadata = normalize_metadata(
        dto.metadata
            .unwrap_or_else(|| json!({ "role": "Employee" })),
    )?;

    let mut tx = pool.begin().await?;
    let new_id: Uuid = sqlx::query_scalar(
        r#"
        INSERT INTO employees (
            user_id, department_id, manager_id, employee_number,
            first_name, last_name, email, job_title,
            employment_status, join_date, metadata
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::employment_status_enum, $10, $11)
        RETURNING id
        "#,
    )
    .bind(dto.user_id)
    .bind(dto.department_id)
    .bind(dto.manager_id)
    .bind(&emp_num)
    .bind(&first_name)
    .bind(&last_name)
    .bind(&email)
    .bind(&job_title)
    .bind(&status)
    .bind(join_date)
    .bind(&metadata)
    .fetch_one(&mut *tx)
    .await?;
    rebuild_hierarchy(&mut tx).await?;
    tx.commit().await?;

    let full = fetch_employee_by_id(&pool, new_id).await?;
    Ok((StatusCode::CREATED, Json(full)))
}

async fn update_employee(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<UpdateEmployeeDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;

    let employee_number = required_if_sent(dto.employee_number, "employeeNumber")?;
    let first_name = required_if_sent(dto.first_name, "firstName")?;
    let last_name = required_if_sent(dto.last_name, "lastName")?;
    let email = dto
        .email
        .map(|raw| email(&raw, "email"))
        .transpose()?
        .map(|e| e.to_lowercase());
    let job_title = required_if_sent(dto.job_title, "jobTitle")?;
    let metadata = dto.metadata.map(normalize_metadata).transpose()?;

    let becoming_inactive = dto
        .employment_status
        .as_deref()
        .is_some_and(|s| !is_active_employment_status(s));
    if id == user.id && becoming_inactive {
        return Err(AppError::BadRequest(
            "You cannot set your own employment status to inactive.".to_string(),
        ));
    }
    if dto.manager_id == Patch::Value(id) {
        return Err(AppError::BadRequest(
            "An employee cannot be their own manager.".to_string(),
        ));
    }

    let sent: Vec<&str> = [
        ("employeeNumber", employee_number.is_some()),
        ("firstName", first_name.is_some()),
        ("lastName", last_name.is_some()),
        ("email", email.is_some()),
        ("jobTitle", job_title.is_some()),
        ("departmentId", dto.department_id.is_set()),
        ("managerId", dto.manager_id.is_set()),
    ]
    .into_iter()
    .filter_map(|(name, set)| set.then_some(name))
    .collect();
    let managed: Option<Vec<String>> = sqlx::query_scalar(
        "SELECT ARRAY(SELECT unnest(directory_fields) INTERSECT SELECT unnest($2::text[])) FROM employees WHERE id = $1",
    )
    .bind(id)
    .bind(&sent)
    .fetch_optional(&pool)
    .await?;
    if let Some(managed) = managed.filter(|m| !m.is_empty()) {
        return Err(AppError::BadRequest(format!(
            "Managed in Keycloak, change it there: {}.",
            managed.join(", ")
        )));
    }

    let mut tx = pool.begin().await?;
    // Locking in ID order keeps two moves at the same time from blocking each other forever.
    let manager_id = dto.manager_id.as_ref().value().copied();
    let locked: Vec<Uuid> =
        sqlx::query_scalar("SELECT id FROM employees WHERE id IN ($1, $2) ORDER BY id FOR UPDATE")
            .bind(id)
            .bind(manager_id)
            .fetch_all(&mut *tx)
            .await?;
    if !locked.contains(&id) {
        return Err(not_found(id));
    }
    if let Some(manager_id) = manager_id.filter(|m| !locked.contains(m)) {
        return Err(AppError::NotFound(format!(
            "Manager {manager_id} not found"
        )));
    }

    let hierarchy_changed = dto.manager_id.is_set() || employee_number.is_some();
    let query = r#"
        UPDATE employees SET
            user_id = CASE WHEN $2 THEN $3 ELSE user_id END,
            department_id = CASE WHEN $4 THEN $5 ELSE department_id END,
            manager_id = CASE WHEN $6 THEN $7 ELSE manager_id END,
            employee_number = COALESCE($8, employee_number),
            first_name = COALESCE($9, first_name),
            last_name = COALESCE($10, last_name),
            email = COALESCE($11, email),
            job_title = COALESCE($12, job_title),
            employment_status = COALESCE($13::employment_status_enum, employment_status),
            join_date = COALESCE($14, join_date),
            exit_date = CASE WHEN $15 THEN $16 ELSE exit_date END,
            metadata = COALESCE(metadata, '{}'::jsonb) || COALESCE($17, '{}'::jsonb),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
    "#;

    sqlx::query(query)
        .bind(id)
        .bind(dto.user_id.is_set())
        .bind(dto.user_id.value())
        .bind(dto.department_id.is_set())
        .bind(dto.department_id.value())
        .bind(dto.manager_id.is_set())
        .bind(manager_id)
        .bind(&employee_number)
        .bind(&first_name)
        .bind(&last_name)
        .bind(&email)
        .bind(&job_title)
        .bind(&dto.employment_status)
        .bind(dto.join_date)
        .bind(dto.exit_date.is_set())
        .bind(dto.exit_date.value())
        .bind(metadata)
        .execute(&mut *tx)
        .await?;

    if hierarchy_changed {
        if has_manager_cycle(&mut tx, id).await? {
            return Err(AppError::BadRequest(
                "That manager reports (directly or indirectly) to this employee; the change would create a cycle.".to_string(),
            ));
        }
        rebuild_hierarchy(&mut tx).await?;
    }

    if becoming_inactive {
        let closed = close_all_grants_for_employee(
            &mut tx,
            id,
            Some(&user),
            "Employee status changed to inactive",
        )
        .await?;
        if closed > 0 {
            tracing::info!(
                "Closed {} grant(s) after employee {} became inactive",
                closed,
                id
            );
        }
    }
    tx.commit().await?;

    let full = fetch_employee_by_id(&pool, id).await?;
    Ok(Json(full))
}

async fn offboard_employee(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<OffboardEmployeeDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;
    if id == user.id {
        return Err(AppError::BadRequest(
            "You cannot offboard yourself.".to_string(),
        ));
    }
    let mut tx = pool.begin().await?;
    let updated = sqlx::query(
        r#"
        UPDATE employees SET
            employment_status = 'TERMINATED'::employment_status_enum,
            -- Someone who has not started yet leaves on their first day.
            exit_date = COALESCE($2, GREATEST(CURRENT_DATE, join_date)),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        "#,
    )
    .bind(id)
    .bind(dto.exit_date)
    .execute(&mut *tx)
    .await?;
    if updated.rows_affected() == 0 {
        return Err(not_found(id));
    }

    let closed =
        close_all_grants_for_employee(&mut tx, id, Some(&user), "Employee offboarded").await?;
    tx.commit().await?;
    tracing::info!(
        "Offboarded employee {} ({} grant(s) revoked or cancelled)",
        id,
        closed
    );

    let full = fetch_employee_by_id(&pool, id).await?;
    Ok(Json(full))
}

/// Moves the employee and their access grants to `deleted_employees`, which the app never shows.
async fn delete_employee(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;
    if id == user.id {
        return Err(AppError::BadRequest(
            "You cannot delete your own account.".to_string(),
        ));
    }

    let (user_id, email): (Option<Uuid>, String) =
        sqlx::query_as("SELECT user_id, email FROM employees WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(|| not_found(id))?;
    if directory_sync::is_enabled(&state)
        && directory_sync::has_enabled_account(&state, user_id, &email).await?
    {
        return Err(AppError::Conflict(format!(
            "{email} is still enabled in Keycloak, so the next sync would add them back. Disable the account in Keycloak first."
        )));
    }

    let mut tx = state.pool.begin().await?;
    // The lock keeps new access requests out until the employee is gone.
    sqlx::query("SELECT id FROM employees WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| not_found(id))?;
    close_all_grants_for_employee(&mut tx, id, Some(&user), "Employee deleted").await?;
    sqlx::query(
        r#"
        INSERT INTO deleted_employees (id, data, deleted_by)
        SELECT e.id, jsonb_build_object(
            'employee', to_jsonb(e),
            'accessGrants', (SELECT COALESCE(jsonb_agg(to_jsonb(g)), '[]') FROM access_grants g WHERE g.employee_id = e.id),
            'projects', (
                SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'member', m)), '[]')
                FROM projects p, jsonb_array_elements(p.assigned_members) m
                WHERE LOWER(m->>'employeeId') = e.id::text
            )
        ), $2
        FROM employees e WHERE e.id = $1
        "#,
    )
    .bind(id)
    .bind(json!({ "id": user.id, "email": user.email }))
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        r#"
        UPDATE projects SET assigned_members = (
            SELECT COALESCE(jsonb_agg(m), '[]') FROM jsonb_array_elements(assigned_members) m
            WHERE LOWER(m->>'employeeId') IS DISTINCT FROM $1::text
        )
        WHERE LOWER(assigned_members::text) LIKE '%' || $1::text || '%'
        "#,
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM employees WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    // Direct reports now have no manager; recompute their paths.
    rebuild_hierarchy(&mut tx).await?;
    tx.commit().await?;
    tracing::info!("Deleted employee {} (archived)", id);
    Ok(Json(json!({ "success": true, "id": id })))
}

async fn directory_sync_status(
    State(state): State<AppState>,
    user: CurrentUser,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;
    Ok(Json(directory_sync::status(&state).await?))
}

async fn run_directory_sync(
    State(state): State<AppState>,
    user: CurrentUser,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;
    directory_sync::run(&state).await?;
    Ok(Json(directory_sync::status(&state).await?))
}

async fn list_departments(State(pool): State<PgPool>) -> Result<impl IntoResponse, AppError> {
    let rows = sqlx::query_as::<_, Department>(
        r#"
        SELECT id, parent_id, code, name, head_of_department_id, created_at, updated_at
        FROM departments
        ORDER BY name ASC
        "#,
    )
    .fetch_all(&pool)
    .await?;

    Ok(Json(rows))
}

async fn create_department(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Json(dto): Json<CreateDepartmentDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;

    let code = required(&dto.code, "code")?;
    let name = required(&dto.name, "name")?;

    let dept = sqlx::query_as::<_, Department>(
        r#"
        INSERT INTO departments (code, name, parent_id, head_of_department_id)
        VALUES ($1, $2, $3, $4)
        RETURNING id, parent_id, code, name, head_of_department_id, created_at, updated_at
        "#,
    )
    .bind(code)
    .bind(name)
    .bind(dto.parent_id)
    .bind(dto.head_of_department_id)
    .fetch_one(&pool)
    .await?;

    Ok((StatusCode::CREATED, Json(dept)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_the_role_only_when_it_is_sent() {
        let clean = |v| normalize_metadata(v).unwrap();
        assert_eq!(
            clean(json!({ "role": "  admin ", "dept": "SRE" })),
            json!({ "role": "Admin", "dept": "SRE" })
        );
        assert_eq!(clean(json!({ "role": "root" }))["role"], "Employee");
        // Updates are merged, so adding a role here would take the current one away.
        assert_eq!(clean(json!({ "dept": "SRE" })), json!({ "dept": "SRE" }));
        assert!(normalize_metadata(json!("Admin")).is_err());
    }
}
