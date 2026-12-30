
### Context: TimeBot / Timesheets Feature Merged into PowerGrip

#### How Telegram is set up

- **Bots** (`src/services/telegram.rs`, `/api/v1/telegram/bots`, Admin only): a list of bots, each with a nickname. Tokens are checked with Telegram, stored encrypted in `telegram_bots` and never returned.
- **Uses** (`/api/v1/telegram/uses/:purpose`, Admin only): timesheets and monitoring each pick a bot from the list; they may pick the same one. Changes apply without a restart. A purpose without a chosen bot uses `TIMEBOT_TELEGRAM_TOKEN`, if set.
- **People** (`/api/v1/telegram/me`): each user enables messages for themselves in Settings > Telegram. That creates a one-time link (15 minutes) that connects their Telegram account to their employee record. `/stop`, blocking the bot, or a Manager turning it off disconnects them. Offboarded people get nothing and cannot log work.
- Choosing a different bot disconnects everyone, because a bot can only write to people who started it. A new token for the same bot does not.
- Bot admins are the connected Admins and Managers, plus `TIMEBOT_ADMIN_CHAT_IDS`. They also get the recap when no recap target is set.
- Only one backend may run per bot: Telegram allows a single poller per token.
- `TELOXIDE_API_URL` points the backend at another Bot API server, for example a fake one in tests.

The rest of this file describes the original merge.

TimeBot (Telegram daily timesheet reminder bot + EOD Excel recap + web UI) has been merged directly into `powergrip` (branch `rust-refactor`). Both backend (`cargo test`: 45/45 passed, 0 warnings) and frontend (`npx tsc --noEmit`: 0 errors) verified cleanly.

#### Backend (`powergrip/backend`)

- **Migration**: `migrations/20261218000001_add_timesheets.sql`
  - `telegram_profiles` (`telegram_id` PK, optional `employee_id` FK → `employees.id`, `username`, `full_name`, `is_active`, `is_admin`)
  - `timesheet_entries` (`id`, `telegram_id`, `employee_id`, `work_date`, `client_name`, `activity`, `duration_raw`, `duration_minutes`, `status`, `created_at`)
- **Config** (`src/config.rs`, documented in `additional/.env.example`):
  - Optional `TIMEBOT_TELEGRAM_TOKEN` (fallback bot; web API & Excel export work without one)
  - `TIMEBOT_ADMIN_CHAT_IDS`, `TIMEBOT_RECAP_CHAT_ID`, `TIMEBOT_TIMEZONE` (`Asia/Jakarta`), `TIMEBOT_MORNING_CRON` (`0 30 11 * * Mon-Fri`), `TIMEBOT_AFTERNOON_CRON` (`0 30 16 * * Mon-Fri`), `TIMEBOT_EOD_RECAP_CRON` (`0 0 18 * * Mon-Fri`), `TIMEBOT_EXPORT_DIR` (`exports`)
- **New/Updated Files**:
  - `src/models/timesheet.rs` (exported in `src/models/mod.rs`)
  - `src/services/timesheet_parser.rs` (parses `Client / Activity / Duration / Status`, multi-entry messages, and duration normalization)
  - `src/services/timesheet_excel.rs` (two-sheet `.xlsx`: `Timesheet` + `Summary` + missing submissions)
  - `src/services/timebot.rs` (Postgres queries, Telegram commands `/start`, `/template`, `/today`, `/delete`, `/help`, `/employees`, `/deactivate`, `/recap`, `/blast`, weekday cron jobs, graceful shutdown wired in `src/main.rs`)
  - `src/routes/timesheet_routes.rs` (mounted in `src/routes/mod.rs` under `/api/v1/timesheets/*` with `require_auth` + `ADMIN_MANAGER` RBAC for profiles/blasts/recap)

#### Frontend (`powergrip/frontend`)

- `src/services/api/timesheets.ts` (exported in `src/services/api/index.ts`)
- `src/pages/TimesheetsPage.tsx` (KPIs, filters, manual entry modal, `.xlsx` export, Telegram connection list, manual blast/recap actions)
- Wired into `src/utils/nav.ts`, `src/components/layout/Sidebar.tsx`, and `src/App.tsx` under tab `timesheets` (`#/timesheets`).
