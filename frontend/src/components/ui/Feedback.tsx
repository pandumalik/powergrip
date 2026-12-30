import React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { cn } from './cn';

type AlertTone = 'info' | 'success' | 'warning' | 'danger';

const alertStyles: Record<AlertTone, { box: string; icon: React.ElementType }> = {
  info: { box: 'bg-info/10 border-info/25 text-info', icon: Info },
  success: { box: 'bg-success/10 border-success/25 text-success', icon: CheckCircle2 },
  warning: { box: 'bg-warning/10 border-warning/25 text-warning', icon: AlertTriangle },
  danger: { box: 'bg-danger/10 border-danger/25 text-danger', icon: AlertCircle },
};

export interface AlertProps {
  tone?: AlertTone;
  title?: React.ReactNode;
  children?: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
}

/** Inline message. Errors use role="alert" so screen readers announce them. */
export const Alert: React.FC<AlertProps> = ({ tone = 'info', title, children, onDismiss, className }) => {
  const { box, icon: Icon } = alertStyles[tone];
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm', box, className)}
    >
      <Icon className="w-4 h-4 mt-0.5 shrink-0" aria-hidden />
      <div className="flex-1 min-w-0 text-fg-muted">
        {title && <p className="font-medium text-fg">{title}</p>}
        {children && <div className={cn(!!title && 'mt-0.5')}>{children}</div>}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="p-1 -m-1 rounded text-fg-subtle hover:text-fg cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden />
        </button>
      )}
    </div>
  );
};

export interface EmptyStateProps {
  icon?: React.ElementType;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ icon: Icon, title, description, action, className }) => (
  <div className={cn('flex flex-col items-center justify-center text-center px-6 py-12', className)}>
    {Icon && (
      <div className="w-10 h-10 rounded-full bg-surface-2 border border-line flex items-center justify-center mb-3">
        <Icon className="w-5 h-5 text-fg-subtle" aria-hidden />
      </div>
    )}
    <p className="text-sm font-medium text-fg">{title}</p>
    {description && <p className="text-sm text-fg-subtle mt-1 max-w-sm">{description}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

/** The sign-in animation waits until no `data-loading` element is left on the page (LoginLayer). */
export const LoadingState: React.FC<{ label?: string; className?: string }> = ({ label = 'Loading…', className }) => (
  <div role="status" data-loading className={cn('fade-in-late flex items-center justify-center gap-2 py-12 text-sm text-fg-subtle', className)}>
    <Loader2 className="w-4 h-4 animate-spin" aria-hidden />
    {label}
  </div>
);
