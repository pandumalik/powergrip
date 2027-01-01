import { useCallback, useEffect, useState } from 'react';
import { useCachedState } from '@/hooks/useCachedState';
import { errorMessage } from '@/services/api';

export function useOnDemand<T>(key: string, load: (signal: AbortSignal) => Promise<T[]>, enabled = true) {
  const [data, setData] = useCachedState<T[] | null>(key, null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    load(controller.signal).then(
      (rows) => {
        if (controller.signal.aborted) return;
        setData(rows);
        setError(null);
      },
      (err: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(err, 'Failed to load data'));
      },
    );
    return () => controller.abort();
  }, [load, enabled, attempt, setData]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { data: data ?? [], isLoading: enabled && data === null && !error, error, reload };
}
