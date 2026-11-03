import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '@/services/api';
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

  const reload = useCallback(async () => {
    setLoadError(null);
    const [invRes, clientRes, credRes] = await Promise.allSettled([
      api.getInventories(),
      api.getClients(),
      canLoadCredentials ? api.getCloudCredentials() : Promise.resolve<CloudCredential[]>([]),
    ]);

    const errors: string[] = [];
    if (invRes.status === 'fulfilled') setInventories(invRes.value);
    else errors.push(errorMessage(invRes.reason, 'Failed to load inventory'));
    if (clientRes.status === 'fulfilled') setClients(clientRes.value);
    else errors.push(errorMessage(clientRes.reason, 'Failed to load clients'));
    if (credRes.status === 'fulfilled') setSavedCredentials(credRes.value);
    else errors.push(errorMessage(credRes.reason, 'Failed to load cloud credentials'));

    setLoadError(errors.length > 0 ? errors.join(' | ') : null);
    setIsLoading(false);
  }, [canLoadCredentials]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { inventories, clients, savedCredentials, isLoading, loadError, reload };
}
