import { API_BASE, ApiError, getToken, request } from '../http';
import type { DeleteResult } from './types';

export interface TelegramProfile {
  telegramId: number;
  employeeId?: string | null;
  username?: string | null;
  fullName: string;
  isActive: boolean;
  isAdmin: boolean;
  linkedEmployeeName?: string | null;
  linkedEmployeeEmail?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TimesheetEntry {
  id: number;
  telegramId?: number | null;
  employeeId?: string | null;
  employeeName: string;
  employeeUsername?: string | null;
  workDate: string;
  clientName: string;
  activity: string;
  durationRaw: string;
  durationMinutes?: number | null;
  status: string;
  createdAt: string;
}

export interface TimesheetSummary {
  date: string;
  timezone: string;
  botEnabled: boolean;
  totalEntries: number;
  totalMinutes: number;
  activeProfiles: number;
  submittedProfiles: number;
  missingProfiles: TelegramProfile[];
}

export interface TimesheetFilterParams {
  fromDate?: string;
  toDate?: string;
  telegramId?: number;
  employeeId?: string;
  client?: string;
  status?: string;
}

export interface CreateTimesheetEntryInput {
  workDate?: string;
  clientName: string;
  activity: string;
  durationRaw: string;
  status: string;
}

export interface UpdateTelegramProfileInput {
  isActive?: boolean;
  fullName?: string;
  employeeId?: string | null;
}

function buildFilterQuery(filter: TimesheetFilterParams = {}): string {
  const params = new URLSearchParams();
  if (filter.fromDate) params.set('fromDate', filter.fromDate);
  if (filter.toDate) params.set('toDate', filter.toDate);
  if (filter.telegramId !== undefined) params.set('telegramId', String(filter.telegramId));
  if (filter.employeeId) params.set('employeeId', filter.employeeId);
  if (filter.client?.trim()) params.set('client', filter.client.trim());
  if (filter.status?.trim()) params.set('status', filter.status.trim());
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export const timesheetsApi = {
  getTimesheetSummary(date?: string, signal?: AbortSignal): Promise<TimesheetSummary> {
    const qs = date ? `?date=${encodeURIComponent(date)}` : '';
    return request<TimesheetSummary>(`/timesheets/summary${qs}`, { signal });
  },

  getTimesheetEntries(filter?: TimesheetFilterParams, signal?: AbortSignal): Promise<TimesheetEntry[]> {
    return request<TimesheetEntry[]>(`/timesheets${buildFilterQuery(filter)}`, { signal });
  },

  createTimesheetEntry(data: CreateTimesheetEntryInput): Promise<TimesheetEntry> {
    return request<TimesheetEntry>('/timesheets', { method: 'POST', json: data });
  },

  async deleteTimesheetEntry(id: number): Promise<DeleteResult> {
    try {
      await request<void>(`/timesheets/${id}`, { method: 'DELETE' });
      return { success: true };
    } catch (err) {
      if (err instanceof ApiError) {
        return { success: false, error: err.message };
      }
      throw err;
    }
  },

  getTelegramProfiles(signal?: AbortSignal): Promise<TelegramProfile[]> {
    return request<TelegramProfile[]>('/timesheets/profiles', { signal });
  },

  updateTelegramProfile(telegramId: number, data: UpdateTelegramProfileInput): Promise<TelegramProfile> {
    return request<TelegramProfile>(`/timesheets/profiles/${telegramId}`, {
      method: 'PATCH',
      json: data,
    });
  },

  triggerTimesheetBlast(kind: 'morning' | 'afternoon'): Promise<{ kind: string; sent: number; failed: number }> {
    return request(`/timesheets/actions/blast/${kind}`, { method: 'POST' });
  },

  triggerTimesheetRecap(): Promise<{ status: string; file: string; sent: number; failed: number }> {
    return request('/timesheets/actions/recap', { method: 'POST' });
  },

  async downloadTimesheetExcel(filter?: TimesheetFilterParams): Promise<void> {
    const token = getToken();
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);

    const res = await fetch(`${API_BASE}/timesheets/export.xlsx${buildFilterQuery(filter)}`, { headers });
    if (!res.ok) {
      throw new ApiError(res.status, `Failed to export Excel (HTTP ${res.status})`);
    }
    const blob = await res.blob();
    const disp = res.headers.get('Content-Disposition') || '';
    const match = disp.match(/filename="([^"]+)"/);
    const filename = match?.[1] || 'timesheet.xlsx';

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};
