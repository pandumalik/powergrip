-- Normalise employee roles to exactly 'Admin' / 'Manager' / 'Employee'.
-- Anything unrecognised (or missing) becomes the least-privileged role.
UPDATE employees
SET metadata = jsonb_set(
    COALESCE(metadata, '{}'::jsonb),
    '{role}',
    to_jsonb(CASE lower(COALESCE(metadata->>'role', ''))
        WHEN 'admin' THEN 'Admin'
        WHEN 'manager' THEN 'Manager'
        ELSE 'Employee'
    END)
);

-- Rebuild every hierarchy path from manager_id using a single label format:
-- the employee number with non [A-Za-z0-9_] characters replaced by '_'.
WITH RECURSIVE tree AS (
    SELECT id,
           regexp_replace(employee_number, '[^A-Za-z0-9_]', '_', 'g') AS path,
           1 AS depth
    FROM employees
    WHERE manager_id IS NULL
    UNION ALL
    SELECT e.id,
           tree.path || '.' || regexp_replace(e.employee_number, '[^A-Za-z0-9_]', '_', 'g'),
           tree.depth + 1
    FROM employees e
    JOIN tree ON e.manager_id = tree.id
    WHERE tree.depth < 64
)
UPDATE employees e
SET hierarchy_path = tree.path::ltree
FROM tree
WHERE e.id = tree.id;

-- Supports the background job that expires timed grants.
CREATE INDEX IF NOT EXISTS idx_access_grants_active_expiry
    ON access_grants (valid_until)
    WHERE status = 'ACTIVE';
