import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/services/api';
import type { Preferences } from '@/utils/preferences';

const CACHE_KEY = 'powergrip_preferences';
const SAVE_DELAY_MS = 300;

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

/** Settings from before they were saved to the account, when each browser kept its own. */
function takeBrowserSettings(userId: string): { found: Preferences; clear: () => void } {
  const keys = ['powergrip_theme', 'powergrip_tenant_config', `powergrip_nav_order:${userId}`];
  const found: Preferences = {};
  try {
    const theme = localStorage.getItem(keys[0]);
    if (theme === 'dark' || theme === 'light' || theme === 'system') found.theme = theme;
  } catch {
    /* storage unavailable */
  }
  const config = readJson(keys[1]);
  if (config && typeof config === 'object' && !Array.isArray(config)) found.config = config as Record<string, unknown>;
  const navOrder = readJson(keys[2]);
  if (Array.isArray(navOrder)) found.navOrder = navOrder;
  return {
    found,
    clear: () => {
      try {
        keys.forEach((key) => localStorage.removeItem(key));
      } catch {
        /* storage unavailable */
      }
    },
  };
}

interface PreferencesContextType {
  preferences: Preferences;
  /** Applies at once and saves to the account shortly after. */
  updatePreferences: (patch: Preferences) => void;
  /** The last save did not reach the server; it is retried with the next change. */
  saveFailed: boolean;
}

const PreferencesContext = createContext<PreferencesContextType | undefined>(undefined);

export const PreferencesProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser, status } = useAuth();
  // The cached copy only avoids a flash of the default look while the session is restored.
  const [preferences, setPreferences] = useState<Preferences>(() =>
    status === 'checking' ? ((readJson(CACHE_KEY) as Preferences | null) ?? {}) : {},
  );
  const [saveFailed, setSaveFailed] = useState(false);
  const pendingRef = useRef<Preferences>({});
  const savingRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);
  const userIdRef = useRef<string | null>(null);

  // During render, so a new session never paints with the previous one's look.
  const userId = currentUser?.id ?? null;
  const savedPreferences = currentUser?.preferences;
  const session = savedPreferences ?? status;
  const [seenSession, setSeenSession] = useState<typeof session>(status);
  if (seenSession !== session) {
    setSeenSession(session);
    setPreferences(savedPreferences ?? {});
    setSaveFailed(false);
  }

  const flush = useCallback(async () => {
    window.clearTimeout(timerRef.current);
    const userId = userIdRef.current;
    const patch = pendingRef.current;
    // One request at a time, so an older change can never overwrite a newer one.
    if (!userId || savingRef.current || Object.keys(patch).length === 0) return;
    pendingRef.current = {};
    savingRef.current = true;
    let failed = false;
    try {
      await api.savePreferences(patch);
    } catch {
      failed = true;
    }
    savingRef.current = false;
    if (userIdRef.current === userId) {
      setSaveFailed(failed);
      if (failed) {
        pendingRef.current = { ...patch, ...pendingRef.current };
        return;
      }
    }
    void flush();
  }, []);

  const updatePreferences = useCallback(
    (patch: Preferences) => {
      setPreferences((prev) => ({ ...prev, ...patch }));
      pendingRef.current = { ...pendingRef.current, ...patch };
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [flush],
  );

  useEffect(() => {
    userIdRef.current = userId;
    pendingRef.current = {};
    if (!userId || !savedPreferences) return;

    const { found, clear } = takeBrowserSettings(userId);
    if (Object.keys(found).length === 0) return;
    if (Object.keys(savedPreferences).length > 0) {
      clear();
      return;
    }
    setPreferences(found);
    api.savePreferences(found).then(clear, () => {
      /* kept in the browser and tried again on the next visit */
    });
  }, [userId, savedPreferences]);

  useEffect(() => {
    try {
      if (status === 'authenticated') localStorage.setItem(CACHE_KEY, JSON.stringify(preferences));
      if (status === 'anonymous') localStorage.removeItem(CACHE_KEY);
    } catch {
      /* storage unavailable */
    }
  }, [preferences, status]);

  // A change made just before closing or reloading the page is still sent.
  useEffect(() => {
    const onHide = () => void flush();
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [flush]);

  const value = useMemo(
    () => ({ preferences, updatePreferences, saveFailed }),
    [preferences, updatePreferences, saveFailed],
  );
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
};

export const usePreferences = () => {
  const context = useContext(PreferencesContext);
  if (!context) {
    throw new Error('usePreferences must be used within a PreferencesProvider');
  }
  return context;
};
