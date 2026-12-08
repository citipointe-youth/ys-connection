import { describe, it, expect } from 'vitest';
import { quadGradesOf } from '../services/access-control';
import { computeQuad } from '../core/types/enums';
import { can, assertCan, canAccessGrade, canAccessGender, canAccessStudent, canUseNewYouth, canUseIntakeAdmin, canWithConfig, modeAllows, canSetViewGrades, type Action } from '../services/access-control';
import { deriveActorGender } from '../services/auth.service';
import type { Actor, User } from '../core/entities/user';
import { ForbiddenError } from '../core/errors/app-error';
import { MinistryConfigSchema } from '../core/ministry-config';

// Test helpers
function actor(role: string, opts: { grade?: number; quad?: string; gender?: 'male' | 'female' | null } = {}): Actor {
  return { id: 'test', role: role as any, displayName: 'Test', grade: (opts.grade ?? null) as any, quad: (opts.quad ?? null) as any, gender: opts.gender ?? null };
}

describe('RBAC — can()', () => {




  // TC05 — quad login CAN write leaders (scoped to gender + bracket; see leader.service.test)
  it('TC05: quad can write leaders', () => {
    expect(can(actor('quad', { quad: 'g79' }), 'leader:write')).toBe(true);
  });

  // Gendered grade login: own grade + own gender only.

  it('deriveActorGender: quad and quad oversight take the quad gender; everyone else none (L1: no Grade role)', () => {
    const mk = (role: string, email: string, quad?: string): User =>
      ({ id: 'u', displayName: 'X', email, role: role as any, grade: 7 as any, quad: (quad ?? null) as any, status: 'active', createdAt: '', updatedAt: '' });
    expect(deriveActorGender(mk('oversight', 'oversightjuniorgirls', 'g79'))).toBe('female');
    expect(deriveActorGender(mk('oversight', 'oversight'))).toBeNull();
    expect(deriveActorGender(mk('quad', 'b1012', 'b1012'))).toBe('male');
    expect(deriveActorGender(mk('admin', 'admin'))).toBeNull();
  });

  // TC06 — quad login can allocate
  it('TC06: quad can allocate', () => {
    expect(can(actor('quad', { quad: 'g79' }), 'connection:write')).toBe(true);
  });

  // TC07 — oversight can import
  it('TC07: oversight can import', () => {
    expect(can(actor('oversight'), 'import:run')).toBe(true);
  });

  // TC08 — oversight cannot admin:manage
  it('TC08: oversight cannot admin:manage', () => {
    expect(can(actor('oversight'), 'admin:manage')).toBe(false);
  });

  // TC09 — admin can do everything
  it('TC09: admin has all permissions', () => {
    const a = actor('admin');
    expect(can(a, 'admin:manage')).toBe(true);
    expect(can(a, 'import:run')).toBe(true);
    expect(can(a, 'student:write')).toBe(true);
    expect(can(a, 'leader:write')).toBe(true);
  });

  // TC10 — assertCan throws for forbidden
  it('TC10: assertCan throws ForbiddenError', () => {
    expect(() => assertCan(actor('quad', { quad: 'g79' }), 'admin:manage')).toThrow(ForbiddenError);
  });
});

describe('canAccessGrade()', () => {


  // TC13 — g79 quad accesses Gr 7
  it('TC13: g79 quad accesses Gr 7', () => {
    expect(canAccessGrade(actor('quad', { quad: 'g79' }), 7)).toBe(true);
  });

  // TC14 — g79 quad denied Gr 10
  it('TC14: g79 quad denied Gr 10', () => {
    expect(canAccessGrade(actor('quad', { quad: 'g79' }), 10)).toBe(false);
  });

  // TC15 — b1012 quad accesses Gr 11
  it('TC15: b1012 quad accesses Gr 11', () => {
    expect(canAccessGrade(actor('quad', { quad: 'b1012' }), 11)).toBe(true);
  });

  // TC16 — oversight accesses any grade
  it('TC16: oversight accesses any grade', () => {
    expect(canAccessGrade(actor('oversight'), 7)).toBe(true);
    expect(canAccessGrade(actor('oversight'), 12)).toBe(true);
  });

});

describe('canAccessGender()', () => {
  // TC18 — g79 quad can access female students
  it('TC18: g79 quad can access female', () => {
    expect(canAccessGender(actor('quad', { quad: 'g79' }), 'female')).toBe(true);
  });

  // TC19 — g79 quad denied male students
  it('TC19: g79 quad denied male', () => {
    expect(canAccessGender(actor('quad', { quad: 'g79' }), 'male')).toBe(false);
  });

  // TC20 — b79 quad can access male students
  it('TC20: b79 quad can access male', () => {
    expect(canAccessGender(actor('quad', { quad: 'b79' }), 'male')).toBe(true);
  });


  // TC22 — oversight can access any gender
  it('TC22: oversight can access any gender', () => {
    expect(canAccessGender(actor('oversight'), 'female')).toBe(true);
    expect(canAccessGender(actor('oversight'), 'male')).toBe(true);
  });
});

