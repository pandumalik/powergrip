import { request } from '../http';
import type { Department, Employee, UpdatePayload } from '@/types';
import { deleteMany, enc, toDeleteResult } from './_helpers';
import type { BulkDeleteResult, DeleteResult } from './types';

export interface DirectorySync {
  enabled: boolean;
  finishedAt: string | null;
  report: {
    created: number;
    updated: number;
    unchanged: number;
    offboarded: number;
    noManager: string[];
    issues: string[];
    /** Set when the whole run failed. */
    error: string | null;
  } | null;
}

export const employeesApi = {
  /** Current staff only. */
  getEmployees(signal?: AbortSignal): Promise<Employee[]> {
    return request<Employee[]>('/employees', { signal });
  },

  /** People who left: terminated or resigned. */
  getArchivedEmployees(signal?: AbortSignal): Promise<Employee[]> {
    return request<Employee[]>('/employees?archived=true', { signal });
  },

  /** Changing `managerId` recomputes the hierarchy server-side (400 if it would create a cycle). */
  updateEmployee(id: string, data: UpdatePayload<Employee>): Promise<Employee> {
    return request<Employee>(`/employees/${enc(id)}`, { method: 'PUT', json: data });
  },

  /** Also revokes the employee's active grants and cancels pending ones. */
  offboardEmployee(id: string, exitDate?: string): Promise<Employee> {
    return request<Employee>(`/employees/${enc(id)}/offboard`, { method: 'PATCH', json: { exitDate } });
  },

  deleteEmployee(id: string): Promise<DeleteResult> {
    return toDeleteResult(() => request<void>(`/employees/${enc(id)}`, { method: 'DELETE' }));
  },

  deleteEmployees(ids: string[]): Promise<BulkDeleteResult> {
    return deleteMany(ids, (id) => employeesApi.deleteEmployee(id));
  },

  getDirectorySync(signal?: AbortSignal): Promise<DirectorySync> {
    return request<DirectorySync>('/employees/directory-sync', { signal });
  },

  /** Imports people and reporting lines from Keycloak and returns the new status. */
  runDirectorySync(): Promise<DirectorySync> {
    return request<DirectorySync>('/employees/directory-sync', { method: 'POST' });
  },

  getDepartments(signal?: AbortSignal): Promise<Department[]> {
    return request<Department[]>('/employees/departments', { signal });
  },
};
