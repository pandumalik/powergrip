import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

const cache = new Map<string, unknown>();

export const clearCache = () => cache.clear();

export const isCached = (...keys: string[]) => keys.every((key) => cache.has(key));

export function useCachedState<T>(key: string | null, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => (key !== null && cache.has(key) ? (cache.get(key) as T) : initial));
  const startValue = useRef(value);

  useEffect(() => {
    if (key !== null && value !== startValue.current) cache.set(key, value);
  }, [value]);

  return [value, setValue];
}
