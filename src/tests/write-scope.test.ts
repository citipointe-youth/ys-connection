// L1 T12 (BK-X1, BK-?1 A, X5): one write guard; every write route is classed.
import { describe, it, expect, vi } from 'vitest';
import { makeWriteScope, applyWriteGuard } from '../services/write-scope';
import { InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryConnectionRepository, InMemorySettingsRepository } from '../repositories/in-memory';
import { buildContainer } from '../container';
import { buildRoutes } from '../api/http/router';
import type { Actor } from '../core/entities/user';
import type { Route } from '../api/http/types';

const T0 = '2026-10-01T00:00:00.000Z';
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const S_JBOY = u(101), S_SGIRL = u(102), L_JAMES = u(301), L_RACHEL = u(302), MISSING = u(999);
const actor = (role: string, o: Partial<Actor> = {}): Actor =>
  ({ id: u(1), role: role as Actor['role'], displayName: 'Sample', grade: null, quad: null, gender: null, leaderId: null, ...o });
const ADMIN = actor('admin'), OVERSIGHT = actor('oversight');
const QO_JG = actor('oversight', { quad: 'b79', gender: 'male' });
const JUNIORGUYS = actor('quad', { quad: 'b79', gender: 'male' });
const JUNIOR = actor('leader', { leaderId: L_JAMES });

async function setup() {
  const students = new InMemoryStudentRepository(), leaders = new InMemoryLeaderRepository();
  const connections = new InMemoryConnectionRepository(), settings = new InMemorySettingsRepository();
  for (const r of [students, leaders, connections, settings]) await r.init();
  for (const [id, grade, gender] of [[S_JBOY, 8, 'male'], [S_SGIRL, 11, 'female']] as const) {
    await students.save({ id, firstName: 'Sample', lastName: 'Dummyton', grade, gender, createdAt: T0, updatedAt: T0 } as never);
  }
  for (const [id, gender, grades] of [[L_JAMES, 'male', [7, 8]], [L_RACHEL, 'female', [10, 11]]] as const) {
    await leaders.save({ id, fullName: 'Sample Codeman', gender, grades: [...grades], active: true, createdByGrade: null, smsTemplate: null, createdAt: T0, updatedAt: T0 } as never);
  }
  await connections.save({ id: u(501), studentId: S_JBOY, leaderId: L_JAMES, assignedByRole: 'admin', createdAt: T0 } as never);
  const deps = { students, leaders, connections, settings };
  return { ws: makeWriteScope(deps), deps };
}
const OUT = { statusCode: 403, code: 'OUT_OF_SCOPE', message: 'This is not in your group.' };

describe('makeWriteScope.assert', () => {
  it('quad oversight b79: its quad only; an unknown id passes through to the service', async () => {
    const { ws } = await setup();
    await expect(ws.assert(QO_JG, { students: [S_SGIRL] })).rejects.toMatchObject(OUT);
    await expect(ws.assert(QO_JG, { students: [S_JBOY] })).resolves.toBeUndefined();
    await expect(ws.assert(QO_JG, { students: [MISSING], leaders: [MISSING] })).resolves.toBeUndefined();
    await expect(ws.assert(QO_JG, { leaders: [L_RACHEL] })).rejects.toMatchObject(OUT); // IA-78: ticked or not
    await expect(ws.assert(QO_JG, { cohort: { grade: 11, gender: 'female' } })).rejects.toMatchObject(OUT);
    await expect(ws.assert(QO_JG, { cohort: { grade: 8, gender: 'male' } })).resolves.toBeUndefined();
  });
  it('quad login: junior-guy student with a senior leader is refused', async () => {
    const { ws } = await setup();
    await expect(ws.assert(JUNIORGUYS, { students: [S_JBOY], leaders: [L_RACHEL] })).rejects.toMatchObject(OUT);
    await expect(ws.assert(JUNIORGUYS, { students: [S_JBOY], leaders: [L_JAMES] })).resolves.toBeUndefined();
  });
  it('junior leader: own connected students and own leader record only', async () => {
    const { ws } = await setup();
    await expect(ws.assert(JUNIOR, { students: [S_SGIRL] })).rejects.toMatchObject(OUT);
    await expect(ws.assert(JUNIOR, { students: [S_JBOY] })).resolves.toBeUndefined();
    await expect(ws.assert(JUNIOR, { leaders: [L_JAMES] })).resolves.toBeUndefined();
    await expect(ws.assert(JUNIOR, { leaders: [L_RACHEL] })).rejects.toMatchObject(OUT);
    await expect(ws.assert(JUNIOR, { cohort: { grade: 8, gender: 'male' } })).rejects.toMatchObject(OUT);
  });
  it('admin and all-quad oversight: any ids, no repo read; non-string ids are ignored', async () => {
    const { ws, deps } = await setup();
    const spies = [vi.spyOn(deps.students, 'findById'), vi.spyOn(deps.leaders, 'findById'), vi.spyOn(deps.settings, 'getSettings')];
    for (const a of [ADMIN, OVERSIGHT]) await expect(ws.assert(a, { students: [S_SGIRL], leaders: [L_RACHEL], cohort: { grade: 11, gender: 'female' } })).resolves.toBeUndefined();
    expect(spies.every((s) => s.mock.calls.length === 0)).toBe(true);
    await expect(ws.assert(QO_JG, { students: [42, null, { id: S_SGIRL }] })).resolves.toBeUndefined();
  });
});

