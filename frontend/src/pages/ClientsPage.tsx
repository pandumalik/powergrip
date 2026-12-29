import React, { useState } from 'react';
import { api, errorMessage } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import type { Client, UpdatePayload } from '@/types';
import { StatusBadge } from '@/components/common/StatusBadge';
import { ConfirmationModal } from '@/components/common/ConfirmationModal';
import { BulkActionToolbar } from '@/components/common/BulkActionToolbar';
import { CreateClientModal, CreateClientForm } from '@/components/clients/CreateClientModal';
import { EditClientModal } from '@/components/clients/EditClientModal';
import { IndustryCatalogModal } from '@/components/clients/IndustryCatalogModal';
import { useClientsData } from '@/hooks/useClientsData';
import { Building2, Plus, Search, Layers, Trash2, MapPin, Mail } from 'lucide-react';
import {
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

const formatLocation = (c: Client) => [c.city, c.country].filter(Boolean).join(', ') || '—';
const contractCount = (c: Client) => {
  const n = c.contracts?.length || 0;
  return n === 0 ? 'None' : `${n} contract${n === 1 ? '' : 's'}`;
};

/**
 * Builds a PUT payload containing only the fields the user changed.
 * Optional fields cleared by the user are sent as explicit `null`.
 */
function buildClientUpdate(original: Client, draft: Client): UpdatePayload<Client> {
  const payload: UpdatePayload<Client> = {};
  if (draft.name !== original.name) payload.name = draft.name;
  if (draft.code !== original.code) payload.code = draft.code;
  if (draft.status !== original.status) payload.status = draft.status;
  if (draft.billingEmail !== original.billingEmail) payload.billingEmail = draft.billingEmail;
  if (draft.country !== original.country) payload.country = draft.country;
  if (draft.industry !== original.industry) payload.industry = draft.industry;
  const city = (draft.city || '').trim();
  if (city !== (original.city || '')) payload.city = city === '' ? null : city;
  return payload;
}

export const ClientsPage: React.FC = () => {
  const { permissions } = useAuth();
  const { clients, industries, setIndustries, isLoading, loadError, reload: loadData } = useClientsData();
  const [search, setSearch] = useState('');
  const [industryFilter, setIndustryFilter] = useState('ALL');

  // Bulk Selection State
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [bulkDeleteError, setBulkDeleteError] = useState<string | null>(null);

  // Modals
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [isIndustryModalOpen, setIsIndustryModalOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [industryError, setIndustryError] = useState<string | null>(null);

  // Custom Delete Modal State
  const [deleteTarget, setDeleteTarget] = useState<Client | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openCreate = () => {
    setFormError(null);
    setIsCreateOpen(true);
  };

  const openEdit = (client: Client) => {
    setFormError(null);
    setEditingClient(client);
  };

  const handleCreateIndustry = async (name: string): Promise<boolean> => {
    setIndustryError(null);
    try {
      setIndustries(await api.addIndustry(name));
      return true;
    } catch (err) {
      setIndustryError(errorMessage(err, 'Failed to add industry'));
      return false;
    }
  };

  const handleDeleteIndustry = async (ind: string) => {
    setIndustryError(null);
    try {
      setIndustries(await api.deleteIndustry(ind));
    } catch (err) {
      setIndustryError(errorMessage(err, 'Failed to delete industry'));
    }
  };

  const handleCreate = async (form: CreateClientForm) => {
    const selectedIndustry = (form.industry || industries[0] || 'General').trim();
    setIsSaving(true);
    setFormError(null);
    try {
      // Persist new category to MISC database table ONLY upon saving client
      if (selectedIndustry && !industries.includes(selectedIndustry)) {
        await api.addIndustry(selectedIndustry);
      }
      await api.createClient({
        name: form.name,
        code: form.code,
        industry: selectedIndustry,
        billingEmail: form.billingEmail,
        country: form.country,
        city: form.city,
      });
      setIsCreateOpen(false);
      await loadData();
    } catch (err) {
      setFormError(errorMessage(err, 'Failed to create client'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleUpdate = async (draft: Client) => {
    if (!editingClient) return;
    const selectedIndustry = (draft.industry || industries[0] || 'General').trim();
    const payload = buildClientUpdate(editingClient, { ...draft, industry: selectedIndustry });
    if (Object.keys(payload).length === 0) {
      setEditingClient(null);
      return;
    }

    setIsSaving(true);
    setFormError(null);
    try {
      // Persist new category to MISC database table ONLY upon saving client
      if (selectedIndustry && !industries.includes(selectedIndustry)) {
        await api.addIndustry(selectedIndustry);
      }
      await api.updateClient(editingClient.id, payload);
      setEditingClient(null);
      await loadData();
    } catch (err) {
      setFormError(errorMessage(err, 'Failed to update client'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteClick = (client: Client, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setDeleteTarget(client);
    setDeleteError(null);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setDeleteError(null);
    const res = await api.deleteClient(deleteTarget.id);
    setIsDeleting(false);
    if (res.success) {
      if (editingClient?.id === deleteTarget.id) {
        setEditingClient(null);
      }
      setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      setDeleteTarget(null);
      await loadData();
    } else {
      setDeleteError(res.error || 'Failed to delete client account');
    }
  };

  const handleToggleSelect = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSelectAll = () => {
    setSelectedIds(filtered.map((c) => c.id));
  };

  const handleDeselectAll = () => {
    setSelectedIds([]);
  };

  const handleConfirmBulkDelete = async () => {
    if (activeSelectedIds.length === 0) return;
    setIsBulkDeleting(true);
    setBulkDeleteError(null);
    const res = await api.deleteClients(activeSelectedIds);
    setIsBulkDeleting(false);
    if (res.success) {
      setSelectedIds([]);
      setIsBulkDeleteModalOpen(false);
    } else {
      setBulkDeleteError(res.errors.join(', ') || 'Failed to delete selected clients');
    }
    await loadData();
  };

  const filtered = clients.filter((c) => {
    let match = true;
    if (industryFilter !== 'ALL') {
      match = match && c.industry === industryFilter;
    }
    if (search) {
      const s = search.toLowerCase();
      match =
        match &&
        (c.name.toLowerCase().includes(s) ||
          c.code.toLowerCase().includes(s) ||
          (c.industry || '').toLowerCase().includes(s) ||
          c.country.toLowerCase().includes(s));
    }
    return match;
  });

  const visibleIds = new Set(filtered.map((c) => c.id));
  const activeSelectedIds = selectedIds.filter((id) => visibleIds.has(id));
  const canSelect = permissions.canDeleteClient;
  const isAllSelected = activeSelectedIds.length === filtered.length && filtered.length > 0;
  const isSomeSelected = activeSelectedIds.length > 0 && !isAllSelected;
  const hasFilters = search !== '' || industryFilter !== 'ALL';

  const renderList = () => {
    if (isLoading && clients.length === 0) {
      return (
        <Card>
          <LoadingState label="Loading clients…" />
        </Card>
      );
    }
    if (filtered.length === 0) {
      return (
        <Card>
          <EmptyState
            icon={Building2}
            title={hasFilters ? 'No clients match your filters' : 'No clients yet'}
            description={hasFilters ? 'Try a different search term or industry.' : undefined}
            action={
              hasFilters ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearch('');
                    setIndustryFilter('ALL');
                  }}
                >
                  Clear filters
                </Button>
              ) : permissions.canCreateClient ? (
                <Button variant="primary" icon={Plus} onClick={openCreate}>
                  Onboard client
                </Button>
              ) : undefined
            }
          />
        </Card>
      );
    }

    return (
      <>
        {/* Table from md up */}
        <TableContainer className="hidden md:block">
          <table className={table.table}>
            <thead className={table.thead}>
              <tr>
                {canSelect && (
                  <th className={cn(table.th, 'w-10 pr-0')}>
                    <Checkbox
                      aria-label="Select all clients"
                      checked={isAllSelected}
                      indeterminate={isSomeSelected}
                      onChange={() => (isAllSelected ? handleDeselectAll() : handleSelectAll())}
                    />
                  </th>
                )}
                <th className={table.th}>Client</th>
                <th className={table.th}>Industry</th>
                <th className={cn(table.th, 'hidden lg:table-cell')}>Location</th>
                <th className={cn(table.th, 'hidden xl:table-cell')}>Billing email</th>
                <th className={table.th}>Contracts</th>
                <th className={table.th}>Status</th>
                {canSelect && (
                  <th className={cn(table.th, 'w-12')}>
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {filtered.map((client) => {
                const isSelected = selectedIds.includes(client.id);
                return (
                  <tr
                    key={client.id}
                    onClick={() => openEdit(client)}
                    className={cn(table.tr, 'cursor-pointer', isSelected && 'bg-brand-500/5')}
                  >
                    {canSelect && (
                      <td className={cn(table.td, 'pr-0')} onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          aria-label={`Select ${client.name}`}
                          checked={isSelected}
                          onChange={() => handleToggleSelect(client.id)}
                        />
                      </td>
                    )}
                    <td className={cn(table.td, 'max-w-xs')}>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEdit(client);
                        }}
                        className="block max-w-full text-left text-sm font-medium text-fg hover:text-primary-fg truncate cursor-pointer"
                      >
                        {client.name}
                      </button>
                      <span className="block text-xs font-mono text-fg-subtle truncate">{client.code}</span>
                    </td>
                    <td className={table.td}>{client.industry || 'General'}</td>
                    <td className={cn(table.td, 'hidden lg:table-cell')}>{formatLocation(client)}</td>
                    <td className={cn(table.td, 'hidden xl:table-cell max-w-[16rem] truncate')}>{client.billingEmail}</td>
                    <td className={cn(table.td, 'whitespace-nowrap')}>{contractCount(client)}</td>
                    <td className={table.td}>
                      <StatusBadge status={client.status} />
                    </td>
                    {canSelect && (
                      <td className={cn(table.td, 'py-1.5 text-right')}>
                        <IconButton
                          icon={Trash2}
                          label={`Delete ${client.name}`}
                          variant="danger-ghost"
                          onClick={(e) => handleDeleteClick(client, e)}
                        />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableContainer>

        {/* Stacked cards below md */}
        <ul className="md:hidden space-y-3">
          {filtered.map((client) => {
            const isSelected = selectedIds.includes(client.id);
            return (
              <li key={client.id}>
                <Card className={cn('p-4', isSelected && 'border-brand-500/50 glass-selected')}>
                  <div className="flex items-start gap-3">
                    {canSelect && (
                      <Checkbox
                        aria-label={`Select ${client.name}`}
                        checked={isSelected}
                        onChange={() => handleToggleSelect(client.id)}
                        className="mt-1"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => openEdit(client)}
                      className="flex-1 min-w-0 min-h-10 text-left cursor-pointer"
                    >
                      <span className="block text-sm font-medium text-fg truncate">{client.name}</span>
                      <span className="block text-xs text-fg-subtle truncate">
                        <span className="font-mono">{client.code}</span> · {client.industry || 'General'}
                      </span>
                    </button>
                    <StatusBadge status={client.status} />
                  </div>
                  <div className={cn('mt-3 flex items-end justify-between gap-2', canSelect && 'pl-7')}>
                    <dl className="min-w-0 space-y-1 text-xs text-fg-muted">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <dt className="sr-only">Location</dt>
                        <MapPin className="w-3.5 h-3.5 text-fg-subtle shrink-0" aria-hidden />
                        <dd className="truncate">{formatLocation(client)}</dd>
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <dt className="sr-only">Billing email</dt>
                        <Mail className="w-3.5 h-3.5 text-fg-subtle shrink-0" aria-hidden />
                        <dd className="truncate">{client.billingEmail}</dd>
                      </div>
                    </dl>
                    {canSelect && (
                      <IconButton
                        icon={Trash2}
                        label={`Delete ${client.name}`}
                        variant="danger-ghost"
                        onClick={(e) => handleDeleteClick(client, e)}
                        className="-mr-2 -mb-2"
                      />
                    )}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      </>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Clients"
        meta={<Badge tone="neutral">{clients.length}</Badge>}
        description="Client accounts, billing contacts and service contracts."
        actions={
          permissions.canCreateClient ? (
            <>
              <Button
                variant="secondary"
                icon={Layers}
                onClick={() => {
                  setIndustryError(null);
                  setIsIndustryModalOpen(true);
                }}
              >
                Industries
                <span className="text-fg-subtle tabular-nums">{industries.length}</span>
              </Button>
              <Button variant="primary" icon={Plus} onClick={openCreate}>
                Onboard client
              </Button>
            </>
          ) : (
            <Badge tone="neutral">{permissions.roleDisplayName} · read only</Badge>
          )
        }
      />

      {loadError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/25 bg-danger/10 px-3 py-2.5 text-sm text-fg-muted" role="alert">
          <span>{loadError}</span>
          <Button size="sm" variant="secondary" onClick={() => void loadData()}>
            Retry
          </Button>
        </div>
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
              aria-label="Search clients"
              placeholder="Search name, code, industry or country"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>
          <div className="md:w-56">
            <Select
              aria-label="Filter by industry"
              value={industryFilter}
              onChange={(e) => setIndustryFilter(e.target.value)}
            >
              <option value="ALL">All industries</option>
              {industries.map((ind) => (
                <option key={ind} value={ind}>
                  {ind}
                </option>
              ))}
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
            resourceName="clients"
            deleteLabel={`Delete ${activeSelectedIds.length}`}
          />
        )}

        {renderList()}
      </div>

      {isIndustryModalOpen && (
        <IndustryCatalogModal
          industries={industries}
          error={industryError}
          onAdd={handleCreateIndustry}
          onDelete={(ind) => void handleDeleteIndustry(ind)}
          onClose={() => setIsIndustryModalOpen(false)}
        />
      )}

      {editingClient && (
        <EditClientModal
          key={editingClient.id}
          client={editingClient}
          industries={industries}
          permissions={permissions}
          error={formError}
          isSaving={isSaving}
          onSave={(draft) => void handleUpdate(draft)}
          onDelete={(client) => handleDeleteClick(client)}
          onClose={() => setEditingClient(null)}
        />
      )}

      {isCreateOpen && (
        <CreateClientModal
          industries={industries}
          error={formError}
          isSaving={isSaving}
          onCreate={(form) => void handleCreate(form)}
          onClose={() => setIsCreateOpen(false)}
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
        title="Delete client"
        message="This permanently deletes the client. It may fail if projects or resources are still attached."
        itemName={deleteTarget?.name}
        itemTag={deleteTarget?.code}
        itemDetails={
          deleteTarget
            ? [
                { label: 'Industry', value: deleteTarget.industry || 'General' },
                { label: 'Country', value: deleteTarget.country || '—' },
                { label: 'City', value: deleteTarget.city || '—' },
                { label: 'Contracts', value: String(deleteTarget.contracts?.length || 0) },
              ]
            : []
        }
        confirmLabel="Delete client"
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
        title="Delete selected clients"
        message={`This permanently deletes ${activeSelectedIds.length} client${activeSelectedIds.length === 1 ? '' : 's'}. Clients with active projects or resources attached may fail to delete.`}
        confirmLabel={`Delete ${activeSelectedIds.length} client${activeSelectedIds.length === 1 ? '' : 's'}`}
        isLoading={isBulkDeleting}
        errorMessage={bulkDeleteError}
        variant="danger"
      />
    </div>
  );
};
