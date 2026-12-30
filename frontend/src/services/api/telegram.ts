import { request } from '../http';
import { enc } from './_helpers';

export type BotPurpose = 'timesheet' | 'monitoring';

/** A bot as an Admin sees it. The token is never sent back. */
export interface TelegramBot {
  id: string;
  nickname: string;
  username: string | null;
  error: string | null;
}

export interface TelegramBots {
  bots: TelegramBot[];
  uses: { purpose: BotPurpose; botId: string | null; connected: number }[];
  /** A token in the server environment serves every purpose without a chosen bot. */
  envFallback: boolean;
}

export interface TelegramConnection {
  purpose: BotPurpose;
  available: boolean;
  /** The connected Telegram account, or null when off. */
  account: string | null;
}

export const telegramApi = {
  getTelegramBots(signal?: AbortSignal): Promise<TelegramBots> {
    return request<TelegramBots>('/telegram/bots', { signal });
  },

  /** Adds a bot when `id` is omitted. When editing, an empty token keeps the current one. */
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

  /** Returns a personal one-time link that opens the bot in Telegram. */
  connectTelegram(purpose: BotPurpose): Promise<{ url: string; expiresAt: string }> {
    return request(`/telegram/me/${purpose}`, { method: 'POST' });
  },

  disconnectTelegram(purpose: BotPurpose): Promise<void> {
    return request<void>(`/telegram/me/${purpose}`, { method: 'DELETE' });
  },
};
