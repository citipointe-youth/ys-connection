// Leaders Discipleship A5 (the auth/PII seam): GET /id-checks/gifts is picks only, scoped, and decrypts for a non-ticked viewer
// without ever opening the tick-only routes. Spec 5.7, tests (a), (b), (c). Memory repos, fictional names, SECRETNOTE-* canaries.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  InMemoryLeaderRepository, InMemoryUserRepository, InMemoryConnectionRepository, InMemoryStudentRepository,
  InMemorySettingsRepository, InMemoryLifegroupRepository, InMemoryLifegroupWeekRepository, InMemoryServiceSessionRepository,
  InMemoryLifegroupLeaderAttendanceRepository,
} from '../repositories/in-memory/in-memory.repositories';
import { InMemoryIdCheckRepository } from '../repositories/in-memory/id-checks.repository';
import { makeIdCheckService, type IdCheckService } from '../services/id-check.service';
import { MinistryConfigSchema } from '../core/ministry-config';
import { GIFTS } from '../core/spiritual-gifts';
import type { Actor, User } from '../core/entities/user';
import type { Leader } from '../core/entities/leader';
import type { Student } from '../core/entities/student';
import { errorResponse } from '../api/middleware/error.middleware';
import { startMemoryServer } from './helpers/memory-server';

const NOW = new Date('2026-10-30T02:00:00Z');
const T = '2026-01-01T00:00:00.000Z';
const [A, B, C] = GIFTS.map((g) => g.key) as [string, string, string];
const S_GIFT = 'SECRETNOTE-gift', S_OTHER = 'SECRETNOTE-other', S_NEXT = 'SECRETNOTE-next';

let leaders: InMemoryLeaderRepository, users: InMemoryUserRepository, conns: InMemoryConnectionRepository;
let students: InMemoryStudentRepository, settings: InMemorySettingsRepository, repo: InMemoryIdCheckRepository;
let svc: IdCheckService;
let admin: Actor, ov1: Actor, ov2: Actor, qoG79: Actor;

const actorOf = (u: User): Actor => ({ id: u.id, role: u.role, displayName: u.displayName, grade: null, quad: u.quad ?? null });
async function addUser(name: string, role: User['role'], quad: string | null = null): Promise<User> {
  return users.save({ id: randomUUID(), displayName: name, email: name.toLowerCase().replace(/ /g, ''), role, status: 'active', quad, createdAt: T, updatedAt: T } as User);
}
async function addLeader(fullName: string, gender: Leader['gender'], grades: number[] = [], active = true): Promise<Leader> {
  return leaders.save({ id: randomUUID(), fullName, gender, grades, active, createdByGrade: null, smsTemplate: null, createdAt: T, updatedAt: T } as Leader);
}
async function connect(leader: Leader, grade: number) {
  const s = { id: randomUUID(), firstName: 'Kid', lastName: 'Codeman', gender: 'male', grade, quad: null, mobile: null, parentPhone: null,
    dateOfBirth: null, svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0, prevSvcAttended: 0, prevSvcTotal: 0,
    prevGrpAttended: 0, prevGrpTotal: 0, atRiskStatus: null, dataSource: null, graduatedAt: null, createdAt: T, updatedAt: T } as unknown as Student;
  await students.save(s);
  await conns.save({ id: randomUUID(), studentId: s.id, leaderId: leader.id, assignedByRole: 'admin', createdAt: T });
}
async function setModule(on: boolean) {
  await settings.updateSettings({ ministryConfig: MinistryConfigSchema.parse({ modules: { idChecks: on ? 'on' : 'off' } }) });
}
const tick = (who: Actor, ls: Leader[]) => svc.setAccess(admin, { userId: who.id, leaderIds: ls.map((l) => l.id), on: true });
const answers = (g1: string[], g2: string[] = [], g3: string[] = []) => ({
  gifts01: { asked: true, note: S_GIFT, picks: g1 }, gifts02: { asked: true, note: S_GIFT, picks: g2 }, gifts03: { asked: true, note: S_GIFT, picks: g3 },
  faith01: { asked: true, note: S_OTHER },
});
const check = (leaderId: string, heldOn: string, a: Record<string, unknown>) => ({ leaderId, kind: 'check', heldOn, finished: false, content: { answers: a, nextTime: S_NEXT } });
const code = (p: Promise<unknown>) => p.then(() => 'OK', (e) => errorResponse(e).body.code);

