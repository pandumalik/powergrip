// Runs PowerGrip against a real, throwaway Keycloak + OpenLDAP + Postgres and writes RESULTS.md.
//   cd backend && cargo build && cd .. && node simulation/run.mjs [--keep]
// Needs Docker. Uses its own containers and ports, never the dev stack. --keep leaves it running to click through.
import { execFileSync, spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const KEEP = process.argv.includes('--keep');
const BIN = ['.exe', ''].map((ext) => join(ROOT, 'backend/target/debug/powergrip-backend' + ext)).find(existsSync);
if (!BIN) throw new Error('Build the backend first: cd backend && cargo build');

const KC = 'http://127.0.0.1:58080';
const PG_PORT = 55432;
const PASSWORD = 'Simulation-only-1!';
const SECRET = 'simulation-only-secret';
const NAMES = { net: 'pgsim-net', db: 'pgsim-postgres', kc: 'pgsim-keycloak', ldap: 'pgsim-ldap' };
const REDIRECT = 'http://localhost:5173/';

const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, seconds = 180) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1000)) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {
      /* not ready yet */
    }
  }
  throw new Error(`Timed out waiting for ${what}`);
};
const backends = [];
function cleanUp() {
  for (const child of backends) child.kill();
  for (const name of [NAMES.db, NAMES.kc, NAMES.ldap]) try { docker(['rm', '-fv', name]); } catch { /* absent */ }
  try { docker(['network', 'rm', NAMES.net]); } catch { /* absent */ }
}

