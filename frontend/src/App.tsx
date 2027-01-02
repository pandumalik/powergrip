import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { PreferencesProvider, usePreferences } from '@/context/PreferencesContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { TenantConfigProvider, useTenantConfig } from '@/context/TenantConfigContext';
import { Sidebar, NavTab, NAV_ITEMS, SETTINGS_ITEM } from '@/components/layout/Sidebar';
import { BottomNav } from '@/components/layout/BottomNav';
import {
  COVER_MS,
  LoginLayer,
  SignOutCurtain,
  UNCOVER_MS,
  captureLoginLook,
  type LoginLook,
} from '@/components/layout/LoginLayer';
import { Navbar } from '@/components/layout/Navbar';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { LoadingState } from '@/components/ui';
import { LoginPage } from '@/pages/LoginPage';
import { clearToken } from '@/services/http';
import { formatTabHash, normalizeNavOrder, parseTabFromHash, parseTerminalHash, type PageTab } from '@/utils/nav';

const DashboardPage = lazy(() => import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ClientsPage = lazy(() => import('@/pages/ClientsPage').then((m) => ({ default: m.ClientsPage })));
const ProjectsPage = lazy(() => import('@/pages/ProjectsPage').then((m) => ({ default: m.ProjectsPage })));
const InventoriesPage = lazy(() => import('@/pages/InventoriesPage').then((m) => ({ default: m.InventoriesPage })));
const AccessManagementPage = lazy(() => import('@/pages/AccessManagementPage').then((m) => ({ default: m.AccessManagementPage })));
const OrgHierarchyPage = lazy(() => import('@/pages/OrgHierarchyPage').then((m) => ({ default: m.OrgHierarchyPage })));
const TimesheetsPage = lazy(() => import('@/pages/TimesheetsPage').then((m) => ({ default: m.TimesheetsPage })));
const MonitoringPage = lazy(() => import('@/pages/MonitoringPage').then((m) => ({ default: m.MonitoringPage })));
const TerminalPage = lazy(() => import('@/pages/TerminalPage').then((m) => ({ default: m.TerminalPage })));
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));

const ActivePage: React.FC<{
  tab: NavTab;
  setActiveTab: (t: NavTab) => void;
  navOrder: PageTab[];
  setNavOrder: (order: PageTab[]) => void;
}> = ({ tab, setActiveTab, navOrder, setNavOrder }) => {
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
    case 'settings':
      return <SettingsPage navOrder={navOrder} setNavOrder={setNavOrder} />;
  }
};

const MainLayout: React.FC = () => {
  const { status, isAuthenticated, sessionKey, logout } = useAuth();
  const { preferences, updatePreferences } = usePreferences();
  const navOrder = useMemo(() => normalizeNavOrder(preferences.navOrder), [preferences.navOrder]);
  const setNavOrder = useCallback((order: PageTab[]) => updatePreferences({ navOrder: order }), [updatePreferences]);
  const { config } = useTenantConfig();
  const [chosenTab, setChosenTab] = useState<NavTab | null>(() => parseTabFromHash(window.location.hash));
  const [terminalGrantId, setTerminalGrantId] = useState(() => parseTerminalHash(window.location.hash));
  const activeTab = chosenTab ?? navOrder[0];
  const wasAuthenticatedRef = useRef(isAuthenticated);

  const [loginLeaving, setLoginLeaving] = useState<LoginLook | null>(null);
  const [seenStatus, setSeenStatus] = useState(status);
  if (seenStatus !== status) {
    setSeenStatus(status);
    setLoginLeaving(seenStatus === 'anonymous' && status === 'authenticated' ? captureLoginLook() : null);
  }
  const finishLogin = useCallback(() => setLoginLeaving(null), []);

  const [signOutStep, setSignOutStep] = useState<'cover' | 'uncover' | null>(null);
  const signOut = useCallback(() => {
    clearToken();
    setSignOutStep('cover');
  }, []);
  useEffect(() => {
    if (!signOutStep) return;
    const timer = window.setTimeout(
      () => {
        if (signOutStep === 'cover') logout();
        setSignOutStep(signOutStep === 'cover' ? 'uncover' : null);
      },
      signOutStep === 'cover' ? COVER_MS : UNCOVER_MS,
    );
    return () => window.clearTimeout(timer);
  }, [signOutStep, logout]);

  const setActiveTab = useCallback((tab: NavTab) => {
    setChosenTab(tab);
    const nextHash = formatTabHash(tab);
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setChosenTab(parseTabFromHash(window.location.hash));
      setTerminalGrantId(parseTerminalHash(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (wasAuthenticatedRef.current && !isAuthenticated) {
      setChosenTab(null);
      setTerminalGrantId(null);
      if (window.location.hash) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    }
    wasAuthenticatedRef.current = isAuthenticated;
  }, [isAuthenticated]);

  const title = [...NAV_ITEMS, SETTINGS_ITEM].find((item) => item.id === activeTab)?.label ?? '';

  useEffect(() => {
    const appName = config.appName || 'PowerGrip';
    if (!isAuthenticated) {
      document.title = `Sign in · ${appName}`;
    } else if (!terminalGrantId) {
      document.title = title ? `${title} · ${appName}` : appName;
    }
  }, [title, config.appName, isAuthenticated, terminalGrantId]);

  useLayoutEffect(() => {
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

  if (isAuthenticated && terminalGrantId) {
    return (
      <Suspense fallback={<LoadingState />}>
        <TerminalPage key={terminalGrantId} grantId={terminalGrantId} />
      </Suspense>
    );
  }

  return (
    <>
      {isAuthenticated && (
        <div className="flex min-h-screen">
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:px-3 focus:py-2 focus:rounded-lg focus:bg-primary focus:text-primary-on focus:text-sm focus:font-medium"
          >
            Skip to main content
          </a>

          <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} order={navOrder} />

          <div className="flex-1 flex flex-col min-w-0 max-w-[110rem] mx-auto">
            <Navbar title={title} onSignOut={signOut} />

            <main id="main-content" key={sessionKey} className="flex-1 w-full px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 pb-28 lg:pb-8">
              <ErrorBoundary resetKey={`${sessionKey}:${activeTab}`}>
                <Suspense fallback={<LoadingState />}>
                  <ActivePage tab={activeTab} setActiveTab={setActiveTab} navOrder={navOrder} setNavOrder={setNavOrder} />
                </Suspense>
              </ErrorBoundary>
            </main>
          </div>

          <BottomNav activeTab={activeTab} setActiveTab={setActiveTab} order={navOrder} />
        </div>
      )}
      {(!isAuthenticated || loginLeaving) && (
        <LoginLayer leaving={loginLeaving} onDone={finishLogin} entering={signOutStep === 'uncover' && !loginLeaving}>
          <LoginPage launching={!!loginLeaving?.liftoffMs} arriving={signOutStep === 'uncover'} />
        </LoginLayer>
      )}
      {signOutStep === 'cover' && <SignOutCurtain />}
    </>
  );
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <PreferencesProvider>
        <TenantConfigProvider>
          <ThemeProvider>
            <ErrorBoundary>
              <MainLayout />
            </ErrorBoundary>
          </ThemeProvider>
        </TenantConfigProvider>
      </PreferencesProvider>
    </AuthProvider>
  );
};
