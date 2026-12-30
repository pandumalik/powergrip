import React, { useState } from 'react';
import { FolderGit2 } from 'lucide-react';
import { Alert, Button, Field, Input, Modal, Select, Textarea } from '@/components/ui';
import { useOnDemand } from '@/hooks/useOnDemand';
import { api, errorMessage } from '@/services/api';
import type { Project, ProjectType } from '@/types';
import { splitCommaTags, withPendingTag } from './tags';
import { PROJECT_TYPE_LABELS, TagInput } from './TagInput';

const FORM_ID = 'create-project-form';
const CREATE_TYPES: ProjectType[] = ['INFRA_MIGRATION', 'MANAGED_DEVOPS', 'CLOUD_ARCHITECTURE', 'SECURITY_AUDIT'];

interface ProjectCreateModalProps {
  onClose: () => void;
  onCreated: (project: Project) => void;
}

const today = () => new Date().toISOString().split('T')[0];

export const ProjectCreateModal: React.FC<ProjectCreateModalProps> = ({ onClose, onCreated }) => {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const clients = useOnDemand('clients', api.getClients);
  const [pickedClientId, setClientId] = useState<string | null>(null);
  const clientId = pickedClientId ?? clients.data[0]?.id ?? '';
  const [projectType, setProjectType] = useState<ProjectType>('INFRA_MIGRATION');
  const [startDate, setStartDate] = useState(today());
  const [endDate, setEndDate] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [dateError, setDateError] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleTagInputChange = (val: string) => {
    const { tags: next, remainder } = splitCommaTags(val, tags);
    setTags(next);
    setTagInput(remainder);
  };

  const handleTagInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const trimmed = tagInput.trim();
      if (trimmed && !tags.includes(trimmed)) {
        setTags([...tags, trimmed]);
        setTagInput('');
      }
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setTags(tags.filter((t) => t !== tagToRemove));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !code) return;

    if (!clientId) {
      setSubmitError('Select a client owner for this project.');
      return;
    }

    if (endDate && endDate < startDate) {
      setDateError('Target end date cannot be earlier than start date.');
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const created = await api.createProject({
        name,
        code,
        clientId,
        projectType,
        startDate,
        endDate: endDate || undefined,
        description: description || undefined,
        tags: withPendingTag(tags, tagInput),
      });
      onCreated(created);
    } catch (err) {
      setSubmitError(errorMessage(err, 'Failed to create project'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      busy={isSubmitting}
      size="lg"
      icon={FolderGit2}
      title="New project"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" form={FORM_ID} variant="primary" loading={isSubmitting}>
            Create project
          </Button>
        </>
      }
    >
      <form id={FORM_ID} onSubmit={handleCreate} className="space-y-4">
        {submitError && <Alert tone="danger">{submitError}</Alert>}

        <Field label="Project name" required>
          {({ id }) => (
            <Input
              id={id}
              type="text"
              required
              placeholder="Fintech core Kubernetes migration"
              value={name}
              onChange={(e) => setName(e.target.value)}
              data-autofocus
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
                placeholder="PRJ-FINTECH-01"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="font-mono"
              />
            )}
          </Field>
          <Field label="Client" required error={clients.error ?? undefined}>
            {({ id }) => (
              <Select
                id={id}
                value={clientId}
                onChange={(e) => {
                  setSubmitError(null);
                  setClientId(e.target.value);
                }}
              >
                {clients.data.length === 0 && (
                  <option value="">{clients.isLoading ? 'Loading clients…' : 'No clients available'}</option>
                )}
                {clients.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>

        <Field label="Project type">
          {({ id }) => (
            <Select id={id} value={projectType} onChange={(e) => setProjectType(e.target.value as ProjectType)}>
              {CREATE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {PROJECT_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Start date" required>
            {({ id }) => (
              <Input
                id={id}
                type="date"
                required
                value={startDate}
                onChange={(e) => {
                  setDateError('');
                  setStartDate(e.target.value);
                }}
              />
            )}
          </Field>
          <Field label="Target end date" hint="Optional" error={dateError || undefined}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                type="date"
                min={startDate}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                value={endDate}
                onChange={(e) => {
                  setDateError('');
                  setEndDate(e.target.value);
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
              placeholder="Scope, objectives and deliverables"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          )}
        </Field>

        <TagInput
          label="Tags"
          tags={tags}
          value={tagInput}
          onChange={handleTagInputChange}
          onKeyDown={handleTagInputKeyDown}
          onRemove={handleRemoveTag}
          placeholder="AWS, PCI-DSS, Kubernetes"
        />
      </form>
    </Modal>
  );
};
