import React from 'react';
import { cn } from './cn';

export const Card: React.FC<React.HTMLAttributes<HTMLDivElement> & { interactive?: boolean }> = ({
  interactive,
  className,
  ...rest
}) => (
  <div
    className={cn(
      'rounded-xl border border-line bg-surface shadow-card',
      interactive && 'transition-colors duration-150 hover:border-line-strong cursor-pointer',
      className,
    )}
    {...rest}
  />
);

export interface CardHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ElementType;
  actions?: React.ReactNode;
  className?: string;
}

export const CardHeader: React.FC<CardHeaderProps> = ({ title, description, icon: Icon, actions, className }) => (
  <div className={cn('flex flex-wrap items-start justify-between gap-3 px-4 sm:px-5 pt-4 sm:pt-5', className)}>
    <div className="flex items-start gap-2.5 min-w-0">
      {Icon && <Icon className="w-4 h-4 mt-0.5 text-fg-subtle shrink-0" aria-hidden />}
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-fg leading-tight">{title}</h3>
        {description && <p className="text-xs text-fg-subtle mt-1">{description}</p>}
      </div>
    </div>
    {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
  </div>
);

export const CardBody: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({ className, ...rest }) => (
  <div className={cn('p-4 sm:p-5', className)} {...rest} />
);

export const CardFooter: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({ className, ...rest }) => (
  <div className={cn('px-4 sm:px-5 py-3 border-t border-line flex items-center justify-between gap-3', className)} {...rest} />
);
