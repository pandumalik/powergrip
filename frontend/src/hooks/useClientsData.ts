import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '@/services/api';
import type { Client } from '@/types';

/** Loads clients and the INDUSTRIES catalog from the backend on mount. */
export function useClientsData() {
  const [clients, setClients] = useState<Client[]>([]);
  const [industries, setIndustries] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [cls, inds] = await Promise.all([api.getClients(), api.getIndustries()]);
      setClients(cls);
      setIndustries(inds);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err, 'Failed to load clients'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { clients, industries, setIndustries, isLoading, loadError, reload };
}
