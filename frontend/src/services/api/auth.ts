import { request } from '../http';
import type { AuthResponse, AuthUser } from '@/types';
import type { Preferences } from '@/utils/preferences';
import type { KeycloakConfig, SsoResult } from '@/utils/sso';

export interface AuthConfig {
  googleClientId: string | null;
  keycloak: KeycloakConfig | null;
}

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

  loginWithSso(result: SsoResult): Promise<AuthResponse> {
    return request<AuthResponse>('/auth/keycloak', { method: 'POST', anonymous: true, json: result });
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

  savePreferences(changes: Preferences): Promise<Preferences> {
    return request<Preferences>('/auth/me/preferences', { method: 'PATCH', json: changes, keepalive: true });
  },
};
