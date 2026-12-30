import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

/** Last known server data, in memory only. Pages show it at once and still refetch on every visit. */
const cache = new Map<string, unknown>();

/** Must run on every sign-in and sign-out, so one user never sees another's data. */
export const clearCache = () => cache.clear();

export const isCached = (...keys: string[]) => keys.every((key) => cache.has(key));

/** `useState` that starts from the last value stored under `key`. A null key stores nothing. */
export function useCachedState<T>(key: string | null, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => (key !== null && cache.has(key) ? (cache.get(key) as T) : initial));
  const startValue = useRef(value);

  // In an effect, so a response that arrives after the page is gone (e.g. after sign-out) is never stored.
  // Keyed on `value` alone: a new key must not store the value loaded for the old one.
  useEffect(() => {
    if (key !== null && value !== startValue.current) cache.set(key, value);
  }, [value]);

  return [value, setValue];
}
