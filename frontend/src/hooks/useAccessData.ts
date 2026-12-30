import { useCallback, useEffect, useRef, useState } from 'react';
import { useCachedState } from '@/hooks/useCachedState';
import { api, errorMessage, isAbortError } from '@/services/api';
import type { AccessGrant } from '@/types';

export interface AccessData {
  grants: AccessGrant[];
  isLoading: boolean;
  loadError: string | null;
  reload: () => Promise<void>;
}

/**
 * Loads the grants shown on the Access Management page.
 * Cancels superseded or unmounted fetches via AbortController.
 */
export function useAccessData(): AccessData {
  const [grants, setGrants] = useCachedState<AccessGrant[]>('grants', []);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const reload = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const reqId = ++requestIdRef.current;

    const [grantsRes] = await Promise.allSettled([api.getAccessGrants(controller.signal)]);

    if (controller.signal.aborted || reqId !== requestIdRef.current) return;

    if (grantsRes.status === 'fulfilled') setGrants(grantsRes.value);
    setLoadError(
      grantsRes.status === 'rejected' && !isAbortError(grantsRes.reason)
        ? errorMessage(grantsRes.reason, 'Failed to load access grants')
        : null,
    );
    setIsLoading(false);
  }, []);

  useEffect(() => {
    void reload();
    return () => {
      controllerRef.current?.abort();
    };
  }, [reload]);

  return { grants, isLoading, loadError, reload };
}
