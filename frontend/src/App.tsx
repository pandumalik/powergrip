import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ThemeProvider } from '@/context/ThemeContext';
import { TenantConfigProvider } from '@/context/TenantConfigContext';
import { Sidebar, NavTab, NAV_ITEMS } from '@/components/layout/Sidebar';
import { Navbar } from '@/components/layout/Navbar';
import { LoginPage } from '@/pages/LoginPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { ClientsPage } from '@/pages/ClientsPage';
import { ProjectsPage } from '@/pages/ProjectsPage';
import { InventoriesPage } from '@/pages/InventoriesPage';
import { AccessManagementPage } from '@/pages/AccessManagementPage';
import { OrgHierarchyPage } from '@/pages/OrgHierarchyPage';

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
  }
};

const MainLayout: React.FC = () => {
  const { status, isAuthenticated, sessionKey } = useAuth();
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [navOpen, setNavOpen] = useState(false);
  const closeNav = useCallback(() => setNavOpen(false), []);
  const title = NAV_ITEMS.find((item) => item.id === activeTab)?.label ?? '';

  useEffect(() => {
    document.title = title ? `${title} · PowerGrip` : 'PowerGrip';
    window.scrollTo(0, 0);
  }, [title]);

  // Every new session starts on the dashboard.
  useEffect(() => {
    setActiveTab('dashboard');
  }, [sessionKey]);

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
      <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} open={navOpen} onClose={closeNav} />

      <div className="flex-1 flex flex-col min-w-0">
        <Navbar title={title} navOpen={navOpen} onOpenNav={() => setNavOpen(true)} />

        {/* Keyed by session so no page state survives a logout */}
        <main key={sessionKey} className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <ActivePage tab={activeTab} setActiveTab={setActiveTab} />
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
          <MainLayout />
        </AuthProvider>
      </ThemeProvider>
    </TenantConfigProvider>
  );
};
