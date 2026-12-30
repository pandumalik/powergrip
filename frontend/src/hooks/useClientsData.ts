import { useCallback, useEffect, useRef, useState } from 'react';
import { useCachedState } from '@/hooks/useCachedState';
import { api, errorMessage, isAbortError } from '@/services/api';
import type { Client } from '@/types';

/** Loads clients and the INDUSTRIES catalog from the backend on mount. */
export function useClientsData() {
  const [clients, setClients] = useCachedState<Client[]>('clients', []);
  const [industries, setIndustries] = useCachedState<string[]>('industries', []);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const reload = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const reqId = ++requestIdRef.current;

    const [clientsRes, industriesRes] = await Promise.allSettled([
      api.getClients(controller.signal),
      api.getIndustries(controller.signal),
    ]);

    if (controller.signal.aborted || reqId !== requestIdRef.current) return;

    const errors: string[] = [];
    if (clientsRes.status === 'fulfilled') setClients(clientsRes.value);
    else if (!isAbortError(clientsRes.reason)) errors.push(errorMessage(clientsRes.reason, 'Failed to load clients'));

    if (industriesRes.status === 'fulfilled') setIndustries(industriesRes.value);
    else if (!isAbortError(industriesRes.reason)) {
      errors.push(errorMessage(industriesRes.reason, 'Failed to load industries'));
    }

    setLoadError(errors.length > 0 ? errors.join(' | ') : null);
    setIsLoading(false);
  }, []);

  useEffect(() => {
    void reload();
    return () => {
      controllerRef.current?.abort();
    };
  }, [reload]);

  return { clients, industries, setIndustries, isLoading, loadError, reload };
}
