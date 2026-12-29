import React, { useState, useEffect, useMemo } from 'react';
import { api, errorMessage } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import type { Employee, UpdatePayload } from '@/types';
import { ConfirmationModal } from '@/components/common/ConfirmationModal';
import { BulkActionToolbar } from '@/components/common/BulkActionToolbar';
import { EmployeeDetailsModal } from '@/components/employees/EmployeeDetailsModal';
import { EditEmployeeModal } from '@/components/employees/EditEmployeeModal';
import { EmployeeAvatar } from '@/components/employees/EmployeeAvatar';
import { useOrgData } from '@/hooks/useOrgData';
import { normalizeRole } from '@/utils/permissions';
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
  Users,
  Search,
  ChevronLeft,
  ChevronRight,
  UserX,
  Mail,
  Building,
  ShieldCheck,
  Trash2,
} from 'lucide-react';

function roleTierForEmployee(emp: Employee): { label: string; tone: 'accent' | 'info' | 'primary' } {
  switch (normalizeRole(emp.metadata?.role)) {
    case 'Admin':
      return { label: 'Admin (L1)', tone: 'primary' };
    case 'Manager':
      return { label: 'Manager (L2)', tone: 'info' };
    default:
      return { label: 'Employee (L3)', tone: 'accent' };
  }
}

