export type NavTab = 'dashboard' | 'clients' | 'projects' | 'inventories' | 'access' | 'employees' | 'timesheets' | 'monitoring' | 'settings';

const VALID_TABS = new Set<NavTab>(['dashboard', 'clients', 'projects', 'inventories', 'access', 'employees', 'timesheets', 'monitoring', 'settings']);

export function parseTabFromHash(hash: string): NavTab | null {
  const cleaned = hash.replace(/^#\/?/, '').split(/[?#]/)[0].trim().toLowerCase();
  return VALID_TABS.has(cleaned as NavTab) ? (cleaned as NavTab) : null;
}

export function formatTabHash(tab: NavTab): string {
  return `#/${tab}`;
}

export function parseTerminalHash(hash: string): string | null {
  return /^#\/terminal\/([\w-]+)$/.exec(hash)?.[1] ?? null;
}

export function formatTerminalHash(grantId: string): string {
  return `#/terminal/${grantId}`;
}

export type PageTab = Exclude<NavTab, 'settings'>;

export const BAR_SIZE = 4;

export const DEFAULT_NAV_ORDER: PageTab[] = ['dashboard', 'inventories', 'access', 'timesheets', 'clients', 'projects', 'employees', 'monitoring'];

export function normalizeNavOrder(saved: unknown): PageTab[] {
  const known = Array.isArray(saved) ? saved.filter((id): id is PageTab => DEFAULT_NAV_ORDER.includes(id)) : [];
  return [...new Set([...known, ...DEFAULT_NAV_ORDER])];
}

export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || to >= list.length) return list;
  const next = list.filter((_, i) => i !== from);
  next.splice(to, 0, list[from]);
  return next;
}
