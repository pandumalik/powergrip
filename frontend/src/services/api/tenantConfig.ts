import { request } from '../http';
import type { TenantConfig } from '@/context/TenantConfigContext';

export const tenantConfigApi = {
  /** What an Admin saved for everyone, or `null` when the defaults apply. */
  getTenantConfig(signal?: AbortSignal): Promise<unknown> {
    return request<unknown>('/tenant-config', { anonymous: true, signal });
  },

  saveTenantConfig(config: Omit<TenantConfig, 'version'>): Promise<unknown> {
    return request<unknown>('/tenant-config', { method: 'PUT', json: config });
  },

  resetTenantConfig(): Promise<void> {
    return request<void>('/tenant-config', { method: 'DELETE' });
  },
};
