CREATE TABLE ssh_accounts (
    inventory_id UUID NOT NULL REFERENCES inventories(id) ON DELETE CASCADE,
    access_level access_level_enum NOT NULL,
    host VARCHAR(255) NOT NULL,
    port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
    username VARCHAR(100) NOT NULL,
    secret JSONB NOT NULL,
    host_key TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (inventory_id, access_level)
);
