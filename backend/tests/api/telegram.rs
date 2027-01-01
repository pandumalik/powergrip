use std::sync::{Arc, Mutex};

use axum::{body::Bytes, extract::State, Json, Router};
use powergrip_backend::services::telegram::Purpose;
use powergrip_backend::services::timebot::handle_message;
use powergrip_backend::state::AppState;
use serde_json::{json, Value};
use sqlx::PgPool;
use teloxide::Bot;
use uuid::Uuid;

use crate::common;

type Sent = Arc<Mutex<Vec<String>>>;

async fn fake_telegram(State(sent): State<Sent>, body: Bytes) -> Json<Value> {
    let text = serde_json::from_slice::<Value>(&body)
        .ok()
        .and_then(|b| b["text"].as_str().map(String::from))
        .unwrap_or_else(|| "(file)".into());
    sent.lock().unwrap().push(text);
    Json(json!({ "ok": true, "result": {
        "message_id": 1, "date": 0, "text": "x", "chat": { "id": 1, "type": "private", "first_name": "x" }
    }}))
}

struct Chat {
    bot: Bot,
    state: AppState,
    sent: Sent,
    purposes: Vec<Purpose>,
}

impl Chat {
    async fn start(pool: &PgPool) -> Chat {
        let sent = Sent::default();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let app = Router::new()
            .fallback(fake_telegram)
            .with_state(sent.clone());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Chat {
            bot: Bot::new("1:test").set_api_url(url.parse().unwrap()),
            state: common::state(pool.clone()),
            sent,
            purposes: vec![Purpose::Timesheet],
        }
    }

    async fn say(&self, from: i64, text: &str) -> String {
        let message = serde_json::from_value(json!({
            "message_id": 1, "date": 0, "text": text,
            "chat": { "id": from, "type": "private", "first_name": "Ana" },
            "from": { "id": from, "is_bot": false, "first_name": "Ana", "username": "ana" }
        }))
        .unwrap();
        handle_message(
            self.bot.clone(),
            message,
            self.state.clone(),
            self.purposes.clone(),
        )
        .await
        .unwrap();
        self.sent
            .lock()
            .unwrap()
            .drain(..)
            .collect::<Vec<_>>()
            .join("\n---\n")
    }
}

async fn connect(pool: &PgPool, telegram_id: i64, employee: Uuid) {
    sqlx::query("INSERT INTO telegram_profiles (telegram_id, employee_id, full_name) VALUES ($1, $2, 'Ana Test')")
        .bind(telegram_id)
        .bind(employee)
        .execute(pool)
        .await
        .unwrap();
}

#[sqlx::test]
async fn strangers_only_learn_how_to_connect(pool: PgPool) {
    let chat = Chat::start(&pool).await;
    for text in [
        "/start",
        "/today",
        "/help",
        "/employees",
        "/unknown",
        "hello",
    ] {
        let reply = chat.say(5, text).await;
        assert!(
            reply.starts_with("This chat is not connected"),
            "{text}: {reply}"
        );
    }
    let reply = chat.say(5, "/start wrong-code").await;
    assert!(reply.starts_with("This link has expired"), "{reply}");
}

#[sqlx::test]
async fn an_employee_logs_work_and_cannot_use_admin_commands(pool: PgPool) {
    let chat = Chat::start(&pool).await;
    let employee = common::add_employee(&pool, "ana", "Employee").await;
    let other = common::add_employee(&pool, "budi", "Employee").await;
    connect(&pool, 5, employee).await;
    connect(&pool, 6, other).await;

    assert!(chat.say(5, "/start").await.starts_with("You are connected"));
    assert!(!chat.say(5, "/help").await.contains("Admin Commands"));
    assert!(chat
        .say(5, "/help@my_bot")
        .await
        .contains("TimeBot Commands"));
    assert!(chat.say(5, "/nope").await.starts_with("Unknown command"));
    for command in ["/employees", "/deactivate 6", "/recap", "/blast morning"] {
        assert_eq!(
            chat.say(5, command).await,
            "This command is restricted to admins."
        );
    }

    assert!(chat
        .say(5, "/today")
        .await
        .starts_with("You have not logged"));
    let template = chat.say(5, "/template").await;
    let saved = chat.say(5, &template).await;
    assert!(saved.starts_with("Saved "), "{saved}");
    assert!(chat.say(5, "/today").await.contains("Your timesheet for"));

    let id: i64 = sqlx::query_scalar("SELECT MIN(id) FROM timesheet_entries")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(chat.say(5, "/delete").await, "Usage: /delete <entry_id>");
    assert_eq!(chat.say(5, "/delete x").await, "Entry ID must be a number.");
    assert!(chat
        .say(6, &format!("/delete {id}"))
        .await
        .contains("not found"));
    assert_eq!(
        chat.say(5, &format!("/delete {id}")).await,
        format!("Deleted entry #{id}.")
    );

    assert!(chat.say(5, "/stop").await.starts_with("Turned off."));
    assert!(chat
        .say(5, "/today")
        .await
        .starts_with("This chat is not connected"));
}

#[sqlx::test]
async fn an_admin_manages_people_and_reports(pool: PgPool) {
    let chat = Chat::start(&pool).await;
    let admin = common::add_employee(&pool, "ana", "Admin").await;
    let other = common::add_employee(&pool, "budi", "Employee").await;
    connect(&pool, 5, admin).await;
    connect(&pool, 6, other).await;

    assert!(chat.say(5, "/help").await.contains("Admin Commands"));
    let people = chat.say(5, "/employees").await;
    assert!(
        people.contains("(2)") && people.contains("[ADMIN]"),
        "{people}"
    );
    assert!(chat
        .say(5, "/recap yesterday")
        .await
        .starts_with("Invalid date"));
    assert!(chat.say(5, "/recap 2027-01-01").await.contains("(file)"));
    assert!(chat.say(5, "/blast").await.starts_with("Usage: /blast"));
    assert!(chat
        .say(5, "/blast morning")
        .await
        .ends_with("2 sent, 0 failed."));
    assert_eq!(
        chat.say(5, "/deactivate 6").await,
        "Employee 6 disconnected."
    );
    assert_eq!(
        chat.say(5, "/deactivate 6").await,
        "Employee 6 is not connected."
    );
}

#[sqlx::test]
async fn an_alerts_bot_only_sends_alerts(pool: PgPool) {
    let mut chat = Chat::start(&pool).await;
    chat.purposes = vec![Purpose::Monitoring];
    let admin = common::add_employee(&pool, "ana", "Admin").await;
    connect(&pool, 5, admin).await;
    for text in ["/today", "/employees", "hello"] {
        assert!(chat.say(5, text).await.starts_with("This bot only sends"));
    }
}
