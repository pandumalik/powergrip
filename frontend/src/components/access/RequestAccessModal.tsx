import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import { Alert, Button, Field, Modal, Select, Textarea } from '@/components/ui';
import { useOnDemand } from '@/hooks/useOnDemand';
import { api, errorMessage } from '@/services/api';
import type { AccessLevel, AuthUser } from '@/types';
import type { RolePermissions } from '@/utils/permissions';
import { accessLevelLabel, accessLevelsFor, isAccessLevel } from './grantUtils';

interface RequestAccessModalProps {
  currentUser: AuthUser | null;
  permissions: RolePermissions;
  onClose: () => void;
  onSubmitted: () => Promise<void> | void;
}

export const RequestAccessModal: React.FC<RequestAccessModalProps> = ({
  currentUser,
  permissions,
  onClose,
  onSubmitted,
}) => {
  const isEmployee = permissions.role === 'Employee';
  const [employeeId, setEmployeeId] = useState(currentUser?.id || '');
  const employees = useOnDemand('employees', api.getEmployees, !isEmployee);
  const inventories = useOnDemand('inventories', api.getInventories);
  const [pickedInventoryId, setInventoryId] = useState<string | null>(null);
  const inventoryId = pickedInventoryId ?? inventories.data[0]?.id ?? '';
  const assetType = inventories.data.find((i) => i.id === inventoryId)?.assetType;
  const levels = accessLevelsFor(assetType);
  const [pickedLevel, setAccessLevel] = useState<AccessLevel>('READ_WRITE');
  const accessLevel = levels.includes(pickedLevel) ? pickedLevel : levels[0];
  const [durationHours, setDurationHours] = useState(4);
  const [justification, setJustification] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inventoryId || !justification) {
      setRequestError('Please select a target asset and provide a business justification.');
      return;
    }

    setIsSubmitting(true);
    setRequestError(null);
    try {
      await api.requestAccess({
        employeeId: isEmployee ? undefined : employeeId || undefined,
        inventoryId,
        accessLevel,
        grantType: 'TEMPORARY_TIMED',
        durationHours: Number(durationHours),
        justification,
      });
      onClose();
      await onSubmitted();
    } catch (err) {
      setRequestError(errorMessage(err, 'Failed to submit access request'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const selfInDirectory = employees.data.some((emp) => emp.id === currentUser?.id);

  return (
    <Modal
      open
      onClose={onClose}
      busy={isSubmitting}
      icon={Lock}
      title="Request access"
      description="Time-bound access is granted after approval."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" form="request-access-form" variant="primary" loading={isSubmitting}>
            Submit request
          </Button>
        </>
      }
    >
      <form id="request-access-form" onSubmit={handleRequest} className="space-y-4">
        {requestError && <Alert tone="danger">{requestError}</Alert>}

        {isEmployee ? (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-fg-muted">Requester</p>
            <div className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm min-w-0">
              <p className="text-fg truncate">{currentUser?.name}</p>
              <p className="text-xs text-fg-subtle truncate">{currentUser?.email}</p>
            </div>
          </div>
        ) : (
          <Field label="Requester" error={employees.error ?? undefined}>
            {({ id }) => (
              <Select id={id} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                {!selfInDirectory && currentUser && (
                  <option value={currentUser.id}>
                    {currentUser.name} — {currentUser.jobTitle} (you)
                  </option>
                )}
                {employees.data.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.firstName} {emp.lastName} — {emp.jobTitle} ({emp.department?.name || 'Engineering'})
                  </option>
                ))}
                {employees.data.length === 0 && !currentUser && <option value="">No employees found in directory</option>}
              </Select>
            )}
          </Field>
        )}

        <Field
          label="Asset"
          required
          error={inventories.error ?? undefined}
          hint={
            !inventories.isLoading && inventories.data.length === 0
              ? 'No assets yet. Add inventory items or import them from GCP first.'
              : undefined
          }
        >
          {({ id, describedBy }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              value={inventoryId}
              onChange={(e) => setInventoryId(e.target.value)}
              required
            >
              <option value="">{inventories.isLoading ? 'Loading assets…' : 'Select an asset…'}</option>
              {inventories.data.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.assetTag} · {i.provider} · {i.primaryIp || '—'})
                </option>
              ))}
            </Select>
          )}
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field
            label="Access level"
            hint={accessLevel === 'ROOT_SUPERADMIN' ? 'Must be approved by an Admin.' : undefined}
          >
            {({ id, describedBy }) => (
              <Select
                keepOrder
                id={id}
                aria-describedby={describedBy}
                value={accessLevel}
                onChange={(e) => {
                  const v = e.target.value;
                  if (isAccessLevel(v)) setAccessLevel(v);
                }}
              >
                {levels.map((level) => (
                  <option key={level} value={level}>
                    {accessLevelLabel(level, assetType)}
                  </option>
                ))}
              </Select>
            )}
          </Field>

          <Field label="Duration">
            {({ id }) => (
              <Select keepOrder id={id} value={durationHours} onChange={(e) => setDurationHours(Number(e.target.value))}>
                <option value={1}>1 hour</option>
                <option value={2}>2 hours</option>
                <option value={4}>4 hours (standard)</option>
                <option value={8}>8 hours</option>
                <option value={24}>24 hours</option>
              </Select>
            )}
          </Field>
        </div>

        <Field label="Justification" required hint="Include the reason and a ticket reference.">
          {({ id, describedBy }) => (
            <Textarea
              id={id}
              aria-describedby={describedBy}
              rows={3}
              required
              placeholder="e.g. Apply security patch on Kubernetes master nodes (INC-9912)"
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
            />
          )}
        </Field>
      </form>
    </Modal>
  );
};
