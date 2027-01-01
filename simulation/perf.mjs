import { execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { resolve } from 'node:path';

const [out, ...targets] = process.argv.slice(2);
const builds = targets.map((t) => ({ label: t.slice(0, t.indexOf('=')), bin: resolve(t.slice(t.indexOf('=') + 1)) }));
if (!out || builds.length === 0 || builds.some((b) => !b.label || !existsSync(b.bin))) {
  console.error('Usage: node simulation/perf.mjs <result.json> <label>=<backend binary> [<label>=<backend binary>]');
  process.exit(1);
}

const DB = 'pgperf-postgres';
const PG_PORT = 55433;
const PASSWORD = randomBytes(12).toString('hex');
const JWT_SECRET = randomBytes(32).toString('hex');
const SIZES = {
  small: { clients: 5, employees: 30, projects: 20, servers: 100, grantsPerServer: 3, historyPerServer: 5, auditPerGrant: 5 },
  large: { clients: 50, employees: 200, projects: 300, servers: 2000, grantsPerServer: 10, historyPerServer: 20, auditPerGrant: 5 },
};
const WARMUP = 3;
const MAX_SAMPLES = 40;
const MAX_MS = 5000;
const PARALLEL = 8;

const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const sql = (db, query) => docker(['exec', '-i', DB, 'psql', '-h', '127.0.0.1', '-qAtX', '-v', 'ON_ERROR_STOP=1', '-U', 'pg', '-d', db], query).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check) {
  for (const end = Date.now() + 60_000; Date.now() < end; await sleep(300)) {
    try { if (await check()) return; } catch {}
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const b64 = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
function tokenFor(id) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, prov: 'keycloak', iat: now, exp: now + 3600 })}`;
  return `${body}.${createHmac('sha256', JWT_SECRET).update(body).digest('base64url')}`;
}

const seed = (s) => `
CREATE FUNCTION fixed_id(kind text, n bigint) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5(kind || n)::uuid $$;
INSERT INTO clients (id, code, name, billing_email) SELECT fixed_id('client', g), 'C' || g, 'Client ' || g, 'billing' || g || '@example.test' FROM generate_series(1, ${s.clients}) g;
INSERT INTO contracts (client_id, contract_number, title, contract_type, start_date, end_date, sla_level, status, value)
  SELECT fixed_id('client', g), 'CT' || g, 'Contract ' || g, 'MANAGED_SERVICE', '2026-01-01', '2027-12-31', 'GOLD', 'ACTIVE', 1000 FROM generate_series(1, ${s.clients}) g;
INSERT INTO employees (id, employee_number, first_name, last_name, email, job_title, hierarchy_path, metadata)
  SELECT fixed_id('employee', g), 'E' || g, 'First' || g, 'Last' || g, 'person' || g || '@example.test', 'Engineer', ('E' || g)::ltree,
    jsonb_build_object('role', CASE WHEN g = 1 THEN 'Admin' ELSE 'Employee' END) FROM generate_series(1, ${s.employees}) g;
INSERT INTO projects (id, client_id, project_manager_id, code, name)
  SELECT fixed_id('project', g), fixed_id('client', g % ${s.clients} + 1), fixed_id('employee', g % ${s.employees} + 1), 'P' || g, 'Project ' || g FROM generate_series(1, ${s.projects}) g;
INSERT INTO inventories (id, asset_tag, name, region, asset_scope, project_id, client_id, primary_ip, specs, created_at)
  SELECT fixed_id('server', g), 'T' || g, 'server-' || g, 'asia-southeast2', 'CLIENT', fixed_id('project', g % ${s.projects} + 1),
    fixed_id('client', (g % ${s.projects} + 1) % ${s.clients} + 1), '10.0.0.1', '{"cpu": 4, "ram": "16GB", "disk": "100GB", "os": "Debian 12"}', now() - g * interval '1 minute'
  FROM generate_series(1, ${s.servers}) g;
INSERT INTO access_grants (employee_id, inventory_id, status, justification, created_at)
  SELECT fixed_id('employee', (i * 7 + g * 13) % ${s.employees} + 1), fixed_id('server', i), 'EXPIRED', 'Scheduled maintenance', now() - (i * 20 + g) * interval '1 minute'
  FROM generate_series(1, ${s.servers}) i, generate_series(1, ${s.grantsPerServer}) g;
INSERT INTO inventory_history (inventory_id, change_type, change_summary, previous_state, new_state, source, created_at)
  SELECT fixed_id('server', i), 'UPDATED', 'RAM changed from 8GB to 16GB', '{"specs": {"cpu": 4, "ram": "8GB"}}', '{"specs": {"cpu": 4, "ram": "16GB"}}', 'MANUAL_EDIT', now() - (i + g * 60) * interval '1 minute'
  FROM generate_series(1, ${s.servers}) i, generate_series(1, ${s.historyPerServer}) g;
INSERT INTO access_audit_logs (grant_id, employee_id, inventory_id, action, metadata, created_at)
  SELECT id, employee_id, inventory_id, 'ACCESS_UPDATED', '{"actorEmail": "person1@example.test"}', now() - (row_number() OVER (ORDER BY id, g)) * interval '1 minute'
  FROM access_grants, generate_series(1, ${s.auditPerGrant}) g;
