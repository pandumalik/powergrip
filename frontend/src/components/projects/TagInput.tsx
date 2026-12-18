import React from 'react';
import { X } from 'lucide-react';
import { Field, Input } from '@/components/ui';
import type { ProjectRole, ProjectStatus, ProjectType } from '@/types';

export const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  INFRA_MIGRATION: 'Infrastructure migration',
  MANAGED_DEVOPS: 'Managed DevOps and SRE',
  CLOUD_ARCHITECTURE: 'Cloud architecture',
  SECURITY_AUDIT: 'Security audit',
  INTERNAL_TOOLING: 'Internal tooling',
};

export const PROJECT_STATUSES: ProjectStatus[] = [
  'INITIATION',
  'PLANNING',
  'IN_PROGRESS',
  'MAINTENANCE',
  'COMPLETED',
  'ON_HOLD',
];

export const PROJECT_ROLE_LABELS: Partial<Record<ProjectRole, string>> = {
  LEAD_ARCHITECT: 'Lead architect',
  SENIOR_SRE: 'Senior SRE',
  DEVOPS_ENGINEER: 'DevOps engineer',
  SECURITY_ANALYST: 'Security analyst',
  PROJECT_MANAGER: 'Project manager',
};

interface TagInputProps {
  label: string;
  tags: string[];
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onRemove: (tag: string) => void;
  placeholder?: string;
  disabled?: boolean;
}

/** Text input that turns comma/Enter separated values into removable chips. */
export const TagInput: React.FC<TagInputProps> = ({
  label,
  tags,
  value,
  onChange,
  onKeyDown,
  onRemove,
  placeholder,
  disabled = false,
}) => (
  <Field label={label} hint={disabled ? undefined : 'Separate tags with a comma or press Enter.'}>
    {({ id, describedBy }) => (
      <div className="space-y-2">
        {!disabled && (
          <Input
            id={id}
            aria-describedby={describedBy}
            type="text"
            placeholder={placeholder}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
          />
        )}
        {tags.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5" aria-label={`${label} added`}>
            {tags.map((t) => (
              <li
                key={t}
                className={`inline-flex items-center gap-1 h-7 pl-2 ${disabled ? 'pr-2' : 'pr-0.5'} rounded-md border border-line bg-surface-2 text-xs font-medium text-fg-muted max-w-full`}
              >
                <span className="truncate">{t}</span>
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => onRemove(t)}
                    aria-label={`Remove tag ${t}`}
                    title={`Remove ${t}`}
                    className="inline-flex items-center justify-center w-6 h-6 rounded text-fg-subtle hover:text-danger hover:bg-danger/10 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : disabled ? (
          <p className="text-sm text-fg-subtle">No tags.</p>
        ) : null}
      </div>
    )}
  </Field>
);
