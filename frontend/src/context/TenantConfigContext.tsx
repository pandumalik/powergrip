import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { usePreferences } from '@/context/PreferencesContext';
import { api } from '@/services/api';
import { applyOverrides } from '@/utils/preferences';
import { brandPalette } from '@/utils/palette';

export interface TenantConfig {
  appName: string;
  tagline: string;
  version: string;
  company: {
    name: string;
  };
  branding: {
    primaryColor: string;
    logo: string;
  };
}

export const defaultTenantConfig: TenantConfig = {
  appName: 'PowerGrip',
  tagline: 'Privileged Access & Governance',
  version: '2.0.0',
  company: {
    name: 'PowerGrip Technologies Inc.',
  },
  branding: {
    primaryColor: '#22c55e',
    logo: '',
  },
};

interface TenantConfigContextType {
  config: TenantConfig;
  sharedConfig: TenantConfig;
  saveSharedConfig: (changes: unknown) => Promise<void>;
  defaultConfig: TenantConfig;
  companyUrl: string;
  hasOwnColor: boolean;
  setOwnColor: (primaryColor: string | null) => void;
}

const TenantConfigContext = createContext<TenantConfigContextType | undefined>(undefined);

export const TenantConfigProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { preferences, updatePreferences } = usePreferences();
  const [fileConfig, setFileConfig] = useState<unknown>(null);
  const [savedConfig, setSavedConfig] = useState<unknown>(null);

  const defaultConfig = useMemo(() => applyOverrides(defaultTenantConfig, fileConfig), [fileConfig]);
  const { companyUrl } = applyOverrides({ companyUrl: '' }, fileConfig);
  const sharedConfig = useMemo(() => applyOverrides(defaultConfig, savedConfig), [defaultConfig, savedConfig]);
  const ownBranding = preferences.config?.branding;
  const config = useMemo(
    () => ({ ...sharedConfig, branding: applyOverrides(sharedConfig.branding, ownBranding) }),
    [sharedConfig, ownBranding],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetch('/app.config.json', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then(setFileConfig)
      .catch(() => {});
    api.getTenantConfig(controller.signal).then(setSavedConfig, () => {});
    return () => controller.abort();
  }, []);

  useLayoutEffect(() => {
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

  const saveSharedConfig = useCallback(
    async (changes: unknown) => {
      const { appName, tagline, company, branding } = applyOverrides(sharedConfig, changes);
      setSavedConfig(await api.saveTenantConfig({ appName, tagline, company, branding }));
    },
    [sharedConfig],
  );

  const setOwnColor = useCallback(
    (primaryColor: string | null) => updatePreferences({ config: primaryColor ? { branding: { primaryColor } } : null }),
    [updatePreferences],
  );

  const value = useMemo(
    () => ({ config, sharedConfig, saveSharedConfig, defaultConfig, companyUrl, hasOwnColor: !!ownBranding, setOwnColor }),
    [config, sharedConfig, saveSharedConfig, defaultConfig, companyUrl, ownBranding, setOwnColor],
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
