use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use reqwest::Method;
use russh::keys::ssh_key::private::Ed25519Keypair;
use russh::keys::PrivateKey;
use russh::server::{self, Auth, Msg, Session};
use russh::{Channel, ChannelId};
use serde_json::{json, Value};
use sqlx::PgPool;
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message;
use uuid::Uuid;

use crate::common::{token, Api};

const PASSWORD: &str = "only-the-backend-knows";

#[derive(Default)]
struct EchoServer {
    signed_in_as_requester: bool,
}

impl server::Handler for EchoServer {
    type Error = russh::Error;

    async fn auth_password(&mut self, _: &str, password: &str) -> Result<Auth, russh::Error> {
        Ok(if password == PASSWORD {
            Auth::Accept
        } else {
            Auth::reject()
        })
    }

    async fn channel_open_session(
        &mut self,
        _: Channel<Msg>,
        reply: server::ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), russh::Error> {
        reply.accept().await;
        Ok(())
    }

    async fn exec_request(
        &mut self,
        _: ChannelId,
        command: &[u8],
        _: &mut Session,
    ) -> Result<(), russh::Error> {
        self.signed_in_as_requester =
            String::from_utf8_lossy(command).contains(" powergrip employee powergrip-");
        Ok(())
    }

    async fn data(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), russh::Error> {
        assert!(self.signed_in_as_requester);
        session.data(channel, data.to_vec())
    }
}

async fn start_ssh_server(key_seed: u8) -> u16 {
    let mut config = server::Config::default();
    config.keys = vec![PrivateKey::from(Ed25519Keypair::from_seed(&[key_seed; 32]))];
    config.auth_rejection_time = Duration::ZERO;
    let config = Arc::new(config);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            tokio::spawn(server::run_stream(
                config.clone(),
                stream,
                EchoServer::default(),
            ));
        }
    });
    port
}

async fn save_account(api: &Api, server: &str, level: &str, port: u16, password: &str) -> Value {
    let account = json!({ "host": "127.0.0.1", "port": port, "username": "ops", "secret": { "password": password } });
    let path = format!("/inventories/{server}/ssh-accounts/{level}");
    api.send(api.admin, Method::PUT, &path, account, 200).await
}

async fn add_server(api: &Api) -> String {
    let body = json!({ "name": "web-1", "assetScope": "INTERNAL", "provider": "GCP" });
    let server = api
        .send(api.admin, Method::POST, "/inventories", body, 201)
        .await;
    server["id"].as_str().unwrap().to_string()
}

async fn request(api: &Api, server: &str) -> String {
    let body =
        json!({ "inventoryId": server, "accessLevel": "OPERATOR", "justification": "Patching" });
    let grant = api
        .send(api.employee, Method::POST, "/accesses/request", body, 201)
        .await;
    grant["id"].as_str().unwrap().to_string()
}

async fn approve(api: &Api, grant: &str) -> Value {
    let path = format!("/accesses/{grant}/approve");
    api.send(api.admin, Method::PATCH, &path, json!({}), 200)
        .await
}

type Terminal =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn open(api: &Api, user: Uuid, grant: &str) -> Terminal {
    let url = format!(
        "ws://127.0.0.1:{}/api/v1/accesses/{grant}/terminal",
        api.port
    );
    let (mut terminal, _) = tokio_tungstenite::connect_async(url).await.unwrap();
    let hello = json!({ "token": token(user), "cols": 80, "rows": 24 });
    terminal
        .send(Message::Text(hello.to_string()))
        .await
        .unwrap();
    terminal
}

async fn next(terminal: &mut Terminal) -> Message {
    tokio::time::timeout(Duration::from_secs(15), terminal.next())
        .await
        .expect("the terminal stayed silent")
        .unwrap()
        .unwrap()
}

async fn assert_echo(terminal: &mut Terminal) {
    terminal
        .send(Message::Binary(b"uptime".to_vec()))
        .await
        .unwrap();
    assert_eq!(next(terminal).await, Message::Binary(b"uptime".to_vec()));
}

async fn close_reason(terminal: &mut Terminal) -> String {
    match next(terminal).await {
        Message::Text(text) => {
            let message: Value = serde_json::from_str(&text).unwrap();
            message["ended"].as_str().unwrap().to_string()
        }
        other => panic!("expected the terminal to close, got {other:?}"),
    }
}

const NO_ACCESS: &str = "You have no active terminal access here.";

