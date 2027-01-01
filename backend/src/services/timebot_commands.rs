use chrono::NaiveDate;
use teloxide::prelude::*;

use super::telegram::{self, Purpose};
use super::timebot::{
    delete_entry_by_id, entries_on, get_entry_owner, get_telegram_profile, list_telegram_profiles,
    reply, send_blast, send_eod_recap_to_targets, Blast, ALERTS_ONLY, CONNECT_HINT,
};
use super::timesheet_parser::{self, TEMPLATE_TEXT};
use crate::models::{total_minutes, TelegramProfile};
use crate::state::AppState;

struct Command<'a> {
    bot: &'a Bot,
    msg: &'a Message,
    state: &'a AppState,
    purposes: &'a [Purpose],
    chat_id: i64,
    arg: Option<&'a str>,
    profile: Option<TelegramProfile>,
    is_admin: bool,
}

pub async fn handle_command(
    bot: &Bot,
    msg: &Message,
    text: &str,
    state: &AppState,
    purposes: &[Purpose],
) -> Result<(), String> {
    let mut parts = text.split_whitespace();
    let raw_name = parts.next().unwrap_or("");
    let name = raw_name
        .split('@')
        .next()
        .unwrap_or(raw_name)
        .to_ascii_lowercase();
    let chat_id = msg.chat.id.0;
    let profile = get_telegram_profile(&state.pool, chat_id)
        .await
        .map_err(|e| e.to_string())?
        .filter(|p| p.is_active);
    let is_admin =
        state.config.is_timebot_admin(chat_id) || profile.as_ref().is_some_and(|p| p.is_admin);
    let command = Command {
        bot,
        msg,
        state,
        purposes,
        chat_id,
        arg: parts.next(),
        profile,
        is_admin,
    };

    match name.as_str() {
        "/start" => return command.start().await,
        "/stop" => return command.stop().await,
        _ => {}
    }
    if !purposes.contains(&Purpose::Timesheet) {
        return command.reply(ALERTS_ONLY).await;
    }
    if command.profile.is_none() && !is_admin {
        return command.reply(CONNECT_HINT).await;
    }

    match name.as_str() {
        "/template" => command.reply(TEMPLATE_TEXT).await,
        "/today" => command.today().await,
        "/delete" => command.delete().await,
        "/help" => command.help().await,
        "/employees" | "/deactivate" | "/recap" | "/blast" if !is_admin => {
            command.reply("This command is restricted to admins.").await
        }
        "/employees" => command.employees().await,
        "/deactivate" => command.deactivate().await,
        "/recap" => command.recap().await,
        "/blast" => command.blast().await,
        _ => {
            command
                .reply("Unknown command. Use /help to see available commands.")
                .await
        }
    }
}

