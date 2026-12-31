import type { ReScanSummaryResult } from '@/types';

type ScanCounts = Pick<
  ReScanSummaryResult,
  'totalDiscovered' | 'newAssetsCount' | 'updatedAssetsCount' | 'decommissionedAssetsCount'
>;

/** What cloud scans found. A scan never adds assets by itself, so new ones are named as still to import. */
export function describeScan(results: ScanCounts[]): { text: string; newCount: number } {
  if (results.length === 0) {
    return { text: 'Nothing was scanned. Check in Cloud keys that a key is active and has no error.', newCount: 0 };
  }
  const sum = (key: keyof ScanCounts) => results.reduce((total, r) => total + r[key], 0);
  const total = sum('totalDiscovered');
  const newCount = sum('newAssetsCount');
  const updated = sum('updatedAssetsCount');
  const missing = sum('decommissionedAssetsCount');
  const parts = [
    newCount > 0 && `${newCount} not in the inventory yet`,
    updated > 0 && `${updated} updated`,
    missing > 0 && `${missing} in the inventory but no longer in the cloud`,
  ].filter(Boolean);
  const found = `Scan finished: ${total} cloud ${total === 1 ? 'asset' : 'assets'} found`;
  return { text: `${found}, ${parts.join(', ') || 'nothing changed'}.`, newCount };
}
