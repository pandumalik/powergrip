import { request } from '../http';
import type { Client, UpdatePayload } from '@/types';
import { deleteMany, enc, toDeleteResult } from './_helpers';
import type { BulkDeleteResult, DeleteResult } from './types';

export const clientsApi = {
  getClients(signal?: AbortSignal): Promise<Client[]> {
    return request<Client[]>('/clients', { signal });
  },

  createClient(data: Partial<Client>): Promise<Client> {
    return request<Client>('/clients', { method: 'POST', json: data });
  },

  updateClient(id: string, data: UpdatePayload<Client>): Promise<Client> {
    return request<Client>(`/clients/${enc(id)}`, { method: 'PUT', json: data });
  },

  deleteClient(id: string): Promise<DeleteResult> {
    return toDeleteResult(() => request<void>(`/clients/${enc(id)}`, { method: 'DELETE' }));
  },

  deleteClients(ids: string[]): Promise<BulkDeleteResult> {
    return deleteMany(ids, (id) => clientsApi.deleteClient(id));
  },
};
