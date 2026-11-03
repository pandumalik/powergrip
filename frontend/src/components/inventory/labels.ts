import { humanize } from '@/components/ui';

const PROVIDER_LABELS: Record<string, string> = {
  GCP: 'GCP',
  AWS: 'AWS',
  AZURE: 'Azure',
  ALI_CLOUD: 'Alibaba Cloud',
  DIGITAL_OCEAN: 'DigitalOcean',
  ON_PREMISE: 'On-premise',
};

/** Display name for a cloud provider enum (acronyms stay upper case). */
export const providerLabel = (provider: string | null | undefined): string =>
  (provider && PROVIDER_LABELS[provider]) || humanize(provider);

const TYPE_LABELS: Record<string, string> = {
  VPN_GATEWAY: 'VPN gateway',
};

/** Display name for an asset type enum. */
export const assetTypeLabel = (type: string | null | undefined): string =>
  (type && TYPE_LABELS[type]) || humanize(type);