impl Command<'_> {
    async fn reply(&self, text: &str) -> Result<(), String> {
        reply(self.bot, self.msg, text).await
    }

    async fn start(&self) -> Result<(), String> {
        let (username, full_name) = extract_user_identity(self.msg);
        let linked = match self.arg {
            Some(code) => telegram::redeem_code(
                &self.state.pool,
                code,
                self.purposes,
                self.chat_id,
                username.as_deref(),
                &full_name,
            )
            .await
            .map_err(|e| e.to_string())?,
            None => None,
        };
        let text = match linked {
            Some((Purpose::Timesheet, name)) => format!(
                "Connected, {name}. You will get a private reminder every weekday morning and afternoon.\n\n\
                 To log your work anytime, reply using this format:\n\n{TEMPLATE_TEXT}\n\n\
                 Use /help to see all commands, or /stop to turn this off."
            ),
            Some((Purpose::Monitoring, name)) => format!(
                "Connected, {name}. Monitoring alerts will be sent here. Use /stop to turn them off."
            ),
            None if self.arg.is_some() => "This link has expired or was already used. Open PowerGrip, go to Settings > Telegram and choose Enable to get a new one.".to_string(),
            None if self.profile.is_some() && self.purposes.contains(&Purpose::Timesheet) => {
                "You are connected. Use /help to see all commands.".to_string()
            }
            None => CONNECT_HINT.to_string(),
        };
        self.reply(&text).await
    }

    async fn stop(&self) -> Result<(), String> {
        for &purpose in self.purposes {
            telegram::disconnect_account(&self.state.pool, self.chat_id, purpose)
                .await
                .map_err(|e| e.to_string())?;
        }
        self.reply("Turned off. This bot will not message you anymore. You can enable it again in PowerGrip, under Settings > Telegram.",
        )
        .await
    }

    async fn today(&self) -> Result<(), String> {
        let today = self.state.config.timebot_today();
        let Some(profile) = &self.profile else {
            return self.reply(CONNECT_HINT).await;
        };
        let entries = entries_on(&self.state.pool, profile.employee_id, today)
            .await
            .map_err(|e| e.to_string())?;

        if entries.is_empty() {
            self.reply(&format!(
                    "You have not logged any timesheet entries for {today}.\n\nUse this format to log:\n{TEMPLATE_TEXT}"
                )).await?;
        } else {
            let mut lines = vec![format!("Your timesheet for {today}:")];
            for e in &entries {
                lines.push(format!(
                    "#{} | {} | {} | {} | {}",
                    e.id, e.client_name, e.activity, e.duration_raw, e.status
                ));
            }
            let total_mins = total_minutes(&entries);
            if total_mins > 0 {
                lines.push(format!(
                    "\nTotal tracked duration: {}",
                    timesheet_parser::format_minutes(total_mins)
                ));
            }
            lines.push("Tip: use /delete <id> to remove an entry.".to_string());
            self.reply(&lines.join("\n")).await?;
        }
        Ok(())
    }

    async fn delete(&self) -> Result<(), String> {
        let Some(id_str) = self.arg else {
            return self.reply("Usage: /delete <entry_id>").await;
        };
        let Ok(entry_id) = id_str.parse::<i64>() else {
            return self.reply("Entry ID must be a number.").await;
        };

        let owner = get_entry_owner(&self.state.pool, entry_id)
            .await
            .map_err(|e| e.to_string())?;
        let own = self.profile.as_ref().and_then(|p| p.employee_id);
        let allowed = self.is_admin || (own.is_some() && owner == Some(own));
        let deleted = allowed
            && delete_entry_by_id(&self.state.pool, entry_id)
                .await
                .map_err(|e| e.to_string())?;

        let text = if deleted {
            format!("Deleted entry #{entry_id}.")
        } else {
            format!("Entry #{entry_id} not found (or does not belong to you).")
        };
        self.reply(&text).await
    }

    async fn help(&self) -> Result<(), String> {
        let mut help = String::from(
            "PowerGrip TimeBot Commands:\n\
             /stop - Stop reminders and disconnect\n\
             /template - Get copy-pasteable timesheet format\n\
             /today - View your entries logged today\n\
             /delete <id> - Delete one of your entries\n\
             /help - Show this help message\n\n\
             Timesheet format (you can send multiple entries in one message):\n",
        );
        help.push_str(TEMPLATE_TEXT);

        if self.is_admin {
            help.push_str(
                "\n\nAdmin Commands:\n\
                 /employees - List registered employees\n\
                 /deactivate <telegram_id> - Disconnect an employee\n\
                 /recap [YYYY-MM-DD] - Generate & send Excel recap\n\
                 /blast <morning|afternoon> - Send reminder blast now",
            );
        }
        self.reply(&help).await
    }

    async fn employees(&self) -> Result<(), String> {
        let profiles = list_telegram_profiles(&self.state.pool)
            .await
            .map_err(|e| e.to_string())?;
        if profiles.is_empty() {
            self.reply("No employees registered yet.").await?;
        } else {
            let mut lines = vec![format!(
                "Registered Telegram profiles ({}):",
                profiles.len()
            )];
            for e in profiles {
                let badge = if e.is_active { "ACTIVE" } else { "INACTIVE" };
                let role = if e.is_admin { " [ADMIN]" } else { "" };
                let uname = e
                    .username
                    .as_deref()
                    .map(|u| format!(" (@{u})"))
                    .unwrap_or_default();
                lines.push(format!(
                    "- [{badge}]{role} {}{uname} — ID: {}",
                    e.full_name, e.telegram_id
                ));
            }
            self.reply(&lines.join("\n")).await?;
        }
        Ok(())
    }

    async fn deactivate(&self) -> Result<(), String> {
        let Some(id_str) = self.arg else {
            return self.reply("Usage: /deactivate <telegram_id>").await;
        };
        let Ok(target_id) = id_str.parse::<i64>() else {
            return self.reply("Telegram ID must be a number.").await;
        };
        if telegram::disconnect_account(&self.state.pool, target_id, Purpose::Timesheet)
            .await
            .map_err(|e| e.to_string())?
        {
            self.reply(&format!("Employee {target_id} disconnected."))
                .await?;
        } else {
            self.reply(&format!("Employee {target_id} is not connected."))
                .await?;
        }
        Ok(())
    }

    async fn recap(&self) -> Result<(), String> {
        let date = match self.arg.map(|raw| raw.parse::<NaiveDate>()) {
            Some(Ok(date)) => date,
            Some(Err(_)) => {
                return self.reply("Invalid date format. Use YYYY-MM-DD.").await;
            }
            None => self.state.config.timebot_today(),
        };

        let report = send_eod_recap_to_targets(
            self.bot,
            &self.state.pool,
            &self.state.config,
            date,
            &[self.chat_id],
        )
        .await?;
        tracing::info!(
            path = %report.path.display(),
            date = %date,
            sent = report.sent,
            failed = report.failed,
            "Manual TimeBot recap sent"
        );
        Ok(())
    }

    async fn blast(&self) -> Result<(), String> {
        let kind = self.arg.unwrap_or("");
        let Some(blast) = Blast::parse(kind) else {
            return self
                .reply("Usage: /blast morning  OR  /blast afternoon")
                .await;
        };
        let report = send_blast(self.bot, &self.state.pool, &self.state.config, blast)
            .await
            .map_err(|e| e.to_string())?;
        self.reply(&format!(
            "Blast ({kind}) complete: {} sent, {} failed.",
            report.sent, report.failed
        ))
        .await
    }
}

fn extract_user_identity(msg: &Message) -> (Option<String>, String) {
    if let Some(user) = msg.from.as_ref() {
        let username = user.username.clone();
        let full_name = match &user.last_name {
            Some(last) if !last.is_empty() => format!("{} {}", user.first_name, last),
            _ => user.first_name.clone(),
        };
        (username, full_name)
    } else {
        (None, format!("User {}", msg.chat.id.0))
    }
}
