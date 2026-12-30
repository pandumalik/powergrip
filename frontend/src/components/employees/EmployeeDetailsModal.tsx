import React from 'react';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useOnDemand } from '@/hooks/useOnDemand';
import { api } from '@/services/api';
import type { Department, Employee } from '@/types';
import { Edit3, UserX, FolderKanban, Server, Calendar, KeyRound, Trash2 } from 'lucide-react';
import { Alert, Badge, Button, LoadingState, Modal, humanize } from '@/components/ui';
import { accessLevelTone, grantValidity } from '@/components/access/grantUtils';
import { EmailLink } from './EmailLink';
import { EmployeeAvatar } from './EmployeeAvatar';
import { RoleBadge } from './RoleBadge';

interface EmployeeDetailsModalProps {
  employee: Employee;
  employees: Employee[];
  departments: Department[];
  canEdit: boolean;
  canOffboard: boolean;
  onClose: () => void;
  onEdit: (employee: Employee) => void;
  onOffboard: (employee: Employee) => void;
  onDelete: (employee: Employee) => void;
}

/** Employee profile with assigned projects and privileged access grants. */
export const EmployeeDetailsModal: React.FC<EmployeeDetailsModalProps> = ({
  employee,
  employees,
  departments,
  canEdit,
  canOffboard,
  onClose,
  onEdit,
  onOffboard,
  onDelete,
}) => {
  const projects = useOnDemand('projects', api.getProjects);
  const accessGrants = useOnDemand('grants', api.getAccessGrants);

  const employeeProjects = projects.data.filter(
    (p) => p.projectManagerId === employee.id || p.assignedMembers?.some((m) => m.employeeId === employee.id),
  );
  const employeeGrants = accessGrants.data.filter((g) => g.employeeId === employee.id);

  const manager = employees.find((e) => e.id === employee.managerId);

  const department = departments.find((d) => d.id === employee.departmentId);

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={`${employee.firstName} ${employee.lastName}`}
      description={`${employee.jobTitle} · ${department?.name || 'No department'}`}
      footer={
        <>
          {canEdit && (
            <Button variant="secondary" icon={Edit3} onClick={() => onEdit(employee)} className="max-sm:order-last sm:mr-auto">
              Edit profile
            </Button>
          )}
          {canOffboard && employee.employmentStatus === 'ACTIVE' && (
            <Button variant="danger-ghost" icon={UserX} onClick={() => onOffboard(employee)}>
              Offboard
            </Button>
          )}
          {canOffboard && (
            <Button variant="danger-ghost" icon={Trash2} onClick={() => onDelete(employee)} className="max-sm:order-first">
              Delete
            </Button>
          )}
          <Button variant="secondary" onClick={onClose} className="max-sm:hidden">
            Close
          </Button>
        </>
      }
    >
      <div className="space-y-6">
        <div className="flex items-center gap-3 min-w-0">
          <EmployeeAvatar employee={employee} size="lg" />
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Badge mono>{employee.employeeNumber}</Badge>
            <RoleBadge employee={employee} />
            <StatusBadge status={employee.employmentStatus} />
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-sm">
          <div className="min-w-0 space-y-1">
            <dt className="text-xs font-medium text-fg-subtle">Email</dt>
            <dd>
              <EmailLink email={employee.email} />
            </dd>
          </div>
          <div className="min-w-0 space-y-1">
            <dt className="text-xs font-medium text-fg-subtle">Reporting line</dt>
            <dd className="font-mono text-xs text-fg-muted truncate" title={employee.hierarchyPath || undefined}>
              {employee.hierarchyPath || 'Top of organization'}
            </dd>
          </div>
          <div className="min-w-0 space-y-1">
            <dt className="text-xs font-medium text-fg-subtle">Joined</dt>
            <dd className="text-fg inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-fg-subtle" aria-hidden />
              {employee.joinDate}
            </dd>
          </div>
          <div className="min-w-0 space-y-1">
            <dt className="text-xs font-medium text-fg-subtle">Reports to</dt>
            <dd className="text-fg truncate">{manager ? `${manager.firstName} ${manager.lastName}` : 'No manager'}</dd>
          </div>
        </dl>

        <section className="space-y-2" aria-labelledby="emp-projects">
          <h3 id="emp-projects" className="text-sm font-semibold text-fg flex items-center gap-2">
            <FolderKanban className="w-4 h-4 text-fg-subtle" aria-hidden />
            Projects
            <span className="text-xs font-medium text-fg-subtle tabular-nums">{projects.isLoading ? '' : employeeProjects.length}</span>
          </h3>
          {projects.error ? (
            <Alert tone="danger">{projects.error}</Alert>
          ) : projects.isLoading ? (
            <LoadingState label="Loading projects…" />
          ) : employeeProjects.length === 0 ? (
            <p className="rounded-lg border border-line bg-surface-2 px-3 py-3 text-sm text-fg-subtle">
              Not assigned to any project.
            </p>
          ) : (
            <ul className="rounded-lg border border-line divide-y divide-line max-h-56 overflow-y-auto">
              {employeeProjects.map((prj) => (
                <li key={prj.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm text-fg truncate">
                      {prj.name} <span className="font-mono text-xs text-fg-subtle">{prj.code}</span>
                    </p>
                    <p className="text-xs text-fg-subtle truncate">
                      {prj.client?.name || 'Internal'} · {prj.projectManagerId === employee.id ? 'Project manager' : 'Team member'}
                    </p>
                  </div>
                  <StatusBadge status={prj.status} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2" aria-labelledby="emp-grants">
          <h3 id="emp-grants" className="text-sm font-semibold text-fg flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-fg-subtle" aria-hidden />
            Access grants
            <span className="text-xs font-medium text-fg-subtle tabular-nums">{accessGrants.isLoading ? '' : employeeGrants.length}</span>
          </h3>
          {accessGrants.error ? (
            <Alert tone="danger">{accessGrants.error}</Alert>
          ) : accessGrants.isLoading ? (
            <LoadingState label="Loading access grants…" />
          ) : employeeGrants.length === 0 ? (
            <p className="rounded-lg border border-line bg-surface-2 px-3 py-3 text-sm text-fg-subtle">
              No access grants for this employee.
            </p>
          ) : (
            <ul className="rounded-lg border border-line divide-y divide-line max-h-56 overflow-y-auto">
              {employeeGrants.map((grant) => {
                const inv = grant.inventory;
                const validity = grantValidity(grant);
                return (
                  <li key={grant.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm text-fg truncate">
                        <Server className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5 text-fg-subtle" aria-hidden />
                        {inv?.name || 'Unknown asset'}{' '}
                        <span className="font-mono text-xs text-fg-subtle">{inv?.assetTag || '—'}</span>
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-subtle">
                        <Badge tone={accessLevelTone(grant.accessLevel)}>{humanize(grant.accessLevel)}</Badge>
                        <span>{validity.label}</span>
                      </div>
                    </div>
                    <StatusBadge status={grant.status} />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  );
};
