import { request } from '../http';
import type { AccessAuditLog, AccessGrant, AccessGrantType, AccessLevel, UpdatePayload } from '@/types';
import { deleteMany, enc, toDeleteResult } from './_helpers';
import type { BulkDeleteResult, DeleteResult } from './types';

export interface RequestAccessInput {
  /** Real inventory id or asset tag (404 otherwise). */
  inventoryId: string;
  projectId?: string;
  /** Defaults to the caller server-side. Employees may only request for themselves (403). */
  employeeId?: string;
  accessLevel: AccessLevel;
  grantType?: AccessGrantType;
  durationHours?: number;
  justification: string;
}

/** Fields editable through PUT /accesses/:id (Admin only). Status changes go through approve/reject/revoke/cancel. */
export type AccessGrantUpdate = Omit<
  UpdatePayload<AccessGrant>,
  'status' | 'id' | 'employee' | 'inventory' | 'project' | 'createdAt' | 'updatedAt'
>;

export const accessApi = {
  /** Employees receive only their own grants. */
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

  /** Admin/Manager see all; Employees receive their own entries. */
  getAuditLogs(signal?: AbortSignal): Promise<AccessAuditLog[]> {
    return request<AccessAuditLog[]>('/accesses/audit-logs', { signal });
  },
};
