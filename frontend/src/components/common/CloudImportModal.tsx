import React, { useState, useEffect } from 'react';
import { useOnDemand } from '@/hooks/useOnDemand';
import { api, errorMessage, isAbortError } from '@/services/api';
import type { BulkImportItem, DiscoveredResource } from '@/services/api';
import { AssetScope, CloudProvider, CloudCredential } from '@/types';
import { Cloud, Upload, ArrowRight, ArrowLeft, KeyRound } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Field,
  LoadingState,
  Modal,
  Select,
  Textarea,
  cn,
  humanize,
} from '@/components/ui';
import { assetTypeLabel, providerLabel } from '@/components/inventory/labels';
import { FileDropZone, FilterChips, SegmentedControl, SelectableRow, WarningList } from '@/components/inventory/importParts';

type DiscoveredAsset = DiscoveredResource & { sourceCredentialName?: string };

type KeyBlob = Record<string, unknown>;

interface UploadedKey {
  name: string;
  blob: KeyBlob;
  provider: CloudProvider;
}

const isKeyBlob = (v: unknown): v is KeyBlob => typeof v === 'object' && v !== null && !Array.isArray(v);

interface CloudImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportComplete: () => void;
}

export const CloudImportModal: React.FC<CloudImportModalProps> = ({
  isOpen,
  onClose,
  onImportComplete,
}) => {
  const clients = useOnDemand('clients', api.getClients, isOpen);
  const [step, setStep] = useState<1 | 2>(1);
  const [sourceMode, setSourceMode] = useState<'saved' | 'upload'>('saved');

  // Saved credentials selection
  const [savedCredentials, setSavedCredentials] = useState<CloudCredential[]>([]);
  const [selectedCredIds, setSelectedCredIds] = useState<string[]>([]);
  const [isLoadingCreds, setIsLoadingCreds] = useState(false);

  // Manual upload state
  const [provider, setProvider] = useState<CloudProvider>('GCP');
  const [saKeyJson, setSaKeyJson] = useState('');
  const [fileNames, setFileNames] = useState<string[]>([]);
  const [uploadedBlobs, setUploadedBlobs] = useState<UploadedKey[]>([]);
  const [saveUploadedKeysToVault, setSaveUploadedKeysToVault] = useState(true);

  // Discovery progress
  const [isScanning, setIsScanning] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  // Non-fatal notes from discovery (backend warnings, per-account failures, empty results)
  const [warnings, setWarnings] = useState<string[]>([]);

  // Discovery Results
  const [discoveryResult, setDiscoveryResult] = useState<{
    projectIds: string[];
    discoveredCount: number;
    duplicateCount: number;
    resources: DiscoveredAsset[];
  } | null>(null);

  // Selection & Assignment
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [assetScope, setAssetScope] = useState<AssetScope>('CLIENT');
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [filterType, setFilterType] = useState<string>('ALL');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetState = () => {
    setStep(1);
    setSourceMode('saved');
    setProvider('GCP');
    setSaKeyJson('');
    setFileNames([]);
    setUploadedBlobs([]);
    setSaveUploadedKeysToVault(true);
    setIsScanning(false);
    setErrorMsg('');
    setWarnings([]);
    setDiscoveryResult(null);
    setSelectedIds([]);
    setAssetScope('CLIENT');
    setSelectedClientId('');
    setFilterType('ALL');
    setIsSubmitting(false);
  };

  useEffect(() => {
    if (isOpen) {
      const controller = new AbortController();
      setIsLoadingCreds(true);
      api
        .getCloudCredentials(controller.signal)
        .then((creds) => {
          if (controller.signal.aborted) return;
          setSavedCredentials(creds);
          if (creds.length > 0) {
            setSourceMode('saved');
            setSelectedCredIds([creds[0].id]);
          } else {
            setSourceMode('upload');
          }
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted || isAbortError(err)) return;
          setSavedCredentials([]);
          setSourceMode('upload');
          setErrorMsg(errorMessage(err, 'Failed to load saved cloud credentials'));
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsLoadingCreds(false);
        });
      return () => controller.abort();
    }
    resetState();
    return undefined;
  }, [isOpen]);

  if (!isOpen) return null;

  const handleClose = () => {
    resetState();
    onClose();
  };

  // Handle Multi-file Upload
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (fileList.length === 0) return;

    setErrorMsg('');
    const newBlobs: typeof uploadedBlobs = [];
    const validNames: string[] = [];
    const failedNames: string[] = [];
    let singleRawContent = '';
    let processed = 0;

    const finalize = () => {
      processed += 1;
      if (processed === fileList.length) {
        if (newBlobs.length > 0) {
          setUploadedBlobs(newBlobs);
          setFileNames(validNames);
          if (newBlobs.length === 1) {
            setSaKeyJson(singleRawContent);
          }
        }
        if (failedNames.length > 0) {
          setErrorMsg(`Invalid JSON file(s): ${failedNames.join(', ')}`);
        }
      }
    };

    fileList.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        const content = event.target?.result as string;
        try {
          const parsed: unknown = JSON.parse(content);
          if (!isKeyBlob(parsed)) throw new Error('not an object');
          let detProv: CloudProvider = provider;
          if (parsed.type === 'service_account' || parsed.private_key_id) detProv = 'GCP';
          else if (parsed.aws_access_key_id || parsed.access_key_id) detProv = 'AWS';

          newBlobs.push({ name: file.name, blob: parsed, provider: detProv });
          validNames.push(file.name);
          if (fileList.length === 1) singleRawContent = content;
        } catch {
          failedNames.push(file.name);
        } finally {
          finalize();
        }
      };
      reader.onerror = () => {
        failedNames.push(file.name);
        finalize();
      };
      reader.readAsText(file);
    });
  };

  // Toggle selection for saved credentials
  const toggleCredSelection = (id: string) => {
    setSelectedCredIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id],
    );
  };

  // Run Multi-Account Discovery
  const handleDiscover = async () => {
    setIsScanning(true);
    setErrorMsg('');
    setWarnings([]);
    const collectedWarnings: string[] = [];

    try {
      const allDiscoveredResources: DiscoveredAsset[] = [];
      const projectIds: string[] = [];
      let totalDuplicates = 0;

      if (sourceMode === 'saved') {
        if (selectedCredIds.length === 0) {
          setErrorMsg('Please select at least 1 saved Service Account to scan.');
          setIsScanning(false);
          return;
        }

        const credsToScan = savedCredentials.filter((c) => selectedCredIds.includes(c.id));
        const scanErrors: string[] = [];

        for (const cred of credsToScan) {
          try {
            const res = await api.discoverCloudAssets(cred.provider, undefined, cred.id);
            (res.warnings || []).forEach((w) => collectedWarnings.push(`${cred.name}: ${w}`));
            if (res.projectId && !projectIds.includes(res.projectId)) projectIds.push(res.projectId);
            totalDuplicates += res.duplicateCount || 0;

            const tagged = (res.resources || []).map((r) => ({
              ...r,
              sourceCredentialName: cred.name,
            }));
            allDiscoveredResources.push(...tagged);
          } catch (scanErr) {
            scanErrors.push(`${cred.name}: ${errorMessage(scanErr, 'Discovery failed')}`);
          }
        }

        if (allDiscoveredResources.length === 0 && scanErrors.length > 0) {
          throw new Error(scanErrors.join(' | '));
        }
        collectedWarnings.push(...scanErrors);
      } else {
        // Upload Mode
        let blobsToScan = uploadedBlobs;
        if (blobsToScan.length === 0 && saKeyJson.trim()) {
          try {
            const parsed: unknown = JSON.parse(saKeyJson);
            if (!isKeyBlob(parsed)) throw new Error('not an object');
            blobsToScan = [{ name: 'manual-sa-key.json', blob: parsed, provider }];
          } catch {
            setErrorMsg('Invalid Credentials JSON format. Please verify JSON syntax.');
            setIsScanning(false);
            return;
          }
        }

        if (blobsToScan.length === 0) {
          setErrorMsg('Please upload or paste at least 1 Service Account Key JSON.');
          setIsScanning(false);
          return;
        }

        // Optionally save the keys
        if (saveUploadedKeysToVault) {
          try {
            await api.batchImportCloudCredentials(
              blobsToScan.map((b) => ({
                name: b.name,
                provider: b.provider,
                keyBlob: b.blob,
                clientId: selectedClientId || undefined,
              })),
            );
          } catch (saveErr) {
            collectedWarnings.push(`Keys were not saved: ${errorMessage(saveErr, 'save failed')}`);
          }
        }

        const scanErrors: string[] = [];
        for (const item of blobsToScan) {
          try {
            const res = await api.discoverCloudAssets(item.provider, item.blob);
            (res.warnings || []).forEach((w) => collectedWarnings.push(`${item.name}: ${w}`));
            if (res.projectId && !projectIds.includes(res.projectId)) projectIds.push(res.projectId);
            totalDuplicates += res.duplicateCount || 0;

            const tagged = (res.resources || []).map((r) => ({
              ...r,
              sourceCredentialName: item.name,
            }));
            allDiscoveredResources.push(...tagged);
          } catch (scanErr) {
            scanErrors.push(`${item.name}: ${errorMessage(scanErr, 'Discovery failed')}`);
          }
        }

        if (allDiscoveredResources.length === 0 && scanErrors.length > 0) {
          throw new Error(scanErrors.join(' | '));
        }
        collectedWarnings.push(...scanErrors);
      }

      if (allDiscoveredResources.length === 0) {
        // Discovery succeeded but found nothing: stay on step 1 and explain.
        setWarnings([
          'Discovery completed but found no cloud resources (Compute VMs, Cloud SQL, GKE) in the scanned accounts.',
          ...collectedWarnings,
        ]);
        return;
      }
      setWarnings(collectedWarnings);

      setDiscoveryResult({
        projectIds,
        discoveredCount: allDiscoveredResources.length,
        duplicateCount: totalDuplicates,
        resources: allDiscoveredResources,
      });

      // Default select non-duplicates
      const nonDuplicates = allDiscoveredResources.filter((r) => !r.isDuplicate).map((r) => r.candidateId);
      setSelectedIds(nonDuplicates);

      setStep(2);
    } catch (err) {
      setWarnings(collectedWarnings);
      setErrorMsg(errorMessage(err, 'Failed to authenticate and discover cloud resources.'));
    } finally {
      setIsScanning(false);
    }
  };

  // Toggle selection for an item
  const toggleSelect = (id: string, isDuplicate: boolean) => {
    if (isDuplicate) return;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id],
    );
  };

  // Toggle all available non-duplicates
  const toggleSelectAll = () => {
    if (!discoveryResult) return;
    const nonDuplicates = discoveryResult.resources
      .filter((r) => !r.isDuplicate && (filterType === 'ALL' || r.assetType === filterType))
      .map((r) => r.candidateId);

    const allSelected = nonDuplicates.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !nonDuplicates.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...nonDuplicates])));
    }
  };

  // Submit Bulk Import
  const needsClient = assetScope === 'CLIENT' && !selectedClientId;

  const handleImportSubmit = async () => {
    if (!discoveryResult) return;
    if (assetScope === 'CLIENT' && !selectedClientId) {
      setErrorMsg('Select a client owner for client-scoped assets.');
      return;
    }
    const itemsToImport: BulkImportItem[] = discoveryResult.resources
      .filter((r) => selectedIds.includes(r.candidateId))
      .map((r) => ({
        name: r.name,
        assetTag: r.assetTag,
        assetScope,
        assetType: r.assetType,
        provider: r.provider,
        region: r.region,
        primaryIp: r.primaryIp,
        clientId: assetScope === 'CLIENT' ? selectedClientId : undefined,
        specs: r.specs,
        cloudMetadata: r.cloudMetadata,
        tags: [r.provider, 'Auto-Imported', r.sourceCredentialName || 'Cloud'],
      }));

    if (itemsToImport.length === 0) {
      setErrorMsg('Please select at least 1 resource to import.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');
    try {
      await api.bulkImportInventories({ items: itemsToImport });
      onImportComplete();
      onClose();
    } catch (err) {
      setErrorMsg(errorMessage(err, 'Failed to import inventory assets.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredResources = (discoveryResult?.resources || []).filter(
    (r) => filterType === 'ALL' || r.assetType === filterType,
  );


  const specSummary = (res: DiscoveredAsset): string | null => {
    const s = (res.specs || {}) as Record<string, unknown>;
    const parts: string[] = [];
    if (res.assetType === 'VIRTUAL_MACHINE') {
      if (s.cpu_cores) parts.push(`${s.cpu_cores} vCPU`);
      if (s.ram_gb) parts.push(`${s.ram_gb} GB RAM`);
    } else if (res.assetType === 'DATABASE') {
      if (s.engine) parts.push(String(s.engine));
      if (s.disk_gb) parts.push(`${s.disk_gb} GB`);
    } else if (res.assetType === 'KUBERNETES') {
      if (s.k8s_version) parts.push(String(s.k8s_version));
      if (s.total_nodes) parts.push(`${s.total_nodes} nodes`);
    }
    return parts.length ? parts.join(' · ') : null;
  };

  const availableInView = filteredResources.filter((r) => !r.isDuplicate);
  const allInViewSelected =
    availableInView.length > 0 && availableInView.every((r) => selectedIds.includes(r.candidateId));
  const someInViewSelected = availableInView.some((r) => selectedIds.includes(r.candidateId));
  const allCredsSelected = savedCredentials.length > 0 && selectedCredIds.length === savedCredentials.length;

  const discoverDisabled =
    isScanning ||
    (sourceMode === 'saved' && selectedCredIds.length === 0) ||
    (sourceMode === 'upload' && uploadedBlobs.length === 0 && !saKeyJson.trim());

  const steps = ['Choose accounts', 'Review and import'];

  return (
    <Modal
      open
      onClose={handleClose}
      busy={isScanning || isSubmitting}
      size="xl"
      icon={Cloud}
      title="Import from cloud"
      description={
        step === 1
          ? 'Scan saved cloud keys or upload new ones to discover resources.'
          : 'Choose which discovered resources to add and who owns them.'
      }
      footer={
        step === 1 ? (
          <>
            <Button variant="secondary" onClick={handleClose} disabled={isScanning}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleDiscover} disabled={discoverDisabled} loading={isScanning}>
              {isScanning ? 'Scanning (up to 30 s)…' : 'Scan resources'}
              {!isScanning && <ArrowRight className="w-4 h-4" aria-hidden />}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" icon={ArrowLeft} onClick={() => setStep(1)} disabled={isSubmitting} className="sm:mr-auto">
              Back
            </Button>
            <span className="text-xs text-fg-subtle self-center text-center sm:text-right">
              {needsClient ? 'Select a client to import into · ' : ''}
              <span className="text-fg-muted font-medium tabular-nums">{selectedIds.length}</span> selected
            </span>
            <Button
              variant="primary"
              icon={Cloud}
              onClick={handleImportSubmit}
              disabled={selectedIds.length === 0 || needsClient}
              loading={isSubmitting}
            >
              {isSubmitting ? 'Importing…' : `Import ${selectedIds.length} selected`}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        {/* Step indicator */}
        <ol className="flex items-center gap-2 text-xs" aria-label="Import steps">
          {steps.map((label, i) => {
            const n = i + 1;
            const current = step === n;
            const done = step > n;
            return (
              <li key={label} className="flex items-center gap-2 min-w-0" aria-current={current ? 'step' : undefined}>
                {i > 0 && <span className="w-6 h-px bg-line-strong shrink-0" aria-hidden />}
                <span
                  className={cn(
                    'w-5 h-5 rounded-full inline-flex items-center justify-center font-medium shrink-0 tabular-nums',
                    current ? 'bg-primary text-primary-on' : done ? 'bg-brand-500/15 text-primary-fg' : 'bg-surface-2 text-fg-subtle',
                  )}
                >
                  {n}
                </span>
                <span className={cn('truncate', current ? 'text-fg font-medium' : 'text-fg-subtle')}>{label}</span>
              </li>
            );
          })}
        </ol>

        {errorMsg && <Alert tone="danger">{errorMsg}</Alert>}
        <WarningList warnings={warnings} />

        {/* STEP 1: Select saved keys or upload */}
        {step === 1 && (
          <div className="space-y-4">
            <SegmentedControl
              label="Credential source"
              value={sourceMode}
              onChange={setSourceMode}
              options={[
                { value: 'saved', label: `Saved keys (${isLoadingCreds ? '…' : savedCredentials.length})`, icon: KeyRound },
                { value: 'upload', label: 'Upload keys', icon: Upload },
              ]}
            />

            {sourceMode === 'saved' && (
              <div className="space-y-3">
                {isLoadingCreds ? (
                  <LoadingState label="Loading saved keys…" />
                ) : savedCredentials.length === 0 ? (
                  <EmptyState
                    icon={KeyRound}
                    title="No saved keys"
                    description="Upload a key file to scan and save your first account."
                    action={
                      <Button variant="secondary" icon={Upload} onClick={() => setSourceMode('upload')}>
                        Upload key file
                      </Button>
                    }
                    className="rounded-lg border border-dashed border-line py-8"
                  />
                ) : (
                  <>
                    <Checkbox
                      label={`Accounts to scan (${selectedCredIds.length} of ${savedCredentials.length})`}
                      checked={allCredsSelected}
                      indeterminate={selectedCredIds.length > 0 && !allCredsSelected}
                      onChange={() => {
                        if (allCredsSelected) setSelectedCredIds([]);
                        else setSelectedCredIds(savedCredentials.map((c) => c.id));
                      }}
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {savedCredentials.map((cred) => (
                        <SelectableRow
                          key={cred.id}
                          checked={selectedCredIds.includes(cred.id)}
                          onToggle={() => toggleCredSelection(cred.id)}
                          ariaLabel={`Scan ${cred.name}`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-medium text-fg truncate">{cred.name}</span>
                            <Badge className="shrink-0">{providerLabel(cred.provider)}</Badge>
                          </div>
                          <p className="text-xs text-fg-subtle font-mono truncate mt-0.5">
                            {cred.metadata?.projectId || 'No project ID'}
                          </p>
                          {cred.metadata?.accountEmail && (
                            <p className="text-xs text-fg-subtle font-mono truncate">{cred.metadata.accountEmail}</p>
                          )}
                        </SelectableRow>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {sourceMode === 'upload' && (
              <div className="space-y-4">
                <FileDropZone
                  onChange={handleFileUpload}
                  title="Choose key files"
                  hint={
                    fileNames.length > 0 ? (
                      <span className="font-mono text-fg-muted break-all">{fileNames.join(', ')}</span>
                    ) : (
                      'One or more JSON key files'
                    )
                  }
                />

                <Field label="Or paste credentials JSON">
                  {({ id }) => (
                    <Textarea
                      id={id}
                      rows={4}
                      className="font-mono text-xs"
                      placeholder='{"type": "service_account", "project_id": "my-gcp-project", ...}'
                      value={saKeyJson}
                      onChange={(e) => setSaKeyJson(e.target.value)}
                    />
                  )}
                </Field>

                <Checkbox
                  label="Save these keys for scheduled re-scans"
                  checked={saveUploadedKeysToVault}
                  onChange={(e) => setSaveUploadedKeysToVault(e.target.checked)}
                />
              </div>
            )}
          </div>
        )}

        {/* STEP 2: Review, duplicate validation and assignment */}
        {step === 2 && discoveryResult && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge tone="success">{discoveryResult.discoveredCount} discovered</Badge>
              {discoveryResult.duplicateCount > 0 && (
                <Badge tone="warning">{discoveryResult.duplicateCount} already in inventory</Badge>
              )}
              {discoveryResult.projectIds.length > 0 && <span className="text-fg-subtle">Projects:</span>}
              {discoveryResult.projectIds.map((p) => (
                <Badge key={p} mono className="max-w-full truncate">
                  {p}
                </Badge>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-lg border border-line bg-surface-2/40 p-3 sm:p-4">
              <Field label="Assign to">
                {({ id }) => (
                  <Select id={id} value={assetScope} onChange={(e) => setAssetScope(e.target.value as AssetScope)}>
                    <option value="CLIENT">Client</option>
                    <option value="INTERNAL">Internal</option>
                  </Select>
                )}
              </Field>
              {assetScope === 'CLIENT' && (
                <Field label="Client owner" required error={clients.error ?? (needsClient ? 'Required for client assets' : undefined)}>
                  {({ id, describedBy, invalid }) => (
                    <Select
                      id={id}
                      aria-describedby={describedBy}
                      aria-invalid={invalid}
                      value={selectedClientId}
                      onChange={(e) => setSelectedClientId(e.target.value)}
                    >
                      <option value="">Select a client…</option>
                      {clients.data.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.code})
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <FilterChips
                label="Filter by type"
                value={filterType}
                onChange={setFilterType}
                options={['ALL', 'VIRTUAL_MACHINE', 'DATABASE', 'KUBERNETES'].map((t) => ({
                  value: t,
                  label: t === 'ALL' ? 'All' : humanize(t),
                }))}
              />
              <Checkbox
                label="Select all available"
                checked={allInViewSelected}
                indeterminate={someInViewSelected && !allInViewSelected}
                disabled={availableInView.length === 0}
                onChange={toggleSelectAll}
                className="shrink-0"
              />
            </div>

            {filteredResources.length === 0 ? (
              <EmptyState title="No resources of this type" className="py-8" />
            ) : (
              <ul className="space-y-2">
                {filteredResources.map((res) => {
                  const specs = specSummary(res);
                  return (
                    <li key={res.candidateId}>
                      <SelectableRow
                        checked={selectedIds.includes(res.candidateId)}
                        disabled={res.isDuplicate}
                        onToggle={() => toggleSelect(res.candidateId, res.isDuplicate)}
                        ariaLabel={`Import ${res.name}`}
                      >
                        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_auto] gap-x-4 gap-y-1 md:items-center">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-fg truncate">{res.name}</p>
                            <p className="text-xs text-fg-subtle truncate">
                              <span className="font-mono">{res.assetTag}</span>
                              {res.sourceCredentialName && <span> · {res.sourceCredentialName}</span>}
                            </p>
                          </div>
                          <div className="min-w-0 text-xs text-fg-muted">
                            <span>{assetTypeLabel(res.assetType)}</span>
                            {specs && <span className="text-fg-subtle"> · {specs}</span>}
                          </div>
                          <div className="min-w-0 text-xs">
                            <span className="font-mono text-fg-muted">{res.primaryIp || '—'}</span>
                            <span className="text-fg-subtle">
                              {' '}
                              · {res.region}
                              {res.zone ? ` (${res.zone})` : ''}
                            </span>
                          </div>
                          <div className="md:text-right pt-1 md:pt-0 min-w-0">
                            {res.isDuplicate ? (
                              <Badge tone="warning" title={res.duplicateReason} className="max-w-full truncate">
                                {res.duplicateReason || `Already imported (${res.existingAssetTag})`}
                              </Badge>
                            ) : (
                              <Badge tone="success" dot>
                                Ready
                              </Badge>
                            )}
                          </div>
                        </div>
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
  );
};
