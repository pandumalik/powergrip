import React, { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useTheme, Theme } from '@/context/ThemeContext';
import { usePreferences } from '@/context/PreferencesContext';
import { useTenantConfig, TenantConfig } from '@/context/TenantConfigContext';
import {
  Moon,
  Sun,
  Laptop,
  Layers,
  Database,
  ShieldCheck,
  Server,
  CheckCircle2,
  Building,
  Palette,
  PanelBottom,
  FileCode,
  Download,
  Upload,
  RotateCcw,
  Send,
  Save,
  type LucideIcon,
} from 'lucide-react';
import { BrandLogo } from '@/components/layout/BrandLogo';
import { NavOrderEditor } from '@/components/layout/NavOrderEditor';
import { TelegramSettings } from '@/components/settings/TelegramSettings';
import { errorMessage } from '@/services/api';
import type { PageTab } from '@/utils/nav';
import { readLogo } from '@/utils/logo';
import { brandPalette } from '@/utils/palette';
import { Alert, Badge, Button, Card, CardBody, Field, Input, PageHeader, Tabs, Textarea, cn, type TabItem } from '@/components/ui';

type SettingsTab = 'theme' | 'menu' | 'telegram' | 'company' | 'json' | 'stack';

const TAB_ITEMS: TabItem<SettingsTab>[] = [
  { id: 'theme', label: 'Appearance', icon: Palette },
  { id: 'menu', label: 'Menu', icon: PanelBottom },
  { id: 'telegram', label: 'Telegram', icon: Send },
  { id: 'company', label: 'Company', icon: Building },
  { id: 'json', label: 'Config file', icon: FileCode },
  { id: 'stack', label: 'Services', icon: Server },
];

