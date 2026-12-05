import { describe, it, expect } from 'vitest';
import { quadLabelFor, QUAD_USERNAMES } from '../core/types/enums';
import { buildTargetAccounts, planCohortAccountLayout } from '../services/cohort-account-layout';

// L1 T6a (decision 9): no Grade role. Simple ('none') has no cohort logins; Complex is the four quads.
describe('buildTargetAccounts', () => {
  it('Simple (none) yields no accounts', () => {
    expect(buildTargetAccounts('none')).toEqual([]);
  });

  it('Complex (grades-quads) is the 4 quads, named Junior/Senior Girls/Guys', () => {
    expect(buildTargetAccounts('grades-quads')).toEqual([
      { role: 'quad', username: 'juniorgirls', displayName: 'Junior Girls', quad: 'g79' },
      { role: 'quad', username: 'juniorguys', displayName: 'Junior Guys', quad: 'b79' },
      { role: 'quad', username: 'seniorgirls', displayName: 'Senior Girls', quad: 'g1012' },
      { role: 'quad', username: 'seniorguys', displayName: 'Senior Guys', quad: 'b1012' },
    ]);
  });
});

describe('planCohortAccountLayout', () => {
  it('everything to create when there are no existing accounts', () => {
    const plan = planCohortAccountLayout('grades-quads', []);
    expect(plan.toCreate).toHaveLength(4);
    expect(plan.toDeactivate).toHaveLength(0);
  });

  it('an existing account with a matching username is left alone (not re-created, not touched)', () => {
    const plan = planCohortAccountLayout('grades-quads', [{ id: 'u1', role: 'quad', email: 'juniorgirls', displayName: 'Custom', status: 'active' }]);
    expect(plan.toCreate.some((t) => t.username === 'juniorgirls')).toBe(false);
    expect(plan.toDeactivate).toHaveLength(0);
  });

  it('flags an active grade/quad account outside the target set for deactivation, never deletion; admin untouched', () => {
    const existing = [
      { id: 'u1', role: 'quad', email: 'juniorgirls', displayName: 'Girls Yr 7-9', status: 'active' },
      { id: 'u2', role: 'admin', email: 'admin', displayName: 'Admin', status: 'active' },
    ];
    expect(planCohortAccountLayout('none', existing).toDeactivate).toEqual([{ id: 'u1', username: 'juniorgirls', displayName: 'Girls Yr 7-9' }]);
  });

  it('an already-inactive out-of-target account is not re-flagged', () => {
    const plan = planCohortAccountLayout('none', [{ id: 'u1', role: 'quad', email: 'juniorgirls', displayName: 'x', status: 'inactive' }]);
    expect(plan.toDeactivate).toHaveLength(0);
  });

  it('username matching is case-insensitive', () => {
    const plan = planCohortAccountLayout('grades-quads', [{ id: 'u1', role: 'quad', email: 'JUNIORGIRLS', displayName: 'x', status: 'active' }]);
    expect(plan.toCreate.some((t) => t.username === 'juniorgirls')).toBe(false);
  });

  it('Complex flags the old grade accounts for deactivation', () => {
    const existing = [{ id: 'u1', role: 'grade', email: 'grade7g', displayName: 'Grade 7 Girls', status: 'active' }];
    expect(planCohortAccountLayout('grades-quads', existing).toDeactivate.map((d) => d.id)).toEqual(['u1']);
  });

  it('flags a username-matched quad account whose quad diverges, or whose role differs', () => {
    expect(planCohortAccountLayout('grades-quads', [{ id: 'u1', role: 'quad', email: 'juniorgirls', displayName: 'G', status: 'active', quad: 'b1012' }]).mismatched)
      .toEqual([{ id: 'u1', username: 'juniorgirls', displayName: 'G', reason: 'expected quad "g79", found "b1012"' }]);
    expect(planCohortAccountLayout('grades-quads', [{ id: 'u1', role: 'grade', email: 'juniorgirls', displayName: 'G', status: 'active' }]).mismatched[0]?.reason)
      .toBe('expected role "quad", found "grade"');
  });

  it('a correctly-matching or inactive account is never flagged', () => {
    const ok = (['g79', 'b79', 'g1012', 'b1012'] as const).map((q, i) =>
      ({ id: `q${i}`, role: 'quad', email: QUAD_USERNAMES[q], displayName: quadLabelFor(q), status: 'active', quad: q }));
    const plan = planCohortAccountLayout('grades-quads', ok);
    expect(plan).toMatchObject({ toCreate: [], toDeactivate: [], mismatched: [] });
    expect(planCohortAccountLayout('grades-quads', [{ ...ok[0]!, status: 'inactive', quad: 'b79' }]).mismatched).toHaveLength(0);
  });
});
