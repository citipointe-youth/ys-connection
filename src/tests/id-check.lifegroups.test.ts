// Leaders Discipleship lane B: GET /id-checks/lifegroups service (spec 6.3, tests b, e, g). Memory repos, fictional names only.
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
import { errorResponse } from '../api/middleware/error.middleware';
import { startMemoryServer } from './helpers/memory-server';
import { hashPassword } from '../utils/crypto';
import type { AddressInfo } from 'node:net';
import type { AuthService } from '../services/auth.service';
import { createApp } from '../api/http/express-adapter';
import { buildRoutes } from '../api/http/router';

const NOW = new Date('2026-03-20T02:00:00Z');
const T = '2026-01-01T00:00:00.000Z';
// Two terms (Friday service day, Saturday week starts): previous = Jan, current = late Feb to Mar.
const PREV = ['2026-01-03', '2026-01-10', '2026-01-17'];
const CUR = ['2026-02-28', '2026-03-07', '2026-03-14'];
const FRIDAY_OF = (sat: string) => new Date(Date.parse(sat + 'T00:00:00Z') + 6 * 86_400_000).toISOString().slice(0, 10);

let leaders: InMemoryLeaderRepository, users: InMemoryUserRepository, settings: InMemorySettingsRepository;
let lgs: InMemoryLifegroupRepository, weeks: InMemoryLifegroupWeekRepository, sessions: InMemoryServiceSessionRepository;
let marks: InMemoryLifegroupLeaderAttendanceRepository, conns: InMemoryConnectionRepository, students: InMemoryStudentRepository;
let svc: IdCheckService;
let admin: Actor, ov: Actor, qoG79: Actor;

const actorOf = (u: User): Actor => ({ id: u.id, role: u.role, displayName: u.displayName, grade: null, quad: u.quad ?? null });
async function addUser(name: string, role: User['role'], quad: string | null = null): Promise<User> {
  return users.save({ id: randomUUID(), displayName: name, email: name.toLowerCase().replace(/ /g, ''), role, status: 'active', quad, createdAt: T, updatedAt: T } as User);
}
async function addLeader(fullName: string, gender: Leader['gender'], grades: number[] = [], active = true): Promise<Leader> {
  return leaders.save({ id: randomUUID(), fullName, gender, grades, active, createdByGrade: null, smsTemplate: null, createdAt: T, updatedAt: T } as Leader);
}
async function addGroup(fullName: string) {
  const g = { id: randomUUID(), fullName, shortName: fullName, grade: null, gender: null, quad: null, createdAt: T };
  await lgs.save(g as any);
  return g;
}
const mark = (l: Leader, g: { id: string }, weekStart: string, attended: boolean) =>
  marks.saveMany([{ leaderId: l.id, lifegroupId: g.id, weekStart, attended }]);
async function seedSessions(dates: string[]) {
  for (const [i, d] of dates.entries()) {
    await sessions.save({ id: randomUUID(), importId: null, sessionDate: FRIDAY_OF(d), sessionName: 'Friday', isRegular: true, isValid: true, totalAttendance: 50, sortOrder: i, createdAt: T });
  }
}
const tick = (who: Actor, ls: Leader[]) => svc.setAccess(admin, { userId: who.id, leaderIds: ls.map((l) => l.id), on: true });
const code = (p: Promise<unknown>) => p.then(() => 'OK', (e) => errorResponse(e).body.code);
const lg = (a: Actor, q: unknown = {}) => svc.lifegroups(a, q) as Promise<any>;

beforeEach(async () => {
  leaders = new InMemoryLeaderRepository(); users = new InMemoryUserRepository(); conns = new InMemoryConnectionRepository();
  students = new InMemoryStudentRepository(); settings = new InMemorySettingsRepository();
  lgs = new InMemoryLifegroupRepository(); weeks = new InMemoryLifegroupWeekRepository(); sessions = new InMemoryServiceSessionRepository();
  marks = new InMemoryLifegroupLeaderAttendanceRepository();
  const repo = new InMemoryIdCheckRepository(async (id) => !!(await leaders.findById(id)));
  svc = makeIdCheckService({ repo, leaders, users, connections: conns, students, settings, now: () => NOW,
    lifegroupLeaderAttendance: marks, lifegroups: lgs, lifegroupWeeks: weeks, sessions });
  admin = actorOf(await addUser('Admin Sample', 'admin'));
  ov = actorOf(await addUser('Ovie Codeman', 'oversight'));
  qoG79 = actorOf(await addUser('Sam Sample', 'oversight', 'g79'));
  await settings.updateSettings({ ministryConfig: MinistryConfigSchema.parse({ modules: { idChecks: 'on' } }) });
});

