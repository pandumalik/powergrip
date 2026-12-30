import { request } from '../http';
import type { AuthResponse, AuthUser } from '@/types';
import type { Preferences } from '@/utils/preferences';

export interface AuthConfig {
  googleClientId: string | null;
}

/** `avatar`: a JPEG data URL, `null` to remove the picture, omitted to keep it. */
export interface ProfileUpdate {
  firstName: string;
  lastName: string;
  avatar?: string | null;
}

export type GoogleLoginPayload = { credential: string } | { accessToken: string };

export const authApi = {
  getAuthConfig(signal?: AbortSignal): Promise<AuthConfig> {
    return request<AuthConfig>('/auth/config', { anonymous: true, signal });
  },

  login(email: string, password: string): Promise<AuthResponse> {
    return request<AuthResponse>('/auth/login', {
      method: 'POST',
      anonymous: true,
      json: { email, password },
    });
  },

  loginWithGoogle(payload: GoogleLoginPayload): Promise<AuthResponse> {
    return request<AuthResponse>('/auth/google', {
      method: 'POST',
      anonymous: true,
      json: payload,
    });
  },

  me(signal?: AbortSignal): Promise<AuthUser> {
    return request<AuthUser>('/auth/me', { signal });
  },

  updateProfile(profile: ProfileUpdate): Promise<AuthUser> {
    return request<AuthUser>('/auth/me', { method: 'PATCH', json: profile });
  },

  /** Saves only the given settings. `keepalive` lets it finish while the page closes. */
  savePreferences(changes: Preferences): Promise<Preferences> {
    return request<Preferences>('/auth/me/preferences', { method: 'PATCH', json: changes, keepalive: true });
  },
};
