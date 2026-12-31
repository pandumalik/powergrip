# TimeBot (timesheets by Telegram)

## How Telegram is set up

- **Bots** (`backend/src/services/telegram.rs`, `/api/v1/telegram/bots`, Admin only): a list of bots, each with a nickname. Tokens are checked with Telegram, stored encrypted in `telegram_bots` and never returned.
- **Uses** (`/api/v1/telegram/uses/:purpose`, Admin only): timesheets and monitoring each pick a bot from the list; they may pick the same one. Changes apply without a restart. A purpose without a chosen bot uses `TIMEBOT_TELEGRAM_TOKEN`, if set.
- **People** (`/api/v1/telegram/me`): each user enables messages for themselves in Settings > Telegram. That creates a one-time link (15 minutes) that connects their Telegram account to their employee record. `/stop`, blocking the bot, or a Manager turning it off disconnects them. Offboarded people get nothing and cannot log work.
- Choosing a different bot disconnects everyone, because a bot can only write to people who started it. A new token for the same bot does not.
- Bot admins are the connected Admins and Managers, plus `TIMEBOT_ADMIN_CHAT_IDS`. They also get the recap when no recap target is set.
- Only one backend may run per bot: Telegram allows a single poller per token.
- `TELOXIDE_API_URL` points the backend at another Bot API server, for example a fake one in tests.

## Where the code is

| File | What it does |
|---|---|
| `backend/src/services/timebot.rs` | Bot commands (`/start`, `/stop`, `/template`, `/today`, `/delete`, `/help`; for bot admins also `/employees`, `/deactivate`, `/recap`, `/blast`), weekday reminders and the recap |
| `backend/src/services/timesheet_parser.rs` | Reads `Client / Activity / Duration / Status` messages, several entries per message, and durations |
| `backend/src/services/timesheet_excel.rs` | The Excel file: entries, summary and who is missing |
| `backend/src/routes/timesheet_routes.rs` | `/api/v1/timesheets/*`; people, reminders and recaps are for Admins and Managers |
| `frontend/src/pages/TimesheetsPage.tsx` | The Timesheets page |

Tables: `telegram_profiles` (who is connected), `timesheet_entries`, `telegram_bots`. The `TIMEBOT_*` variables are listed in the README.
