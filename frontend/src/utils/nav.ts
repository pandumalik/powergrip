export type NavTab = 'dashboard' | 'clients' | 'projects' | 'inventories' | 'access' | 'employees' | 'timesheets' | 'monitoring' | 'settings';

const VALID_TABS = new Set<NavTab>(['dashboard', 'clients', 'projects', 'inventories', 'access', 'employees', 'timesheets', 'monitoring', 'settings']);

/** Parses a location.hash such as "#/clients" or "#clients" into a valid NavTab, or null when it names no page. */
export function parseTabFromHash(hash: string): NavTab | null {
  const cleaned = hash.replace(/^#\/?/, '').split(/[?#]/)[0].trim().toLowerCase();
  return VALID_TABS.has(cleaned as NavTab) ? (cleaned as NavTab) : null;
}

export function formatTabHash(tab: NavTab): string {
  return `#/${tab}`;
}

/** Pages the user can reorder; Settings always stays under More. */
export type PageTab = Exclude<NavTab, 'settings'>;

/** How many pages fit in the bottom bar next to More: five tap targets plus one label on a 320px phone. */
export const BAR_SIZE = 4;

export const DEFAULT_NAV_ORDER: PageTab[] = ['dashboard', 'inventories', 'access', 'timesheets', 'clients', 'projects', 'employees', 'monitoring'];

/** Makes a stored order safe: drops unknown or repeated pages and appends the missing ones. */
export function normalizeNavOrder(saved: unknown): PageTab[] {
  const known = Array.isArray(saved) ? saved.filter((id): id is PageTab => DEFAULT_NAV_ORDER.includes(id)) : [];
  return [...new Set([...known, ...DEFAULT_NAV_ORDER])];
}

/** Returns the same array when nothing moves. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || to >= list.length) return list;
  const next = list.filter((_, i) => i !== from);
  next.splice(to, 0, list[from]);
  return next;
}