beforeEach(async () => {
  leaders = new InMemoryLeaderRepository(); users = new InMemoryUserRepository(); conns = new InMemoryConnectionRepository();
  students = new InMemoryStudentRepository(); settings = new InMemorySettingsRepository();
  repo = new InMemoryIdCheckRepository(async (id) => !!(await leaders.findById(id)));
  svc = makeIdCheckService({ repo, leaders, users, connections: conns, students, settings, now: () => NOW,
    lifegroupLeaderAttendance: new InMemoryLifegroupLeaderAttendanceRepository(), lifegroups: new InMemoryLifegroupRepository(),
    lifegroupWeeks: new InMemoryLifegroupWeekRepository(), sessions: new InMemoryServiceSessionRepository() });
  admin = actorOf(await addUser('Admin Sample', 'admin'));
  ov1 = actorOf(await addUser('Ovie Codeman', 'oversight'));
  ov2 = actorOf(await addUser('Ree Dummyton', 'oversight'));
  qoG79 = actorOf(await addUser('Sam Sample', 'oversight', 'g79'));
  await setModule(true);
});

describe('(a) a non-ticked viewer gets picks only', () => {
  it('exact keys, no secret in the reply, and the same viewer still gets 404 from leader()', async () => {
    const lead = await addLeader('Gina Sample', 'female', [9]);
    await tick(ov2, [lead]); // ov1 is NOT ticked
    await svc.upsert(ov2, randomUUID(), check(lead.id, '2026-10-20', answers([A], [B], [C])));
    const r = await svc.gifts(ov1);
    expect(Object.keys(r).sort()).toEqual(['gifts', 'leaders']);
    expect(r.gifts).toEqual(GIFTS);
    expect(r.leaders).toHaveLength(1);
    expect(Object.keys(r.leaders[0]!).sort()).toEqual(['checkedOn', 'leaderId', 'primary', 'secondary', 'seeking']);
    expect(r.leaders[0]).toEqual({ leaderId: lead.id, primary: [A], secondary: [B], seeking: [C], checkedOn: '2026-10-20' });
    const wire = JSON.stringify(r);
    for (const s of [S_GIFT, S_OTHER, S_NEXT, 'SECRETNOTE']) expect(wire).not.toContain(s);
    expect(await code(svc.leader(ov1, lead.id))).toBe('NOT_FOUND');
    await expect(svc.leader(ov1, lead.id)).rejects.toThrow('Leader not found');
  });
  it('a newer picks-free check does not hide older picks; a leader with no picks is omitted', async () => {
    const a = await addLeader('Gina Sample', 'female', [9]), b = await addLeader('Gus Dummyton', 'male', [9]);
    await tick(ov2, [a, b]);
    await svc.upsert(ov2, randomUUID(), check(a.id, '2026-09-01', answers([A])));
    await svc.upsert(ov2, randomUUID(), check(a.id, '2026-10-01', { faith01: { asked: true, note: S_OTHER } }));
    await svc.upsert(ov2, randomUUID(), check(b.id, '2026-10-01', { faith01: { asked: true, note: S_OTHER } }));
    const r = await svc.gifts(admin);
    expect(r.leaders.map((l) => [l.leaderId, l.checkedOn])).toEqual([[a.id, '2026-09-01']]);
  });
  it('an in-progress check counts', async () => {
    const lead = await addLeader('Gina Sample', 'female', [9]);
    await tick(ov2, [lead]);
    await svc.upsert(ov2, randomUUID(), { ...check(lead.id, '2026-10-20', answers([A])), finished: false });
    expect((await svc.gifts(ov1)).leaders.map((l) => l.leaderId)).toEqual([lead.id]);
  });
  it('module off = 404; quad, leader and checkin logins = 403', async () => {
    await setModule(false);
    expect(await code(svc.gifts(admin))).toBe('MODULE_DISABLED');
    await setModule(true);
    const quad = actorOf(await addUser('Quad Sample', 'quad', 'b79'));
    for (const role of ['quad', 'leader', 'checkin'] as const) {
      expect(await code(svc.gifts({ ...quad, role }))).toBe(role === 'quad' ? 'PIN_REQUIRED' : 'FORBIDDEN');
    }
  });
  it('an inactive leader is absent', async () => {
    const gone = await addLeader('Gone Codeman', 'male', [9], false);
    await repo.upsert({ id: randomUUID(), leaderId: gone.id, leaderName: gone.fullName, kind: 'check', heldOn: '2026-10-01', finished: true, authorId: ov2.id,
      authorName: ov2.displayName, createdAt: T, updatedAt: T, content: { answers: answers([A]), nextTime: '' } });
    expect((await svc.gifts(admin)).leaders).toEqual([]);
  });
  it('list() still returns only ticked leaders and now carries the static gifts', async () => {
    const a = await addLeader('Gina Sample', 'female', [9]);
    await addLeader('Gus Dummyton', 'male', [9]); // not ticked for ov1
    await tick(ov1, [a]);
    const r = await svc.list(ov1);
    expect(r.leaders.map((l) => l.id)).toEqual([a.id]);
    expect(r.gifts).toEqual(GIFTS);
  });
  it('scope first, then decrypt: a quad oversight login causes giftPicks on its ticked ids only', async () => {
    const mine = await addLeader('Gina Sample', 'female', [9]), snr = await addLeader('Sue Dummyton', 'female', [11]), guy = await addLeader('Gus Codeman', 'male', [9]);
    const noGender = await addLeader('Alex Codeman', null, [9]);
    const unticked = await addLeader('Gail Codeman', 'female', [8]);
    await tick(qoG79, [mine, snr]); // T11: unticked in-quad leader never reaches giftPicks; 17 Dec: a ticked one of another quad does
    const spy = vi.spyOn(repo, 'giftPicks');
    await svc.gifts(qoG79);
    expect(spy).toHaveBeenCalledTimes(1);
    expect([...spy.mock.calls[0]![0]].sort()).toEqual([mine.id, snr.id].sort());
    for (const l of [guy, noGender, unticked]) expect(spy.mock.calls[0]![0]).not.toContain(l.id);
  });
});

