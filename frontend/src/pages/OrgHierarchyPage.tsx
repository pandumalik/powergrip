import React, { useState, useEffect, useMemo } from 'react';
import { api, errorMessage } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import type { Employee, EmploymentStatus, UpdatePayload } from '@/types';
import { ConfirmationModal } from '@/components/common/ConfirmationModal';
import { BulkActionToolbar } from '@/components/common/BulkActionToolbar';
import { EmployeeDetailsModal } from '@/components/employees/EmployeeDetailsModal';
import { EditEmployeeModal } from '@/components/employees/EditEmployeeModal';
import { useOrgData } from '@/hooks/useOrgData';
import {
  Users,
  Search,
  ChevronLeft,
  ChevronRight,
  UserX,
  Mail,
  Building,
  Filter,
  ShieldCheck,
  Trash2,
  AlertCircle,
  Loader2,
} from 'lucide-react';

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

  // Details Modal State (Assigned Resources & Projects)
  const [selectedEmployeeDetails, setSelectedEmployeeDetails] = useState<Employee | null>(null);

  // Edit Modal State
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);

  // Offboarding Confirmation Modal State
  const [offboardTarget, setOffboardTarget] = useState<Employee | null>(null);
  const [isOffboarding, setIsOffboarding] = useState(false);
  const [offboardError, setOffboardError] = useState<string | null>(null);

  // Single Delete Modal State
  const [deleteTarget, setDeleteTarget] = useState<Employee | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Format display name: if full name > 20 characters, use firstName only
  const formatDisplayName = (firstName: string, lastName: string) => {
    const full = `${firstName} ${lastName}`.trim();
    if (full.length > 20) {
      return firstName;
    }
    return full;
  };

  // Helper to color the status ring around employee initials
  const getStatusRingClass = (status: EmploymentStatus) => {
    switch (status) {
      case 'ACTIVE':
        return 'ring-2 ring-emerald-500/80 text-emerald-400 bg-emerald-500/10 border-transparent';
      case 'PROBATION':
        return 'ring-2 ring-amber-500/80 text-amber-400 bg-amber-500/10 border-transparent';
      case 'ON_LEAVE':
        return 'ring-2 ring-blue-500/80 text-blue-400 bg-blue-500/10 border-transparent';
      case 'TERMINATED':
      case 'RESIGNED':
        return 'ring-2 ring-rose-500/80 text-rose-400 bg-rose-500/10 border-transparent';
      default:
        return 'ring-2 ring-slate-600 text-slate-400 bg-slate-800 border-slate-700';
    }
  };

  // Filter employees based on search, department, and status
  const filteredEmployees = useMemo(() => {
    return employees.filter((emp) => {
      let match = true;
      if (departmentFilter !== 'ALL') {
        match = match && emp.departmentId === departmentFilter;
      }
      if (statusFilter !== 'ALL') {
        match = match && emp.employmentStatus === statusFilter;
      }
      if (search) {
        const s = search.toLowerCase();
        const dept = departments.find((d) => d.id === emp.departmentId);
        match =
          match &&
          (emp.firstName.toLowerCase().includes(s) ||
            emp.lastName.toLowerCase().includes(s) ||
            emp.employeeNumber.toLowerCase().includes(s) ||
            emp.email.toLowerCase().includes(s) ||
            emp.jobTitle.toLowerCase().includes(s) ||
            (dept?.name || '').toLowerCase().includes(s));
      }
      return match;
    });
  }, [employees, departments, search, departmentFilter, statusFilter]);

  // Reset to page 1 whenever filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [search, departmentFilter, statusFilter]);

  // Pagination calculation
  const totalItems = filteredEmployees.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const startIndex = (currentPage - 1) * pageSize;
  const paginatedEmployees = filteredEmployees.slice(startIndex, startIndex + pageSize);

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
      // The backend revokes active grants and cancels pending ones as part of offboarding.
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
      setDeleteTarget(null);
      await reload();
    } else {
      setDeleteError(res.error || 'Failed to delete employee record');
    }
  };

  const handleToggleSelect = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSelectAll = () => {
    setSelectedIds(filteredEmployees.map((e) => e.id));
  };

  const handleDeselectAll = () => {
    setSelectedIds([]);
  };

  const handleConfirmBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setIsBulkDeleting(true);
    setBulkDeleteError(null);
    const res = await api.deleteEmployees(selectedIds);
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
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-400" />
            Employees & Staff Directory
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/30">
              {employees.length} Total
            </span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Browse and manage organization staff, assigned projects, and privileged access grants. Click any row to inspect full profile and assigned resources.
          </p>
        </div>
      </div>

      {loadError && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
          <span className="leading-relaxed">{loadError}</span>
        </div>
      )}

      {/* Departments Overview Metric Pills */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {departments.map((dept) => {
          const count = employees.filter((e) => e.departmentId === dept.id).length;
          return (
            <div
              key={dept.id}
              onClick={() => setDepartmentFilter(departmentFilter === dept.id ? 'ALL' : dept.id)}
              className={`glass-panel p-3.5 rounded-xl border transition-all cursor-pointer ${
                departmentFilter === dept.id
                  ? 'border-brand-500 bg-brand-500/10 shadow-lg shadow-brand-500/10'
                  : 'border-slate-800 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-300 truncate">{dept.name}</span>
                <Building className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              </div>
              <div className="flex items-baseline justify-between mt-1">
                <span className="text-lg font-bold text-white">{count}</span>
                <span className="text-[10px] font-mono text-slate-500">{dept.code}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Search & Filter Toolbar */}
      <div className="glass-panel p-3.5 rounded-2xl flex flex-col md:flex-row gap-3 border border-slate-800">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
          <input
            type="text"
            placeholder="Search by name, employee ID (EMP-...), email, or job title..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-10 pr-4 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-brand-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-xl px-2">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              className="bg-transparent text-slate-300 text-xs py-2 focus:outline-none"
            >
              <option value="ALL">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-slate-900 border border-slate-800 text-slate-300 text-xs rounded-xl px-3 py-2 focus:outline-none focus:border-brand-500"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="PROBATION">Probation</option>
            <option value="ON_LEAVE">On Leave</option>
            <option value="TERMINATED">Terminated</option>
            <option value="RESIGNED">Resigned</option>
          </select>
        </div>
      </div>

      {/* Bulk Action Toolbar (Admin Only) */}
      {permissions.canOffboardEmployee && (
        <BulkActionToolbar
          selectedCount={selectedIds.length}
          totalCount={filteredEmployees.length}
          onSelectAll={handleSelectAll}
          onDeselectAll={handleDeselectAll}
          onDeleteSelected={() => setIsBulkDeleteModalOpen(true)}
          isAllSelected={selectedIds.length === filteredEmployees.length && filteredEmployees.length > 0}
          resourceName="employees"
          deleteLabel={`Delete Selected (${selectedIds.length})`}
        />
      )}

      {/* Employee Directory Table */}
      <div className="glass-panel rounded-2xl overflow-hidden border border-slate-800">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/90 border-b border-slate-800 text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
              <tr>
                {permissions.canOffboardEmployee && (
                  <th className="w-10 px-4 py-3.5 text-center">
                    <input
                      type="checkbox"
                      checked={selectedIds.length === filteredEmployees.length && filteredEmployees.length > 0}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedIds(filteredEmployees.map((emp) => emp.id));
                        } else {
                          setSelectedIds([]);
                        }
                      }}
                      className="w-4 h-4 rounded bg-slate-800 border-slate-700 text-brand-500 focus:ring-brand-500/30 cursor-pointer"
                    />
                  </th>
                )}
                <th className="px-4 py-3.5 min-w-[200px]">Name & ID</th>
                <th className="px-4 py-3.5 min-w-[200px]">Job Title & Hierarchy</th>
                <th className="px-4 py-3.5 min-w-[180px]">Email & Verification</th>
                <th className="px-4 py-3.5 min-w-[160px]">Department</th>
                <th className="px-4 py-3.5 text-right min-w-[100px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-slate-300">
              {isLoading && employees.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-slate-500">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-brand-400" />
                      Loading employee directory...
                    </span>
                  </td>
                </tr>
              ) : paginatedEmployees.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-slate-500">
                    No employees matching the search criteria.
                  </td>
                </tr>
              ) : (
                paginatedEmployees.map((emp) => {
                  const dept = departments.find((d) => d.id === emp.departmentId);
                  const displayName = formatDisplayName(emp.firstName, emp.lastName);
                  const isSelected = selectedIds.includes(emp.id);

                  return (
                    <tr
                      key={emp.id}
                      onClick={() => setSelectedEmployeeDetails(emp)}
                      className={`hover:bg-slate-900/60 cursor-pointer transition-colors group h-[68px] ${
                        isSelected ? 'bg-brand-500/5' : ''
                      }`}
                    >
                      {/* Checkbox */}
                      {permissions.canOffboardEmployee && (
                        <td
                          className="w-10 px-4 py-3 text-center"
                          onClick={(e) => handleToggleSelect(emp.id, e)}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => {}}
                            className="w-4 h-4 rounded bg-slate-800 border-slate-700 text-brand-500 focus:ring-brand-500/30 cursor-pointer"
                          />
                        </td>
                      )}

                      {/* Column 1: Name & ID with Status Ring on Avatar */}
                      <td className="px-4 py-3 min-w-[200px]">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs shrink-0 transition-all ${getStatusRingClass(emp.employmentStatus)}`}
                            title={`Status: ${emp.employmentStatus.replace(/_/g, ' ')}`}
                          >
                            {emp.firstName[0]}
                            {emp.lastName[0]}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="font-bold text-white text-xs group-hover:text-blue-400 transition-colors truncate"
                                title={`${emp.firstName} ${emp.lastName}`}
                              >
                                {displayName}
                              </span>
                              <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 whitespace-nowrap shrink-0 leading-none">
                                {emp.employeeNumber}
                              </span>
                            </div>
                            <span className="text-[10px] text-slate-500 block truncate mt-0.5">
                              Joined {emp.joinDate}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Column 2: Job Title & Hierarchy */}
                      <td className="px-4 py-3 min-w-[200px]">
                        <div className="flex items-center gap-1.5">
                          <p className="font-semibold text-slate-200 text-xs truncate max-w-[130px]" title={emp.jobTitle}>
                            {emp.jobTitle}
                          </p>
                          {emp.hierarchyPath?.includes('EMP') || emp.employeeNumber?.includes('EMP') ? (
                            <span className="px-1.5 py-0.2 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30 text-[9px] font-mono font-bold shrink-0">
                              Employee (L3)
                            </span>
                          ) : emp.hierarchyPath?.includes('MGR') || emp.employeeNumber?.includes('MGR') ? (
                            <span className="px-1.5 py-0.2 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30 text-[9px] font-mono font-bold shrink-0">
                              Manager (L2)
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[9px] font-mono font-bold shrink-0">
                              Admin (L1)
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] font-mono text-emerald-400 truncate max-w-[200px] mt-0.5" title={emp.hierarchyPath}>
                          {emp.hierarchyPath || emp.employeeNumber}
                        </p>
                      </td>

                      {/* Column 3: Email & Verification */}
                      <td className="px-4 py-3 min-w-[180px]">
                        <span className="text-slate-300 font-mono text-xs flex items-center gap-1.5 truncate">
                          <Mail className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span className="truncate">{emp.email}</span>
                        </span>
                        <span className="text-[10px] text-slate-500 flex items-center gap-1 mt-0.5">
                          <ShieldCheck className="w-3 h-3 text-emerald-500/70 shrink-0" />
                          Corporate Identity
                        </span>
                      </td>

                      {/* Column 4: Department Only */}
                      <td className="px-4 py-3 min-w-[160px]">
                        <span className="inline-flex items-center gap-1.5 text-slate-300 text-xs font-medium truncate max-w-[150px]">
                          <Building className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate">{dept?.name || 'Unassigned'}</span>
                        </span>
                      </td>

                      {/* Column 5: Actions */}
                      <td className="px-4 py-3 text-right min-w-[100px]">
                        <div className="flex items-center justify-end gap-1.5">
                          {permissions.canOffboardEmployee ? (
                            <>
                              {emp.employmentStatus === 'ACTIVE' && (
                                <button
                                  type="button"
                                  onClick={(e) => handleOffboardClick(emp, e)}
                                  className="px-2.5 py-1 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
                                  title="Offboard employee"
                                >
                                  <UserX className="w-3 h-3" />
                                  Offboard
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={(e) => handleDeleteClick(emp, e)}
                                className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 text-xs inline-flex items-center transition-colors cursor-pointer"
                                title="Delete employee record"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ) : (
                            <span className="text-[11px] text-slate-500 font-mono">View Only</span>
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

        {/* Pagination Footer */}
        <div className="px-5 py-3 bg-slate-900/60 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
          <div>
            Showing <span className="font-semibold text-white">{totalItems === 0 ? 0 : startIndex + 1}</span> to{' '}
            <span className="font-semibold text-white">{Math.min(startIndex + pageSize, totalItems)}</span> of{' '}
            <span className="font-semibold text-white">{totalItems}</span> employees
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:hover:bg-slate-800 text-slate-300 border border-slate-700 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter((p) => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1)
              .map((pageNum, idx, arr) => (
                <React.Fragment key={pageNum}>
                  {idx > 0 && arr[idx - 1] !== pageNum - 1 && (
                    <span className="px-1 text-slate-600">...</span>
                  )}
                  <button
                    type="button"
                    onClick={() => setCurrentPage(pageNum)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                      currentPage === pageNum
                        ? 'bg-brand-600 text-white shadow-md shadow-brand-600/20'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700'
                    }`}
                  >
                    {pageNum}
                  </button>
                </React.Fragment>
              ))}

            <button
              type="button"
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:hover:bg-slate-800 text-slate-300 border border-slate-700 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Employee Details & Assigned Resources / Projects Modal */}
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
        title="Initiate Employee Offboarding"
        message="Are you sure you want to offboard this staff member? All active privileged access grants and session keys will be instantly revoked."
        itemName={offboardTarget ? `${offboardTarget.firstName} ${offboardTarget.lastName}` : undefined}
        itemTag={offboardTarget?.employeeNumber}
        itemDetails={
          offboardTarget
            ? [
                { label: 'Job Title', value: offboardTarget.jobTitle },
                { label: 'Email', value: offboardTarget.email },
                { label: 'Status', value: offboardTarget.employmentStatus },
                { label: 'Hierarchy', value: offboardTarget.hierarchyPath || 'Direct' },
              ]
            : []
        }
        confirmLabel="Confirm Offboard"
        cancelLabel="Keep Active"
        isLoading={isOffboarding}
        errorMessage={offboardError}
        variant="warning"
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
        title="Delete Employee Record"
        message="Are you sure you want to permanently delete this employee from the directory?"
        itemName={deleteTarget ? `${deleteTarget.firstName} ${deleteTarget.lastName}` : undefined}
        itemTag={deleteTarget?.employeeNumber}
        itemDetails={
          deleteTarget
            ? [
                { label: 'Job Title', value: deleteTarget.jobTitle },
                { label: 'Email', value: deleteTarget.email },
                { label: 'Department', value: departments.find((d) => d.id === deleteTarget.departmentId)?.name || 'N/A' },
              ]
            : []
        }
        confirmLabel="Delete Employee"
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
        title="Delete Selected Employees"
        message={`Are you sure you want to permanently delete ${selectedIds.length} selected employee record(s)? This will cascade or fail if active access grants or managed projects exist.`}
        confirmLabel={`Delete ${selectedIds.length} Employees`}
        isLoading={isBulkDeleting}
        errorMessage={bulkDeleteError}
        variant="danger"
      />
    </div>
  );
};
