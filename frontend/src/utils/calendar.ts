const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (date: Date) => date.toISOString().slice(0, 10);

export function today(now = new Date()): string {
  return toIso(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
}

export function addDays(iso: string, days: number): string {
  const date = toDate(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return toIso(date);
}

export function addMonths(iso: string, months: number): string {
  const date = toDate(iso);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return toIso(date);
}

export const weekday = (iso: string): number => toDate(iso).getUTCDay();

export function monthDays(iso: string): string[] {
  const first = `${iso.slice(0, 8)}01`;
  const start = addDays(first, -weekday(first));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export const clampDate = (iso: string, min?: string, max?: string): string =>
  min && iso < min ? min : max && iso > max ? max : iso;

export const formatDate = (iso: string, options: Intl.DateTimeFormatOptions): string =>
  toDate(iso).toLocaleDateString(undefined, { ...options, timeZone: 'UTC' });
