import React, { useState, useEffect, useCallback, useRef } from 'react';
import { api, errorMessage, isAbortError } from '@/services/api';
import { Client, Project, InventoryItem, AccessGrant, Employee } from '@/types';
import { StatusBadge, statusLabel } from '@/components/common/StatusBadge';
import { useAuth } from '@/context/AuthContext';
import { Building2, FolderGit2, Server, KeyRound, ShieldCheck, Clock, ArrowRight, CheckCircle2, Check } from 'lucide-react';
import { NavTab } from '@/components/layout/Sidebar';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardFooter,
  CardHeader,
  EmptyState,
  LoadingState,
  PageHeader,
  StatCard,
} from '@/components/ui';

const ACTIVE_PROJECT_STATUSES = new Set(['INITIATION', 'PLANNING', 'IN_PROGRESS', 'MAINTENANCE']);

const requesterName = (grant: AccessGrant): string =>
  grant.employee
    ? `${grant.employee.firstName || ''} ${grant.employee.lastName || ''}`.trim() || grant.employee.email
    : 'Unknown requester';

export const DashboardPage: React.FC<{ setActiveTab: (t: NavTab) => void }> = ({ setActiveTab }) => {
  const { currentUser, permissions } = useAuth();
  const [clients, setClients] = useState<Client[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [inventories, setInventories] = useState<InventoryItem[]>([]);
  const [grants, setGrants] = useState<AccessGrant[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const controllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const loadData = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const reqId = ++requestIdRef.current;

    const [cls, prjs, invs, grs, emps] = await Promise.allSettled([
      api.getClients(controller.signal),
      api.getProjects(controller.signal),
      api.getInventories(controller.signal),
      api.getAccessGrants(controller.signal),
      api.getEmployees(controller.signal),
    ]);

    if (controller.signal.aborted || reqId !== requestIdRef.current) return;

    if (cls.status === 'fulfilled') setClients(cls.value);
    if (prjs.status === 'fulfilled') setProjects(prjs.value);
    if (invs.status === 'fulfilled') setInventories(invs.value);
    if (grs.status === 'fulfilled') setGrants(grs.value);
    if (emps.status === 'fulfilled') setEmployees(emps.value);
    const failed = [cls, prjs, invs, grs, emps].find(
      (r): r is PromiseRejectedResult => r.status === 'rejected' && !isAbortError(r.reason),
    );
    setLoadError(failed ? errorMessage(failed.reason, 'Failed to load dashboard data') : null);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
    return () => {
      controllerRef.current?.abort();
    };
  }, [loadData]);

  const handleApprove = async (grantId: string) => {
    setApprovingId(grantId);
    setActionError(null);
    try {
      await api.approveAccess(grantId);
      setGrants(await api.getAccessGrants());
    } catch (err) {
      setActionError(errorMessage(err, 'Failed to approve access request'));
    } finally {
      setApprovingId(null);
    }
  };

  const currentEmployee = employees.find(
    (e) => e.email.toLowerCase() === (currentUser?.email || '').toLowerCase()
  );

  const isOwnGrant = (grant: AccessGrant) => {
    if (!currentUser) return false;
    if (grant.employee?.email && grant.employee.email.toLowerCase() === currentUser.email.toLowerCase()) {
      return true;
    }
    if (currentEmployee && grant.employeeId === currentEmployee.id) {
      return true;
    }
    if (currentUser.id && grant.employeeId === currentUser.id) {
      return true;
    }
    return false;
  };

  const isEmployee = permissions.role === 'Employee';

  // Employees only see their own pending requests; Admins & Managers see all enterprise requests
  const pendingApprovals = grants.filter((g) => {
    if (g.status !== 'PENDING' && g.status !== 'ENDORSED') return false;
    if (isEmployee) {
      return isOwnGrant(g);
    }
    return true;
  });

  const clientAssets = inventories.filter((i) => i.assetScope === 'CLIENT');
  const internalAssets = inventories.filter((i) => i.assetScope === 'INTERNAL');
  const activeClients = clients.filter((c) => c.status === 'ACTIVE').length;
  const activeProjects = projects.filter((p) => ACTIVE_PROJECT_STATUSES.has(p.status)).length;
  const endorsedCount = pendingApprovals.filter((g) => g.status === 'ENDORSED').length;
  const recentAssets = inventories.slice(0, 5);

  const errorText = actionError || loadError;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description="Clients, projects, infrastructure and access requests at a glance."
        actions={
          <Button variant="primary" icon={KeyRound} onClick={() => setActiveTab('access')}>
            Request access
          </Button>
        }
      />

      {errorText && (
        <Alert tone="danger" onDismiss={actionError ? () => setActionError(null) : undefined}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{errorText}</span>
            {loadError && !actionError && (
              <Button size="sm" variant="secondary" onClick={() => void loadData()}>
                Retry
              </Button>
            )}
          </div>
        </Alert>
      )}

      {loading ? (
        <LoadingState label="Loading overview…" />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <StatCard
              label="Clients"
              value={clients.length}
              detail={`${activeClients} active`}
              icon={Building2}
              onClick={() => setActiveTab('clients')}
            />
            <StatCard
              label="Projects"
              value={projects.length}
              detail={`${activeProjects} active`}
              icon={FolderGit2}
              onClick={() => setActiveTab('projects')}
            />
            <StatCard
              label="Inventory"
              value={inventories.length}
              detail={`${clientAssets.length} client · ${internalAssets.length} internal`}
              icon={Server}
              onClick={() => setActiveTab('inventories')}
            />
            <StatCard
              label={isEmployee ? 'My pending requests' : 'Pending access'}
              value={pendingApprovals.length}
              detail={`${pendingApprovals.length - endorsedCount} pending · ${endorsedCount} endorsed`}
              icon={KeyRound}
              onClick={() => setActiveTab('access')}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {/* Pending approvals / my requests */}
            <Card className="flex flex-col min-w-0">
              <CardHeader
                icon={ShieldCheck}
                title={isEmployee ? 'My pending requests' : 'Pending approvals'}
                actions={<Badge tone={pendingApprovals.length > 0 ? 'warning' : 'neutral'}>{pendingApprovals.length}</Badge>}
              />

              {pendingApprovals.length === 0 ? (
                <EmptyState
                  icon={CheckCircle2}
                  title={isEmployee ? 'No pending requests' : 'Nothing to review'}
                  description={
                    isEmployee
                      ? 'Requests you submit appear here until they are reviewed.'
                      : 'New access requests appear here for review.'
                  }
                  className="py-10"
                />
              ) : (
                <ul className="divide-y divide-line mt-3">
                  {pendingApprovals.map((grant) => {
                    const isMine = isOwnGrant(grant);
                    const canApprove =
                      !isMine &&
                      (permissions.canApproveElevatedGrant ||
                        (permissions.canApproveStandardGrant &&
                          grant.accessLevel !== 'ADMIN' &&
                          grant.accessLevel !== 'ROOT_SUPERADMIN'));
                    const duration = grant.metadata?.durationHours;

                    return (
                      <li key={grant.id} className="px-4 sm:px-5 py-3.5 space-y-2">
                        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-fg break-words">{grant.inventory?.name || 'Asset'}</p>
                            <p className="text-xs text-fg-subtle mt-0.5 truncate">
                              Requested by <span className="text-fg-muted">{requesterName(grant)}</span>
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={grant.accessLevel} dot={false} />
                            <StatusBadge status={grant.status} />
                            {duration ? (
                              <Badge>
                                <Clock className="w-3 h-3" aria-hidden />
                                {duration}h
                              </Badge>
                            ) : null}
                          </div>
                        </div>

                        {grant.justification && (
                          <p className="text-sm text-fg-muted break-words line-clamp-2">{grant.justification}</p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <p className="text-xs text-fg-subtle">
                            {isEmployee
                              ? 'Awaiting supervisor review'
                              : isMine
                                ? 'Your request · needs review by a peer'
                                : canApprove
                                  ? `${statusLabel(grant.grantType)} access`
                                  : 'Needs admin approval'}
                          </p>
                          <div className="flex items-center gap-2">
                            <Button size="sm" variant="ghost" onClick={() => setActiveTab('access')}>
                              Review
                            </Button>
                            {!isEmployee && !isMine && canApprove && (
                              <Button
                                size="sm"
                                variant="primary"
                                icon={Check}
                                loading={approvingId === grant.id}
                                onClick={() => void handleApprove(grant.id)}
                              >
                                Approve
                              </Button>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              <CardFooter className="mt-auto">
                <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setActiveTab('access')}>
                  {isEmployee ? 'View my access requests' : 'Open access management'}
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden />
                </Button>
              </CardFooter>
            </Card>

            {/* Recent assets */}
            <Card className="flex flex-col min-w-0">
              <CardHeader icon={Server} title="Recent assets" />

              {recentAssets.length === 0 ? (
                <EmptyState
                  icon={Server}
                  title="No assets yet"
                  description="Add servers, databases and cloud accounts in Inventory."
                  className="py-10"
                />
              ) : (
                <ul className="mt-3 divide-y divide-line">
                  {recentAssets.map((inv) => (
                    <li key={inv.id}>
                      <button
                        type="button"
                        onClick={() => setActiveTab('inventories')}
                        className="w-full text-left px-4 sm:px-5 py-3 flex items-center gap-3 cursor-pointer transition-colors duration-150 hover:bg-surface-2/50"
                      >
                        <span
                          aria-hidden
                          className="w-9 h-9 rounded-lg bg-surface-2 border border-line flex items-center justify-center text-xs font-mono font-medium text-fg-muted shrink-0"
                        >
                          {inv.provider.slice(0, 3)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium text-fg truncate">{inv.name}</span>
                          <span className="block text-xs text-fg-subtle truncate">
                            <span className="font-mono">{inv.primaryIp ?? '—'}</span>
                            {inv.region ? ` · ${inv.region}` : ''}
                          </span>
                        </span>
                        <span className="hidden sm:flex items-center gap-1.5 shrink-0">
                          <StatusBadge status={inv.assetScope} dot={false} />
                          <StatusBadge status={inv.assetType} />
                        </span>
                        <span className="sm:hidden shrink-0">
                          <StatusBadge status={inv.assetScope} dot={false} />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <CardFooter className="mt-auto">
                <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setActiveTab('inventories')}>
                  View all assets
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden />
                </Button>
              </CardFooter>
            </Card>
          </div>
        </>
      )}
    </div>
  );
};
