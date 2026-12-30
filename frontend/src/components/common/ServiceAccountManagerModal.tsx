import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useOnDemand } from '@/hooks/useOnDemand';
import { api, errorMessage, isAbortError } from '@/services/api';
import { ConfirmationModal } from './ConfirmationModal';
import type { GcpLocalProject } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { CloudCredential, CloudProvider, ReScanSummaryResult } from '@/types';
import { KeyRound, RefreshCw, Trash2, Plus, FileCode, Check, Cloud, Search, Zap } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Field,
  IconButton,
  Input,
  LoadingState,
  Modal,
  Select,
  Tabs,
  Textarea,
} from '@/components/ui';
import { providerLabel } from '@/components/inventory/labels';
import { FileDropZone, SelectableRow, WarningList } from '@/components/inventory/importParts';
import { CredentialRow, SCAN_INTERVALS } from '@/components/inventory/CredentialRow';

/** Flattens per-credential scan warnings, prefixed with the credential name. */
const collectScanWarnings = (results: ReScanSummaryResult[]): string[] =>
  results.flatMap((r) => (r.warnings || []).map((w) => `${r.credentialName}: ${w}`));

interface ServiceAccountManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUpdated: () => void;
}

export const ServiceAccountManagerModal: React.FC<ServiceAccountManagerModalProps> = ({
  isOpen,
  onClose,
  onUpdated,
}) => {
  const { permissions } = useAuth();
  // Credential deletion is Admin-only on the server.
  const canDeleteCredential = permissions.role === 'Admin';
  const clients = useOnDemand('clients', api.getClients, isOpen);
  const [credentials, setCredentials] = useState<CloudCredential[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'list' | 'add' | 'gcp-local'>('list');

  // GCP Local Session State
  const [gcpProjects, setGcpProjects] = useState<GcpLocalProject[]>([]);
  const [selectedGcpProjects, setSelectedGcpProjects] = useState<string[]>([]);
  const [isLoadingGcp, setIsLoadingGcp] = useState(false);
  const [isSyncingGcp, setIsSyncingGcp] = useState(false);
  const [gcpSyncResult, setGcpSyncResult] = useState<string | null>(null);
  const [gcpAccount, setGcpAccount] = useState<string | null>(null);
  const [gcpSearchQuery, setGcpSearchQuery] = useState('');

  // Staged files for batch import
  const [stagedFiles, setStagedFiles] = useState<
    Array<{
      fileName: string;
      content: string;
      provider: CloudProvider;
      projectId: string;
      clientEmail: string;
    }>
  >([]);
  const [rawJsonPaste, setRawJsonPaste] = useState('');
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [defaultInterval, setDefaultInterval] = useState<string>('1h');
  const [isImporting, setIsImporting] = useState(false);

  // Scanning & delete confirmation state
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [isScanningAll, setIsScanningAll] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scanWarnings, setScanWarnings] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CloudCredential | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const credsControllerRef = useRef<AbortController | null>(null);
  const gcpControllerRef = useRef<AbortController | null>(null);

  const loadCredentials = useCallback(async () => {
    credsControllerRef.current?.abort();
    const controller = new AbortController();
    credsControllerRef.current = controller;
    setIsLoading(true);
    try {
      const data = await api.getCloudCredentials(controller.signal);
      if (!controller.signal.aborted) setCredentials(data);
    } catch (err) {
      if (!controller.signal.aborted && !isAbortError(err)) {
        setErrorMsg(errorMessage(err, 'Failed to load cloud credentials'));
      }
    } finally {
      if (!controller.signal.aborted) setIsLoading(false);
    }
  }, []);

  const loadGcpProjects = useCallback(async () => {
    gcpControllerRef.current?.abort();
    const controller = new AbortController();
    gcpControllerRef.current = controller;
    setIsLoadingGcp(true);
    try {
      const projs = await api.getGcpLocalProjects(controller.signal);
      if (!controller.signal.aborted) {
        setGcpProjects(projs);
        setSelectedGcpProjects(projs.map((p) => p.projectId));
      }
    } catch (err) {
      if (!controller.signal.aborted && !isAbortError(err)) {
        setErrorMsg(errorMessage(err, 'Failed to list GCP projects from the local gcloud session'));
      }
    } finally {
      if (!controller.signal.aborted) setIsLoadingGcp(false);
    }
  }, []);

  const handleSyncGcpResources = async () => {
    setIsSyncingGcp(true);
    setGcpSyncResult(null);
    setErrorMsg(null);
    try {
      const res = await api.syncGcpLocalResources(selectedGcpProjects);
      setGcpAccount(res.account || null);
      setGcpSyncResult(`Discovered & synced ${res.totalAssetsIngested} assets across ${res.syncedProjectsCount} projects into PowerGrip CMDB.`);
      await loadCredentials();
      onUpdated();
    } catch (err) {
      setErrorMsg(errorMessage(err, 'Failed to sync GCP resources'));
    } finally {
      setIsSyncingGcp(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setScanNotice(null);
      setScanWarnings([]);
      setErrorMsg(null);
      void loadCredentials();
    }
    return () => {
      credsControllerRef.current?.abort();
    };
  }, [isOpen, loadCredentials]);

  useEffect(() => {
    if (isOpen && activeTab === 'gcp-local' && gcpProjects.length === 0) {
      void loadGcpProjects();
    }
    return () => {
      gcpControllerRef.current?.abort();
    };
  }, [isOpen, activeTab, gcpProjects.length, loadGcpProjects]);

  if (!isOpen) return null;

  // Handle Multi-file upload
  const handleMultipleFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (fileList.length === 0) return;

    setErrorMsg(null);
    const newStaged: typeof stagedFiles = [];
    const failedFiles: string[] = [];
    let processed = 0;

    const finalize = () => {
      processed += 1;
      if (processed === fileList.length) {
        if (newStaged.length > 0) {
          setStagedFiles((prev) => [...prev, ...newStaged]);
        }
        if (failedFiles.length > 0) {
          setErrorMsg(`Invalid JSON credentials file(s): ${failedFiles.join(', ')}`);
        }
      }
    };

    fileList.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        const content = event.target?.result as string;
        try {
          const parsed = JSON.parse(content);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('not an object');
          }
          let detectedProvider: CloudProvider = 'GCP';
          const projectId = parsed.project_id || parsed.projectId || parsed.account_id || 'cloud-proj';
          const clientEmail = parsed.client_email || parsed.access_key_id || 'service-account';

          if (parsed.type === 'service_account' || parsed.private_key_id) {
            detectedProvider = 'GCP';
          } else if (parsed.aws_access_key_id || parsed.access_key_id || parsed.RoleArn) {
            detectedProvider = 'AWS';
          } else if (parsed.tenant_id || parsed.client_id) {
            detectedProvider = 'AZURE';
          }

          newStaged.push({
            fileName: file.name,
            content,
            provider: detectedProvider,
            projectId,
            clientEmail,
          });
        } catch {
          failedFiles.push(file.name);
        } finally {
          finalize();
        }
      };
      reader.onerror = () => {
        failedFiles.push(file.name);
        finalize();
      };
      reader.readAsText(file);
    });
  };

  // Add parsed raw JSON paste
  const handleAddRawJson = () => {
    if (!rawJsonPaste.trim()) return;
    try {
      const parsed = JSON.parse(rawJsonPaste);
      const isArray = Array.isArray(parsed);
      const items = isArray ? parsed : [parsed];

      const newStaged = items.map((item, idx) => {
        let detectedProvider: CloudProvider = 'GCP';
        let projectId = item.project_id || item.account_id || `cloud-key-${idx + 1}`;
        let clientEmail = item.client_email || item.access_key_id || 'service-account';

        if (item.type === 'service_account' || item.private_key_id) {
          detectedProvider = 'GCP';
        } else if (item.aws_access_key_id || item.access_key_id) {
          detectedProvider = 'AWS';
        }

        return {
          fileName: `pasted-credential-${idx + 1}.json`,
          content: JSON.stringify(item),
          provider: detectedProvider,
          projectId,
          clientEmail,
        };
      });

      setStagedFiles((prev) => [...prev, ...newStaged]);
      setRawJsonPaste('');
      setErrorMsg(null);
    } catch {
      setErrorMsg('Invalid JSON format. Please verify your pasted credentials payload.');
    }
  };

  // Submit Staged Keys
  const handleSaveStagedKeys = async () => {
    if (stagedFiles.length === 0) return;
    setIsImporting(true);
    setErrorMsg(null);

    try {
      const itemsToImport = stagedFiles.map((staged) => ({
        name: staged.fileName,
        provider: staged.provider,
        keyBlob: staged.content,
        clientId: selectedClientId || undefined,
        autoScanInterval: defaultInterval,
        isActive: true,
      }));

      await api.batchImportCloudCredentials(itemsToImport);
      setStagedFiles([]);
      await loadCredentials();
      onUpdated();
      setActiveTab('list');
      setScanNotice(`Successfully imported and securely saved ${itemsToImport.length} Service Account Key(s).`);
    } catch (err) {
      setErrorMsg(errorMessage(err, 'Failed to save cloud credentials'));
    } finally {
      setIsImporting(false);
    }
  };

  // Trigger Scan for Single Key
  const handleScanOne = async (cred: CloudCredential) => {
    setScanningId(cred.id);
    setErrorMsg(null);
    setScanNotice(null);
    setScanWarnings([]);

    try {
      const result = await api.scanCloudCredential(cred.id);
      setScanWarnings(result.warnings || []);
      await loadCredentials();
      onUpdated();

      if (result.driftEvents.length > 0) {
        setScanNotice(
          `Scan completed for "${cred.name}". Detected ${result.driftEvents.length} change(s) & updated historical drift log.`,
        );
      } else {
        setScanNotice(`Scan completed for "${cred.name}". Discovered ${result.totalDiscovered} assets with 0 drift changes.`);
      }
    } catch (err) {
      setErrorMsg(errorMessage(err, `Failed to scan credential "${cred.name}"`));
    } finally {
      setScanningId(null);
    }
  };

  // Trigger Fleet Re-Scan All
  const handleScanAll = async () => {
    setIsScanningAll(true);
    setErrorMsg(null);
    setScanNotice(null);
    setScanWarnings([]);

    try {
      const results = await api.scanAllCloudCredentials();
      setScanWarnings(collectScanWarnings(results));
      await loadCredentials();
      onUpdated();

      const totalDrifts = results.reduce((acc, r) => acc + (r.driftEvents?.length || 0), 0);
      const totalAssets = results.reduce((acc, r) => acc + (r.totalDiscovered || 0), 0);

      setScanNotice(
        `Fleet Re-scan finished across ${results.length} active Service Account(s). Verified ${totalAssets} cloud resources, recorded ${totalDrifts} drift update(s).`,
      );
    } catch (err) {
      setErrorMsg(errorMessage(err, 'Failed to execute fleet re-scan'));
    } finally {
      setIsScanningAll(false);
    }
  };

  // Toggle Active State
  const handleToggleActive = async (cred: CloudCredential) => {
    try {
      const updated = await api.updateCloudCredential(cred.id, {
        isActive: !cred.isActive,
      });
      setCredentials((prev) => prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)));
      onUpdated();
    } catch (err) {
      setErrorMsg(errorMessage(err, 'Failed to toggle active status'));
    }
  };

  // Change Interval
  const handleIntervalChange = async (cred: CloudCredential, newInterval: string) => {
    try {
      const updated = await api.updateCloudCredential(cred.id, {
        autoScanInterval: newInterval,
      });
      setCredentials((prev) => prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)));
      onUpdated();
    } catch (err) {
      setErrorMsg(errorMessage(err, 'Failed to update scan interval'));
    }
  };

  // Delete Credential
  const handleRequestDelete = (cred: CloudCredential) => {
    setDeleteTarget(cred);
    setDeleteError(null);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setDeleteError(null);
    const res = await api.deleteCloudCredential(deleteTarget.id);
    setIsDeleting(false);
    if (!res.success) {
      setDeleteError(res.error || 'Failed to delete credential');
      return;
    }
    setDeleteTarget(null);
    await loadCredentials();
    onUpdated();
  };

  // Format relative elapsed time
  const formatTimeAgo = (isoDate?: string) => {
    if (!isoDate) return 'Never';
    const seconds = Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000);
    if (seconds < 60) return 'Just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
  };

  const activeScannersCount = credentials.filter((c) => c.isActive && c.autoScanInterval !== 'OFF').length;


  const gcpQuery = gcpSearchQuery.toLowerCase();
  const visibleGcpProjects = gcpProjects.filter(
    (p) => p.projectId.toLowerCase().includes(gcpQuery) || p.name.toLowerCase().includes(gcpQuery),
  );
  const allGcpSelected = gcpProjects.length > 0 && selectedGcpProjects.length === gcpProjects.length;

  const isBusy = isImporting || isScanningAll || isSyncingGcp || scanningId !== null;

  return (
    <>
    <Modal
      open
      onClose={onClose}
      busy={isBusy}
      size="xl"
      icon={KeyRound}
      title="Cloud keys"
      description="Saved cloud credentials used for discovery and scheduled re-scans."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {activeTab === 'gcp-local' && (
            <Button
              variant="primary"
              icon={Cloud}
              onClick={handleSyncGcpResources}
              disabled={selectedGcpProjects.length === 0}
              loading={isSyncingGcp}
            >
              {isSyncingGcp
                ? `Syncing ${selectedGcpProjects.length} project(s)…`
                : `Sync ${selectedGcpProjects.length} project(s)`}
            </Button>
          )}
          {activeTab === 'add' && (
            <Button
              variant="primary"
              icon={Check}
              onClick={handleSaveStagedKeys}
              disabled={stagedFiles.length === 0}
              loading={isImporting}
            >
              {isImporting ? 'Saving keys…' : `Save ${stagedFiles.length} key(s)`}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {/* Summary + fleet action */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-sm text-fg-muted">
            <span className="font-medium text-fg tabular-nums">{credentials.length}</span> saved{' '}
            {credentials.length === 1 ? 'key' : 'keys'} ·{' '}
            <span className="font-medium text-fg tabular-nums">{activeScannersCount}</span> on a re-scan schedule
          </p>
          <Button
            variant="secondary"
            icon={Zap}
            onClick={handleScanAll}
            disabled={credentials.length === 0}
            loading={isScanningAll}
          >
            {isScanningAll ? 'Re-scanning all…' : 'Re-scan all'}
          </Button>
        </div>

        {scanNotice && (
          <Alert tone="success" onDismiss={() => setScanNotice(null)}>
            {scanNotice}
          </Alert>
        )}
        <WarningList warnings={scanWarnings} />
        {errorMsg && (
          <Alert tone="danger" onDismiss={() => setErrorMsg(null)}>
            {errorMsg}
          </Alert>
        )}

        <Tabs
          label="Cloud key sections"
          value={activeTab}
          onChange={setActiveTab}
          items={[
            { id: 'list', label: 'Saved keys', icon: KeyRound, count: credentials.length },
            {
              id: 'add',
              label: 'Add keys',
              icon: Plus,
              ...(stagedFiles.length > 0 ? { count: stagedFiles.length } : {}),
            },
            { id: 'gcp-local', label: 'GCP session', icon: Cloud },
          ]}
        />

        {/* TAB 1: Saved keys */}
        {activeTab === 'list' &&
          (isLoading ? (
            <LoadingState label="Loading cloud keys…" />
          ) : credentials.length === 0 ? (
            <EmptyState
              icon={KeyRound}
              title="No saved keys"
              description="Add GCP service account keys or AWS credentials to discover assets and track changes."
              action={
                <Button variant="secondary" icon={Plus} onClick={() => setActiveTab('add')}>
                  Add keys
                </Button>
              }
            />
          ) : (
            <ul className="space-y-2">
              {credentials.map((cred) => (
                <CredentialRow
                  key={cred.id}
                  cred={cred}
                  isScanning={scanningId === cred.id || isScanningAll}
                  lastScanLabel={formatTimeAgo(cred.lastScannedAt)}
                  canDelete={canDeleteCredential}
                  onIntervalChange={(v) => handleIntervalChange(cred, v)}
                  onToggleActive={() => handleToggleActive(cred)}
                  onScan={() => handleScanOne(cred)}
                  onDelete={() => handleRequestDelete(cred)}
                />
              ))}
            </ul>
          ))}

        {/* TAB 2: Add keys */}
        {activeTab === 'add' && (
          <div className="space-y-4">
            <FileDropZone
              onChange={handleMultipleFiles}
              title="Choose key files"
              hint="GCP service account JSON, AWS credentials or Azure service principal files"
            />

            {stagedFiles.length > 0 && (
              <div className="rounded-lg border border-line">
                <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-line">
                  <span className="text-sm font-medium text-fg flex items-center gap-2">
                    <FileCode className="w-4 h-4 text-fg-subtle" aria-hidden />
                    Ready to save ({stagedFiles.length})
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => setStagedFiles([])}>
                    Clear all
                  </Button>
                </div>
                <ul className="divide-y divide-line max-h-48 overflow-y-auto">
                  {stagedFiles.map((staged, idx) => (
                    <li key={idx} className="flex items-center gap-2 px-3 py-1.5">
                      <Badge className="shrink-0">{providerLabel(staged.provider)}</Badge>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-mono text-fg truncate">{staged.fileName}</p>
                        <p className="text-xs font-mono text-fg-subtle truncate">{staged.projectId}</p>
                      </div>
                      <IconButton
                        icon={Trash2}
                        size="sm"
                        variant="danger-ghost"
                        label={`Remove ${staged.fileName}`}
                        onClick={() => setStagedFiles((prev) => prev.filter((_, i) => i !== idx))}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <Field label="Or paste credentials JSON" hint="A single object or an array of objects.">
              {({ id, describedBy }) => (
                <Textarea
                  id={id}
                  aria-describedby={describedBy}
                  rows={4}
                  className="font-mono text-xs"
                  placeholder='[{"type": "service_account", "project_id": "gcp-prod-1", ...}]'
                  value={rawJsonPaste}
                  onChange={(e) => setRawJsonPaste(e.target.value)}
                />
              )}
            </Field>
            <div className="flex justify-end -mt-2">
              <Button size="sm" variant="secondary" onClick={handleAddRawJson} disabled={!rawJsonPaste.trim()}>
                Add pasted JSON
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Client" error={clients.error ?? undefined} hint="Optional. Leave empty for internal keys.">
                {({ id, describedBy }) => (
                  <Select
                    id={id}
                    aria-describedby={describedBy}
                    value={selectedClientId}
                    onChange={(e) => setSelectedClientId(e.target.value)}
                  >
                    <option value="">Internal</option>
                    {clients.data.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Re-scan interval">
                {({ id }) => (
                  <Select id={id} value={defaultInterval} onChange={(e) => setDefaultInterval(e.target.value)}>
                    {SCAN_INTERVALS.map((i) => (
                      <option key={i.value} value={i.value}>
                        {i.value === '1h' ? `${i.label} (recommended)` : i.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
          </div>
        )}

        {/* TAB 3: Server-side gcloud session */}
        {activeTab === 'gcp-local' && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3 rounded-lg border border-line bg-surface-2/40 p-3 sm:p-4">
              <div className="min-w-0">
                <p className="text-sm font-medium text-fg">Google Cloud session</p>
                <p className="text-xs font-mono text-fg-muted mt-0.5 break-all">
                  {gcpAccount || 'Server-side gcloud CLI session'}
                </p>
                <p className="text-xs text-fg-subtle mt-2">
                  Discovers Compute Engine VMs, Cloud Storage buckets and GKE clusters with the server&apos;s gcloud
                  credentials. No exported keys needed.
                </p>
              </div>
              <IconButton
                icon={RefreshCw}
                label="Reload projects"
                variant="secondary"
                onClick={loadGcpProjects}
                disabled={isLoadingGcp}
                className={isLoadingGcp ? '[&>svg]:animate-spin' : undefined}
              />
            </div>

            {gcpSyncResult && <Alert tone="success">{gcpSyncResult}</Alert>}

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <Checkbox
                label={`Projects (${selectedGcpProjects.length} of ${gcpProjects.length})`}
                checked={allGcpSelected}
                indeterminate={selectedGcpProjects.length > 0 && !allGcpSelected}
                disabled={gcpProjects.length === 0}
                onChange={() => {
                  if (allGcpSelected) setSelectedGcpProjects([]);
                  else setSelectedGcpProjects(gcpProjects.map((p) => p.projectId));
                }}
              />
              <div className="relative w-full sm:w-60">
                <Search
                  className="w-4 h-4 text-fg-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden
                />
                <Input
                  type="search"
                  aria-label="Filter projects"
                  value={gcpSearchQuery}
                  onChange={(e) => setGcpSearchQuery(e.target.value)}
                  placeholder="Filter projects"
                  className="pl-9"
                />
              </div>
            </div>

            {isLoadingGcp ? (
              <LoadingState label="Loading GCP projects…" />
            ) : gcpProjects.length === 0 ? (
              <EmptyState
                title="No projects returned"
                description="Reload to try again."
                className="rounded-lg border border-dashed border-line py-8"
              />
            ) : visibleGcpProjects.length === 0 ? (
              <EmptyState title="No projects match this filter" className="py-8" />
            ) : (
              <ul className="space-y-1.5">
                {visibleGcpProjects.map((proj) => {
                  const isChecked = selectedGcpProjects.includes(proj.projectId);
                  return (
                    <li key={proj.projectId}>
                      <SelectableRow
                        checked={isChecked}
                        ariaLabel={`Sync ${proj.name}`}
                        onToggle={() => {
                          if (!isChecked) {
                            setSelectedGcpProjects((prev) => [...prev, proj.projectId]);
                          } else {
                            setSelectedGcpProjects((prev) => prev.filter((id) => id !== proj.projectId));
                          }
                        }}
                      >
                        <p className="text-sm text-fg truncate">{proj.name}</p>
                        <p className="text-xs font-mono text-fg-subtle truncate">{proj.projectId}</p>
                      </SelectableRow>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </Modal>

    <ConfirmationModal
      isOpen={!!deleteTarget}
      onClose={() => {
        if (!isDeleting) {
          setDeleteTarget(null);
          setDeleteError(null);
        }
      }}
      onConfirm={handleConfirmDelete}
      title="Delete cloud key"
      message="This permanently deletes the saved cloud credential and stops scheduled re-scans for it."
      itemName={deleteTarget?.name}
      itemTag={deleteTarget?.metadata?.projectId}
      confirmLabel="Delete key"
      isLoading={isDeleting}
      errorMessage={deleteError}
      variant="danger"
    />
    </>
  );
};