// --- Keycloak and database helpers -------------------------------------------------------------
async function http(method, url, { json, form, token } = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...(json && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
    body: json ? JSON.stringify(json) : form ? new URLSearchParams(form) : undefined,
  });
  const text = await res.text();
  let body = text;
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body };
}
let adminToken = { at: 0 };
async function kcAdmin(method, path, json) {
  if (Date.now() - adminToken.at > 30_000) { // tokens live for 60 s
    const { body } = await http('POST', `${KC}/realms/master/protocol/openid-connect/token`, {
      form: { client_id: 'admin-cli', grant_type: 'password', username: 'admin', password: PASSWORD },
    });
    adminToken = { at: Date.now(), value: body.access_token };
  }
  const res = await http(method, `${KC}/admin${path}`, { json, token: adminToken.value });
  if (res.status >= 400) throw new Error(`Keycloak ${method} ${path}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}
const user = (username, first, last, attributes = {}, extra = {}) => ({
  username, email: `${username}@company.test`, emailVerified: true, firstName: first, lastName: last, enabled: true,
  attributes: Object.fromEntries(Object.entries(attributes).map(([k, v]) => [k, [v]])),
  credentials: [{ type: 'password', value: PASSWORD }], ...extra,
});
const createRealm = (realm, users) =>
  kcAdmin('POST', '/realms', {
    realm, enabled: true, sslRequired: 'none',
    roles: { realm: ['Admin', 'Manager', 'Employee'].map((name) => ({ name })) },
    clients: [
      { clientId: 'powergrip-frontend', publicClient: true, standardFlowEnabled: true, directAccessGrantsEnabled: true,
        redirectUris: ['http://localhost:5173/*'], attributes: { 'pkce.code.challenge.method': 'S256' } },
      { clientId: 'powergrip-sync', secret: SECRET, publicClient: false, serviceAccountsEnabled: true,
        standardFlowEnabled: false, directAccessGrantsEnabled: false },
    ],
    users: [
      { username: 'service-account-powergrip-sync', enabled: true, serviceAccountClientId: 'powergrip-sync',
        clientRoles: { 'realm-management': ['view-users'] } },
      ...users,
    ],
  });
async function allowCustomAttributes(realm) {
  const profile = await kcAdmin('GET', `/realms/${realm}/users/profile`);
  await kcAdmin('PUT', `/realms/${realm}/users/profile`, { ...profile, unmanagedAttributePolicy: 'ADMIN_EDIT' });
}
async function editUser(realm, username, change) {
  const [found] = await kcAdmin('GET', `/realms/${realm}/users?username=${username}&exact=true&briefRepresentation=false`);
  await kcAdmin('PUT', `/realms/${realm}/users/${found.id}`, change(found));
}
const sql = (db, query) => docker(['exec', '-i', NAMES.db, 'psql', '-qAtX', '-v', 'ON_ERROR_STOP=1', '-U', 'pg', '-d', db], query).trim();

// --- One PowerGrip per scenario ----------------------------------------------------------------
async function startPowerGrip(realm, port, db) {
  sql('postgres', `CREATE DATABASE ${db}`);
  docker(['exec', NAMES.db, 'psql', '-qX', '-v', 'ON_ERROR_STOP=1', '-U', 'pg', '-d', db, '-f', '/init/01-init.sql']);
  const log = [];
  const child = spawn(BIN, {
    cwd: HERE, // no .env here, so nothing from the dev setup leaks in
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOST: '127.0.0.1', PORT: port,
      DATABASE_URL: `postgresql://pg:${PASSWORD}@127.0.0.1:${PG_PORT}/${db}`,
      JWT_SECRET: randomBytes(32).toString('hex'), CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      CORS_ORIGINS: 'http://localhost:5173', KEYCLOAK_URL: KC, KEYCLOAK_PUBLIC_URL: KC, KEYCLOAK_REALM: realm,
      KEYCLOAK_CLIENT_ID: 'powergrip-frontend', KEYCLOAK_SYNC_CLIENT_ID: 'powergrip-sync',
      KEYCLOAK_SYNC_CLIENT_SECRET: SECRET, TIMEBOT_TELEGRAM_TOKEN: '', RUST_LOG: 'powergrip_backend=info',
    },
  });
  backends.push(child);
  child.stdout.on('data', (d) => log.push(d));
  child.stderr.on('data', (d) => log.push(d));
  const base = `http://127.0.0.1:${port}/api/v1`;
  let token;
  const api = (method, path, json) => http(method, base + path, { json, token });
  const pg = {
    db, api,
    login: (name, password = PASSWORD) => http('POST', `${base}/auth/login`, { json: { email: `${name}@company.test`, password } }),
    sync: async () => (await api('POST', '/employees/directory-sync')).body.report,
    people: async () => [...(await api('GET', '/employees')).body, ...(await api('GET', '/employees?archived=true')).body],
    find: async (name) => (await pg.people()).find((e) => e.email === `${name}@company.test`),
    /** { person: manager } by username. */
    managers: async () => {
      const people = await pg.people();
      const name = new Map(people.map((e) => [e.id, e.email.split('@')[0]]));
      return Object.fromEntries(people.map((e) => [name.get(e.id), name.get(e.managerId) ?? null]).sort());
    },
  };
  try {
    // The first sync runs by itself at startup and creates the Admin's employee record.
    await until(`first sync of ${realm}`, () => sql(db, "SELECT to_regclass('directory_sync') IS NOT NULL") === 't' &&
      sql(db, 'SELECT count(*) FROM directory_sync') === '1');
  } catch (e) {
    throw new Error(`${e.message}\n${log.join('').slice(-3000)}`);
  }
  const login = await pg.login('admin');
  token = login.body.token;
  pg.adminLogin = login;
  pg.first = (await api('GET', '/employees/directory-sync')).body.report;
  return pg;
}

// --- Results -----------------------------------------------------------------------------------
const scenarios = [];
function scenario(title, setup) {
  const s = { title, setup, checks: [], notes: [] };
  scenarios.push(s);
  s.check = (name, actual, expected = true) => {
    const pass = JSON.stringify(actual) === JSON.stringify(expected);
    s.checks.push({ name, pass, ...(!pass && { actual, expected }) });
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${pass ? '' : `\n      got ${JSON.stringify(actual)}`}`);
  };
  s.tree = (label, managers) => {
    const lines = [];
    const walk = (parent, depth) => {
      for (const [name, manager] of Object.entries(managers)) {
        if (manager === parent) { lines.push('  '.repeat(depth) + name); walk(name, depth + 1); }
      }
    };
    walk(null, 0);
    s.notes.push(`${label}\n\n\`\`\`text\n${lines.join('\n')}\n\`\`\``);
  };
  s.report = (label, report) => s.notes.push(`${label}\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\``);
  return s;
}

