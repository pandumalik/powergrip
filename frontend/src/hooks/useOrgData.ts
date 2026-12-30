import { useCallback, useEffect, useRef, useState } from 'react';
import { useCachedState } from '@/hooks/useCachedState';
import { api, errorMessage, isAbortError } from '@/services/api';
import type { Department, Employee } from '@/types';

export interface OrgData {
  employees: Employee[];
  departments: Department[];
  isLoading: boolean;
  loadError: string | null;
  reload: () => Promise<void>;
}

/** Loads the employee directory and the departments shown on the Org Hierarchy page. */
export function useOrgData(): OrgData {
  const [employees, setEmployees] = useCachedState<Employee[]>('employees', []);
  const [departments, setDepartments] = useCachedState<Department[]>('departments', []);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const reload = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const reqId = ++requestIdRef.current;

    const [empsRes, deptsRes] = await Promise.allSettled([
      api.getEmployees(controller.signal),
      api.getDepartments(controller.signal),
    ]);

    if (controller.signal.aborted || reqId !== requestIdRef.current) return;

    const errors: string[] = [];
    if (empsRes.status === 'fulfilled') setEmployees(empsRes.value);
    else if (!isAbortError(empsRes.reason)) errors.push(errorMessage(empsRes.reason, 'Failed to load employees'));

    if (deptsRes.status === 'fulfilled') setDepartments(deptsRes.value);
    else if (!isAbortError(deptsRes.reason)) errors.push(errorMessage(deptsRes.reason, 'Failed to load departments'));

    setLoadError(errors.length > 0 ? errors.join(' | ') : null);
    setIsLoading(false);
  }, []);

  useEffect(() => {
    void reload();
    return () => {
      controllerRef.current?.abort();
    };
  }, [reload]);

  return { employees, departments, isLoading, loadError, reload };
}
