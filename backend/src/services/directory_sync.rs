//! Imports people, departments and reporting lines from Keycloak (which may itself read LDAP/AD).
//!
//! Keycloak user attributes read: `manager` (LDAP DN, email or username), `jobTitle`,
//! `department`, `employeeNumber`. All are optional: a missing or unusable value never stops the
//! sync, it leaves that field editable in PowerGrip.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

use crate::auth::is_active_employment_status;
use crate::error::AppError;
use crate::routes::access_routes::close_all_grants_for_employee;
use crate::routes::employee_routes::rebuild_hierarchy;
use crate::state::AppState;

const PAGE_SIZE: usize = 200;
const INTERVAL_MINUTES: i32 = 60;
/// Any constant works; it only has to be the same in every backend instance.
const LOCK_KEY: i64 = 0x5047_5359_4e43;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KeycloakUser {
    id: Uuid,
    username: String,
    #[serde(default)]
    enabled: bool,
    email: Option<String>,
    first_name: Option<String>,
    last_name: Option<String>,
    #[serde(default)]
    attributes: HashMap<String, Vec<String>>,
}

impl KeycloakUser {
    /// First non-blank value, cut to what the database column holds.
    fn attr(&self, name: &str, max_chars: usize) -> Option<String> {
        clean(
            self.attributes.get(name)?.iter().map(String::as_str),
            max_chars,
        )
    }

    fn label(&self) -> String {
        match self.email.as_deref() {
            Some(email) if email != self.username => format!("{} ({email})", self.username),
            _ => self.username.clone(),
        }
    }
}

