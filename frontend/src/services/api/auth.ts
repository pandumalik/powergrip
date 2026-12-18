import { request } from '../http';
import type { AuthResponse, AuthUser } from '@/types';

export interface AuthConfig {
  googleClientId: string | null;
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
};