DROP FUNCTION fixed_id;
VACUUM ANALYZE;`;

async function measure(base, token, method, path, body) {
  const headers = { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }) };
  let bytes = 0;
  const call = async () => {
    const start = performance.now();
    const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body()) });
    bytes = (await res.arrayBuffer()).byteLength;
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status}`);
    return performance.now() - start;
  };
  for (let i = 0; i < WARMUP; i++) await call();
  const times = [];
  for (const end = performance.now() + MAX_MS; times.length < MAX_SAMPLES && performance.now() < end; ) times.push(await call());
  times.sort((a, b) => a - b);

  let done = 0;
  const start = performance.now();
  const end = start + MAX_MS / 2;
  await Promise.all(Array.from({ length: PARALLEL }, async () => { while (performance.now() < end) { await call(); done++; } }));
  const at = (q) => times[Math.min(times.length - 1, Math.floor(times.length * q))];
  return { samples: times.length, medianMs: at(0.5), p95Ms: at(0.95), bytes, perSecond: (done * 1000) / (performance.now() - start) };
}

async function run({ label, bin }, size, port) {
  const db = `perf_${label.replace(/\W/g, '_')}_${size}_${port}`.toLowerCase();
  sql('postgres', `CREATE DATABASE ${db}`);
  const log = [];
  const child = spawn(bin, {
    cwd: import.meta.dirname,
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOST: '127.0.0.1', PORT: port, JWT_SECRET,
      DATABASE_URL: `postgresql://pg:${PASSWORD}@127.0.0.1:${PG_PORT}/${db}`,
      CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString('base64'), TIMEBOT_TELEGRAM_TOKEN: '', RUST_LOG: 'warn',
    },
  });
  child.stdout.on('data', (d) => log.push(d));
  child.stderr.on('data', (d) => log.push(d));
  const root = `http://127.0.0.1:${port}`;
  try {
    await until(`${label} to start`, async () => (await fetch(`${root}/health`)).ok);
    sql(db, seed(SIZES[size]));
    const id = (kind, n) => sql(db, `SELECT md5('${kind}${n}')::uuid`);
    const admin = tokenFor(id('employee', 1));
    const employee = tokenFor(id('employee', 2));
    const server = id('server', 1);
    const api = `${root}/api/v1`;
    let n = 0;
    const cases = [
      ['Health check (control, not optimized)', root, admin, 'GET', '/health'],
      ['Inventory list', api, admin, 'GET', '/inventories'],
      ['Inventory list, as Employee', api, employee, 'GET', '/inventories'],
      ['One server', api, admin, 'GET', `/inventories/${server}`],
      ['Recent changes', api, admin, 'GET', '/inventories/history/recent'],
      ['Project list', api, admin, 'GET', '/projects'],
      ['Client list', api, admin, 'GET', '/clients'],
      ['Employee list', api, admin, 'GET', '/employees'],
      ['Access list', api, admin, 'GET', '/accesses'],
      ['Audit log', api, admin, 'GET', '/accesses/audit-logs'],
      ['Write: add a server', api, admin, 'POST', '/inventories', () => ({ name: `new-${n++}`, assetScope: 'INTERNAL', provider: 'GCP', region: 'x' })],
      ['Write: request access', api, employee, 'POST', '/accesses/request', () => ({ inventoryId: server, justification: 'Performance test' })],
    ];
    const results = {};
    for (const [name, base, token, method, path, body] of cases) {
      results[name] = await measure(base, token, method, path, body);
      const r = results[name];
      console.log(`${label.padEnd(9)} ${size.padEnd(6)} ${name.padEnd(38)} ${r.medianMs.toFixed(1).padStart(8)} ms  p95 ${r.p95Ms.toFixed(1).padStart(8)}  ${(r.bytes / 1024).toFixed(1).padStart(9)} KB  ${r.perSecond.toFixed(1).padStart(8)}/s`);
    }
    return results;
  } catch (e) {
    throw new Error(`${e.message}\n${log.join('').slice(-2000)}`);
  } finally {
    const closed = new Promise((r) => child.once('close', r));
    child.kill();
    await closed;
    sql('postgres', `DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  }
}

const cleanUp = () => { try { docker(['rm', '-fv', DB]); } catch {} };
cleanUp();
process.on('exit', cleanUp);
process.on('SIGINT', () => process.exit(130));
docker(['run', '-d', '--name', DB, '-p', `127.0.0.1:${PG_PORT}:5432`, '-e', 'POSTGRES_USER=pg', '-e', `POSTGRES_PASSWORD=${PASSWORD}`, '--tmpfs', '/var/lib/postgresql/data', 'postgres:17-alpine']);
await until('Postgres', () => sql('postgres', 'SELECT 1') === '1');

const report = {
  ranAt: new Date().toISOString(),
  machine: { cpu: cpus()[0].model.trim(), threads: cpus().length, memoryGB: Math.round(totalmem() / 2 ** 30), node: process.version },
  sizes: SIZES, maxSamples: MAX_SAMPLES, parallel: PARALLEL, results: {},
};
let port = 54010;
for (const size of Object.keys(SIZES)) {
  for (const build of builds) (report.results[build.label] ??= {})[size] = await run(build, size, port++);
}
writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
console.log(`Saved ${out}`);
