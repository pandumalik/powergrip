import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '@/services/api';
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

  const reload = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [p, c, e] = await Promise.all([api.getProjects(), api.getClients(), api.getEmployees()]);
      setProjects(p);
      setClients(c);
      setEmployees(e);
    } catch (err) {
      setLoadError(errorMessage(err, 'Failed to load projects'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { projects, clients, employees, isLoading, loadError, reload };
}
