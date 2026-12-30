import React, { useState } from 'react';
import { useTheme, Theme } from '@/context/ThemeContext';
import { usePreferences } from '@/context/PreferencesContext';
import { useTenantConfig, TenantConfig } from '@/context/TenantConfigContext';
import {
  Moon,
  Sun,
  Laptop,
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
import { NavOrderEditor } from '@/components/layout/NavOrderEditor';
import { TelegramSettings } from '@/components/settings/TelegramSettings';
import type { PageTab } from '@/utils/nav';
import { brandPalette } from '@/utils/palette';
import { Alert, Badge, Button, Card, CardBody, Field, Input, PageHeader, Tabs, Textarea, cn, type TabItem } from '@/components/ui';

type SettingsTab = 'theme' | 'menu' | 'telegram' | 'company' | 'colors' | 'json' | 'stack';

const TAB_ITEMS: TabItem<SettingsTab>[] = [
  { id: 'theme', label: 'Appearance', icon: Sun },
  { id: 'menu', label: 'Menu', icon: PanelBottom },
  { id: 'telegram', label: 'Telegram', icon: Send },
  { id: 'company', label: 'Company', icon: Building },
  { id: 'colors', label: 'Brand colors', icon: Palette },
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
  const { config, updateConfig, resetConfig, exportConfigJson, importConfigJson } =
    useTenantConfig();

  const [activeTab, setActiveTab] = useState<SettingsTab>('theme');
  const [formData, setFormData] = useState<TenantConfig>({ ...config });
  const [jsonInput, setJsonInput] = useState(exportConfigJson());
  const [jsonStatus, setJsonStatus] = useState<string>('');
  const [jsonStatusTone, setJsonStatusTone] = useState<'success' | 'danger'>('success');
  const statusTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    };
  }, []);

  React.useEffect(() => {
    setFormData({ ...config });
    setJsonInput(exportConfigJson());
  }, [config, exportConfigJson]);

  const themeOptions: { id: Theme; label: string; icon: LucideIcon; description: string }[] = [
    { id: 'dark', label: 'Dark', icon: Moon, description: 'Dark surfaces with high contrast.' },
    { id: 'light', label: 'Light', icon: Sun, description: 'Warm bone-white surfaces.' },
    { id: 'system', label: 'System', icon: Laptop, description: 'Follow your operating system setting.' },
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

  const handleSaveCompany = (e: React.FormEvent) => {
    e.preventDefault();
    updateConfig({ appName: formData.appName, tagline: formData.tagline, company: formData.company });
    flashStatus('Company details applied.', 'success', 3000);
  };

  const handleApplyColorPreset = (preset: { name?: string; primary: string }) => {
    updateConfig({ branding: { primaryColor: preset.primary } });
    if (preset.name) {
      flashStatus(`Applied the "${preset.name}" palette.`, 'success', 2500);
    }
  };

  const handleDownloadConfig = () => {
    const blob = new Blob([exportConfigJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'app.config.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = () => {
    const success = importConfigJson(jsonInput);
    if (success) {
      flashStatus('Imported app.config.json.', 'success', 4000);
    } else {
      flashStatus('Invalid JSON. Check the formatting and try again.', 'danger', 4000);
    }
  };

  const setCompany = (patch: Partial<TenantConfig['company']>) =>
    setFormData({ ...formData, company: { ...formData.company, ...patch } });

  const customColor = (value: string) =>
    handleApplyColorPreset({ name: 'Custom', primary: value });

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader title="Settings" description="Your personal preferences. They are saved to your account and follow you to every device." />

      <Tabs label="Settings sections" items={TAB_ITEMS} value={activeTab} onChange={setActiveTab} />

      {saveFailed && (
        <Alert tone="danger">
          Your last change could not be saved to your account. It applies until you reload, and is sent again with your next
          change.
        </Alert>
      )}

      {jsonStatus && <Alert tone={jsonStatusTone}>{jsonStatus}</Alert>}

      <Card key={activeTab}>
        <CardBody>
          {/* Appearance */}
          {activeTab === 'theme' && (
            <fieldset>
              <legend className="text-sm font-semibold text-fg mb-3">Appearance</legend>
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
          )}

          {/* Menu */}
          {activeTab === 'menu' && <NavOrderEditor order={navOrder} onChange={setNavOrder} />}

          {/* Telegram */}
          {activeTab === 'telegram' && <TelegramSettings />}

          {/* Company */}
          {activeTab === 'company' && (
            <form onSubmit={handleSaveCompany} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Application name" required>
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      required
                      value={formData.appName}
                      onChange={(e) => setFormData({ ...formData, appName: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Tagline" required>
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      required
                      value={formData.tagline}
                      onChange={(e) => setFormData({ ...formData, tagline: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Company legal name" required>
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      required
                      autoComplete="organization"
                      value={formData.company.name}
                      onChange={(e) => setCompany({ name: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Support email" required>
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      type="email"
                      required
                      autoComplete="email"
                      value={formData.company.supportEmail}
                      onChange={(e) => setCompany({ supportEmail: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Contact phone">
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      type="tel"
                      autoComplete="tel"
                      value={formData.company.contactPhone}
                      onChange={(e) => setCompany({ contactPhone: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Headquarters">
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      value={formData.company.headquarters}
                      onChange={(e) => setCompany({ headquarters: e.target.value })}
                    />
                  )}
                </Field>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2 pt-4 border-t border-line">
                <Button variant="ghost" icon={RotateCcw} onClick={resetConfig}>
                  Reset to defaults
                </Button>
                <Button type="submit" variant="primary" icon={Save}>
                  Save company details
                </Button>
              </div>
            </form>
          )}

          {/* Brand colors */}
          {activeTab === 'colors' && (
            <div className="space-y-4">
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
            </div>
          )}

          {/* app.config.json */}
          {activeTab === 'json' && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <p className="text-sm text-fg-muted">
                  Deployable configuration file (<code className="font-mono text-fg">app.config.json</code>) for this
                  installation.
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
                <Button variant="primary" icon={Upload} onClick={handleImportJson} className="w-full sm:w-auto">
                  Apply and save JSON
                </Button>
              </div>
            </div>
          )}

          {/* Services */}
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