describe('lifegroups service: quad oversight scope (b)', () => {
  it('g79 gets own leaders plus visitors; ?group is ignored; students-only and grades-only leaders both appear', async () => {
    const J = await addGroup('Junior Girls - Sample'), S = await addGroup('Senior Girls - Sample');
    await seedSessions(CUR);
    const viaGrades = await addLeader('Gina Sample', 'female', [9]);
    const viaStudent = await addLeader('Ree Dummyton', 'female', []);
    await students.save({ id: 's1', firstName: 'Kid', lastName: 'Codeman', gender: 'female', grade: 8, graduatedAt: null } as any);
    await conns.save({ id: 'c1', studentId: 's1', leaderId: viaStudent.id, assignedByRole: 'admin', createdAt: T });
    const snrGuy = await addLeader('Sam Codeman', 'male', [11]);
    const bare = await addLeader('Nobody Sample', null, []);
    for (const l of [viaGrades, viaStudent]) await mark(l, J, CUR[0]!, true);
    await mark(snrGuy, S, CUR[0]!, true); await mark(bare, S, CUR[0]!, true);
    await tick(qoG79, [viaGrades, viaStudent, snrGuy, bare]);
    const r = await lg(qoG79, { group: 'b79' });
    expect(r.viewerQuad).toBe('g79');
    expect(r.leaders.map((l: any) => l.name).sort()).toEqual(['Gina Sample', 'Ree Dummyton']);
    const all = await lg(admin);
    expect(all.leaders.map((l: any) => l.name)).toContain('Nobody Sample'); // present under All for admin
    const b79 = await lg(admin, { group: 'b79' });
    expect(b79.leaders.map((l: any) => l.name)).not.toContain('Gina Sample');
  });

  it('a Snr leader attending a Jnr group shows to g79 as a visitor with the visited column', async () => {
    const J = await addGroup('Junior Girls - Sample'), S = await addGroup('Senior Girls - Sample');
    await seedSessions(CUR);
    const own = await addLeader('Gina Sample', 'female', [9]), snr = await addLeader('Sue Sample', 'female', [11]);
    await mark(own, J, CUR[0]!, true); await mark(snr, J, CUR[0]!, true); await mark(snr, S, CUR[0]!, true);
    await tick(qoG79, [own, snr]);
    const r = await lg(qoG79);
    expect(r.leaders.find((l: any) => l.name === 'Sue Sample')).toMatchObject({ visitor: true, groups: ['g1012'] });
    expect(r.lifegroups.map((g: any) => [g.name, g.visiting])).toEqual([['Junior Girls - Sample', false], ['Senior Girls - Sample', true]]);
  });

  it('an inactive leader with attended rows is absent from rows, visitors and onRoll, under all and g79', async () => {
    const J = await addGroup('Junior Girls - Sample');
    await seedSessions(CUR);
    const live = await addLeader('Gina Sample', 'female', [9]);
    const gone = await addLeader('Gone Codeman', 'female', [11], false);
    await mark(live, J, CUR[0]!, true); await mark(gone, J, CUR[0]!, true);
    await tick(qoG79, [live]);
    for (const r of [await lg(admin), await lg(qoG79), await lg(admin, { group: 'g79' })]) {
      expect(r.leaders.map((l: any) => l.name)).toEqual(['Gina Sample']);
      expect(r.lifegroups[0].onRoll).toBe(1);
    }
  });
});

