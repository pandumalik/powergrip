import React, { useEffect, useState } from 'react';
import { LayoutDashboard, Building2, FolderGit2, Server, KeyRound, Users, Clock, Activity, Settings, Moon, Sun, Layers, X } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
import { useTenantConfig } from '@/context/TenantConfigContext';
import { SettingsModal } from '@/components/common/SettingsModal';
import { cn, IconButton } from '@/components/ui';

import type { NavTab } from '@/utils/nav';
export type { NavTab };

export const NAV_ITEMS: { id: NavTab; label: string; icon: React.ElementType }[] = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
  { id: 'clients', label: 'Clients', icon: Building2 },
  { id: 'projects', label: 'Projects', icon: FolderGit2 },
  { id: 'inventories', label: 'Inventory', icon: Server },
  { id: 'access', label: 'Access', icon: KeyRound },
  { id: 'employees', label: 'Employees', icon: Users },
  { id: 'timesheets', label: 'Timesheets', icon: Clock },
  { id: 'monitoring', label: 'Monitoring', icon: Activity },
];

interface SidebarProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  /** Drawer state below `lg`; the sidebar is always visible from `lg` up. */
  open: boolean;
  onClose: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ activeTab, setActiveTab, open, onClose }) => {
  const { isDark, toggleTheme } = useTheme();
  const { config } = useTenantConfig();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia('(min-width: 1024px)').matches);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setIsDesktop(mq.matches);
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <>
      {/* Backdrop for the mobile drawer */}
      <div
        aria-hidden
        onClick={onClose}
        className={cn(
          'fixed inset-0 z-40 bg-overlay/30 dark:bg-overlay/60 lg:hidden transition-opacity duration-200',
          open ? 'opacity-100' : 'opacity-0 pointer-events-none',
        )}
      />

      <aside
        id="app-sidebar"
        aria-label="Primary"
        // Off-screen drawer must not be reachable by keyboard or screen readers.
        inert={!open && !isDesktop}
        className={cn(
          'glass fixed inset-y-0 left-0 z-50 w-64 flex flex-col',
          'transition-transform duration-200 ease-out lg:sticky lg:top-3 lg:my-3 lg:ml-3 lg:h-[calc(100dvh-1.5rem)] lg:shrink-0 lg:rounded-2xl lg:translate-x-0 lg:z-auto',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex items-center justify-between gap-2 h-14 px-4 border-b border-line">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4 text-primary-on" aria-hidden />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-fg leading-tight truncate">{config.appName}</p>
              <p className="text-xs text-fg-subtle truncate">{config.tagline}</p>
            </div>
          </div>
          <IconButton icon={X} label="Close menu" onClick={onClose} className="lg:hidden -mr-2" />
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-0.5">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setActiveTab(id);
                  onClose();
                }}
                className={cn(
                  'w-full flex items-center gap-3 h-10 px-3 rounded-lg text-sm font-medium cursor-pointer transition-colors duration-150',
                  active ? 'bg-brand-500/10 text-primary-fg' : 'text-fg-muted hover:text-fg hover:bg-surface-2',
                )}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden />
                {label}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-line space-y-0.5">
          <button
            type="button"
            onClick={toggleTheme}
            className="w-full flex items-center gap-3 h-10 px-3 rounded-lg text-sm font-medium text-fg-muted hover:text-fg hover:bg-surface-2 cursor-pointer transition-colors"
          >
            {isDark ? <Sun className="w-4 h-4" aria-hidden /> : <Moon className="w-4 h-4" aria-hidden />}
            {isDark ? 'Light theme' : 'Dark theme'}
          </button>
          <button
            type="button"
            onClick={() => setIsSettingsOpen(true)}
            className="w-full flex items-center gap-3 h-10 px-3 rounded-lg text-sm font-medium text-fg-muted hover:text-fg hover:bg-surface-2 cursor-pointer transition-colors"
          >
            <Settings className="w-4 h-4" aria-hidden />
            Settings
          </button>
          <p className="px-3 pt-2 text-xs text-fg-subtle">Version {config.version}</p>
        </div>
      </aside>

      <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
    </>
  );
};
