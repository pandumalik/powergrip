use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, patch},
    Json, Router,
};
use chrono::Utc;
use serde_json::{json, Value};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

use crate::auth::{CurrentUser, Role, ADMIN};
use crate::error::AppError;
use crate::models::{
    CreateDepartmentDto, CreateEmployeeDto, Department, Employee, OffboardEmployeeDto,
    UpdateEmployeeDto,
};
use crate::patch::Patch;
use crate::routes::access_routes::close_all_grants_for_employee;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/employees", get(list_employees).post(create_employee))
        .route(
            "/employees/departments",
            get(list_departments).post(create_department),
        )
        .route(
            "/employees/:id",
            get(get_employee)
                .put(update_employee)
                .delete(delete_employee),
        )
        .route("/employees/:id/offboard", patch(offboard_employee))
}

const EMPLOYEE_SELECT: &str = r#"
    SELECT
        e.id, e.user_id, e.department_id, e.manager_id, e.employee_number,
        e.first_name, e.last_name, e.email, e.job_title,
        e.hierarchy_path::text as hierarchy_path,
        e.employment_status::text as employment_status,
        e.join_date, e.exit_date, e.metadata, e.created_at, e.updated_at,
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
            )) FROM access_grants ag WHERE ag.employee_id = e.id
        ), '[]'::json) AS access_grants
    FROM employees e
"#;

pub async fn fetch_employee_by_id(pool: &PgPool, id: Uuid) -> Result<Employee, AppError> {
    sqlx::query_as::<_, Employee>(&format!("{EMPLOYEE_SELECT} WHERE e.id = $1"))
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Employee {} not found", id)))
}

