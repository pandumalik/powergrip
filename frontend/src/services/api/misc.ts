import { ApiError, request } from '../http';
import type { MiscEntry } from '@/types';
import { enc } from './_helpers';

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

export const miscApi = {
  /** Returns the stored value, or `null` when the key does not exist (404). */
  async getMisc(key: string, signal?: AbortSignal): Promise<unknown> {
    try {
      const entry = await request<MiscEntry>(`/misc/${enc(key.toUpperCase())}`, { signal });
      return entry.value;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  },

  async updateMisc(key: string, value: unknown): Promise<unknown> {
    const entry = await request<MiscEntry>(`/misc/${enc(key.toUpperCase())}`, {
      method: 'POST',
      json: { value },
    });
    return entry.value;
  },

  async getIndustries(signal?: AbortSignal): Promise<string[]> {
    const value = await miscApi.getMisc('INDUSTRIES', signal);
    return isStringArray(value) ? value : [];
  },

  async addIndustry(industryName: string): Promise<string[]> {
    const trimmed = industryName.trim();
    if (!trimmed) return miscApi.getIndustries();
    const current = await miscApi.getIndustries();
    if (current.includes(trimmed)) return current;
    const saved = await miscApi.updateMisc('INDUSTRIES', [...current, trimmed]);
    return isStringArray(saved) ? saved : [...current, trimmed];
  },

  async deleteIndustry(industryName: string): Promise<string[]> {
    const current = await miscApi.getIndustries();
    const saved = await miscApi.updateMisc(
      'INDUSTRIES',
      current.filter((i) => i !== industryName),
    );
    return isStringArray(saved) ? saved : [];
  },
};
