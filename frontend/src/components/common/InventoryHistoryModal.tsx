import React, { useState, useEffect } from 'react';
import { api, errorMessage, isAbortError } from '@/services/api';
import { InventoryItem, InventoryHistory } from '@/types';
import { History, Clock, ChevronDown, ChevronUp } from 'lucide-react';
import { Alert, Badge, Button, EmptyState, LoadingState, Modal, cn, humanize } from '@/components/ui';
import { providerLabel } from '@/components/inventory/labels';
import type { Tone } from '@/components/ui';

interface InventoryHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  inventoryItem: InventoryItem | null;
}

const FILTERS = ['ALL', 'SPECS_CHANGED', 'STATUS_CHANGED', 'IP_CHANGED', 'CREATED'] as const;

const changeTone = (type: string): Tone => {
  switch (type) {
    case 'SPECS_CHANGED':
      return 'warning';
    case 'STATUS_CHANGED':
      return 'accent';
    case 'IP_CHANGED':
      return 'info';
    case 'CREATED':
      return 'success';
    case 'TERMINATED':
      return 'danger';
    default:
      return 'neutral';
  }
};

const formatDateTime = (isoDate: string) => {
  const d = new Date(isoDate);
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}, ${d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
};

export const InventoryHistoryModal: React.FC<InventoryHistoryModalProps> = ({
  isOpen,
  onClose,
  inventoryItem,
}) => {
  const [historyLogs, setHistoryLogs] = useState<InventoryHistory[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<string>('ALL');
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && inventoryItem) {
      const controller = new AbortController();
      setIsLoading(true);
      setLoadError(null);
      api
        .getInventoryHistory(inventoryItem.id, controller.signal)
        .then((data) => {
          if (controller.signal.aborted) return;
          setHistoryLogs(data);
          if (data.length > 0) {
            setExpandedLogId(data[0].id);
          }
        })
        .catch((err: unknown) => {
          if (!controller.signal.aborted && !isAbortError(err)) {
            setLoadError(errorMessage(err, 'Failed to load inventory history'));
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsLoading(false);
        });
      return () => controller.abort();
    }
    setHistoryLogs([]);
    setExpandedLogId(null);
    setLoadError(null);
    return undefined;
  }, [isOpen, inventoryItem]);

  if (!isOpen || !inventoryItem) return null;

  const filteredLogs = historyLogs.filter(
    (log) => filterType === 'ALL' || log.changeType === filterType || log.source === filterType,
  );

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      icon={History}
      title="Change history"
      description={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-fg-muted font-medium break-all">{inventoryItem.name}</span>
          <span className="font-mono">{inventoryItem.assetTag}</span>
          <span>
            {providerLabel(inventoryItem.provider)} · {inventoryItem.region}
          </span>
        </span>
      }
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-4">
        {/* Filters */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div
            role="group"
            aria-label="Filter events"
            className="flex gap-1.5 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap"
          >
            {FILTERS.map((type) => {
              const active = filterType === type;
              return (
                <button
                  key={type}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilterType(type)}
                  className={cn(
                    'h-10 sm:h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap border transition-colors duration-150 cursor-pointer',
                    active
                      ? 'bg-brand-500/10 text-primary-fg border-brand-500/25'
                      : 'bg-surface text-fg-muted border-line hover:bg-surface-2',
                  )}
                >
                  {type === 'ALL' ? 'All events' : humanize(type)}
                </button>
              );
            })}
          </div>
          <span className="text-xs text-fg-subtle tabular-nums shrink-0">
            {filteredLogs.length} of {historyLogs.length} events
          </span>
        </div>

        {/* Timeline */}
        {isLoading ? (
          <LoadingState label="Loading history…" />
        ) : loadError ? (
          <Alert tone="danger">{loadError}</Alert>
        ) : filteredLogs.length === 0 ? (
          <EmptyState
            icon={Clock}
            title="No changes recorded"
            description="Changes from cloud re-scans and manual edits appear here."
          />
        ) : (
          <ol className="relative space-y-3 pl-5 before:absolute before:left-[5px] before:top-2 before:bottom-2 before:w-px before:bg-line">
            {filteredLogs.map((log) => {
              const isExpanded = expandedLogId === log.id;
              const hasDiff = log.previousState && Object.keys(log.previousState).length > 0;

              return (
                <li key={log.id} className="relative">
                  <span
                    aria-hidden
                    className="absolute -left-5 top-4 w-[11px] h-[11px] rounded-full bg-surface border-2 border-primary-fg"
                  />
                  <div className="rounded-lg border border-line bg-surface-2/40 p-3 sm:p-4">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={changeTone(log.changeType)}>{humanize(log.changeType)}</Badge>
                        <Badge>{humanize(log.source)}</Badge>
                      </div>
                      <time dateTime={log.createdAt} className="text-xs text-fg-subtle tabular-nums">
                        {formatDateTime(log.createdAt)}
                      </time>
                    </div>

                    <p className="text-sm text-fg mt-2 break-words">{log.changeSummary}</p>

                    {log.serviceAccount && (
                      <p className="text-xs text-fg-subtle mt-1">
                        Detected via <span className="text-fg-muted font-medium">{log.serviceAccount.name}</span>
                      </p>
                    )}

                    {hasDiff && (
                      <div className="mt-3">
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={isExpanded ? ChevronUp : ChevronDown}
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                          className="-ml-2"
                        >
                          {isExpanded ? 'Hide changes' : 'Show changes'}
                        </Button>

                        {isExpanded && (
                          <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div className="rounded-lg border border-danger/25 bg-danger/5 p-3 min-w-0">
                              <p className="text-xs font-medium text-danger mb-1.5">Before</p>
                              <pre className="text-xs font-mono text-fg-muted whitespace-pre-wrap break-all bg-surface-2 rounded-md p-2 max-h-64 overflow-auto">
                                {JSON.stringify(log.previousState, null, 2)}
                              </pre>
                            </div>
                            <div className="rounded-lg border border-success/25 bg-success/5 p-3 min-w-0">
                              <p className="text-xs font-medium text-success mb-1.5">After</p>
                              <pre className="text-xs font-mono text-fg-muted whitespace-pre-wrap break-all bg-surface-2 rounded-md p-2 max-h-64 overflow-auto">
                                {JSON.stringify(log.newState, null, 2)}
                              </pre>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </Modal>
  );
};
