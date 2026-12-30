import React, { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle, Pencil, Plus, RefreshCw, Server, Settings, Trash2 } from 'lucide-react';
import { useCachedState } from '@/hooks/useCachedState';
import { api, errorMessage, isAbortError } from '@/services/api';
import type { MonitorServer, MonitorService, MonitorState } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { ConfirmationModal } from '@/components/common/ConfirmationModal';
import { MonitorSettingsModal, ServerModal, ServiceModal } from '@/components/monitoring/MonitorModals';
import { needsAttention, serverHealth, serviceAddress, type ServerHealth } from '@/utils/monitoring';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  IconButton,
  LoadingState,
  PageHeader,
  StatCard,
  type Tone,
} from '@/components/ui';

const REFRESH_MS = 10_000;

const HEALTH: Record<ServerHealth, { label: string; tone: Tone }> = {
  healthy: { label: 'Healthy', tone: 'success' },
  degraded: { label: 'Degraded', tone: 'warning' },
  down: { label: 'Down', tone: 'danger' },
  unknown: { label: 'Not checked', tone: 'neutral' },
};

type Dialog =
  | { kind: 'settings' }
  | { kind: 'server'; server?: MonitorServer }
  | { kind: 'service'; server: MonitorServer; service?: MonitorService }
  | { kind: 'delete'; server: MonitorServer; service?: MonitorService };

const ServiceStatus: React.FC<{ service: MonitorService }> = ({ service }) => {
  if (service.up === null) return <Badge dot>Not checked</Badge>;
  if (!service.up) return <Badge tone="danger" dot>Down</Badge>;
  return service.warning ? <Badge tone="warning" dot>Expiring</Badge> : <Badge tone="success" dot>Healthy</Badge>;
};

