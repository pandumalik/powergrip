import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, isAbortError } from '@/services/api';
import type { Client, Employee, Project } from '@/types';

export interface ProjectsData {
  projects: Project[];
  clients: Client[];
  employees: Employee[];
  isLoading: boolean;
  loadError: string | null;
  reload: () => Promise<void>;
}

/** Loads projects plus the client and employee lookups used by the Projects page. */
export function useProjectsData(): ProjectsData {
  const [projects, setProjects] = useState<Project[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const reload = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const reqId = ++requestIdRef.current;

    const [prjsRes, clientsRes, empsRes] = await Promise.allSettled([
      api.getProjects(controller.signal),
      api.getClients(controller.signal),
      api.getEmployees(controller.signal),
    ]);

    if (controller.signal.aborted || reqId !== requestIdRef.current) return;

    const errors: string[] = [];
    if (prjsRes.status === 'fulfilled') setProjects(prjsRes.value);
    else if (!isAbortError(prjsRes.reason)) errors.push(errorMessage(prjsRes.reason, 'Failed to load projects'));

    if (clientsRes.status === 'fulfilled') setClients(clientsRes.value);
    else if (!isAbortError(clientsRes.reason)) errors.push(errorMessage(clientsRes.reason, 'Failed to load clients'));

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

  return { projects, clients, employees, isLoading, loadError, reload };
}
