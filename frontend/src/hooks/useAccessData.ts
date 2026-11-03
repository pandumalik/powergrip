import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '@/services/api';
import type { AccessAuditLog, AccessGrant, Employee, InventoryItem } from '@/types';

export interface AccessData {
  grants: AccessGrant[];
  inventories: InventoryItem[];
  employees: Employee[];
  auditLogs: AccessAuditLog[];
  isLoading: boolean;
  loadError: string | null;
  reload: () => Promise<void>;
}

/**
 * Loads everything the Access Management page needs from the server.
 * Audit logs are Admin/Manager only, so they are skipped when `includeAuditLogs` is false.
 */
export function useAccessData(includeAuditLogs: boolean): AccessData {
  const [grants, setGrants] = useState<AccessGrant[]>([]);
  const [inventories, setInventories] = useState<InventoryItem[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [auditLogs, setAuditLogs] = useState<AccessAuditLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [g, invs, emps, logs] = await Promise.all([
        api.getAccessGrants(),
        api.getInventories(),
        api.getEmployees(),
        includeAuditLogs ? api.getAuditLogs() : Promise.resolve<AccessAuditLog[]>([]),
      ]);
      setGrants(g);
      setInventories(invs);
      setEmployees(emps);
      setAuditLogs(logs);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err, 'Failed to load access data'));
    } finally {
      setIsLoading(false);
    }
  }, [includeAuditLogs]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { grants, inventories, employees, auditLogs, isLoading, loadError, reload };
}
