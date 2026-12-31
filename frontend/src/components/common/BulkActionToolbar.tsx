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
 * Selection bar. Pinned to the bottom of the viewport on phones (index.css
 * pads the page so it never hides the last rows) and sticky under the navbar from `md` up.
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
    <div
      role="region"
      aria-label="Bulk actions"
      data-bulk-bar
      className={cn(
        'fixed inset-x-0 bottom-0 z-30 px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]',
        'max-md:glass border-x-0 border-b-0',
        'md:sticky md:top-20 md:bottom-auto md:mb-4 md:p-0',
      )}
    >
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-3 md:glass md:rounded-2xl md:px-4 md:py-2.5">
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
  );
};
