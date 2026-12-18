import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, isAbortError } from '@/services/api';
import type { Client, CloudCredential, InventoryItem } from '@/types';

/**
 * Loads the data backing the inventory page. Cloud credentials are only fetched
 * for roles allowed to manage them (the endpoint is 403 for Employees).
 */
export function useInventoryData(canLoadCredentials: boolean) {
  const [inventories, setInventories] = useState<InventoryItem[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [savedCredentials, setSavedCredentials] = useState<CloudCredential[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const reload = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const reqId = ++requestIdRef.current;

    const [invRes, clientRes, credRes] = await Promise.allSettled([
      api.getInventories(controller.signal),
      api.getClients(controller.signal),
      canLoadCredentials ? api.getCloudCredentials(controller.signal) : Promise.resolve<CloudCredential[]>([]),
    ]);

    if (controller.signal.aborted || reqId !== requestIdRef.current) return;

    const errors: string[] = [];
    if (invRes.status === 'fulfilled') setInventories(invRes.value);
    else if (!isAbortError(invRes.reason)) errors.push(errorMessage(invRes.reason, 'Failed to load inventory'));

    if (clientRes.status === 'fulfilled') setClients(clientRes.value);
    else if (!isAbortError(clientRes.reason)) errors.push(errorMessage(clientRes.reason, 'Failed to load clients'));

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

  return { inventories, clients, savedCredentials, isLoading, loadError, reload };
}
