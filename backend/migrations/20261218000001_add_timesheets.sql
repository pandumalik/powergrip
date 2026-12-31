-- TimeBot: Telegram employee profiles and daily timesheet entries

CREATE TABLE IF NOT EXISTS telegram_profiles (
    telegram_id BIGINT PRIMARY KEY,
    employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
    username TEXT,
    full_name TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    is_admin BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_telegram_profiles_employee_id
    ON telegram_profiles(employee_id);

CREATE TABLE IF NOT EXISTS timesheet_entries (
    id BIGSERIAL PRIMARY KEY,
    telegram_id BIGINT REFERENCES telegram_profiles(telegram_id) ON DELETE SET NULL,
    employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
    work_date DATE NOT NULL,
    client_name TEXT NOT NULL,
    activity TEXT NOT NULL,
    duration_raw TEXT NOT NULL,
    duration_minutes INTEGER,
    status TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_timesheet_entries_work_date
    ON timesheet_entries(work_date);

CREATE INDEX IF NOT EXISTS idx_timesheet_entries_telegram_date
    ON timesheet_entries(telegram_id, work_date);

CREATE INDEX IF NOT EXISTS idx_timesheet_entries_employee_date
    ON timesheet_entries(employee_id, work_date);
