import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '@/services/api';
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

  const reload = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [emps, depts, prjs, grants, invs] = await Promise.all([
        api.getEmployees(),
        api.getDepartments(),
        api.getProjects(),
        api.getAccessGrants(),
        api.getInventories(),
      ]);
      setEmployees(emps);
      setDepartments(depts);
      setProjects(prjs);
      setAccessGrants(grants);
      setInventories(invs);
    } catch (err) {
      setLoadError(errorMessage(err, 'Failed to load employee directory'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { employees, departments, projects, accessGrants, inventories, isLoading, loadError, reload };
}
