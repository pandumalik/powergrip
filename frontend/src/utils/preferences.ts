/** Settings a user saves to their account. Every key is optional; `null` resets it. */
export interface Preferences {
  theme?: string | null;
  navOrder?: string[] | null;
  /** Only `branding.primaryColor` is used; company details are shared (see TenantConfigContext). */
  config?: Record<string, unknown> | null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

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
