import React, { useState } from 'react';
import { KeyRound, Save, Trash2, XCircle } from 'lucide-react';
import { api, errorMessage } from '@/services/api';
import type { AccessGrantUpdate } from '@/services/api';
import type { AccessGrant } from '@/types';
import type { RolePermissions } from '@/utils/permissions';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Alert, Badge, Button, Field, Input, Modal, Select, Textarea, cn } from '@/components/ui';
import { accessLevelLabel, accessLevelTone, grantEmployeeName, accessLevelsFor, isAccessLevel } from './grantUtils';

interface EditGrantModalProps {
  grant: AccessGrant;
  permissions: RolePermissions;
  currentUserName?: string;
  isOwnGrant: boolean;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  onCancelRequest: (grant: AccessGrant) => void;
  onDelete: (grant: AccessGrant) => void;
}

function buildGrantUpdate(original: AccessGrant, draft: AccessGrant): AccessGrantUpdate {
  const update: AccessGrantUpdate = {};
  if (draft.accessLevel !== original.accessLevel) update.accessLevel = draft.accessLevel;
  if (draft.justification !== original.justification) update.justification = draft.justification;
  const prevNotes = original.reviewNotes || '';
  const nextNotes = draft.reviewNotes || '';
  if (nextNotes !== prevNotes) update.reviewNotes = nextNotes === '' ? null : nextNotes;
  return update;
}

export const EditGrantModal: React.FC<EditGrantModalProps> = ({
  grant,
  permissions,
  currentUserName,
  isOwnGrant,
  onClose,
  onSaved,
  onCancelRequest,
  onDelete,
}) => {
  const [editingGrant, setEditingGrant] = useState<AccessGrant>({ ...grant });
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    const update = buildGrantUpdate(grant, editingGrant);
    if (Object.keys(update).length === 0) {
      onClose();
      return;
    }
    setIsSaving(true);
    setSaveError(null);
    try {
      await api.updateAccessGrant(grant.id, update);
      onClose();
      await onSaved();
    } catch (err) {
      setSaveError(errorMessage(err, 'Failed to update access grant'));
    } finally {
      setIsSaving(false);
    }
  };

  const isEmployee = permissions.role === 'Employee';
  const canCancel =
    permissions.canCancelOwnRequest &&
    isOwnGrant &&
    (editingGrant.status === 'PENDING' || editingGrant.status === 'ENDORSED');
  const levelLocked = isOwnGrant && grant.status !== 'PENDING' && grant.status !== 'ENDORSED';
  const assetLabel = (
    <>
      <span className="text-fg">{editingGrant.inventory?.name || 'Unknown'}</span>{' '}
      <span className="font-mono text-xs text-fg-subtle">{editingGrant.inventory?.assetTag || '—'}</span>
    </>
  );

  const footer = isEmployee ? (
    <>
      {canCancel && (
        <Button variant="danger-ghost" icon={XCircle} onClick={() => onCancelRequest(grant)} className="sm:mr-auto">
          Cancel request
        </Button>
      )}
      <Button variant="secondary" onClick={onClose}>
        Close
      </Button>
    </>
  ) : (
    <>
      {permissions.canDeleteGrant && (
        <Button variant="danger-ghost" icon={Trash2} onClick={() => onDelete(grant)} className="sm:mr-auto">
          Delete grant
        </Button>
      )}
      <Button variant="secondary" onClick={onClose} disabled={isSaving}>
        Cancel
      </Button>
      {permissions.canDeleteGrant && (
        <Button type="submit" form="edit-grant-form" variant="primary" icon={Save} loading={isSaving}>
          Save changes
        </Button>
      )}
    </>
  );

  return (
    <Modal
      open
      onClose={onClose}
      busy={isSaving}
      icon={KeyRound}
      title={isEmployee ? 'Access request' : 'Review access grant'}
      description={editingGrant.inventory?.name || undefined}
      footer={footer}
    >
      {isEmployee ? (
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <Detail label="Asset" className="sm:col-span-2">{assetLabel}</Detail>
          <Detail label="Requester" className="sm:col-span-2">
            {grantEmployeeName(editingGrant, currentUserName || 'Self')}
          </Detail>
          <Detail label="Status">
            <StatusBadge status={editingGrant.status} />
          </Detail>
          <Detail label="Access level">
            <Badge tone={accessLevelTone(editingGrant.accessLevel)}>{accessLevelLabel(editingGrant.accessLevel, editingGrant.inventory?.assetType)}</Badge>
          </Detail>
          <Detail label="Justification" className="sm:col-span-2">
            <p className="rounded-lg bg-surface-2 border border-line px-3 py-2 text-fg-muted break-words">
              {editingGrant.justification || 'No justification provided'}
            </p>
          </Detail>
          <Detail label="Review notes" className="sm:col-span-2">
            <span className="text-fg-muted">{editingGrant.reviewNotes || 'Not reviewed yet.'}</span>
          </Detail>
        </dl>
      ) : (
        <form id="edit-grant-form" onSubmit={handleUpdate} className="space-y-4">
          {saveError && <Alert tone="danger">{saveError}</Alert>}

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <Detail label="Asset">{assetLabel}</Detail>
            <Detail label="Staff member">
              <span className="text-fg">{grantEmployeeName(editingGrant, 'System service account')}</span>
            </Detail>
            <Detail label="Status">
              <StatusBadge status={editingGrant.status} />
            </Detail>
          </dl>

          <Field
            label="Access level"
            hint={levelLocked ? 'You cannot change your own granted level. Request the level you need.' : undefined}
          >
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                disabled={levelLocked}
                value={editingGrant.accessLevel}
                onChange={(e) => {
                  const v = e.target.value;
                  if (isAccessLevel(v)) setEditingGrant({ ...editingGrant, accessLevel: v });
                }}
              >
                {[...new Set([grant.accessLevel, ...accessLevelsFor(grant.inventory?.assetType)])].map((level) => (
                  <option key={level} value={level}>
                    {accessLevelLabel(level, grant.inventory?.assetType)}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          <Field label="Justification">
            {({ id }) => (
              <Textarea
                id={id}
                rows={2}
                value={editingGrant.justification}
                onChange={(e) => setEditingGrant({ ...editingGrant, justification: e.target.value })}
              />
            )}
          </Field>

          <Field label="Review notes">
            {({ id }) => (
              <Input
                id={id}
                type="text"
                placeholder="e.g. Authorized by operations lead"
                value={editingGrant.reviewNotes || ''}
                onChange={(e) => setEditingGrant({ ...editingGrant, reviewNotes: e.target.value })}
              />
            )}
          </Field>
        </form>
      )}
    </Modal>
  );
};

const Detail: React.FC<{ label: string; className?: string; children: React.ReactNode }> = ({
  label,
  className,
  children,
}) => (
  <div className={cn('min-w-0 space-y-1', className)}>
    <dt className="text-xs font-medium text-fg-subtle">{label}</dt>
    <dd className="break-words">{children}</dd>
  </div>
);
