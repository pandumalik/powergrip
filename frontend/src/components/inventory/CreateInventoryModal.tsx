import React, { useState } from 'react';
import { useOnDemand } from '@/hooks/useOnDemand';
import { api, errorMessage } from '@/services/api';
import type { AssetScope, AssetType, CloudProvider } from '@/types';
import { Server } from 'lucide-react';
import { Alert, Button, Field, Input, Modal, Select } from '@/components/ui';

interface CreateInventoryModalProps {
  onClose: () => void;
  onCreated: () => void;
}

const FORM_ID = 'create-inventory-form';

export const CreateInventoryModal: React.FC<CreateInventoryModalProps> = ({ onClose, onCreated }) => {
  const [name, setName] = useState('');
  const [assetTag, setAssetTag] = useState('');
  const [assetScope, setAssetScope] = useState<AssetScope>('CLIENT');
  const [assetType, setAssetType] = useState<AssetType>('VIRTUAL_MACHINE');
  const [provider, setProvider] = useState<CloudProvider>('GCP');
  const [region, setRegion] = useState('asia-southeast2');
  const [primaryIp, setPrimaryIp] = useState('');
  const clients = useOnDemand('clients', api.getClients);
  const [pickedClientId, setClientId] = useState<string | null>(null);
  const clientId = pickedClientId ?? clients.data[0]?.id ?? '';
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !assetTag) return;
    if (assetScope === 'CLIENT' && !clientId) {
      setSaveError('A client owner is required for client-scoped assets.');
      return;
    }

    setIsSaving(true);
    setSaveError(null);
    try {
      await api.createInventory({
        name,
        assetTag,
        assetScope,
        assetType,
        provider,
        region,
        primaryIp: primaryIp.trim() || undefined,
        clientId: assetScope === 'CLIENT' ? clientId : undefined,
        connectionInfo: { ssh_port: 22, bastion_required: true },
      });
      onCreated();
    } catch (err) {
      setSaveError(errorMessage(err, 'Failed to register inventory asset'));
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
      icon={Server}
      title="Register asset"
      description="Add a server, cluster, database or account to the inventory."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSaving}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={FORM_ID} loading={isSaving}>
            Register asset
          </Button>
        </>
      }
    >
      <form id={FORM_ID} onSubmit={handleCreate} className="space-y-4">
        {saveError && <Alert tone="danger">{saveError}</Alert>}

        <Field label="Hostname or identifier" required>
          {({ id }) => (
            <Input
              id={id}
              required
              data-autofocus
              placeholder="k8s-worker-prod-01"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Asset tag" required>
            {({ id }) => (
              <Input
                id={id}
                required
                className="font-mono"
                placeholder="INV-GCP-VM-01"
                value={assetTag}
                onChange={(e) => setAssetTag(e.target.value)}
              />
            )}
          </Field>
          <Field label="Scope">
            {({ id }) => (
              <Select id={id} value={assetScope} onChange={(e) => setAssetScope(e.target.value as AssetScope)}>
                <option value="CLIENT">Client</option>
                <option value="INTERNAL">Internal</option>
              </Select>
            )}
          </Field>
          <Field label="Asset type">
            {({ id }) => (
              <Select id={id} value={assetType} onChange={(e) => setAssetType(e.target.value as AssetType)}>
                <option value="VIRTUAL_MACHINE">Virtual machine</option>
                <option value="KUBERNETES">Kubernetes cluster</option>
                <option value="DATABASE">Database</option>
                <option value="VPN_GATEWAY">VPN gateway</option>
                <option value="CLOUD_ACCOUNT">Cloud account</option>
              </Select>
            )}
          </Field>
          <Field label="Provider">
            {({ id }) => (
              <Select id={id} value={provider} onChange={(e) => setProvider(e.target.value as CloudProvider)}>
                <option value="GCP">Google Cloud (GCP)</option>
                <option value="AWS">Amazon Web Services (AWS)</option>
                <option value="ALI_CLOUD">Alibaba Cloud</option>
                <option value="DIGITAL_OCEAN">DigitalOcean</option>
                <option value="ON_PREMISE">On-premise</option>
              </Select>
            )}
          </Field>
          <Field label="Region">
            {({ id }) => <Input id={id} value={region} onChange={(e) => setRegion(e.target.value)} />}
          </Field>
          <Field label="Primary IP">
            {({ id }) => (
              <Input
                id={id}
                className="font-mono"
                placeholder="10.140.0.10"
                value={primaryIp}
                onChange={(e) => setPrimaryIp(e.target.value)}
              />
            )}
          </Field>
        </div>

        {assetScope === 'CLIENT' && (
          <Field label="Client owner" required error={clients.error ?? undefined}>
            {({ id }) => (
              <Select id={id} required value={clientId} onChange={(e) => setClientId(e.target.value)}>
                <option value="" disabled>
                  {clients.isLoading ? 'Loading clients…' : 'Select a client…'}
                </option>
                {clients.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
      </form>
    </Modal>
  );
};
