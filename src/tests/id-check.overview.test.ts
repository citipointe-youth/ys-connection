// Leaders Discipleship T0.1: GET /id-checks/overview service (spec 4.1). Memory repos, fictional names only.
import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  InMemoryLeaderRepository, InMemoryUserRepository, InMemoryConnectionRepository, InMemoryStudentRepository,
  InMemorySettingsRepository, InMemoryLifegroupRepository, InMemoryLifegroupWeekRepository, InMemoryServiceSessionRepository,
  InMemoryLifegroupLeaderAttendanceRepository,
} from '../repositories/in-memory/in-memory.repositories';
import { InMemoryIdCheckRepository } from '../repositories/in-memory/id-checks.repository';
import { makeIdCheckService, type IdCheckService } from '../services/id-check.service';
import { MinistryConfigSchema } from '../core/ministry-config';
import type { Actor, User } from '../core/entities/user';
import type { Leader } from '../core/entities/leader';
import type { Student } from '../core/entities/student';
import { errorResponse } from '../api/middleware/error.middleware';

const NOW = new Date('2026-10-30T02:00:00Z');
const T = '2026-01-01T00:00:00.000Z';

let leaders: InMemoryLeaderRepository, users: InMemoryUserRepository, conns: InMemoryConnectionRepository;
let students: InMemoryStudentRepository, settings: InMemorySettingsRepository, repo: InMemoryIdCheckRepository;
let svc: IdCheckService;
let admin: Actor, ov1: Actor, ov2: Actor, qoG79: Actor, qoB1012: Actor;

const actorOf = (u: User): Actor => ({ id: u.id, role: u.role, displayName: u.displayName, grade: null, quad: u.quad ?? null });
async function addUser(name: string, role: User['role'], quad: string | null = null, status: User['status'] = 'active'): Promise<User> {
  return users.save({ id: randomUUID(), displayName: name, email: name.toLowerCase().replace(/ /g, ''), role, status,
    quad, createdAt: T, updatedAt: T } as User);
}
async function addLeader(fullName: string, gender: Leader['gender'], grades: number[] = [], active = true): Promise<Leader> {
  return leaders.save({ id: randomUUID(), fullName, gender, grades, active, createdByGrade: null, smsTemplate: null,
    createdAt: T, updatedAt: T } as Leader);
}
async function connect(leader: Leader, grade: number) {
  const s = { id: randomUUID(), firstName: 'Kid', lastName: 'Codeman', gender: 'male', grade, quad: null, mobile: null,
    parentPhone: null, dateOfBirth: null, svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0,
    prevSvcAttended: 0, prevSvcTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0, atRiskStatus: null, dataSource: null,
    graduatedAt: null, createdAt: T, updatedAt: T } as unknown as Student;
  await students.save(s);
  await conns.save({ id: randomUUID(), studentId: s.id, leaderId: leader.id, assignedByRole: 'admin', createdAt: T });
}
async function setModule(on: boolean) {
  await settings.updateSettings({ ministryConfig: MinistryConfigSchema.parse({ modules: { idChecks: on ? 'on' : 'off' } }) });
}
const tick = (who: Actor, ls: Leader[], on = true) => svc.setAccess(admin, { userId: who.id, leaderIds: ls.map((l) => l.id), on });
const check = (leaderId: string, heldOn: string, finished: boolean) => ({
  leaderId, kind: 'check', heldOn, finished, content: { answers: { faith01: { asked: true, note: 'SECRETNOTE-overview' } }, nextTime: '' },
});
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
  qoB1012 = actorOf(await addUser('Abe Dummyton', 'oversight', 'b1012'));
  await setModule(true);
});

