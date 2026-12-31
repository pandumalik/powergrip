import React, { useState } from 'react';
import { Building2, Trash2 } from 'lucide-react';
import type { Client, ClientStatus } from '@/types';
import type { RolePermissions } from '@/utils/permissions';
import { SearchableCreatableSelect } from '@/components/common/SearchableCreatableSelect';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button, Field, Input, Modal, Select, humanize } from '@/components/ui';
import { FormErrorBanner } from './FormErrorBanner';

interface EditClientModalProps {
  client: Client;
  industries: string[];
  permissions: RolePermissions;
  error: string | null;
  isSaving: boolean;
  onSave: (draft: Client) => void;
  onDelete: (client: Client) => void;
  onClose: () => void;
}

const FORM_ID = 'edit-client-form';
const STATUSES: ClientStatus[] = ['ACTIVE', 'INACTIVE', 'PROSPECT', 'SUSPENDED'];

/** Edit Client Modal. Keeps an editable draft; the parent diffs it against the original on save. */
export const EditClientModal: React.FC<EditClientModalProps> = ({
  client,
  industries,
  permissions,
  error,
  isSaving,
  onSave,
  onDelete,
  onClose,
}) => {
  const [editingClient, setEditingClient] = useState<Client>(() => ({ ...client }));
  const canEdit = permissions.canEditClient;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    onSave(editingClient);
  };

  return (
    <Modal
      open
      onClose={onClose}
      busy={isSaving}
      size="lg"
      icon={Building2}
      title={canEdit ? 'Edit client' : 'Client details'}
      description={client.name}
      footer={
        <>
          {permissions.canDeleteClient && (
            <Button variant="danger-ghost" icon={Trash2} onClick={() => onDelete(client)} className="sm:mr-auto">
              Delete client
            </Button>
          )}
          <Button variant="secondary" onClick={onClose} disabled={isSaving}>
            {canEdit ? 'Cancel' : 'Close'}
          </Button>
          {canEdit && (
            <Button type="submit" form={FORM_ID} variant="primary" loading={isSaving}>
              Save changes
            </Button>
          )}
        </>
      }
    >
      <form id={FORM_ID} onSubmit={handleSubmit} className="space-y-4">
        <FormErrorBanner message={error} />
        {!canEdit && <p className="text-xs text-fg-subtle">You have read-only access to this client.</p>}

        <Field label="Legal name" required>
          {({ id }) => (
            <Input
              id={id}
              type="text"
              required
              readOnly={!canEdit}
              value={editingClient.name}
              onChange={(e) => setEditingClient({ ...editingClient, name: e.target.value })}
            />
          )}
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Client code" required>
            {({ id }) => (
              <Input
                id={id}
                type="text"
                required
                readOnly={!canEdit}
                value={editingClient.code}
                onChange={(e) => setEditingClient({ ...editingClient, code: e.target.value })}
                className="font-mono"
              />
            )}
          </Field>
          <Field label="Status">
            {({ id }) => (
              <Select
                id={id}
                disabled={!canEdit}
                value={editingClient.status}
                onChange={(e) => setEditingClient({ ...editingClient, status: e.target.value as ClientStatus })}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {humanize(s)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>

        <Field label="Industry" hint={canEdit ? 'Pick one or type a new category.' : undefined}>
          {({ id, describedBy }) => (
            <SearchableCreatableSelect
              id={id}
              aria-describedby={describedBy}
              disabled={!canEdit}
              value={editingClient.industry || ''}
              onChange={(val) => setEditingClient({ ...editingClient, industry: val })}
              options={industries}
              placeholder="Search or type new"
              createLabel="Use new category"
            />
          )}
        </Field>

        <Field label="Billing email" required>
          {({ id }) => (
            <Input
              id={id}
              type="email"
              required
              readOnly={!canEdit}
              value={editingClient.billingEmail}
              onChange={(e) => setEditingClient({ ...editingClient, billingEmail: e.target.value })}
            />
          )}
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Country">
            {({ id }) => (
              <Input
                id={id}
                type="text"
                readOnly={!canEdit}
                value={editingClient.country}
                onChange={(e) => setEditingClient({ ...editingClient, country: e.target.value })}
              />
            )}
          </Field>
          <Field label="City">
            {({ id }) => (
              <Input
                id={id}
                type="text"
                readOnly={!canEdit}
                value={editingClient.city || ''}
                onChange={(e) => setEditingClient({ ...editingClient, city: e.target.value })}
              />
            )}
          </Field>
        </div>

        <section aria-labelledby="client-contracts-heading" className="pt-4 border-t border-line">
          <h3 id="client-contracts-heading" className="text-sm font-semibold text-fg">
            Contracts
          </h3>
          {client.contracts && client.contracts.length > 0 ? (
            <ul className="mt-2 rounded-lg border border-line divide-y divide-line">
              {client.contracts.map((contract) => (
                <li key={contract.id} className="px-3 py-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-sm font-medium text-fg min-w-0 break-words">{contract.title}</span>
                    <StatusBadge status={contract.status} />
                  </div>
                  <p className="mt-1 text-xs text-fg-subtle">
                    <span className="tabular-nums">
                      {Number(contract.value).toLocaleString()} {contract.currency}
                    </span>
                    {' · '}
                    {contract.startDate} to {contract.endDate}
                    {contract.slaLevel && <> · SLA {contract.slaLevel}</>}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-fg-subtle">No contracts.</p>
          )}
        </section>
      </form>
    </Modal>
  );
};
