import React from 'react';
import { Trash2, X } from 'lucide-react';
import { Button, IconButton, cn } from '@/components/ui';

export interface BulkActionToolbarProps {
  selectedCount: number;
  totalCount: number;
  onSelectAll: () => void;
  onDeselectAll: () => void;
  onDeleteSelected: () => void;
  isAllSelected: boolean;
  resourceName?: string;
  deleteLabel?: string;
  customActions?: Array<{
    label: string;
    icon?: React.ReactNode;
    onClick: () => void;
    variant?: 'primary' | 'warning' | 'danger';
  }>;
}

/**
 * Selection bar. Pinned to the bottom of the viewport on phones (with a spacer
 * so it never hides the last rows) and sticky under the navbar from `md` up.
 */
export const BulkActionToolbar: React.FC<BulkActionToolbarProps> = ({
  selectedCount,
  totalCount,
  onSelectAll,
  onDeselectAll,
  onDeleteSelected,
  isAllSelected,
  resourceName = 'items',
  deleteLabel,
  customActions = [],
}) => {
  if (selectedCount === 0) return null;

  return (
    <>
      <div aria-hidden className="h-28 md:hidden" />
      <div
        role="region"
        aria-label="Bulk actions"
        className={cn(
          'fixed inset-x-0 bottom-0 z-30 px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]',
          'border-t border-line bg-surface shadow-overlay',
          'md:sticky md:top-16 md:bottom-auto md:mb-4 md:p-0 md:border-0 md:bg-transparent md:shadow-none',
        )}
      >
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-3 md:rounded-xl md:border md:border-line-strong md:bg-surface md:shadow-card md:px-4 md:py-2.5">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <p className="text-sm font-medium text-fg min-w-0 truncate" aria-live="polite">
              {selectedCount} of {totalCount} {resourceName} selected
            </p>
            <div className="flex items-center gap-1 shrink-0">
              <Button size="sm" variant="ghost" onClick={isAllSelected ? onDeselectAll : onSelectAll}>
                {isAllSelected ? 'Deselect all' : `Select all (${totalCount})`}
              </Button>
              <IconButton icon={X} label="Clear selection" size="sm" onClick={onDeselectAll} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 [&>*]:flex-1 md:[&>*]:flex-none">
            {customActions.map((action, idx) => (
              <Button
                key={idx}
                variant={action.variant === 'danger' ? 'danger' : action.variant === 'primary' ? 'primary' : 'secondary'}
                onClick={action.onClick}
              >
                {action.icon && (
                  <span className="inline-flex shrink-0 [&>svg]:w-4 [&>svg]:h-4" aria-hidden>
                    {action.icon}
                  </span>
                )}
                {action.label}
              </Button>
            ))}

            <Button variant="danger" icon={Trash2} onClick={onDeleteSelected}>
              {deleteLabel || `Delete selected (${selectedCount})`}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
};
