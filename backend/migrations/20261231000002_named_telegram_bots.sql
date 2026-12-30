-- Bots are now a named list, and each purpose picks one of them.
DROP TABLE telegram_bots;

CREATE TABLE telegram_bots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nickname TEXT NOT NULL,
    telegram_id BIGINT NOT NULL UNIQUE, -- the bot's own Telegram ID: one poller per bot
    token JSONB NOT NULL,               -- encrypted with CREDENTIALS_ENCRYPTION_KEY
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX idx_telegram_bots_nickname ON telegram_bots (LOWER(nickname));

CREATE TABLE telegram_bot_uses (
    purpose TEXT PRIMARY KEY CHECK (purpose IN ('timesheet', 'monitoring')),
    bot_id UUID NOT NULL REFERENCES telegram_bots(id) ON DELETE RESTRICT
);
