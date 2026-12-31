import React, { useState, useEffect, useMemo } from 'react';
import { api, errorMessage } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import type { Employee, UpdatePayload } from '@/types';
import { ConfirmationModal } from '@/components/common/ConfirmationModal';
import { BulkActionToolbar } from '@/components/common/BulkActionToolbar';
import { EmployeeDetailsModal } from '@/components/employees/EmployeeDetailsModal';
import { DirectorySyncCard } from '@/components/employees/DirectorySyncCard';
import { EditEmployeeModal } from '@/components/employees/EditEmployeeModal';
import { EmailLink } from '@/components/employees/EmailLink';
import { EmployeeAvatar } from '@/components/employees/EmployeeAvatar';
import { RoleBadge } from '@/components/employees/RoleBadge';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useOnDemand } from '@/hooks/useOnDemand';
import { useOrgData } from '@/hooks/useOrgData';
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
  Tabs,
  Toolbar,
  cn,
  table,
} from '@/components/ui';
import {
  Users,
  Search,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';

export const OrgHierarchyPage: React.FC = () => {
  const { permissions } = useAuth();
  const org = useOrgData();
  const { departments } = org;
  const [tab, setTab] = useState<'current' | 'archived'>('current');
  const isArchive = tab === 'archived';
  const archive = useOnDemand('archivedEmployees', api.getArchivedEmployees, isArchive);
  const { employees, isLoading, loadError } = isArchive
    ? { employees: archive.data, isLoading: archive.isLoading, loadError: archive.error }
    : org;
  const reload = async () => {
    archive.reload();
    await org.reload();
  };

  const [search, setSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [bulkDeleteError, setBulkDeleteError] = useState<string | null>(null);

  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const [selectedEmployeeDetails, setSelectedEmployeeDetails] = useState<Employee | null>(null);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);

  const [offboardTarget, setOffboardTarget] = useState<Employee | null>(null);
  const [isOffboarding, setIsOffboarding] = useState(false);
  const [offboardError, setOffboardError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<Employee | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const filteredEmployees = useMemo(() => {
    return employees.filter((emp) => {
      if (departmentFilter !== 'ALL' && emp.departmentId !== departmentFilter) return false;
      if (statusFilter !== 'ALL' && emp.employmentStatus !== statusFilter) return false;
      if (search) {
        const s = search.toLowerCase();
        const dept = departments.find((d) => d.id === emp.departmentId);
        return (
          emp.firstName.toLowerCase().includes(s) ||
          emp.lastName.toLowerCase().includes(s) ||
          emp.employeeNumber.toLowerCase().includes(s) ||
          emp.email.toLowerCase().includes(s) ||
          emp.jobTitle.toLowerCase().includes(s) ||
          (dept?.name || '').toLowerCase().includes(s)
        );
      }
      return true;
    });
  }, [employees, departments, search, departmentFilter, statusFilter]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, departmentFilter, statusFilter]);

  // Pagination calculation with clamping so deletions on the last page never show an empty view
  const totalItems = filteredEmployees.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(currentPage, totalPages);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const startIndex = (safePage - 1) * pageSize;
  const paginatedEmployees = filteredEmployees.slice(startIndex, startIndex + pageSize);

  const visibleIds = new Set(filteredEmployees.map((e) => e.id));
  const activeSelectedIds = selectedIds.filter((id) => visibleIds.has(id));
  const canManage = permissions.canOffboardEmployee;
  const isAllSelected = activeSelectedIds.length === filteredEmployees.length && filteredEmployees.length > 0;
  const isSomeSelected = activeSelectedIds.length > 0 && !isAllSelected;
  const hasFilters = search !== '' || departmentFilter !== 'ALL' || statusFilter !== 'ALL';

  const clearFilters = () => {
    setSearch('');
    setDepartmentFilter('ALL');
    setStatusFilter('ALL');
  };

  const changeTab = (next: typeof tab) => {
    setTab(next);
    clearFilters();
    setSelectedIds([]);
    setCurrentPage(1);
  };

  // Throws on failure so the edit modal can show the backend message (e.g. 400 on a hierarchy cycle).
  const handleUpdate = async (changes: UpdatePayload<Employee>) => {
    if (!editingEmployee) return;
    await api.updateEmployee(editingEmployee.id, changes);
    setEditingEmployee(null);
    await reload();
  };

  const handleOffboardClick = (emp: Employee) => {
    setOffboardTarget(emp);
    setOffboardError(null);
  };

  const handleDeleteClick = (emp: Employee) => {
    setDeleteTarget(emp);
    setDeleteError(null);
  };

  const handleConfirmOffboard = async () => {
    if (!offboardTarget) return;
    setIsOffboarding(true);
    setOffboardError(null);
    try {
      await api.offboardEmployee(offboardTarget.id);
      setIsOffboarding(false);
      setOffboardTarget(null);
      await reload();
    } catch (err) {
      setIsOffboarding(false);
      setOffboardError(errorMessage(err, 'Failed to offboard employee'));
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setDeleteError(null);
    const res = await api.deleteEmployee(deleteTarget.id);
    setIsDeleting(false);
    if (res.success) {
      if (selectedEmployeeDetails?.id === deleteTarget.id) {
        setSelectedEmployeeDetails(null);
      }
      setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      setDeleteTarget(null);
      await reload();
    } else {
      setDeleteError(res.error || 'Failed to delete employee record');
    }
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const handleSelectAll = () => {
    setSelectedIds(filteredEmployees.map((e) => e.id));
  };

  const handleDeselectAll = () => {
    setSelectedIds([]);
  };

  const handleConfirmBulkDelete = async () => {
    if (activeSelectedIds.length === 0) return;
    setIsBulkDeleting(true);
    setBulkDeleteError(null);
    const res = await api.deleteEmployees(activeSelectedIds);
    setIsBulkDeleting(false);
    if (res.success) {
      setSelectedIds([]);
      setIsBulkDeleteModalOpen(false);
      await reload();
    } else {
      setBulkDeleteError(res.errors.join(', ') || 'Failed to delete selected employees');
      await reload();
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employees"
        meta={<Badge tone="neutral">{employees.length}</Badge>}
        description="Browse organization staff, reporting lines, assigned projects and privileged access grants."
        actions={!canManage ? <Badge tone="neutral">{permissions.roleDisplayName} · read only</Badge> : undefined}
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

      {canManage && <DirectorySyncCard onSynced={reload} />}

      <Tabs
        label="Employee lists"
        items={[
          { id: 'current', label: 'Current' },
          { id: 'archived', label: 'Archived' },
        ]}
        value={tab}
        onChange={changeTab}
      />

      <div className="space-y-3">
        <Toolbar>
          <div className="relative flex-1 min-w-0 md:min-w-[16rem]">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle"
              aria-hidden
            />
            <Input
              type="search"
              aria-label="Search employees"
              placeholder="Search name, ID, email, job title or department"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>

          <div className="grid grid-cols-2 sm:flex items-center gap-2">
            <Select
              aria-label="Filter by department"
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
            >
              <option value="ALL">All departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({employees.filter((e) => e.departmentId === d.id).length})
                </option>
              ))}
            </Select>

            <Select
              aria-label="Filter by employment status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="ALL">All statuses</option>
              {isArchive ? (
                <>
                  <option value="TERMINATED">Terminated</option>
                  <option value="RESIGNED">Resigned</option>
                </>
              ) : (
                <>
                  <option value="ACTIVE">Active</option>
                  <option value="PROBATION">Probation</option>
                  <option value="ON_LEAVE">On leave</option>
                </>
              )}
            </Select>
          </div>
        </Toolbar>

        {canManage && (
          <BulkActionToolbar
            selectedCount={activeSelectedIds.length}
            totalCount={filteredEmployees.length}
            onSelectAll={handleSelectAll}
            onDeselectAll={handleDeselectAll}
            onDeleteSelected={() => setIsBulkDeleteModalOpen(true)}
            isAllSelected={isAllSelected}
            resourceName="employees"
            deleteLabel={`Delete selected (${activeSelectedIds.length})`}
          />
        )}

        {isLoading && employees.length === 0 ? (
          <Card>
            <LoadingState label="Loading employee directory…" />
          </Card>
        ) : paginatedEmployees.length === 0 ? (
          <Card>
            <EmptyState
              icon={Users}
              title={hasFilters ? 'No employees match your filters' : isArchive ? 'No archived employees' : 'No employees yet'}
              description={hasFilters ? 'Try a different search term, department or status.' : undefined}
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
                  {canManage && (
                    <th className={cn(table.th, 'w-10 pr-0')}>
                      <Checkbox
                        aria-label="Select all matching employees"
                        checked={isAllSelected}
                        indeterminate={isSomeSelected}
                        onChange={() => (isAllSelected ? handleDeselectAll() : handleSelectAll())}
                      />
                    </th>
                  )}
                  <th className={table.th}>Employee</th>
                  <th className={table.th}>Role</th>
                  <th className={table.th}>Department</th>
                  <th className={table.th}>Status</th>
                  <th className={cn(table.th, 'w-10')}>
                    <span className="sr-only">Details</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {paginatedEmployees.map((emp) => {
                  const dept = departments.find((d) => d.id === emp.departmentId);
                  const fullName = `${emp.firstName} ${emp.lastName}`.trim();
                  const isSelected = activeSelectedIds.includes(emp.id);

                  return (
                    <tr
                      key={emp.id}
                      onClick={() => setSelectedEmployeeDetails(emp)}
                      className={cn(table.tr, 'cursor-pointer', isSelected && 'bg-brand-500/5')}
                    >
                      {canManage && (
                        <td className={cn(table.td, 'pr-0')} onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            aria-label={`Select ${fullName}`}
                            checked={isSelected}
                            onChange={() => handleToggleSelect(emp.id)}
                          />
                        </td>
                      )}

                      <td className={cn(table.td, 'w-2/5 max-w-0')}>
                        <div className="flex items-center gap-3">
                          <EmployeeAvatar employee={emp} size="sm" />
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedEmployeeDetails(emp);
                              }}
                              title={fullName}
                              className="block max-w-full text-left text-sm font-medium text-fg hover:text-primary-fg truncate cursor-pointer"
                            >
                              {fullName}
                            </button>
                            <EmailLink email={emp.email} className="text-xs" />
                          </div>
                        </div>
                      </td>

                      <td className={table.td}>
                        <RoleBadge employee={emp} />
                      </td>

                      <td className={table.td}>
                        <span className="line-clamp-2" title={dept?.name}>
                          {dept?.name || '—'}
                        </span>
                      </td>

                      <td className={table.td}>
                        <StatusBadge status={emp.employmentStatus} />
                      </td>

                      <td className={cn(table.td, 'pl-0')}>
                        <ChevronRight className="w-4 h-4 text-fg-subtle" aria-hidden />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <ul className="md:hidden divide-y divide-line">
              {paginatedEmployees.map((emp) => {
                const dept = departments.find((d) => d.id === emp.departmentId);
                const fullName = `${emp.firstName} ${emp.lastName}`.trim();
                const isSelected = activeSelectedIds.includes(emp.id);
                return (
                  <li
                    key={emp.id}
                    onClick={() => setSelectedEmployeeDetails(emp)}
                    className={cn('p-4 pb-2 flex items-start gap-3 cursor-pointer', isSelected && 'bg-brand-500/5')}
                  >
                    {canManage && (
                      <span className="mt-1 leading-none" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          aria-label={`Select ${fullName}`}
                          checked={isSelected}
                          onChange={() => handleToggleSelect(emp.id)}
                        />
                      </span>
                    )}
                    <EmployeeAvatar employee={emp} size="sm" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedEmployeeDetails(emp);
                          }}
                          className="min-w-0 text-left cursor-pointer"
                        >
                          <span className="block text-sm font-medium text-fg break-words">{fullName}</span>
                          <span className="block text-xs text-fg-muted break-words">{dept?.name || 'No department'}</span>
                        </button>
                        <span className="flex flex-wrap justify-end gap-1.5 shrink-0 max-w-[50%]">
                          <StatusBadge status={emp.employmentStatus} />
                          <RoleBadge employee={emp} />
                        </span>
                      </div>
                      <EmailLink email={emp.email} className="text-xs" />
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="px-4 py-3 bg-surface-2/50 border-t border-line flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-fg-subtle">
              <div className="tabular-nums">
                Showing <span className="font-medium text-fg">{totalItems === 0 ? 0 : startIndex + 1}</span> to{' '}
                <span className="font-medium text-fg">{Math.min(startIndex + pageSize, totalItems)}</span> of{' '}
                <span className="font-medium text-fg">{totalItems}</span> employees
              </div>

              <nav aria-label="Employee directory pagination" className="flex items-center gap-1.5">
                <IconButton
                  icon={ChevronLeft}
                  label="Previous page"
                  variant="secondary"
                  size="sm"
                  disabled={safePage === 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                />

                {Array.from({ length: totalPages }, (_, i) => i + 1)
                  .filter((p) => p === 1 || p === totalPages || Math.abs(p - safePage) <= 1)
                  .map((pageNum, idx, arr) => (
                    <React.Fragment key={pageNum}>
                      {idx > 0 && arr[idx - 1] !== pageNum - 1 && (
                        <span className="px-1 text-fg-subtle" aria-hidden>
                          …
                        </span>
                      )}
                      <button
                        type="button"
                        aria-current={safePage === pageNum ? 'page' : undefined}
                        onClick={() => setCurrentPage(pageNum)}
                        className={cn(
                          'min-w-10 h-10 sm:min-w-8 sm:h-8 px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer tabular-nums',
                          safePage === pageNum
                            ? 'bg-primary text-primary-on'
                            : 'bg-surface border border-line-strong text-fg-muted hover:bg-surface-2 hover:text-fg',
                        )}
                      >
                        {pageNum}
                      </button>
                    </React.Fragment>
                  ))}

                <IconButton
                  icon={ChevronRight}
                  label="Next page"
                  variant="secondary"
                  size="sm"
                  disabled={safePage === totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                />
              </nav>
            </div>
          </TableContainer>
        )}
      </div>

      {selectedEmployeeDetails && (
        <EmployeeDetailsModal
          employee={selectedEmployeeDetails}
          employees={org.employees}
          departments={departments}
          canEdit={permissions.canEditEmployee}
          canOffboard={permissions.canOffboardEmployee}
          onClose={() => setSelectedEmployeeDetails(null)}
          onEdit={(emp) => {
            setSelectedEmployeeDetails(null);
            setEditingEmployee(emp);
          }}
          onOffboard={(emp) => {
            setSelectedEmployeeDetails(null);
            handleOffboardClick(emp);
          }}
          onDelete={(emp) => {
            setSelectedEmployeeDetails(null);
            handleDeleteClick(emp);
          }}
        />
      )}

      {editingEmployee && (
        <EditEmployeeModal
          key={editingEmployee.id}
          employee={editingEmployee}
          employees={org.employees}
          departments={departments}
          onClose={() => setEditingEmployee(null)}
          onSave={handleUpdate}
        />
      )}

      <ConfirmationModal
        isOpen={!!offboardTarget}
        onClose={() => {
          if (!isOffboarding) {
            setOffboardTarget(null);
            setOffboardError(null);
          }
        }}
        onConfirm={handleConfirmOffboard}
        title="Initiate employee offboarding"
        message="Are you sure you want to offboard this staff member? Their access grants are revoked and pending requests cancelled in PowerGrip. Accounts and keys on the assets themselves must be removed separately. They move to the Archived tab."
        itemName={offboardTarget ? `${offboardTarget.firstName} ${offboardTarget.lastName}` : undefined}
        itemTag={offboardTarget?.employeeNumber}
        itemDetails={
          offboardTarget
            ? [
                { label: 'Job title', value: offboardTarget.jobTitle },
                { label: 'Email', value: offboardTarget.email },
                { label: 'Status', value: offboardTarget.employmentStatus },
                { label: 'Hierarchy', value: offboardTarget.hierarchyPath || 'Direct' },
              ]
            : []
        }
        confirmLabel="Confirm offboard"
        cancelLabel="Keep active"
        isLoading={isOffboarding}
        errorMessage={offboardError}
        isDestructive={false}
      />

      <ConfirmationModal
        isOpen={!!deleteTarget}
        onClose={() => {
          if (!isDeleting) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={handleConfirmDelete}
        title="Delete employee record"
        message="This ends all their access and removes them from PowerGrip. Their record and access history are kept in the database for audits, but no longer shown. You cannot undo this here."
        itemName={deleteTarget ? `${deleteTarget.firstName} ${deleteTarget.lastName}` : undefined}
        itemTag={deleteTarget?.employeeNumber}
        itemDetails={
          deleteTarget
            ? [
                { label: 'Job title', value: deleteTarget.jobTitle },
                { label: 'Email', value: deleteTarget.email },
                { label: 'Department', value: departments.find((d) => d.id === deleteTarget.departmentId)?.name || 'N/A' },
              ]
            : []
        }
        confirmLabel="Delete employee"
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
        title="Delete selected employees"
        message={`This ends all access of ${activeSelectedIds.length} selected employee${activeSelectedIds.length === 1 ? '' : 's'} and removes them from PowerGrip. Their records and access history are kept in the database for audits, but no longer shown. You cannot undo this here.`}
        confirmLabel={`Delete ${activeSelectedIds.length} employee${activeSelectedIds.length === 1 ? '' : 's'}`}
        isLoading={isBulkDeleting}
        errorMessage={bulkDeleteError}
        variant="danger"
      />
    </div>
  );
};
