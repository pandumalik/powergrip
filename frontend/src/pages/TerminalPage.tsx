import React, { useEffect, useState } from 'react';
import { api, errorMessage } from '@/services/api';
import type { AccessGrant } from '@/types';
import { Alert } from '@/components/ui';
import { TerminalView } from '@/components/access/TerminalView';
import { grantValidity } from '@/components/access/grantUtils';

export const TerminalPage: React.FC<{ grantId: string }> = ({ grantId }) => {
  const [grant, setGrant] = useState<AccessGrant | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getAccessGrant(grantId).then(
      (loaded) => {
        setGrant(loaded);
        document.title = `${loaded.inventory?.name || 'Server'} · Terminal`;
      },
      (err: unknown) => setError(errorMessage(err, 'Failed to load this access')),
    );
  }, [grantId]);

  const validity = grant && grantValidity(grant);

  return (
    <main className="h-dvh flex flex-col gap-3 p-3">
      <header className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-sm font-semibold text-fg">{grant?.inventory?.name || 'Terminal'}</h1>
        {validity && <p className="text-xs text-fg-subtle">{validity.detail || validity.label}</p>}
      </header>
      {error ? (
        <Alert tone="danger">{error}</Alert>
      ) : (
        grant && <TerminalView grantId={grantId} className="flex-1 min-h-0" />
      )}
    </main>
  );
};