describe('overview: admin and all-quad oversight', () => {
  it('lists every active leader incl. unticked; ticked is the caller own tick only', async () => {
    const a = await addLeader('Gina Sample', 'female', [9]);
    const b = await addLeader('Sample Dummyton', 'male', [11]);
    const gone = await addLeader('Gone Codeman', 'male', [9], false);
    await tick(admin, [a]); await tick(ov1, [b]);
    const r = await svc.overview(admin);
    expect(r.leaders.map((l) => l.id).sort()).toEqual([a.id, b.id].sort());
    expect(r.leaders.some((l) => l.id === gone.id)).toBe(false);
    expect(r.leaders.find((l) => l.id === a.id)!.ticked).toBe(true);
    expect(r.leaders.find((l) => l.id === b.id)!.ticked).toBe(false);
    expect(r.viewerQuad).toBeNull();
    expect(r.today).toBe('2026-10-30');
    expect(r.rhythm.intervalMonths).toBeGreaterThan(0);
  });
  it('unticked row: inProgress false, no author key, no entry id, no note text', async () => {
    const a = await addLeader('Gina Sample', 'female', [9]);
    await tick(ov1, [a]);
    const entryId = randomUUID();
    await svc.upsert(ov1, entryId, check(a.id, '2026-10-20', false));
    const row = (await svc.overview(admin)).leaders[0]!;
    expect(row.ticked).toBe(false);
    expect(row.inProgress).toBe(false);
    expect(Object.keys(row)).not.toContain('authorName');
    const s = JSON.stringify(row);
    expect(s).not.toContain(entryId);
    expect(s).not.toContain('SECRETNOTE-overview');
    // ticked caller gets the boolean
    await tick(admin, [a]);
    expect((await svc.overview(admin)).leaders[0]!.inProgress).toBe(true);
    expect(typeof (await svc.overview(admin)).leaders[0]!.inProgress).toBe('boolean');
  });
  it('list() rows carry grades unioned with Leader.grades (N3)', async () => {
    const a = await addLeader('Gina Sample', 'female', [9]);
    await tick(ov1, [a]);
    expect((await svc.list(ov1)).leaders[0]!.grades).toEqual([9]);
  });
  it('lastCheckOn is the newest finished check', async () => {
    const a = await addLeader('Gina Sample', 'female', [9]);
    await tick(ov1, [a]);
    await svc.upsert(ov1, randomUUID(), check(a.id, '2026-08-01', true));
    await svc.upsert(ov1, randomUUID(), check(a.id, '2026-09-10', true));
    await svc.upsert(ov1, randomUUID(), check(a.id, '2026-10-20', false));
    expect((await svc.overview(admin)).leaders[0]!.lastCheckOn).toBe('2026-09-10');
  });
  it('grades: connected students unioned with Leader.grades; groups from leaderQuads', async () => {
    const viaStudent = await addLeader('Via Student', 'female', []);
    await connect(viaStudent, 9);
    const viaGrades = await addLeader('Via Grades', 'female', [11]);
    const both = await addLeader('Both Sample', 'male', [10]);
    await connect(both, 8);
    const rows = new Map((await svc.overview(admin)).leaders.map((l) => [l.id, l]));
    expect(rows.get(viaStudent.id)!.groups).toEqual(['g79']);
    expect(rows.get(viaGrades.id)!.grades).toEqual([11]);
    expect(rows.get(viaGrades.id)!.groups).toEqual(['g1012']);
    expect(rows.get(both.id)!.grades).toEqual([8, 10]);
    expect(rows.get(both.id)!.groups).toEqual(['b79', 'b1012']);
  });
  it('oversight chips: active oversight/admin ticks only, sorted by name; demoted account gives none', async () => {
    const a = await addLeader('Gina Sample', 'female', [9]);
    await tick(ov2, [a]); await tick(ov1, [a]); await tick(admin, [a]);
    let row = (await svc.overview(admin)).leaders[0]!;
    expect(row.oversight.map((o) => o.name)).toEqual(['Admin Sample', 'Ovie Codeman', 'Ree Dummyton']);
    expect(row.oversight.map((o) => o.initials)).toEqual(['AS', 'OC', 'RD']);
    expect(row.oversight[0]!.userId).toBe(admin.id);
    const u = (await users.findById(ov1.id))!;
    await users.save({ ...u, role: 'quad', quad: 'b79' });
    row = (await svc.overview(admin)).leaders[0]!;
    expect(row.oversight.map((o) => o.name)).toEqual(['Admin Sample', 'Ree Dummyton']);
  });
});

describe('overview: quad oversight', () => {
  it('sees only its own quad; leaders with no gender or no grades are absent (present for admin)', async () => {
    const jg = await addLeader('Gina Sample', 'female', [9]);
    const jb = await addLeader('Sample Dummyton', 'male', [9]);
    const sg = await addLeader('Sue Codeman', 'female', [11]);
    const noGender = await addLeader('Alex Codeman', null, [9]);
    const noGrades = await addLeader('Bea Codeman', 'female', []);
    const viaStudent = await addLeader('Bea Dummyton', 'female', []);
    await connect(viaStudent, 8);
    await tick(qoG79, [jg, jb, sg, noGender, noGrades, viaStudent]); // T11: ticked AND in scope
    await tick(qoB1012, [jg, jb, sg, noGender, noGrades, viaStudent]);
    const r = await svc.overview(qoG79);
    expect(r.viewerQuad).toBe('g79');
    expect(r.leaders.map((l) => l.id).sort()).toEqual([jg.id, viaStudent.id].sort());
    const all = (await svc.overview(admin)).leaders.map((l) => l.id);
    for (const l of [noGender, noGrades, jb, sg]) expect(all).toContain(l.id);
    expect((await svc.overview(qoB1012)).leaders.map((l) => l.id)).toEqual([]);
  });
  it('T11: sees only the leaders ticked for it; an unticked in-quad leader is absent; admin and all-quad oversight unchanged', async () => {
    const a = await addLeader('Gina Sample', 'female', [9]), b = await addLeader('Gail Codeman', 'female', [8]);
    expect((await svc.overview(qoG79)).leaders).toEqual([]);
    await tick(qoG79, [a]);
    const r = await svc.overview(qoG79);
    expect(r.leaders.map((l) => l.id)).toEqual([a.id]);
    expect(r.leaders[0]!.ticked).toBe(true);
    expect((await svc.overview(admin)).leaders.map((l) => l.id).sort()).toEqual([a.id, b.id].sort());
    expect((await svc.overview(ov1)).leaders.map((l) => l.id).sort()).toEqual([a.id, b.id].sort());
  });
  it('IA-78: a tick for an out-of-quad leader is absent from the overview, present in list(), leader() works', async () => {
    const snr = await addLeader('Sue Codeman', 'female', [11]);
    await tick(qoG79, [snr]);
    expect((await svc.overview(qoG79)).leaders).toEqual([]);
    expect((await svc.list(qoG79)).leaders.map((l) => l.id)).toEqual([snr.id]);
    expect((await svc.leader(qoG79, snr.id)).leader.id).toBe(snr.id);
  });
});

describe('overview: gates', () => {
  it('module off = MODULE_DISABLED', async () => {
    await setModule(false);
    expect(await code(svc.overview(admin))).toBe('MODULE_DISABLED');
  });
  it('quad / leader / checkin = FORBIDDEN', async () => {
    for (const role of ['quad', 'leader', 'checkin'] as const) {
      expect(await code(svc.overview({ ...ov1, role, quad: role === 'quad' ? 'b79' : null }))).toBe('FORBIDDEN');
    }
  });
  it('the gifts route is live after the module check', async () => {
    expect(await code(svc.gifts(admin))).toBe('OK');
    await setModule(false);
    expect(await code(svc.gifts(admin))).toBe('MODULE_DISABLED');
  });
});
