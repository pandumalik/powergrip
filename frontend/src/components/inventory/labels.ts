import { humanize } from '@/components/ui';

const PROVIDER_LABELS: Record<string, string> = {
  GCP: 'GCP',
  AWS: 'AWS',
  AZURE: 'Azure',
  ALI_CLOUD: 'Alibaba Cloud',
  DIGITAL_OCEAN: 'DigitalOcean',
  ON_PREMISE: 'On-premise',
};

export const providerLabel = (provider: string | null | undefined): string =>
  (provider && PROVIDER_LABELS[provider]) || humanize(provider);

const TYPE_LABELS: Record<string, string> = {
  VPN_GATEWAY: 'VPN gateway',
};

export const assetTypeLabel = (type: string | null | undefined): string =>
  (type && TYPE_LABELS[type]) || humanize(type);

export function publicIp(specs: Record<string, unknown> | undefined): string | undefined {
  const ip = specs?.public_ip ?? specs?.nat_ip;
  return typeof ip === 'string' && ip ? ip : undefined;
}
