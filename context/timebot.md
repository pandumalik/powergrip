
### Context: TimeBot / Timesheets Feature Merged into PowerGrip

TimeBot (Telegram daily timesheet reminder bot + EOD Excel recap + web UI) has been merged directly into `powergrip` (branch `rust-refactor`). Both backend (`cargo test`: 45/45 passed, 0 warnings) and frontend (`npx tsc --noEmit`: 0 errors) verified cleanly.

#### Backend (`powergrip/backend`)

- **Migration**: `migrations/20261218000001_add_timesheets.sql`
  - `telegram_profiles` (`telegram_id` PK, optional `employee_id` FK → `employees.id`, `username`, `full_name`, `is_active`, `is_admin`)
  - `timesheet_entries` (`id`, `telegram_id`, `employee_id`, `work_date`, `client_name`, `activity`, `duration_raw`, `duration_minutes`, `status`, `created_at`)
- **Config** (`src/config.rs`, documented in `additional/.env.example`):
  - Optional `TIMEBOT_TELEGRAM_TOKEN` (bot & cron scheduler only run when set; web API & Excel export always work)
  - `TIMEBOT_ADMIN_CHAT_IDS`, `TIMEBOT_RECAP_CHAT_ID`, `TIMEBOT_TIMEZONE` (`Asia/Jakarta`), `TIMEBOT_MORNING_CRON` (`0 0 9 * * Mon-Fri`), `TIMEBOT_AFTERNOON_CRON` (`0 30 16 * * Mon-Fri`), `TIMEBOT_EOD_RECAP_CRON` (`0 0 18 * * Mon-Fri`), `TIMEBOT_AUTO_APPROVE` (`true`), `TIMEBOT_EXPORT_DIR` (`exports`)
- **New/Updated Files**:
  - `src/models/timesheet.rs` (exported in `src/models/mod.rs`)
  - `src/services/timesheet_parser.rs` (parses `Client / Activity / Duration / Status`, multi-entry messages, and duration normalization)
  - `src/services/timesheet_excel.rs` (two-sheet `.xlsx`: `Timesheet` + `Summary` + missing submissions)
  - `src/services/timebot.rs` (Postgres queries, Telegram commands `/start`, `/template`, `/today`, `/delete`, `/help`, `/employees`, `/approve`, `/deactivate`, `/recap`, `/blast`, weekday cron jobs, graceful shutdown wired in `src/main.rs`)
  - `src/routes/timesheet_routes.rs` (mounted in `src/routes/mod.rs` under `/api/v1/timesheets/*` with `require_auth` + `ADMIN_MANAGER` RBAC for profiles/blasts/recap)

#### Frontend (`powergrip/frontend`)

- `src/services/api/timesheets.ts` (exported in `src/services/api/index.ts`)
- `src/pages/TimesheetsPage.tsx` (KPIs, filters, manual entry modal, `.xlsx` export, Telegram profile approval + PowerGrip employee linking, manual blast/recap actions)
- Wired into `src/utils/nav.ts`, `src/components/layout/Sidebar.tsx`, and `src/App.tsx` under tab `timesheets` (`#/timesheets`).

#### Pending / Next Steps in PowerGrip Session

1. Add `TIMEBOT_TELEGRAM_TOKEN` and `TIMEBOT_ADMIN_CHAT_IDS` to your local `.env` (and Docker Compose env if running via Compose).
2. Start Postgres + `powergrip-backend` (migration auto-runs on boot) + `powergrip-frontend`, and test `/start` + timesheet submission in Telegram and `#/timesheets` in the UI.
