import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { getRolePermissions, normalizeRole } from '../src/utils/permissions.ts';
import {
  DEFAULT_NAV_ORDER,
  formatTabHash,
  formatTerminalHash,
  moveItem,
  normalizeNavOrder,
  parseTabFromHash,
  parseTerminalHash,
} from '../src/utils/nav.ts';
import { splitCommaTags, withPendingTag } from '../src/components/projects/tags.ts';
import {
  accessLevelLabel,
  accessLevelTone,
  accessLevelsFor,
  auditActionTone,
  grantEmployeeName,
  grantValidity,
  isAccessLevel,
} from '../src/components/access/grantUtils.ts';
import { needsAttention, serverHealth, serviceAddress } from '../src/utils/monitoring.ts';
import { brandPalette, contrast } from '../src/utils/palette.ts';
import { addDays, addMonths, clampDate, monthDays, today } from '../src/utils/calendar.ts';
import { arrangeOptions } from '../src/utils/options.ts';
import { applyOverrides } from '../src/utils/preferences.ts';
import { describeScan } from '../src/utils/scan.ts';
import { readSsoAnswer } from '../src/utils/sso.ts';
import { companyAddress, currentCompany } from '../src/utils/company.ts';
import type { AccessGrant } from '../src/types/index.ts';

describe('permissions', () => {
  it('normalizes roles case-insensitively and defaults unknown roles to Employee', () => {
    assert.equal(normalizeRole('admin'), 'Admin');
    assert.equal(normalizeRole('  MANAGER '), 'Manager');
    assert.equal(normalizeRole('Employee'), 'Employee');
    assert.equal(normalizeRole('superuser'), 'Employee');
    assert.equal(normalizeRole(null), 'Employee');
    assert.equal(normalizeRole(undefined), 'Employee');
  });

  it('enforces least-privilege role capabilities', () => {
    const admin = getRolePermissions('Admin');
    const manager = getRolePermissions('Manager');
    const employee = getRolePermissions('Employee');

    assert.equal(admin.canApproveElevatedGrant, true);
    assert.equal(admin.canOffboardEmployee, true);
    assert.equal(admin.canDeleteClient, true);
    assert.deepEqual([admin, manager, employee].map((p) => p.canEditCompany), [true, false, false]);

    assert.equal(manager.canApproveStandardGrant, true);
    assert.equal(manager.canApproveElevatedGrant, false);
    assert.equal(manager.canDeleteProject, false);
    assert.equal(manager.canOffboardEmployee, false);

    assert.equal(employee.canRequestAccess, true);
    assert.equal(employee.canCancelOwnRequest, true);
    assert.equal(employee.canViewAllAccessRequests, false);
    assert.equal(employee.canEditInventory, false);
  });
});

describe('nav hash parsing', () => {
  it('parses valid hashes and returns null when no page is named', () => {
    assert.equal(parseTabFromHash('#/clients'), 'clients');
    assert.equal(parseTabFromHash('#access'), 'access');
    assert.equal(parseTabFromHash('#/EMPLOYEES?foo=bar'), 'employees');
    assert.equal(parseTabFromHash('#/timesheets'), 'timesheets');
    assert.equal(parseTabFromHash('#/settings'), 'settings');
    assert.equal(parseTabFromHash(''), null);
    assert.equal(parseTabFromHash('#/unknown-route'), null);
  });

  it('recognises only a terminal link with a grant', () => {
    assert.equal(parseTerminalHash(formatTerminalHash('4788748f-2abb')), '4788748f-2abb');
    assert.equal(parseTerminalHash('#/terminal/'), null);
    assert.equal(parseTerminalHash('#/access'), null);
  });

  it('formats tab hashes consistently', () => {
    assert.equal(formatTabHash('inventories'), '#/inventories');
    assert.equal(formatTabHash('timesheets'), '#/timesheets');
  });
});

