import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { getRolePermissions, normalizeRole } from '../src/utils/permissions.ts';
import { formatTabHash, parseTabFromHash } from '../src/utils/nav.ts';
import { splitCommaTags, withPendingTag } from '../src/components/projects/tags.ts';
import {
  accessLevelTone,
  auditActionTone,
  grantEmployeeName,
  grantValidity,
  isAccessLevel,
} from '../src/components/access/grantUtils.ts';
import { needsAttention, serverHealth, serviceAddress } from '../src/utils/monitoring.ts';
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
  it('parses valid hashes and falls back to dashboard', () => {
    assert.equal(parseTabFromHash('#/clients'), 'clients');
    assert.equal(parseTabFromHash('#access'), 'access');
    assert.equal(parseTabFromHash('#/EMPLOYEES?foo=bar'), 'employees');
    assert.equal(parseTabFromHash('#/timesheets'), 'timesheets');
    assert.equal(parseTabFromHash(''), 'dashboard');
    assert.equal(parseTabFromHash('#/unknown-route'), 'dashboard');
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
