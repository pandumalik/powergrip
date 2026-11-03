import type { AccessGrant, AccessLevel } from '@/types';
import type { Tone } from '@/components/ui';

/** Display name of the grant's employee, falling back to email, then to `fallback`. */
export function grantEmployeeName(grant: AccessGrant, fallback: string): string {
  const emp = grant.employee;
  if (!emp) return fallback;
  return `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.email;
}

export const ACCESS_LEVELS: AccessLevel[] = ['READ_ONLY', 'OPERATOR', 'READ_WRITE', 'ADMIN', 'ROOT_SUPERADMIN'];

export const isAccessLevel = (v: string): v is AccessLevel => (ACCESS_LEVELS as string[]).includes(v);

/** Risk tone of an access level: admin-type access is danger, write access warning. */
export function accessLevelTone(level: string): Tone {
  if (level === 'ROOT_SUPERADMIN' || level === 'ADMIN') return 'danger';
  if (level === 'READ_WRITE' || level === 'OPERATOR') return 'warning';
  return 'neutral';
}

/** Tone for an audit log action string such as ACCESS_APPROVED or GRANT_REVOKED. */
export function auditActionTone(action: string): Tone {
  const a = action.toUpperCase();
  if (/(REJECT|REVOK|CANCEL|DELET|DENY|OFFBOARD|EXPIRE)/.test(a)) return 'danger';
  if (/(APPROV|GRANT|ACTIV|LOGIN|ENDORS)/.test(a)) return 'success';
  if (/(REQUEST|PENDING|UPDATE|EDIT)/.test(a)) return 'warning';
  return 'neutral';
}

export interface GrantValidity {
  label: string;
  detail?: string;
  tone: Tone;
}

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Human-readable validity window and time remaining for a grant. */
export function grantValidity(grant: AccessGrant, now: number = Date.now()): GrantValidity {
  if (grant.grantType === 'PERMANENT') return { label: 'No expiry', tone: 'neutral' };
  if (!grant.validUntil) return { label: 'Timed', detail: 'Expiry set on approval', tone: 'neutral' };
  const ms = new Date(grant.validUntil).getTime() - now;
  const detail = `Until ${formatDateTime(grant.validUntil)}`;
  if (Number.isNaN(ms)) return { label: 'Timed', tone: 'neutral' };
  if (ms <= 0) return { label: 'Expired', detail, tone: 'danger' };
  const totalMinutes = Math.floor(ms / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const label =
    days > 0 ? `${days}d ${hours}h left` : hours > 0 ? `${hours}h ${minutes}m left` : `${Math.max(1, minutes)}m left`;
  return { label, detail, tone: ms < 60 * 60000 ? 'warning' : 'success' };
}

export { formatDateTime };