describe('lifegroups service: T11 quad oversight sees only ticked leaders', () => {
  it('unticked own leaders and unticked visitors are absent; the visited column of a ticked leader stays; admin and all-quad oversight unchanged', async () => {
    const J = await addGroup('Junior Girls - Sample'), S = await addGroup('Senior Girls - Sample');
    await seedSessions(CUR);
    const mine = await addLeader('Gina Sample', 'female', [9]), other = await addLeader('Gail Codeman', 'female', [8]);
    const snr = await addLeader('Sue Sample', 'female', [11]);
    await mark(mine, J, CUR[0]!, true); await mark(mine, S, CUR[1]!, true);
    await mark(other, J, CUR[0]!, true); await mark(snr, J, CUR[0]!, true);
    expect((await lg(qoG79)).leaders).toEqual([]);
    await tick(qoG79, [mine]);
    const r = await lg(qoG79);
    expect(r.leaders.map((l: any) => l.name)).toEqual(['Gina Sample']);
    expect(r.lifegroups.map((g: any) => [g.name, g.visiting])).toEqual([['Junior Girls - Sample', false], ['Senior Girls - Sample', true]]);
    expect(r.lifegroups[0]).toMatchObject({ onRoll: 1, weeksMet: 1, attendedSum: 1 }); // I-1: footers from ticked leaders only
    for (const who of [admin, ov]) expect((await lg(who)).leaders.map((l: any) => l.name).sort()).toEqual(['Gail Codeman', 'Gina Sample', 'Sue Sample']);
  });
});

describe('lifegroups service: I-1 no footer or column from unticked leaders', () => {
  it('a group whose only leader is unticked has no column; a mixed group footer counts the ticked leader only', async () => {
    const A = await addGroup('Junior Girls - Sample A'), B = await addGroup('Junior Girls - Sample B');
    await seedSessions(CUR);
    const gina = await addLeader('Gina Sample', 'female', [9]), gail = await addLeader('Gail Codeman', 'female', [8]);
    await mark(gina, A, CUR[0]!, true); await mark(gail, A, CUR[0]!, false); await mark(gail, A, CUR[1]!, true);
    await mark(gail, B, CUR[0]!, true); await mark(gail, B, CUR[1]!, true);
    await tick(qoG79, [gina]);
    const r = await lg(qoG79);
    expect(r.lifegroups.map((g: any) => g.name)).toEqual(['Junior Girls - Sample A']);
    expect(r.lifegroups[0]).toMatchObject({ onRoll: 1, weeksMet: 1, attendedSum: 1 });
    expect(JSON.stringify(r)).not.toContain('Gail Codeman');
    const all = await lg(admin); // admin: group-wide footers unchanged
    expect(all.lifegroups.find((g: any) => g.name === 'Junior Girls - Sample A')).toMatchObject({ onRoll: 2, weeksMet: 2, attendedSum: 2 });
  });
});

describe('lifegroups service: terms (e)', () => {
  it('the miss streak stops at the term start; previous is independent', async () => {
    const J = await addGroup('Junior Girls - Sample');
    await seedSessions([...PREV, ...CUR]);
    const l = await addLeader('Gina Sample', 'female', [9]);
    for (const w of PREV) await mark(l, J, w, w === PREV[0]); // attended, miss, miss
    for (const w of CUR) await mark(l, J, w, false);          // 3 misses in the current term
    const cur = await lg(admin, { term: 'current' });
    expect(cur.leaders[0]).toMatchObject({ missedInARow: 3, flagged: true, overall: { met: 3, attended: 0 } });
    expect(cur.terms.current).toEqual({ startDate: CUR[0], endDate: CUR[2] });
    const prev = await lg(admin, { term: 'previous' });
    expect(prev.leaders[0]).toMatchObject({ missedInARow: 2, flagged: false, overall: { met: 3, attended: 1 } });
  });
  it('previous with only one term is an empty reply, not an error', async () => {
    const J = await addGroup('Junior Girls - Sample');
    await seedSessions(CUR);
    await mark(await addLeader('Gina Sample', 'female', [9]), J, CUR[0]!, true);
    const r = await lg(admin, { term: 'previous' });
    expect(r).toMatchObject({ lifegroups: [], leaders: [], terms: { previous: null } });
  });
  it('with no service data the terms come from the lifegroup week rows', async () => {
    const J = await addGroup('Junior Girls - Sample');
    for (const [i, w] of CUR.entries()) await weeks.save({ id: randomUUID(), importId: null, weekNum: i, weekKey: w, weekStart: w, weekEnd: null });
    await mark(await addLeader('Gina Sample', 'female', [9]), J, CUR[1]!, true);
    const r = await lg(admin);
    expect(r.terms.current).toEqual({ startDate: CUR[0], endDate: CUR[2] });
    expect(r.leaders.length).toBe(1);
  });
  it('no data at all gives an empty reply', async () => {
    expect(await lg(admin)).toEqual({ terms: { current: null, previous: null }, viewerQuad: null, lifegroups: [], leaders: [] });
  });
});

