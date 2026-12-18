import { request } from '../http';
import type { CloudCredential, CloudProvider, ReScanSummaryResult, UpdatePayload } from '@/types';
import { enc, toDeleteResult } from './_helpers';
import type { DeleteResult } from './types';

// All endpoints here are Admin/Manager only: the backend answers 403 for Employees.

export interface CreateCloudCredentialInput {
  name?: string;
  provider?: CloudProvider;
  keyBlob: unknown;
  clientId?: string;
  autoScanInterval?: string;
  isActive?: boolean;
}

export interface GcpLocalProject {
  projectId: string;
  name: string;
  projectNumber?: string;
}

export interface GcpLocalSyncResult {
  status: string;
  account: string;
  syncedProjectsCount: number;
  totalAssetsIngested: number;
  details: Array<{ projectId: string; discoveredCount: number }>;
}

export const cloudCredentialsApi = {
  getCloudCredentials(signal?: AbortSignal): Promise<CloudCredential[]> {
    return request<CloudCredential[]>('/cloud-credentials', { signal });
  },

  createCloudCredential(data: CreateCloudCredentialInput): Promise<CloudCredential> {
    return request<CloudCredential>('/cloud-credentials', { method: 'POST', json: data });
  },

  batchImportCloudCredentials(
    items: CreateCloudCredentialInput[],
  ): Promise<{ importedCount: number; credentials: CloudCredential[] }> {
    return request('/cloud-credentials/batch', { method: 'POST', json: { items } });
  },

  updateCloudCredential(id: string, data: UpdatePayload<CloudCredential>): Promise<CloudCredential> {
    return request<CloudCredential>(`/cloud-credentials/${enc(id)}`, { method: 'PUT', json: data });
  },

  deleteCloudCredential(id: string): Promise<DeleteResult> {
    return toDeleteResult(() => request<void>(`/cloud-credentials/${enc(id)}`, { method: 'DELETE' }));
  },

  /** Real GCP discovery; can take 10-30 s. */
  scanCloudCredential(id: string): Promise<ReScanSummaryResult> {
    return request<ReScanSummaryResult>(`/cloud-credentials/${enc(id)}/scan`, { method: 'POST' });
  },

  scanAllCloudCredentials(): Promise<ReScanSummaryResult[]> {
    return request<ReScanSummaryResult[]>('/cloud-credentials/scan-all', { method: 'POST' });
  },

  getGcpLocalProjects(signal?: AbortSignal): Promise<GcpLocalProject[]> {
    return request<GcpLocalProject[]>('/cloud-credentials/gcp-local/projects', { signal });
  },

  syncGcpLocalResources(projectIds?: string[]): Promise<GcpLocalSyncResult> {
    return request<GcpLocalSyncResult>('/cloud-credentials/gcp-local/sync', {
      method: 'POST',
      json: { project_ids: projectIds },
    });
  },
};
