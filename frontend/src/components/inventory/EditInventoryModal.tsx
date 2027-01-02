import React, { useState } from 'react';
import { api, errorMessage } from '@/services/api';
import type { RolePermissions } from '@/utils/permissions';
import type { AssetScope, AssetStatus, AssetType, CloudProvider, InventoryItem, UpdatePayload } from '@/types';
import { Edit3, SquareTerminal, Trash2 } from 'lucide-react';
import { Alert, Button, Field, Input, Modal, Select } from '@/components/ui';

interface EditInventoryModalProps {
  item: InventoryItem;
  permissions: RolePermissions;
  onClose: () => void;
  onSaved: () => void;
  onDeleteClick: (item: InventoryItem) => void;
  onSshClick: (item: InventoryItem) => void;
}

function buildInventoryPatch(original: InventoryItem, edited: InventoryItem): UpdatePayload<InventoryItem> {
  const patch: UpdatePayload<InventoryItem> = {};
  if (edited.name !== original.name) patch.name = edited.name;
  if (edited.assetTag !== original.assetTag) patch.assetTag = edited.assetTag;
  if (edited.region !== original.region) patch.region = edited.region;
  if (edited.status !== original.status) patch.status = edited.status;
  if (edited.assetScope !== original.assetScope) patch.assetScope = edited.assetScope;
  if (edited.assetType !== original.assetType) patch.assetType = edited.assetType;
  if (edited.provider !== original.provider) patch.provider = edited.provider;
  const before = (original.primaryIp || '').trim();
  const after = (edited.primaryIp || '').trim();
  if (after !== before) patch.primaryIp = after === '' ? null : after;
  return patch;
}

const FORM_ID = 'edit-inventory-form';

export const EditInventoryModal: React.FC<EditInventoryModalProps> = ({
  item,
  permissions,
  onClose,
  onSaved,
  onDeleteClick,
  onSshClick,
}) => {
  const [editingItem, setEditingItem] = useState<InventoryItem>(() => ({ ...item }));
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const readOnly = !permissions.canEditInventory;

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const patch = buildInventoryPatch(item, editingItem);
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    setIsSaving(true);
    setSaveError(null);
    try {
      await api.updateInventory(item.id, patch);
      onSaved();
    } catch (err) {
      setSaveError(errorMessage(err, 'Failed to update inventory asset'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      busy={isSaving}
      size="lg"
      icon={Edit3}
      title={readOnly ? 'Asset details' : 'Edit asset'}
      description={<span className="break-all">{item.name}</span>}
      footer={
        <>
          {permissions.canDeleteInventory && (
            <Button variant="danger-ghost" icon={Trash2} onClick={() => onDeleteClick(item)} className="sm:mr-auto">
              Delete asset
            </Button>
          )}
          {permissions.role === 'Admin' && (
            <Button variant="secondary" icon={SquareTerminal} onClick={() => onSshClick(item)}>
              SSH accounts
            </Button>
          )}
          {readOnly && !permissions.canDeleteInventory && (
            <span className="text-xs text-fg-subtle self-center sm:mr-auto">Read-only view</span>
          )}
          <Button variant="secondary" onClick={onClose} disabled={isSaving}>
            {readOnly ? 'Close' : 'Cancel'}
          </Button>
          {!readOnly && (
            <Button variant="primary" type="submit" form={FORM_ID} loading={isSaving}>
              Save changes
            </Button>
          )}
        </>
      }
    >
      <form id={FORM_ID} onSubmit={handleUpdate} className="space-y-4">
        {saveError && <Alert tone="danger">{saveError}</Alert>}

        <Field label="Hostname or identifier" required>
          {({ id }) => (
            <Input
              id={id}
              required
              readOnly={readOnly}
              value={editingItem.name}
              onChange={(e) => setEditingItem({ ...editingItem, name: e.target.value })}
            />
          )}
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Asset tag" required>
            {({ id }) => (
              <Input
                id={id}
                required
                readOnly={readOnly}
                className="font-mono"
                value={editingItem.assetTag}
                onChange={(e) => setEditingItem({ ...editingItem, assetTag: e.target.value })}
              />
            )}
          </Field>
          <Field label="Status">
            {({ id }) => (
              <Select
                id={id}
                disabled={readOnly}
                value={editingItem.status}
                onChange={(e) => setEditingItem({ ...editingItem, status: e.target.value as AssetStatus })}
              >
                <option value="ACTIVE">Active</option>
                <option value="MAINTENANCE">Maintenance</option>
                <option value="PROVISIONING">Provisioning</option>
                <option value="DECOMMISSIONED">Decommissioned</option>
                <option value="ISOLATED">Isolated</option>
              </Select>
            )}
          </Field>
          <Field label="Scope">
            {({ id }) => (
              <Select
                id={id}
                disabled={readOnly}
                value={editingItem.assetScope}
                onChange={(e) => setEditingItem({ ...editingItem, assetScope: e.target.value as AssetScope })}
              >
                <option value="CLIENT">Client</option>
                <option value="INTERNAL">Internal</option>
              </Select>
            )}
          </Field>
          <Field label="Asset type">
            {({ id }) => (
              <Select
                id={id}
                disabled={readOnly}
                value={editingItem.assetType}
                onChange={(e) => setEditingItem({ ...editingItem, assetType: e.target.value as AssetType })}
              >
                <option value="VIRTUAL_MACHINE">Virtual machine</option>
                <option value="KUBERNETES">Kubernetes cluster</option>
                <option value="DATABASE">Database</option>
                <option value="VPN_GATEWAY">VPN gateway</option>
                <option value="CLOUD_ACCOUNT">Cloud account</option>
                <option value="STORAGE_BUCKET">Storage bucket</option>
                <option value="NETWORK_VPC">Network VPC</option>
                <option value="OTHER">Other</option>
              </Select>
            )}
          </Field>
          <Field label="Provider">
            {({ id }) => (
              <Select
                id={id}
                disabled={readOnly}
                value={editingItem.provider}
                onChange={(e) => setEditingItem({ ...editingItem, provider: e.target.value as CloudProvider })}
              >
                <option value="GCP">Google Cloud (GCP)</option>
                <option value="AWS">Amazon Web Services (AWS)</option>
                <option value="AZURE">Azure</option>
                <option value="ALI_CLOUD">Alibaba Cloud</option>
                <option value="DIGITAL_OCEAN">DigitalOcean</option>
                <option value="ON_PREMISE">On-premise</option>
                <option value="HYBRID">Hybrid</option>
              </Select>
            )}
          </Field>
          <Field label="Region">
            {({ id }) => (
              <Input
                id={id}
                readOnly={readOnly}
                value={editingItem.region}
                onChange={(e) => setEditingItem({ ...editingItem, region: e.target.value })}
              />
            )}
          </Field>
        </div>

        <Field label="Primary IP">
          {({ id }) => (
            <Input
              id={id}
              readOnly={readOnly}
              className="font-mono"
              value={editingItem.primaryIp || ''}
              onChange={(e) => setEditingItem({ ...editingItem, primaryIp: e.target.value })}
            />
          )}
        </Field>
      </form>
    </Modal>
  );
};
