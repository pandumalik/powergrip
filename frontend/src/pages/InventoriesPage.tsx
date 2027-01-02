import React, { useState } from 'react';
import { api, errorMessage } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { useInventoryData } from '@/hooks/useInventoryData';
import type { InventoryItem } from '@/types';
import { StatusBadge } from '@/components/common/StatusBadge';
import { JsonModal } from '@/components/common/JsonModal';
import { CloudImportModal } from '@/components/common/CloudImportModal';
import { ConfirmationModal } from '@/components/common/ConfirmationModal';
import { ServiceAccountManagerModal } from '@/components/common/ServiceAccountManagerModal';
import { InventoryHistoryModal } from '@/components/common/InventoryHistoryModal';
import { BulkActionToolbar } from '@/components/common/BulkActionToolbar';
import { CreateInventoryModal } from '@/components/inventory/CreateInventoryModal';
import { EditInventoryModal } from '@/components/inventory/EditInventoryModal';
import { SshAccountsModal } from '@/components/inventory/SshAccountsModal';
import { assetTypeLabel, providerLabel, publicIp } from '@/components/inventory/labels';
import { describeScan } from '@/utils/scan';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  IconButton,
  Input,
  LoadingState,
  PageHeader,
  Select,
  TableContainer,
  Toolbar,
  cn,
  table,
} from '@/components/ui';
import {
  Server,
  Plus,
  Search,
  Code2,
  Globe,
  Cloud,
  Trash2,
  KeyRound,
  History,
  RefreshCw,
  Clock,
} from 'lucide-react';