fn clean<'a>(values: impl IntoIterator<Item = &'a str>, max_chars: usize) -> Option<String> {
    values
        .into_iter()
        .map(|v| v.trim().chars().take(max_chars).collect::<String>())
        .find(|v| !v.is_empty())
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub created: usize,
    pub updated: usize,
    pub unchanged: usize,
    pub offboarded: usize,
    /// People who have no manager in Keycloak nor in PowerGrip. Normal for the head of the company.
    pub no_manager: Vec<String>,
    /// Records an Admin should look at. None of them stopped the sync.
    pub issues: Vec<String>,
    /// Set when the whole run failed; nothing was changed then.
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
struct Profile {
    user_id: Option<Uuid>,
    department_id: Option<Uuid>,
    manager_id: Option<Uuid>,
    employee_number: String,
    first_name: String,
    last_name: String,
    email: String,
    job_title: String,
    directory_fields: Vec<String>,
}

struct Existing {
    profile: Profile,
    status: String,
}

/// Compares DNs and addresses regardless of case and of spaces around separators.
fn normalize_ref(raw: &str) -> String {
    raw.split(',')
        .map(|part| part.split('=').map(str::trim).collect::<Vec<_>>().join("="))
        .collect::<Vec<_>>()
        .join(",")
        .to_lowercase()
}

/// Everyone who sits on a reporting loop.
fn on_a_loop(managers: &HashMap<Uuid, Option<Uuid>>) -> HashSet<Uuid> {
    let next = |id: &Uuid| managers.get(id).copied().flatten();
    let mut done: HashSet<Uuid> = HashSet::new();
    let mut looping = HashSet::new();
    for &start in managers.keys() {
        let mut path = Vec::new();
        let mut seen = HashSet::new();
        let mut current = Some(start);
        while let Some(id) = current {
            if done.contains(&id) {
                break;
            }
            if !seen.insert(id) {
                let from = path.iter().position(|p| *p == id).unwrap_or(0);
                looping.extend(path[from..].iter().copied());
                break;
            }
            path.push(id);
            current = next(&id);
        }
        done.extend(path);
    }
    looping
}

/// Applies the directory's managers over the current ones. A directory manager that closes a
/// loop is ignored in favour of the current one. Returns the managers and who was ignored.
fn merge_managers(
    current: &HashMap<Uuid, Option<Uuid>>,
    directory: &HashMap<Uuid, Uuid>,
) -> (HashMap<Uuid, Option<Uuid>>, HashSet<Uuid>) {
    let mut merged = current.clone();
    merged.extend(directory.iter().map(|(id, m)| (*id, Some(*m))));
    let mut ignored = HashSet::new();
    loop {
        // The current managers have no loop, so every loop holds at least one directory link.
        let bad: Vec<Uuid> = on_a_loop(&merged)
            .into_iter()
            .filter(|id| directory.contains_key(id) && !ignored.contains(id))
            .collect();
        if bad.is_empty() {
            return (merged, ignored);
        }
        for id in bad {
            merged.insert(id, current.get(&id).copied().flatten());
            ignored.insert(id);
        }
    }
}

pub fn is_enabled(state: &AppState) -> bool {
    state.config.keycloak_sync_client.is_some()
}

/// Whether the next sync would import this person (again).
pub async fn has_enabled_account(
    state: &AppState,
    user_id: Option<Uuid>,
    email: &str,
) -> Result<bool, AppError> {
    let mut found = query_users(state, &[("email", email), ("exact", "true")]).await?;
    if let Some(id) = user_id {
        found.extend(query_users(state, &[("search", &format!("id:{id}"))]).await?);
    }
    Ok(found.iter().any(|u| u.enabled))
}

/// All users that match `filter`; an empty filter lists everyone.
async fn query_users(
    state: &AppState,
    filter: &[(&str, &str)],
) -> Result<Vec<KeycloakUser>, AppError> {
    let cfg = &state.config;
    let (client_id, secret) = cfg.keycloak_sync_client.as_ref().ok_or_else(|| {
        AppError::ServiceUnavailable("Keycloak sync is not configured on this server.".to_string())
    })?;
    let failed = |what: &str, detail: String| {
        tracing::error!("Keycloak sync: {what}: {detail}");
        AppError::ServiceUnavailable(what.to_string())
    };
    const UNREACHABLE: &str = "Keycloak is unreachable.";

    let base = format!(
        "{}/admin/realms/{}/users",
        cfg.keycloak_url, cfg.keycloak_realm
    );
    let mut users: Vec<KeycloakUser> = Vec::new();
    let mut seen = HashSet::new();
    for page in 0.. {
        // A fresh token per page: large directories can outlive a short token lifetime.
        let res = state
            .http
            .post(cfg.keycloak_token_url())
            .form(&[
                ("grant_type", "client_credentials"),
                ("client_id", client_id.as_str()),
                ("client_secret", secret.as_str()),
            ])
            .send()
            .await
            .map_err(|e| failed(UNREACHABLE, e.to_string()))?;
        if !res.status().is_success() {
            return Err(failed(
                "Keycloak rejected the sync client. Check KEYCLOAK_SYNC_CLIENT_ID and KEYCLOAK_SYNC_CLIENT_SECRET.",
                res.status().to_string(),
            ));
        }
        let token: Value = res
            .json()
            .await
            .map_err(|e| failed(UNREACHABLE, e.to_string()))?;

        let res = state
            .http
            .get(&base)
            .query(&[("first", page * PAGE_SIZE), ("max", PAGE_SIZE)])
            .query(&[("briefRepresentation", false)])
            .query(filter)
            .bearer_auth(token["access_token"].as_str().unwrap_or_default())
            .send()
            .await
            .map_err(|e| failed(UNREACHABLE, e.to_string()))?;
        if !res.status().is_success() {
            return Err(failed(
                "Keycloak refused to list users. Give the sync client's service account the realm-management role view-users.",
                res.status().to_string(),
            ));
        }
        let batch: Vec<KeycloakUser> = res
            .json()
            .await
            .map_err(|e| failed("Keycloak returned an unreadable user list.", e.to_string()))?;
        let last = batch.len() < PAGE_SIZE;
        users.extend(batch.into_iter().filter(|u| seen.insert(u.id)));
        if last {
            break;
        }
    }
    Ok(users)
}

async fn fetch_users(state: &AppState) -> Result<Vec<KeycloakUser>, AppError> {
    let users = query_users(state, &[]).await?;
    if users.is_empty() {
        tracing::error!("Keycloak sync: empty user list");
        return Err(AppError::ServiceUnavailable(
            "Keycloak returned no users. Check the realm and that the sync client's service account has the view-users role.".to_string(),
        ));
    }
    Ok(users)
}

async fn load_existing(
    tx: &mut Transaction<'_, Postgres>,
) -> Result<HashMap<Uuid, Existing>, AppError> {
    let rows = sqlx::query(
        r#"
        SELECT id, user_id, department_id, manager_id, employee_number, first_name, last_name,
               email, job_title, directory_fields, employment_status::text AS status
        FROM employees ORDER BY id FOR UPDATE
        "#,
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let profile = Profile {
                user_id: r.get("user_id"),
                department_id: r.get("department_id"),
                manager_id: r.get("manager_id"),
                employee_number: r.get("employee_number"),
                first_name: r.get("first_name"),
                last_name: r.get("last_name"),
                email: r.get("email"),
                job_title: r.get("job_title"),
                directory_fields: r.get("directory_fields"),
            };
            let status = r.get("status");
            (r.get("id"), Existing { profile, status })
        })
        .collect())
}

