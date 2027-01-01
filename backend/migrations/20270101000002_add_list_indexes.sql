CREATE INDEX idx_access_grants_inventory ON access_grants(inventory_id);
CREATE INDEX idx_access_audit_created ON access_audit_logs(created_at DESC);
CREATE INDEX idx_inventory_history_created ON inventory_history(created_at DESC);