/// Recomputes every employee's `hierarchy_path` from `manager_id`. Labels are the
/// employee number with characters outside [A-Za-z0-9_] replaced by '_'.
async fn rebuild_hierarchy(tx: &mut Transaction<'_, Postgres>) -> Result<(), AppError> {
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

/// Ensures `metadata.role` is exactly one of Admin / Manager / Employee.
fn normalize_role_metadata(metadata: Option<Value>) -> Option<Value> {
    metadata.map(|mut m| {
        if let Some(obj) = m.as_object_mut() {
            let role = Role::parse(obj.get("role").and_then(|v| v.as_str()));
            obj.insert("role".to_string(), json!(role.as_str()));
        }
        m
    })
}

async fn list_employees(State(pool): State<PgPool>) -> Result<impl IntoResponse, AppError> {
    let rows = sqlx::query_as::<_, Employee>(&format!("{EMPLOYEE_SELECT} ORDER BY e.created_at DESC"))
        .fetch_all(&pool)
        .await?;

    Ok(Json(rows))
}

async fn get_employee(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    let emp = fetch_employee_by_id(&pool, id).await?;
    Ok(Json(emp))
}

async fn create_employee(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Json(dto): Json<CreateEmployeeDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;

    let emp_num = dto.employee_number.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| {
        format!("EMP-{}", &Uuid::new_v4().simple().to_string()[..6].to_uppercase())
    });

    let status = dto.employment_status.unwrap_or_else(|| "ACTIVE".to_string());
    let join_date = dto.join_date.unwrap_or_else(|| Utc::now().date_naive());
    let metadata = normalize_role_metadata(Some(dto.metadata.unwrap_or_else(|| json!({}))));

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
    .bind(emp_num.trim())
    .bind(dto.first_name.trim())
    .bind(dto.last_name.trim())
    .bind(dto.email.trim().to_lowercase())
    .bind(dto.job_title.trim())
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

    let mut tx = pool.begin().await?;
    let current = sqlx::query("SELECT hierarchy_path::text AS hierarchy_path FROM employees WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Employee {} not found", id)))?;
    let current_path: Option<String> = current.get("hierarchy_path");

    if let Patch::Value(manager_id) = dto.manager_id {
        if manager_id == id {
            return Err(AppError::BadRequest("An employee cannot be their own manager.".to_string()));
        }
        let manager_path: Option<String> = sqlx::query_scalar("SELECT hierarchy_path::text FROM employees WHERE id = $1")
            .bind(manager_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Manager {} not found", manager_id)))?;
        // The new manager must not sit inside this employee's own subtree.
        if let (Some(mp), Some(cp)) = (&manager_path, &current_path) {
            let in_subtree: bool = sqlx::query_scalar("SELECT $1::ltree <@ $2::ltree")
                .bind(mp)
                .bind(cp)
                .fetch_one(&mut *tx)
                .await?;
            if in_subtree {
                return Err(AppError::BadRequest(
                    "That manager reports (directly or indirectly) to this employee; the change would create a cycle.".to_string(),
                ));
            }
        }
    }

    let hierarchy_changed = dto.manager_id.is_set() || dto.employee_number.is_some();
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
            metadata = COALESCE($17, metadata),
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
        .bind(dto.manager_id.value())
        .bind(dto.employee_number)
        .bind(dto.first_name)
        .bind(dto.last_name)
        .bind(dto.email.map(|e| e.trim().to_lowercase()))
        .bind(dto.job_title)
        .bind(dto.employment_status)
        .bind(dto.join_date)
        .bind(dto.exit_date.is_set())
        .bind(dto.exit_date.value())
        .bind(normalize_role_metadata(dto.metadata))
        .execute(&mut *tx)
        .await?;

    if hierarchy_changed {
        rebuild_hierarchy(&mut tx).await?;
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
        return Err(AppError::BadRequest("You cannot offboard yourself.".to_string()));
    }
    let exit_date = dto.exit_date.unwrap_or_else(|| Utc::now().date_naive());

    let mut tx = pool.begin().await?;
    sqlx::query(
        r#"
        UPDATE employees SET
            employment_status = 'TERMINATED'::employment_status_enum,
            exit_date = $2,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING id
        "#,
    )
    .bind(id)
    .bind(exit_date)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Employee {} not found", id)))?;

    let closed = close_all_grants_for_employee(&mut tx, id, &user, "Employee offboarded").await?;
    tx.commit().await?;
    tracing::info!("Offboarded employee {} ({} grant(s) revoked or cancelled)", id, closed);

    let full = fetch_employee_by_id(&pool, id).await?;
    Ok(Json(full))
}

async fn delete_employee(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;
    if id == user.id {
        return Err(AppError::BadRequest("You cannot delete your own account.".to_string()));
    }

    let mut tx = pool.begin().await?;
    let result = sqlx::query("DELETE FROM employees WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await;

    match result {
        Ok(res) => {
            if res.rows_affected() == 0 {
                return Err(AppError::NotFound(format!("Employee with ID {} not found", id)));
            }
            // Direct reports now have no manager; recompute their paths.
            rebuild_hierarchy(&mut tx).await?;
            tx.commit().await?;
            Ok(Json(json!({ "success": true, "id": id })))
        }
        Err(err) => {
            if let sqlx::Error::Database(ref db_err) = err {
                if db_err.code().as_deref() == Some("23503") {
                    return Err(AppError::Conflict(
                        "Cannot delete employee because they are referenced by access grants, audit logs, or department structures. Offboard the employee instead.".to_string(),
                    ));
                }
            }
            Err(AppError::Database(err))
        }
    }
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

    let dept = sqlx::query_as::<_, Department>(
        r#"
        INSERT INTO departments (code, name, parent_id, head_of_department_id)
        VALUES ($1, $2, $3, $4)
        RETURNING id, parent_id, code, name, head_of_department_id, created_at, updated_at
        "#,
    )
    .bind(dto.code)
    .bind(dto.name)
    .bind(dto.parent_id)
    .bind(dto.head_of_department_id)
    .fetch_one(&pool)
    .await?;

    Ok((StatusCode::CREATED, Json(dept)))
}
