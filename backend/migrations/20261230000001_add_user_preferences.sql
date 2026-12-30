-- Personal settings (theme, menu order, branding overrides). Kept out of employees.metadata,
-- which every signed-in user can read.
CREATE TABLE IF NOT EXISTS user_preferences (
    employee_id UUID PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
    preferences JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(preferences) = 'object'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