export const InventoriesPage: React.FC = () => {
  const { permissions } = useAuth();
  const { inventories, savedCredentials, isLoading, loadError, reload } = useInventoryData(
    permissions.canSyncCloudCredentials,
  );
  const [search, setSearch] = useState('');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [bulkDeleteError, setBulkDeleteError] = useState<string | null>(null);

  const [scopeFilter, setScopeFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [providerFilter, setProviderFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isCloudImportOpen, setIsCloudImportOpen] = useState(false);
  const [isSaManagerOpen, setIsSaManagerOpen] = useState(false);
  const [sshTargetItem, setSshTargetItem] = useState<InventoryItem | null>(null);
  const [historyTargetItem, setHistoryTargetItem] = useState<InventoryItem | null>(null);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [selectedJson, setSelectedJson] = useState<{ title: string; data: unknown } | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<InventoryItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [isFleetScanning, setIsFleetScanning] = useState(false);
  const [fleetNotice, setFleetNotice] = useState<ReturnType<typeof describeScan> | null>(null);
  const [fleetError, setFleetError] = useState<string | null>(null);
  const [fleetWarnings, setFleetWarnings] = useState<string[]>([]);

  const handleDeleteClick = (item: InventoryItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setDeleteTarget(item);
    setDeleteError(null);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setDeleteError(null);
    const res = await api.deleteInventory(deleteTarget.id);
    setIsDeleting(false);
    if (res.success) {
      if (editingItem?.id === deleteTarget.id) {
        setEditingItem(null);
      }
      setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      setDeleteTarget(null);
      await reload();
    } else {
      setDeleteError(res.error || 'Failed to delete inventory asset');
    }
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const handleSelectAll = () => {
    setSelectedIds(filtered.map((i) => i.id));
  };

  const handleDeselectAll = () => {
    setSelectedIds([]);
  };

  const handleFleetReScan = async () => {
    setIsFleetScanning(true);
    setFleetNotice(null);
    setFleetError(null);
    setFleetWarnings([]);
    try {
      const results = await api.scanAllCloudCredentials();
      setFleetWarnings(results.flatMap((r) => (r.warnings || []).map((w) => `${r.credentialName}: ${w}`)));
      await reload();

      setFleetNotice(describeScan(results));
    } catch (err) {
      setFleetError(errorMessage(err, 'Fleet re-scan failed'));
    } finally {
      setIsFleetScanning(false);
    }
  };

  const filtered = inventories.filter((inv) => {
    let match = true;
    if (scopeFilter !== 'ALL') match = match && inv.assetScope === scopeFilter;
    if (typeFilter !== 'ALL') match = match && inv.assetType === typeFilter;
    if (providerFilter !== 'ALL') match = match && inv.provider === providerFilter;
    if (statusFilter !== 'ALL') match = match && inv.status === statusFilter;
    if (search) {
      const s = search.toLowerCase();
      match =
        match &&
        (inv.name.toLowerCase().includes(s) ||
          inv.assetTag.toLowerCase().includes(s) ||
          inv.region.toLowerCase().includes(s) ||
          (inv.primaryIp || '').toLowerCase().includes(s) ||
          (publicIp(inv.specs) || '').includes(s));
    }
    return match;
  });

  const visibleIds = new Set(filtered.map((i) => i.id));
  const activeSelectedIds = selectedIds.filter((id) => visibleIds.has(id));
  const canSelect = permissions.canDeleteInventory;
  const isAllSelected = activeSelectedIds.length === filtered.length && filtered.length > 0;
  const isSomeSelected = activeSelectedIds.length > 0 && !isAllSelected;
  const hasFilters =
    search !== '' || scopeFilter !== 'ALL' || typeFilter !== 'ALL' || providerFilter !== 'ALL' || statusFilter !== 'ALL';

  const clearFilters = () => {
    setSearch('');
    setScopeFilter('ALL');
    setTypeFilter('ALL');
    setProviderFilter('ALL');
    setStatusFilter('ALL');
  };

  const handleConfirmBulkDelete = async () => {
    if (activeSelectedIds.length === 0) return;
    setIsBulkDeleting(true);
    setBulkDeleteError(null);
    const res = await api.deleteInventories(activeSelectedIds);
    setIsBulkDeleting(false);
    if (res.success) {
      setSelectedIds([]);
      setIsBulkDeleteModalOpen(false);
      await reload();
    } else {
      setBulkDeleteError(res.errors.join(', ') || 'Failed to delete selected assets');
      await reload();
    }
  };

  const activeSaCount = savedCredentials.filter((c) => c.isActive && c.autoScanInterval !== 'OFF').length;

  const showSpecs = (item: InventoryItem) =>
    setSelectedJson({
      title: `JSON specs: ${item.name}`,
      data: { specs: item.specs, connectionInfo: item.connectionInfo, tags: item.tags },
    });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Infrastructure inventory"
        meta={
          <>
            <Badge tone="neutral">{inventories.length}</Badge>
            {permissions.canSyncCloudCredentials && (
              <Badge tone={activeSaCount > 0 ? 'success' : 'neutral'}>
                <Clock className="w-3 h-3" aria-hidden />
                Auto-scan: {activeSaCount} active
              </Badge>
            )}
          </>
        }
        description="Multi-cloud instances, Kubernetes clusters, databases and storage assets."
        actions={
          <>
            {permissions.canSyncCloudCredentials && (
              <>
                <Button variant="secondary" icon={KeyRound} onClick={() => setIsSaManagerOpen(true)}>
                  Cloud keys
                  <span className="text-fg-subtle tabular-nums">{savedCredentials.length}</span>
                </Button>
                <Button
                  variant="secondary"
                  icon={RefreshCw}
                  loading={isFleetScanning}
                  disabled={savedCredentials.length === 0}
                  onClick={() => void handleFleetReScan()}
                  title="Trigger immediate re-scan across all active service accounts"
                >
                  {isFleetScanning ? 'Re-scanning (up to 30 s)…' : 'Re-scan fleet'}
                </Button>
              </>
            )}

            {permissions.canCreateInventory ? (
              <>
                <Button variant="secondary" icon={Cloud} onClick={() => setIsCloudImportOpen(true)}>
                  Import cloud
                </Button>
                <Button variant="primary" icon={Plus} onClick={() => setIsCreateOpen(true)}>
                  Register asset
                </Button>
              </>
            ) : (
              <Badge tone="neutral">{permissions.roleDisplayName} · read only</Badge>
            )}
          </>
        }
      />

      {fleetNotice && (
        <Alert tone="success" onDismiss={() => setFleetNotice(null)}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{fleetNotice.text}</span>
            {fleetNotice.newCount > 0 && permissions.canCreateInventory && (
              <Button size="sm" variant="secondary" icon={Cloud} onClick={() => setIsCloudImportOpen(true)}>
                Import new assets
              </Button>
            )}
          </div>
        </Alert>
      )}

      {fleetError && (
        <Alert tone="danger" onDismiss={() => setFleetError(null)}>
          {fleetError}
        </Alert>
      )}

      {fleetWarnings.length > 0 && (
        <Alert tone="warning" title="Scan warnings" onDismiss={() => setFleetWarnings([])}>
          <ul className="list-disc pl-4 space-y-1">
            {fleetWarnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </Alert>
      )}

      {loadError && (
        <Alert tone="danger">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{loadError}</span>
            <Button size="sm" variant="secondary" onClick={() => void reload()}>
              Retry
            </Button>
          </div>
        </Alert>
      )}

      <div className="space-y-3">
        <Toolbar>
          <div className="relative flex-1 min-w-0 md:min-w-[16rem]">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle"
              aria-hidden
            />
            <Input
              type="search"
              aria-label="Search inventory"
              placeholder="Search hostname, IP, tag or region"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            <Select aria-label="Filter by scope" value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value)}>
              <option value="ALL">All scopes</option>
              <option value="CLIENT">Client assets</option>
              <option value="INTERNAL">Internal assets</option>
            </Select>

            <Select aria-label="Filter by asset type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="ALL">All types</option>
              <option value="VIRTUAL_MACHINE">Virtual machine</option>
              <option value="KUBERNETES">Kubernetes</option>
              <option value="DATABASE">Database</option>
              <option value="STORAGE_BUCKET">Storage bucket</option>
              <option value="VPN_GATEWAY">VPN gateway</option>
              <option value="NETWORK_VPC">Network VPC</option>
              <option value="CLOUD_ACCOUNT">Cloud account</option>
              <option value="OTHER">Other</option>
            </Select>

            <Select
              aria-label="Filter by cloud provider"
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value)}
            >
              <option value="ALL">All providers</option>
              <option value="GCP">Google Cloud (GCP)</option>
              <option value="AWS">Amazon AWS</option>
              <option value="AZURE">Azure</option>
              <option value="ALI_CLOUD">Alibaba Cloud</option>
              <option value="DIGITAL_OCEAN">DigitalOcean</option>
              <option value="ON_PREMISE">On-premise</option>
              <option value="HYBRID">Hybrid</option>
            </Select>

            <Select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="ALL">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="MAINTENANCE">Maintenance</option>
              <option value="PROVISIONING">Provisioning</option>
              <option value="DECOMMISSIONED">Decommissioned</option>
              <option value="ISOLATED">Isolated</option>
            </Select>
          </div>
        </Toolbar>

        {canSelect && (
          <BulkActionToolbar
            selectedCount={activeSelectedIds.length}
            totalCount={filtered.length}
            onSelectAll={handleSelectAll}
            onDeselectAll={handleDeselectAll}
            onDeleteSelected={() => setIsBulkDeleteModalOpen(true)}
            isAllSelected={isAllSelected}
            resourceName="assets"
            deleteLabel={`Delete selected (${activeSelectedIds.length})`}
          />
        )}

        {isLoading && inventories.length === 0 ? (
          <Card>
            <LoadingState label="Loading infrastructure inventory…" />
          </Card>
        ) : filtered.length === 0 ? (
          <Card>
            <EmptyState
              icon={Server}
              title={hasFilters ? 'No assets match your filters' : 'No infrastructure assets yet'}
              description={
                hasFilters
                  ? 'Try clearing or adjusting your search and filter criteria.'
                  : 'Register an asset manually or import resources from your cloud provider.'
              }
              action={
                hasFilters ? (
                  <Button variant="secondary" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          </Card>
        ) : (
          <TableContainer>
            <table className={cn(table.table, 'hidden md:table')}>
              <thead className={table.thead}>
                <tr>
                  {canSelect && (
                    <th className={cn(table.th, 'w-10 pr-0')}>
                      <Checkbox
                        aria-label="Select all assets"
                        checked={isAllSelected}
                        indeterminate={isSomeSelected}
                        onChange={() => (isAllSelected ? handleDeselectAll() : handleSelectAll())}
                      />
                    </th>
                  )}
                  <th className={table.th}>Asset</th>
                  <th className={table.th}>Scope & owner</th>
                  <th className={table.th}>Provider & type</th>
                  <th className={table.th}>Network & region</th>
                  <th className={table.th}>Status</th>
                  <th className={cn(table.th, 'text-right')}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => {
                  const isSelected = activeSelectedIds.includes(item.id);
                  return (
                    <tr
                      key={item.id}
                      onClick={() => setEditingItem({ ...item })}
                      className={cn(table.tr, 'cursor-pointer', isSelected && 'bg-brand-500/5')}
                    >
                      {canSelect && (
                        <td className={cn(table.td, 'pr-0')} onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            aria-label={`Select ${item.name}`}
                            checked={isSelected}
                            onChange={() => handleToggleSelect(item.id)}
                          />
                        </td>
                      )}

                      <td className={cn(table.td, 'max-w-xs')}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingItem({ ...item });
                          }}
                          className="block max-w-full text-left text-sm font-medium text-fg hover:text-primary-fg truncate cursor-pointer"
                        >
                          {item.name}
                        </button>
                        <span className="block text-xs font-mono text-fg-subtle truncate">{item.assetTag}</span>
                      </td>

                      <td className={table.td}>
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge status={item.assetScope} dot={false} />
                          <span className="text-xs text-fg-subtle truncate max-w-[160px]">
                            {item.client?.name || 'Internal MSP'}
                          </span>
                        </div>
                      </td>

                      <td className={table.td}>
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge status={item.provider} dot={false} />
                          <span className="text-xs text-fg-muted">{assetTypeLabel(item.assetType)}</span>
                        </div>
                      </td>

                      <td className={table.td}>
                        <p className="font-mono text-xs text-fg">{item.primaryIp || '—'}</p>
                        {publicIp(item.specs) && (
                          <p className="text-xs text-fg-subtle mt-0.5">
                            External <span className="font-mono text-fg">{publicIp(item.specs)}</span>
                          </p>
                        )}
                        <p className="text-xs text-fg-subtle flex items-center gap-1 mt-0.5">
                          <Globe className="w-3 h-3 shrink-0" aria-hidden />
                          <span className="truncate max-w-[160px]">{item.region}</span>
                        </p>
                      </td>

                      <td className={table.td}>
                        <StatusBadge status={item.status} />
                      </td>

                      <td className={cn(table.td, 'text-right')} onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            size="sm"
                            variant="secondary"
                            icon={History}
                            onClick={() => setHistoryTargetItem(item)}
                            title="View change history and drift log"
                          >
                            History
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            icon={Code2}
                            onClick={() => showSpecs(item)}
                            title="View JSON specs"
                          >
                            Specs
                          </Button>
                          {canSelect && (
                            <IconButton
                              icon={Trash2}
                              label={`Delete ${item.name}`}
                              variant="danger-ghost"
                              size="sm"
                              onClick={(e) => handleDeleteClick(item, e)}
                            />
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <ul className="md:hidden divide-y divide-line">
              {filtered.map((item) => {
                const isSelected = activeSelectedIds.includes(item.id);
                return (
                  <li key={item.id} className={cn('p-4', isSelected && 'bg-brand-500/5')}>
                    <div className="flex items-start gap-3">
                      {canSelect && (
                        <Checkbox
                          aria-label={`Select ${item.name}`}
                          checked={isSelected}
                          onChange={() => handleToggleSelect(item.id)}
                          className="mt-1"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => setEditingItem({ ...item })}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <span className="block text-sm font-medium text-fg break-words">{item.name}</span>
                        <span className="block text-xs font-mono text-fg-subtle break-all">
                          {item.assetTag} · {item.primaryIp || 'No IP'}
                          {publicIp(item.specs) && ` · External ${publicIp(item.specs)}`}
                        </span>
                        <span className="block text-xs text-fg-muted mt-1">
                          {assetTypeLabel(item.assetType)} · {providerLabel(item.provider)} · {item.region}
                        </span>
                        <span className="block text-xs text-fg-subtle">{item.client?.name || 'Internal MSP'}</span>
                      </button>
                      <StatusBadge status={item.status} />
                    </div>
                    <div className={cn('mt-3 flex items-center gap-2', canSelect && 'pl-7')}>
                      <Button icon={History} onClick={() => setHistoryTargetItem(item)}>
                        History
                      </Button>
                      <Button icon={Code2} onClick={() => showSpecs(item)}>
                        Specs
                      </Button>
                      {canSelect && (
                        <IconButton
                          icon={Trash2}
                          label={`Delete ${item.name}`}
                          variant="danger-ghost"
                          onClick={(e) => handleDeleteClick(item, e)}
                          className="ml-auto -mr-2"
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </TableContainer>
        )}
      </div>

      <ServiceAccountManagerModal
        isOpen={isSaManagerOpen}
        onClose={() => setIsSaManagerOpen(false)}
        onUpdated={() => void reload()}
        onImport={() => {
          setIsSaManagerOpen(false);
          setIsCloudImportOpen(true);
        }}
      />

      <InventoryHistoryModal
        isOpen={!!historyTargetItem}
        onClose={() => setHistoryTargetItem(null)}
        inventoryItem={historyTargetItem}
      />

      <CloudImportModal
        isOpen={isCloudImportOpen}
        onClose={() => setIsCloudImportOpen(false)}
        onImportComplete={() => void reload()}
      />

      {editingItem && (
        <EditInventoryModal
          key={editingItem.id}
          item={editingItem}
          permissions={permissions}
          onClose={() => setEditingItem(null)}
          onSaved={() => {
            setEditingItem(null);
            void reload();
          }}
          onDeleteClick={(item) => handleDeleteClick(item)}
          onSshClick={(item) => {
            setEditingItem(null);
            setSshTargetItem(item);
          }}
        />
      )}

      {sshTargetItem && <SshAccountsModal item={sshTargetItem} onClose={() => setSshTargetItem(null)} />}

      {selectedJson && (
        <JsonModal
          isOpen={true}
          onClose={() => setSelectedJson(null)}
          title={selectedJson.title}
          data={selectedJson.data}
        />
      )}

      {isCreateOpen && (
        <CreateInventoryModal
          onClose={() => setIsCreateOpen(false)}
          onCreated={() => {
            setIsCreateOpen(false);
            void reload();
          }}
        />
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
        title="Delete inventory asset"
        message="This permanently deletes the infrastructure resource from the CMDB. This action cannot be undone."
        itemName={deleteTarget?.name}
        itemTag={deleteTarget?.assetTag}
        itemDetails={
          deleteTarget
            ? [
                { label: 'Provider', value: deleteTarget.provider },
                { label: 'Primary IP', value: deleteTarget.primaryIp || '—' },
                { label: 'Asset type', value: assetTypeLabel(deleteTarget.assetType) },
                { label: 'Environment', value: deleteTarget.environment },
              ]
            : []
        }
        confirmLabel="Delete asset"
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
        title={`Delete ${activeSelectedIds.length} selected asset${activeSelectedIds.length === 1 ? '' : 's'}`}
        message={`This permanently deletes ${activeSelectedIds.length} selected infrastructure asset${activeSelectedIds.length === 1 ? '' : 's'} from the CMDB along with linked access grants and history.`}
        confirmLabel={`Delete ${activeSelectedIds.length} asset${activeSelectedIds.length === 1 ? '' : 's'}`}
        isLoading={isBulkDeleting}
        errorMessage={bulkDeleteError}
        variant="danger"
      />
    </div>
  );
};