/// Finds the department by name or code, or creates it.
async fn department_id(
    tx: &mut Transaction<'_, Postgres>,
    cache: &mut HashMap<String, Uuid>,
    name: &str,
) -> Result<Uuid, AppError> {
    let key = name.to_lowercase();
    if let Some(id) = cache.get(&key) {
        return Ok(*id);
    }
    let code: String = name
        .to_uppercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("-")
        .chars()
        .take(50)
        .collect();
    let found: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM departments WHERE LOWER(name) = LOWER($1) OR code = $2 ORDER BY LOWER(name) = LOWER($1) DESC LIMIT 1",
    )
    .bind(name)
    .bind(&code)
    .fetch_optional(&mut **tx)
    .await?;
    let id = match found {
        Some(id) => id,
        None => {
            sqlx::query_scalar("INSERT INTO departments (code, name) VALUES ($1, $2) RETURNING id")
                .bind(&code)
                .bind(name)
                .fetch_one(&mut **tx)
                .await?
        }
    };
    cache.insert(key, id);
    Ok(id)
}

/// Pairs every Keycloak user with an employee, by Keycloak ID and then by email, and gives new
/// people an ID. Returns the pairs with the email to store, and all employees that were found.
fn pair_users<'a>(
    users: &'a [KeycloakUser],
    existing: &HashMap<Uuid, Existing>,
    issues: &mut Vec<String>,
) -> (Vec<(&'a KeycloakUser, String, Uuid)>, HashSet<Uuid>) {
    let by_user_id: HashMap<Uuid, Uuid> = existing
        .iter()
        .filter_map(|(id, e)| Some((e.profile.user_id?, *id)))
        .collect();
    let mut email_owner: HashMap<String, Uuid> = existing
        .iter()
        .map(|(id, e)| (e.profile.email.to_lowercase(), *id))
        .collect();
    let mut claimed: HashSet<Uuid> = users
        .iter()
        .filter_map(|u| by_user_id.get(&u.id).copied())
        .collect();
    let mut pairs = Vec::new();
    for user in users {
        let email = user
            .email
            .as_deref()
            .map(|e| e.trim().to_lowercase())
            .filter(|e| e.contains('@') && e.chars().count() <= 255);

        if let Some(&id) = by_user_id.get(&user.id) {
            let current = &existing[&id].profile.email;
            // Without an email in Keycloak the current one stays; a disabled account still counts.
            let email = email.unwrap_or_else(|| current.clone());
            if *email_owner.entry(email.clone()).or_insert(id) == id {
                pairs.push((user, email, id));
            } else {
                issues.push(format!(
                    "{}: email not updated, another employee already uses it.",
                    user.label()
                ));
                pairs.push((user, current.clone(), id));
            }
            continue;
        }

        let Some(email) = email else {
            if user.enabled {
                issues.push(format!(
                    "{}: not imported, no usable email address.",
                    user.label()
                ));
            }
            continue;
        };
        match email_owner.get(&email).copied() {
            Some(id) if claimed.insert(id) => pairs.push((user, email, id)),
            Some(_) => issues.push(format!(
                "{}: not imported, another Keycloak user has the same email.",
                user.label()
            )),
            None if user.enabled => {
                let id = Uuid::new_v4();
                claimed.insert(id);
                email_owner.insert(email.clone(), id);
                pairs.push((user, email, id));
            }
            None => {}
        }
    }
    (pairs, claimed)
}

/// The managers that Keycloak names, for those who are found among the paired people.
fn directory_managers(
    pairs: &[(&KeycloakUser, String, Uuid)],
    issues: &mut Vec<String>,
) -> HashMap<Uuid, Uuid> {
    let mut people: HashMap<String, Uuid> = HashMap::new();
    for (user, email, id) in pairs {
        if let Some(dn) = user.attr("LDAP_ENTRY_DN", usize::MAX) {
            people.entry(normalize_ref(&dn)).or_insert(*id);
        }
        for key in [email, &user.username] {
            people.entry(normalize_ref(key)).or_insert(*id);
        }
    }
    let mut managers = HashMap::new();
    for (user, _, id) in pairs {
        let Some(raw) = user.attr("manager", usize::MAX) else {
            continue;
        };
        match people.get(&normalize_ref(&raw)) {
            // Directories often list the head of the company as their own manager.
            Some(manager) if manager == id => {}
            Some(manager) => {
                managers.insert(*id, *manager);
            }
            None if user.enabled => issues.push(format!(
                "{}: manager \"{raw}\" was not found among the imported people.",
                user.label()
            )),
            None => {}
        }
    }
    managers
}

/// `None` when another run is busy.
async fn apply(pool: &PgPool, users: Vec<KeycloakUser>) -> Result<Option<SyncReport>, AppError> {
    let mut report = SyncReport::default();
    let mut tx = pool.begin().await?;
    let locked: bool = sqlx::query_scalar("SELECT pg_try_advisory_xact_lock($1)")
        .bind(LOCK_KEY)
        .fetch_one(&mut *tx)
        .await?;
    if !locked {
        return Ok(None);
    }

    let existing = load_existing(&mut tx).await?;
    let mut number_owner: HashMap<String, Uuid> = existing
        .iter()
        .map(|(id, e)| (e.profile.employee_number.clone(), *id))
        .collect();
    let (pairs, claimed) = pair_users(&users, &existing, &mut report.issues);

    // Loops are judged on the whole result, so a reorganisation is applied at once.
    let mut current_managers: HashMap<Uuid, Option<Uuid>> =
        pairs.iter().map(|(_, _, id)| (*id, None)).collect();
    current_managers.extend(existing.iter().map(|(id, e)| (*id, e.profile.manager_id)));
    let directory_managers = directory_managers(&pairs, &mut report.issues);
    let (managers, looping) = merge_managers(&current_managers, &directory_managers);

    // Write people first without managers: a manager may be created after their reports.
    let mut departments = HashMap::new();
    let mut manager_changes: Vec<(Uuid, Option<Uuid>)> = Vec::new();
    for (user, email, id) in &pairs {
        let id = *id;
        let before = existing.get(&id);
        if let Some(e) = before {
            if !is_active_employment_status(&e.status) {
                if user.enabled {
                    report.issues.push(format!(
                        "{}: enabled in Keycloak but {} in PowerGrip. Left unchanged.",
                        user.label(),
                        e.status
                    ));
                }
                continue;
            }
            if !user.enabled {
                sqlx::query(
                    r#"
                    UPDATE employees SET employment_status = 'TERMINATED',
                        exit_date = GREATEST(CURRENT_DATE, join_date), user_id = $2
                    WHERE id = $1
                    "#,
                )
                .bind(id)
                .bind(user.id)
                .execute(&mut *tx)
                .await?;
                close_all_grants_for_employee(&mut tx, id, None, "Account disabled in Keycloak")
                    .await?;
                report.offboarded += 1;
                continue;
            }
        }

        let mut fields = vec!["email"];
        let first_name = clean(user.first_name.as_deref(), 100);
        let last_name = clean(user.last_name.as_deref(), 100);
        let job_title = user.attr("jobTitle", 150);
        let department = match user.attr("department", 150) {
            Some(name) => Some(department_id(&mut tx, &mut departments, &name).await?),
            None => None,
        };
        let number = user.attr("employeeNumber", 50).filter(|n| {
            let free = *number_owner.entry(n.clone()).or_insert(id) == id;
            if !free {
                report.issues.push(format!(
                    "{}: employee number {n} is already used by someone else.",
                    user.label()
                ));
            }
            free
        });
        let manager_from_directory = directory_managers.contains_key(&id) && !looping.contains(&id);
        if looping.contains(&id) {
            report.issues.push(format!(
                "{}: manager ignored, the reporting line in Keycloak goes in a circle.",
                user.label()
            ));
        }
        for (name, set) in [
            ("firstName", first_name.is_some()),
            ("lastName", last_name.is_some()),
            ("jobTitle", job_title.is_some()),
            ("departmentId", department.is_some()),
            ("employeeNumber", number.is_some()),
            ("managerId", manager_from_directory),
        ] {
            if set {
                fields.push(name);
            }
        }

        let old = before.map(|e| &e.profile);
        let manager_id = managers.get(&id).copied().flatten();
        let after = Profile {
            user_id: Some(user.id),
            department_id: department.or(old.and_then(|o| o.department_id)),
            manager_id,
            employee_number: number
                .or(old.map(|o| o.employee_number.clone()))
                .unwrap_or_else(|| format!("EMP-{}", id.simple().to_string()[..12].to_uppercase())),
            first_name: first_name
                .or(old.map(|o| o.first_name.clone()))
                .unwrap_or_else(|| user.username.chars().take(100).collect()),
            last_name: last_name
                .or(old.map(|o| o.last_name.clone()))
                .unwrap_or_default(),
            email: email.clone(),
            job_title: job_title
                .or(old.map(|o| o.job_title.clone()))
                .unwrap_or_else(|| "Unassigned".to_string()),
            directory_fields: fields.into_iter().map(str::to_string).collect(),
        };
        if manager_id.is_none() {
            report.no_manager.push(user.label());
        }
        if old == Some(&after) {
            report.unchanged += 1;
            continue;
        }
        if old.map(|o| o.manager_id) != Some(manager_id) {
            manager_changes.push((id, manager_id));
        }
        let sql = if before.is_some() {
            report.updated += 1;
            r#"
            UPDATE employees SET user_id = $2, department_id = $3, employee_number = $4,
                first_name = $5, last_name = $6, email = $7, job_title = $8, directory_fields = $9
            WHERE id = $1
            "#
        } else {
            report.created += 1;
            r#"
            INSERT INTO employees (id, user_id, department_id, employee_number, first_name,
                last_name, email, job_title, directory_fields, metadata)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
                '{"role": "Employee", "auth_provider": "keycloak", "created_via": "directory_sync"}')
            "#
        };
        sqlx::query(sql)
            .bind(id)
            .bind(after.user_id)
            .bind(after.department_id)
            .bind(&after.employee_number)
            .bind(&after.first_name)
            .bind(&after.last_name)
            .bind(&after.email)
            .bind(&after.job_title)
            .bind(&after.directory_fields)
            .execute(&mut *tx)
            .await?;
    }
    for (id, manager_id) in manager_changes {
        sqlx::query("UPDATE employees SET manager_id = $2 WHERE id = $1")
            .bind(id)
            .bind(manager_id)
            .execute(&mut *tx)
            .await?;
    }
    rebuild_hierarchy(&mut tx).await?;

    // Accounts that vanished are only reported: a wrong LDAP filter must not offboard people.
    for (id, e) in &existing {
        if e.profile.user_id.is_some()
            && !claimed.contains(id)
            && is_active_employment_status(&e.status)
        {
            report.issues.push(format!(
                "{}: no longer in Keycloak. Offboard them here if they left.",
                e.profile.email
            ));
        }
    }
    report.issues.sort();
    report.no_manager.sort();
    tx.commit().await?;
    Ok(Some(report))
}

