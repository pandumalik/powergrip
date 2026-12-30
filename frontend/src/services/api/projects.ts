import { request } from '../http';
import type { Project, UpdatePayload } from '@/types';
import { deleteMany, enc, toDeleteResult } from './_helpers';
import type { BulkDeleteResult, DeleteResult } from './types';

export const projectsApi = {
  getProjects(signal?: AbortSignal): Promise<Project[]> {
    return request<Project[]>('/projects', { signal });
  },

  /** `clientId` is required by the backend (400 otherwise). */
  createProject(data: Partial<Project> & { clientId: string }): Promise<Project> {
    return request<Project>('/projects', { method: 'POST', json: data });
  },

  updateProject(id: string, data: UpdatePayload<Project>): Promise<Project> {
    return request<Project>(`/projects/${enc(id)}`, { method: 'PUT', json: data });
  },

  deleteProject(id: string): Promise<DeleteResult> {
    return toDeleteResult(() => request<void>(`/projects/${enc(id)}`, { method: 'DELETE' }));
  },

  deleteProjects(ids: string[]): Promise<BulkDeleteResult> {
    return deleteMany(ids, (id) => projectsApi.deleteProject(id));
  },
};
