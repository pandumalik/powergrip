import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '@/services/api';
import type { GoogleLoginPayload } from '@/services/api';
import { clearToken, getToken, setToken, setUnauthorizedHandler } from '@/services/http';
import { getRolePermissions, normalizeRole, RolePermissions } from '@/utils/permissions';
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
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>(() => (getToken() ? 'checking' : 'anonymous'));
  const [sessionKey, setSessionKey] = useState(0);

  const logout = useCallback(() => {
    clearToken();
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
    let cancelled = false;
    api
      .me()
      .then((user) => {
        if (cancelled) return;
        setCurrentUser(user);
        setStatus('authenticated');
      })
      .catch(() => {
        // A 401 already cleared the token via the unauthorized handler; for other
        // failures (backend unreachable) we fall back to the login screen.
        if (cancelled) return;
        setCurrentUser(null);
        setStatus('anonymous');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const establishSession = useCallback((res: AuthResponse): AuthUser => {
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
      logout,
    }),
    [currentUser, status, permissions, sessionKey, loginWithCredentials, loginWithGoogle, logout],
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
