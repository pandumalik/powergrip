-- Project rosters are read by the frontend as camelCase objects
-- ({employeeId, role, assignedAt, isActive}); convert entries written in snake_case.
UPDATE projects p
SET assigned_members = (
    SELECT COALESCE(jsonb_agg(
        jsonb_strip_nulls(jsonb_build_object(
            'employeeId', COALESCE(m->>'employeeId', m->>'employee_id'),
            'role', m->'role',
            'assignedAt', COALESCE(m->'assignedAt', m->'assigned_at'),
            'isActive', COALESCE(m->'isActive', m->'is_active')
        ))
    ), '[]'::jsonb)
    FROM jsonb_array_elements(p.assigned_members) m
)
WHERE p.assigned_members::text LIKE '%employee_id%'
   OR p.assigned_members::text LIKE '%assigned_at%'
   OR p.assigned_members::text LIKE '%is_active%';