interface SettingsPageProps {
  navOrder: PageTab[];
  setNavOrder: (order: PageTab[]) => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({ navOrder, setNavOrder }) => {
  const { theme, setTheme } = useTheme();
  const { saveFailed } = usePreferences();
  const { config, sharedConfig, saveSharedConfig, defaultConfig, hasOwnColor, setOwnColor } = useTenantConfig();
  const canEditCompany = useAuth().permissions.canEditCompany;
  const sharedJson = JSON.stringify(sharedConfig, null, 2);

  const [activeTab, setActiveTab] = useState<SettingsTab>('theme');
  const [formData, setFormData] = useState<TenantConfig>(sharedConfig);
  const [jsonInput, setJsonInput] = useState(sharedJson);
  const [isSaving, setIsSaving] = useState(false);
  const [jsonStatus, setJsonStatus] = useState<string>('');
  const [jsonStatusTone, setJsonStatusTone] = useState<'success' | 'danger'>('success');
  const logoInputRef = React.useRef<HTMLInputElement>(null);
  const statusTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    };
  }, []);

  React.useEffect(() => {
    setFormData(sharedConfig);
    setJsonInput(JSON.stringify(sharedConfig, null, 2));
  }, [sharedConfig]);

  const themeOptions: { id: Theme; label: string; icon: LucideIcon; description: string }[] = [
    { id: 'system', label: 'System', icon: Laptop, description: 'Follow your operating system setting.' },
    { id: 'dark', label: 'Dark', icon: Moon, description: 'Dark surfaces with high contrast.' },
    { id: 'light', label: 'Light', icon: Sun, description: 'Warm bone-white surfaces.' },
  ];

  const presetBrandColors = [
    { name: 'Emerald (default)', primary: '#22c55e' },
    { name: 'Enterprise blue', primary: '#2563eb' },
    { name: 'Cyan', primary: '#06b6d4' },
    { name: 'Purple', primary: '#8b5cf6' },
    { name: 'Amber', primary: '#f59e0b' },
    { name: 'Crimson', primary: '#f43f5e' },
  ];

  // Services defined in additional/docker-compose.yml (default host ports).
  const stackServices = [
    { name: 'PostgreSQL 17', role: 'Primary database', port: '5432', icon: Database },
    { name: 'Keycloak 26', role: 'Identity provider', port: '8080', icon: ShieldCheck },
    { name: 'PowerGrip API', role: 'Backend service', port: '4000', icon: Server },
  ];

  const flashStatus = (message: string, tone: 'success' | 'danger', ms: number) => {
    setJsonStatusTone(tone);
    setJsonStatus(message);
    if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => setJsonStatus(''), ms);
  };

  const saveForEveryone = async (save: () => Promise<void>, done: string) => {
    setIsSaving(true);
    try {
      await save();
      flashStatus(done, 'success', 3000);
    } catch (err) {
      flashStatus(errorMessage(err, 'Could not save the configuration.'), 'danger', 6000);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveCompany = (e: React.FormEvent) => {
    e.preventDefault();
    void saveForEveryone(() => saveSharedConfig(formData), 'Company details saved for everyone.');
  };

  const handleResetCompany = () => {
    setFormData(defaultConfig);
    flashStatus('Defaults filled in. Save company details to apply them.', 'success', 5000);
  };

  const handleApplyColorPreset = (preset: { name?: string; primary: string }) => {
    setOwnColor(preset.primary);
    if (preset.name) {
      flashStatus(`Applied the "${preset.name}" palette.`, 'success', 2500);
    }
  };

  const handleDownloadConfig = () => {
    const blob = new Blob([sharedJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'app.config.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = () => {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(jsonInput);
    } catch {
      /* reported below */
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      flashStatus('Invalid JSON. Check the formatting and try again.', 'danger', 4000);
      return;
    }
    void saveForEveryone(() => saveSharedConfig(parsed), 'Configuration saved for everyone.');
  };

  const setCompany = (patch: Partial<TenantConfig['company']>) =>
    setFormData({ ...formData, company: { ...formData.company, ...patch } });

  const setLogo = (logo: string) => setFormData((form) => ({ ...form, branding: { ...form.branding, logo } }));

  const handlePickLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // so the same file can be picked again
    if (!file) return;
    try {
      setLogo(await readLogo(file));
    } catch {
      flashStatus('This file could not be read as an image. Try a PNG, JPG or SVG.', 'danger', 6000);
    }
  };

  const customColor = (value: string) =>
    handleApplyColorPreset({ name: 'Custom', primary: value });

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Brand color, menu and Telegram are personal and follow your account. The theme is kept in this browser. Company details are shared by everyone." />

      <Tabs label="Settings sections" items={canEditCompany ? TAB_ITEMS : TAB_ITEMS.filter((tab) => tab.id !== 'json')} value={activeTab} onChange={setActiveTab} />

      {saveFailed && (
        <Alert tone="danger">
          Your last change could not be saved to your account. It applies until you reload, and is sent again with your next
          change.
        </Alert>
      )}

      {jsonStatus && <Alert tone={jsonStatusTone}>{jsonStatus}</Alert>}

      <Card key={activeTab}>
        <CardBody>
          {activeTab === 'theme' && (
            <div className="space-y-6">
              <fieldset>
                <legend className="text-sm font-semibold text-fg mb-3">Theme</legend>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {themeOptions.map((opt) => {
                    const Icon = opt.icon;
                    const isSelected = theme === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setTheme(opt.id)}
                        className={cn(
                          'p-3.5 rounded-lg border text-left cursor-pointer transition-colors duration-150 flex sm:flex-col gap-3',
                          isSelected ? 'border-primary bg-brand-500/10' : 'border-line hover:border-line-strong hover:bg-surface-2/50',
                        )}
                      >
                        <div className="flex items-center justify-between shrink-0 sm:w-full">
                          <span
                            className={cn(
                              'w-8 h-8 rounded-lg flex items-center justify-center',
                              isSelected ? 'bg-primary text-primary-on' : 'bg-surface-2 text-fg-muted',
                            )}
                          >
                            <Icon className="w-4 h-4" aria-hidden />
                          </span>
                          {isSelected && <CheckCircle2 className="hidden sm:block w-4 h-4 text-primary-fg" aria-hidden />}
                        </div>
                        <div className="min-w-0">
                          <span className="text-sm font-medium text-fg block">{opt.label}</span>
                          <span className="text-xs text-fg-subtle block mt-0.5">{opt.description}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
              <section aria-labelledby="brand-color-heading" className="space-y-4 pt-6 border-t border-line">
                <h3 id="brand-color-heading" className="text-sm font-semibold text-fg">
                  Brand color
                </h3>
                <p className="text-sm text-fg-muted">
                  Pick a primary color for buttons, links and highlights. The two smaller colors are its neighbors on the color
                  wheel and tint the background.
                </p>

                <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3 gap-3">
                  {presetBrandColors.map((preset) => {
                    const isSelected = config.branding.primaryColor?.toLowerCase() === preset.primary.toLowerCase();
                    const { secondary, accent } = brandPalette(preset.primary);
                    return (
                      <button
                        key={preset.name}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleApplyColorPreset(preset)}
                        className={cn(
                          'p-3 rounded-lg border text-left cursor-pointer transition-colors duration-150 min-w-0',
                          isSelected ? 'border-primary bg-brand-500/10' : 'border-line hover:border-line-strong hover:bg-surface-2/50',
                        )}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-1.5" aria-hidden>
                            <span className="w-5 h-5 rounded-full border border-line" style={{ backgroundColor: preset.primary }} />
                            <span className="w-4 h-4 rounded-full border border-line" style={{ backgroundColor: `rgb(${secondary})` }} />
                            <span className="w-3 h-3 rounded-full border border-line" style={{ backgroundColor: `rgb(${accent})` }} />
                          </div>
                          {isSelected && <CheckCircle2 className="w-4 h-4 text-primary-fg" aria-hidden />}
                        </div>
                        <span className="text-sm font-medium text-fg block truncate">{preset.name}</span>
                        <span className="text-xs font-mono text-fg-subtle">{preset.primary}</span>
                      </button>
                    );
                  })}
                </div>

                <Field label="Custom primary color" hint="Hex value, e.g. #22c55e">
                  {({ id, describedBy }) => (
                    <div className="flex items-center gap-3">
                      <input
                        type="color"
                        aria-label="Pick a primary color"
                        value={config.branding.primaryColor || '#22c55e'}
                        onChange={(e) => customColor(e.target.value)}
                        className="w-10 h-10 sm:w-9 sm:h-9 p-0.5 rounded-lg border border-line-strong bg-surface cursor-pointer shrink-0"
                      />
                      <Input
                        id={id}
                        aria-describedby={describedBy}
                        value={config.branding.primaryColor || '#22c55e'}
                        onChange={(e) => customColor(e.target.value)}
                        placeholder="#22c55e"
                        spellCheck={false}
                        className="font-mono"
                      />
                    </div>
                  )}
                </Field>
                {hasOwnColor && (
                  <Button variant="ghost" icon={RotateCcw} onClick={() => setOwnColor(null)}>
                    Use the company color
                  </Button>
                )}
              </section>
            </div>
          )}

          {activeTab === 'menu' && <NavOrderEditor order={navOrder} onChange={setNavOrder} />}

          {activeTab === 'telegram' && <TelegramSettings />}

          {activeTab === 'company' && (
            <form onSubmit={handleSaveCompany} className="space-y-4">
              <p className="text-sm text-fg-muted">
                {canEditCompany ? 'Changes apply to everyone.' : 'Only an Admin can change these details.'}
              </p>
              <div className="flex items-center gap-4">
                <BrandLogo logo={formData.branding.logo} className="w-16 h-16 border border-line">
                  <span className="w-16 h-16 rounded-lg bg-primary text-primary-on flex items-center justify-center shrink-0">
                    <Layers className="w-8 h-8" aria-hidden />
                  </span>
                </BrandLogo>
                <div className="min-w-0 space-y-2">
                  <p className="text-xs font-medium text-fg-muted">Logo</p>
                  {canEditCompany && (
                    <>
                      <input ref={logoInputRef} type="file" accept="image/*" hidden onChange={handlePickLogo} />
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" icon={Upload} onClick={() => logoInputRef.current?.click()}>
                          {formData.branding.logo ? 'Change logo' : 'Upload logo'}
                        </Button>
                        {formData.branding.logo && (
                          <Button size="sm" variant="ghost" onClick={() => setLogo('')}>
                            Remove logo
                          </Button>
                        )}
                      </div>
                      <p className="text-xs text-fg-subtle">Shown on white, on the sign-in page and in the menu. Square works best.</p>
                    </>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Application name" required={canEditCompany}>
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      required
                      maxLength={100}
                      disabled={!canEditCompany}
                      value={formData.appName}
                      onChange={(e) => setFormData({ ...formData, appName: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Tagline" required={canEditCompany}>
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      required
                      maxLength={100}
                      disabled={!canEditCompany}
                      value={formData.tagline}
                      onChange={(e) => setFormData({ ...formData, tagline: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Company legal name" required={canEditCompany}>
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      required
                      maxLength={100}
                      disabled={!canEditCompany}
                      autoComplete="organization"
                      value={formData.company.name}
                      onChange={(e) => setCompany({ name: e.target.value })}
                    />
                  )}
                </Field>
              </div>

              {canEditCompany && (
                <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-4 border-t border-line">
                  <Button variant="ghost" icon={RotateCcw} disabled={isSaving} onClick={handleResetCompany}>
                    Reset to defaults
                  </Button>
                  <Button type="submit" variant="primary" icon={Save} loading={isSaving}>
                    Save company details
                  </Button>
                </div>
              )}
            </form>
          )}

          {activeTab === 'json' && canEditCompany && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <p className="text-sm text-fg-muted">
                  Deployable configuration file (<code className="font-mono text-fg">app.config.json</code>) for this
                  installation. Applying it changes the name, company, logo and default color for everyone.
                </p>
                <Button size="sm" icon={Download} onClick={handleDownloadConfig} className="self-start sm:self-auto">
                  Download
                </Button>
              </div>

              <Field label="Configuration JSON">
                {({ id, describedBy }) => (
                  <Textarea
                    id={id}
                    aria-describedby={describedBy}
                    rows={12}
                    spellCheck={false}
                    value={jsonInput}
                    onChange={(e) => setJsonInput(e.target.value)}
                    className="font-mono text-xs leading-relaxed"
                  />
                )}
              </Field>

              <div className="flex justify-end">
                <Button variant="primary" icon={Upload} loading={isSaving} onClick={handleImportJson} className="w-full sm:w-auto">
                  Apply and save JSON
                </Button>
              </div>
            </div>
          )}

          {activeTab === 'stack' && (
            <div className="space-y-3">
              <p className="text-sm text-fg-muted">
                Services defined in <code className="font-mono text-fg">docker-compose.yml</code> and their default ports.
                Health is not checked from here.
              </p>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {stackServices.map((svc) => {
                  const Icon = svc.icon;
                  return (
                    <li key={svc.name} className="p-3 rounded-lg border border-line flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-surface-2 flex items-center justify-center shrink-0">
                        <Icon className="w-4 h-4 text-fg-muted" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-fg truncate">{svc.name}</p>
                        <p className="text-xs text-fg-subtle truncate">{svc.role}</p>
                      </div>
                      <Badge mono>:{svc.port}</Badge>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </CardBody>
      </Card>

      <p className="text-xs text-fg-subtle">
        {config.appName} v{config.version} · {config.company.name}
      </p>
    </div>
  );
};
