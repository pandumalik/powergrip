import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { usePreferences } from '@/context/PreferencesContext';
import { applyOverrides, mergeOverrides } from '@/utils/preferences';
import { brandPalette } from '@/utils/palette';

export interface TenantConfig {
  appName: string;
  tagline: string;
  version: string;
  company: {
    name: string;
    legalEntity: string;
    supportEmail: string;
    contactPhone: string;
    location: string;
    headquarters: string;
    website: string;
  };
  branding: {
    logoText: string;
    primaryColor: string; // e.g. '#22c55e'; every other brand color is derived from it
  };
  footer: {
    securityBadge: string;
    complianceText: string;
  };
}

export const defaultTenantConfig: TenantConfig = {
  appName: 'PowerGrip',
  tagline: 'Privileged Access & Governance',
  version: '2.0.0',
  company: {
    name: 'PowerGrip Technologies Inc.',
    legalEntity: 'PowerGrip Global Corp.',
    supportEmail: 'ops@powergrip.internal',
    contactPhone: '+1 (800) 555-GRIP',
    location: 'Jakarta & Singapore',
    headquarters: 'Jakarta Selatan, Indonesia',
    website: 'https://powergrip.io',
  },
  branding: {
    logoText: 'PowerGrip',
    primaryColor: '#22c55e',
  },
  footer: {
    securityBadge: 'PAM Zero-Trust Architecture',
    complianceText: 'Postgres 17 • Keycloak 26 • Vault CA',
  },
};

type ConfigChanges = { [K in keyof TenantConfig]?: Partial<TenantConfig[K]> };

interface TenantConfigContextType {
  config: TenantConfig;
  /** Saves the given values to the user's account; everything else keeps following the defaults. */
  updateConfig: (changes: ConfigChanges) => void;
  resetConfig: () => void;
  exportConfigJson: () => string;
  importConfigJson: (jsonString: string) => boolean;
}

const TenantConfigContext = createContext<TenantConfigContextType | undefined>(undefined);

export const TenantConfigProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { preferences, updatePreferences } = usePreferences();
  const [fileConfig, setFileConfig] = useState<unknown>(null);

  // Built-in defaults, then this installation's /app.config.json, then the user's own changes.
  const config = useMemo(
    () => applyOverrides(applyOverrides(defaultTenantConfig, fileConfig), preferences.config),
    [fileConfig, preferences.config],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetch('/app.config.json', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then(setFileConfig)
      .catch(() => {
        // Use default configuration
      });
    return () => controller.abort();
  }, []);

  // Inject dynamic CSS variables for brand colors into document root
  useEffect(() => {
    const root = document.documentElement;
    const palette = brandPalette(config.branding.primaryColor);
    root.style.setProperty('--color-brand-500', palette.primary);
    root.style.setProperty('--brand-secondary', palette.secondary);
    root.style.setProperty('--brand-accent', palette.accent);
    root.style.setProperty('--primary-hover', palette.hover);
    root.style.setProperty('--on-primary', palette.onPrimary);
    root.style.setProperty('--brand-text-on-light', palette.textOnLight);
    root.style.setProperty('--brand-text-on-dark', palette.textOnDark);
  }, [config.branding.primaryColor]);

  const updateConfig = useCallback(
    (changes: ConfigChanges) => updatePreferences({ config: mergeOverrides(preferences.config ?? {}, changes) }),
    [preferences.config, updatePreferences],
  );

  const resetConfig = useCallback(() => updatePreferences({ config: null }), [updatePreferences]);

  const exportConfigJson = useCallback(() => JSON.stringify(config, null, 2), [config]);

  const importConfigJson = useCallback(
    (jsonString: string): boolean => {
      try {
        const parsed: unknown = JSON.parse(jsonString);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
        updateConfig(parsed as ConfigChanges);
        return true;
      } catch {
        return false;
      }
    },
    [updateConfig],
  );

  const value = useMemo(
    () => ({ config, updateConfig, resetConfig, exportConfigJson, importConfigJson }),
    [config, updateConfig, resetConfig, exportConfigJson, importConfigJson],
  );

  return <TenantConfigContext.Provider value={value}>{children}</TenantConfigContext.Provider>;
};

export const useTenantConfig = () => {
  const context = useContext(TenantConfigContext);
  if (!context) {
    throw new Error('useTenantConfig must be used within a TenantConfigProvider');
  }
  return context;
};
