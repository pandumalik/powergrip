-- API field names (e.g. 'managerId') whose value comes from Keycloak and is read-only in PowerGrip.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS directory_fields TEXT[] NOT NULL DEFAULT '{}';

-- Result of the latest Keycloak sync. At most one row.
CREATE TABLE IF NOT EXISTS directory_sync (
    id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    report JSONB NOT NULL,
    finished_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
