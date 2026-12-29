import React, { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  Download,
  FileSpreadsheet,
  Plus,
  Send,
  Trash2,
  UserCheck,
  UserX,
  Users,
  AlertTriangle,
} from 'lucide-react';
import {
  api,
  errorMessage,
  isAbortError,
  type TelegramProfile,
  type TimesheetEntry,
  type TimesheetSummary,
} from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import type { Employee } from '@/types';
import {
  Alert,
  Badge,
  Button,
  Card,
  cn,
  EmptyState,
  Field,
  IconButton,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  StatCard,
  TableContainer,
  Tabs,
  Textarea,
  Toolbar,
  table,
  type Tone,
} from '@/components/ui';

type PageTab = 'entries' | 'profiles';

function formatHours(minutes: number): string {
  return `${(minutes / 60).toFixed(2)}h`;
}

function statusTone(status: string): Tone {
  const s = status.toLowerCase();
  if (s.includes('done') || s.includes('complete')) return 'success';
  if (s.includes('follow')) return 'warning';
  return 'neutral';
}

export const TimesheetsPage: React.FC = () => {
  const { permissions } = useAuth();
  const isPrivileged = permissions.role === 'Admin' || permissions.role === 'Manager';

  const [activeTab, setActiveTab] = useState<PageTab>('entries');
  const [summary, setSummary] = useState<TimesheetSummary | null>(null);
  const [entries, setEntries] = useState<TimesheetEntry[]>([]);
  const [profiles, setProfiles] = useState<TelegramProfile[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger' | 'info'; text: string } | null>(null);

  // Filters
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [clientFilter, setClientFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Create Entry Modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [newWorkDate, setNewWorkDate] = useState('');
  const [newClient, setNewClient] = useState('');
  const [newActivity, setNewActivity] = useState('');
  const [newDuration, setNewDuration] = useState('');
  const [newStatus, setNewStatus] = useState('Done');

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TimesheetEntry | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const sum = await api.getTimesheetSummary(undefined, signal);
        setSummary(sum);

        const effectiveFrom = fromDate || sum.date;
        const effectiveTo = toDate || sum.date;

        const [entryRows, profileRows, empRows] = await Promise.all([
          api.getTimesheetEntries(
            {
              fromDate: effectiveFrom,
              toDate: effectiveTo,
              client: clientFilter || undefined,
              status: statusFilter || undefined,
            },
            signal,
          ),
          isPrivileged ? api.getTelegramProfiles(signal) : Promise.resolve([]),
          isPrivileged ? api.getEmployees(signal) : Promise.resolve([]),
        ]);

        setEntries(entryRows);
        setProfiles(profileRows);
        setEmployees(empRows);
      } catch (err) {
        if (!isAbortError(err)) {
          setNotice({ tone: 'danger', text: errorMessage(err, 'Failed to load timesheets') });
        }
      } finally {
        setIsLoading(false);
      }
    },
    [fromDate, toDate, clientFilter, statusFilter, isPrivileged],
  );

  useEffect(() => {
    const controller = new AbortController();
    loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

  const setQuickRange = (mode: 'today' | 'week') => {
    const base = summary?.date || new Date().toISOString().slice(0, 10);
    if (mode === 'today') {
      if (fromDate === base && toDate === base) {
        loadData();
      } else {
        setFromDate(base);
        setToDate(base);
      }
    } else {
      const d = new Date(`${base}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 6);
      const start = d.toISOString().slice(0, 10);
      if (fromDate === start && toDate === base) {
        loadData();
      } else {
        setFromDate(start);
        setToDate(base);
      }
    }
  };

  const handleCreateEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setNotice(null);
    try {
      await api.createTimesheetEntry({
        workDate: newWorkDate || summary?.date,
        clientName: newClient,
        activity: newActivity,
        durationRaw: newDuration,
        status: newStatus,
      });
      setIsCreateOpen(false);
      setNewClient('');
      setNewActivity('');
      setNewDuration('');
      setNewStatus('Done');
      setNotice({ tone: 'success', text: 'Timesheet entry saved.' });
      await loadData();
    } catch (err) {
      setNotice({ tone: 'danger', text: errorMessage(err, 'Failed to save entry') });
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setIsDeleting(true);
    try {
      const res = await api.deleteTimesheetEntry(pendingDelete.id);
      if (!res.success) {
        setNotice({ tone: 'danger', text: res.error || 'Failed to delete entry' });
        return;
      }
      setNotice({ tone: 'success', text: `Deleted timesheet entry #${pendingDelete.id}.` });
      setPendingDelete(null);
      await loadData();
    } catch (err) {
      setNotice({ tone: 'danger', text: errorMessage(err, 'Failed to delete entry') });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleToggleProfile = async (p: TelegramProfile) => {
    try {
      await api.updateTelegramProfile(p.telegramId, { isActive: !p.isActive });
      setNotice({
        tone: 'success',
        text: `${p.fullName} is now ${!p.isActive ? 'active' : 'inactive'}.`,
      });
      await loadData();
    } catch (err) {
      setNotice({ tone: 'danger', text: errorMessage(err, 'Failed to update profile') });
    }
  };

  const handleLinkEmployee = async (telegramId: number, employeeId: string) => {
    try {
      await api.updateTelegramProfile(telegramId, {
        employeeId: employeeId === '' ? null : employeeId,
      });
      setNotice({ tone: 'success', text: 'Updated linked PowerGrip employee.' });
      await loadData();
    } catch (err) {
      setNotice({ tone: 'danger', text: errorMessage(err, 'Failed to link employee') });
    }
  };

  const handleExportExcel = async () => {
    setBusyAction('export');
    try {
      await api.downloadTimesheetExcel({
        fromDate: (fromDate || summary?.date) || undefined,
        toDate: (toDate || summary?.date) || undefined,
        client: clientFilter || undefined,
        status: statusFilter || undefined,
      });
    } catch (err) {
      setNotice({ tone: 'danger', text: errorMessage(err, 'Excel export failed') });
    } finally {
      setBusyAction(null);
    }
  };

  const handleBlast = async (kind: 'morning' | 'afternoon') => {
    setBusyAction(kind);
    try {
      const res = await api.triggerTimesheetBlast(kind);
      setNotice({
        tone: 'success',
        text: `${kind === 'morning' ? 'Morning' : 'Afternoon'} reminder blast sent: ${res.sent} delivered, ${res.failed} failed.`,
      });
    } catch (err) {
      setNotice({ tone: 'danger', text: errorMessage(err, 'Failed to send blast') });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRecap = async () => {
    setBusyAction('recap');
    try {
      const res = await api.triggerTimesheetRecap();
      if (res.sent === 0 && res.failed === 0) {
        setNotice({
          tone: 'info',
          text: `Generated EOD Excel recap (${res.file}), but no Telegram recap targets are configured.`,
        });
      } else {
        setNotice({
          tone: 'success',
          text: `EOD Excel recap sent: ${res.sent} delivered, ${res.failed} failed (${res.file}).`,
        });
      }
    } catch (err) {
      setNotice({ tone: 'danger', text: errorMessage(err, 'Failed to send EOD recap') });
    } finally {
      setBusyAction(null);
    }
  };

  if (isLoading) {
    return <LoadingState label="Loading timesheets…" />;
  }

  const employeeSelect = (p: TelegramProfile, className: string) => (
    <Select
      aria-label={`Link employee for ${p.fullName}`}
      value={p.employeeId || ''}
      onChange={(e) => handleLinkEmployee(p.telegramId, e.target.value)}
      className={className}
    >
      <option value="">Unlinked</option>
      {employees.map((emp) => (
        <option key={emp.id} value={emp.id}>
          {emp.firstName} {emp.lastName} ({emp.email})
        </option>
      ))}
    </Select>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Timesheets"
        description="Daily work logs collected from Telegram TimeBot and web submissions, with scheduled reminders and EOD Excel recaps."
        meta={
          <div className="flex items-center gap-2">
            {summary && <Badge tone="info">{summary.timezone}</Badge>}
            <Badge tone={summary?.botEnabled ? 'success' : 'neutral'}>
              {summary?.botEnabled ? 'Telegram bot active' : 'Telegram bot offline'}
            </Badge>
          </div>
        }
        actions={
          <>
            {isPrivileged && summary?.botEnabled && (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Send}
                  loading={busyAction === 'morning'}
                  onClick={() => handleBlast('morning')}
                >
                  Morning reminder
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Send}
                  loading={busyAction === 'afternoon'}
                  onClick={() => handleBlast('afternoon')}
                >
                  Afternoon reminder
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={FileSpreadsheet}
                  loading={busyAction === 'recap'}
                  onClick={handleRecap}
                >
                  Send recap
                </Button>
              </>
            )}
            <Button
              variant="secondary"
              size="sm"
              icon={Download}
              loading={busyAction === 'export'}
              onClick={handleExportExcel}
            >
              Export .xlsx
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={Plus}
              onClick={() => {
                setNewWorkDate(summary?.date || '');
                setIsCreateOpen(true);
              }}
            >
              Log entry
            </Button>
          </>
        }
      />

      {notice && (
        <Alert tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.text}
        </Alert>
      )}

      {summary && (
        <div className={isPrivileged ? 'grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4' : 'grid grid-cols-2 gap-3 sm:gap-4'}>
          <StatCard
            label={isPrivileged ? 'Entries today' : 'My entries today'}
            value={summary.totalEntries}
            detail={summary.date}
            icon={Clock}
          />
          <StatCard
            label={isPrivileged ? 'Hours logged today' : 'My hours today'}
            value={formatHours(summary.totalMinutes)}
            detail="Normalized from durations"
            icon={FileSpreadsheet}
          />
          {isPrivileged && (
            <>
              <StatCard
                label="Submitted today"
                value={`${summary.submittedProfiles} / ${summary.activeProfiles}`}
                detail="Active Telegram profiles"
                icon={UserCheck}
              />
              <StatCard
                label="Missing today"
                value={summary.missingProfiles.length}
                detail="Active profiles pending"
                icon={AlertTriangle}
              />
            </>
          )}
        </div>
      )}

      {isPrivileged && summary && summary.missingProfiles.length > 0 && (
        <Alert tone="warning" title={`Pending submissions for ${summary.date}`}>
          {summary.missingProfiles
            .map((p) => p.linkedEmployeeName || p.fullName)
            .join(', ')}
        </Alert>
      )}

      <Tabs
        label="Timesheet views"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { id: 'entries', label: 'Entries', icon: Clock, count: entries.length },
          ...(isPrivileged
            ? [{ id: 'profiles' as const, label: 'Telegram profiles', icon: Users, count: profiles.length }]
            : []),
        ]}
      />

      {activeTab === 'entries' && (
        <div className="space-y-3">
            <Toolbar className="max-md:grid max-md:grid-cols-2">
              <Input
                type="date"
                aria-label="From date"
                value={fromDate || summary?.date || ''}
                onChange={(e) => setFromDate(e.target.value)}
                className="w-full md:w-40"
              />
              <Input
                type="date"
                aria-label="To date"
                value={toDate || summary?.date || ''}
                onChange={(e) => setToDate(e.target.value)}
                className="w-full md:w-40"
              />
              <Input
                aria-label="Filter by client"
                placeholder="Filter client…"
                value={clientFilter}
                onChange={(e) => setClientFilter(e.target.value)}
                className="w-full md:w-44"
              />
              <Input
                aria-label="Filter by status"
                placeholder="Filter status…"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full md:w-40"
              />
              <Button size="sm" variant="secondary" onClick={() => setQuickRange('today')}>
                Today
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setQuickRange('week')}>
                7 days
              </Button>
            </Toolbar>

          {entries.length === 0 ? (
            <Card>
              <EmptyState
              icon={Clock}
              title="No timesheet entries found"
              description="Employees can reply to TimeBot on Telegram or log an entry directly here."
            />
            </Card>
          ) : (
            <TableContainer>
              <table className={cn(table.table, 'hidden md:table')}>
                <thead className={table.thead}>
                  <tr>
                    <th className={table.th}>Date</th>
                    <th className={table.th}>Employee</th>
                    <th className={table.th}>Client</th>
                    <th className={table.th}>Activity</th>
                    <th className={table.th}>Duration</th>
                    <th className={table.th}>Status</th>
                    <th className={table.th} />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {entries.map((entry) => (
                    <tr key={entry.id} className={table.tr}>
                      <td className={table.td}>{entry.workDate}</td>
                      <td className={table.td}>
                        <div className="font-medium text-fg">{entry.employeeName}</div>
                        {entry.employeeUsername && (
                          <div className="text-xs text-fg-subtle">@{entry.employeeUsername}</div>
                        )}
                      </td>
                      <td className={table.td}>
                        <span className="font-medium text-fg">{entry.clientName}</span>
                      </td>
                      <td className={table.td}>
                        <div className="max-w-md whitespace-pre-wrap text-fg-muted">{entry.activity}</div>
                      </td>
                      <td className={table.td}>{entry.durationRaw}</td>
                      <td className={table.td}>
                        <Badge tone={statusTone(entry.status)}>{entry.status}</Badge>
                      </td>
                      <td className={table.td}>
                        <IconButton
                          icon={Trash2}
                          label={`Delete entry ${entry.id}`}
                          onClick={() => setPendingDelete(entry)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Stacked rows below md */}
              <ul className="md:hidden divide-y divide-line">
                {entries.map((entry) => (
                  <li key={entry.id} className="p-4 flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-fg break-words">{entry.clientName}</p>
                      <p className="text-sm text-fg-muted whitespace-pre-wrap break-words mt-0.5">{entry.activity}</p>
                      <p className="text-xs text-fg-subtle mt-1">
                        {entry.employeeName} · {entry.workDate} · {entry.durationRaw}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <Badge tone={statusTone(entry.status)}>{entry.status}</Badge>
                      <IconButton
                        icon={Trash2}
                        label={`Delete entry ${entry.id}`}
                        onClick={() => setPendingDelete(entry)}
                        className="-mr-2"
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </TableContainer>
          )}
        </div>
      )}

      {activeTab === 'profiles' && isPrivileged && (
        <>
          {profiles.length === 0 ? (
            <Card>
            <EmptyState
              icon={Users}
              title="No Telegram profiles registered yet"
              description="Ask employees to message /start to your Telegram bot to register."
            />
            </Card>
          ) : (
            <TableContainer>
              <table className={cn(table.table, 'hidden md:table')}>
                <thead className={table.thead}>
                  <tr>
                    <th className={table.th}>Telegram name</th>
                    <th className={table.th}>Telegram ID</th>
                    <th className={table.th}>Linked employee</th>
                    <th className={table.th}>Status</th>
                    <th className={table.th}>Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {profiles.map((p) => (
                    <tr key={p.telegramId} className={table.tr}>
                      <td className={table.td}>
                        <div className="font-medium text-fg">{p.fullName}</div>
                        <div className="text-xs text-fg-subtle">
                          {p.username ? `@${p.username}` : 'No username'}
                          {p.isAdmin ? ' · Bot admin' : ''}
                        </div>
                      </td>
                      <td className={table.td}>{p.telegramId}</td>
                      <td className={table.td}>
                        {employeeSelect(p, 'w-56')}
                      </td>
                      <td className={table.td}>
                        <Badge tone={p.isActive ? 'success' : 'danger'}>
                          {p.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                      </td>
                      <td className={table.td}>
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={p.isActive ? UserX : UserCheck}
                          onClick={() => handleToggleProfile(p)}
                        >
                          {p.isActive ? 'Deactivate' : 'Approve'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Stacked rows below md */}
              <ul className="md:hidden divide-y divide-line">
                {profiles.map((p) => (
                  <li key={p.telegramId} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-fg break-words">{p.fullName}</p>
                        <p className="text-xs text-fg-subtle break-words">
                          {p.username ? `@${p.username}` : 'No username'} · {p.telegramId}
                          {p.isAdmin ? ' · Bot admin' : ''}
                        </p>
                      </div>
                      <Badge tone={p.isActive ? 'success' : 'danger'}>{p.isActive ? 'Active' : 'Inactive'}</Badge>
                    </div>
                    {employeeSelect(p, 'w-full')}
                    <Button fullWidth icon={p.isActive ? UserX : UserCheck} onClick={() => handleToggleProfile(p)}>
                      {p.isActive ? 'Deactivate' : 'Approve'}
                    </Button>
                  </li>
                ))}
              </ul>
            </TableContainer>
          )}
        </>
      )}

      <Modal
        open={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        title="Log timesheet entry"
        description="Record a work entry directly in PowerGrip."
        icon={Clock}
        busy={isSaving}
        footer={
          <>
            <Button variant="secondary" onClick={() => setIsCreateOpen(false)} disabled={isSaving}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" form="create-timesheet-form" loading={isSaving}>
              Save entry
            </Button>
          </>
        }
      >
        <form id="create-timesheet-form" onSubmit={handleCreateEntry} className="space-y-4">
          <Field label="Work date" required>
            {({ id }) => (
              <Input
                id={id}
                type="date"
                value={newWorkDate}
                onChange={(e) => setNewWorkDate(e.target.value)}
                required
              />
            )}
          </Field>
          <Field label="Client" required>
            {({ id }) => (
              <Input
                id={id}
                placeholder="e.g. Acme Corp"
                value={newClient}
                onChange={(e) => setNewClient(e.target.value)}
                required
              />
            )}
          </Field>
          <Field label="Activity" required>
            {({ id }) => (
              <Textarea
                id={id}
                rows={3}
                placeholder="Describe the work completed…"
                value={newActivity}
                onChange={(e) => setNewActivity(e.target.value)}
                required
              />
            )}
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Duration" hint="e.g. 2h 30m, 1.5h, 45m, 01:30" required>
              {({ id, describedBy }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  placeholder="2h 30m"
                  value={newDuration}
                  onChange={(e) => setNewDuration(e.target.value)}
                  required
                />
              )}
            </Field>
            <Field label="Status" required>
              {({ id }) => (
                <Input
                  id={id}
                  placeholder="Done / Followup / Pending"
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value)}
                  required
                />
              )}
            </Field>
          </div>
        </form>
      </Modal>

      <Modal
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        title="Delete timesheet entry"
        description="This action permanently removes the logged entry."
        icon={Trash2}
        size="sm"
        busy={isDeleting}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingDelete(null)} disabled={isDeleting}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleConfirmDelete} loading={isDeleting}>
              Delete entry
            </Button>
          </>
        }
      >
        {pendingDelete && (
          <div className="space-y-2 text-sm text-fg-muted">
            <p>
              Delete entry <span className="font-medium text-fg">#{pendingDelete.id}</span> for{' '}
              <span className="font-medium text-fg">{pendingDelete.clientName}</span> ({pendingDelete.workDate})?
            </p>
            <p className="text-xs text-fg-subtle whitespace-pre-wrap">{pendingDelete.activity}</p>
          </div>
        )}
      </Modal>
    </div>
  );
};
