import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { usePreferences } from '@/context/PreferencesContext';

export type Theme = 'dark' | 'light' | 'system';

interface ThemeContextType {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  isDark: boolean;
  toggleTheme: () => void;
}

const VALID_THEMES = new Set<Theme>(['dark', 'light', 'system']);

function resolveDark(theme: Theme): boolean {
  if (theme === 'system') {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return theme === 'dark';
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { preferences, updatePreferences } = usePreferences();
  const theme = VALID_THEMES.has(preferences.theme as Theme) ? (preferences.theme as Theme) : 'dark';
  const [isDark, setIsDark] = useState<boolean>(() => resolveDark(theme));

  useEffect(() => {
    const root = document.documentElement;

    const applyTheme = () => {
      const resolvedDark = resolveDark(theme);
      setIsDark(resolvedDark);

      if (resolvedDark) {
        root.classList.add('dark');
        root.classList.remove('light');
      } else {
        root.classList.remove('dark');
        root.classList.add('light');
      }
    };

    applyTheme();

    if (theme === 'system') {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const listener = () => applyTheme();
      mediaQuery.addEventListener('change', listener);
      return () => mediaQuery.removeEventListener('change', listener);
    }
    return undefined;
  }, [theme]);

  const setTheme = useCallback((next: Theme) => updatePreferences({ theme: next }), [updatePreferences]);

  const toggleTheme = useCallback(() => {
    setTheme(isDark ? 'light' : 'dark');
  }, [isDark, setTheme]);

  const value = useMemo(
    () => ({ theme, setTheme, isDark, toggleTheme }),
    [theme, setTheme, isDark, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};
