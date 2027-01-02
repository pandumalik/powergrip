import React, { Suspense, lazy, useState } from 'react';
import { api, errorMessage } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { AccessGrant } from '@/types';
import { StatusBadge } from '@/components/common/StatusBadge';
import { ConfirmationModal } from '@/components/common/ConfirmationModal';
import { BulkActionToolbar } from '@/components/common/BulkActionToolbar';
import { EditGrantModal } from '@/components/access/EditGrantModal';
import { RequestAccessModal } from '@/components/access/RequestAccessModal';
import {
  accessLevelLabel,
  accessLevelTone,
  auditActionTone,
  formatDateTime,
  grantEmployeeName,
  grantValidity,
} from '@/components/access/grantUtils';
import { formatTerminalHash } from '@/utils/nav';
import { useAccessData } from '@/hooks/useAccessData';
import { useOnDemand } from '@/hooks/useOnDemand';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  IconButton,
  LoadingState,
  PageHeader,
  TableContainer,
  Tabs,
  cn,
  humanize,
  table,
} from '@/components/ui';
import type { TabItem } from '@/components/ui';
import {
  AppWindow,
  CheckCircle,
  Clock,
  ExternalLink,
  History,
  KeyRound,
  Lock,
  Plus,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  SquareTerminal,
  Trash2,
  XCircle,
} from 'lucide-react';

const TerminalModal = lazy(() => import('@/components/access/TerminalModal').then((m) => ({ default: m.TerminalModal })));

const openTerminalPage = (grantId: string, features = '') =>
  window.open(`${window.location.pathname}${formatTerminalHash(grantId)}`, '_blank', `noopener,${features}`);

