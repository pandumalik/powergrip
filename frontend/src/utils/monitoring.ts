import type { MonitorServer, MonitorService } from '../services/api/monitoring';

export type ServerHealth = 'healthy' | 'degraded' | 'down' | 'unknown';

/** Down only when every checked service is down; unknown when nothing has been checked. */
export function serverHealth(services: Pick<MonitorService, 'up'>[]): ServerHealth {
  const checked = services.filter((s) => s.up !== null);
  if (checked.length === 0) return 'unknown';
  const down = checked.filter((s) => !s.up).length;
  if (down === 0) return 'healthy';
  return down === checked.length ? 'down' : 'degraded';
}

/** Services that are down or have a warning, with the ones that are down first. */
export function needsAttention(servers: MonitorServer[]): { server: MonitorServer; service: MonitorService }[] {
  return servers
    .flatMap((server) => server.services.map((service) => ({ server, service })))
    .filter(({ service }) => service.up === false || !!service.warning)
    .sort((a, b) => Number(a.service.up) - Number(b.service.up));
}

/** Address as people read it, e.g. "https://10.0.0.5:443/" or "10.0.0.5:5432". */
export function serviceAddress(host: string, s: Pick<MonitorService, 'port' | 'path' | 'https'>): string {
  const authority = `${host.includes(':') ? `[${host}]` : host}:${s.port}`;
  if (s.https) return `https://${authority}${s.path}`;
  return s.path ? `http://${authority}${s.path}` : authority;
}