describe('project tag helpers', () => {
  it('splits comma-separated values without duplicating existing tags', () => {
    const res = splitCommaTags('AWS, Kubernetes, AWS, prod', ['Kubernetes']);
    assert.deepEqual(res, {
      tags: ['Kubernetes', 'AWS'],
      remainder: ' prod',
    });
  });

  it('appends trimmed pending tag only when non-empty and unique', () => {
    assert.deepEqual(withPendingTag(['AWS'], '  GCP  '), ['AWS', 'GCP']);
    assert.deepEqual(withPendingTag(['AWS'], 'AWS'), ['AWS']);
    assert.deepEqual(withPendingTag(['AWS'], '   '), ['AWS']);
  });
});

describe('grant utilities', () => {
  const baseGrant: AccessGrant = {
    id: 'grant-1',
    employeeId: 'emp-1',
    inventoryId: 'inv-1',
    accessLevel: 'READ_WRITE',
    grantType: 'TEMPORARY_TIMED',
    status: 'ACTIVE',
    justification: 'Incident fix',
    requestedStartTime: '2026-01-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };

  it('validates access levels and maps risk tones', () => {
    assert.equal(isAccessLevel('ROOT_SUPERADMIN'), true);
    assert.equal(isAccessLevel('SUPERUSER'), false);
    assert.equal(accessLevelTone('ROOT_SUPERADMIN'), 'danger');
    assert.equal(accessLevelTone('OPERATOR'), 'warning');
    assert.equal(accessLevelTone('READ_ONLY'), 'neutral');
    assert.deepEqual(
      accessLevelsFor('VIRTUAL_MACHINE').map((level) => accessLevelLabel(level, 'VIRTUAL_MACHINE')),
      ['Normal user', 'Root'],
    );
    assert.equal(accessLevelsFor('DATABASE').length, 5);
    assert.equal(accessLevelLabel('ROOT_SUPERADMIN', 'DATABASE'), 'Root superadmin');
  });

  it('maps audit actions to semantic tones', () => {
    assert.equal(auditActionTone('GRANT_REVOKED'), 'danger');
    assert.equal(auditActionTone('ACCESS_APPROVED'), 'success');
    assert.equal(auditActionTone('ACCESS_REQUESTED'), 'warning');
    assert.equal(auditActionTone('CUSTOM_EVENT'), 'neutral');
  });

  it('computes grant validity states accurately', () => {
    const now = Date.parse('2026-01-01T10:00:00Z');
    assert.equal(grantValidity({ ...baseGrant, grantType: 'PERMANENT' }, now).label, 'No expiry');
    assert.equal(grantValidity({ ...baseGrant, validUntil: '2026-01-01T09:00:00Z' }, now).tone, 'danger');
    assert.equal(grantValidity({ ...baseGrant, validUntil: '2026-01-01T10:30:00Z' }, now).tone, 'warning');
    assert.equal(grantValidity({ ...baseGrant, validUntil: '2026-01-01T13:00:00Z' }, now).label, '3h 0m left');
    assert.equal(grantValidity({ ...baseGrant, validUntil: '2026-01-01T13:00:00Z' }, now).tone, 'success');
  });

  it('resolves employee display name with email and fallback', () => {
    assert.equal(grantEmployeeName(baseGrant, 'Unknown'), 'Unknown');
    assert.equal(
      grantEmployeeName(
        {
          ...baseGrant,
          employee: {
            id: 'emp-1',
            employeeNumber: 'EMP-1',
            firstName: 'Ada',
            lastName: 'Lovelace',
            email: 'ada@powergrip.internal',
            jobTitle: 'Engineer',
            employmentStatus: 'ACTIVE',
            joinDate: '2025-01-01',
            createdAt: '2025-01-01T00:00:00Z',
            updatedAt: '2025-01-01T00:00:00Z',
          },
        },
        'Unknown',
      ),
      'Ada Lovelace',
    );
  });
});

describe('monitoring helpers', () => {
  const up = { up: true }, down = { up: false }, unchecked = { up: null };

  it('derives server health from its services', () => {
    assert.equal(serverHealth([]), 'unknown');
    assert.equal(serverHealth([unchecked]), 'unknown');
    assert.equal(serverHealth([up, unchecked]), 'healthy');
    assert.equal(serverHealth([up, down]), 'degraded');
    assert.equal(serverHealth([down, down]), 'down');
  });

  it('lists services that are down before warnings', () => {
    const service = (id: string, isUp: boolean, warning = '') => ({
      id, serverId: 's', name: id, port: 80, path: '', https: false, up: isUp, detail: '', warning, latencyMs: 1, checkedAt: null,
    });
    const servers = [{ id: 's', name: 's', host: 'h', services: [service('cert', true, 'expires'), service('ok', true), service('dead', false)] }];
    assert.deepEqual(needsAttention(servers).map((x) => x.service.id), ['dead', 'cert']);
  });

  it('formats addresses', () => {
    assert.equal(serviceAddress('10.0.0.5', { port: 5432, path: '', https: false }), '10.0.0.5:5432');
    assert.equal(serviceAddress('10.0.0.5', { port: 80, path: '/health', https: false }), 'http://10.0.0.5:80/health');
    assert.equal(serviceAddress('::1', { port: 443, path: '/', https: true }), 'https://[::1]:443/');
  });
});

describe('brand palette', () => {
  const presets = ['#22c55e', '#2563eb', '#06b6d4', '#8b5cf6', '#f59e0b', '#f43f5e'];

  it('keeps labels and brand text readable for any primary color', () => {
    for (const hex of [...presets, '#000000', '#ffffff', '#ffff00', '#0000ff', '#777777']) {
      const p = brandPalette(hex);
      assert.ok(contrast(p.primary, p.onPrimary) >= 4.5, `${hex} label`);
      assert.ok(contrast(p.hover, p.onPrimary) >= 4.5, `${hex} hover label`);
      assert.ok(contrast(p.textOnLight, '249 246 238') >= 4.5, `${hex} on light`);
      assert.ok(contrast(p.textOnDark, '11 15 23') >= 4.5, `${hex} on dark`);
    }
  });

  it('falls back to the default green on an incomplete hex value', () => {
    assert.deepEqual(brandPalette('#22c'), brandPalette('#2222cc'));
    assert.deepEqual(brandPalette('#22c5'), brandPalette('#22c55e'));
  });
});

describe('menu order', () => {
  it('repairs a stored order', () => {
    assert.deepEqual(normalizeNavOrder(null), DEFAULT_NAV_ORDER);
    const fixed = normalizeNavOrder(['monitoring', 'gone', 'monitoring', 'settings', 3, 'clients']);
    assert.deepEqual(fixed.slice(0, 3), ['monitoring', 'clients', 'dashboard']);
    assert.deepEqual([...fixed].sort(), [...DEFAULT_NAV_ORDER].sort());
  });

  it('moves an item and ignores moves past the ends', () => {
    const list = ['a', 'b', 'c'];
    assert.deepEqual(moveItem(list, 2, 0), ['c', 'a', 'b']);
    assert.deepEqual(moveItem(list, 0, 1), ['b', 'a', 'c']);
    assert.equal(moveItem(list, 0, -1), list);
    assert.equal(moveItem(list, 2, 3), list);
  });
});

describe('select options', () => {
  const options = [
    ['b', 'Banking'],
    ['ALL', 'All industries'],
    ['e', 'energy'],
    ['a', 'Agriculture'],
  ].map(([value, label]) => ({ value, label }));
  const labels = (...args: [string, boolean?]) => arrangeOptions(options, ...args).map((o) => o.label);

  it('sorts from A to Z with the general choice first, and searches', () => {
    assert.deepEqual(labels(''), ['All industries', 'Agriculture', 'Banking', 'energy']);
    assert.deepEqual(labels(' EN '), ['energy']);
    assert.deepEqual(labels('', true), ['Banking', 'All industries', 'energy', 'Agriculture']);
    assert.equal(options[0].label, 'Banking');
  });
});

describe('calendar', () => {
  it('moves by days and months without skipping or repeating a day', () => {
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
    assert.equal(addMonths('2028-02-29', 12), '2029-02-28');
    assert.equal(addMonths('2027-01-15', -1), '2026-12-15');
    assert.equal(today(new Date(2027, 0, 1, 0, 30)), '2027-01-01');
  });
  it('shows six full weeks from Sunday and keeps dates inside the limits', () => {
    const days = monthDays('2026-12-26');
    assert.deepEqual([days.length, days[0], days[41]], [42, '2026-11-29', '2027-01-09']);
    assert.equal(new Set(days).size, 42);
    assert.equal(clampDate('2026-01-01', '2026-05-01'), '2026-05-01');
    assert.equal(clampDate('2026-06-01', '2026-05-01', '2026-05-31'), '2026-05-31');
  });
});

describe('saved preferences', () => {
  const defaults = { appName: 'PowerGrip', branding: { primaryColor: '#22c55e', logoText: 'P' } };

  it('lays valid saved values over the defaults and ignores the rest', () => {
    assert.deepEqual(applyOverrides(defaults, { branding: { primaryColor: '#000000' } }), {
      appName: 'PowerGrip',
      branding: { primaryColor: '#000000', logoText: 'P' },
    });
    for (const bad of [null, 'x', [], { appName: 5, branding: 'red', extra: 1 }, { branding: { primaryColor: null } }]) {
      assert.deepEqual(applyOverrides(defaults, bad), defaults);
    }
  });
});

describe('single sign-on answer', () => {
  const stored = JSON.stringify({ state: 's1', codeVerifier: 'v', redirectUri: 'https://pg.example/' });
  it('accepts only an answer to the request made in this tab', () => {
    assert.equal(readSsoAnswer('', stored), null);
    assert.deepEqual(readSsoAnswer('?state=s1&code=c', stored), {
      code: 'c',
      codeVerifier: 'v',
      redirectUri: 'https://pg.example/',
    });
    assert.throws(() => readSsoAnswer('?state=other&code=c', stored), /not started here/);
    assert.throws(() => readSsoAnswer('?state=s1&code=c', null), /not started here/);
    assert.throws(() => readSsoAnswer('?state=s1&error=access_denied', stored), /cancelled/);
  });
});

it('a company code leads only to that company\'s own address', () => {
  const template = 'https://{company}.pg.example';
  assert.equal(companyAddress(template, ' Acme-1 '), 'https://acme-1.pg.example');
  for (const bad of ['', 'ab', '-acme', 'acme-', 'evil.com/', 'evil.com#', 'a@b', 'app', 'auth', 'a'.repeat(31)]) {
    assert.equal(companyAddress(template, bad), null, bad);
  }
  const at = (url: string) => currentCompany(template, new URL(url));
  assert.equal(at('https://acme.pg.example/#clients'), 'acme');
  assert.equal(at('https://app.pg.example'), null);
  assert.equal(at('https://pg.example'), null);
  assert.equal(at('https://acme.other.example'), null);
});

it('a scan says which assets still have to be imported', () => {
  const scan = (totalDiscovered: number, newAssetsCount = 0, updatedAssetsCount = 0, decommissionedAssetsCount = 0) => ({
    totalDiscovered, newAssetsCount, updatedAssetsCount, decommissionedAssetsCount,
  });
  assert.deepEqual(describeScan([scan(6, 6)]), {
    text: 'Scan finished: 6 cloud assets found, 6 not in the inventory yet.',
    newCount: 6,
  });
  assert.equal(describeScan([scan(1)]).text, 'Scan finished: 1 cloud asset found, nothing changed.');
  assert.equal(
    describeScan([scan(3, 1, 1), scan(2, 0, 1, 1)]).text,
    'Scan finished: 5 cloud assets found, 1 not in the inventory yet, 2 updated, 1 in the inventory but no longer in the cloud.',
  );
  assert.match(describeScan([]).text, /^Nothing was scanned/);
});
