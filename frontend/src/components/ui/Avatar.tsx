import React, { useState } from 'react';
import { cn } from './cn';

export const initials = (name: string): string =>
  name
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('') || '?';

export interface AvatarProps {
  name: string;
  src?: string | null;
  size?: 'sm' | 'md' | 'lg';
  /** Optional status ring color (e.g. employment status). */
  ring?: 'success' | 'warning' | 'danger' | 'neutral';
  className?: string;
}

const sizes = { sm: 'w-7 h-7 text-xs', md: 'w-9 h-9 text-xs', lg: 'w-12 h-12 text-sm' };
const rings = {
  success: 'ring-2 ring-success ring-offset-2 ring-offset-surface',
  warning: 'ring-2 ring-warning ring-offset-2 ring-offset-surface',
  danger: 'ring-2 ring-danger ring-offset-2 ring-offset-surface',
  neutral: 'ring-2 ring-line-strong ring-offset-2 ring-offset-surface',
};

export const Avatar: React.FC<AvatarProps> = ({ name, src, size = 'md', ring, className }) => {
  const cls = cn('rounded-full shrink-0', sizes[size], ring && rings[ring], className);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return src && src !== failedSrc ? (
    <img src={src} alt="" onError={() => setFailedSrc(src)} className={cn(cls, 'object-cover')} referrerPolicy="no-referrer" />
  ) : (
    <span aria-hidden className={cn(cls, 'bg-surface-3 text-fg-muted font-semibold inline-flex items-center justify-center')}>
      {initials(name)}
    </span>
  );
};
