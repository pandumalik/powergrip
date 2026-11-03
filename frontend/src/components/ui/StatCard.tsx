import React from 'react';
import { cn } from './cn';

export interface StatCardProps {
  label: string;
  value: React.ReactNode;
  /** One short factual line derived from real data. Never invented figures. */
  detail?: React.ReactNode;
  icon?: React.ElementType;
  onClick?: () => void;
  className?: string;
}

/** Metric tile. Rendered as a button when clickable so it is keyboard reachable. */
export const StatCard: React.FC<StatCardProps> = ({ label, value, detail, icon: Icon, onClick, className }) => {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-fg-subtle">{label}</p>
        {Icon && <Icon className="w-4 h-4 text-fg-subtle" aria-hidden />}
      </div>
      <p className="mt-2 text-2xl font-semibold text-fg tabular-nums">{value}</p>
      {detail && <p className="mt-1 text-xs text-fg-subtle truncate">{detail}</p>}
    </>
  );
  const base = 'block w-full text-left rounded-xl border border-line bg-surface shadow-card p-4';
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={cn(base, 'transition-colors duration-150 hover:border-line-strong hover:bg-surface-2/40 cursor-pointer', className)}
    >
      {body}
    </button>
  ) : (
    <div className={cn(base, className)}>{body}</div>
  );
};
