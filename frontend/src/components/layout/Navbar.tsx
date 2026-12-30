import React, { useState } from 'react';
import { LogOut } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { Avatar, Badge, IconButton, type Tone } from '@/components/ui';
import { ProfileModal } from './ProfileModal';

const ROLE_TONE: Record<string, Tone> = { Admin: 'primary', Manager: 'info', Employee: 'neutral' };

interface NavbarProps {
  title: string;
  onSignOut: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({ title, onSignOut }) => {
  const { currentUser, permissions } = useAuth();
  const [profileOpen, setProfileOpen] = useState(false);

  return (
    <header className="glass sticky top-0 z-30 h-14 flex items-center justify-between gap-3 px-4 sm:px-6 border-x-0 border-t-0 lg:top-3 lg:mt-3 lg:mx-8 lg:border lg:rounded-2xl">
      <p key={title} className="fade-in text-sm font-semibold text-fg truncate">{title}</p>

      {currentUser && (
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            title="My profile"
            aria-haspopup="dialog"
            onClick={() => setProfileOpen(true)}
            className="flex items-center gap-2 sm:gap-3 min-w-0 h-10 px-1.5 rounded-lg cursor-pointer hover:bg-surface-2 transition-colors duration-150"
          >
            <span className="sr-only">My profile:</span>
            <span className="hidden sm:flex flex-col items-end min-w-0">
              <span className="text-sm font-medium text-fg leading-tight truncate max-w-[220px]">{currentUser.name}</span>
              <span className="text-xs text-fg-subtle truncate max-w-[220px]">{currentUser.email}</span>
            </span>
            <Badge tone={ROLE_TONE[permissions.role] ?? 'neutral'}>{permissions.role}</Badge>
            <Avatar name={currentUser.name || currentUser.email} src={currentUser.avatar || null} size="sm" />
          </button>
          <IconButton icon={LogOut} label="Sign out" onClick={onSignOut} />
          {profileOpen && <ProfileModal user={currentUser} onClose={() => setProfileOpen(false)} />}
        </div>
      )}
    </header>
  );
};
