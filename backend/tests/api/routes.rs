use crate::common::{self, Api};
use reqwest::Method;
use serde_json::{json, Value};
use sqlx::PgPool;

const POST: Method = Method::POST;
const PUT: Method = Method::PUT;
const PATCH: Method = Method::PATCH;
const DELETE: Method = Method::DELETE;

async fn add_server(api: &Api) -> String {
    let body = json!({ "name": "db-1", "assetType": "DATABASE", "assetScope": "INTERNAL", "provider": "GCP" });
    let server = api.send(api.admin, POST, "/inventories", body, 201).await;
    server["id"].as_str().unwrap().to_string()
}

async fn request_access(api: &Api, server: &str, level: &str) -> String {
    let body = json!({ "inventoryId": server, "accessLevel": level, "justification": "Patching" });
    let grant = api
        .send(api.employee, POST, "/accesses/request", body, 201)
        .await;
    assert_eq!(grant["status"], "PENDING");
    assert_eq!(grant["grantType"], "TEMPORARY_TIMED");
    grant["id"].as_str().unwrap().to_string()
}

fn has(row: &Value, field: &str) -> bool {
    row.as_object().unwrap().contains_key(field)
}

#[sqlx::test]
async fn every_page_loads_on_an_empty_company(pool: PgPool) {
    let api = Api::start(&pool).await;
    for path in [
        "/inventories",
        "/inventories/history/recent",
        "/projects",
        "/clients",
        "/employees",
        "/employees?archived=true",
        "/employees/departments",
        "/employees/directory-sync",
        "/accesses",
        "/accesses/audit-logs",
        "/cloud-credentials",
        "/monitoring",
        "/misc",
        "/misc/INDUSTRIES",
        "/telegram/bots",
        "/telegram/me",
        "/timesheets",
        "/timesheets/summary",
        "/timesheets/profiles",
        "/tenant-config",
        "/auth/me",
        "/auth/config",
    ] {
        api.get(api.admin, path).await;
    }
}

#[sqlx::test]
async fn signing_in_and_roles_are_enforced(pool: PgPool) {
    let api = Api::start(&pool).await;
    let (status, _) = api
        .call(None, Method::GET, "/inventories", Value::Null)
        .await;
    assert_eq!(status, 401);

    let server = json!({ "name": "x", "assetScope": "INTERNAL", "provider": "GCP" });
    api.send(api.employee, POST, "/inventories", server, 403)
        .await;
    api.send(
        api.manager,
        POST,
        "/clients",
        json!({ "name": "x", "billingEmail": "a@b.test" }),
        403,
    )
    .await;
    for path in [
        "/cloud-credentials",
        "/timesheets/profiles",
        "/telegram/bots",
    ] {
        api.send(api.employee, Method::GET, path, Value::Null, 403)
            .await;
    }
}

#[sqlx::test]
async fn lists_leave_out_what_only_the_details_need(pool: PgPool) {
    let api = Api::start(&pool).await;
    let client = api
        .send(
            api.admin,
            POST,
            "/clients",
            json!({ "name": "Acme", "billingEmail": "billing@acme.test" }),
            201,
        )
        .await;
    let client_id = client["id"].as_str().unwrap();
    let contract =
        json!({ "title": "SLA", "startDate": "2027-01-01", "endDate": "2027-12-31", "value": 10 });
    let contract = api
        .send(
            api.admin,
            POST,
            &format!("/clients/{client_id}/contracts"),
            contract,
            201,
        )
        .await;
    let project = api
        .send(
            api.admin,
            POST,
            "/projects",
            json!({ "name": "Move", "clientId": client_id, "contractId": contract["id"], "projectManagerId": api.manager }),
            201,
        )
        .await;
    let server = api
        .send(
            api.admin,
            POST,
            "/inventories",
            json!({ "name": "web-1", "provider": "GCP", "clientId": client_id, "projectId": project["id"] }),
            201,
        )
        .await;
    let request = json!({ "inventoryId": server["id"], "projectId": project["id"], "justification": "Patching" });
    let grant = api
        .send(api.employee, POST, "/accesses/request", request, 201)
        .await;

    for (path, id, kept, details) in [
        (
            "/inventories",
            server["id"].as_str().unwrap(),
            vec!["client"],
            vec!["history", "accessGrants", "project"],
        ),
        (
            "/projects",
            project["id"].as_str().unwrap(),
            vec!["client"],
            vec!["inventories", "contract", "projectManager"],
        ),
        (
            "/clients",
            client_id,
            vec!["contracts"],
            vec!["inventories", "projects"],
        ),
        (
            "/employees",
            &api.employee.to_string(),
            vec!["department", "manager"],
            vec!["accessGrants"],
        ),
        (
            "/accesses",
            grant["id"].as_str().unwrap(),
            vec!["employee", "inventory"],
            vec!["project"],
        ),
    ] {
        let list = api.get(api.admin, path).await;
        let row = list
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == id)
            .unwrap();
        let one = api.get(api.admin, &format!("{path}/{id}")).await;
        for field in kept {
            assert!(has(row, field), "{path} needs {field}");
            assert_eq!(row[field], one[field], "{path} {field}");
        }
        for field in details {
            assert!(!has(row, field), "{path} sends {field} in the list");
            assert!(has(&one, field), "{path}/:id lost {field}");
        }
    }
    let inventories = api.get(api.admin, "/inventories").await;
    assert_eq!(inventories[0]["client"]["name"], "Acme");
}

