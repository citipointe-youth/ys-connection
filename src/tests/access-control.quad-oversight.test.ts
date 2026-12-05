// L1 T3 (G1-20, VA-B7): quad oversight (oversight with a quad) in access-control.
import { describe, it, expect, afterAll } from 'vitest';
import type { Actor } from '../core/entities/user';
import {
  can, canAccessGrade, canAccessStudent, leaderInScope, canSeeDncPhones, receivesNoticePush, canEditGroupMembers,
  quadOversightLogins, seesAll, isQuadOversight, cohortScoped,
} from '../services/access-control';
import { startMemoryServer } from './helpers/memory-server';

const A = (role: string, quad: string | null = null): Actor => ({ id: `${role}-${quad}`, role: role as any, displayName: 'T', grade: null, quad: quad as any, gender: null });
const QO = A('oversight', 'b79');
const O = A('oversight');
const QUAD = A('quad', 'b79');
const seniorGirlLeader = { id: 'L-sg', gender: 'female', grades: [10, 11] };

describe('quad oversight predicates', () => {
  it('seesAll / isQuadOversight / cohortScoped', () => {
    expect([seesAll(A('admin')), seesAll(O), seesAll(QO), seesAll(QUAD)]).toEqual([true, true, false, false]);
    expect([isQuadOversight(QO), isQuadOversight(O)]).toEqual([true, false]);
    expect([cohortScoped(QO), cohortScoped(QUAD), cohortScoped(O)]).toEqual([true, true, false]);
  });
  it('grade and student access follow its quad', () => {
    expect(canAccessGrade(QO, 8)).toBe(true);
    expect(canAccessGrade(QO, 10)).toBe(false);
    expect(canAccessGrade(QO, null)).toBe(false);
    expect(canAccessGrade(O, null)).toBe(true);
    expect(canAccessStudent(QO, 8, 'female')).toBe(false);
    expect(canAccessStudent(QO, 8, 'male')).toBe(true);
    expect(canAccessStudent(QO, 6, 'male', { gradeMin: 6 })).toBe(true);
    expect(canAccessStudent(QO, 6, 'male', { gradeMin: 7 })).toBe(false);
  });
  it('leaderInScope: own quad, or ticked via extra', () => {
    expect(leaderInScope(QO, seniorGirlLeader)).toBe(false);
    expect(leaderInScope(QO, seniorGirlLeader, undefined, new Set(['L-sg']))).toBe(true);
    expect(leaderInScope(O, seniorGirlLeader)).toBe(true);
    expect(leaderInScope(QO, { id: 'L-jb', gender: 'male', grades: [8] })).toBe(true);
  });
  it('can(): quad oversight cannot import (VA-B7), keeps the rest', () => {
    expect(can(QO, 'import:run')).toBe(false);
    expect(can(O, 'import:run')).toBe(true);
    expect(can(QO, 'notice:write')).toBe(true);
    expect(can(QO, 'bus:analysis')).toBe(true);
    expect(can(QUAD, 'import:run')).toBe(false);
  });
  it('DNC phones: per student for quad oversight; none without a student', () => {
    expect(canSeeDncPhones(QO, { grade: 8, gender: 'male' })).toBe(true);
    expect(canSeeDncPhones(QO, { grade: 11, gender: 'male' })).toBe(false);
    expect(canSeeDncPhones(QO)).toBe(false);
    expect(canSeeDncPhones(O)).toBe(true);
    expect(canSeeDncPhones(QUAD, { grade: 8, gender: 'male' })).toBe(false);
    // review X4: the structure is honoured (Include Grade 6 off: a Grade 6 boy is not junior)
    expect(canSeeDncPhones(QO, { grade: 6, gender: 'male' }, { gradeMin: 7, gradeMax: 12 } as never)).toBe(false);
  });
  it('notice push follows its quad', () => {
    expect(receivesNoticePush({ role: 'oversight', quad: 'g79', status: 'active' }, ['b79'])).toBe(false);
    expect(receivesNoticePush({ role: 'oversight', quad: 'g79', status: 'active' }, ['g79'])).toBe(true);
    expect(receivesNoticePush({ role: 'oversight', quad: null, status: 'active' }, ['b79'])).toBe(true);
  });
  it('group member edit = the groups it can see', () => {
    expect(canEditGroupMembers(QO, false, true)).toBe(true);
    expect(canEditGroupMembers(QO, false, false)).toBe(false);
  });
  it('quadOversightLogins: active oversight rows of that quad only', () => {
    const users = [
      { id: '1', role: 'oversight' as const, quad: 'g79', status: 'active' },
      { id: '2', role: 'oversight' as const, quad: 'g79', status: 'inactive' },
      { id: '3', role: 'oversight' as const, quad: null, status: 'active' },
      { id: '4', role: 'quad' as const, quad: 'g79', status: 'active' },
      { id: '5', role: 'oversight' as const, quad: 'b79', status: 'active' },
    ];
    expect(quadOversightLogins(users, 'g79').map((u) => u.id)).toEqual(['1']);
  });
});

describe('VA-B7 route pin', () => {
  let srv: Awaited<ReturnType<typeof startMemoryServer>>;
  afterAll(async () => { await srv?.close(); });
  it('GET /import/history as a quad login -> 403', async () => {
    srv = await startMemoryServer();
    expect((await srv.as('juniorguys', 'GET', '/import/history')).status).toBe(403);
  });
});
