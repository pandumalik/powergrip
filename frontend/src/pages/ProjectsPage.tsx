import React, { useState } from 'react';
import { api } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import type { Project } from '@/types';
import { StatusBadge } from '@/components/common/StatusBadge';
import { ConfirmationModal } from '@/components/common/ConfirmationModal';
import { BulkActionToolbar } from '@/components/common/BulkActionToolbar';
import { ProjectCreateModal } from '@/components/projects/ProjectCreateModal';
import { ProjectEditModal } from '@/components/projects/ProjectEditModal';
import { PROJECT_TYPE_LABELS } from '@/components/projects/TagInput';
import { useProjectsData } from '@/hooks/useProjectsData';
import { FolderGit2, Plus, Search, Trash2 } from 'lucide-react';
import {
  Alert,
  Avatar,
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
  humanize,
  table,
} from '@/components/ui';

export const ProjectsPage: React.FC = () => {
  const { permissions } = useAuth();
  const { projects, employees, isLoading, loadError, reload } = useProjectsData();
  const [search, setSearch] = useState('');
  const [clientChoice, setClientChoice] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [bulkDeleteError, setBulkDeleteError] = useState<string | null>(null);

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleCreated = async () => {
    setIsCreateOpen(false);
    await reload();
  };

  const handleSaved = async () => {
    setEditingProject(null);
    await reload();
  };

  const handleDeleteClick = (project: Project, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setDeleteTarget(project);
    setDeleteError(null);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setDeleteError(null);
    const res = await api.deleteProject(deleteTarget.id);
    setIsDeleting(false);
    if (res.success) {
      if (editingProject?.id === deleteTarget.id) {
        setEditingProject(null);
      }
      setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      setDeleteTarget(null);
      await reload();
    } else {
      setDeleteError(res.error || 'Failed to delete engineering project');
    }
  };

  const handleToggleSelect = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSelectAll = () => {
    setSelectedIds(filtered.map((p) => p.id));
  };

  const handleDeselectAll = () => {
    setSelectedIds([]);
  };

  const handleConfirmBulkDelete = async () => {
    if (activeSelectedIds.length === 0) return;
    setIsBulkDeleting(true);
    setBulkDeleteError(null);
    const res = await api.deleteProjects(activeSelectedIds);
    setIsBulkDeleting(false);
    if (res.success) {
      setSelectedIds([]);
      setIsBulkDeleteModalOpen(false);
    } else {
      setBulkDeleteError(res.errors.join(', ') || 'Failed to delete selected projects');
    }
    await reload();
  };

  const clients = [...new Map(projects.map((p) => [p.clientId, p.client?.name || 'Unlinked']))].sort((a, b) =>
    a[1].localeCompare(b[1]),
  );
  // The chosen client leaves the list together with its last project.
  const clientFilter = clients.some(([id]) => id === clientChoice) ? clientChoice : 'ALL';

  const filtered = projects.filter(
    (p) =>
      (clientFilter === 'ALL' || p.clientId === clientFilter) &&
      (typeFilter === 'ALL' || p.projectType === typeFilter) &&
      (p.name.toLowerCase().includes(search.toLowerCase()) ||
        p.code.toLowerCase().includes(search.toLowerCase()) ||
        (p.client?.name || '').toLowerCase().includes(search.toLowerCase())),
  );
  const isFiltering = !!search || clientFilter !== 'ALL' || typeFilter !== 'ALL';
  const clearFilters = () => {
    setSearch('');
    setClientChoice('ALL');
    setTypeFilter('ALL');
  };

  const visibleIds = new Set(filtered.map((p) => p.id));
  const activeSelectedIds = selectedIds.filter((id) => visibleIds.has(id));
  const canSelect = permissions.canDeleteProject;
  const isAllSelected = activeSelectedIds.length === filtered.length && filtered.length > 0;
  const isSomeSelected = activeSelectedIds.length > 0 && !isAllSelected;

  const memberName = (employeeId: string) => {
    const emp = employees.find((e) => e.id === employeeId);
    return emp ? `${emp.firstName} ${emp.lastName}` : 'Archived employee';
  };

  const timeline = (p: Project) => `${p.startDate} to ${p.endDate || 'ongoing'}`;

  const renderTeam = (p: Project) => {
    const members = p.assignedMembers || [];
    if (members.length === 0) return <span className="text-fg-subtle">None</span>;
    const names = members.map((m) => memberName(m.employeeId));
    return (
      <span className="inline-flex items-center gap-2" title={names.join(', ')}>
        <span className="flex -space-x-1.5">
          {names.slice(0, 3).map((n, i) => (
            <Avatar key={i} name={n} size="sm" className="ring-2 ring-surface" />
          ))}
        </span>
        <span className="text-xs text-fg-subtle tabular-nums">{members.length}</span>
      </span>
    );
  };

  const renderList = () => {
    if (isLoading && projects.length === 0) {
      return (
        <Card>
          <LoadingState label="Loading projects…" />
        </Card>
      );
    }
    if (filtered.length === 0) {
      return (
        <Card>
          <EmptyState
            icon={FolderGit2}
            title={isFiltering ? 'No projects match your filters' : 'No projects yet'}
            description={isFiltering ? 'Try a different search, client or type.' : undefined}
            action={
              isFiltering ? (
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        </Card>
      );
    }

    return (
      <>
        <TableContainer className="hidden md:block">
          <table className={table.table}>
            <thead className={table.thead}>
              <tr>
                {canSelect && (
                  <th className={cn(table.th, 'w-10 pr-0')}>
                    <Checkbox
                      aria-label="Select all projects"
                      checked={isAllSelected}
                      indeterminate={isSomeSelected}
                      onChange={() => (isAllSelected ? handleDeselectAll() : handleSelectAll())}
                    />
                  </th>
                )}
                <th className={table.th}>Project</th>
                <th className={table.th}>Client</th>
                <th className={cn(table.th, 'hidden lg:table-cell')}>Type</th>
                <th className={cn(table.th, 'hidden xl:table-cell')}>Timeline</th>
                <th className={table.th}>Team</th>
                <th className={table.th}>Status</th>
                {canSelect && (
                  <th className={cn(table.th, 'w-12')}>
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {filtered.map((project) => {
                const isSelected = selectedIds.includes(project.id);
                return (
                  <tr
                    key={project.id}
                    onClick={() => setEditingProject(project)}
                    className={cn(table.tr, 'cursor-pointer', isSelected && 'bg-brand-500/5')}
                  >
                    {canSelect && (
                      <td className={cn(table.td, 'pr-0')} onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          aria-label={`Select ${project.name}`}
                          checked={isSelected}
                          onChange={() => handleToggleSelect(project.id)}
                        />
                      </td>
                    )}
                    <td className={cn(table.td, 'max-w-xs')}>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingProject(project);
                        }}
                        className="block max-w-full text-left text-sm font-medium text-fg hover:text-primary-fg truncate cursor-pointer"
                      >
                        {project.name}
                      </button>
                      <span className="block text-xs font-mono text-fg-subtle truncate">{project.code}</span>
                    </td>
                    <td className={cn(table.td, 'max-w-[12rem] truncate')}>
                      {project.client?.name || <span className="text-fg-subtle">Unlinked</span>}
                    </td>
                    <td className={cn(table.td, 'hidden lg:table-cell whitespace-nowrap')}>
                      {humanize(project.projectType)}
                    </td>
                    <td className={cn(table.td, 'hidden xl:table-cell whitespace-nowrap tabular-nums')}>
                      {timeline(project)}
                    </td>
                    <td className={table.td}>{renderTeam(project)}</td>
                    <td className={table.td}>
                      <StatusBadge status={project.status} />
                    </td>
                    {canSelect && (
                      <td className={cn(table.td, 'py-1.5 text-right')}>
                        <IconButton
                          icon={Trash2}
                          label={`Delete ${project.name}`}
                          variant="danger-ghost"
                          onClick={(e) => handleDeleteClick(project, e)}
                        />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableContainer>

        <ul className="md:hidden space-y-3">
          {filtered.map((project) => {
            const isSelected = selectedIds.includes(project.id);
            return (
              <li key={project.id}>
                <Card className={cn('p-4', isSelected && 'border-brand-500/50 glass-selected')}>
                  <div className="flex items-start gap-3">
                    {canSelect && (
                      <Checkbox
                        aria-label={`Select ${project.name}`}
                        checked={isSelected}
                        onChange={() => handleToggleSelect(project.id)}
                        className="mt-1"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => setEditingProject(project)}
                      className="flex-1 min-w-0 min-h-10 text-left cursor-pointer"
                    >
                      <span className="block text-sm font-medium text-fg truncate">{project.name}</span>
                      <span className="block text-xs text-fg-subtle truncate">
                        <span className="font-mono">{project.code}</span> · {project.client?.name || 'Unlinked'}
                      </span>
                    </button>
                    <StatusBadge status={project.status} />
                  </div>
                  <div className={cn('mt-3 flex items-end justify-between gap-2', canSelect && 'pl-7')}>
                    <div className="min-w-0 space-y-2">
                      <p className="text-xs text-fg-muted truncate">
                        {humanize(project.projectType)} · <span className="tabular-nums">{timeline(project)}</span>
                      </p>
                      {renderTeam(project)}
                    </div>
                    {canSelect && (
                      <IconButton
                        icon={Trash2}
                        label={`Delete ${project.name}`}
                        variant="danger-ghost"
                        onClick={(e) => handleDeleteClick(project, e)}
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
        title="Projects"
        meta={<Badge tone="neutral">{projects.length}</Badge>}
        description="Client projects, their timelines and assigned team members."
        actions={
          permissions.canCreateProject ? (
            <Button variant="primary" icon={Plus} onClick={() => setIsCreateOpen(true)}>
              New project
            </Button>
          ) : (
            <Badge tone="neutral">{permissions.roleDisplayName} · read only</Badge>
          )
        }
      />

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
          <div className="relative flex-1 min-w-0">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle"
              aria-hidden
            />
            <Input
              type="search"
              aria-label="Search projects"
              placeholder="Search name, code or client"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 md:w-[26rem]">
            <Select aria-label="Filter by client" value={clientFilter} onChange={(e) => setClientChoice(e.target.value)}>
              <option value="ALL">All clients</option>
              {clients.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
            <Select aria-label="Filter by project type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="ALL">All types</option>
              {Object.keys(PROJECT_TYPE_LABELS).map((type) => (
                <option key={type} value={type}>
                  {humanize(type)}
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
            resourceName="projects"
            deleteLabel={`Delete ${activeSelectedIds.length}`}
          />
        )}

        {renderList()}
      </div>

      {editingProject && (
        <ProjectEditModal
          key={editingProject.id}
          project={editingProject}
          employees={employees}
          permissions={permissions}
          onClose={() => setEditingProject(null)}
          onSaved={handleSaved}
          onDeleteRequest={(project) => handleDeleteClick(project)}
        />
      )}

      {isCreateOpen && (
        <ProjectCreateModal onClose={() => setIsCreateOpen(false)} onCreated={handleCreated} />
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
        title="Delete project"
        message="This permanently deletes the project. This cannot be undone."
        itemName={deleteTarget?.name}
        itemTag={deleteTarget?.code}
        itemDetails={
          deleteTarget
            ? [
                { label: 'Client', value: deleteTarget.client?.name || '—' },
                { label: 'Type', value: humanize(deleteTarget.projectType) },
                { label: 'Start date', value: deleteTarget.startDate },
                { label: 'Team', value: `${deleteTarget.assignedMembers?.length || 0} members` },
              ]
            : []
        }
        confirmLabel="Delete project"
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
        title="Delete selected projects"
        message={`This permanently deletes ${activeSelectedIds.length} project${activeSelectedIds.length === 1 ? '' : 's'}. Unlink inventory and access grants first if needed.`}
        confirmLabel={`Delete ${activeSelectedIds.length} project${activeSelectedIds.length === 1 ? '' : 's'}`}
        isLoading={isBulkDeleting}
        errorMessage={bulkDeleteError}
        variant="danger"
      />
    </div>
  );
};
