import React from 'react';
import type { Employee } from '@/types';
import { Badge, type Tone } from '@/components/ui';
import { normalizeRole } from '@/utils/permissions';

/** PowerGrip role of an employee. */
export const RoleBadge: React.FC<{ employee: Employee }> = ({ employee }) => {
  const role = normalizeRole(employee.metadata?.role);
  const tone: Tone = role === 'Admin' ? 'primary' : role === 'Manager' ? 'info' : 'neutral';
  return <Badge tone={tone}>{role}</Badge>;
};
