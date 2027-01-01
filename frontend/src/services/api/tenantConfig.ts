import { request } from '../http';
import type { TenantConfig } from '@/context/TenantConfigContext';

export const tenantConfigApi = {
  getTenantConfig(signal?: AbortSignal): Promise<unknown> {
    return request<unknown>('/tenant-config', { anonymous: true, signal });
  },

  saveTenantConfig(config: Omit<TenantConfig, 'version'>): Promise<unknown> {
    return request<unknown>('/tenant-config', { method: 'PUT', json: config });
  },
};
