-- PulseOps: monitored servers, their services with the latest check result, and settings

CREATE TABLE IF NOT EXISTS monitor_servers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    host TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS monitor_services (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id UUID NOT NULL REFERENCES monitor_servers(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
    path TEXT NOT NULL DEFAULT '',
    https BOOLEAN NOT NULL DEFAULT FALSE,
    up BOOLEAN, -- NULL until the first check
    detail TEXT NOT NULL DEFAULT '',
    warning TEXT NOT NULL DEFAULT '',
    latency_ms INTEGER,
    checked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (server_id, port, path)
);

CREATE TABLE IF NOT EXISTS monitor_settings (
    id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id), -- single row
    interval_seconds INTEGER NOT NULL DEFAULT 30 CHECK (interval_seconds BETWEEN 5 AND 3600),
    timeout_seconds INTEGER NOT NULL DEFAULT 5 CHECK (timeout_seconds BETWEEN 1 AND 30),
    alerts_enabled BOOLEAN NOT NULL DEFAULT FALSE
);

INSERT INTO monitor_settings DEFAULT VALUES ON CONFLICT DO NOTHING;