describe('lifegroups service: reply shape and validation (g)', () => {
  it('a group on the roll but attended 0 weeks keeps its cell and counts in overall (10 Dec ruling); no note, entry id or initials key', async () => {
    const J = await addGroup('Junior Girls - Sample'), S = await addGroup('Senior Girls - Sample');
    await seedSessions(CUR);
    const l = await addLeader('Gina Sample', 'female', [9]);
    await mark(l, J, CUR[0]!, true); await mark(l, S, CUR[1]!, false);
    await tick(qoG79, [l]);
    const r = await lg(qoG79);
    expect(r.leaders[0].cells.map((c: any) => c.lifegroupId).sort()).toEqual([J.id, S.id].sort());
    expect(r.leaders[0].overall).toEqual({ met: 2, attended: 1 });
    const text = JSON.stringify(r);
    expect(text).not.toMatch(/"note"|"entryId"|"initials"|"oversight"/);
  });
  it('invalid term or group is a 400 that does not echo the value; a non-viewer role is 403; module off is 404', async () => {
    const bad = await svc.lifegroups(admin, { term: 'zzz-echo' }).catch((e) => errorResponse(e));
    expect((bad as any).status).toBe(400);
    expect(JSON.stringify((bad as any).body)).not.toContain('zzz-echo');
    expect(((await svc.lifegroups(admin, { group: 'x9' }).catch((e) => errorResponse(e))) as any).status).toBe(400);
    for (const role of ['quad', 'leader', 'checkin'] as const) {
      const a = actorOf(await addUser(role + ' Login', role, role === 'quad' ? 'g79' : null));
      expect(await code(svc.lifegroups(a, {})), role).toBe('FORBIDDEN');
    }
    await settings.updateSettings({ ministryConfig: MinistryConfigSchema.parse({ modules: { idChecks: 'off' } }) });
    expect(((await svc.lifegroups(admin, {}).catch((e) => errorResponse(e))) as any).status).toBe(404);
  });
});

describe('GET /id-checks/lifegroups over HTTP', () => {
  it('403 for quad, leader and checkin logins; 400 for a bad query; 404 when the module is off; 200 for oversight', async () => {
    const off = await startMemoryServer();
    expect((await off.as('admin', 'GET', '/id-checks/lifegroups')).status).toBe(404);
    await off.close();
    const srv = await startMemoryServer({ idChecks: 'on' });
    try {
      expect((await srv.as('oversight', 'GET', '/id-checks/lifegroups')).status).toBe(200);
      expect((await srv.as('admin', 'GET', '/id-checks/lifegroups?term=previous&group=g79')).status).toBe(200);
      expect((await srv.as('admin', 'GET', '/id-checks/lifegroups?term=bad')).status).toBe(400);
      // The seed has a quad login only; add a leader login. The door login cannot sign in outside a youth night, so it gets a stub session on the real routes.
      await srv.c.repos.users.save({ id: randomUUID(), displayName: 'Leader Sample', email: 'leadersample', role: 'leader', status: 'active', grade: null, quad: null, passwordHash: await hashPassword(srv.pw), createdAt: T, updatedAt: T } as User);
      for (const login of ['juniorgirls', 'leadersample']) {
        expect((await srv.as(login, 'GET', '/id-checks/lifegroups')).status, login).toBe(403);
      }
      const door = { id: 'u-door', role: 'checkin', displayName: 'Door', grade: null, quad: null } as unknown as Actor;
      const doorApp = createApp(buildRoutes(srv.c.services), { resolveToken: async (t: string) => (t === 'door' ? door : null) } as unknown as AuthService).listen(0);
      try {
        const res = await fetch(`http://127.0.0.1:${(doorApp.address() as AddressInfo).port}/id-checks/lifegroups`, { headers: { authorization: 'Bearer door' } });
        expect(res.status, 'checkin').toBe(403);
      } finally { doorApp.close(); }
      const r = await srv.as('oversightjuniorgirls', 'GET', '/id-checks/lifegroups?group=b79');
      expect(r.status).toBe(200);
      expect(r.body.viewerQuad).toBe('g79');
      expect(Object.keys(r.body).sort()).toEqual(['leaders', 'lifegroups', 'terms', 'viewerQuad']);
    } finally { await srv.close(); }
  });
});
