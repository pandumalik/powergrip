import React, { useState } from 'react';
import { errorMessage } from '@/services/api';
import type { Department, Employee, EmploymentStatus, UpdatePayload } from '@/types';
import { Save, Edit3 } from 'lucide-react';
import { Alert, Button, Field, Input, Modal, Select } from '@/components/ui';

type EmployeeForm = Pick<
  Employee,
  'firstName' | 'lastName' | 'jobTitle' | 'email' | 'employmentStatus' | 'departmentId' | 'managerId'
>;

/**
 * Builds a PUT payload containing only the fields the user changed. Optional
 * relations are sent as `null` only when the user explicitly cleared them.
 */
export function buildEmployeeChanges(original: Employee, form: EmployeeForm): UpdatePayload<Employee> {
  const changes: UpdatePayload<Employee> = {};
  if (form.firstName !== original.firstName) changes.firstName = form.firstName;
  if (form.lastName !== original.lastName) changes.lastName = form.lastName;
  if (form.jobTitle !== original.jobTitle) changes.jobTitle = form.jobTitle;
  if (form.email !== original.email) changes.email = form.email;
  if (form.employmentStatus !== original.employmentStatus) changes.employmentStatus = form.employmentStatus;
  if ((form.departmentId || '') !== (original.departmentId || '')) changes.departmentId = form.departmentId || null;
  if ((form.managerId || '') !== (original.managerId || '')) changes.managerId = form.managerId || null;
  return changes;
}

interface EditEmployeeModalProps {
  employee: Employee;
  employees: Employee[];
  departments: Department[];
  onClose: () => void;
  /** Persists the changed fields; rejects with the backend error (e.g. 400 on a hierarchy cycle). */
  onSave: (changes: UpdatePayload<Employee>) => Promise<void>;
}

export const EditEmployeeModal: React.FC<EditEmployeeModalProps> = ({
  employee,
  employees,
  departments,
  onClose,
  onSave,
}) => {
  const [form, setForm] = useState<EmployeeForm>(() => ({
    firstName: employee.firstName,
    lastName: employee.lastName,
    jobTitle: employee.jobTitle,
    email: employee.email,
    employmentStatus: employee.employmentStatus,
    departmentId: employee.departmentId,
    managerId: employee.managerId,
  }));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const locked = (field: keyof EmployeeForm) => employee.directoryFields.includes(field);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const changes = buildEmployeeChanges(employee, form);
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      await onSave(changes);
    } catch (err) {
      setError(errorMessage(err, 'Failed to update employee'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      busy={isSaving}
      icon={Edit3}
      title="Edit employee"
      description={`${employee.firstName} ${employee.lastName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSaving}>
            Cancel
          </Button>
          <Button type="submit" form="edit-employee-form" variant="primary" icon={Save} loading={isSaving}>
            Save changes
          </Button>
        </>
      }
    >
      <form id="edit-employee-form" onSubmit={handleSubmit} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        {employee.directoryFields.length > 0 && (
          <p className="text-xs text-fg-subtle">Greyed out fields come from Keycloak. Change them there.</p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="First name" required>
            {({ id }) => (
              <Input
                id={id}
                type="text"
                required
                disabled={locked('firstName')}
                value={form.firstName}
                onChange={(e) => setForm({ ...form, firstName: e.target.value })}
              />
            )}
          </Field>
          <Field label="Last name" required>
            {({ id }) => (
              <Input
                id={id}
                type="text"
                required
                disabled={locked('lastName')}
                value={form.lastName}
                onChange={(e) => setForm({ ...form, lastName: e.target.value })}
              />
            )}
          </Field>
        </div>

        <Field label="Job title" required>
          {({ id }) => (
            <Input
              id={id}
              type="text"
              required
              disabled={locked('jobTitle')}
              value={form.jobTitle}
              onChange={(e) => setForm({ ...form, jobTitle: e.target.value })}
            />
          )}
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Email" required>
            {({ id }) => (
              <Input
                id={id}
                type="email"
                required
                disabled={locked('email')}
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            )}
          </Field>
          <Field label="Employment status">
            {({ id }) => (
              <Select
                id={id}
                value={form.employmentStatus}
                onChange={(e) => setForm({ ...form, employmentStatus: e.target.value as EmploymentStatus })}
              >
                <option value="ACTIVE">Active</option>
                <option value="PROBATION">Probation</option>
                <option value="ON_LEAVE">On leave</option>
                <option value="TERMINATED">Terminated</option>
                <option value="RESIGNED">Resigned</option>
              </Select>
            )}
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Department">
            {({ id }) => (
              <Select
                id={id}
                disabled={locked('departmentId')}
                value={form.departmentId || ''}
                onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
              >
                <option value="">None</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Reports to">
            {({ id }) => (
              <Select
                id={id}
                disabled={locked('managerId')}
                value={form.managerId || ''}
                onChange={(e) => setForm({ ...form, managerId: e.target.value })}
              >
                <option value="">No manager</option>
                {employee.manager && !employees.some((e) => e.id === employee.managerId) && (
                  <option value={employee.managerId}>
                    {employee.manager.firstName} {employee.manager.lastName} (archived)
                  </option>
                )}
                {employees
                  .filter((e) => e.id !== employee.id)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.firstName} {m.lastName} ({m.jobTitle})
                    </option>
                  ))}
              </Select>
            )}
          </Field>
        </div>
      </form>
    </Modal>
  );
};