/// Runs one sync and stores its result, including a failure, for the Employees page.
pub async fn run(state: &AppState) -> Result<(), AppError> {
    let result = match fetch_users(state).await {
        Ok(users) => apply(&state.pool, users).await,
        Err(e) => Err(e),
    };
    let report = match &result {
        // The run that is busy will store its own result.
        Ok(None) => {
            return Err(AppError::Conflict(
                "A Keycloak sync is already running.".to_string(),
            ))
        }
        Ok(Some(report)) => {
            tracing::info!(
                "Keycloak sync: {} created, {} updated, {} offboarded, {} issue(s)",
                report.created,
                report.updated,
                report.offboarded,
                report.issues.len()
            );
            json!(report)
        }
        Err(AppError::ServiceUnavailable(msg)) => json!(SyncReport {
            error: Some(msg.clone()),
            ..Default::default()
        }),
        Err(e) => {
            tracing::error!("Keycloak sync failed: {:?}", e);
            json!(SyncReport {
                error: Some("The sync failed. Check the server logs for details.".to_string()),
                ..Default::default()
            })
        }
    };
    sqlx::query(
        r#"
        INSERT INTO directory_sync (report) VALUES ($1)
        ON CONFLICT (id) DO UPDATE SET report = $1, finished_at = CURRENT_TIMESTAMP
        "#,
    )
    .bind(report)
    .execute(&state.pool)
    .await?;
    result.map(|_| ())
}