export const OrgHierarchyPage: React.FC = () => {
  const { permissions } = useAuth();
  const { employees, departments, projects, accessGrants, inventories, isLoading, loadError, reload } = useOrgData();

  const [search, setSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Bulk Selection State
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [bulkDeleteError, setBulkDeleteError] = useState<string | null>(null);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  // Modals
  const [selectedEmployeeDetails, setSelectedEmployeeDetails] = useState<Employee | null>(null);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);

  // Offboarding Confirmation Modal State
  const [offboardTarget, setOffboardTarget] = useState<Employee | null>(null);
  const [isOffboarding, setIsOffboarding] = useState(false);
  const [offboardError, setOffboardError] = useState<string | null>(null);

  // Single Delete Modal State
  const [deleteTarget, setDeleteTarget] = useState<Employee | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const formatDisplayName = (firstName: string, lastName: string) => {
    const full = `${firstName || ''} ${lastName || ''}`.trim();
    if (full.length > 20 && firstName) return firstName;
    return full || 'Unnamed';
  };

  // Filter employees based on search, department, and status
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

  // Reset to page 1 whenever filters change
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

  // Throws on failure so the edit modal can show the backend message (e.g. 400 on a hierarchy cycle).
  const handleUpdate = async (changes: UpdatePayload<Employee>) => {
    if (!editingEmployee) return;
    await api.updateEmployee(editingEmployee.id, changes);
    setEditingEmployee(null);
    await reload();
  };

  const handleOffboardClick = (emp: Employee, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setOffboardTarget(emp);
    setOffboardError(null);
  };

  const handleDeleteClick = (emp: Employee, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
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

      {/* Departments Overview Filter Buttons */}
      {departments.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3" role="group" aria-label="Filter by department">
          {departments.map((dept) => {
            const count = employees.filter((e) => e.departmentId === dept.id).length;
            const active = departmentFilter === dept.id;
            return (
              <button
                key={dept.id}
                type="button"
                aria-pressed={active}
                onClick={() => setDepartmentFilter(active ? 'ALL' : dept.id)}
                className={cn(
                  'glass rounded-2xl p-3.5 text-left transition-colors cursor-pointer',
                  active ? 'border-primary glass-selected' : 'hover:border-line-strong',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-fg-muted truncate">{dept.name}</span>
                  <Building className="w-3.5 h-3.5 text-fg-subtle shrink-0" aria-hidden />
                </div>
                <div className="flex items-baseline justify-between mt-1.5">
                  <span className="text-xl font-semibold text-fg tabular-nums">{count}</span>
                  <span className="text-xs font-mono text-fg-subtle">{dept.code}</span>
                </div>
              </button>
            );
          })}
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
                  {d.name}
                </option>
              ))}
            </Select>

            <Select
              aria-label="Filter by employment status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="ALL">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="PROBATION">Probation</option>
              <option value="ON_LEAVE">On leave</option>
              <option value="TERMINATED">Terminated</option>
              <option value="RESIGNED">Resigned</option>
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
              title={hasFilters ? 'No employees match your filters' : 'No employees yet'}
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
                  <th className={table.th}>Role & hierarchy</th>
                  <th className={cn(table.th, 'hidden lg:table-cell')}>Email</th>
                  <th className={cn(table.th, 'hidden md:table-cell')}>Department</th>
                  {canManage && (
                    <th className={cn(table.th, 'text-right')}>
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {paginatedEmployees.map((emp) => {
                  const dept = departments.find((d) => d.id === emp.departmentId);
                  const displayName = formatDisplayName(emp.firstName, emp.lastName);
                  const fullName = `${emp.firstName} ${emp.lastName}`.trim();
                  const isSelected = activeSelectedIds.includes(emp.id);
                  const tier = roleTierForEmployee(emp);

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

                      <td className={cn(table.td, 'min-w-[200px]')}>
                        <div className="flex items-center gap-3">
                          <EmployeeAvatar employee={emp} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedEmployeeDetails(emp);
                                }}
                                title={fullName}
                                className="text-left text-sm font-medium text-fg hover:text-primary-fg truncate cursor-pointer"
                              >
                                {displayName}
                              </button>
                              <Badge mono className="h-5 px-1.5">
                                {emp.employeeNumber}
                              </Badge>
                            </div>
                            <span className="block text-xs text-fg-subtle mt-0.5">Joined {emp.joinDate}</span>
                          </div>
                        </div>
                      </td>

                      <td className={cn(table.td, 'min-w-[200px]')}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm text-fg truncate max-w-[160px]" title={emp.jobTitle}>
                            {emp.jobTitle}
                          </span>
                          <Badge tone={tier.tone} className="h-5 px-1.5">
                            {tier.label}
                          </Badge>
                        </div>
                        <p
                          className="text-xs font-mono text-fg-subtle truncate max-w-[220px] mt-0.5"
                          title={emp.hierarchyPath}
                        >
                          {emp.hierarchyPath || emp.employeeNumber}
                        </p>
                      </td>

                      <td className={cn(table.td, 'hidden lg:table-cell max-w-[15rem]')}>
                        <span className="font-mono text-xs text-fg-muted flex items-center gap-1.5 truncate">
                          <Mail className="w-3.5 h-3.5 text-fg-subtle shrink-0" aria-hidden />
                          <span className="truncate">{emp.email}</span>
                        </span>
                        <span className="text-xs text-fg-subtle flex items-center gap-1 mt-0.5">
                          <ShieldCheck className="w-3 h-3 text-success shrink-0" aria-hidden />
                          Corporate identity
                        </span>
                      </td>

                      <td className={cn(table.td, 'hidden md:table-cell max-w-[10rem]')}>
                        <span className="flex items-center gap-1.5 text-sm text-fg-muted" title={dept?.name}>
                          <Building className="w-3.5 h-3.5 text-fg-subtle shrink-0" aria-hidden />
                          <span className="truncate">{dept?.name || 'Unassigned'}</span>
                        </span>
                      </td>

                      {canManage && (
                        <td className={cn(table.td, 'text-right')} onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1">
                            {emp.employmentStatus === 'ACTIVE' && (
                              <Button
                                size="sm"
                                variant="secondary"
                                icon={UserX}
                                onClick={(e) => handleOffboardClick(emp, e)}
                                title={`Offboard ${fullName}`}
                              >
                                Offboard
                              </Button>
                            )}
                            <IconButton
                              icon={Trash2}
                              label={`Delete ${fullName}`}
                              variant="danger-ghost"
                              size="sm"
                              onClick={(e) => handleDeleteClick(emp, e)}
                            />
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Stacked rows below md */}
            <ul className="md:hidden divide-y divide-line">
              {paginatedEmployees.map((emp) => {
                const dept = departments.find((d) => d.id === emp.departmentId);
                const fullName = `${emp.firstName} ${emp.lastName}`.trim();
                const isSelected = activeSelectedIds.includes(emp.id);
                const tier = roleTierForEmployee(emp);
                return (
                  <li key={emp.id} className={cn('p-4', isSelected && 'bg-brand-500/5')}>
                    <div className="flex items-start gap-3">
                      {canManage && (
                        <Checkbox
                          aria-label={`Select ${fullName}`}
                          checked={isSelected}
                          onChange={() => handleToggleSelect(emp.id)}
                          className="mt-1"
                        />
                      )}
                      <EmployeeAvatar employee={emp} size="sm" />
                      <button
                        type="button"
                        onClick={() => setSelectedEmployeeDetails(emp)}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <span className="block text-sm font-medium text-fg break-words">{fullName}</span>
                        <span className="block text-xs text-fg-muted break-words">
                          {emp.jobTitle} · {dept?.name || 'Unassigned'}
                        </span>
                        <span className="block text-xs font-mono text-fg-subtle break-all mt-0.5">{emp.email}</span>
                      </button>
                    </div>
                    <div className="mt-2 flex items-center gap-1">
                      <Badge tone={tier.tone} className="mr-auto">
                        {tier.label}
                      </Badge>
                      {canManage && (
                        <>
                          {emp.employmentStatus === 'ACTIVE' && (
                            <Button icon={UserX} onClick={(e) => handleOffboardClick(emp, e)}>
                              Offboard
                            </Button>
                          )}
                          <IconButton
                            icon={Trash2}
                            label={`Delete ${fullName}`}
                            variant="danger-ghost"
                            onClick={(e) => handleDeleteClick(emp, e)}
                            className="-mr-2"
                          />
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Pagination Footer */}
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

      {/* Employee Details Modal */}
      {selectedEmployeeDetails && (
        <EmployeeDetailsModal
          employee={selectedEmployeeDetails}
          employees={employees}
          departments={departments}
          projects={projects}
          accessGrants={accessGrants}
          inventories={inventories}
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
        />
      )}

      {/* Edit Employee Modal */}
      {editingEmployee && (
        <EditEmployeeModal
          key={editingEmployee.id}
          employee={editingEmployee}
          employees={employees}
          departments={departments}
          onClose={() => setEditingEmployee(null)}
          onSave={handleUpdate}
        />
      )}

      {/* Offboarding Confirmation Modal */}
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
        message="Are you sure you want to offboard this staff member? All active privileged access grants and session keys will be instantly revoked."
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

      {/* Single Delete Confirmation Modal */}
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
        message="This permanently deletes the employee from the directory. This cannot be undone."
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
        title="Delete selected employees"
        message={`This permanently deletes ${activeSelectedIds.length} selected employee record${activeSelectedIds.length === 1 ? '' : 's'}. Deletion may fail if active access grants or managed projects exist.`}
        confirmLabel={`Delete ${activeSelectedIds.length} employee${activeSelectedIds.length === 1 ? '' : 's'}`}
        isLoading={isBulkDeleting}
        errorMessage={bulkDeleteError}
        variant="danger"
      />
    </div>
  );
};
