import React, { useState } from 'react';
import { Activity, Server, Settings } from 'lucide-react';
import { api, errorMessage } from '@/services/api';
import type { MonitorServer, MonitorService, MonitorSettings, MonitorState } from '@/services/api';
import { Alert, Button, Checkbox, Field, Input, Modal } from '@/components/ui';

interface FormModalProps {
  title: string;
  description?: string;
  icon: React.ElementType;
  submitLabel: string;
  onClose: () => void;
  onSaved: (state: MonitorState) => void;
  save: () => Promise<MonitorState>;
  children: React.ReactNode;
}

/** Form dialog that stays open and shows the server's reason when saving fails. */
const FormModal: React.FC<FormModalProps> = ({ title, description, icon, submitLabel, onClose, onSaved, save, children }) => {
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);
    try {
      onSaved(await save());
      onClose();
    } catch (err) {
      setError(errorMessage(err, 'Could not save'));
      setIsSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      description={description}
      icon={icon}
      busy={isSaving}
      footer={
        <>
          <Button onClick={onClose} disabled={isSaving}>
            Cancel
          </Button>
          <Button type="submit" form="monitor-form" variant="primary" loading={isSaving}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id="monitor-form" onSubmit={handleSubmit} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        {children}
      </form>
    </Modal>
  );
};

type ModalBase = Pick<FormModalProps, 'onClose' | 'onSaved'>;

export const ServerModal: React.FC<ModalBase & { server?: MonitorServer }> = ({ server, ...rest }) => {
  const [name, setName] = useState(server?.name ?? '');
  const [host, setHost] = useState(server?.host ?? '');

  return (
    <FormModal
      {...rest}
      title={server ? 'Edit server' : 'Add server'}
      icon={Server}
      submitLabel={server ? 'Save changes' : 'Add server'}
      save={() => api.saveMonitorServer({ name, host }, server?.id)}
    >
      <Field label="Name" required>
        {({ id }) => (
          <Input
            id={id}
            data-autofocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="DEV - Backend"
            maxLength={100}
            required
          />
        )}
      </Field>
      <Field label="Address" hint="IP address or hostname. It must be reachable from the PowerGrip backend." required>
        {({ id, describedBy }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder="10.0.0.12"
            className="font-mono"
            autoCapitalize="none"
            required
          />
        )}
      </Field>
    </FormModal>
  );
};

export const ServiceModal: React.FC<ModalBase & { server: MonitorServer; service?: MonitorService }> = ({
  server,
  service,
  ...rest
}) => {
  const [name, setName] = useState(service?.name ?? '');
  const [port, setPort] = useState(service ? String(service.port) : '');
  const [path, setPath] = useState(service?.path ?? '');
  const [https, setHttps] = useState(service?.https ?? false);

  return (
    <FormModal
      {...rest}
      title={service ? 'Edit service' : 'Add service'}
      description={`On ${server.name} (${server.host}). The service must be running: it is checked before it is saved.`}
      icon={Activity}
      submitLabel={service ? 'Save changes' : 'Check and add'}
      save={() => {
        const data = { name, port: Number(port), path, https };
        return service ? api.updateMonitorService(service.id, data) : api.addMonitorService(server.id, data);
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Name" required>
          {({ id }) => (
            <Input
              id={id}
              data-autofocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="api"
              maxLength={100}
              required
            />
          )}
        </Field>
        <Field label="Port" required>
          {({ id }) => (
            <Input
              id={id}
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="8080"
              required
            />
          )}
        </Field>
      </div>
      <Field label="Health path" hint="For example /health. Leave empty to only check that the port is open.">
        {({ id, describedBy }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            value={path}
            onChange={(e) => setPath(e.target.value)}
            className="font-mono"
            autoCapitalize="none"
          />
        )}
      </Field>
      <Checkbox
        label="Use HTTPS and watch the certificate expiry"
        checked={https}
        onChange={(e) => setHttps(e.target.checked)}
      />
    </FormModal>
  );
};

export const MonitorSettingsModal: React.FC<ModalBase & { settings: MonitorSettings; alertsAvailable: boolean }> = ({
  settings,
  alertsAvailable,
  ...rest
}) => {
  const [interval, setInterval] = useState(String(settings.intervalSeconds));
  const [timeout, setTimeout] = useState(String(settings.timeoutSeconds));
  const [alertsEnabled, setAlertsEnabled] = useState(settings.alertsEnabled);

  return (
    <FormModal
      {...rest}
      title="Monitoring settings"
      icon={Settings}
      submitLabel="Save changes"
      save={() =>
        api.updateMonitorSettings({
          intervalSeconds: Number(interval),
          timeoutSeconds: Number(timeout),
          alertsEnabled,
        })
      }
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Check every (seconds)" hint="5 to 3600" required>
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              data-autofocus
              type="number"
              min={5}
              max={3600}
              value={interval}
              onChange={(e) => setInterval(e.target.value)}
              required
            />
          )}
        </Field>
        <Field label="Timeout (seconds)" hint="1 to 30" required>
          {({ id, describedBy }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              type="number"
              min={1}
              max={30}
              value={timeout}
              onChange={(e) => setTimeout(e.target.value)}
              required
            />
          )}
        </Field>
      </div>
      <div className="space-y-1.5">
        <Checkbox
          label="Send Telegram alerts to the TimeBot admins"
          checked={alertsEnabled}
          disabled={!alertsAvailable && !alertsEnabled}
          onChange={(e) => setAlertsEnabled(e.target.checked)}
        />
        <p className="text-xs text-fg-subtle">
          {alertsAvailable
            ? 'Sent after 2 failed checks in a row, on recovery, and 14 days before a certificate expires. Turning this on sends a test message.'
            : 'Set TIMEBOT_TELEGRAM_TOKEN and TIMEBOT_ADMIN_CHAT_IDS on the backend to use alerts.'}
        </p>
      </div>
    </FormModal>
  );
};
