import { request } from '../http';
import { enc } from './_helpers';

export type BotPurpose = 'timesheet' | 'monitoring';

export interface TelegramBot {
  id: string;
  nickname: string;
  username: string | null;
  error: string | null;
}

export interface TelegramBots {
  bots: TelegramBot[];
  uses: { purpose: BotPurpose; botId: string | null; connected: number }[];
  envFallback: boolean;
}

export interface TelegramConnection {
  purpose: BotPurpose;
  available: boolean;
  account: string | null;
}

export const telegramApi = {
  getTelegramBots(signal?: AbortSignal): Promise<TelegramBots> {
    return request<TelegramBots>('/telegram/bots', { signal });
  },

  saveTelegramBot(data: { nickname: string; token: string }, id?: string): Promise<TelegramBots> {
    return id
      ? request<TelegramBots>(`/telegram/bots/${enc(id)}`, { method: 'PUT', json: data })
      : request<TelegramBots>('/telegram/bots', { method: 'POST', json: data });
  },

  removeTelegramBot(id: string): Promise<TelegramBots> {
    return request<TelegramBots>(`/telegram/bots/${enc(id)}`, { method: 'DELETE' });
  },

  chooseTelegramBot(purpose: BotPurpose, botId: string | null): Promise<TelegramBots> {
    return request<TelegramBots>(`/telegram/uses/${purpose}`, { method: 'PUT', json: { botId } });
  },

  getTelegramConnections(signal?: AbortSignal): Promise<TelegramConnection[]> {
    return request<TelegramConnection[]>('/telegram/me', { signal });
  },

  connectTelegram(purpose: BotPurpose): Promise<{ url: string; expiresAt: string }> {
    return request(`/telegram/me/${purpose}`, { method: 'POST' });
  },

  disconnectTelegram(purpose: BotPurpose): Promise<void> {
    return request<void>(`/telegram/me/${purpose}`, { method: 'DELETE' });
  },
};
