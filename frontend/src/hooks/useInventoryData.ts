import { useCallback, useEffect, useRef, useState } from 'react';
import { useCachedState } from '@/hooks/useCachedState';
import { api, errorMessage, isAbortError } from '@/services/api';
import type { CloudCredential, InventoryItem } from '@/types';

/**
 * Loads the data backing the inventory page. Cloud credentials are only fetched
 * for roles allowed to manage them (the endpoint is 403 for Employees).
 */
export function useInventoryData(canLoadCredentials: boolean) {
  const [inventories, setInventories] = useCachedState<InventoryItem[]>('inventories', []);
  const [savedCredentials, setSavedCredentials] = useCachedState<CloudCredential[]>('credentials', []);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const reload = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const reqId = ++requestIdRef.current;

    const [invRes, credRes] = await Promise.allSettled([
      api.getInventories(controller.signal),
      canLoadCredentials ? api.getCloudCredentials(controller.signal) : Promise.resolve<CloudCredential[]>([]),
    ]);

    if (controller.signal.aborted || reqId !== requestIdRef.current) return;

    const errors: string[] = [];
    if (invRes.status === 'fulfilled') setInventories(invRes.value);
    else if (!isAbortError(invRes.reason)) errors.push(errorMessage(invRes.reason, 'Failed to load inventory'));

    if (credRes.status === 'fulfilled') setSavedCredentials(credRes.value);
    else if (!isAbortError(credRes.reason)) {
      errors.push(errorMessage(credRes.reason, 'Failed to load cloud credentials'));
    }

    setLoadError(errors.length > 0 ? errors.join(' | ') : null);
    setIsLoading(false);
  }, [canLoadCredentials]);

  useEffect(() => {
    void reload();
    return () => {
      controllerRef.current?.abort();
    };
  }, [reload]);

  return { inventories, savedCredentials, isLoading, loadError, reload };
}