describe('(b) a quad login gets its ticked leaders', () => {
  it('exactly the ticked ones, whatever their quad, gender or grades', async () => {
    const viaGrades = await addLeader('Gina Sample', 'female', [8]);
    const viaStudent = await addLeader('Ree Sample', 'female', []);
    await connect(viaStudent, 9);
    const snrGirl = await addLeader('Sue Sample', 'female', [11]);
    const jnrGuy = await addLeader('Gus Sample', 'male', [8]);
    const noGender = await addLeader('Alex Codeman', null, [9]);
    const noGrades = await addLeader('Gail Dummyton', 'female', []);
    const all = [viaGrades, viaStudent, snrGirl, jnrGuy, noGender, noGrades];
    for (const l of all) await repo.upsert({ id: randomUUID(), leaderId: l.id, leaderName: l.fullName, kind: 'check', heldOn: '2026-10-01', finished: true,
      authorId: ov2.id, authorName: 'x', createdAt: T, updatedAt: T, content: { answers: answers([A]), nextTime: '' } });
    expect((await svc.gifts(qoG79)).leaders).toEqual([]); // T11: nothing ticked, nothing shown
    const ticked = [viaStudent, snrGirl, noGender];
    await tick(qoG79, ticked);
    const ids = (await svc.gifts(qoG79)).leaders.map((l) => l.leaderId).sort();
    expect(ids).toEqual(ticked.map((l) => l.id).sort());
    expect((await svc.gifts(admin)).leaders).toHaveLength(all.length);
    expect((await svc.gifts(ov1)).leaders).toHaveLength(all.length);
  });
});

describe('(b2) a soft genderPolicy does not widen a quad login (S2)', () => {
  it('g79 under soft policy gets no unticked Jnr Guys leader from gifts or the overview', async () => {
    await settings.updateSettings({ ministryConfig: MinistryConfigSchema.parse({ modules: { idChecks: 'on' }, structure: { genderPolicy: 'soft' } }) });
    const girl = await addLeader('Gina Sample', 'female', [8]);
    const guy = await addLeader('Gus Sample', 'male', [8]);
    for (const l of [girl, guy]) await repo.upsert({ id: randomUUID(), leaderId: l.id, leaderName: l.fullName, kind: 'check', heldOn: '2026-10-01', finished: true,
      authorId: ov2.id, authorName: 'x', createdAt: T, updatedAt: T, content: { answers: answers([A]), nextTime: '' } });
    await tick(qoG79, [girl]);
    expect((await svc.gifts(qoG79)).leaders.map((l) => l.leaderId)).toEqual([girl.id]);
    expect((await svc.overview(qoG79)).leaders.map((l) => l.id)).toEqual([girl.id]);
    expect((await svc.gifts(admin)).leaders).toHaveLength(2);
  });
});

