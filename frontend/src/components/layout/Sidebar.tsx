import React from 'react';
import { LayoutDashboard, Building2, FolderGit2, Server, KeyRound, Users, Clock, Activity, Settings, Moon, Sun, Layers } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
import { useTenantConfig } from '@/context/TenantConfigContext';
import { cn } from '@/components/ui';
import { BrandLogo } from './BrandLogo';

import type { NavTab, PageTab } from '@/utils/nav';
export type { NavTab };

interface NavItem {
  id: NavTab;
  label: string;
  icon: React.ElementType;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
  { id: 'clients', label: 'Clients', icon: Building2 },
  { id: 'projects', label: 'Projects', icon: FolderGit2 },
  { id: 'inventories', label: 'Inventory', icon: Server },
  { id: 'access', label: 'Access', icon: KeyRound },
  { id: 'employees', label: 'Employees', icon: Users },
  { id: 'timesheets', label: 'Timesheets', icon: Clock },
  { id: 'monitoring', label: 'Monitoring', icon: Activity },
];
/** Listed apart from the main pages, next to the theme switch. */
export const SETTINGS_ITEM: NavItem = { id: 'settings', label: 'Settings', icon: Settings };

const rowClass = 'w-full flex items-center gap-3 h-10 px-3 rounded-lg text-sm font-medium cursor-pointer transition-colors duration-150';
const idleClass = 'text-fg-muted hover:text-fg hover:bg-surface-2';

interface NavListProps {
  items: NavItem[];
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
}

export const NavList: React.FC<NavListProps> = ({ items, activeTab, onSelect }) => (
  <>
    {items.map(({ id, label, icon: Icon }) => (
      <button
        key={id}
        type="button"
        aria-current={activeTab === id ? 'page' : undefined}
        onClick={() => onSelect(id)}
        className={cn(rowClass, activeTab === id ? 'bg-brand-500/10 text-primary-fg' : idleClass)}
      >
        <Icon className="w-4 h-4 shrink-0" aria-hidden />
        {label}
      </button>
    ))}
  </>
);

export const NavFooter: React.FC<Omit<NavListProps, 'items'>> = (props) => {
  const { isDark, toggleTheme } = useTheme();
  const { config } = useTenantConfig();
  const ThemeIcon = isDark ? Sun : Moon;

  return (
    <>
      <button type="button" onClick={toggleTheme} className={cn(rowClass, idleClass)}>
        <ThemeIcon className="w-4 h-4" aria-hidden />
        {isDark ? 'Light theme' : 'Dark theme'}
      </button>
      <NavList items={[SETTINGS_ITEM]} {...props} />
      <p className="px-3 pt-2 text-xs text-fg-subtle">Version {config.version}</p>
    </>
  );
};

interface SidebarProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  order: PageTab[];
}

/** Desktop navigation, from `lg` up. Smaller screens use BottomNav. */
export const Sidebar: React.FC<SidebarProps> = ({ activeTab, setActiveTab, order }) => {
  const { config } = useTenantConfig();
  const items = order.map((id) => NAV_ITEMS.find((item) => item.id === id)!);

  return (
    <aside
      aria-label="Primary"
      className="glass hidden lg:flex flex-col w-64 shrink-0 sticky top-3 my-3 ml-3 h-[calc(100dvh-1.5rem)] rounded-2xl"
    >
      <div className="flex items-center gap-2.5 h-14 px-4 border-b border-line">
        <BrandLogo logo={config.branding.logo} className="w-8 h-8">
          <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-primary-on" aria-hidden />
          </div>
        </BrandLogo>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-fg leading-tight truncate">{config.appName}</p>
          <p className="text-xs text-fg-subtle truncate">{config.tagline}</p>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto p-3 space-y-0.5">
        <NavList items={items} activeTab={activeTab} onSelect={setActiveTab} />
      </nav>

      <div className="p-3 border-t border-line space-y-0.5">
        <NavFooter activeTab={activeTab} onSelect={setActiveTab} />
      </div>
    </aside>
  );
};
