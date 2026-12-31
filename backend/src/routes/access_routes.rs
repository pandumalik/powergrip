use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, patch, post},
    Json, Router,
};
use chrono::{DateTime, Duration, Utc};
use serde_json::{json, Value};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

use crate::auth::{is_active_employment_status, CurrentUser, Role, ADMIN, ADMIN_MANAGER};
use crate::error::AppError;
use crate::input::{non_blank, required, required_if_sent};
use crate::models::{
    AccessAuditLog, AccessGrant, RequestAccessDto, ReviewNotesDto, RevokeReasonDto,
    UpdateAccessGrantDto,
};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/accesses", get(list_accesses))
        .route("/accesses/request", post(request_access))
        .route("/accesses/audit-logs", get(list_audit_logs))
        .route(
            "/accesses/:id",
            get(get_access_grant)
                .put(update_access_grant)
                .delete(delete_access_grant),
        )
        .route("/accesses/:id/approve", patch(approve_access))
        .route("/accesses/:id/reject", patch(reject_access))
        .route("/accesses/:id/revoke", patch(revoke_access))
        .route("/accesses/:id/cancel", patch(cancel_access))
}

/// Access levels only an Admin may approve.
const ELEVATED_LEVELS: &[&str] = &["ADMIN", "ROOT_SUPERADMIN"];
const OPEN_STATES: &[&str] = &["PENDING", "ENDORSED"];
const DEFAULT_DURATION_HOURS: i64 = 4;
const MAX_DURATION_HOURS: i64 = 24 * 30;

const GRANT_SELECT: &str = r#"
    SELECT
        ag.id, ag.employee_id, ag.inventory_id, ag.project_id,
        ag.access_level::text as access_level, ag.grant_type::text as grant_type,
        ag.status::text as status, ag.justification,
        ag.requested_start_time, ag.requested_end_time,
        ag.valid_from, ag.valid_until,
        ag.reviewed_by, ag.reviewed_at, ag.review_notes,
        ag.revoked_by, ag.revoked_at, ag.revocation_reason,
        ag.metadata, ag.created_at, ag.updated_at,
        (
            SELECT to_json(e) FROM (
                SELECT id, employee_number as "employeeNumber", first_name as "firstName", last_name as "lastName", email, job_title as "jobTitle"
                FROM employees WHERE id = ag.employee_id
            ) e
        ) AS employee,
        (
            SELECT to_json(i) FROM (
                SELECT id, asset_tag as "assetTag", name, provider::text as provider, region, host(primary_ip) as "primaryIp"
                FROM inventories WHERE id = ag.inventory_id
            ) i
        ) AS inventory,
        COALESCE((
            SELECT to_json(p) FROM (
                SELECT id, code, name FROM projects WHERE id = ag.project_id
            ) p
        )::json, 'null'::json) AS project
    FROM access_grants ag
"#;

async fn fetch_access_grant_by_id(pool: &PgPool, id: Uuid) -> Result<AccessGrant, AppError> {
    sqlx::query_as::<_, AccessGrant>(&format!("{GRANT_SELECT} WHERE ag.id = $1"))
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| not_found(id))
}

fn not_found(id: Uuid) -> AppError {
    AppError::NotFound(format!("Access grant {id} not found"))
}

/// The fields of a grant needed to validate a state transition, read under a row lock.
#[derive(sqlx::FromRow)]
struct LockedGrant {
    status: String,
    employee_id: Uuid,
    inventory_id: Uuid,
    access_level: String,
    grant_type: String,
    valid_from: Option<DateTime<Utc>>,
    valid_until: Option<DateTime<Utc>>,
    metadata: Option<Value>,
}

async fn lock_grant(tx: &mut Transaction<'_, Postgres>, id: Uuid) -> Result<LockedGrant, AppError> {
    sqlx::query_as(
        r#"
        SELECT status::text AS status, employee_id, inventory_id,
               access_level::text AS access_level, grant_type::text AS grant_type,
               valid_from, valid_until, metadata
        FROM access_grants WHERE id = $1 FOR UPDATE
        "#,
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| not_found(id))
}

