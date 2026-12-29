/** Settings a user saves to their account. Every key is optional; `null` resets it. */
export interface Preferences {
  theme?: string | null;
  navOrder?: string[] | null;
  /** Only the TenantConfig values the user changed. */
  config?: Record<string, unknown> | null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Combines two sets of changed values, group by group. */
export function mergeOverrides(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const out = { ...a };
  for (const [key, value] of Object.entries(b)) {
    const current = out[key];
    out[key] = isObject(current) && isObject(value) ? mergeOverrides(current, value) : value;
  }
  return out;
}

/**
 * Lays saved values over the defaults. Keeps only known keys of the right type: these values are
 * hand-editable JSON stored on the account, and a bad one would break the app on every device.
 */
export function applyOverrides<T extends object>(base: T, overrides: unknown): T {
  if (!isObject(overrides)) return base;
  return Object.fromEntries(
    Object.entries(base).map(([key, value]) => {
      const next = overrides[key];
      if (isObject(value)) return [key, applyOverrides(value, next)];
      return [key, typeof next === typeof value ? next : value];
    }),
  ) as T;
}
