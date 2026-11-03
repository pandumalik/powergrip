import React from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import type { CloudCredential } from '@/types';
import { Badge, IconButton, Select, cn, humanize } from '@/components/ui';
import { providerLabel } from '@/components/inventory/labels';
import type { Tone } from '@/components/ui';

export const SCAN_INTERVALS: Array<{ value: string; label: string }> = [
  { value: '15m', label: 'Every 15 min' },
  { value: '30m', label: 'Every 30 min' },
  { value: '1h', label: 'Every hour' },
  { value: '6h', label: 'Every 6 hours' },
  { value: '12h', label: 'Every 12 hours' },
  { value: '24h', label: 'Every 24 hours' },
  { value: 'OFF', label: 'Off' },
];

interface CredentialRowProps {
  cred: CloudCredential;
  isScanning: boolean;
  lastScanLabel: string;
  canDelete: boolean;
  onIntervalChange: (value: string) => void;
  onToggleActive: () => void;
  onScan: () => void;
  onDelete: () => void;
}

const scanTone = (scanning: boolean, status: CloudCredential['scanStatus']): Tone =>
  scanning ? 'info' : status === 'SUCCESS' ? 'success' : status === 'FAILED' ? 'danger' : 'neutral';

/** One saved cloud credential with its re-scan settings and actions. */
export const CredentialRow: React.FC<CredentialRowProps> = ({
  cred,
  isScanning,
  lastScanLabel,
  canDelete,
  onIntervalChange,
  onToggleActive,
  onScan,
  onDelete,
}) => {
  const summary = cred.lastScanSummary;
  return (
    <li
      className={cn(
        'rounded-lg border border-line p-3 sm:p-4 flex flex-col lg:flex-row lg:items-center gap-3',
        cred.isActive ? 'bg-surface' : 'bg-surface-2/50',
      )}
    >
      {/* Identity */}
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className={cn('text-sm font-medium truncate max-w-full', cred.isActive ? 'text-fg' : 'text-fg-muted')}>
            {cred.name}
          </span>
          <Badge>{providerLabel(cred.provider)}</Badge>
          {cred.client && (
            <Badge tone="info" className="max-w-[12rem] truncate">
              {cred.client.name}
            </Badge>
          )}
          {!cred.isActive && <Badge tone="warning">Paused</Badge>}
        </div>
        <p className="text-xs text-fg-subtle mt-1 truncate">
          <span className="font-mono">{cred.metadata?.projectId || 'No project ID'}</span>
          {cred.metadata?.accountEmail && (
            <span className="font-mono" title={cred.metadata.accountEmail}>
              {' '}
              · {cred.metadata.accountEmail}
            </span>
          )}
        </p>
        <p className="text-xs text-fg-subtle mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <Badge tone={scanTone(isScanning, cred.scanStatus)} dot>
            {isScanning ? 'Scanning…' : `Last scan ${lastScanLabel.toLowerCase()}`}
          </Badge>
          {summary && summary.totalDiscovered !== undefined && (
            <span className="tabular-nums">
              {summary.totalDiscovered} assets · {summary.updatedAssetsCount || 0} changed
            </span>
          )}
        </p>
        {cred.scanStatus === 'FAILED' && cred.lastScanError && (
          <p className="text-xs text-danger mt-1 break-words">{cred.lastScanError}</p>
        )}
      </div>

      {/* Controls */}
      <div className="flex items-center gap-2 shrink-0 flex-wrap">
        <div className="w-40">
          <Select
            aria-label={`Re-scan interval for ${cred.name}`}
            value={cred.autoScanInterval}
            onChange={(e) => onIntervalChange(e.target.value)}
          >
            {SCAN_INTERVALS.map((i) => (
              <option key={i.value} value={i.value}>
                {i.label}
              </option>
            ))}
          </Select>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={cred.isActive}
          aria-label={`Scheduled scanning for ${cred.name}`}
          onClick={onToggleActive}
          className="inline-flex items-center gap-2 h-10 sm:h-9 px-2 rounded-lg text-xs font-medium text-fg-muted hover:bg-surface-2 transition-colors duration-150 cursor-pointer"
        >
          <span
            aria-hidden
            className={cn(
              'relative w-8 h-[18px] rounded-full transition-colors duration-150',
              cred.isActive ? 'bg-primary' : 'bg-surface-3 border border-line-strong',
            )}
          >
            <span
              className={cn(
                'absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-surface shadow-card transition-[left] duration-150',
                cred.isActive ? 'left-[16px]' : 'left-[2px]',
              )}
            />
          </span>
          {cred.isActive ? 'Active' : 'Paused'}
        </button>
        <div className="flex items-center gap-1 ml-auto lg:ml-0">
          <IconButton
            icon={RefreshCw}
            label={`Scan ${cred.name} now`}
            variant="secondary"
            onClick={onScan}
            disabled={isScanning}
            className={isScanning ? '[&>svg]:animate-spin' : undefined}
          />
          {canDelete && <IconButton icon={Trash2} label={`Delete ${cred.name}`} variant="danger-ghost" onClick={onDelete} />}
        </div>
      </div>
    </li>
  );
};