export const AccessManagementPage: React.FC = () => {
  const { currentUser, permissions } = useAuth();
  const { grants, isLoading, loadError: grantsError, reload } = useAccessData();

  const [activeTab, setActiveTab] = useState<'matrix' | 'pending' | 'audit'>('matrix');
  const isAuditOpen = activeTab === 'audit';
  const auditLogs = useOnDemand('auditLogs', api.getAuditLogs, isAuditOpen);
  const inventories = useOnDemand('inventories', api.getInventories, isAuditOpen);
  const loadError = grantsError || (isAuditOpen ? auditLogs.error || inventories.error : null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingGrant, setEditingGrant] = useState<AccessGrant | null>(null);

  const [terminalGrant, setTerminalGrant] = useState<AccessGrant | null>(null);

  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [bulkDeleteError, setBulkDeleteError] = useState<string | null>(null);

  const [revokeTarget, setRevokeTarget] = useState<AccessGrant | null>(null);
  const [isRevoking, setIsRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const [cancelTarget, setCancelTarget] = useState<AccessGrant | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<AccessGrant | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const runReviewAction = async (id: string, action: () => Promise<AccessGrant>, fallback: string) => {
    setReviewingId(id);
    setActionError(null);
    try {
      await action();
      setSelectedIds((prev) => prev.filter((item) => item !== id));
      await reload();
    } catch (err) {
      setActionError(errorMessage(err, fallback));
    } finally {
      setReviewingId(null);
    }
  };

  const handleApprove = (id: string) =>
    runReviewAction(id, () => api.approveAccess(id, 'Approved via Web Portal'), 'Failed to approve access request');

  const handleReject = (id: string) =>
    runReviewAction(id, () => api.rejectAccess(id, 'Declined by Administrator'), 'Failed to decline access request');

  const handleRevokeClick = (grant: AccessGrant, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setRevokeTarget(grant);
    setRevokeError(null);
  };

  const handleCancelRequestClick = (grant: AccessGrant, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setCancelTarget(grant);
    setCancelError(null);
  };

  const handleDeleteClick = (grant: AccessGrant, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setDeleteTarget(grant);
    setDeleteError(null);
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    setIsRevoking(true);
    setRevokeError(null);
    try {
      await api.revokeAccess(revokeTarget.id, 'Emergency administrative revocation');
      if (editingGrant?.id === revokeTarget.id) {
        setEditingGrant(null);
      }
      setRevokeTarget(null);
      await reload();
    } catch (err) {
      setRevokeError(errorMessage(err, 'Failed to revoke access'));
    } finally {
      setIsRevoking(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setIsCancelling(true);
    setCancelError(null);
    try {
      await api.cancelAccessRequest(cancelTarget.id, 'Withdrawn by requester');
      if (editingGrant?.id === cancelTarget.id) {
        setEditingGrant(null);
      }
      setCancelTarget(null);
      await reload();
    } catch (err) {
      setCancelError(errorMessage(err, 'Failed to cancel access request'));
    } finally {
      setIsCancelling(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setDeleteError(null);
    const res = await api.deleteAccessGrant(deleteTarget.id);
    setIsDeleting(false);
    if (res.success) {
      if (editingGrant?.id === deleteTarget.id) {
        setEditingGrant(null);
      }
      setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      setDeleteTarget(null);
      await reload();
    } else {
      setDeleteError(res.error || 'Failed to delete access grant record');
    }
  };

  const handleToggleSelect = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSelectAll = () => {
    const currentList = activeTab === 'matrix' ? activeGrants : pendingGrants;
    setSelectedIds(currentList.map((g) => g.id));
  };

  const handleDeselectAll = () => {
    setSelectedIds([]);
  };

  const handleConfirmBulkDelete = async () => {
    if (activeSelectedIds.length === 0) return;
    setIsBulkDeleting(true);
    setBulkDeleteError(null);
    const res = await api.deleteAccessGrants(activeSelectedIds);
    setIsBulkDeleting(false);
    if (res.success) {
      setSelectedIds([]);
      setIsBulkDeleteModalOpen(false);
    } else {
      setBulkDeleteError(res.errors.join(', ') || 'Failed to delete selected grants');
    }
    await reload();
  };

  const isOwnGrant = (grant: AccessGrant) => {
    if (!currentUser) return false;
    if (grant.employeeId === currentUser.id) return true;
    return !!grant.employee?.email && grant.employee.email.toLowerCase() === currentUser.email.toLowerCase();
  };

  const displayGrants = permissions.canViewAllAccessRequests
    ? grants
    : grants.filter(isOwnGrant);

  const pendingGrants = displayGrants.filter((g) => g.status === 'PENDING' || g.status === 'ENDORSED');
  const activeGrants = displayGrants.filter((g) => g.status === 'ACTIVE');

  const displayAuditLogs = auditLogs.data;

  const currentTabItems = activeTab === 'matrix' ? activeGrants : activeTab === 'pending' ? pendingGrants : [];
  const currentTabIds = new Set(currentTabItems.map((g) => g.id));
  const activeSelectedIds = selectedIds.filter((id) => currentTabIds.has(id));

  const isEmployee = permissions.role === 'Employee';
  const now = Date.now();
  const inventoryName = (id: string) => {
    const inv = inventories.data.find((i) => i.id === id);
    return inv ? { name: inv.name, tag: inv.assetTag } : null;
  };

  const changeTab = (tab: 'matrix' | 'pending' | 'audit') => {
    setActiveTab(tab);
    setSelectedIds([]);
  };

  const openGrant = (grant: AccessGrant) => setEditingGrant({ ...grant });

  const onCardKey = (grant: AccessGrant) => (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openGrant(grant);
    }
  };

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  const assetCell = (grant: AccessGrant) => (
    <div className="min-w-0">
      <p className="font-medium text-fg truncate">{grant.inventory?.name || 'Unknown asset'}</p>
      <p className="text-xs text-fg-subtle truncate">
        <span className="font-mono">{grant.inventory?.assetTag || '—'}</span>
        {grant.inventory?.provider && <span> · {humanize(grant.inventory.provider)}</span>}
      </p>
    </div>
  );

  const validityCell = (grant: AccessGrant) => {
    const v = grantValidity(grant, now);
    return (
      <div className="min-w-0">
        <p
          className={cn(
            'text-sm inline-flex items-center gap-1.5',
            v.tone === 'danger' ? 'text-danger' : v.tone === 'warning' ? 'text-warning' : 'text-fg',
          )}
        >
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden />
          {v.label}
        </p>
        {v.detail && <p className="text-xs text-fg-subtle truncate">{v.detail}</p>}
      </div>
    );
  };

  const activeGrantActions = (grant: AccessGrant) => {
    const canRevokeThis = permissions.canRevokeAnyGrant || (permissions.canRevokeOwnGrant && isOwnGrant(grant));
    return (
      <div className="flex items-center justify-end gap-1">
        {grant.hasTerminal && isOwnGrant(grant) && (
          <Button size="sm" variant="primary" icon={SquareTerminal} onClick={() => setTerminalGrant(grant)}>
            Terminal
          </Button>
        )}
        {grant.hasTerminal && isOwnGrant(grant) && (
          <>
            <IconButton
              icon={ExternalLink}
              label="Open terminal in a new tab"
              size="sm"
              onClick={() => openTerminalPage(grant.id)}
            />
            <IconButton
              icon={AppWindow}
              label="Open terminal in a new window"
              size="sm"
              onClick={() => openTerminalPage(grant.id, 'popup,width=1000,height=700')}
            />
          </>
        )}
        {canRevokeThis && (
          <Button size="sm" variant="secondary" icon={ShieldOff} onClick={(e) => handleRevokeClick(grant, e)}>
            Revoke
          </Button>
        )}
        {permissions.canBulkManageGrants && (
          <IconButton
            icon={Trash2}
            label="Delete grant record"
            variant="danger-ghost"
            size="sm"
            onClick={(e) => handleDeleteClick(grant, e)}
          />
        )}
      </div>
    );
  };

  const tabs: TabItem<'matrix' | 'pending' | 'audit'>[] = [
    { id: 'matrix', label: isEmployee ? 'My active access' : 'Active grants', icon: ShieldCheck, count: activeGrants.length },
    { id: 'pending', label: isEmployee ? 'My pending requests' : 'Pending approvals', icon: ShieldAlert, count: pendingGrants.length },
    { id: 'audit', label: isEmployee ? 'My activity' : 'Audit log', icon: History, count: displayAuditLogs.length || undefined },
  ];

  const showLoading = isAuditOpen ? auditLogs.isLoading || inventories.isLoading : isLoading && grants.length === 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title={isEmployee ? 'My privileged access' : 'Access management'}
        meta={
          <Badge tone={pendingGrants.length > 0 ? 'warning' : 'neutral'} title="Active grants · requests awaiting approval">
            {activeGrants.length} active · {pendingGrants.length} pending
          </Badge>
        }
        description={
          isEmployee
            ? 'Your access requests and the grants you currently hold.'
            : 'Review access requests, manage time-bound grants and audit privileged activity.'
        }
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setIsModalOpen(true)}>
            Request access
          </Button>
        }
      />

      {(loadError || actionError) && (
        <Alert tone="danger" onDismiss={actionError ? () => setActionError(null) : undefined}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{actionError || loadError}</span>
            {loadError && !actionError && (
              <Button size="sm" variant="secondary" onClick={() => {
                  void reload();
                  auditLogs.reload();
                  inventories.reload();
                }}
              >
                Retry
              </Button>
            )}
          </div>
        </Alert>
      )}

      <Tabs label="Access views" items={tabs} value={activeTab} onChange={changeTab} />

      {permissions.canBulkManageGrants && activeTab !== 'audit' && currentTabItems.length > 0 && (
        <BulkActionToolbar
          selectedCount={activeSelectedIds.length}
          totalCount={currentTabItems.length}
          onSelectAll={handleSelectAll}
          onDeselectAll={handleDeselectAll}
          onDeleteSelected={() => setIsBulkDeleteModalOpen(true)}
          isAllSelected={activeSelectedIds.length === currentTabItems.length && currentTabItems.length > 0}
          resourceName="access grants"
          deleteLabel={`Delete selected (${activeSelectedIds.length})`}
        />
      )}

      {showLoading ? (
        <Card>
          <LoadingState label={isAuditOpen ? 'Loading activity…' : 'Loading access grants…'} />
        </Card>
      ) : (
        <>
          {activeTab === 'matrix' &&
            (activeGrants.length === 0 ? (
              <Card>
                <EmptyState
                  icon={KeyRound}
                  title={isEmployee ? 'You have no active access' : 'No active grants'}
                  description={
                    isEmployee
                      ? 'Request temporary access to an asset when you need it.'
                      : 'Issue a grant or review pending requests.'
                  }
                />
              </Card>
            ) : (
              <>
                <TableContainer className="hidden md:block">
                  <table className={table.table}>
                    <thead className={table.thead}>
                      <tr>
                        {permissions.canBulkManageGrants && (
                          <th className={cn(table.th, 'w-10')}>
                            <Checkbox
                              aria-label="Select all active grants"
                              checked={activeSelectedIds.length === activeGrants.length && activeGrants.length > 0}
                              indeterminate={activeSelectedIds.length > 0 && activeSelectedIds.length < activeGrants.length}
                              onChange={(e) => setSelectedIds(e.target.checked ? activeGrants.map((g) => g.id) : [])}
                            />
                          </th>
                        )}
                        <th className={table.th}>Asset</th>
                        <th className={table.th}>Requester</th>
                        <th className={table.th}>Access level</th>
                        <th className={cn(table.th, 'hidden 2xl:table-cell')}>Status</th>
                        <th className={table.th}>Validity</th>
                        <th className={cn(table.th, 'text-right')}>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeGrants.map((grant) => {
                        const isSelected = selectedIds.includes(grant.id);
                        return (
                          <tr
                            key={grant.id}
                            onClick={() => openGrant(grant)}
                            className={cn(table.tr, 'cursor-pointer', isSelected && 'bg-brand-500/5')}
                          >
                            {permissions.canBulkManageGrants && (
                              <td className={cn(table.td, 'w-10')} onClick={stop}>
                                <Checkbox
                                  aria-label={`Select grant for ${grant.inventory?.name || 'asset'}`}
                                  checked={isSelected}
                                  onChange={() => handleToggleSelect(grant.id)}
                                />
                              </td>
                            )}
                            <td className={cn(table.td, 'max-w-[16rem]')}>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openGrant(grant);
                                }}
                                className="block w-full text-left rounded cursor-pointer hover:text-primary-fg"
                              >
                                {assetCell(grant)}
                              </button>
                            </td>
                            <td className={cn(table.td, 'max-w-[11rem]')}>
                              <p className="text-fg truncate">{grantEmployeeName(grant, 'Service account')}</p>
                              <p className="text-xs text-fg-subtle truncate">{grant.employee?.email || '—'}</p>
                            </td>
                            <td className={table.td}>
                              <Badge tone={accessLevelTone(grant.accessLevel)}>{accessLevelLabel(grant.accessLevel, grant.inventory?.assetType)}</Badge>
                            </td>
                            <td className={cn(table.td, 'hidden 2xl:table-cell')}>
                              <StatusBadge status={grant.status} />
                            </td>
                            <td className={table.td}>{validityCell(grant)}</td>
                            <td className={cn(table.td, 'text-right')} onClick={stop}>
                              {activeGrantActions(grant)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </TableContainer>

                <ul className="md:hidden space-y-3">
                  {activeGrants.map((grant) => {
                    const isSelected = selectedIds.includes(grant.id);
                    return (
                      <li key={grant.id}>
                        <Card
                          interactive
                          role="button"
                          tabIndex={0}
                          aria-label={`Open grant for ${grant.inventory?.name || 'asset'}`}
                          onClick={() => openGrant(grant)}
                          onKeyDown={onCardKey(grant)}
                          className={cn('p-4 space-y-3', isSelected && 'border-primary')}
                        >
                          <div className="flex items-start gap-3">
                            {permissions.canBulkManageGrants && (
                              <span className="pt-0.5" onClick={stop}>
                                <Checkbox
                                  aria-label={`Select grant for ${grant.inventory?.name || 'asset'}`}
                                  checked={isSelected}
                                  onChange={() => handleToggleSelect(grant.id)}
                                />
                              </span>
                            )}
                            <div className="flex-1 min-w-0">{assetCell(grant)}</div>
                            <Badge tone={accessLevelTone(grant.accessLevel)}>{accessLevelLabel(grant.accessLevel, grant.inventory?.assetType)}</Badge>
                          </div>
                          <div className="text-sm min-w-0">
                            <p className="text-fg truncate">{grantEmployeeName(grant, 'Service account')}</p>
                            <p className="text-xs text-fg-subtle truncate">{grant.employee?.email || '—'}</p>
                          </div>
                          <div className="flex items-end justify-between gap-3 pt-3 border-t border-line">
                            {validityCell(grant)}
                            <div onClick={stop} className="shrink-0">
                              {activeGrantActions(grant)}
                            </div>
                          </div>
                        </Card>
                      </li>
                    );
                  })}
                </ul>
              </>
            ))}

          {activeTab === 'pending' &&
            (pendingGrants.length === 0 ? (
              <Card>
                <EmptyState
                  icon={CheckCircle}
                  title={isEmployee ? 'You have no pending requests' : 'Nothing waiting for approval'}
                  description={isEmployee ? 'Requests you submit appear here until they are reviewed.' : undefined}
                />
              </Card>
            ) : (
              <ul className="space-y-3">
                {pendingGrants.map((grant) => {
                  const isSelected = selectedIds.includes(grant.id);
                  const own = isOwnGrant(grant);
                  const highRisk = grant.accessLevel === 'ROOT_SUPERADMIN' || grant.accessLevel === 'ADMIN';
                  const cancelButton = (
                    <Button
                      size="sm"
                      variant="danger-ghost"
                      icon={XCircle}
                      onClick={(e) => handleCancelRequestClick(grant, e)}
                    >
                      Cancel request
                    </Button>
                  );
                  const isReviewing = reviewingId === grant.id;
                  const rejectButton = (
                    <Button
                      size="sm"
                      variant="danger-ghost"
                      icon={XCircle}
                      disabled={isReviewing}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleReject(grant.id);
                      }}
                    >
                      Reject
                    </Button>
                  );
                  return (
                    <li key={grant.id}>
                      <Card
                        interactive
                        role="button"
                        tabIndex={0}
                        aria-label={`Open request for ${grant.inventory?.name || 'asset'}`}
                        onClick={() => openGrant(grant)}
                        onKeyDown={onCardKey(grant)}
                        className={cn('p-4 sm:p-5', isSelected && 'border-primary')}
                      >
                        <div className="flex items-start gap-3">
                          {permissions.canBulkManageGrants && (
                            <span className="pt-0.5" onClick={stop}>
                              <Checkbox
                                aria-label={`Select request for ${grant.inventory?.name || 'asset'}`}
                                checked={isSelected}
                                onChange={() => handleToggleSelect(grant.id)}
                              />
                            </span>
                          )}
                          <div className="flex-1 min-w-0 space-y-3">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-fg break-words">
                                  {grant.inventory?.name || 'Unknown asset'}
                                </p>
                                <p className="text-xs text-fg-subtle mt-0.5 break-words">
                                  <span className="font-mono">{grant.inventory?.assetTag || '—'}</span>
                                  {' · '}
                                  {grantEmployeeName(grant, 'Employee')}
                                  {' · '}
                                  <span className="font-mono">REQ-{grant.id.slice(-4)}</span>
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge tone={accessLevelTone(grant.accessLevel)}>{accessLevelLabel(grant.accessLevel, grant.inventory?.assetType)}</Badge>
                                <StatusBadge status={grant.status} />
                              </div>
                            </div>

                            <p className="rounded-lg bg-surface-2 border border-line px-3 py-2 text-sm text-fg-muted break-words">
                              {grant.justification || 'No justification provided.'}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-2" onClick={stop}>
                              <p className="text-xs text-fg-subtle">
                                Requested {formatDateTime(grant.requestedStartTime || grant.createdAt)}
                              </p>
                              <div className="flex flex-wrap items-center gap-2">
                                {isEmployee ? (
                                  <>
                                    <Badge tone="warning">
                                      <Clock className="w-3.5 h-3.5" aria-hidden />
                                      Awaiting supervisor review
                                    </Badge>
                                    {permissions.canCancelOwnRequest && own && cancelButton}
                                  </>
                                ) : permissions.role === 'Manager' && highRisk ? (
                                  <>
                                    <Badge tone="warning">
                                      <Lock className="w-3.5 h-3.5" aria-hidden />
                                      Requires admin approval
                                    </Badge>
                                    {rejectButton}
                                  </>
                                ) : own ? (
                                  <>
                                    <Badge tone="warning">
                                      <Lock className="w-3.5 h-3.5" aria-hidden />
                                      Your request · needs peer review
                                    </Badge>
                                    {permissions.canCancelOwnRequest && cancelButton}
                                  </>
                                ) : (
                                  <>
                                    {permissions.canBulkManageGrants && (
                                      <IconButton
                                        icon={Trash2}
                                        label="Delete request"
                                        variant="danger-ghost"
                                        size="sm"
                                        onClick={(e) => handleDeleteClick(grant, e)}
                                      />
                                    )}
                                    {rejectButton}
                                    <Button
                                      size="sm"
                                      variant="primary"
                                      icon={CheckCircle}
                                      loading={isReviewing}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleApprove(grant.id);
                                      }}
                                    >
                                      Approve
                                    </Button>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </Card>
                    </li>
                  );
                })}
              </ul>
            ))}

          {activeTab === 'audit' &&
            (displayAuditLogs.length === 0 ? (
              <Card>
                <EmptyState
                  icon={History}
                  title="No activity recorded yet"
                  description={
                    isEmployee
                      ? 'Your access events will appear here.'
                      : 'Requests, approvals and revocations are recorded here.'
                  }
                />
              </Card>
            ) : (
              <>
                <TableContainer className="hidden md:block">
                  <table className={table.table}>
                    <thead className={table.thead}>
                      <tr>
                        <th className={table.th}>Time</th>
                        <th className={table.th}>Action</th>
                        <th className={table.th}>Actor</th>
                        <th className={table.th}>Asset</th>
                        <th className={cn(table.th, 'hidden lg:table-cell')}>IP address</th>
                        <th className={cn(table.th, 'hidden xl:table-cell')}>Session</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayAuditLogs.map((log) => {
                        const asset = inventoryName(log.inventoryId);
                        const actor = log.metadata?.actorEmail as string | undefined;
                        return (
                          <tr key={log.id} className={table.tr}>
                            <td className={cn(table.td, 'whitespace-nowrap text-xs')}>{formatDateTime(log.createdAt)}</td>
                            <td className={table.td}>
                              <Badge tone={auditActionTone(log.action)} dot>
                                {humanize(log.action)}
                              </Badge>
                            </td>
                            <td className={cn(table.td, 'max-w-[14rem] truncate')}>{actor || '—'}</td>
                            <td className={cn(table.td, 'max-w-[14rem]')}>
                              {asset ? (
                                <>
                                  <p className="text-fg truncate">{asset.name}</p>
                                  <p className="text-xs font-mono text-fg-subtle truncate">{asset.tag}</p>
                                </>
                              ) : (
                                <span className="font-mono text-xs text-fg-subtle">{log.inventoryId?.slice(0, 8) || '—'}</span>
                              )}
                            </td>
                            <td className={cn(table.td, 'hidden lg:table-cell font-mono text-xs')}>{log.ipAddress || '—'}</td>
                            <td className={cn(table.td, 'hidden xl:table-cell font-mono text-xs max-w-[10rem] truncate')}>
                              {log.sessionId || '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </TableContainer>

                <Card className="md:hidden divide-y divide-line">
                  {displayAuditLogs.map((log) => {
                    const asset = inventoryName(log.inventoryId);
                    const actor = log.metadata?.actorEmail as string | undefined;
                    return (
                      <div key={log.id} className="px-4 py-3 space-y-1.5 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone={auditActionTone(log.action)} dot>
                            {humanize(log.action)}
                          </Badge>
                          <span className="text-xs text-fg-subtle whitespace-nowrap">{formatDateTime(log.createdAt)}</span>
                        </div>
                        <p className="text-sm text-fg truncate">
                          {asset ? asset.name : 'Unknown asset'}
                          {asset?.tag && <span className="font-mono text-xs text-fg-subtle"> · {asset.tag}</span>}
                        </p>
                        {actor && <p className="text-xs text-fg-subtle truncate">By {actor}</p>}
                      </div>
                    );
                  })}
                </Card>
              </>
            ))}
        </>
      )}

      {editingGrant && (
        <EditGrantModal
          key={editingGrant.id}
          grant={editingGrant}
          permissions={permissions}
          currentUserName={currentUser?.name}
          isOwnGrant={isOwnGrant(editingGrant)}
          onClose={() => setEditingGrant(null)}
          onSaved={reload}
          onCancelRequest={(g) => handleCancelRequestClick(g)}
          onDelete={(g) => handleDeleteClick(g)}
        />
      )}

      {isModalOpen && (
        <RequestAccessModal
          currentUser={currentUser}
          permissions={permissions}
          onClose={() => setIsModalOpen(false)}
          onSubmitted={async () => {
            setActiveTab('pending');
            await reload();
          }}
        />
      )}

      <ConfirmationModal
        isOpen={!!cancelTarget}
        onClose={() => {
          if (!isCancelling) {
            setCancelTarget(null);
            setCancelError(null);
          }
        }}
        onConfirm={handleConfirmCancel}
        title="Cancel access request"
        message="Are you sure you want to withdraw and cancel this pending access request? Supervisors will no longer process this request."
        itemName={cancelTarget?.inventory?.name}
        itemTag={cancelTarget?.inventory?.assetTag}
        itemDetails={
          cancelTarget
            ? [
                { label: 'Access level', value: accessLevelLabel(cancelTarget.accessLevel, cancelTarget.inventory?.assetType) },
                { label: 'Grant type', value: humanize(cancelTarget.grantType) },
                { label: 'Justification', value: cancelTarget.justification },
                { label: 'Submitted', value: new Date(cancelTarget.requestedStartTime).toLocaleString() },
              ]
            : []
        }
        confirmLabel="Cancel request"
        cancelLabel="Keep request"
        isLoading={isCancelling}
        errorMessage={cancelError}
        variant="danger"
      />

      <ConfirmationModal
        isOpen={!!revokeTarget}
        onClose={() => {
          if (!isRevoking) {
            setRevokeTarget(null);
            setRevokeError(null);
          }
        }}
        onConfirm={handleConfirmRevoke}
        title="Revoke access"
        message="This ends the grant in PowerGrip immediately. The user's account or keys on the asset itself must be removed separately."
        itemName={revokeTarget?.inventory?.name}
        itemTag={revokeTarget?.inventory?.assetTag}
        itemDetails={
          revokeTarget
            ? [
                { label: 'Staff member', value: grantEmployeeName(revokeTarget, 'N/A') },
                { label: 'Access level', value: accessLevelLabel(revokeTarget.accessLevel, revokeTarget.inventory?.assetType) },
                { label: 'Grant type', value: humanize(revokeTarget.grantType) },
                { label: 'Valid until', value: revokeTarget.validUntil ? new Date(revokeTarget.validUntil).toLocaleString() : 'N/A' },
              ]
            : []
        }
        confirmLabel="Revoke access"
        cancelLabel="Keep active"
        isLoading={isRevoking}
        errorMessage={revokeError}
        variant="danger"
      />

      {terminalGrant && (
        <Suspense fallback={null}>
          <TerminalModal
            grant={terminalGrant}
            onClose={() => {
              setTerminalGrant(null);
              void reload();
            }}
          />
        </Suspense>
      )}

      <ConfirmationModal
        isOpen={!!deleteTarget}
        onClose={() => {
          if (!isDeleting) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={handleConfirmDelete}
        title="Delete access grant"
        message="Are you sure you want to permanently delete this access grant record from the audit registry?"
        itemName={deleteTarget?.inventory?.name}
        itemTag={deleteTarget?.inventory?.assetTag}
        itemDetails={
          deleteTarget
            ? [
                { label: 'Staff member', value: grantEmployeeName(deleteTarget, 'N/A') },
                { label: 'Status', value: humanize(deleteTarget.status) },
                { label: 'Access level', value: accessLevelLabel(deleteTarget.accessLevel, deleteTarget.inventory?.assetType) },
              ]
            : []
        }
        confirmLabel="Delete record"
        isLoading={isDeleting}
        errorMessage={deleteError}
        variant="danger"
      />

      <ConfirmationModal
        isOpen={isBulkDeleteModalOpen}
        onClose={() => {
          if (!isBulkDeleting) {
            setIsBulkDeleteModalOpen(false);
            setBulkDeleteError(null);
          }
        }}
        onConfirm={handleConfirmBulkDelete}
        title="Delete selected access grants"
        message={`Are you sure you want to permanently delete ${activeSelectedIds.length} selected access grant record(s)?`}
        confirmLabel={`Delete ${activeSelectedIds.length} grants`}
        isLoading={isBulkDeleting}
        errorMessage={bulkDeleteError}
        variant="danger"
      />
    </div>
  );
};
