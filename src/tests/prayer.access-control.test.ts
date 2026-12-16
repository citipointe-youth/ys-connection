import { describe, it, expect } from 'vitest';
import { can, canAccessGeneralPrayer, canEditGeneralPrayer, generalPrayerCreatorScope } from '../services/access-control';
import type { Actor } from '../core/entities/user';

const A = (role: string, opts: { grade?: number; gender?: string; quad?: string } = {}): Actor =>
  ({ id: 'a', role: role as any, displayName: 'T',
     grade: (opts.grade ?? null) as any, gender: (opts.gender ?? null) as any, quad: (opts.quad ?? null) as any });

describe('Prayer RBAC', () => {
  it('all four roles can read and write prayers', () => {
    for (const r of ['leader', 'quad', 'oversight', 'admin']) {
      expect(can(A(r), 'prayer:read')).toBe(true);
      expect(can(A(r), 'prayer:write')).toBe(true);
    }
  });
  it('only admin can import prayers', () => {
    expect(can(A('admin'), 'prayer:import')).toBe(true);
    for (const r of ['leader', 'quad', 'oversight']) {
      expect(can(A(r), 'prayer:import')).toBe(false);
    }
  });
});

describe('generalPrayerCreatorScope', () => {
  it('quad and quad oversight creators get their own bracket+gender; admin/oversight/leader get no boundary', () => {
    expect(generalPrayerCreatorScope(A('oversight', { quad: 'g1012' }))).toEqual({ grades: [10, 11, 12], gender: 'female' });
    expect(generalPrayerCreatorScope(A('quad', { quad: 'b79' }))).toEqual({ grades: [6, 7, 8, 9], gender: 'male' }) // T13: grade 6 is junior;
    expect(generalPrayerCreatorScope(A('admin'))).toEqual({ grades: null, gender: null });
    expect(generalPrayerCreatorScope(A('oversight'))).toEqual({ grades: null, gender: null });
    expect(generalPrayerCreatorScope(A('leader'))).toEqual({ grades: null, gender: null });
  });
});

describe('canAccessGeneralPrayer', () => {
  const QG79 = A('quad', { quad: 'g79' });
  const QB79 = A('quad', { quad: 'b79' });
  const QB1012 = A('quad', { quad: 'b1012' });

  it('a wide-open (admin/oversight/leader) creator scope is visible to everyone', () => {
    for (const viewer of [QG79, QB79, A('admin'), A('oversight'), A('leader')]) {
      expect(canAccessGeneralPrayer(viewer, null, null)).toBe(true);
    }
  });
  it("admin/oversight viewers see everything regardless of the creator's scope", () => {
    for (const viewer of [A('admin'), A('oversight')]) {
      expect(canAccessGeneralPrayer(viewer, [9], 'female')).toBe(true);
    }
  });
  it('H2 (2026-07-19): a leader viewer sees only unscoped (null/null) general prayers, not a grade/quad-scoped one', () => {
    expect(canAccessGeneralPrayer(A('leader'), null, null)).toBe(true);
    expect(canAccessGeneralPrayer(A('leader'), [9], 'female')).toBe(false);
    expect(canAccessGeneralPrayer(A('leader'), [7, 8, 9], 'male')).toBe(false);
  });
  it('a scoped prayer is visible only within an overlapping bracket+gender', () => {
    expect(canAccessGeneralPrayer(QG79, [9], 'female')).toBe(true);
    expect(canAccessGeneralPrayer(QB79, [9], 'female')).toBe(false); // same grade, different gender
    expect(canAccessGeneralPrayer(A('quad', { quad: 'g1012' }), [9], 'female')).toBe(false); // different bracket
  });
  it("a quad-scoped prayer is visible to grades within that quad's bracket+gender", () => {
    expect(canAccessGeneralPrayer(QB79, [7, 8, 9], 'male')).toBe(true);
    expect(canAccessGeneralPrayer(A('oversight', { quad: 'b79' }), [7, 8, 9], 'male')).toBe(true);
    expect(canAccessGeneralPrayer(QG79, [7, 8, 9], 'male')).toBe(false);
    expect(canAccessGeneralPrayer(QB1012, [7, 8, 9], 'male')).toBe(false); // non-overlapping bracket
  });

  it('L2: a null grades axis imposes no grade boundary (symmetric with the gender branch)', () => {
    // grades null, gender set: any grade may view it as long as gender matches.
    expect(canAccessGeneralPrayer(QG79, null, 'female')).toBe(true);
    expect(canAccessGeneralPrayer(QB79, null, 'female')).toBe(false);
    // grades set, gender null: grade must still overlap; any gender passes.
    expect(canAccessGeneralPrayer(QB79, [9], null)).toBe(true);
    expect(canAccessGeneralPrayer(QB1012, [9], null)).toBe(false);
    // both null is still the pre-existing "wide open" shortcut.
    expect(canAccessGeneralPrayer(QG79, null, null)).toBe(true);
  });
});

describe('canEditGeneralPrayer (audit L2, 17 Dec 2026)', () => {
  it('a Student leader changes only a general prayer it wrote; other logins are not narrowed', () => {
    const own = { createdByRole: 'leader', createdByLabel: 'T' };
    expect(canEditGeneralPrayer(A('leader'), own)).toBe(true);
    expect(canEditGeneralPrayer(A('leader'), { createdByRole: 'leader', createdByLabel: 'Sample Dummyton' })).toBe(false);
    expect(canEditGeneralPrayer(A('leader'), { createdByRole: 'admin', createdByLabel: 'T' })).toBe(false);
    expect(canEditGeneralPrayer(A('quad', { quad: 'g79' }), { createdByRole: 'admin', createdByLabel: 'X' })).toBe(true);
  });
});