#[sqlx::test]
async fn a_terminal_works_only_for_its_owner_until_revoked(pool: PgPool) {
    let api = Api::start(&pool).await;
    let server = add_server(&api).await;
    let grant = request(&api, &server).await;
    let ssh_port = start_ssh_server(1).await;

    save_account(&api, &server, "ROOT_SUPERADMIN", ssh_port, PASSWORD).await;
    assert_eq!(
        approve(&api, &grant).await["hasTerminal"],
        false,
        "an account for another access level must not be used"
    );
    let mut wrong_level = open(&api, api.employee, &grant).await;
    assert_eq!(close_reason(&mut wrong_level).await, NO_ACCESS);

    save_account(&api, &server, "OPERATOR", ssh_port, PASSWORD).await;
    let grants = api.get(api.employee, "/accesses").await;
    assert_eq!(grants[0]["hasTerminal"], true);

    for stranger in [api.admin, api.manager] {
        let mut terminal = open(&api, stranger, &grant).await;
        assert_eq!(close_reason(&mut terminal).await, NO_ACCESS);
    }
    let pending = request(&api, &server).await;
    let mut terminal = open(&api, api.employee, &pending).await;
    assert_eq!(close_reason(&mut terminal).await, NO_ACCESS);

    let mut terminal = open(&api, api.employee, &grant).await;
    assert_echo(&mut terminal).await;
    let revoke = format!("/accesses/{grant}/revoke");
    api.send(api.admin, Method::PATCH, &revoke, json!({}), 200)
        .await;
    assert_eq!(close_reason(&mut terminal).await, "Your access has ended.");

    let logs: Vec<(String, Option<String>)> = sqlx::query_as(
        "SELECT action, metadata->>'reason' FROM access_audit_logs WHERE action LIKE 'SSH%' ORDER BY created_at",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        logs,
        [
            ("SSH_SESSION_STARTED".to_string(), None),
            (
                "SSH_SESSION_ENDED".to_string(),
                Some("Your access has ended.".to_string())
            ),
        ]
    );
}

#[sqlx::test]
async fn a_terminal_closes_when_the_time_is_up(pool: PgPool) {
    let api = Api::start(&pool).await;
    let server = add_server(&api).await;
    save_account(
        &api,
        &server,
        "OPERATOR",
        start_ssh_server(1).await,
        PASSWORD,
    )
    .await;
    let grant = request(&api, &server).await;
    approve(&api, &grant).await;
    sqlx::query("UPDATE access_grants SET valid_until = now() + interval '2 seconds'")
        .execute(&pool)
        .await
        .unwrap();

    let mut terminal = open(&api, api.employee, &grant).await;
    assert_echo(&mut terminal).await;
    let started = std::time::Instant::now();
    assert_eq!(close_reason(&mut terminal).await, "Your access has ended.");
    assert!(started.elapsed() < Duration::from_secs(4));
}

#[sqlx::test]
async fn a_server_with_a_new_identity_or_wrong_password_is_refused(pool: PgPool) {
    let api = Api::start(&pool).await;
    let server = add_server(&api).await;
    let grant = request(&api, &server).await;
    let first = start_ssh_server(1).await;
    save_account(&api, &server, "OPERATOR", first, PASSWORD).await;
    approve(&api, &grant).await;
    assert_echo(&mut open(&api, api.employee, &grant).await).await;

    sqlx::query("UPDATE ssh_accounts SET port = $1")
        .bind(i32::from(start_ssh_server(2).await))
        .execute(&pool)
        .await
        .unwrap();
    let mut impostor = open(&api, api.employee, &grant).await;
    assert!(close_reason(&mut impostor)
        .await
        .starts_with("The server's identity changed."));

    save_account(&api, &server, "OPERATOR", first, "wrong").await;
    let mut refused = open(&api, api.employee, &grant).await;
    assert_eq!(
        close_reason(&mut refused).await,
        "The server refused the stored SSH account."
    );
}

#[sqlx::test]
async fn only_admins_manage_ssh_accounts_and_secrets_stay_hidden(pool: PgPool) {
    let api = Api::start(&pool).await;
    let server = add_server(&api).await;
    let saved = save_account(&api, &server, "OPERATOR", 22, PASSWORD).await;
    let path = format!("/inventories/{server}/ssh-accounts");
    let listed = api.get(api.admin, &path).await;
    let stored: Value = sqlx::query_scalar("SELECT secret FROM ssh_accounts")
        .fetch_one(&pool)
        .await
        .unwrap();
    let history = api
        .get(api.admin, &format!("/inventories/{server}/history"))
        .await;
    for visible in [&saved, &listed, &stored, &history] {
        assert!(!visible.to_string().contains(PASSWORD));
    }
    assert!(listed[0].get("secret").is_none());

    let account_path = format!("{path}/OPERATOR");
    let account =
        |secret: Value| json!({ "host": "h", "port": 22, "username": "u", "secret": secret });
    for user in [api.manager, api.employee] {
        api.send(user, Method::GET, &path, Value::Null, 403).await;
        let body = account(json!({ "password": "x" }));
        api.send(user, Method::PUT, &account_path, body, 403).await;
        api.send(user, Method::DELETE, &account_path, Value::Null, 403)
            .await;
    }
    let bad_key = account(json!({ "privateKey": "not a key" }));
    api.send(api.admin, Method::PUT, &account_path, bad_key, 400)
        .await;
    api.send(api.admin, Method::DELETE, &account_path, Value::Null, 200)
        .await;
    assert_eq!(api.get(api.admin, &path).await, json!([]));
}

