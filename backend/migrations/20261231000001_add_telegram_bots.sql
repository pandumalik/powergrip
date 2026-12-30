-- One row per purpose an Admin has set up: either its own bot, or the bot of another purpose.
CREATE TABLE telegram_bots (
    purpose TEXT PRIMARY KEY CHECK (purpose IN ('timesheet', 'monitoring')),
    token JSONB, -- encrypted with CREDENTIALS_ENCRYPTION_KEY
    same_as TEXT CHECK (same_as IN ('timesheet', 'monitoring') AND same_as <> purpose),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ((token IS NULL) <> (same_as IS NULL))
);

-- One-time codes carried by the personal "Open Telegram" links.
CREATE TABLE telegram_link_codes (
    employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (employee_id, purpose)
);

-- Admins and Managers who receive monitoring alerts. Timesheet users are in telegram_profiles.
CREATE TABLE telegram_alert_subscribers (
    employee_id UUID PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
    telegram_id BIGINT NOT NULL,
    account TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