#[sqlx::test]
async fn inventory_can_be_filtered_edited_and_deleted(pool: PgPool) {
    let api = Api::start(&pool).await;
    let id = add_server(&api).await;
    let path = format!("/inventories/{id}");

    let found = api
        .get(
            api.admin,
            "/inventories?scope=INTERNAL&provider=GCP&type=DATABASE",
        )
        .await;
    assert_eq!(found.as_array().unwrap().len(), 1);
    let none = api.get(api.admin, "/inventories?provider=AWS").await;
    assert_eq!(none, json!([]));

    let edit = json!({ "name": "web-2", "primaryIp": "10.0.0.5" });
    let edited = api.send(api.admin, PUT, &path, edit, 200).await;
    assert_eq!(edited["name"], "web-2");
    assert_eq!(edited["primaryIp"], "10.0.0.5");
    let history = api.get(api.admin, &format!("{path}/history")).await;
    assert_eq!(history.as_array().unwrap().len(), 2);

    let items = json!({ "items": [{ "name": "a", "assetScope": "INTERNAL" }, { "name": "b", "assetScope": "INTERNAL" }] });
    let imported = api
        .send(api.admin, POST, "/inventories/bulk-import", items, 200)
        .await;
    assert_eq!(imported["importedCount"], 2);

    api.send(api.admin, DELETE, &path, Value::Null, 200).await;
    api.send(api.admin, Method::GET, &path, Value::Null, 404)
        .await;
}

#[sqlx::test]
async fn access_goes_from_request_to_approval_to_revocation(pool: PgPool) {
    let api = Api::start(&pool).await;
    let server = add_server(&api).await;
    let grant = request_access(&api, &server, "READ_ONLY").await;
    let path = |action: &str| format!("/accesses/{grant}/{action}");

    api.send(api.employee, PATCH, &path("approve"), json!({}), 403)
        .await;
    let active = api
        .send(api.manager, PATCH, &path("approve"), json!({}), 200)
        .await;
    assert_eq!(active["status"], "ACTIVE");
    assert!(active["validUntil"].is_string());
    let again = api
        .send(api.manager, PATCH, &path("approve"), json!({}), 409)
        .await;
    assert_eq!(again["message"], "Cannot approve a grant that is ACTIVE.");

    let change = json!({ "grantType": "PERMANENT", "accessLevel": "OPERATOR" });
    let edited = api
        .send(api.admin, PUT, &format!("/accesses/{grant}"), change, 200)
        .await;
    assert_eq!(edited["accessLevel"], "OPERATOR");
    assert!(edited["validUntil"].is_null());

    let revoked = api
        .send(api.employee, PATCH, &path("revoke"), json!({}), 200)
        .await;
    assert_eq!(revoked["status"], "REVOKED");

    let log = api.get(api.admin, "/accesses/audit-logs").await;
    let actions: Vec<_> = log
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["action"].as_str().unwrap())
        .collect();
    assert_eq!(
        actions,
        [
            "ACCESS_REVOKED",
            "ACCESS_UPDATED",
            "ACCESS_APPROVED_ACTIVATED",
            "ACCESS_REQUESTED"
        ]
    );
}

#[sqlx::test]
async fn access_rules_hold_for_managers_and_other_people(pool: PgPool) {
    let api = Api::start(&pool).await;
    let server = add_server(&api).await;
    let elevated = request_access(&api, &server, "ROOT_SUPERADMIN").await;
    let approve = format!("/accesses/{elevated}/approve");
    let refused = api.send(api.manager, PATCH, &approve, json!({}), 403).await;
    assert_eq!(
        refused["message"],
        "ROOT_SUPERADMIN access must be approved by an Admin."
    );
    let rejected = api
        .send(
            api.manager,
            PATCH,
            &format!("/accesses/{elevated}/reject"),
            json!({}),
            200,
        )
        .await;
    assert_eq!(rejected["status"], "REJECTED");

    let other = common::add_employee(&pool, "other", "Employee").await;
    assert_eq!(api.get(other, "/accesses").await, json!([]));
    api.send(
        other,
        Method::GET,
        &format!("/accesses/{elevated}"),
        Value::Null,
        404,
    )
    .await;

    let open = request_access(&api, &server, "READ_ONLY").await;
    api.send(
        other,
        PATCH,
        &format!("/accesses/{open}/cancel"),
        json!({}),
        403,
    )
    .await;
    let cancelled = api
        .send(
            api.employee,
            PATCH,
            &format!("/accesses/{open}/cancel"),
            json!({}),
            200,
        )
        .await;
    assert_eq!(cancelled["status"], "CANCELLED");

    let wrong = json!({ "inventoryId": server, "accessLevel": "EVERYTHING", "justification": "x" });
    let (status, _) = api
        .call(Some(api.employee), POST, "/accesses/request", wrong)
        .await;
    assert!((400..500).contains(&status), "{status}");
}