#[sqlx::test]
async fn a_google_cloud_vm_asks_each_person_to_sign_in(pool: PgPool) {
    let api = Api::start(&pool).await;
    let server = add_server(&api).await;
    let path = format!("/inventories/{server}/ssh-accounts/OPERATOR");
    let chosen = json!({ "projectId": "other-project", "zone": "z", "instanceId": "1" });
    for (user, secret, status) in [
        (api.manager, json!({ "googleCloud": null }), 403),
        (api.admin, json!({ "googleCloud": null }), 400),
        (api.admin, json!({ "googleCloud": chosen }), 400),
    ] {
        api.send(
            user,
            Method::PUT,
            &path,
            json!({ "secret": secret }),
            status,
        )
        .await;
    }

    sqlx::query("UPDATE inventories SET connection_info = $1")
        .bind(json!({ "cloud_metadata": {
            "projectId": "my-project", "zone": "asia-southeast2-a", "instanceId": "42"
        } }))
        .execute(&pool)
        .await
        .unwrap();
    let body = json!({ "secret": { "googleCloud": chosen } });
    let saved = api.send(api.admin, Method::PUT, &path, body, 200).await;
    assert_eq!(saved["host"], "my-project/asia-southeast2-a/42");

    let grant = request(&api, &server).await;
    approve(&api, &grant).await;
    let mut terminal = open(&api, api.employee, &grant).await;
    let question = Message::Text(json!({ "googleClientId": "test-client" }).to_string());
    assert_eq!(next(&mut terminal).await, question);
    let revoke = format!("/accesses/{grant}/revoke");
    api.send(api.admin, Method::PATCH, &revoke, json!({}), 200)
        .await;
    for answer in [
        json!({ "cols": 90, "rows": 30 }),
        json!({ "googleToken": "unused", "cols": 90, "rows": 30 }),
    ] {
        terminal
            .send(Message::Text(answer.to_string()))
            .await
            .unwrap();
    }
    assert_eq!(close_reason(&mut terminal).await, NO_ACCESS);
}

#[sqlx::test]
async fn nobody_raises_or_extends_their_own_access(pool: PgPool) {
    let api = Api::start(&pool).await;
    let server = add_server(&api).await;
    let body = json!({ "inventoryId": server, "accessLevel": "OPERATOR", "justification": "Mine" });
    let grant = api
        .send(api.admin, Method::POST, "/accesses/request", body, 201)
        .await;
    let path = format!("/accesses/{}", grant["id"].as_str().unwrap());
    let raise = json!({ "accessLevel": "ROOT_SUPERADMIN" });
    api.send(
        api.manager,
        Method::PATCH,
        &format!("{path}/approve"),
        json!({}),
        200,
    )
    .await;
    for change in [
        raise.clone(),
        json!({ "grantType": "PERMANENT" }),
        json!({ "validUntil": "2099-01-01T00:00:00Z" }),
    ] {
        api.send(api.admin, Method::PUT, &path, change, 403).await;
    }
    let text = json!({ "justification": "Clearer" });
    api.send(api.admin, Method::PUT, &path, text, 200).await;

    let other = request(&api, &server).await;
    approve(&api, &other).await;
    api.send(
        api.admin,
        Method::PUT,
        &format!("/accesses/{other}"),
        raise,
        200,
    )
    .await;
}

#[sqlx::test]
async fn a_virtual_machine_offers_only_normal_user_and_root(pool: PgPool) {
    let api = Api::start(&pool).await;
    let server = add_server(&api).await;
    let ask = |level: Value| json!({ "inventoryId": server, "accessLevel": level, "justification": "Patching" });
    for level in ["READ_ONLY", "READ_WRITE", "ADMIN"] {
        let body = ask(json!(level));
        api.send(api.employee, Method::POST, "/accesses/request", body, 400)
            .await;
    }
    let root = api
        .send(
            api.employee,
            Method::POST,
            "/accesses/request",
            ask(json!("ROOT_SUPERADMIN")),
            201,
        )
        .await;
    let path = format!("/accesses/{}", root["id"].as_str().unwrap());
    let approval = format!("{path}/approve");
    api.send(api.manager, Method::PATCH, &approval, json!({}), 403)
        .await;
    api.send(api.admin, Method::PATCH, &approval, json!({}), 200)
        .await;
    let invalid = json!({ "accessLevel": "READ_WRITE" });
    api.send(api.admin, Method::PUT, &path, invalid, 400).await;

    let usual = api
        .send(
            api.employee,
            Method::POST,
            "/accesses/request",
            ask(Value::Null),
            201,
        )
        .await;
    assert_eq!(usual["accessLevel"], "OPERATOR");
}
