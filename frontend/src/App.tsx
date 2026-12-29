import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { TenantConfigProvider, useTenantConfig } from '@/context/TenantConfigContext';
import { Sidebar, NavTab, NAV_ITEMS } from '@/components/layout/Sidebar';
import { Navbar } from '@/components/layout/Navbar';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { LoginPage } from '@/pages/LoginPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { ClientsPage } from '@/pages/ClientsPage';
import { ProjectsPage } from '@/pages/ProjectsPage';
import { InventoriesPage } from '@/pages/InventoriesPage';
import { AccessManagementPage } from '@/pages/AccessManagementPage';
import { OrgHierarchyPage } from '@/pages/OrgHierarchyPage';
import { TimesheetsPage } from '@/pages/TimesheetsPage';
import { MonitoringPage } from '@/pages/MonitoringPage';
import { formatTabHash, parseTabFromHash } from '@/utils/nav';

/** Only the active page is mounted, so each tab fetches fresh data when opened. */
const ActivePage: React.FC<{ tab: NavTab; setActiveTab: (t: NavTab) => void }> = ({ tab, setActiveTab }) => {
  switch (tab) {
    case 'dashboard':
      return <DashboardPage setActiveTab={setActiveTab} />;
    case 'clients':
      return <ClientsPage />;
    case 'projects':
      return <ProjectsPage />;
    case 'inventories':
      return <InventoriesPage />;
    case 'access':
      return <AccessManagementPage />;
    case 'employees':
      return <OrgHierarchyPage />;
    case 'timesheets':
      return <TimesheetsPage />;
    case 'monitoring':
      return <MonitoringPage />;
  }
};

const MainLayout: React.FC = () => {
  const { status, isAuthenticated, sessionKey } = useAuth();
  const { config } = useTenantConfig();
  const [activeTab, setActiveTabState] = useState<NavTab>(() => parseTabFromHash(window.location.hash));
  const [navOpen, setNavOpen] = useState(false);
  const closeNav = useCallback(() => setNavOpen(false), []);
  const wasAuthenticatedRef = useRef(isAuthenticated);

  const setActiveTab = useCallback((tab: NavTab) => {
    setActiveTabState(tab);
    const nextHash = formatTabHash(tab);
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
  }, []);

  // Keep active tab synced with browser back/forward navigation.
  useEffect(() => {
    const onHashChange = () => {
      setActiveTabState(parseTabFromHash(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Reset to dashboard on logout so the next user doesn't inherit the previous tab.
  useEffect(() => {
    if (wasAuthenticatedRef.current && !isAuthenticated) {
      setActiveTabState('dashboard');
      if (window.location.hash) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    }
    wasAuthenticatedRef.current = isAuthenticated;
  }, [isAuthenticated]);

  const title = NAV_ITEMS.find((item) => item.id === activeTab)?.label ?? '';

  useEffect(() => {
    const appName = config.appName || 'PowerGrip';
    if (!isAuthenticated) {
      document.title = `Sign in · ${appName}`;
    } else {
      document.title = title ? `${title} · ${appName}` : appName;
    }
  }, [title, config.appName, isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated) {
      window.scrollTo(0, 0);
    }
  }, [activeTab, isAuthenticated]);

  if (status === 'checking') {
    return (
      <div role="status" className="min-h-screen flex items-center justify-center text-fg-subtle text-sm gap-2">
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden />
        <span>Restoring session…</span>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <LoginPage />;
  }

  return (
    <div className="flex min-h-screen">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:px-3 focus:py-2 focus:rounded-lg focus:bg-primary focus:text-primary-on focus:text-sm focus:font-medium"
      >
        Skip to main content
      </a>

      <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} open={navOpen} onClose={closeNav} />

      <div className="flex-1 flex flex-col min-w-0">
        <Navbar title={title} navOpen={navOpen} onOpenNav={() => setNavOpen(true)} />

        {/* Keyed by session so no page state survives a logout */}
        <main id="main-content" key={sessionKey} className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <ErrorBoundary resetKey={`${sessionKey}:${activeTab}`}>
            <ActivePage tab={activeTab} setActiveTab={setActiveTab} />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <TenantConfigProvider>
      <ThemeProvider>
        <AuthProvider>
          <ErrorBoundary>
            <MainLayout />
          </ErrorBoundary>
        </AuthProvider>
      </ThemeProvider>
    </TenantConfigProvider>
  );
};
