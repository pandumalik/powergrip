import React from 'react';
import { LogOut, Menu } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { Avatar, Badge, IconButton, type Tone } from '@/components/ui';

const ROLE_TONE: Record<string, Tone> = { Admin: 'primary', Manager: 'info', Employee: 'neutral' };

interface NavbarProps {
  title: string;
  navOpen: boolean;
  onOpenNav: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({ title, navOpen, onOpenNav }) => {
  const { currentUser, logout, permissions } = useAuth();

  return (
    <header className="glass sticky top-0 z-30 h-14 flex items-center justify-between gap-3 px-4 sm:px-6 border-x-0 border-t-0 lg:top-3 lg:mt-3 lg:mx-8 lg:border lg:rounded-2xl">
      <div className="flex items-center gap-2 min-w-0">
        <IconButton
          icon={Menu}
          label="Open menu"
          onClick={onOpenNav}
          aria-expanded={navOpen}
          aria-controls="app-sidebar"
          data-testid="nav-toggle"
          className="lg:hidden -ml-2"
        />
        <p className="text-sm font-semibold text-fg truncate">{title}</p>
      </div>

      {currentUser && (
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="hidden sm:flex flex-col items-end min-w-0">
            <p className="text-sm font-medium text-fg leading-tight truncate max-w-[220px]">{currentUser.name}</p>
            <p className="text-xs text-fg-subtle truncate max-w-[220px]">{currentUser.email}</p>
          </div>
          <Badge tone={ROLE_TONE[permissions.role] ?? 'neutral'}>{permissions.role}</Badge>
          <Avatar name={currentUser.name || currentUser.email} src={currentUser.avatar || null} size="sm" />
          <IconButton icon={LogOut} label="Sign out" onClick={logout} />
        </div>
      )}
    </header>
  );
};
