import React, { useState } from 'react';
import { FolderGit2, Trash2, UserPlus, Users } from 'lucide-react';
import { Alert, Avatar, Badge, Button, Field, IconButton, Input, Modal, Select, Textarea, humanize } from '@/components/ui';
import { useOnDemand } from '@/hooks/useOnDemand';
import { api, errorMessage } from '@/services/api';
import type { RolePermissions } from '@/utils/permissions';
import type {
  AssignedMember,
  Employee,
  Project,
  ProjectRole,
  ProjectStatus,
  ProjectType,
  UpdatePayload,
} from '@/types';
import { splitCommaTags, withPendingTag } from './tags';
import { PROJECT_ROLE_LABELS, PROJECT_STATUSES, PROJECT_TYPE_LABELS, TagInput } from './TagInput';

const FORM_ID = 'edit-project-form';

interface ProjectEditModalProps {
  project: Project;
  employees: Employee[];
  permissions: RolePermissions;
  onClose: () => void;
  onSaved: (updated: Project) => void;
  onDeleteRequest: (project: Project) => void;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Builds a PUT payload containing only the fields the user changed.
 * Optional fields the user emptied are sent as explicit `null` ("clear").
 */
function buildProjectUpdate(original: Project, draft: Project, tags: string[]): UpdatePayload<Project> {
  const payload: UpdatePayload<Project> = {};
  if (draft.name !== original.name) payload.name = draft.name;
  if (draft.code !== original.code) payload.code = draft.code;
  if (draft.status !== original.status) payload.status = draft.status;
  if (draft.projectType !== original.projectType) payload.projectType = draft.projectType;
  if (draft.clientId !== original.clientId) payload.clientId = draft.clientId;
  if (draft.startDate !== original.startDate) payload.startDate = draft.startDate;
  if ((draft.endDate || '') !== (original.endDate || '')) payload.endDate = draft.endDate || null;
  if ((draft.description || '') !== (original.description || '')) payload.description = draft.description || null;
  if (!sameJson(tags, original.tags ?? [])) payload.tags = tags;
  if (!sameJson(draft.assignedMembers ?? [], original.assignedMembers ?? [])) {
    payload.assignedMembers = draft.assignedMembers ?? [];
  }
  return payload;
}

export const ProjectEditModal: React.FC<ProjectEditModalProps> = ({
  project,
  employees,
  permissions,
  onClose,
  onSaved,
  onDeleteRequest,
}) => {
  const clients = useOnDemand('clients', api.getClients);
  const [editingProject, setEditingProject] = useState<Project>(() => ({ ...project }));
  const [newMemberEmpId, setNewMemberEmpId] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<ProjectRole>('DEVOPS_ENGINEER');
  const [editTagInput, setEditTagInput] = useState('');
  const [editDateError, setEditDateError] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Comma-separated tag auto-handler for Edit Modal
  const handleEditTagInputChange = (val: string) => {
    const { tags, remainder } = splitCommaTags(val, editingProject.tags || []);
    if (tags !== (editingProject.tags || [])) setEditingProject({ ...editingProject, tags });
    setEditTagInput(remainder);
  };

  const handleEditTagInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const trimmed = editTagInput.trim();
      const currentTags = editingProject.tags || [];
      if (trimmed && !currentTags.includes(trimmed)) {
        setEditingProject({ ...editingProject, tags: [...currentTags, trimmed] });
        setEditTagInput('');
      }
    }
  };

  const handleRemoveEditTag = (tagToRemove: string) => {
    const currentTags = editingProject.tags || [];
    setEditingProject({
      ...editingProject,
      tags: currentTags.filter((t) => t !== tagToRemove),
    });
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;

    if (editingProject.endDate && editingProject.endDate < editingProject.startDate) {
      setEditDateError('Target end date cannot be earlier than start date.');
      return;
    }

    const finalTags = withPendingTag(editingProject.tags || [], editTagInput);
    const payload = buildProjectUpdate(project, editingProject, finalTags);
    if (Object.keys(payload).length === 0) {
      onClose();
      return;
    }

    setIsSaving(true);
    setSubmitError(null);
    try {
      const updated = await api.updateProject(project.id, payload);
      onSaved(updated);
    } catch (err) {
      setSubmitError(errorMessage(err, 'Failed to update project'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddMemberToEditing = () => {
    if (!newMemberEmpId) return;
    const current = editingProject.assignedMembers || [];
    const updated: AssignedMember[] = [
      ...current.filter((m) => m.employeeId !== newMemberEmpId),
      {
        employeeId: newMemberEmpId,
        role: newMemberRole,
        assignedAt: new Date().toISOString(),
        isActive: true,
      },
    ];
    setEditingProject({ ...editingProject, assignedMembers: updated });
    setNewMemberEmpId('');
  };

  const handleRemoveMemberFromEditing = (empId: string) => {
    const updated = (editingProject.assignedMembers || []).filter((m) => m.employeeId !== empId);
    setEditingProject({ ...editingProject, assignedMembers: updated });
  };

  const canEdit = permissions.canEditProject;
  const members = editingProject.assignedMembers || [];

  return (
    <Modal
      open
      onClose={onClose}
      busy={isSaving}
      size="lg"
      icon={FolderGit2}
      title={canEdit ? 'Edit project' : 'Project details'}
      description={project.name}
      footer={
        <>
          {permissions.canDeleteProject && (
            <Button variant="danger-ghost" icon={Trash2} onClick={() => onDeleteRequest(project)} className="sm:mr-auto">
              Delete project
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
      <form id={FORM_ID} onSubmit={handleUpdate} className="space-y-4">
        {submitError && <Alert tone="danger">{submitError}</Alert>}
        {!canEdit && <p className="text-xs text-fg-subtle">You have read-only access to this project.</p>}

        <Field label="Project name" required>
          {({ id }) => (
            <Input
              id={id}
              type="text"
              required
              readOnly={!canEdit}
              value={editingProject.name}
              onChange={(e) => setEditingProject({ ...editingProject, name: e.target.value })}
            />
          )}
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Project code" required>
            {({ id }) => (
              <Input
                id={id}
                type="text"
                required
                readOnly={!canEdit}
                value={editingProject.code}
                onChange={(e) => setEditingProject({ ...editingProject, code: e.target.value })}
                className="font-mono"
              />
            )}
          </Field>
          <Field label="Status">
            {({ id }) => (
              <Select
                id={id}
                disabled={!canEdit}
                value={editingProject.status}
                onChange={(e) => setEditingProject({ ...editingProject, status: e.target.value as ProjectStatus })}
              >
                {PROJECT_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {humanize(st)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Project type">
            {({ id }) => (
              <Select
                id={id}
                disabled={!canEdit}
                value={editingProject.projectType}
                onChange={(e) => setEditingProject({ ...editingProject, projectType: e.target.value as ProjectType })}
              >
                {(Object.keys(PROJECT_TYPE_LABELS) as ProjectType[]).map((t) => (
                  <option key={t} value={t}>
                    {PROJECT_TYPE_LABELS[t]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Client" error={clients.error ?? undefined}>
            {({ id }) => (
              <Select
                id={id}
                disabled={!canEdit}
                value={editingProject.clientId}
                onChange={(e) => setEditingProject({ ...editingProject, clientId: e.target.value })}
              >
                {!clients.data.some((c) => c.id === editingProject.clientId) && (
                  <option value={editingProject.clientId}>{project.client?.name || 'Current client'}</option>
                )}
                {clients.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Start date" required>
            {({ id }) => (
              <Input
                id={id}
                type="date"
                required
                readOnly={!canEdit}
                value={editingProject.startDate}
                onChange={(e) => {
                  setEditDateError('');
                  setEditingProject({ ...editingProject, startDate: e.target.value });
                }}
              />
            )}
          </Field>
          <Field label="Target end date" error={editDateError || undefined}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                type="date"
                min={editingProject.startDate}
                readOnly={!canEdit}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                value={editingProject.endDate || ''}
                onChange={(e) => {
                  setEditDateError('');
                  setEditingProject({ ...editingProject, endDate: e.target.value || undefined });
                }}
              />
            )}
          </Field>
        </div>

        <Field label="Description">
          {({ id }) => (
            <Textarea
              id={id}
              rows={3}
              readOnly={!canEdit}
              placeholder="Scope, objectives and constraints"
              value={editingProject.description || ''}
              onChange={(e) => setEditingProject({ ...editingProject, description: e.target.value })}
            />
          )}
        </Field>

        <TagInput
          label="Tags"
          disabled={!canEdit}
          tags={editingProject.tags || []}
          value={editTagInput}
          onChange={handleEditTagInputChange}
          onKeyDown={handleEditTagInputKeyDown}
          onRemove={handleRemoveEditTag}
          placeholder="Kubernetes, AWS, ISO 27001"
        />

        <section aria-labelledby="project-members-heading" className="pt-4 border-t border-line space-y-3">
          <div className="flex items-center gap-2">
            <h3 id="project-members-heading" className="text-sm font-semibold text-fg">
              Team members
            </h3>
            <Badge tone="neutral">{members.length}</Badge>
          </div>

          {permissions.canAssignSquadMembers && (
            <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_11rem_auto] gap-2 items-end">
              <Field label="Employee">
                {({ id }) => (
                  <Select id={id} value={newMemberEmpId} onChange={(e) => setNewMemberEmpId(e.target.value)}>
                    <option value="">Select employee</option>
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.firstName} {emp.lastName} ({emp.jobTitle})
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Role">
                {({ id }) => (
                  <Select id={id} value={newMemberRole} onChange={(e) => setNewMemberRole(e.target.value as ProjectRole)}>
                    {(Object.keys(PROJECT_ROLE_LABELS) as ProjectRole[]).map((r) => (
                      <option key={r} value={r}>
                        {PROJECT_ROLE_LABELS[r]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Button icon={UserPlus} onClick={handleAddMemberToEditing} disabled={!newMemberEmpId}>
                Add
              </Button>
            </div>
          )}

          {members.length === 0 ? (
            <div className="flex items-center gap-2 text-sm text-fg-subtle">
              <Users className="w-4 h-4" aria-hidden />
              No team members assigned.
            </div>
          ) : (
            <ul className="rounded-lg border border-line divide-y divide-line max-h-60 overflow-y-auto">
              {members.map((m, idx) => {
                const emp = employees.find((e) => e.id === m.employeeId);
                const name = emp ? `${emp.firstName} ${emp.lastName}` : m.employeeId;
                return (
                  <li key={idx} className="flex items-center gap-3 pl-3 pr-1 py-1.5 min-h-[3rem]">
                    <Avatar name={name} size="sm" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-fg truncate">{name}</p>
                      <p className="text-xs text-fg-subtle truncate">{humanize(m.role)}</p>
                    </div>
                    {permissions.canAssignSquadMembers && (
                      <IconButton
                        icon={Trash2}
                        label={`Remove ${name}`}
                        variant="danger-ghost"
                        onClick={() => handleRemoveMemberFromEditing(m.employeeId)}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </form>
    </Modal>
  );
};