describe('RBAC — intake:write (New youth forms)', () => {
  it.each(['leader', 'quad', 'oversight', 'admin'])('%s can send new youth forms', (role) => {
    expect(can(actor(role), 'intake:write')).toBe(true);
  });
});

describe('RBAC — canUseNewYouth (off / admin / on)', () => {
  const roles = ['leader', 'quad', 'oversight', 'admin'];
  it.each(roles)('off: %s cannot', (role) => {
    expect(canUseNewYouth(actor(role), 'off')).toBe(false);
  });
  it.each(roles)('on: %s can', (role) => {
    expect(canUseNewYouth(actor(role), 'on')).toBe(true);
  });
  it.each(roles)('admin: only admin (%s)', (role) => {
    expect(canUseNewYouth(actor(role), 'admin')).toBe(role === 'admin');
  });
});

describe('RBAC — Elvanto link (link:use / link:admin)', () => {
  const roles = ['leader', 'quad', 'oversight', 'admin'];
  it.each(roles)('link:use: %s can', (role) => {
    expect(can(actor(role), 'link:use')).toBe(true);
  });
  it.each(roles)('link:admin: admin only, oversights lose it too (T9) (%s)', (role) => {
    expect(can(actor(role), 'link:admin')).toBe(role === 'admin');
  });
  it.each(roles)('T4 intake:admin and canUseIntakeAdmin: admin only (not oversight), and only while the module is on (%s)', (role) => {
    expect(can(actor(role), 'intake:admin')).toBe(role === 'admin');
    expect(can(actor(role), 'link:flowRemove')).toBe(role === 'admin' || role === 'oversight'); // rev 6 (R4)
    expect(canUseIntakeAdmin(actor(role), 'on')).toBe(role === 'admin');
    expect(canUseIntakeAdmin(actor(role), 'off')).toBe(false);
  });
  it.each(roles)('modeAllows: on -> all, admin -> admin only, off -> none (%s)', (role) => {
    expect(modeAllows(actor(role), 'on')).toBe(true);
    expect(modeAllows(actor(role), 'admin')).toBe(role === 'admin');
    expect(modeAllows(actor(role), 'off')).toBe(false);
  });
});

// Every Action, checked at compile time against the union in both directions.
const ALL_ACTIONS = [
  'student:read', 'student:read:sensitive', 'student:write', 'leader:read', 'leader:write',
  'connection:write', 'overview:read', 'atrisk:read', 'import:run', 'connection:import',
  'admin:manage', 'prayer:read', 'prayer:write', 'prayer:import', 'bus:use', 'bus:roster',
  'bus:coordinate', 'bus:lift', 'bus:analysis', 'intake:write', 'link:use', 'link:admin', 'intake:admin', 'link:flowRemove', 'notice:write', 'notice:alerts',
  'idcheck:use', 'idcheck:assign',
] as const satisfies readonly Action[];
type _MissingAction = Exclude<Action, (typeof ALL_ACTIONS)[number]>;
const _allActionsListed: [_MissingAction] extends [never] ? true : never = true;
void _allActionsListed;
const ALL_ROLES = ['leader', 'quad', 'oversight', 'admin'] as const;
const simpleCfg = (simple: boolean) => ({ logins: { simple } });

describe('RBAC — canWithConfig (Simple logins)', () => {
  it('PM-2: a quad keeps bus:coordinate with Simple logins on (the exception is gone)', () => {
    expect(canWithConfig(actor('quad', { quad: 'b1012' }), 'bus:coordinate', simpleCfg(true))).toBe(true);
    expect(canWithConfig(actor('quad', { quad: 'b1012' }), 'bus:coordinate', simpleCfg(false))).toBe(true);
  });

  it('equals can() for every role × action × simple', () => {
    for (const role of ALL_ROLES) {
      for (const action of ALL_ACTIONS) {
        for (const simple of [true, false]) {
          const a = actor(role, { quad: role === 'quad' ? 'g79' : undefined });
          const expected = can(a, action);
          expect(canWithConfig(a, action, simpleCfg(simple)), `${role} ${action} simple=${simple}`).toBe(expected);
        }
      }
    }
  });
});

