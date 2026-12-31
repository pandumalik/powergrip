import { authApi } from './auth';
import { clientsApi } from './clients';
import { projectsApi } from './projects';
import { inventoriesApi } from './inventories';
import { cloudCredentialsApi } from './cloudCredentials';
import { accessApi } from './access';
import { employeesApi } from './employees';
import { timesheetsApi } from './timesheets';
import { monitoringApi } from './monitoring';
import { telegramApi } from './telegram';
import { miscApi } from './misc';
import { tenantConfigApi } from './tenantConfig';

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
  ...timesheetsApi,
  ...monitoringApi,
  ...telegramApi,
  ...miscApi,
  ...tenantConfigApi,
};

export type { DeleteResult, BulkDeleteResult } from './types';
export type { AuthConfig, GoogleLoginPayload, ProfileUpdate } from './auth';
export type { DirectorySync } from './employees';
export type { DiscoveredResource, DiscoverCloudResult, BulkImportItem } from './inventories';
export type { CreateCloudCredentialInput, GcpLocalProject, GcpLocalSyncResult } from './cloudCredentials';
export type { RequestAccessInput, AccessGrantUpdate } from './access';
export type {
  TelegramProfile,
  TimesheetEntry,
  TimesheetSummary,
  TimesheetFilterParams,
  CreateTimesheetEntryInput,
} from './timesheets';
export type { MonitorServer, MonitorService, MonitorSettings, MonitorState } from './monitoring';
export type { BotPurpose, TelegramBot, TelegramBots, TelegramConnection } from './telegram';
export { ApiError, errorMessage, isAbortError } from '../http';
