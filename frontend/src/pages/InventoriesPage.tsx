import React, { useState } from 'react';
import { api, errorMessage } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { useInventoryData } from '@/hooks/useInventoryData';
import { InventoryItem } from '@/types';
import { StatusBadge } from '@/components/common/StatusBadge';
import { JsonModal } from '@/components/common/JsonModal';
import { CloudImportModal } from '@/components/common/CloudImportModal';
import { ConfirmationModal } from '@/components/common/ConfirmationModal';
import { ServiceAccountManagerModal } from '@/components/common/ServiceAccountManagerModal';
import { InventoryHistoryModal } from '@/components/common/InventoryHistoryModal';
import { BulkActionToolbar } from '@/components/common/BulkActionToolbar';
import { CreateInventoryModal } from '@/components/inventory/CreateInventoryModal';
import { EditInventoryModal } from '@/components/inventory/EditInventoryModal';
import {
  Server,
  Plus,
  Search,
  Code2,
  Globe,
  Edit3,
  Cloud,
  Trash2,
  KeyRound,
  History,
  RefreshCw,
  CheckCircle2,
  Loader2,
  Clock,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';

export const InventoriesPage: React.FC = () => {
  const { permissions } = useAuth();
  const { inventories, clients, savedCredentials, isLoading, loadError, reload } = useInventoryData(
    permissions.canSyncCloudCredentials,
  );
  const [search, setSearch] = useState('');

  // Bulk Selection State
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [bulkDeleteError, setBulkDeleteError] = useState<string | null>(null);

  // Filters
  const [scopeFilter, setScopeFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [providerFilter, setProviderFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Modal State
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isCloudImportOpen, setIsCloudImportOpen] = useState(false);
  const [isSaManagerOpen, setIsSaManagerOpen] = useState(false);
  const [historyTargetItem, setHistoryTargetItem] = useState<InventoryItem | null>(null);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [selectedJson, setSelectedJson] = useState<{ title: string; data: unknown } | null>(null);

  // Custom Delete Modal State
  const [deleteTarget, setDeleteTarget] = useState<InventoryItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Fleet Scan State
  const [isFleetScanning, setIsFleetScanning] = useState(false);
  const [fleetNotice, setFleetNotice] = useState<string | null>(null);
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
      setDeleteTarget(null);
      await reload();
    } else {
      setDeleteError(res.error || 'Failed to delete inventory asset');
    }
  };

  const handleToggleSelect = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSelectAll = () => {
    setSelectedIds(filtered.map((i) => i.id));
  };

  const handleDeselectAll = () => {
    setSelectedIds([]);
  };

  const handleConfirmBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setIsBulkDeleting(true);
    setBulkDeleteError(null);
    const res = await api.deleteInventories(selectedIds);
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

  // Fleet Quick Re-Scan
  const handleFleetReScan = async () => {
    setIsFleetScanning(true);
    setFleetNotice(null);
    setFleetError(null);
    setFleetWarnings([]);
    try {
      const results = await api.scanAllCloudCredentials();
      setFleetWarnings(results.flatMap((r) => (r.warnings || []).map((w) => `${r.credentialName}: ${w}`)));
      await reload();

      const totalDiscovered = results.reduce((acc, r) => acc + (r.totalDiscovered || 0), 0);
      const totalDrifts = results.reduce((acc, r) => acc + (r.driftEvents?.length || 0), 0);

      setFleetNotice(
        `Fleet scan completed: Scanned ${results.length} active service account(s), verified ${totalDiscovered} cloud resources, recorded ${totalDrifts} drift update(s).`,
      );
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
          (inv.primaryIp || '').includes(s));
    }
    return match;
  });

  const activeSaCount = savedCredentials.filter((c) => c.isActive && c.autoScanInterval !== 'OFF').length;

  return (
    <div className="space-y-6">
      {/* Header & Fleet Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-400 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <Server className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                Infrastructure Inventory & CMDB
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  {inventories.length} Resources
                </span>
              </h2>
              <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
                <span>Multi-cloud instances, Kubernetes clusters, and databases</span>
                <span>•</span>
                <span className="flex items-center gap-1 text-emerald-400 font-mono text-[11px]">
                  <Clock className="w-3 h-3" /> Auto-Scan: {activeSaCount} Active
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {permissions.canSyncCloudCredentials && (
            <>
              {/* Service Account Manager Button */}
              <button
                onClick={() => setIsSaManagerOpen(true)}
                className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-xl text-xs font-semibold shadow-sm flex items-center gap-2 transition-all hover:border-brand-500 cursor-pointer"
              >
                <KeyRound className="w-4 h-4 text-brand-400" />
                <span>Cloud Keys</span>
                <span className="px-1.5 py-0.2 rounded bg-slate-800 text-brand-300 text-[10px] font-mono border border-slate-700">
                  {savedCredentials.length}
                </span>
              </button>

              {/* Quick Fleet Re-Scan Button */}
              <button
                onClick={handleFleetReScan}
                disabled={isFleetScanning || savedCredentials.length === 0}
                className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-slate-200 border border-slate-700 rounded-xl text-xs font-semibold shadow-sm flex items-center gap-2 transition-all hover:border-emerald-500 cursor-pointer"
                title="Trigger immediate re-scan across all active service accounts"
              >
                {isFleetScanning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                    <span>Re-scanning (up to 30 s)...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-4 h-4 text-emerald-400" />
                    <span>Re-scan Fleet</span>
                  </>
                )}
              </button>
            </>
          )}

          {permissions.canCreateInventory ? (
            <>
              {/* Import from Cloud */}
              <button
                onClick={() => setIsCloudImportOpen(true)}
                className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-xs font-semibold shadow-sm flex items-center gap-2 transition-all cursor-pointer"
              >
                <Cloud className="w-4 h-4 text-brand-400" />
                Import Cloud
              </button>

              {/* Register Asset */}
              <button
                onClick={() => setIsCreateOpen(true)}
                className="px-4 py-2 bg-brand-600 hover:bg-brand-500 text-white rounded-xl text-xs font-semibold shadow-lg shadow-brand-600/20 flex items-center gap-2 transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Register Asset
              </button>
            </>
          ) : (
            <div className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-[11px] text-slate-400 flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>{permissions.roleDisplayName} (CMDB Read-Only)</span>
            </div>
          )}
        </div>
      </div>

      {/* Fleet Scan Notice Banner */}
      {fleetNotice && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-semibold flex items-center justify-between gap-3 animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{fleetNotice}</span>
          </div>
          <button
            onClick={() => setFleetNotice(null)}
            className="text-emerald-400/70 hover:text-emerald-300 text-xs font-bold"
          >
            Dismiss
          </button>
        </div>
      )}

      {fleetError && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-semibold flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{fleetError}</span>
          </div>
          <button onClick={() => setFleetError(null)} className="text-rose-400/70 hover:text-rose-300 text-xs font-bold">
            Dismiss
          </button>
        </div>
      )}

      {fleetWarnings.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs space-y-1">
          {fleetWarnings.map((w, i) => (
            <div key={i} className="flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {loadError && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="glass-panel p-4 rounded-2xl flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input
            type="text"
            placeholder="Search by hostname, IP address, tag, or region..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-10 pr-4 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-brand-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={scopeFilter}
            onChange={(e) => setScopeFilter(e.target.value)}
            className="bg-slate-900 border border-slate-800 text-slate-300 text-xs rounded-xl px-3 py-2 focus:outline-none focus:border-brand-500"
          >
            <option value="ALL">All Scopes</option>
            <option value="CLIENT">Client Assets</option>
            <option value="INTERNAL">Internal Assets</option>
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="bg-slate-900 border border-slate-800 text-slate-300 text-xs rounded-xl px-3 py-2 focus:outline-none focus:border-brand-500"
          >
            <option value="ALL">All Types</option>
            <option value="VIRTUAL_MACHINE">Virtual Machine</option>
            <option value="KUBERNETES">Kubernetes</option>
            <option value="DATABASE">Database</option>
            <option value="VPN_GATEWAY">VPN Gateway</option>
            <option value="CLOUD_ACCOUNT">Cloud Account</option>
          </select>

          <select
            value={providerFilter}
            onChange={(e) => setProviderFilter(e.target.value)}
            className="bg-slate-900 border border-slate-800 text-slate-300 text-xs rounded-xl px-3 py-2 focus:outline-none focus:border-brand-500"
          >
            <option value="ALL">All Providers</option>
            <option value="GCP">Google Cloud (GCP)</option>
            <option value="AWS">Amazon AWS</option>
            <option value="ALI_CLOUD">Alibaba Cloud</option>
            <option value="DIGITAL_OCEAN">DigitalOcean</option>
            <option value="ON_PREMISE">On-Premise / Bare Metal</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-slate-900 border border-slate-800 text-slate-300 text-xs rounded-xl px-3 py-2 focus:outline-none focus:border-brand-500"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">ACTIVE</option>
            <option value="MAINTENANCE">MAINTENANCE</option>
            <option value="PROVISIONING">PROVISIONING</option>
            <option value="DECOMMISSIONED">DECOMMISSIONED</option>
            <option value="ISOLATED">ISOLATED</option>
          </select>
        </div>
      </div>

      {/* Bulk Selection Toolbar (Admin Only) */}
      {permissions.canDeleteInventory && (
        <BulkActionToolbar
          selectedCount={selectedIds.length}
          totalCount={filtered.length}
          onSelectAll={handleSelectAll}
          onDeselectAll={handleDeselectAll}
          onDeleteSelected={() => setIsBulkDeleteModalOpen(true)}
          isAllSelected={selectedIds.length === filtered.length && filtered.length > 0}
          resourceName="assets"
          deleteLabel={`Delete Selected (${selectedIds.length})`}
        />
      )}

      {/* Inventory Table */}
      <div className="glass-panel rounded-2xl overflow-hidden border border-slate-800">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/80 border-b border-slate-800 text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
              <tr>
                {permissions.canDeleteInventory && (
                  <th className="px-4 py-3.5 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={selectedIds.length === filtered.length && filtered.length > 0}
                      onChange={(e) => {
                        if (e.target.checked) handleSelectAll();
                        else handleDeselectAll();
                      }}
                      className="w-4 h-4 rounded bg-slate-800 border-slate-700 text-brand-500 focus:ring-brand-500/30 cursor-pointer"
                      title={selectedIds.length === filtered.length && filtered.length > 0 ? 'Deselect All' : 'Select All'}
                    />
                  </th>
                )}
                <th className="px-4 py-3.5">Asset Tag & Hostname</th>
                <th className="px-4 py-3.5">Scope & Owner</th>
                <th className="px-4 py-3.5">Type & Provider</th>
                <th className="px-4 py-3.5">Network & Region</th>
                <th className="px-4 py-3.5">Status</th>
                <th className="px-4 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-slate-300">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-slate-500 text-xs">
                    <Loader2 className="w-5 h-5 animate-spin text-brand-400 inline-block mr-2" />
                    Loading infrastructure inventory...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-slate-500 text-xs">
                    No infrastructure assets found matching current filters.
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const isSelected = selectedIds.includes(item.id);
                  return (
                    <tr
                      key={item.id}
                      onClick={() => setEditingItem({ ...item })}
                      className={`hover:bg-slate-900/60 cursor-pointer transition-colors group ${
                        isSelected ? 'bg-brand-500/5' : ''
                      }`}
                    >
                      {permissions.canDeleteInventory && (
                        <td
                          className="px-4 py-4 w-10 text-center"
                          onClick={(e) => handleToggleSelect(item.id, e)}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => {}}
                            className="w-4 h-4 rounded bg-slate-800 border-slate-700 text-brand-500 focus:ring-brand-500/30 cursor-pointer"
                          />
                        </td>
                      )}

                      <td className="px-4 py-4">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] text-emerald-400 font-bold">
                            {item.assetTag}
                          </span>
                          <span className="text-[10px] text-brand-400 opacity-0 group-hover:opacity-100 transition-opacity font-semibold flex items-center gap-1">
                            <Edit3 className="w-3 h-3" /> {permissions.canEditInventory ? 'Edit' : 'View'}
                          </span>
                        </div>
                        <span className="font-bold text-white text-xs block mt-0.5 group-hover:text-emerald-400 transition-colors">
                          {item.name}
                        </span>
                      </td>

                      <td className="px-4 py-4">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge status={item.assetScope} />
                          <span className="text-slate-400 text-xs truncate max-w-[160px]">
                            {item.client?.name || 'Internal MSP'}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-4">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge status={item.provider} />
                          <span className="font-mono text-slate-300 text-xs">
                            {item.assetType.replace(/_/g, ' ')}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-4">
                        <p className="font-mono text-slate-200 text-xs font-semibold">{item.primaryIp || '—'}</p>
                        <p className="text-[11px] text-slate-400 flex items-center gap-1">
                          <Globe className="w-3 h-3 text-slate-500" />
                          {item.region}
                        </p>
                      </td>

                      <td className="px-4 py-4">
                        <StatusBadge status={item.status} />
                      </td>

                      <td className="px-4 py-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* History & Drift Timeline Button */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setHistoryTargetItem(item);
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700 font-medium text-xs inline-flex items-center gap-1.5 transition-colors"
                            title="View Historical Changes & Drift Log"
                          >
                            <History className="w-3.5 h-3.5 text-amber-400" />
                            History
                          </button>

                          {/* Specs JSON Button */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedJson({
                                title: `JSON Specs: ${item.name}`,
                                data: {
                                  specs: item.specs,
                                  connectionInfo: item.connectionInfo,
                                  tags: item.tags,
                                },
                              });
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700 font-medium text-xs inline-flex items-center gap-1.5 transition-colors"
                            title="View JSON Specs"
                          >
                            <Code2 className="w-3.5 h-3.5 text-brand-400" />
                            Specs
                          </button>

                          {/* Delete Asset Button (Admin Only) */}
                          {permissions.canDeleteInventory && (
                            <button
                              type="button"
                              onClick={(e) => handleDeleteClick(item, e)}
                              className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 border border-rose-500/30 text-xs inline-flex items-center transition-colors cursor-pointer"
                              title={`Delete asset ${item.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Service Accounts & Cloud Keys Vault Modal */}
      <ServiceAccountManagerModal
        isOpen={isSaManagerOpen}
        onClose={() => setIsSaManagerOpen(false)}
        clients={clients}
        onUpdated={() => void reload()}
      />

      {/* Historical Change Audit & Drift Timeline Modal */}
      <InventoryHistoryModal
        isOpen={!!historyTargetItem}
        onClose={() => setHistoryTargetItem(null)}
        inventoryItem={historyTargetItem}
      />

      {/* Cloud Provider Import Wizard Dialog */}
      <CloudImportModal
        isOpen={isCloudImportOpen}
        onClose={() => setIsCloudImportOpen(false)}
        clients={clients}
        onImportComplete={() => void reload()}
      />

      {/* Edit Inventory Modal */}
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
        />
      )}

      {/* JSON Specs Viewer Modal */}
      {selectedJson && (
        <JsonModal
          isOpen={true}
          onClose={() => setSelectedJson(null)}
          title={selectedJson.title}
          data={selectedJson.data}
        />
      )}

      {/* Create Asset Modal */}
      {isCreateOpen && (
        <CreateInventoryModal
          clients={clients}
          onClose={() => setIsCreateOpen(false)}
          onCreated={() => {
            setIsCreateOpen(false);
            void reload();
          }}
        />
      )}

      {/* Reusable Enterprise Confirmation Modal */}
      <ConfirmationModal
        isOpen={!!deleteTarget}
        onClose={() => {
          if (!isDeleting) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={handleConfirmDelete}
        title="Delete Inventory Asset"
        message="Are you sure you want to permanently delete this infrastructure resource from the CMDB? This action cannot be undone."
        itemName={deleteTarget?.name}
        itemTag={deleteTarget?.assetTag}
        itemDetails={
          deleteTarget
            ? [
                { label: 'Provider', value: deleteTarget.provider },
                { label: 'Primary IP', value: deleteTarget.primaryIp || '—' },
                { label: 'Asset Type', value: deleteTarget.assetType },
                { label: 'Environment', value: deleteTarget.environment },
              ]
            : []
        }
        confirmLabel="Delete Asset"
        isLoading={isDeleting}
        errorMessage={deleteError}
        variant="danger"
      />

      {/* Bulk Delete Confirmation Modal */}
      <ConfirmationModal
        isOpen={isBulkDeleteModalOpen}
        onClose={() => {
          if (!isBulkDeleting) {
            setIsBulkDeleteModalOpen(false);
            setBulkDeleteError(null);
          }
        }}
        onConfirm={handleConfirmBulkDelete}
        title={`Delete ${selectedIds.length} Selected Assets`}
        message={`Are you sure you want to permanently delete all ${selectedIds.length} selected infrastructure assets from the CMDB? All linked access grants and drift history will also be permanently purged.`}
        itemName={`${selectedIds.length} Infrastructure Assets Selected`}
        itemTag="BULK_DELETE"
        confirmLabel={`Delete ${selectedIds.length} Assets`}
        isLoading={isBulkDeleting}
        errorMessage={bulkDeleteError}
        variant="danger"
      />
    </div>
  );
};
