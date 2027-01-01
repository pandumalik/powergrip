import type { MonitorServer, MonitorService } from '../services/api/monitoring';

export type ServerHealth = 'healthy' | 'degraded' | 'down' | 'unknown';

export function serverHealth(services: Pick<MonitorService, 'up'>[]): ServerHealth {
  const checked = services.filter((s) => s.up !== null);
  if (checked.length === 0) return 'unknown';
  const down = checked.filter((s) => !s.up).length;
  if (down === 0) return 'healthy';
  return down === checked.length ? 'down' : 'degraded';
}

export function needsAttention(servers: MonitorServer[]): { server: MonitorServer; service: MonitorService }[] {
  return servers
    .flatMap((server) => server.services.map((service) => ({ server, service })))
    .filter(({ service }) => service.up === false || !!service.warning)
    .sort((a, b) => Number(a.service.up) - Number(b.service.up));
}

export function serviceAddress(host: string, s: Pick<MonitorService, 'port' | 'path' | 'https'>): string {
  const authority = `${host.includes(':') ? `[${host}]` : host}:${s.port}`;
  if (s.https) return `https://${authority}${s.path}`;
  return s.path ? `http://${authority}${s.path}` : authority;
}
