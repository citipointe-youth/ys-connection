// L1 T4 (G1-20): quad oversight reads its quad only; leader reads widen to leaders ticked for it in ID Checks (IA-78),
// writes do not. M3: a student update cannot leave the quad.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startMemoryServer } from './helpers/memory-server';

type S = { id: string; grade: number | null; gender: string; firstName: string; lastName: string };
type L = { id: string; fullName: string; gender: string | null; grades: number[] };

describe('quad oversight (seeded memory server)', () => {
  let srv: Awaited<ReturnType<typeof startMemoryServer>>;
  let leaders: L[] = [];
  const QO = 'oversightjuniorguys';
  const juniorBoy = (g: number | null, s: string) => s === 'male' && g != null && g >= 6 && g <= 9;
  beforeAll(async () => {
    srv = await startMemoryServer();
    leaders = (await srv.as('admin', 'GET', '/leaders')).body;
  }, 60_000);
  afterAll(async () => { await srv?.close(); });
  const leader = (n: string) => leaders.find((l) => l.fullName === n)!;

  it('students and at-risk: male grades 6-9 only', async () => {
    const st: S[] = (await srv.as(QO, 'GET', '/students')).body;
    expect(st.length).toBeGreaterThan(0);
    expect(st.every((s) => juniorBoy(s.grade, s.gender))).toBe(true);
    const ar = (await srv.as(QO, 'GET', '/at-risk')).body;
    const rows: S[] = Array.isArray(ar) ? ar : Object.values(ar).filter(Array.isArray).flat() as S[];
    expect(rows.every((s) => s.grade == null || juniorBoy(s.grade, s.gender))).toBe(true);
  });

  it('overview, trends, lifegroup stats, at-risk and follow-up = the quad login of the same quad', async () => {
    const jt = leader('James Thompson').id;
    for (const p of ['/overview', '/trends', '/lifegroups/stats', '/at-risk', `/connections/leader/${jt}/followup`]) {
      const a = await srv.as(QO, 'GET', p), b = await srv.as('juniorguys', 'GET', p);
      expect([p, a.status]).toEqual([p, 200]);
      const strip = (x: any) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'generatedAt' || k === 'elvantoId' ? undefined : v))); // L2 T23: quad oversight is keep in its quad, so it also gets elvantoId
      expect([p, strip(a.body)]).toEqual([p, strip(b.body)]);
    }
    expect((await srv.as(QO, 'GET', `/connections/leader/${leader('Rachel Green').id}/followup`)).status).toBe(403);
  });

  it('leaders: its quad plus the ticked Rachel Green; detail and pick list follow', async () => {
    const mine: L[] = (await srv.as(QO, 'GET', '/leaders')).body;
    const names = mine.map((l) => l.fullName).sort();
    expect(names).toContain('Rachel Green');
    expect(names).toContain('James Thompson');
    expect(names).not.toContain('David Kim');
    expect(names).not.toContain('Sarah Mitchell');
    expect((await srv.as(QO, 'GET', `/leaders/${leader('Rachel Green').id}`)).status).toBe(200);
    expect((await srv.as(QO, 'GET', `/leaders/${leader('David Kim').id}`)).status).toBe(403);
    const pick: L[] = (await srv.as(QO, 'GET', '/leaders?pick=1')).body;
    expect(pick.filter((l) => l.grades.some((g) => g >= 10)).map((l) => l.fullName)).toEqual(['Rachel Green']);
  });

  it('all-quad oversight: same as admin', async () => {
    for (const p of ['/students', '/leaders', '/overview']) {
      expect([p, (await srv.as('oversight', 'GET', p)).body]).toEqual([p, (await srv.as('admin', 'GET', p)).body]);
    }
  });

  it('M3: a student update cannot leave the quad', async () => {
    const st: S[] = (await srv.as(QO, 'GET', '/students')).body;
    const boy = st.find((s) => s.grade === 8)!;
    const r = await srv.as(QO, 'PATCH', `/students/${boy.id}`, { grade: 11, gender: 'female' });
    expect([r.status, r.body.error?.code ?? r.body.code]).toEqual([403, 'OUT_OF_SCOPE']);
    const again: S = (await srv.as('admin', 'GET', `/students/${boy.id}`)).body;
    expect([again.grade, again.gender]).toEqual([8, 'male']);
    expect((await srv.as(QO, 'PATCH', `/students/${boy.id}`, { grade: 9 })).status).toBe(200);
  });

  it('IA-78: a ticked out-of-quad leader is not writable', async () => {
    const rg = leader('Rachel Green');
    const r = await srv.as(QO, 'PATCH', `/leaders/${rg.id}`, { fullName: 'Rachel Dummyton' });
    expect([r.status, r.body.error?.code ?? r.body.code]).toEqual([403, 'OUT_OF_SCOPE']);
    const again: L = (await srv.as('admin', 'GET', `/leaders/${rg.id}`)).body;
    expect([again.fullName, again.gender, again.grades]).toEqual([rg.fullName, rg.gender, rg.grades]);
  });
});
