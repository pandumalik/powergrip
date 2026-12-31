import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { clearCache } from '@/hooks/useCachedState';
import { api, isAbortError } from '@/services/api';
import type { GoogleLoginPayload, ProfileUpdate } from '@/services/api';
import { clearToken, getToken, setToken, setUnauthorizedHandler } from '@/services/http';
import { getRolePermissions, normalizeRole, RolePermissions } from '@/utils/permissions';
import type { SsoResult } from '@/utils/sso';
import type { AuthResponse, AuthUser } from '@/types';

/**
 * - `checking`: a stored token exists and /auth/me is in flight.
 * - `authenticated`: the server confirmed the token and returned the user.
 * - `anonymous`: no (valid) token.
 */
export type AuthStatus = 'checking' | 'authenticated' | 'anonymous';

interface AuthContextType {
  currentUser: AuthUser | null;
  status: AuthStatus;
  isAuthenticated: boolean;
  permissions: RolePermissions;
  /** Incremented on every sign-in/sign-out so session-scoped UI state can be remounted. */
  sessionKey: number;
  loginWithCredentials: (email: string, password: string) => Promise<AuthUser>;
  loginWithGoogle: (payload: GoogleLoginPayload) => Promise<AuthUser>;
  loginWithSso: (result: SsoResult) => Promise<AuthUser>;
  updateProfile: (profile: ProfileUpdate) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>(() => (getToken() ? 'checking' : 'anonymous'));
  const [sessionKey, setSessionKey] = useState(0);
  const bootControllerRef = useRef<AbortController | null>(null);

  const logout = useCallback(() => {
    bootControllerRef.current?.abort();
    clearToken();
    clearCache();
    setCurrentUser(null);
    setStatus('anonymous');
    setSessionKey((k) => k + 1);
    try {
      window.google?.accounts?.id.disableAutoSelect();
    } catch {
      /* GIS not loaded */
    }
  }, []);

  // Any 401 from an authenticated call ends the session.
  useEffect(() => {
    setUnauthorizedHandler(logout);
    return () => setUnauthorizedHandler(null);
  }, [logout]);

  // Never trust a stored user: resolve the identity from the server on load.
  useEffect(() => {
    if (!getToken()) return;
    const controller = new AbortController();
    bootControllerRef.current = controller;

    api
      .me(controller.signal)
      .then((user) => {
        if (controller.signal.aborted) return;
        setCurrentUser(user);
        setStatus('authenticated');
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        // A 401 already cleared the token via the unauthorized handler; for other
        // failures (backend unreachable) we fall back to the login screen.
        setCurrentUser(null);
        setStatus('anonymous');
      });

    return () => {
      controller.abort();
    };
  }, []);

  const establishSession = useCallback((res: AuthResponse): AuthUser => {
    bootControllerRef.current?.abort();
    clearCache();
    setToken(res.token);
    setCurrentUser(res.user);
    setStatus('authenticated');
    setSessionKey((k) => k + 1);
    return res.user;
  }, []);

  const loginWithCredentials = useCallback(
    async (email: string, password: string) => establishSession(await api.login(email, password)),
    [establishSession],
  );

  const loginWithGoogle = useCallback(
    async (payload: GoogleLoginPayload) => establishSession(await api.loginWithGoogle(payload)),
    [establishSession],
  );

  const loginWithSso = useCallback(
    async (result: SsoResult) => establishSession(await api.loginWithSso(result)),
    [establishSession],
  );

  const updateProfile = useCallback(async (profile: ProfileUpdate) => {
    const user = await api.updateProfile(profile);
    // Keep the same preferences object: a new one makes PreferencesContext drop unsaved settings.
    setCurrentUser((prev) => (prev?.id === user.id ? { ...user, preferences: prev.preferences } : prev));
  }, []);

  const permissions = useMemo(() => getRolePermissions(normalizeRole(currentUser?.role)), [currentUser?.role]);

  const value = useMemo<AuthContextType>(
    () => ({
      currentUser,
      status,
      isAuthenticated: status === 'authenticated' && currentUser !== null,
      permissions,
      sessionKey,
      loginWithCredentials,
      loginWithGoogle,
      loginWithSso,
      updateProfile,
      logout,
    }),
    [currentUser, status, permissions, sessionKey, loginWithCredentials, loginWithGoogle, loginWithSso, updateProfile, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
