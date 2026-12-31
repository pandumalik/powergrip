import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api, errorMessage, isAbortError } from '@/services/api';
import type { DirectorySync } from '@/services/api';
import { formatDateTime } from '@/components/access/grantUtils';
import { Alert, Button, Card } from '@/components/ui';

const NameList: React.FC<{ title: string; items: string[] }> = ({ title, items }) =>
  items.length === 0 ? null : (
    <details className="text-sm">
      <summary className="cursor-pointer text-fg-muted">
        {title} ({items.length})
      </summary>
      <ul className="mt-2 pl-5 list-disc space-y-1 text-fg-muted break-words max-h-60 overflow-y-auto">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </details>
  );

/** Admins only. Hidden until the server has a Keycloak sync client. */
export const DirectorySyncCard: React.FC<{ onSynced: () => Promise<void> }> = ({ onSynced }) => {
  const [sync, setSync] = useState<DirectorySync | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api
      .getDirectorySync(controller.signal)
      .then(setSync)
      .catch((err: unknown) => {
        if (!isAbortError(err)) setError(errorMessage(err, 'Could not load the Keycloak sync status'));
      });
    return () => controller.abort();
  }, []);

  const run = async () => {
    setIsRunning(true);
    setError(null);
    try {
      setSync(await api.runDirectorySync());
      await onSynced();
    } catch (err) {
      setError(errorMessage(err, 'The Keycloak sync failed'));
    } finally {
      setIsRunning(false);
    }
  };

  if (!sync?.enabled) return error ? <Alert tone="danger">{error}</Alert> : null;
  const { report, finishedAt } = sync;
  const failure = error ?? report?.error;

  return (
    <Card className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-medium text-fg">Keycloak sync</h2>
          <p className="text-xs text-fg-subtle mt-0.5">
            {finishedAt ? `Last run ${formatDateTime(finishedAt)}. ` : 'Not run yet. '}
            {report && !report.error &&
              `${report.created} added, ${report.updated} updated, ${report.offboarded} offboarded. `}
            Runs every hour.
          </p>
        </div>
        <Button size="sm" icon={RefreshCw} onClick={() => void run()} loading={isRunning}>
          Sync now
        </Button>
      </div>
      {failure && <Alert tone="danger">{failure} No employees were changed.</Alert>}
      {report && (
        <>
          <NameList title="Needs attention" items={report.issues} />
          <NameList title="No manager" items={report.noManager} />
        </>
      )}
    </Card>
  );
};
