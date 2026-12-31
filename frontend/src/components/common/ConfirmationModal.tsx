import React from 'react';
import { AlertTriangle, ShieldAlert, Trash2, Info } from 'lucide-react';
import { Alert, Button, Modal, cn } from '@/components/ui';

export interface ConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  title: string;
  message: string;
  itemName?: string;
  itemTag?: string;
  itemDetails?: Array<{ label: string; value: string }>;
  confirmLabel?: string;
  cancelLabel?: string;
  isDestructive?: boolean;
  isLoading?: boolean;
  errorMessage?: string | null;
  variant?: 'danger' | 'warning' | 'info';
}

type IconProps = { className?: string };

// Tinted header icons; the Modal renders its icon muted by default.
const DangerIcon: React.FC<IconProps> = ({ className }) => <ShieldAlert className={cn(className, '!text-danger')} aria-hidden />;
const WarningIcon: React.FC<IconProps> = ({ className }) => <AlertTriangle className={cn(className, '!text-warning')} aria-hidden />;
const InfoIcon: React.FC<IconProps> = ({ className }) => <Info className={cn(className, '!text-info')} aria-hidden />;

const ICONS = { danger: DangerIcon, warning: WarningIcon, info: InfoIcon };

export const ConfirmationModal: React.FC<ConfirmationModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  itemName,
  itemTag,
  itemDetails,
  confirmLabel = 'Delete item',
  cancelLabel = 'Cancel',
  isDestructive = true,
  isLoading = false,
  errorMessage = null,
  variant = 'danger',
}) => {
  if (!isOpen) return null;

  const hasDetails = !!itemDetails && itemDetails.length > 0;

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={title}
      icon={ICONS[variant]}
      size="sm"
      busy={isLoading}
      footer={
        <>
          <Button onClick={onClose} disabled={isLoading}>
            {cancelLabel}
          </Button>
          <Button
            variant={variant === 'danger' ? 'danger' : 'primary'}
            icon={isDestructive ? Trash2 : undefined}
            loading={isLoading}
            onClick={() => onConfirm()}
          >
            {isLoading ? 'Processing…' : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-fg-muted">{message}</p>

        {(itemName || itemTag) && (
          <div className="px-3 py-2.5 rounded-lg bg-surface-2 border border-line min-w-0">
            {itemName && <p className="text-sm font-medium text-fg break-words">{itemName}</p>}
            {itemTag && <p className="text-xs text-fg-subtle font-mono mt-0.5 break-all">{itemTag}</p>}
          </div>
        )}

        {hasDetails && (
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {itemDetails!.map((detail, idx) => (
              <div key={idx} className="px-3 py-2 rounded-lg border border-line min-w-0">
                <dt className="text-xs text-fg-subtle">{detail.label}</dt>
                <dd className="text-sm text-fg mt-0.5 truncate" title={detail.value}>
                  {detail.value}
                </dd>
              </div>
            ))}
          </dl>
        )}

        {errorMessage && (
          <Alert tone="danger" title="Action not allowed">
            {errorMessage}
          </Alert>
        )}
      </div>
    </Modal>
  );
};
