import { request } from '../http';
import { enc, toDeleteResult } from './_helpers';
import type { DeleteResult } from './types';

export interface MonitorService {
  id: string;
  serverId: string;
  name: string;
  port: number;
  /** Empty: TCP check only. */
  path: string;
  https: boolean;
  /** null until the first check. */
  up: boolean | null;
  detail: string;
  warning: string;
  latencyMs: number | null;
  checkedAt: string | null;
}

export interface MonitorServer {
  id: string;
  name: string;
  host: string;
  services: MonitorService[];
}

export interface MonitorSettings {
  intervalSeconds: number;
  timeoutSeconds: number;
  alertsEnabled: boolean;
}

export interface MonitorState {
  servers: MonitorServer[];
  settings: MonitorSettings;
  alertsAvailable: boolean;
}

export type MonitorServerInput = Pick<MonitorServer, 'name' | 'host'>;
export type MonitorServiceInput = Pick<MonitorService, 'name' | 'port' | 'path' | 'https'>;

/** Every change returns the full state, so the page never needs a second request. */
export const monitoringApi = {
  getMonitoring(signal?: AbortSignal): Promise<MonitorState> {
    return request<MonitorState>('/monitoring', { signal });
  },

  checkMonitoring(): Promise<MonitorState> {
    return request<MonitorState>('/monitoring/check', { method: 'POST' });
  },

  updateMonitorSettings(data: MonitorSettings): Promise<MonitorState> {
    return request<MonitorState>('/monitoring/settings', { method: 'PUT', json: data });
  },

  /** Creates a server when `id` is omitted. */
  saveMonitorServer(data: MonitorServerInput, id?: string): Promise<MonitorState> {
    return id
      ? request<MonitorState>(`/monitoring/servers/${enc(id)}`, { method: 'PUT', json: data })
      : request<MonitorState>('/monitoring/servers', { method: 'POST', json: data });
  },

  deleteMonitorServer(id: string): Promise<DeleteResult> {
    return toDeleteResult(() => request<void>(`/monitoring/servers/${enc(id)}`, { method: 'DELETE' }));
  },

  addMonitorService(serverId: string, data: MonitorServiceInput): Promise<MonitorState> {
    return request<MonitorState>(`/monitoring/servers/${enc(serverId)}/services`, { method: 'POST', json: data });
  },

  updateMonitorService(id: string, data: MonitorServiceInput): Promise<MonitorState> {
    return request<MonitorState>(`/monitoring/services/${enc(id)}`, { method: 'PUT', json: data });
  },

  deleteMonitorService(id: string): Promise<DeleteResult> {
    return toDeleteResult(() => request<void>(`/monitoring/services/${enc(id)}`, { method: 'DELETE' }));
  },
};
