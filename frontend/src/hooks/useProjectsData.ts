import { useCallback, useEffect, useRef, useState } from 'react';
import { useCachedState } from '@/hooks/useCachedState';
import { api, errorMessage, isAbortError } from '@/services/api';
import type { Employee, Project } from '@/types';

export interface ProjectsData {
  projects: Project[];
  employees: Employee[];
  isLoading: boolean;
  loadError: string | null;
  reload: () => Promise<void>;
}

/** Loads projects plus the employees shown as their team members. */
export function useProjectsData(): ProjectsData {
  const [projects, setProjects] = useCachedState<Project[]>('projects', []);
  const [employees, setEmployees] = useCachedState<Employee[]>('employees', []);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const reload = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const reqId = ++requestIdRef.current;

    const [prjsRes, empsRes] = await Promise.allSettled([
      api.getProjects(controller.signal),
      api.getEmployees(controller.signal),
    ]);

    if (controller.signal.aborted || reqId !== requestIdRef.current) return;

    const errors: string[] = [];
    if (prjsRes.status === 'fulfilled') setProjects(prjsRes.value);
    else if (!isAbortError(prjsRes.reason)) errors.push(errorMessage(prjsRes.reason, 'Failed to load projects'));

    if (empsRes.status === 'fulfilled') setEmployees(empsRes.value);
    else if (!isAbortError(empsRes.reason)) errors.push(errorMessage(empsRes.reason, 'Failed to load employees'));

    setLoadError(errors.length > 0 ? errors.join(' | ') : null);
    setIsLoading(false);
  }, []);

  useEffect(() => {
    void reload();
    return () => {
      controllerRef.current?.abort();
    };
  }, [reload]);

  return { projects, employees, isLoading, loadError, reload };
}
