-- Company details and default brand color, shared by everyone. At most one row; none means the defaults apply.
CREATE TABLE IF NOT EXISTS tenant_config (
    id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    config JSONB NOT NULL CHECK (jsonb_typeof(config) = 'object'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