// --- Scenario A: LDAP -> Keycloak -> PowerGrip, managers filled in ------------------------------
const BASE = 'dc=company,dc=test';
const dn = (uid) => `uid=${uid},ou=people,${BASE}`;
const LDAP_PEOPLE = [
  // uid, first, last, title, department, manager
  ['sari', 'Sari', 'Wijaya', 'Chief Executive Officer', 'Management', null],
  ['budi', 'Budi', 'Santoso', 'Head of IT', 'IT', 'sari'],
  ['rina', 'Rina', 'Kusuma', 'Head of Finance', 'Finance', 'sari'],
  ['dewi', 'Dewi', 'Lestari', 'SRE Lead', 'IT', 'budi'],
  ['agus', 'Agus', 'Pratama', 'SRE Engineer', 'IT', 'dewi'],
  ['tono', 'Tono', 'Hidayat', 'Accountant', 'Finance', 'rina'],
  ['admin', 'Ayu', 'Admin', 'IT Administrator', 'IT', 'budi'],
];
const ldap = (tool, input, ...args) =>
  docker(['exec', '-i', NAMES.ldap, tool, '-x', '-H', 'ldap://localhost', '-D', `cn=admin,${BASE}`, '-w', PASSWORD, ...args], input);

async function scenarioA() {
  const s = scenario('A. LDAP behind Keycloak, manager field filled in',
    'OpenLDAP holds 7 people whose `manager` is an LDAP DN, as in Active Directory. Keycloak reads LDAP; PowerGrip reads only Keycloak.');
  const realm = 'sim-ldap';
  ldap('ldapadd', [`dn: ou=people,${BASE}\nobjectClass: organizationalUnit\nou: people`,
    ...LDAP_PEOPLE.map(([uid, first, last, title, dept, manager], i) =>
      [`dn: ${dn(uid)}`, 'objectClass: inetOrgPerson', `uid: ${uid}`, `cn: ${first} ${last}`, `givenName: ${first}`, `sn: ${last}`,
        `mail: ${uid}@company.test`, `title: ${title}`, `departmentNumber: ${dept}`, `employeeNumber: E-${100 + i}`,
        `userPassword: ${PASSWORD}`, ...(manager ? [`manager: ${dn(manager)}`] : [])].join('\n'))].join('\n\n') + '\n');
  await createRealm(realm, []);
  const { id: parentId } = await kcAdmin('GET', `/realms/${realm}`);
  const config = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [v]]));
  await kcAdmin('POST', `/realms/${realm}/components`, {
    name: 'ldap', providerId: 'ldap', providerType: 'org.keycloak.storage.UserStorageProvider', parentId,
    config: config({ enabled: 'true', vendor: 'other', editMode: 'READ_ONLY', importEnabled: 'true', connectionUrl: `ldap://${NAMES.ldap}:389`,
      usersDn: `ou=people,${BASE}`, authType: 'simple', bindDn: `cn=admin,${BASE}`, bindCredential: PASSWORD, usernameLDAPAttribute: 'uid',
      rdnLDAPAttribute: 'uid', uuidLDAPAttribute: 'entryUUID', userObjectClasses: 'inetOrgPerson', searchScope: '1', pagination: 'false' }),
  });
  const [provider] = await kcAdmin('GET', `/realms/${realm}/components?type=org.keycloak.storage.UserStorageProvider`);
  const mappers = await kcAdmin('GET', `/realms/${realm}/components?parent=${provider.id}`);
  const firstName = mappers.find((m) => m.name === 'first name');
  firstName.config['ldap.attribute'] = ['givenName'];
  await kcAdmin('PUT', `/realms/${realm}/components/${firstName.id}`, firstName);
  for (const [attribute, from] of [['manager', 'manager'], ['jobTitle', 'title'], ['department', 'departmentNumber'], ['employeeNumber', 'employeeNumber']]) {
    await kcAdmin('POST', `/realms/${realm}/components`, {
      name: attribute, providerId: 'user-attribute-ldap-mapper', providerType: 'org.keycloak.storage.ldap.mappers.LDAPStorageMapper', parentId: provider.id,
      config: config({ 'ldap.attribute': from, 'user.model.attribute': attribute, 'read.only': 'true', 'always.read.value.from.ldap': 'false', 'is.mandatory.in.ldap': 'false' }),
    });
  }
  const ldapToKeycloak = () => kcAdmin('POST', `/realms/${realm}/user-storage/${provider.id}/sync?action=triggerFullSync`);
  await ldapToKeycloak();
  const [admin] = await kcAdmin('GET', `/realms/${realm}/users?username=admin&exact=true`);
  await kcAdmin('POST', `/realms/${realm}/users/${admin.id}/role-mappings/realm`, [await kcAdmin('GET', `/realms/${realm}/roles/Admin`)]);

  const pg = await startPowerGrip(realm, '54001', 'pg_a');
  s.report('First sync', pg.first);
  s.check('All 7 people are imported', pg.first?.created, 7);
  s.check('The whole tree matches LDAP', await pg.managers(), Object.fromEntries(LDAP_PEOPLE.map((p) => [p[0], p[5]]).sort()));
  s.tree('Reporting lines in PowerGrip', await pg.managers());
  const agus = await pg.find('agus');
  s.check('Hierarchy path is computed (sari > budi > dewi > agus)', agus.hierarchyPath, 'E_100.E_101.E_103.E_104');
  s.check('Job title, department and employee number come along', [agus.jobTitle, agus.department?.name, agus.employeeNumber], ['SRE Engineer', 'IT', 'E-104']);
  s.check('Only the CEO is listed without a manager, and nothing needs attention', [pg.first?.noManager?.length, pg.first?.issues], [1, []]);
  s.check('An LDAP user signs in with their LDAP password', [pg.adminLogin.status, pg.adminLogin.body.user?.role], [200, 'Admin']);
  const again = await pg.sync();
  s.check('A second sync changes nothing', [again.created, again.updated, again.unchanged], [0, 0, 7]);
  const edit = await pg.api('PUT', `/employees/${agus.id}`, { managerId: null });
  s.check('A manager that comes from LDAP cannot be edited in PowerGrip', [edit.status, edit.body.message], [400, 'Managed in Keycloak, change it there: managerId.']);

  // Reorganisation: Dewi now leads IT and her former boss Budi reports to her.
  ldap('ldapmodify', `dn: ${dn('dewi')}\nchangetype: modify\nreplace: manager\nmanager: ${dn('sari')}\n\ndn: ${dn('budi')}\nchangetype: modify\nreplace: manager\nmanager: ${dn('dewi')}\n`);
  await ldapToKeycloak();
  const reorg = await pg.sync();
  const after = await pg.managers();
  s.check('Boss and report can swap places in LDAP without a false loop', [after.dewi, after.budi, after.agus, reorg.issues], ['sari', 'dewi', 'dewi', []]);
  s.tree('After the reorganisation in LDAP', after);

  // Someone leaves: disabled in Keycloak. Someone else is deleted from LDAP.
  sql(pg.db, `INSERT INTO inventories (asset_tag, name, region) VALUES ('SIM-1', 'Simulated server', 'x');
    INSERT INTO access_grants (employee_id, inventory_id, status, justification) SELECT e.id, i.id, 'ACTIVE', 'sim' FROM employees e, inventories i WHERE e.email = 'agus@company.test'`);
  const agusLogin = await pg.login('agus');
  await editUser(realm, 'agus', (u) => ({ ...u, enabled: false }));
  ldap('ldapdelete', '', dn('tono'));
  await ldapToKeycloak();
  const leave = await pg.sync();
  s.report('Sync after Agus was disabled and Tono was deleted from LDAP', leave);
  s.check('A disabled account is offboarded and its access is revoked',
    [leave.offboarded, (await pg.find('agus')).employmentStatus, sql(pg.db, 'SELECT status, revocation_reason FROM access_grants')],
    [1, 'TERMINATED', 'REVOKED|Account disabled in Keycloak']);
  const emails = async (path) => (await pg.api('GET', path)).body.map((e) => e.email.split('@')[0]).sort();
  s.check('Offboarded people are listed only in the archive', [await emails('/employees'), await emails('/employees?archived=true')],
    [['admin', 'budi', 'dewi', 'rina', 'sari', 'tono'], ['agus']]);
  const me = await fetch('http://127.0.0.1:54001/api/v1/auth/me', { headers: { authorization: `Bearer ${agusLogin.body.token}` } });
  s.check('A session that was already open stops working', [agusLogin.status, me.status], [200, 403]);
  s.check('A deleted account is reported but not offboarded',
    [(await pg.find('tono')).employmentStatus, leave.issues], ['ACTIVE', ['tono@company.test: no longer in Keycloak. Offboard them here if they left.']]);

  // Deleting: refused while the account is enabled, otherwise moved to the archive.
  const [budi, dewi, tono] = [await pg.find('budi'), await pg.find('dewi'), await pg.find('tono')];
  const refused = await pg.api('DELETE', `/employees/${dewi.id}`);
  s.check('Someone still enabled in Keycloak cannot be deleted', [refused.status, refused.body.message],
    [409, 'dewi@company.test is still enabled in Keycloak, so the next sync would add them back. Disable the account in Keycloak first.']);
  sql(pg.db, `INSERT INTO access_grants (employee_id, inventory_id, status, justification) SELECT '${tono.id}', id, 'ACTIVE', 'sim' FROM inventories;
    INSERT INTO clients (code, name, billing_email) VALUES ('SIM', 'Sim', 'sim@company.test');
    INSERT INTO projects (client_id, code, name, assigned_members) SELECT id, 'SIM-P', 'Sim', '[{"employeeId":"${tono.id}","role":"QA"},{"employeeId":"${budi.id}","role":"PM"}]' FROM clients`);
  const deleted = [(await pg.api('DELETE', `/employees/${agus.id}`)).status, (await pg.api('DELETE', `/employees/${tono.id}`)).status];
  s.check('People with access history can be deleted and disappear from the app',
    [deleted, await pg.find('agus') ?? null, await pg.find('tono') ?? null, sql(pg.db, 'SELECT count(*) FROM access_grants')], [[200, 200], null, null, '0']);
  s.check('The archive keeps the person, the closed access, the project role and who deleted them',
    sql(pg.db, `SELECT data->'employee'->>'email', data->'accessGrants'->0->>'status', data->'accessGrants'->0->>'revocation_reason',
      data->'projects'->0->'member'->>'role', deleted_by->>'email' FROM deleted_employees WHERE id = '${tono.id}'`),
    'tono@company.test|REVOKED|Employee deleted|QA|admin@company.test');
  s.check('Audit entries still lead to the deleted person',
    sql(pg.db, `SELECT d.data->'employee'->>'email', l.action FROM access_audit_logs l JOIN deleted_employees d ON d.id = l.employee_id ORDER BY 1`),
    'agus@company.test|ACCESS_REVOKED\ntono@company.test|ACCESS_REVOKED');
  s.check('Only the deleted person leaves the project team', sql(pg.db, `SELECT jsonb_agg(m->>'role') FROM projects, jsonb_array_elements(assigned_members) m`), '["PM"]');
  const later = await pg.sync();
  s.check('The next sync does not bring deleted people back', [later.created, later.issues], [0, []]);
  return { s, pg };
}

