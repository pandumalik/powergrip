import React, { useCallback, useEffect, useState } from 'react';
import { SquareTerminal, Trash2 } from 'lucide-react';
import { api, errorMessage } from '@/services/api';
import type { AccessLevel, InventoryItem, SshAccount } from '@/types';
import { publicIp } from '@/components/inventory/labels';
import { accessLevelLabel, accessLevelTone, accessLevelsFor, isAccessLevel } from '@/components/access/grantUtils';
import { Alert, Badge, Button, Field, IconButton, Input, Modal, Select, Textarea } from '@/components/ui';

interface SshAccountsModalProps {
  item: InventoryItem;
  onClose: () => void;
}

type SecretType = 'password' | 'privateKey' | 'googleCloud';

const FORM_ID = 'ssh-account-form';

export const SshAccountsModal: React.FC<SshAccountsModalProps> = ({ item, onClose }) => {
  const [accounts, setAccounts] = useState<SshAccount[]>([]);
  const [level, setLevel] = useState<AccessLevel>(accessLevelsFor(item.assetType)[0]);
  const [host, setHost] = useState(publicIp(item.specs) || item.primaryIp || '');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('');
  const onGoogleCloud = item.assetType === 'VIRTUAL_MACHINE' && !!item.connectionInfo?.cloud_metadata?.instanceId;
  const [secretType, setSecretType] = useState<SecretType>(onGoogleCloud ? 'googleCloud' : 'password');
  const isGoogleCloud = secretType === 'googleCloud';
  const [secret, setSecret] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api.getSshAccounts(item.id).then(setAccounts, (err: unknown) =>
        setError(errorMessage(err, 'Failed to load SSH accounts')),
      ),
    [item.id],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);
    try {
      await api.saveSshAccount(
        item.id,
        level,
        isGoogleCloud
          ? { secret: { googleCloud: null } }
          : {
              host,
              port: Number(port),
              username,
              secret: secretType === 'password' ? { password: secret } : { privateKey: secret },
            },
      );
      setSecret('');
      await load();
    } catch (err) {
      setError(errorMessage(err, 'Failed to save the SSH account'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (account: SshAccount) => {
    setError(null);
    const res = await api.deleteSshAccount(item.id, account.accessLevel);
    if (res.success) await load();
    else setError(res.error || 'Failed to delete the SSH account');
  };

  return (
    <Modal
      open
      onClose={onClose}
      busy={isSaving}
      size="lg"
      icon={SquareTerminal}
      title="SSH accounts"
      description={`${item.name}: people get their own account on the server, created through the account saved here for their access level.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSaving}>
            Close
          </Button>
          <Button variant="primary" type="submit" form={FORM_ID} loading={isSaving}>
            Save account
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}

        {accounts.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {accounts.map((account) => (
              <li key={account.accessLevel} className="flex items-center gap-3 px-3 py-2">
                <Badge tone={accessLevelTone(account.accessLevel)}>{accessLevelLabel(account.accessLevel, item.assetType)}</Badge>
                <span className="flex-1 min-w-0 truncate font-mono text-xs text-fg">
                  {account.username}@{account.host}:{account.port}
                </span>
                <IconButton
                  icon={Trash2}
                  label={`Delete the ${accessLevelLabel(account.accessLevel, item.assetType)} account`}
                  variant="danger-ghost"
                  size="sm"
                  onClick={() => void handleDelete(account)}
                />
              </li>
            ))}
          </ul>
        )}

        <form id={FORM_ID} onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Access level" hint="Saving replaces the account this level already has.">
            {({ id }) => (
              <Select
                id={id}
                keepOrder
                value={level}
                onChange={(e) => {
                  if (isAccessLevel(e.target.value)) setLevel(e.target.value);
                }}
              >
                {accessLevelsFor(item.assetType).map((l) => (
                  <option key={l} value={l}>
                    {accessLevelLabel(l, item.assetType)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field
            label="Sign in with"
            hint={isGoogleCloud ? 'Each person signs in with their own Google account when they open the terminal.' : undefined}
          >
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                keepOrder
                value={secretType}
                onChange={(e) => {
                  setSecretType(e.target.value as SecretType);
                  setSecret('');
                }}
              >
                {onGoogleCloud && <option value="googleCloud">Google account</option>}
                <option value="password">Password</option>
                <option value="privateKey">Private key</option>
              </Select>
            )}
          </Field>
          {!isGoogleCloud && (
            <>
              <Field label="Username" required hint="Must be root or have passwordless sudo.">
                {({ id, describedBy }) => (
                  <Input id={id} aria-describedby={describedBy} required autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} />
                )}
              </Field>
              <Field
                label="Host"
                required
                hint={publicIp(item.specs) ? `External ${publicIp(item.specs)} · Internal ${item.primaryIp || '—'}` : undefined}
              >
                {({ id, describedBy }) => <Input id={id} aria-describedby={describedBy} required value={host} onChange={(e) => setHost(e.target.value)} />}
              </Field>
              <Field label="Port" required>
                {({ id }) => (
                  <Input
                    id={id}
                    type="number"
                    required
                    min={1}
                    max={65535}
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                  />
                )}
              </Field>
              {secretType === 'password' ? (
                <Field label="Password" required>
                  {({ id }) => (
                    <Input
                      id={id}
                      type="password"
                      required
                      autoComplete="new-password"
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                    />
                  )}
                </Field>
              ) : (
                <Field label="Private key" required className="sm:col-span-2">
                  {({ id }) => (
                    <Textarea
                      id={id}
                      required
                      rows={5}
                      spellCheck={false}
                      className="font-mono text-xs"
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                    />
                  )}
                </Field>
              )}
            </>
          )}
        </form>
      </div>
    </Modal>
  );
};