pub async fn run_if_due(state: &AppState) -> Result<(), AppError> {
    if !is_enabled(state) {
        return Ok(());
    }
    let recent: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM directory_sync WHERE finished_at > now() - make_interval(mins => $1))",
    )
    .bind(INTERVAL_MINUTES)
    .fetch_one(&state.pool)
    .await?;
    if recent {
        return Ok(());
    }
    run(state).await
}

/// `{ enabled, finishedAt, report }`; the last two are null before the first run.
pub async fn status(state: &AppState) -> Result<Value, AppError> {
    let last = sqlx::query("SELECT report, finished_at FROM directory_sync")
        .fetch_optional(&state.pool)
        .await?;
    Ok(json!({
        "enabled": is_enabled(state),
        "finishedAt": last.as_ref().map(|r| r.get::<chrono::DateTime<chrono::Utc>, _>("finished_at")),
        "report": last.as_ref().map(|r| r.get::<Value, _>("report")),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    #[test]
    fn matches_dns_regardless_of_case_and_spacing() {
        assert_eq!(
            normalize_ref("CN=Budi Santoso, OU=IT,DC=corp"),
            normalize_ref("cn=budi santoso,ou=it, dc = corp")
        );
        assert_eq!(normalize_ref(" Budi@Corp.ID "), "budi@corp.id");
    }

    #[test]
    fn blank_values_count_as_missing() {
        assert_eq!(clean(["", "  ", " x "], 10).as_deref(), Some("x"));
        assert_eq!(clean([" "], 10), None);
        assert_eq!(clean(["ééé"], 2).as_deref(), Some("éé"));
    }

    #[test]
    fn swapping_a_manager_and_report_is_not_a_loop() {
        // 1 reported to 2; now 2 reports to 1 and 1 reports to 3.
        let current = HashMap::from([(id(1), Some(id(2))), (id(2), None), (id(3), None)]);
        let directory = HashMap::from([(id(1), id(3)), (id(2), id(1))]);
        let (merged, ignored) = merge_managers(&current, &directory);
        assert!(ignored.is_empty());
        assert_eq!(merged[&id(1)], Some(id(3)));
        assert_eq!(merged[&id(2)], Some(id(1)));
    }

    #[test]
    fn a_loop_keeps_the_current_managers_and_spares_everyone_else() {
        // The directory says 1 -> 2 -> 1; an Admin had set 1 -> 3 by hand. 4 -> 1 is fine.
        let current = HashMap::from([
            (id(1), Some(id(3))),
            (id(2), None),
            (id(3), None),
            (id(4), None),
        ]);
        let directory = HashMap::from([(id(1), id(2)), (id(2), id(1)), (id(4), id(1))]);
        let (merged, ignored) = merge_managers(&current, &directory);
        assert_eq!(ignored, HashSet::from([id(1), id(2)]));
        assert_eq!(merged[&id(1)], Some(id(3)));
        assert_eq!(merged[&id(2)], None);
        assert_eq!(merged[&id(4)], Some(id(1)));
    }

    #[test]
    fn a_manual_manager_cannot_close_a_loop_with_the_directory() {
        // By hand: 1 -> 2. The directory adds 2 -> 1.
        let current = HashMap::from([(id(1), Some(id(2))), (id(2), None)]);
        let directory = HashMap::from([(id(2), id(1))]);
        let (merged, ignored) = merge_managers(&current, &directory);
        assert_eq!(ignored, HashSet::from([id(2)]));
        assert_eq!((merged[&id(1)], merged[&id(2)]), (Some(id(2)), None));
    }
}