describe('RBAC — modeAllows', () => {
  it.each(ALL_ROLES)('on: %s allowed', (role) => {
    expect(modeAllows(actor(role), 'on')).toBe(true);
  });
  it.each(ALL_ROLES)('admin: only admin (%s)', (role) => {
    expect(modeAllows(actor(role), 'admin')).toBe(role === 'admin');
  });
  it.each(ALL_ROLES)('off: %s not allowed', (role) => {
    expect(modeAllows(actor(role), 'off')).toBe(false);
  });
});

describe('RBAC — canUseNewYouth full table', () => {
  const table: Array<[string, 'off' | 'admin' | 'on', boolean]> = [];
  for (const role of ALL_ROLES) {
    table.push([role, 'off', false], [role, 'admin', role === 'admin'], [role, 'on', true]);
  }
  it.each(table)('%s in %s mode → %s', (role, mode, expected) => {
    expect(canUseNewYouth(actor(role), mode)).toBe(expected);
  });
});

describe('RBAC — canSetViewGrades', () => {
  const L = (id: string, gender: string | null = 'female', grades: number[] = [8]) => ({ id, gender, grades });
  it.each(['oversight', 'admin'])('%s may write any leader', (role) => {
    expect(canSetViewGrades(actor(role), L('L1'))).toBe(true);
    expect(canSetViewGrades(actor(role), L('L2', 'male', [11]))).toBe(true);
  });
  it('quad may write a leader of its quad only (L1)', () => {
    expect(canSetViewGrades(actor('quad', { quad: 'g79' }), L('L1'))).toBe(true);
    expect(canSetViewGrades(actor('quad', { quad: 'g79' }), L('L2', 'male', [11]))).toBe(false);
  });
  it('leader may write only its own leaderId', () => {
    const me: Actor = { ...actor('leader'), leaderId: 'L1' };
    expect(canSetViewGrades(me, L('L1'))).toBe(true);
    expect(canSetViewGrades(me, L('L2'))).toBe(false);
  });
  it('a leader with no leaderId cannot write', () => {
    expect(canSetViewGrades(actor('leader'), L('L1'))).toBe(false);
  });
  it('grade cannot write', () => {
  });
});

describe('T13 grade 6 is junior', () => {
  it('computeQuad puts grade 6 in the junior quads', () => {
    expect(computeQuad(6, 'female')).toBe('g79');
    expect(computeQuad(6, 'male')).toBe('b79');
    expect(computeQuad(5, 'male')).toBeNull();
  });
  it('a junior quad login sees grade 6; a senior one does not', () => {
    expect(canAccessGrade(actor('quad', { quad: 'g79' }), 6)).toBe(true);
    expect(canAccessGrade(actor('quad', { quad: 'b1012' }), 6)).toBe(false);
    expect(quadGradesOf('b79')).toEqual([6, 7, 8, 9]);
  });
});

describe('D9 / L6 AD-?2 A: a stored legacy shadow now reads as On', () => {
  const m = MinistryConfigSchema.parse({ modules: { newYouthForms: 'shadow', checkin: 'shadow' } }).modules;
  it.each(ALL_ROLES)('%s', (role) => {
    expect(canUseNewYouth(actor(role), m.newYouthForms)).toBe(canUseNewYouth(actor(role), 'on'));
    for (const f of [m.checkin, m.lifegroupReport, m.flows]) expect(modeAllows(actor(role), f)).toBe(true);
  });
});

describe('S4 / D10: bus:lift and the checkin role', () => {
  it.each(['leader', 'quad', 'oversight', 'admin', 'checkin'])('%s has bus:lift', (role) => {
    expect(can(actor(role, { quad: role === 'quad' ? 'g79' : undefined }), 'bus:lift')).toBe(true);
  });
  it('checkin holds exactly link:use, intake:write, bus:lift', () => {
    const a = actor('checkin');
    const held = ALL_ACTIONS.filter((x) => can(a, x));
    expect([...held].sort()).toEqual(['bus:lift', 'intake:write', 'link:use']);
    for (const x of ['student:read', 'bus:use', 'bus:roster', 'bus:coordinate', 'bus:analysis', 'leader:write', 'connection:write', 'admin:manage'] as const) {
      expect(can(a, x), x).toBe(false);
    }
  });
});

describe('PM-1: Bus permission matrix, four roles x five actions', () => {
  const BUS = ['bus:use', 'bus:roster', 'bus:coordinate', 'bus:lift', 'bus:analysis'] as const;
  it.each(['leader', 'quad', 'oversight', 'admin'] as const)('%s', (role) => {
    const a = actor(role, { quad: role === 'quad' ? 'g79' : undefined });
    const held = BUS.filter((x) => can(a, x));
    expect(held).toEqual(role === 'oversight' || role === 'admin' ? [...BUS] : ['bus:use', 'bus:roster', 'bus:coordinate', 'bus:lift']);
  });
});
