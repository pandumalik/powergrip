import { request } from '../http';
import type { Department, Employee, UpdatePayload } from '@/types';
import { deleteMany, enc, toDeleteResult } from './_helpers';
import type { BulkDeleteResult, DeleteResult } from './types';

export const employeesApi = {
  getEmployees(signal?: AbortSignal): Promise<Employee[]> {
    return request<Employee[]>('/employees', { signal });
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

  getDepartments(signal?: AbortSignal): Promise<Department[]> {
    return request<Department[]>('/employees/departments', { signal });
  },
};
