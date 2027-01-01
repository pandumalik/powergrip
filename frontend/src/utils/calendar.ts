/** Calendar math on `YYYY-MM-DD` texts, the value of a date field. In UTC, so clock changes cannot move a day. */
const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (date: Date) => date.toISOString().slice(0, 10);

/** Today on this device. */
export function today(now = new Date()): string {
  return toIso(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
}

export function addDays(iso: string, days: number): string {
  const date = toDate(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return toIso(date);
}

/** Same day in another month, or that month's last day when it is shorter. */
export function addMonths(iso: string, months: number): string {
  const date = toDate(iso);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return toIso(date);
}

/** Day of the week, Sunday is 0. */
export const weekday = (iso: string): number => toDate(iso).getUTCDay();

/** The six weeks, Sunday first, that show the month of this day. Always six, so the calendar keeps its height. */
export function monthDays(iso: string): string[] {
  const first = `${iso.slice(0, 8)}01`;
  const start = addDays(first, -weekday(first));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export const clampDate = (iso: string, min?: string, max?: string): string =>
  min && iso < min ? min : max && iso > max ? max : iso;

export const formatDate = (iso: string, options: Intl.DateTimeFormatOptions): string =>
  toDate(iso).toLocaleDateString(undefined, { ...options, timeZone: 'UTC' });