describe('(c) detail, editor and export still 404 for a non-ticked leader, over HTTP', () => {
  let srv: Awaited<ReturnType<typeof startMemoryServer>>;
  afterAll(async () => { await srv?.close(); });
  it('byte-identical 404 bodies for unticked, missing and inactive; the gifts route lists the picks', async () => {
    srv = await startMemoryServer({ idChecks: 'on' });
    const { c } = srv;
    const lead = await c.repos.leaders.save({ id: randomUUID(), fullName: 'Gina Sample', gender: 'female', grades: [9], active: true, createdByGrade: null, smsTemplate: null, createdAt: T, updatedAt: T } as Leader);
    const off = await c.repos.leaders.save({ id: randomUUID(), fullName: 'Abe Codeman', gender: 'female', grades: [9], active: false, createdByGrade: null, smsTemplate: null, createdAt: T, updatedAt: T } as Leader);
    const missing = randomUUID();
    const users = await c.repos.users.findAll();
    const oversight = users.find((u) => u.email === 'oversight')!, oversight2 = users.find((u) => u.email === 'oversight2')!;
    await c.repos.idChecks.setTicks(oversight2.id, [lead.id, off.id], true);
    const entryOf = async (l: Leader) => { const id = randomUUID();
      await c.repos.idChecks.upsert({ id, leaderId: l.id, leaderName: l.fullName, kind: 'check', heldOn: '2026-10-20', finished: true, authorId: oversight2.id, authorName: 'Ree', createdAt: T, updatedAt: T,
        content: { answers: answers([A, B]), nextTime: S_NEXT } }); return id; };
    const [eLead, eOff] = [await entryOf(lead), await entryOf(off)];
    // the overview lists the unticked leader for ov1, who still cannot open it
    const ovw = await srv.as('oversight', 'GET', '/id-checks/overview');
    expect(ovw.status).toBe(200);
    expect(ovw.body.leaders.find((l: { id: string }) => l.id === lead.id)).toMatchObject({ ticked: false, inProgress: false });
    // gifts route: picks only
    const g = await srv.as('oversight', 'GET', '/id-checks/gifts');
    expect(g.status).toBe(200);
    expect(Object.keys(g.body).sort()).toEqual(['gifts', 'leaders']);
    expect(g.body.leaders.filter((l: { leaderId: string }) => l.leaderId === lead.id)).toEqual([{ leaderId: lead.id, primary: [A, B], secondary: [], seeking: [], checkedOn: '2026-10-20' }]);
    expect(JSON.stringify(g.body)).not.toContain('SECRETNOTE');
    expect(g.body.leaders.some((l: { leaderId: string }) => l.leaderId === off.id)).toBe(false);
    // the three tick-only routes
    const get = (id: string) => srv.as('oversight', 'GET', `/id-checks/leaders/${id}`);
    const put = (id: string) => srv.as('oversight', 'PUT', `/id-checks/entries/${randomUUID()}`, { leaderId: id, kind: 'note', heldOn: '2026-10-30', finished: false, content: { text: 'x' } });
    const del = (eid: string) => srv.as('oversight', 'DELETE', `/id-checks/entries/${eid}`);
    const same = (rs: { status: number; body: unknown }[]) => { expect(rs[0]!.status).toBe(404); expect(new Set(rs.map((r) => r.status + JSON.stringify(r.body))).size).toBe(1); };
    same([await get(lead.id), await get(missing), await get(off.id)]);
    same([await put(lead.id), await put(missing), await put(off.id)]);
    same([await del(eLead), await del(randomUUID()), await del(eOff)]);
    expect((await get(lead.id)).body.message ?? (await get(lead.id)).body.error).toContain('Leader not found');
    expect(JSON.stringify((await del(eLead)).body)).toContain('Entry not found');
    // IA-78 over HTTP: a quad oversight login ticked for an out-of-quad leader
    const snr = await c.repos.leaders.save({ id: randomUUID(), fullName: 'Sue Codeman', gender: 'female', grades: [11], active: true, createdByGrade: null, smsTemplate: null, createdAt: T, updatedAt: T } as Leader);
    const qo = users.find((u) => u.email === 'oversightjuniorguys')!;
    await c.repos.idChecks.setTicks(qo.id, [snr.id], true);
    const qoOv = await srv.as('oversightjuniorguys', 'GET', '/id-checks/overview');
    expect(qoOv.status).toBe(200);
    expect(qoOv.body.leaders.some((l: { id: string }) => l.id === snr.id)).toBe(true);
    const qoList = await srv.as('oversightjuniorguys', 'GET', '/id-checks');
    expect(qoList.body.leaders.map((l: { id: string }) => l.id)).toContain(snr.id);
    expect((await srv.as('oversightjuniorguys', 'GET', `/id-checks/leaders/${snr.id}`)).status).toBe(200);
    // a quad login and the module off
    expect((await srv.as('juniorguys', 'GET', '/id-checks/gifts')).status).toBe(403);
  });
  it('module off = 404 on the gifts route', async () => {
    const off = await startMemoryServer();
    try { expect((await off.as('oversight', 'GET', '/id-checks/gifts')).status).toBe(404); } finally { await off.close(); }
  });
});
