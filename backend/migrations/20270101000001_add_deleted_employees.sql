-- Deleted employees, kept for audits only. The app never shows this table.
CREATE TABLE IF NOT EXISTS deleted_employees (
    id UUID PRIMARY KEY, -- the former employees.id, still used by access_audit_logs.employee_id
    data JSONB NOT NULL, -- { employee, accessGrants, projects }
    deleted_by JSONB NOT NULL, -- { id, email }
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Audit entries outlive the employee: the ID is then found in deleted_employees.
ALTER TABLE access_audit_logs DROP CONSTRAINT IF EXISTS access_audit_logs_employee_id_fkey;
