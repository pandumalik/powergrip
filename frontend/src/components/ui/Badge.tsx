import React from 'react';
import { cn } from './cn';

export type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'accent';

const tones: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-fg-muted border-line',
  primary: 'bg-brand-500/10 text-primary-fg border-brand-500/25',
  success: 'bg-success/10 text-success border-success/25',
  warning: 'bg-warning/10 text-warning border-warning/25',
  danger: 'bg-danger/10 text-danger border-danger/25',
  info: 'bg-info/10 text-info border-info/25',
  accent: 'bg-accent/10 text-accent border-accent/25',
};

const dots: Record<Tone, string> = {
  neutral: 'bg-fg-subtle',
  primary: 'bg-primary-fg',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  accent: 'bg-accent',
};

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
  /** Leading status dot. Pair with text; never rely on color alone. */
  dot?: boolean;
  mono?: boolean;
}

export const Badge: React.FC<BadgeProps> = ({ tone = 'neutral', dot, mono, className, children, ...rest }) => (
  <span
    className={cn(
      'inline-flex items-center gap-1.5 h-6 px-2 rounded-md border text-xs font-medium whitespace-nowrap',
      mono && 'font-mono',
      tones[tone],
      className,
    )}
    {...rest}
  >
    {dot && <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', dots[tone])} aria-hidden />}
    {children}
  </span>
);

/** Turns an ENUM_VALUE into "Enum value" for display. */
export const humanize = (value: string | null | undefined): string => {
  if (!value) return '—';
  const s = value.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
