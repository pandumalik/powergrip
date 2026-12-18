import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, isAbortError } from '@/services/api';
import type { AccessGrant, Department, Employee, InventoryItem, Project } from '@/types';

export interface OrgData {
  employees: Employee[];
  departments: Department[];
  projects: Project[];
  accessGrants: AccessGrant[];
  inventories: InventoryItem[];
  isLoading: boolean;
  loadError: string | null;
  reload: () => Promise<void>;
}

/** Loads the employee directory plus the lookups used by the Org Hierarchy page. */
export function useOrgData(): OrgData {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [accessGrants, setAccessGrants] = useState<AccessGrant[]>([]);
  const [inventories, setInventories] = useState<InventoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const reload = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const reqId = ++requestIdRef.current;

    const [empsRes, deptsRes, prjsRes, grantsRes, invsRes] = await Promise.allSettled([
      api.getEmployees(controller.signal),
      api.getDepartments(controller.signal),
      api.getProjects(controller.signal),
      api.getAccessGrants(controller.signal),
      api.getInventories(controller.signal),
    ]);

    if (controller.signal.aborted || reqId !== requestIdRef.current) return;

    const errors: string[] = [];
    if (empsRes.status === 'fulfilled') setEmployees(empsRes.value);
    else if (!isAbortError(empsRes.reason)) errors.push(errorMessage(empsRes.reason, 'Failed to load employees'));

    if (deptsRes.status === 'fulfilled') setDepartments(deptsRes.value);
    else if (!isAbortError(deptsRes.reason)) errors.push(errorMessage(deptsRes.reason, 'Failed to load departments'));

    if (prjsRes.status === 'fulfilled') setProjects(prjsRes.value);
    else if (!isAbortError(prjsRes.reason)) errors.push(errorMessage(prjsRes.reason, 'Failed to load projects'));

    if (grantsRes.status === 'fulfilled') setAccessGrants(grantsRes.value);
    else if (!isAbortError(grantsRes.reason)) errors.push(errorMessage(grantsRes.reason, 'Failed to load access grants'));

    if (invsRes.status === 'fulfilled') setInventories(invsRes.value);
    else if (!isAbortError(invsRes.reason)) errors.push(errorMessage(invsRes.reason, 'Failed to load inventories'));

    setLoadError(errors.length > 0 ? errors.join(' | ') : null);
    setIsLoading(false);
  }, []);

  useEffect(() => {
    void reload();
    return () => {
      controllerRef.current?.abort();
    };
  }, [reload]);

  return { employees, departments, projects, accessGrants, inventories, isLoading, loadError, reload };
}
