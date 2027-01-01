import { request } from '../http';
import type { AccessAuditLog, AccessGrant, AccessGrantType, AccessLevel, UpdatePayload } from '@/types';
import { deleteMany, enc, toDeleteResult } from './_helpers';
import type { BulkDeleteResult, DeleteResult } from './types';

export interface RequestAccessInput {
  inventoryId: string;
  projectId?: string;
  employeeId?: string;
  accessLevel: AccessLevel;
  grantType?: AccessGrantType;
  durationHours?: number;
  justification: string;
}

export type AccessGrantUpdate = Omit<
  UpdatePayload<AccessGrant>,
  'status' | 'id' | 'employee' | 'inventory' | 'project' | 'createdAt' | 'updatedAt'
>;

export const accessApi = {
  getAccessGrants(signal?: AbortSignal): Promise<AccessGrant[]> {
    return request<AccessGrant[]>('/accesses', { signal });
  },

  requestAccess(data: RequestAccessInput): Promise<AccessGrant> {
    return request<AccessGrant>('/accesses/request', { method: 'POST', json: data });
  },

  updateAccessGrant(id: string, data: AccessGrantUpdate): Promise<AccessGrant> {
    return request<AccessGrant>(`/accesses/${enc(id)}`, { method: 'PUT', json: data });
  },

  deleteAccessGrant(id: string): Promise<DeleteResult> {
    return toDeleteResult(() => request<void>(`/accesses/${enc(id)}`, { method: 'DELETE' }));
  },

  deleteAccessGrants(ids: string[]): Promise<BulkDeleteResult> {
    return deleteMany(ids, (id) => accessApi.deleteAccessGrant(id));
  },

  approveAccess(grantId: string, notes?: string): Promise<AccessGrant> {
    return request<AccessGrant>(`/accesses/${enc(grantId)}/approve`, { method: 'PATCH', json: { notes } });
  },

  rejectAccess(grantId: string, reason?: string): Promise<AccessGrant> {
    return request<AccessGrant>(`/accesses/${enc(grantId)}/reject`, { method: 'PATCH', json: { reason } });
  },

  revokeAccess(grantId: string, reason?: string): Promise<AccessGrant> {
    return request<AccessGrant>(`/accesses/${enc(grantId)}/revoke`, { method: 'PATCH', json: { reason } });
  },

  cancelAccessRequest(grantId: string, reason = 'Cancelled by requester'): Promise<AccessGrant> {
    return request<AccessGrant>(`/accesses/${enc(grantId)}/cancel`, { method: 'PATCH', json: { reason } });
  },

  getAuditLogs(signal?: AbortSignal): Promise<AccessAuditLog[]> {
    return request<AccessAuditLog[]>('/accesses/audit-logs', { signal });
  },
};
