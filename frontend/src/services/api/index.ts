import { authApi } from './auth';
import { clientsApi } from './clients';
import { projectsApi } from './projects';
import { inventoriesApi } from './inventories';
import { cloudCredentialsApi } from './cloudCredentials';
import { accessApi } from './access';
import { employeesApi } from './employees';
import { miscApi } from './misc';

/**
 * Stateless API facade. Every call hits the backend: there is no cache and no
 * local fallback. Failures throw `ApiError` (see services/http.ts), except the
 * `delete*` helpers, which report server refusals as a `DeleteResult`.
 */
export const api = {
  ...authApi,
  ...clientsApi,
  ...projectsApi,
  ...inventoriesApi,
  ...cloudCredentialsApi,
  ...accessApi,
  ...employeesApi,
  ...miscApi,
};

export type { DeleteResult, BulkDeleteResult } from './types';
export type { AuthConfig, GoogleLoginPayload } from './auth';
export type { DiscoveredResource, DiscoverCloudResult, BulkImportItem } from './inventories';
export type { CreateCloudCredentialInput, GcpLocalProject, GcpLocalSyncResult } from './cloudCredentials';
export type { RequestAccessInput, AccessGrantUpdate } from './access';
export { ApiError, errorMessage } from '../http';