export const MonitoringPage: React.FC = () => {
  const { permissions } = useAuth();
  const canEdit = permissions.canEditInventory;
  const canDelete = permissions.canDeleteInventory;

  const [state, setState] = useCachedState<MonitorState | null>('monitoring', null);
  const [error, setError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await api.getMonitoring(signal);
      if (signal?.aborted) return;
      setState(next);
      setError(null);
    } catch (err) {
      if (!signal?.aborted && !isAbortError(err)) setError(errorMessage(err, 'Failed to load monitoring'));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const timer = window.setInterval(() => {
      if (!document.hidden) void load(controller.signal);
    }, REFRESH_MS);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [load]);

  const checkNow = async () => {
    setIsChecking(true);
    try {
      setState(await api.checkMonitoring());
      setError(null);
    } catch (err) {
      setError(errorMessage(err, 'Check failed'));
    } finally {
      setIsChecking(false);
    }
  };

  const closeDialog = () => {
    setDialog(null);
    setDeleteError(null);
  };

  const confirmDelete = async () => {
    if (dialog?.kind !== 'delete') return;
    setIsDeleting(true);
    const res = dialog.service
      ? await api.deleteMonitorService(dialog.service.id)
      : await api.deleteMonitorServer(dialog.server.id);
    setIsDeleting(false);
    if (!res.success) {
      setDeleteError(res.error ?? 'Delete failed');
      return;
    }
    closeDialog();
    await load();
  };

  const servers = state?.servers ?? [];
  const services = servers.flatMap((s) => s.services);
  const attention = needsAttention(servers);
  const online = servers.filter((s) => ['healthy', 'degraded'].includes(serverHealth(s.services))).length;
  const checkedTimes = services.flatMap((s) => (s.checkedAt ? [s.checkedAt] : [])).sort();
  const lastChecked = checkedTimes[checkedTimes.length - 1];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Monitoring"
        description="PulseOps: shows whether deployed services are up."
        meta={state && (state.settings.alertsEnabled && !state.alertsAvailable ? <Badge tone="warning">Alerts on, nobody connected</Badge> : <Badge tone={state.settings.alertsEnabled ? 'success' : 'neutral'}>{state.settings.alertsEnabled ? 'Alerts on' : 'Alerts off'}</Badge>)}
        actions={
          canEdit &&
          state && (
            <>
              <IconButton icon={Settings} label="Monitoring settings" variant="secondary" onClick={() => setDialog({ kind: 'settings' })} />
              <Button icon={RefreshCw} loading={isChecking} onClick={checkNow}>
                Check now
              </Button>
              <Button variant="primary" icon={Plus} onClick={() => setDialog({ kind: 'server' })}>
                Add server
              </Button>
            </>
          )
        }
      />

      {error && (
        <Alert tone="danger" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      {!state ? (
        !error && (
          <Card>
            <LoadingState label="Loading monitoring…" />
          </Card>
        )
      ) : servers.length === 0 ? (
        <Card>
          <EmptyState
            icon={Activity}
            title="No servers monitored yet"
            description="Add a server by its IP address, then add the services to check on it."
            action={
              canEdit && (
                <Button variant="primary" icon={Plus} onClick={() => setDialog({ kind: 'server' })}>
                  Add server
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <StatCard label="Servers online" value={`${online} / ${servers.length}`} icon={Server} />
            <StatCard
              label="Healthy services"
              value={`${services.filter((s) => s.up).length} / ${services.length}`}
              icon={CheckCircle}
            />
            <StatCard label="Needs attention" value={attention.length} icon={AlertTriangle} />
            <StatCard
              label="Last check"
              value={lastChecked ? new Date(lastChecked).toLocaleTimeString() : '—'}
              detail={`Every ${state.settings.intervalSeconds} seconds`}
              icon={RefreshCw}
            />
          </div>

          {attention.length > 0 && (
            <Card>
              <CardHeader icon={AlertTriangle} title="Needs attention" />
              <ul className="mt-3 divide-y divide-line border-t border-line">
                {attention.map(({ server, service }) => (
                  <li key={service.id} className="px-4 sm:px-5 py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-fg break-words">
                        {service.name} <span className="font-normal text-fg-subtle">on {server.name}</span>
                      </p>
                      <p className="text-xs text-fg-muted break-words mt-0.5">{service.up ? service.warning : service.detail}</p>
                    </div>
                    <ServiceStatus service={service} />
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            {servers.map((server) => {
              const health = HEALTH[serverHealth(server.services)];
              return (
                <Card key={server.id} className="min-w-0">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-3 px-4 sm:px-5 py-4">
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-fg break-words">{server.name}</h2>
                      <p className="text-xs font-mono text-fg-subtle break-all mt-0.5">{server.host}</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0 max-sm:[&>span]:mr-auto max-sm:-mr-2">
                      <Badge tone={health.tone} dot>
                        {health.label}
                      </Badge>
                      {canEdit && (
                        <IconButton icon={Pencil} label={`Edit ${server.name}`} onClick={() => setDialog({ kind: 'server', server })} />
                      )}
                      {canDelete && (
                        <IconButton
                          icon={Trash2}
                          label={`Delete ${server.name}`}
                          variant="danger-ghost"
                          onClick={() => setDialog({ kind: 'delete', server })}
                        />
                      )}
                    </div>
                  </div>

                  <ul className="border-t border-line divide-y divide-line">
                    {server.services.map((service) => (
                      <li key={service.id} className="px-4 sm:px-5 py-3 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-fg break-words">{service.name}</p>
                          <p className="text-xs font-mono text-fg-subtle break-all">{serviceAddress(server.host, service)}</p>
                          {service.up && (
                            <p className="text-xs text-fg-muted mt-0.5">
                              {service.detail} · {service.latencyMs} ms
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0 max-sm:[&>span]:mr-auto max-sm:-mr-2">
                          <ServiceStatus service={service} />
                          {canEdit && (
                            <IconButton
                              icon={Pencil}
                              label={`Edit ${service.name}`}
                              onClick={() => setDialog({ kind: 'service', server, service })}
                            />
                          )}
                          {canDelete && (
                            <IconButton
                              icon={Trash2}
                              label={`Delete ${service.name}`}
                              variant="danger-ghost"
                              onClick={() => setDialog({ kind: 'delete', server, service })}
                            />
                          )}
                        </div>
                      </li>
                    ))}
                    {server.services.length === 0 && (
                      <li className="px-4 sm:px-5 py-3 text-sm text-fg-subtle">No services on this server yet.</li>
                    )}
                  </ul>

                  {canEdit && (
                    <div className="px-2 sm:px-3 py-2 border-t border-line">
                      <Button variant="ghost" icon={Plus} onClick={() => setDialog({ kind: 'service', server })}>
                        Add service
                      </Button>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        </>
      )}

      {dialog?.kind === 'settings' && state && (
        <MonitorSettingsModal
          settings={state.settings}
          alertsAvailable={state.alertsAvailable}
          onClose={closeDialog}
          onSaved={setState}
        />
      )}
      {dialog?.kind === 'server' && <ServerModal server={dialog.server} onClose={closeDialog} onSaved={setState} />}
      {dialog?.kind === 'service' && (
        <ServiceModal server={dialog.server} service={dialog.service} onClose={closeDialog} onSaved={setState} />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmationModal
          isOpen
          onClose={closeDialog}
          onConfirm={confirmDelete}
          title={dialog.service ? 'Delete service' : 'Delete server'}
          message={
            dialog.service
              ? 'Monitoring of this service stops. The service itself is not touched.'
              : 'Monitoring of this server and all its services stops. The server itself is not touched.'
          }
          itemName={dialog.service?.name ?? dialog.server.name}
          itemTag={dialog.service ? serviceAddress(dialog.server.host, dialog.service) : dialog.server.host}
          confirmLabel={dialog.service ? 'Delete service' : 'Delete server'}
          isLoading={isDeleting}
          errorMessage={deleteError}
        />
      )}
    </div>
  );
};
