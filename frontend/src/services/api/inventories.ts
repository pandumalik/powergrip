import { request } from '../http';
import type {
  AccessLevel,
  AssetScope,
  AssetType,
  CloudProvider,
  InventoryHistory,
  InventoryItem,
  SshAccount,
  UpdatePayload,
} from '@/types';
import { deleteMany, enc, toDeleteResult } from './_helpers';
import type { BulkDeleteResult, DeleteResult } from './types';

export interface DiscoveredResource {
  candidateId: string;
  name: string;
  assetTag: string;
  assetType: AssetType;
  provider: CloudProvider;
  region: string;
  zone?: string;
  primaryIp: string | null;
  specs: Record<string, any>;
  cloudMetadata: Record<string, any>;
  isDuplicate: boolean;
  duplicateReason?: string;
  existingAssetTag?: string;
  existingId?: string;
}

export interface DiscoverCloudResult {
  provider: string;
  projectId?: string | null;
  accountEmail?: string | null;
  discoveredCount: number;
  duplicateCount: number;
  resources: DiscoveredResource[];
  warnings?: string[];
}

export interface BulkImportItem {
  name: string;
  assetTag: string;
  assetScope: AssetScope;
  assetType: AssetType;
  provider: CloudProvider;
  region: string;
  primaryIp?: string | null;
  clientId?: string;
  specs?: Record<string, any>;
  cloudMetadata?: Record<string, any>;
  tags?: string[];
}

export type SaveSshAccountInput =
  | {
      host: string;
      port: number;
      username: string;
      secret: { password: string } | { privateKey: string };
    }
  | { secret: { googleCloud: null } };

export const inventoriesApi = {
  getInventories(signal?: AbortSignal): Promise<InventoryItem[]> {
    return request<InventoryItem[]>('/inventories', { signal });
  },

  createInventory(data: Partial<InventoryItem>): Promise<InventoryItem> {
    return request<InventoryItem>('/inventories', { method: 'POST', json: data });
  },

  updateInventory(id: string, data: UpdatePayload<InventoryItem>): Promise<InventoryItem> {
    return request<InventoryItem>(`/inventories/${enc(id)}`, { method: 'PUT', json: data });
  },

  deleteInventory(id: string): Promise<DeleteResult> {
    return toDeleteResult(() => request<void>(`/inventories/${enc(id)}`, { method: 'DELETE' }));
  },

  deleteInventories(ids: string[]): Promise<BulkDeleteResult> {
    return deleteMany(ids, (id) => inventoriesApi.deleteInventory(id));
  },

  discoverCloudAssets(
    provider?: CloudProvider,
    credentials?: unknown,
    credentialId?: string,
  ): Promise<DiscoverCloudResult> {
    return request<DiscoverCloudResult>('/inventories/discover-cloud', {
      method: 'POST',
      json: { provider, credentials, credentialId },
    });
  },

  bulkImportInventories(payload: {
    items: BulkImportItem[];
  }): Promise<{ importedCount: number; items: InventoryItem[] }> {
    return request('/inventories/bulk-import', { method: 'POST', json: payload });
  },

  getInventoryHistory(inventoryId: string, signal?: AbortSignal): Promise<InventoryHistory[]> {
    return request<InventoryHistory[]>(`/inventories/${enc(inventoryId)}/history`, { signal });
  },

  getSshAccounts(inventoryId: string): Promise<SshAccount[]> {
    return request<SshAccount[]>(`/inventories/${enc(inventoryId)}/ssh-accounts`);
  },

  saveSshAccount(inventoryId: string, level: AccessLevel, data: SaveSshAccountInput): Promise<SshAccount> {
    return request<SshAccount>(`/inventories/${enc(inventoryId)}/ssh-accounts/${level}`, { method: 'PUT', json: data });
  },

  deleteSshAccount(inventoryId: string, level: AccessLevel): Promise<DeleteResult> {
    return toDeleteResult(() =>
      request<void>(`/inventories/${enc(inventoryId)}/ssh-accounts/${level}`, { method: 'DELETE' }),
    );
  },
};