// --- Scenario B: Keycloak only, manager empty or wrong, two-step verification -------------------
const OTP_SECRET = 'simulation-otp-secret';
function totp(secret) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const at = mac[19] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1e6).padStart(6, '0');
}
/** Walks through Keycloak's real sign-in pages the way a browser does. */
async function browserSignIn(realm, username) {
  const jar = new Map();
  const go = async (url, form) => {
    const res = await fetch(url, { method: form ? 'POST' : 'GET', redirect: 'manual', body: form && new URLSearchParams(form),
      headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    for (const c of res.headers.getSetCookie()) { const [k, ...v] = c.split(';')[0].split('='); jar.set(k, v.join('=')); }
    return { location: res.headers.get('location'), html: await res.text() };
  };
  const action = (html) => html.match(/<form[^>]*action="([^"]+)"/)[1].replaceAll('&amp;', '&');
  const codeVerifier = randomBytes(32).toString('base64url');
  const start = await go(`${KC}/realms/${realm}/protocol/openid-connect/auth?${new URLSearchParams({
    client_id: 'powergrip-frontend', redirect_uri: REDIRECT, response_type: 'code', scope: 'openid', state: 'x',
    code_challenge: createHash('sha256').update(codeVerifier).digest('base64url'), code_challenge_method: 'S256' })}`);
  let page = await go(action(start.html), { username, password: PASSWORD });
  const askedForCode = !page.location && page.html.includes('name="otp"');
  if (askedForCode) page = await go(action(page.html), { otp: totp(OTP_SECRET) });
  return { askedForCode, answer: { code: new URL(page.location).searchParams.get('code'), codeVerifier, redirectUri: REDIRECT } };
}

async function scenarioB() {
  const s = scenario('B. Keycloak only, manager field empty',
    'No LDAP. First nobody has a manager, then the field is filled with the kinds of bad data found in real directories.');
  const realm = 'sim-empty';
  await createRealm(realm, [
    user('admin', 'Ayu', 'Admin', {}, { realmRoles: ['Admin'] }),
    user('lead', 'Lia', 'Lead', {}, { realmRoles: ['Manager'] }),
    user('nina', 'Nina', 'Putri', { jobTitle: 'Engineer' }),
    user('joko', 'Joko', 'Susilo'),
    user('single', 'Suharto', ''),
    user('mfa', 'Mira', 'Fauzi', {}, { credentials: [{ type: 'password', value: PASSWORD },
      { type: 'otp', secretData: JSON.stringify({ value: OTP_SECRET }), credentialData: JSON.stringify({ subType: 'totp', digits: 6, counter: 0, period: 30, algorithm: 'HmacSHA1' }) }] }),
    { username: 'printer-bot', enabled: true },
  ]);
  await allowCustomAttributes(realm);
  const pg = await startPowerGrip(realm, '54002', 'pg_b');
  s.report('First sync, nobody has a manager', pg.first);
  s.check('The sync succeeds and imports everyone with an email', [pg.first?.error, pg.first?.created], [null, 6]);
  s.check('Everyone is listed under "No manager"', pg.first?.noManager?.length, 6);
  s.check('An account without email is skipped and reported', pg.first?.issues, ['printer-bot: not imported, no usable email address.']);
  s.check('Sign-in works without a manager', [pg.adminLogin.status, (await pg.login('nina')).status], [200, 200]);

  const [nina, lead, joko] = [await pg.find('nina'), await pg.find('lead'), await pg.find('joko')];
  const byHand = await pg.api('PUT', `/employees/${nina.id}`, { managerId: lead.id });
  await pg.sync();
  s.check('An Admin can set the manager by hand and the next sync keeps it', [byHand.status, (await pg.managers()).nina], [200, 'lead']);

  const old = await pg.api('POST', '/employees', { firstName: 'Old', lastName: 'Record', email: 'Veteran@company.test', jobTitle: 'Architect', managerId: lead.id });
  await kcAdmin('POST', `/realms/${realm}/users`, user('veteran', 'Vera', 'Tan'));
  const linked = await pg.sync();
  const veteran = await pg.find('veteran');
  s.check('Someone already in PowerGrip is linked by email; job title and manager set there are kept',
    [linked.created, veteran.id === old.body.id, veteran.firstName, veteran.jobTitle, veteran.managerId === lead.id], [0, true, 'Vera', 'Architect', true]);

  const manager = (name, value) => editUser(realm, name, (u) => ({ ...u, attributes: { ...u.attributes, manager: [value] } }));
  await manager('nina', 'CN=Someone Gone,OU=IT,DC=company,DC=test');
  await manager('admin', 'admin@company.test');
  await manager('joko', 'LEAD@company.test');
  let report = await pg.sync();
  let managers = await pg.managers();
  s.report('Unknown manager, own manager, manager given as email', report);
  s.check('An unknown manager is reported and the previous one is kept',
    [managers.nina, report.issues.some((i) => i.startsWith('nina') && i.includes('was not found'))], ['lead', true]);
  s.check('Being your own manager counts as having none', managers.admin, null);
  s.check('A manager can also be given as an email address, in any case', managers.joko, 'lead');

  await manager('lead', 'joko');
  report = await pg.sync();
  managers = await pg.managers();
  s.report('Lia and Joko are each other\'s manager in Keycloak', report);
  s.check('A circle in Keycloak is reported and does not break the tree',
    [report.error, report.issues.filter((i) => i.includes('circle')).length, managers.lead], [null, 2, null]);
  s.tree('Reporting lines at the end', managers);

  await editUser(realm, 'joko', (u) => ({ ...u, email: 'joko.new@company.test', attributes: {} }));
  await pg.sync();
  const renamed = (await pg.people()).filter((e) => e.id === joko.id || e.email.startsWith('joko'));
  s.check('A changed email updates the same person instead of adding a second one', renamed.map((e) => [e.id === joko.id, e.email]), [[true, 'joko.new@company.test']]);

  const [found] = await kcAdmin('GET', `/realms/${realm}/users?username=lead&exact=true`);
  const before = (await pg.login('lead')).body.user?.role;
  await kcAdmin('DELETE', `/realms/${realm}/users/${found.id}/role-mappings/realm`, [await kcAdmin('GET', `/realms/${realm}/roles/Manager`)]);
  s.check('Losing the role in Keycloak removes it in PowerGrip at the next sign-in', [before, (await pg.login('lead')).body.user?.role], ['Manager', 'Employee']);

  const plain = await pg.login('mfa');
  s.check('With two-step verification the password form is refused and points to single sign-on',
    [plain.status, plain.body.message?.includes('use single sign-on')], [401, true]);
  const { askedForCode, answer } = await browserSignIn(realm, 'mfa');
  const sso = await pg.api('POST', '/auth/keycloak', answer);
  s.check('Single sign-on asks for the 6-digit code, then signs in', [askedForCode, sso.status, sso.body.user?.email], [true, 200, 'mfa@company.test']);
  s.check('The same sign-in answer cannot be used twice', (await pg.api('POST', '/auth/keycloak', answer)).status, 401);
  const other = await browserSignIn(realm, 'nina');
  s.check('A stolen code is useless without the secret kept in the browser tab',
    (await pg.api('POST', '/auth/keycloak', { ...other.answer, codeVerifier: 'x'.repeat(43) })).status, 401);
  return { s, pg };
}

// --- Scenario C: many people, then Keycloak problems -------------------------------------------
async function scenarioC() {
  const s = scenario('C. Large directory and failures', '450 people (three pages of results), then the sync client loses its permission.');
  const realm = 'sim-large';
  const boss = (i) => (i === 0 ? null : i < 10 ? 0 : Math.floor(i / 10));
  await createRealm(realm, [user('admin', 'Ayu', 'Admin', {}, { realmRoles: ['Admin'] })]);
  await allowCustomAttributes(realm);
  await kcAdmin('POST', `/realms/${realm}/partialImport`, { ifResourceExists: 'FAIL',
    users: Array.from({ length: 449 }, (_, i) => ({ ...user(`p${i}`, 'Person', String(i), boss(i) === null ? {} : { manager: `p${boss(i)}` }), credentials: [] })) });
  const pg = await startPowerGrip(realm, '54003', 'pg_c');
  s.check('All 450 people are imported', [pg.first?.created, (await pg.people()).length], [450, 450]);
  const managers = await pg.managers();
  s.check('Every reporting line is right', Object.entries(managers).filter(([n, m]) => n !== 'admin' && m !== (boss(+n.slice(1)) === null ? null : `p${boss(+n.slice(1))}`)), []);
  const began = Date.now();
  await pg.sync();
  s.notes.push(`Re-syncing 450 people took ${((Date.now() - began) / 1000).toFixed(1)} s.`);

  const [account] = await kcAdmin('GET', `/realms/${realm}/users?username=service-account-powergrip-sync&exact=true`)
    .then((r) => (r.length ? r : kcAdmin('GET', `/realms/${realm}/clients?clientId=powergrip-sync`).then(([c]) => kcAdmin('GET', `/realms/${realm}/clients/${c.id}/service-account-user`)).then((u) => [u])));
  const [mgmt] = await kcAdmin('GET', `/realms/${realm}/clients?clientId=realm-management`);
  await kcAdmin('DELETE', `/realms/${realm}/users/${account.id}/role-mappings/clients/${mgmt.id}`, [await kcAdmin('GET', `/realms/${realm}/clients/${mgmt.id}/roles/view-users`)]);
  const denied = await pg.api('POST', '/employees/directory-sync');
  s.check('Without the view-users role the sync fails with a clear message', [denied.status, denied.body.message?.includes('view-users')], [503, true]);
  return { s, pg };
}

// --- Main --------------------------------------------------------------------------------------
const started = Date.now();
cleanUp();
process.on('exit', cleanUp);
process.on('SIGINT', () => process.exit(130));

docker(['network', 'create', NAMES.net]);
docker(['run', '-d', '--name', NAMES.db, '--network', NAMES.net, '-p', `127.0.0.1:${PG_PORT}:5432`, '-e', 'POSTGRES_USER=pg', '-e', `POSTGRES_PASSWORD=${PASSWORD}`,
  '--tmpfs', '/var/lib/postgresql/data', '-v', `${join(ROOT, 'additional/init-db')}:/init:ro`, 'postgres:17-alpine']);
docker(['run', '-d', '--name', NAMES.ldap, '--ulimit', 'nofile=1024:1024', '--network', NAMES.net, '-e', 'LDAP_ORGANISATION=Company', '-e', 'LDAP_DOMAIN=company.test',
  '-e', `LDAP_ADMIN_PASSWORD=${PASSWORD}`, '-e', 'LDAP_TLS=false', 'osixia/openldap:1.5.0']);
docker(['run', '-d', '--name', NAMES.kc, '--network', NAMES.net, '-p', '127.0.0.1:58080:8080', '-m', '1500m', '-e', 'KC_BOOTSTRAP_ADMIN_USERNAME=admin',
  '-e', `KC_BOOTSTRAP_ADMIN_PASSWORD=${PASSWORD}`, 'quay.io/keycloak/keycloak:26.1.0', 'start-dev']);
await Promise.all([
  until('Postgres', () => sql('postgres', 'SELECT 1') === '1'),
  until('OpenLDAP', () => ldap('ldapwhoami', '')),
  until('Keycloak', async () => (await fetch(`${KC}/realms/master`)).ok),
]);
console.log(`Services ready after ${Math.round((Date.now() - started) / 1000)} s`);

let crashed;
try {
  const [a] = await Promise.all([scenarioA(), scenarioB(), scenarioC()]);
  if (!KEEP) {
    const before = await a.pg.managers();
    docker(['stop', '-t', '1', NAMES.kc]);
    const down = await a.pg.api('POST', '/employees/directory-sync');
    a.s.check('With Keycloak switched off the sync reports it and changes nobody',
      [down.status, down.body.message, JSON.stringify(await a.pg.managers()) === JSON.stringify(before)], [503, 'Keycloak is unreachable.', true]);
  }
} catch (e) {
  crashed = e;
  console.error(e);
}

scenarios.sort((x, y) => x.title.localeCompare(y.title));
const all = scenarios.flatMap((s) => s.checks);
const passed = all.filter((c) => c.pass).length;
const md = [
  '# Keycloak sync simulation', '',
  `**${passed} of ${all.length} checks passed${crashed ? ', and the run stopped early' : ''}.** Run on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC in ${Math.round((Date.now() - started) / 1000)} s.`, '',
  'Real Keycloak 26.1, OpenLDAP and Postgres 17 in throwaway containers, with the real PowerGrip backend. All people are made up.',
  'Active Directory itself was not available: its account-disabled flag was imitated by disabling the user in Keycloak.', '',
  'Run it again: `cd backend && cargo build && cd .. && node simulation/run.mjs`', '',
  ...(crashed ? ['```text', String(crashed.stack), '```', ''] : []),
  ...scenarios.flatMap((s) => [
    `## ${s.title}`, '', s.setup, '', '| Result | Check |', '|---|---|',
    ...s.checks.map((c) => `| ${c.pass ? 'Pass' : '**FAIL**'} | ${c.name}${c.pass ? '' : `<br>got \`${JSON.stringify(c.actual)}\`, expected \`${JSON.stringify(c.expected)}\``} |`),
    '', ...s.notes.flatMap((n) => [n, '']),
  ]),
].join('\n');
if (!KEEP) writeFileSync(join(HERE, 'RESULTS.md'), md);
console.log(`\n${passed}/${all.length} passed in ${Math.round((Date.now() - started) / 1000)} s`);
if (KEEP && !crashed) {
  console.log(`Running. Keycloak ${KC} (admin / ${PASSWORD}). PowerGrip APIs on 54001-54003, sign in as admin@company.test / ${PASSWORD}. Ctrl+C removes everything.`);
  await new Promise(() => setInterval(() => {}, 1e9));
}
process.exit(crashed || passed !== all.length ? 1 : 0);
