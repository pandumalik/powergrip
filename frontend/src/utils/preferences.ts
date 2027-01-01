export interface Preferences {
  navOrder?: string[] | null;
  config?: Record<string, unknown> | null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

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
