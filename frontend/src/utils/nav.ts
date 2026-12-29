export type NavTab = 'dashboard' | 'clients' | 'projects' | 'inventories' | 'access' | 'employees' | 'timesheets' | 'monitoring';

const VALID_TABS = new Set<NavTab>(['dashboard', 'clients', 'projects', 'inventories', 'access', 'employees', 'timesheets', 'monitoring']);

/** Parses a location.hash such as "#/clients" or "#clients" into a valid NavTab. */
export function parseTabFromHash(hash: string): NavTab {
  const cleaned = hash.replace(/^#\/?/, '').split(/[?#]/)[0].trim().toLowerCase();
  return VALID_TABS.has(cleaned as NavTab) ? (cleaned as NavTab) : 'dashboard';
}

export function formatTabHash(tab: NavTab): string {
  return `#/${tab}`;
}
