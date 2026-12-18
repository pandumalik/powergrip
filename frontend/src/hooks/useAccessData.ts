import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, isAbortError } from '@/services/api';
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
 * Cancels superseded or unmounted fetches via AbortController.
 */
export function useAccessData(includeAuditLogs: boolean): AccessData {
  const [grants, setGrants] = useState<AccessGrant[]>([]);
  const [inventories, setInventories] = useState<InventoryItem[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [auditLogs, setAuditLogs] = useState<AccessAuditLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const reload = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const reqId = ++requestIdRef.current;

    const results = await Promise.allSettled([
      api.getAccessGrants(controller.signal),
      api.getInventories(controller.signal),
      api.getEmployees(controller.signal),
      includeAuditLogs ? api.getAuditLogs(controller.signal) : Promise.resolve<AccessAuditLog[]>([]),
    ]);

    if (controller.signal.aborted || reqId !== requestIdRef.current) return;

    const [grantsRes, invsRes, empsRes, logsRes] = results;
    const errors: string[] = [];

    if (grantsRes.status === 'fulfilled') setGrants(grantsRes.value);
    else if (!isAbortError(grantsRes.reason)) errors.push(errorMessage(grantsRes.reason, 'Failed to load access grants'));

    if (invsRes.status === 'fulfilled') setInventories(invsRes.value);
    else if (!isAbortError(invsRes.reason)) errors.push(errorMessage(invsRes.reason, 'Failed to load inventories'));

    if (empsRes.status === 'fulfilled') setEmployees(empsRes.value);
    else if (!isAbortError(empsRes.reason)) errors.push(errorMessage(empsRes.reason, 'Failed to load employees'));

    if (logsRes.status === 'fulfilled') setAuditLogs(logsRes.value);
    else if (!isAbortError(logsRes.reason)) errors.push(errorMessage(logsRes.reason, 'Failed to load audit logs'));

    setLoadError(errors.length > 0 ? errors.join(' | ') : null);
    setIsLoading(false);
  }, [includeAuditLogs]);

  useEffect(() => {
    void reload();
    return () => {
      controllerRef.current?.abort();
    };
  }, [reload]);

  return { grants, inventories, employees, auditLogs, isLoading, loadError, reload };
}