async fn audit<'a>(
    tx: &mut Transaction<'_, Postgres>,
    grant_id: Uuid,
    employee_id: Uuid,
    inventory_id: Uuid,
    action: &str,
    actor: impl Into<Option<&'a CurrentUser>>,
    mut metadata: Value,
) -> Result<(), AppError> {
    if let (Some(obj), Some(actor)) = (metadata.as_object_mut(), actor.into()) {
        obj.insert("actorId".to_string(), json!(actor.id));
        obj.insert("actorEmail".to_string(), json!(actor.email));
    }
    sqlx::query(
        r#"
        INSERT INTO access_audit_logs (grant_id, employee_id, inventory_id, action, metadata)
        VALUES ($1, $2, $3, $4, $5)
        "#,
    )
    .bind(grant_id)
    .bind(employee_id)
    .bind(inventory_id)
    .bind(action)
    .bind(metadata)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

fn require_state(status: &str, allowed: &[&str], action: &str) -> Result<(), AppError> {
    if allowed.contains(&status) {
        Ok(())
    } else {
        Err(AppError::Conflict(format!(
            "Cannot {action} a grant that is {status}."
        )))
    }
}

/// Records a decision about a grant, commits it and returns the grant.
async fn finish(
    pool: &PgPool,
    mut tx: Transaction<'_, Postgres>,
    (id, grant): (Uuid, &LockedGrant),
    action: &str,
    actor: &CurrentUser,
    metadata: Value,
) -> Result<Json<AccessGrant>, AppError> {
    audit(
        &mut tx,
        id,
        grant.employee_id,
        grant.inventory_id,
        action,
        actor,
        metadata,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(fetch_access_grant_by_id(pool, id).await?))
}

async fn employment_status(
    tx: &mut Transaction<'_, Postgres>,
    employee_id: Uuid,
) -> Result<String, AppError> {
    sqlx::query_scalar("SELECT employment_status::text FROM employees WHERE id = $1")
        .bind(employee_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Employee {employee_id} not found")))
}

fn validate_approval(
    actor: &CurrentUser,
    grant_employee_id: Uuid,
    access_level: &str,
) -> Result<(), AppError> {
    actor.require(ADMIN_MANAGER)?;
    if grant_employee_id == actor.id {
        return Err(AppError::Forbidden(
            "You cannot approve your own access request; another approver must review it."
                .to_string(),
        ));
    }
    if actor.role == Role::Manager && ELEVATED_LEVELS.contains(&access_level) {
        return Err(AppError::Forbidden(format!(
            "{access_level} access must be approved by an Admin."
        )));
    }
    Ok(())
}

fn compute_approved_valid_until(
    now: DateTime<Utc>,
    grant_type: &str,
    metadata: Option<&Value>,
) -> Option<DateTime<Utc>> {
    if grant_type == "PERMANENT" {
        return None;
    }
    let hours = metadata
        .and_then(|m| {
            m.get("durationHours")
                .or_else(|| m.get("requestedDurationHours"))
        })
        .and_then(|v| v.as_i64())
        .filter(|h| *h >= 1)
        .map_or(DEFAULT_DURATION_HOURS, |h| h.min(MAX_DURATION_HOURS));
    Some(now + Duration::hours(hours))
}

/// The end date after an edit, which has to fit the grant type.
fn edited_valid_until(
    now: DateTime<Utc>,
    grant: &LockedGrant,
    dto: &UpdateAccessGrantDto,
) -> Result<Option<DateTime<Utc>>, AppError> {
    let grant_type = dto.grant_type.as_deref().unwrap_or(&grant.grant_type);
    if grant_type == "PERMANENT" {
        if dto.valid_until.is_some() {
            return Err(AppError::BadRequest(
                "A permanent grant has no validUntil.".to_string(),
            ));
        }
        // Without this, a grant that was made permanent would still expire.
        let made_permanent = dto.grant_type.is_some();
        return Ok(grant.valid_until.filter(|_| !made_permanent));
    }
    let until = dto.valid_until.or(grant.valid_until);
    if until.is_none() && grant.status == "ACTIVE" {
        // An active temporary grant without an end would never expire.
        return Ok(compute_approved_valid_until(
            now,
            grant_type,
            grant.metadata.as_ref(),
        ));
    }
    Ok(until)
}

fn validate_valid_window(
    valid_from: Option<DateTime<Utc>>,
    valid_until: Option<DateTime<Utc>>,
) -> Result<(), AppError> {
    match (valid_from, valid_until) {
        (Some(from), Some(until)) if until <= from => Err(AppError::BadRequest(
            "validUntil must be strictly after validFrom.".to_string(),
        )),
        _ => Ok(()),
    }
}

async fn list_accesses(
    State(pool): State<PgPool>,
    user: CurrentUser,
) -> Result<impl IntoResponse, AppError> {
    // Employees only ever see their own requests and grants.
    let own_only = !user.is_privileged();
    let rows = sqlx::query_as::<_, AccessGrant>(&format!(
        "{GRANT_SELECT} WHERE ($1 = false OR ag.employee_id = $2) ORDER BY ag.created_at DESC"
    ))
    .bind(own_only)
    .bind(user.id)
    .fetch_all(&pool)
    .await?;

    Ok(Json(rows))
}

async fn get_access_grant(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    let grant = fetch_access_grant_by_id(&pool, id).await?;
    if !user.is_privileged() && grant.employee_id != user.id {
        return Err(not_found(id));
    }
    Ok(Json(grant))
}

async fn resolve_inventory_id(pool: &PgPool, passed: &str) -> Result<Uuid, AppError> {
    let passed = required(passed, "inventoryId")?;
    let (id, status): (Uuid, String) = sqlx::query_as(
        "SELECT id, status::text AS status FROM inventories WHERE id::text = $1 OR asset_tag = $1 LIMIT 1",
    )
    .bind(&passed)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Inventory asset '{}' not found", passed)))?;

    if status == "DECOMMISSIONED" {
        return Err(AppError::Conflict(
            "Cannot request access to a decommissioned asset.".to_string(),
        ));
    }
    Ok(id)
}

fn parse_id(raw: &str, field: &str) -> Result<Uuid, AppError> {
    Uuid::parse_str(raw).map_err(|_| AppError::BadRequest(format!("{field} must be a valid UUID")))
}

async fn request_access(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Json(dto): Json<RequestAccessDto>,
) -> Result<impl IntoResponse, AppError> {
    let emp_id = match non_blank(dto.employee_id) {
        Some(raw) => parse_id(&raw, "employeeId")?,
        None => user.id,
    };
    if emp_id != user.id && !user.is_privileged() {
        return Err(AppError::Forbidden(
            "Employees can only request access for themselves.".to_string(),
        ));
    }
    let inv_id = resolve_inventory_id(&pool, &dto.inventory_id).await?;
    let proj_id = non_blank(dto.project_id)
        .map(|raw| parse_id(&raw, "projectId"))
        .transpose()?;
    let justification = required(&dto.justification, "justification")?;

    let access_level = dto.access_level.unwrap_or_else(|| "READ_ONLY".to_string());
    let grant_type = dto
        .grant_type
        .unwrap_or_else(|| "TEMPORARY_TIMED".to_string());
    let duration_hours = dto.duration_hours.unwrap_or(DEFAULT_DURATION_HOURS);
    if grant_type == "TEMPORARY_TIMED" && !(1..=MAX_DURATION_HOURS).contains(&duration_hours) {
        return Err(AppError::BadRequest(format!(
            "durationHours must be between 1 and {}.",
            MAX_DURATION_HOURS
        )));
    }

    let now = Utc::now();
    let requested_end_time =
        (grant_type == "TEMPORARY_TIMED").then(|| now + Duration::hours(duration_hours));

    let mut tx = pool.begin().await?;
    let status = employment_status(&mut tx, emp_id).await?;
    if !is_active_employment_status(&status) {
        return Err(AppError::BadRequest(format!(
            "Cannot request access for an employee who is {status}."
        )));
    }
    let new_id: Uuid = sqlx::query_scalar(
        r#"
        INSERT INTO access_grants (
            employee_id, inventory_id, project_id,
            access_level, grant_type, status, justification,
            requested_start_time, requested_end_time, metadata
        )
        VALUES (
            $1, $2, $3,
            $4::access_level_enum, $5::access_grant_type_enum, 'PENDING'::access_status_enum, $6,
            $7, $8, $9
        )
        RETURNING id
        "#,
    )
    .bind(emp_id)
    .bind(inv_id)
    .bind(proj_id)
    .bind(&access_level)
    .bind(&grant_type)
    .bind(justification)
    .bind(now)
    .bind(requested_end_time)
    .bind(json!({ "durationHours": duration_hours, "requestedBy": user.id }))
    .fetch_one(&mut *tx)
    .await?;

    audit(
        &mut tx,
        new_id,
        emp_id,
        inv_id,
        "ACCESS_REQUESTED",
        &user,
        json!({ "accessLevel": access_level, "grantType": grant_type, "durationHours": duration_hours }),
    )
    .await?;
    tx.commit().await?;

    let full = fetch_access_grant_by_id(&pool, new_id).await?;
    Ok((StatusCode::CREATED, Json(full)))
}

async fn update_access_grant(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<UpdateAccessGrantDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;

    let justification = required_if_sent(dto.justification.clone(), "justification")?;
    if dto.metadata.as_ref().is_some_and(|m| !m.is_object()) {
        return Err(AppError::BadRequest(
            "metadata must be a JSON object.".to_string(),
        ));
    }

    let mut tx = pool.begin().await?;
    let grant = lock_grant(&mut tx, id).await?;

    let effective_from = dto.valid_from.or(grant.valid_from);
    let effective_until = edited_valid_until(Utc::now(), &grant, &dto)?;
    validate_valid_window(effective_from, effective_until)?;

    // Status is intentionally not editable here; it only changes through the
    // approve / reject / revoke / cancel workflow so every transition is audited.
    let query = r#"
        UPDATE access_grants SET
            access_level = COALESCE($2::access_level_enum, access_level),
            grant_type = COALESCE($3::access_grant_type_enum, grant_type),
            justification = COALESCE($4, justification),
            valid_from = COALESCE($5, valid_from),
            valid_until = $6,
            review_notes = CASE WHEN $10 THEN $7 ELSE review_notes END,
            revocation_reason = COALESCE($8, revocation_reason),
            -- Merged: approval reads the requested duration from it.
            metadata = COALESCE(metadata, '{}'::jsonb) || COALESCE($9, '{}'::jsonb),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
    "#;

    sqlx::query(query)
        .bind(id)
        .bind(&dto.access_level)
        .bind(&dto.grant_type)
        .bind(&justification)
        .bind(dto.valid_from)
        .bind(effective_until)
        .bind(dto.review_notes.as_ref().value())
        .bind(&dto.revocation_reason)
        .bind(&dto.metadata)
        .bind(dto.review_notes.is_set())
        .execute(&mut *tx)
        .await?;

    finish(
        &pool,
        tx,
        (id, &grant),
        "ACCESS_UPDATED",
        &user,
        json!({
            "previousAccessLevel": grant.access_level,
            "newAccessLevel": dto.access_level,
            "previousGrantType": grant.grant_type,
            "newGrantType": dto.grant_type,
            "validFrom": effective_from.map(|v| v.to_rfc3339()),
            "validUntil": effective_until.map(|v| v.to_rfc3339()),
        }),
    )
    .await
}

async fn approve_access(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<ReviewNotesDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let mut tx = pool.begin().await?;
    let grant = lock_grant(&mut tx, id).await?;
    require_state(&grant.status, OPEN_STATES, "approve")?;
    validate_approval(&user, grant.employee_id, &grant.access_level)?;

    let status = employment_status(&mut tx, grant.employee_id).await?;
    if !is_active_employment_status(&status) {
        return Err(AppError::Conflict(format!(
            "Cannot approve access for an employee who is {status}."
        )));
    }

    let inv_status: String =
        sqlx::query_scalar("SELECT status::text FROM inventories WHERE id = $1")
            .bind(grant.inventory_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| {
                AppError::NotFound(format!("Inventory asset {} not found", grant.inventory_id))
            })?;
    if inv_status == "DECOMMISSIONED" {
        return Err(AppError::Conflict(
            "Cannot approve access for a decommissioned asset.".to_string(),
        ));
    }

    let now = Utc::now();
    let valid_until = compute_approved_valid_until(now, &grant.grant_type, grant.metadata.as_ref());
    let notes = dto
        .notes
        .or(dto.reason)
        .unwrap_or_else(|| "Access approved".to_string());

    sqlx::query(
        r#"
        UPDATE access_grants SET
            status = 'ACTIVE'::access_status_enum,
            valid_from = $2, valid_until = $3,
            reviewed_by = $4, reviewed_at = $2, review_notes = $5,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        "#,
    )
    .bind(id)
    .bind(now)
    .bind(valid_until)
    .bind(user.id)
    .bind(&notes)
    .execute(&mut *tx)
    .await?;

    finish(
        &pool,
        tx,
        (id, &grant),
        "ACCESS_APPROVED_ACTIVATED",
        &user,
        json!({ "validUntil": valid_until.map(|v| v.to_rfc3339()), "notes": notes }),
    )
    .await
}

async fn reject_access(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<ReviewNotesDto>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN_MANAGER)?;

    let mut tx = pool.begin().await?;
    let grant = lock_grant(&mut tx, id).await?;
    require_state(&grant.status, OPEN_STATES, "reject")?;

    let notes = dto
        .notes
        .or(dto.reason)
        .unwrap_or_else(|| "Access request declined".to_string());

    sqlx::query(
        r#"
        UPDATE access_grants SET
            status = 'REJECTED'::access_status_enum,
            reviewed_by = $2, reviewed_at = CURRENT_TIMESTAMP, review_notes = $3,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        "#,
    )
    .bind(id)
    .bind(user.id)
    .bind(&notes)
    .execute(&mut *tx)
    .await?;

    finish(
        &pool,
        tx,
        (id, &grant),
        "ACCESS_REJECTED",
        &user,
        json!({ "notes": notes }),
    )
    .await
}

async fn revoke_access(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<RevokeReasonDto>,
) -> Result<impl IntoResponse, AppError> {
    let reason = dto
        .reason
        .unwrap_or_else(|| "Manual administrative revocation".to_string());
    close_grant(&pool, &user, id, "revoke", &reason).await
}

async fn cancel_access(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
    Json(dto): Json<RevokeReasonDto>,
) -> Result<impl IntoResponse, AppError> {
    let reason = dto
        .reason
        .unwrap_or_else(|| "Cancelled by requester".to_string());
    close_grant(&pool, &user, id, "cancel", &reason).await
}

/// Ends an active grant ("revoke") or an open request ("cancel"). People may close their own.
async fn close_grant(
    pool: &PgPool,
    user: &CurrentUser,
    id: Uuid,
    verb: &str,
    reason: &str,
) -> Result<Json<AccessGrant>, AppError> {
    let (allowed, status, action): (&[&str], _, _) = if verb == "revoke" {
        (&["ACTIVE"], "REVOKED", "ACCESS_REVOKED")
    } else {
        (OPEN_STATES, "CANCELLED", "ACCESS_REQUEST_CANCELLED")
    };
    let mut tx = pool.begin().await?;
    let grant = lock_grant(&mut tx, id).await?;
    if !user.is_privileged() && grant.employee_id != user.id {
        return Err(AppError::Forbidden(format!(
            "You can only {verb} your own access."
        )));
    }
    require_state(&grant.status, allowed, verb)?;

    sqlx::query(
        r#"
        UPDATE access_grants SET
            status = $4::access_status_enum,
            revoked_by = $2, revoked_at = CURRENT_TIMESTAMP, revocation_reason = $3,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        "#,
    )
    .bind(id)
    .bind(user.id)
    .bind(reason)
    .bind(status)
    .execute(&mut *tx)
    .await?;

    finish(
        pool,
        tx,
        (id, &grant),
        action,
        user,
        json!({ "reason": reason }),
    )
    .await
}

async fn delete_access_grant(
    State(pool): State<PgPool>,
    user: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, AppError> {
    user.require(ADMIN)?;

    let mut tx = pool.begin().await?;
    let grant = lock_grant(&mut tx, id).await?;
    // Deleting the grant only clears `grant_id` in the audit log, so the ID is kept here too.
    audit(
        &mut tx,
        id,
        grant.employee_id,
        grant.inventory_id,
        "ACCESS_DELETED",
        &user,
        json!({ "grantId": id, "accessLevel": grant.access_level, "previousStatus": grant.status }),
    )
    .await?;
    sqlx::query("DELETE FROM access_grants WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    Ok(Json(json!({ "success": true, "id": id })))
}

async fn list_audit_logs(
    State(pool): State<PgPool>,
    user: CurrentUser,
) -> Result<impl IntoResponse, AppError> {
    // Employees see only the audit entries about their own grants.
    let own_only = !user.is_privileged();
    let rows = sqlx::query_as::<_, AccessAuditLog>(
        r#"
        SELECT
            id, grant_id, employee_id, inventory_id, action,
            host(ip_address) as ip_address, session_id, metadata, created_at
        FROM access_audit_logs
        WHERE ($1 = false OR employee_id = $2)
        ORDER BY created_at DESC
        LIMIT 200
        "#,
    )
    .bind(own_only)
    .bind(user.id)
    .fetch_all(&pool)
    .await?;

    Ok(Json(rows))
}

/// Revokes every ACTIVE grant and cancels every open request of an employee, inside the
/// caller's transaction. Used by offboarding.
/// `actor` is `None` when the system does it (Keycloak sync).
pub async fn close_all_grants_for_employee(
    tx: &mut Transaction<'_, Postgres>,
    employee_id: Uuid,
    actor: Option<&CurrentUser>,
    reason: &str,
) -> Result<u64, AppError> {
    let rows = sqlx::query(
        r#"
        UPDATE access_grants SET
            status = CASE WHEN status = 'ACTIVE' THEN 'REVOKED'::access_status_enum
                          ELSE 'CANCELLED'::access_status_enum END,
            revoked_by = $2, revoked_at = CURRENT_TIMESTAMP, revocation_reason = $3,
            updated_at = CURRENT_TIMESTAMP
        WHERE employee_id = $1 AND status IN ('ACTIVE', 'PENDING', 'ENDORSED')
        RETURNING id, inventory_id, status::text AS status
        "#,
    )
    .bind(employee_id)
    .bind(actor.map(|a| a.id))
    .bind(reason)
    .fetch_all(&mut **tx)
    .await?;

    for row in &rows {
        let status: String = row.get("status");
        let action = if status == "REVOKED" {
            "ACCESS_REVOKED"
        } else {
            "ACCESS_REQUEST_CANCELLED"
        };
        audit(
            tx,
            row.get("id"),
            employee_id,
            row.get("inventory_id"),
            action,
            actor,
            json!({ "reason": reason }),
        )
        .await?;
    }
    Ok(rows.len() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn user_with_role(role: Role) -> CurrentUser {
        CurrentUser {
            id: Uuid::new_v4(),
            email: "reviewer@example.com".into(),
            name: "Reviewer".into(),
            job_title: "Lead".into(),
            hierarchy_path: None,
            avatar: None,
            role,
            auth_provider: "keycloak".into(),
        }
    }

    #[test]
    fn approval_enforces_sod_and_elevation_rules() {
        let admin = user_with_role(Role::Admin);
        let manager = user_with_role(Role::Manager);
        let employee = user_with_role(Role::Employee);
        let requester = Uuid::new_v4();

        // Self-approval blocked for everyone, including Admin
        assert!(validate_approval(&admin, admin.id, "READ_ONLY").is_err());
        assert!(validate_approval(&manager, manager.id, "READ_ONLY").is_err());

        // Employee cannot approve anyone
        assert!(validate_approval(&employee, requester, "READ_ONLY").is_err());

        // Manager can approve standard levels, but not elevated levels
        assert!(validate_approval(&manager, requester, "READ_ONLY").is_ok());
        assert!(validate_approval(&manager, requester, "READ_WRITE").is_ok());
        assert!(validate_approval(&manager, requester, "ADMIN").is_err());
        assert!(validate_approval(&manager, requester, "ROOT_SUPERADMIN").is_err());

        // Admin can approve elevated levels for other employees
        assert!(validate_approval(&admin, requester, "ADMIN").is_ok());
        assert!(validate_approval(&admin, requester, "ROOT_SUPERADMIN").is_ok());
    }

    #[test]
    fn approved_valid_until_clamps_duration_safely() {
        let now = Utc::now();
        assert_eq!(
            compute_approved_valid_until(now, "PERMANENT", Some(&json!({"durationHours": 8}))),
            None
        );
        assert_eq!(
            compute_approved_valid_until(
                now,
                "TEMPORARY_TIMED",
                Some(&json!({"durationHours": 12}))
            ),
            Some(now + Duration::hours(12))
        );
        // Invalid/negative falls back to default 4h
        assert_eq!(
            compute_approved_valid_until(
                now,
                "TEMPORARY_TIMED",
                Some(&json!({"durationHours": -10}))
            ),
            Some(now + Duration::hours(DEFAULT_DURATION_HOURS))
        );
        // Excessive duration is clamped to MAX_DURATION_HOURS
        assert_eq!(
            compute_approved_valid_until(
                now,
                "TEMPORARY_TIMED",
                Some(&json!({"durationHours": i64::MAX}))
            ),
            Some(now + Duration::hours(MAX_DURATION_HOURS))
        );
    }

    #[test]
    fn edits_keep_the_end_date_in_line_with_the_grant_type() {
        let now = Utc::now();
        let later = Some(now + Duration::hours(9));
        let edit = |status: &str, grant_type: &str, valid_until, change: Value| {
            let grant = LockedGrant {
                status: status.into(),
                employee_id: Uuid::nil(),
                inventory_id: Uuid::nil(),
                access_level: "READ_ONLY".into(),
                grant_type: grant_type.into(),
                valid_from: Some(now),
                valid_until,
                metadata: Some(json!({ "durationHours": 2 })),
            };
            edited_valid_until(now, &grant, &serde_json::from_value(change).unwrap())
        };
        let (permanent, timed) = ("PERMANENT", "TEMPORARY_TIMED");
        let to = |grant_type: &str| json!({ "grantType": grant_type });

        assert_eq!(edit("ACTIVE", timed, later, to(permanent)).unwrap(), None);
        assert_eq!(
            edit("ACTIVE", permanent, None, to(timed)).unwrap(),
            Some(now + Duration::hours(2)),
            "a temporary grant must end"
        );
        assert_eq!(edit("PENDING", permanent, None, to(timed)).unwrap(), None);
        for grant_type in [permanent, timed] {
            let unrelated = json!({ "justification": "x" });
            assert_eq!(edit("ACTIVE", grant_type, later, unrelated).unwrap(), later);
        }
        assert_eq!(
            edit("ACTIVE", timed, None, json!({ "validUntil": later })).unwrap(),
            later
        );
        assert!(edit("ACTIVE", permanent, None, json!({ "validUntil": later })).is_err());
    }

    #[test]
    fn state_and_window_validation() {
        assert!(require_state("PENDING", OPEN_STATES, "approve").is_ok());
        assert!(require_state("ENDORSED", OPEN_STATES, "approve").is_ok());
        assert!(require_state("ACTIVE", OPEN_STATES, "approve").is_err());
        assert!(require_state("REVOKED", &["ACTIVE"], "revoke").is_err());

        let now = Utc::now();
        assert!(validate_valid_window(Some(now), Some(now + Duration::hours(1))).is_ok());
        assert!(validate_valid_window(Some(now), Some(now)).is_err());
        assert!(validate_valid_window(Some(now), Some(now - Duration::hours(1))).is_err());
        assert!(validate_valid_window(Some(now), None).is_ok());
    }
}
