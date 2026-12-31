import React from 'react';
import type { Employee } from '@/types';
import { Avatar, humanize } from '@/components/ui';

/**
 * Employee avatar with an employment-status ring. The shared Avatar has no
 * info ring, so "on leave" is drawn with an info-colored ring here.
 */
export const EmployeeAvatar: React.FC<{ employee: Employee; size?: 'sm' | 'md' | 'lg' }> = ({ employee, size = 'md' }) => {
  const status = employee.employmentStatus;
  const name = `${employee.firstName} ${employee.lastName}`;
  const ring =
    status === 'ACTIVE'
      ? 'success'
      : status === 'PROBATION'
        ? 'warning'
        : status === 'TERMINATED' || status === 'RESIGNED'
          ? 'danger'
          : status === 'ON_LEAVE'
            ? undefined
            : 'neutral';
  return (
    <span className="relative inline-flex shrink-0" title={`Status: ${humanize(status)}`}>
      <Avatar
        name={name}
        src={employee.metadata?.avatar}
        size={size}
        ring={ring}
        className={status === 'ON_LEAVE' ? 'ring-2 ring-info ring-offset-2 ring-offset-surface' : undefined}
      />
      <span className="sr-only">Status: {humanize(status)}</span>
    </span>
  );
};
