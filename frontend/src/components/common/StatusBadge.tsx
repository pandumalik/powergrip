import React from 'react';
import { Badge, humanize, type Tone } from '@/components/ui';

interface StatusBadgeProps {
  status: string;
  /** Overrides the displayed text (defaults to a humanized status). */
  label?: React.ReactNode;
  /** Show the leading status dot for colored tones. Defaults to true. */
  dot?: boolean;
  className?: string;
}

/** Status → tone. Covers every enum rendered through StatusBadge across the app. */
const TONES: Record<string, Tone> = {
  // Healthy / approved / running
  ACTIVE: 'success',
  APPROVED: 'success',
  IN_PROGRESS: 'success',
  COMPLETED: 'success',
  PROD: 'success',
  // Pending / transitional
  PENDING: 'warning',
  ENDORSED: 'warning',
  INITIATION: 'warning',
  PLANNING: 'warning',
  ON_HOLD: 'warning',
  STAGING: 'warning',
  MAINTENANCE: 'warning',
  PROVISIONING: 'warning',
  PROBATION: 'warning',
  ON_LEAVE: 'warning',
  PROSPECT: 'warning',
  RENEWAL_PENDING: 'warning',
  // Ended / blocked / destructive
  REJECTED: 'danger',
  REVOKED: 'danger',
  EXPIRED: 'danger',
  TERMINATED: 'danger',
  CANCELLED: 'danger',
  ISOLATED: 'danger',
  SUSPENDED: 'danger',
  // Elevated access levels
  ADMIN: 'accent',
  ROOT_SUPERADMIN: 'accent',
  // Client scope
  CLIENT: 'info',
};

/** Display labels where humanize() would mangle acronyms or brand names. */
const LABELS: Record<string, string> = {
  AWS: 'AWS',
  GCP: 'GCP',
  ALI_CLOUD: 'Alibaba Cloud',
  DIGITAL_OCEAN: 'DigitalOcean',
  AZURE: 'Azure',
  ON_PREMISE: 'On-premise',
  VPN_GATEWAY: 'VPN gateway',
  NETWORK_VPC: 'Network VPC',
  QA: 'QA',
  DR: 'DR',
};

export const statusTone = (status: string | null | undefined): Tone => (status && TONES[status]) || 'neutral';

export const statusLabel = (status: string | null | undefined): string =>
  (status && LABELS[status]) || humanize(status);

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, label, dot = true, className }) => {
  const tone = statusTone(status);
  return (
    <Badge tone={tone} dot={dot && tone !== 'neutral'} className={className}>
      {label ?? statusLabel(status)}
    </Badge>
  );
};
