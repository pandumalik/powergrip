import React from 'react';
import { Upload } from 'lucide-react';
import { Alert, Checkbox, cn } from '@/components/ui';

/** Warning list shown inside an `Alert tone="warning"`. Renders nothing when empty. */
export const WarningList: React.FC<{ warnings: string[]; title?: string; className?: string }> = ({
  warnings,
  title,
  className,
}) => {
  if (warnings.length === 0) return null;
  return (
    <Alert tone="warning" title={title} className={className}>
      {warnings.length === 1 ? (
        <p className="break-words">{warnings[0]}</p>
      ) : (
        <ul className="list-disc pl-4 space-y-0.5 break-words">
          {warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
    </Alert>
  );
};

/**
 * File picker styled as a drop zone. The native input stays in the tab order
 * (visually hidden) and the zone shows a focus ring when it is focused.
 */
export const FileDropZone: React.FC<{
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  title: React.ReactNode;
  hint?: React.ReactNode;
  accept?: string;
  multiple?: boolean;
}> = ({ onChange, title, hint, accept = '.json,.txt', multiple = true }) => (
  <label
    className={cn(
      'relative flex flex-col items-center justify-center gap-1.5 text-center px-4 py-6 rounded-lg cursor-pointer',
      'border border-dashed border-line-strong bg-surface-2/40 hover:bg-surface-2 hover:border-fg-subtle transition-colors duration-150',
      'focus-within:ring-2 focus-within:ring-ring/40 focus-within:border-ring',
    )}
  >
    <input type="file" multiple={multiple} accept={accept} onChange={onChange} className="sr-only" />
    <Upload className="w-5 h-5 text-fg-subtle" aria-hidden />
    <span className="text-sm font-medium text-fg">{title}</span>
    {hint && <span className="text-xs text-fg-subtle">{hint}</span>}
  </label>
);

/** Two-or-more option toggle (radio semantics). Full width on phones. */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string; icon?: React.ElementType }>;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid sm:inline-grid gap-1 p-1 rounded-lg border border-line bg-surface-2/60 w-full sm:w-auto"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map(({ value: v, label: text, icon: Icon }) => {
        const active = v === value;
        return (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(v)}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 h-10 sm:h-8 px-3 rounded-md text-sm sm:text-xs font-medium whitespace-nowrap cursor-pointer transition-colors duration-150 min-w-0',
              active ? 'bg-surface text-fg shadow-card border border-line' : 'text-fg-subtle hover:text-fg-muted',
            )}
          >
            {Icon && <Icon className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden />}
            <span className="truncate">{text}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Small pill filter row (aria-pressed buttons), scrolls horizontally on phones. */
export function FilterChips<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string }>;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-1.5 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap">
      {options.map(({ value: v, label: text }) => {
        const active = v === value;
        return (
          <button
            key={v}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(v)}
            className={cn(
              'h-10 sm:h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors duration-150 cursor-pointer',
              active
                ? 'bg-brand-500/10 text-primary-fg border-brand-500/25'
                : 'bg-surface text-fg-muted border-line hover:bg-surface-2',
            )}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Checkbox row for selectable lists (discovery results, accounts, projects).
 * The whole row is the label, so it is a large touch target on phones.
 */
export const SelectableRow: React.FC<{
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
  ariaLabel: string;
  children: React.ReactNode;
  aside?: React.ReactNode;
  className?: string;
}> = ({ checked, onToggle, disabled, ariaLabel, children, aside, className }) => (
  <label
    className={cn(
      'flex items-start gap-3 px-3 py-2.5 rounded-lg border transition-colors duration-150',
      disabled
        ? 'border-line bg-surface-2/40 cursor-not-allowed'
        : checked
          ? 'border-brand-500/40 bg-brand-500/5 cursor-pointer'
          : 'border-line bg-surface hover:bg-surface-2/50 cursor-pointer',
      className,
    )}
  >
    <Checkbox checked={checked} disabled={disabled} onChange={onToggle} aria-label={ariaLabel} className="mt-0.5" />
    <div className={cn('flex-1 min-w-0', disabled && 'opacity-60')}>{children}</div>
    {aside && <div className="shrink-0">{aside}</div>}
  </label>
);
