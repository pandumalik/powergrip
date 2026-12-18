import React from 'react';
import { cn } from './cn';

export interface PageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Small inline metadata next to the title, e.g. a count badge. */
  meta?: React.ReactNode;
  /** Page-level actions. Wrap onto their own row on small screens. */
  actions?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({ title, description, meta, actions }) => (
  <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-fg">{title}</h1>
        {meta}
      </div>
      {description && <p className="text-sm text-fg-subtle mt-1 max-w-2xl">{description}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2 md:justify-end shrink-0">{actions}</div>}
  </div>
);

/** Search + filters row. Controls stack on phones and flow inline from `md`. */
export const Toolbar: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <div className={cn('flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center', className)}>{children}</div>
);

export interface TabItem<T extends string> {
  id: T;
  label: string;
  icon?: React.ElementType;
  count?: number;
}

export interface TabsProps<T extends string> {
  items: TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}

/** Underline tabs; scroll horizontally on narrow screens and support Arrow/Home/End keys. */
export function Tabs<T extends string>({ items, value, onChange, label }: TabsProps<T>) {
  const tabRefs = React.useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % items.length;
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + items.length) % items.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = items.length - 1;
    if (nextIndex !== null) {
      e.preventDefault();
      onChange(items[nextIndex].id);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <div role="tablist" aria-label={label} className="flex gap-1 border-b border-line overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
      {items.map(({ id, label: text, icon: Icon, count }, index) => {
        const active = id === value;
        return (
          <button
            key={id}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            tabIndex={active ? 0 : -1}
            aria-selected={active}
            onClick={() => onChange(id)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={cn(
              'relative inline-flex items-center gap-2 h-10 px-3 text-sm font-medium whitespace-nowrap cursor-pointer transition-colors',
              'after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full',
              active ? 'text-fg after:bg-primary' : 'text-fg-subtle hover:text-fg-muted after:bg-transparent',
            )}
          >
            {Icon && <Icon className="w-4 h-4" aria-hidden />}
            {text}
            {count !== undefined && (
              <span
                className={cn(
                  'min-w-[1.25rem] h-5 px-1.5 rounded-full text-xs font-medium inline-flex items-center justify-center',
                  active ? 'bg-brand-500/15 text-primary-fg' : 'bg-surface-2 text-fg-subtle',
                )}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Table wrapper: bordered card that scrolls horizontally instead of breaking the page. */
export const TableContainer: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <div className={cn('rounded-xl border border-line bg-surface overflow-hidden', className)}>
    <div className="overflow-x-auto">{children}</div>
  </div>
);

/** Shared table cell classes so every table looks the same. */
export const table = {
  table: 'w-full text-sm text-left',
  thead: 'bg-surface-2/60 border-b border-line',
  th: 'px-4 py-2.5 text-xs font-medium text-fg-subtle whitespace-nowrap',
  tr: 'border-b border-line last:border-0 transition-colors hover:bg-surface-2/50',
  td: 'px-4 py-3 align-middle text-fg-muted',
};