#[sqlx::test]
async fn offboarding_someone_closes_their_access(pool: PgPool) {
    let api = Api::start(&pool).await;
    let server = add_server(&api).await;
    let active = request_access(&api, &server, "READ_ONLY").await;
    api.send(
        api.admin,
        PATCH,
        &format!("/accesses/{active}/approve"),
        json!({}),
        200,
    )
    .await;
    let pending = request_access(&api, &server, "OPERATOR").await;

    let path = format!("/employees/{}/offboard", api.employee);
    api.send(api.admin, PATCH, &path, json!({}), 200).await;
    for (grant, status) in [(active, "REVOKED"), (pending, "CANCELLED")] {
        let closed = api.get(api.admin, &format!("/accesses/{grant}")).await;
        assert_eq!(closed["status"], status);
    }
    let archived = api.get(api.admin, "/employees?archived=true").await;
    assert_eq!(archived[0]["id"], json!(api.employee));
    api.send(api.employee, Method::GET, "/accesses", Value::Null, 403)
        .await;
}

#[sqlx::test]
async fn clients_projects_and_employees_can_be_edited(pool: PgPool) {
    let api = Api::start(&pool).await;
    let client = json!({ "name": "Acme", "billingEmail": "billing@acme.test" });
    let client = api.send(api.admin, POST, "/clients", client, 201).await;
    let client_path = format!("/clients/{}", client["id"].as_str().unwrap());
    let edited = api
        .send(
            api.admin,
            PUT,
            &client_path,
            json!({ "city": "Bandung" }),
            200,
        )
        .await;
    assert_eq!(edited["city"], "Bandung");

    let project = json!({ "name": "Move", "clientId": client["id"] });
    let project = api.send(api.manager, POST, "/projects", project, 201).await;
    let project_path = format!("/projects/{}", project["id"].as_str().unwrap());
    let edited = api
        .send(
            api.manager,
            PUT,
            &project_path,
            json!({ "status": "COMPLETED" }),
            200,
        )
        .await;
    assert_eq!(edited["status"], "COMPLETED");
    assert_eq!(edited["version"], 2);

    api.send(api.admin, DELETE, &client_path, Value::Null, 409)
        .await;
    api.send(api.admin, DELETE, &project_path, Value::Null, 200)
        .await;
    api.send(api.admin, DELETE, &client_path, Value::Null, 200)
        .await;

    let person = json!({ "firstName": "New", "lastName": "Person", "email": "new@example.test", "jobTitle": "Engineer", "managerId": api.manager });
    let person = api.send(api.admin, POST, "/employees", person, 201).await;
    assert_eq!(person["manager"]["email"], "manager@example.test");
    let path = format!("/employees/{}", person["id"].as_str().unwrap());
    let edited = api
        .send(api.admin, PUT, &path, json!({ "jobTitle": "Lead" }), 200)
        .await;
    assert_eq!(edited["jobTitle"], "Lead");
    api.send(
        api.admin,
        PUT,
        &format!("/employees/{}", api.manager),
        json!({ "managerId": person["id"] }),
        400,
    )
    .await;
}

#[sqlx::test]
async fn timesheets_monitoring_and_settings_are_saved(pool: PgPool) {
    let api = Api::start(&pool).await;
    let entry = json!({ "clientName": "Acme", "activity": "Patching", "durationRaw": "1h 30m", "status": "Done" });
    let entry = api
        .send(api.employee, POST, "/timesheets", entry, 201)
        .await;
    assert_eq!(entry["durationMinutes"], 90);
    let summary = api.get(api.admin, "/timesheets/summary").await;
    assert_eq!(summary["totalMinutes"], 90);
    api.send(
        api.employee,
        DELETE,
        &format!("/timesheets/{}", entry["id"]),
        Value::Null,
        204,
    )
    .await;

    let server = json!({ "name": "db", "host": "127.0.0.1" });
    let state = api
        .send(api.manager, POST, "/monitoring/servers", server, 201)
        .await;
    let id = state["servers"][0]["id"].as_str().unwrap();
    let service = json!({ "name": "api", "port": api.port, "path": "", "https": false });
    let state = api
        .send(
            api.manager,
            POST,
            &format!("/monitoring/servers/{id}/services"),
            service,
            201,
        )
        .await;
    assert_eq!(state["servers"][0]["services"][0]["port"], api.port);

    let look = json!({ "appName": "Acme IT", "tagline": "IT services", "company": { "name": "Acme" }, "branding": { "primaryColor": "#22c55e" } });
    api.send(api.admin, PUT, "/tenant-config", look, 200).await;
    let saved = api.get(api.employee, "/tenant-config").await;
    assert_eq!(saved["appName"], "Acme IT");
}