describe('applyWriteGuard', () => {
  it('S2: an unclassed write route throws at startup', async () => {
    const { ws } = await setup();
    expect(() => applyWriteGuard([{ method: 'POST', path: '/x', auth: true, handler: async () => ({}) }], ws)).toThrow(/POST \/x/);
    expect(() => applyWriteGuard([{ method: 'GET', path: '/x', auth: true, handler: async () => ({}) }], ws)).not.toThrow();
  });
  it('a target route runs the guard before the handler', async () => {
    const { ws } = await setup();
    const handler = vi.fn(async () => ({ ok: true }));
    const [r] = applyWriteGuard([{ method: 'POST', path: '/x', auth: true, scope: { target: (q) => ({ students: [(q.body as { s: string }).s] }) }, handler }], ws);
    await expect(r!.handler({ ctx: QO_JG, params: {}, query: {}, body: { s: S_SGIRL } } as never)).rejects.toMatchObject(OUT);
    expect(handler).not.toHaveBeenCalled();
    await expect(r!.handler({ ctx: QO_JG, params: {}, query: {}, body: { s: S_JBOY } } as never)).resolves.toEqual({ ok: true });
  });
});

describe('every write route is classed', () => {
  it('completeness, why text, the ruling set, logout by service', async () => {
    const routes: Route[] = buildRoutes((await buildContainer()).services);
    const writes = routes.filter((r) => r.auth === true && r.method !== 'GET');
    expect(writes.filter((r) => !r.scope).map((r) => `${r.method} ${r.path}`)).toEqual([]);
    for (const r of writes) if (r.scope && 'by' in r.scope) expect(r.scope.why.length, `${r.method} ${r.path}`).toBeGreaterThan(0);
    const key = (r: Route) => `${r.method} ${r.path}`;
    const ruling = writes.filter((r) => r.scope && 'by' in r.scope && r.scope.by === 'ruling').map(key).sort();
    const expected = writes.map(key).filter((k) => k === 'POST /admin/errors/client' || k === 'POST /intake/new-youth' || k === 'POST /intake/new-people' /* L5 */
      || (/^\w+ \/bus\//.test(k) && k !== 'POST /bus/google-check')).sort();
    expect(ruling).toEqual(expected);
    expect(ruling.length).toBeGreaterThan(20);
    // Review R2: an open write route is only setup, login or a console /sync route (fail closed covers auth: true only).
    const open = routes.filter((r) => r.auth === false && r.method !== 'GET' && !r.sync).map(key).sort();
    expect(open).toEqual(['POST /auth/login', 'POST /setup/admin']);
    const logout = writes.find((r) => key(r) === 'POST /auth/logout')!;
    expect(logout.scope).toMatchObject({ by: 'service' });
  });
});
