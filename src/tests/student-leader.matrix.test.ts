// Student leader login (spec 2026-12-17, Lane S): the permission matrix against the real services, memory repos, fictional names.
// Role id stays `leader`; a leader with `quad` set gets numbers for that quad and alerts for it, never another student's details.
import { describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryConnectionRepository, InMemorySettingsRepository, InMemoryUserRepository,
  InMemoryNoticeRepository, InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository, InMemoryLifegroupRepository,
  InMemoryLifegroupWeekRepository, InMemoryLifegroupAttendanceRepository, InMemoryLifegroupLeaderAttendanceRepository,
  InMemoryNoticePushRepository, InMemoryAlertSendRepository,
} from '../repositories/in-memory';
import { InMemoryIdCheckRepository } from '../repositories/in-memory/id-checks.repository';
import { InMemoryNewPersonRepository } from '../repositories/in-memory/new-person.repository';
import { makeDnc } from '../services/dnc';
import { makeStudentService } from '../services/student.service';
import { makeConnectionService } from '../services/connection.service';
import { makeOverviewService, invalidateOverviewCache } from '../services/overview.service';
import { makeTrendsService, invalidateTrendsCache } from '../services/trends.service';
import { makeLifegroupStatsService, invalidateLgStatsCache } from '../services/lifegroup-stats.service';
import { makeAccountService } from '../services/account.service';
import { makeIdCheckService } from '../services/id-check.service';
import { makeNoticeService } from '../services/notice.service';
import { makeAlertRun } from '../services/alert-run.service';
import { makeNewPersonKinds } from '../services/new-person-alerts';
import { can, receivesAlertKind, quadAlertLogin, liftOnly, canLifegroupReport } from '../services/access-control';
import { feedNotice } from '../core/entities/notice';
import { MinistryConfigSchema } from '../core/ministry-config';
import { GIFTS } from '../core/spiritual-gifts';
import type { Actor, User } from '../core/entities/user';
import type { Student } from '../core/entities/student';
import type { Leader } from '../core/entities/leader';
import type { LinkRosterRow } from '../core/link-types';
import { busFixture } from './helpers/bus-fixtures';
import { door, actor as linkActor, linkWorld, checkInItem, oneItem, ID, nid, DEV } from './helpers/checkin-link';

const T = '2026-01-01T00:00:00.000Z';
const LID = '00000000-0000-4000-8000-0000000000a1'; // the Leader record bound to the Student leader login
const student = (id: string, first: string, last: string, grade: number, gender: 'male' | 'female', mobile: string, o: Partial<Student> = {}): Student => ({
  id, firstName: first, lastName: last, gender, grade, quad: null, mobile, parentPhone: '0411' + mobile.slice(4), dateOfBirth: '2012-02-02',
  svcAttended: 3, svcTotal: 4, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0, prevSvcAttended: 3, prevSvcTotal: 4, prevGrpAttended: 0, prevGrpTotal: 0,
  atRiskStatus: null, dataSource: null, createdAt: T, updatedAt: T, ...o,
} as Student);
const SAM = student('s-sam', 'Sam', 'Student', 11, 'female', '0400000000');
const AMY = student('s-amy', 'Amy', 'Sample', 11, 'female', '0400000011'); // connected to the login's leader
const DEE = student('s-dee', 'Dee', 'Codeman', 11, 'female', '0400000033'); // connected, Do Not Contact
const BEA = student('s-bea', 'Bea', 'Dummyton', 10, 'female', '0400000022'); // same quad, NOT connected
const CAL = student('s-cal', 'Cal', 'Sample', 8, 'male', '0400000044'); // another quad
const SECRET = ['Amy', 'Dee', 'Bea', 'Cal', 'Sample', 'Dummyton', 'Codeman', 's-amy', 's-dee', 's-bea', 's-cal', '0400000011', '0400000022', '0400000044'];
const rosterRow = (studentId: string, consent: LinkRosterRow['consent']): LinkRosterRow => ({ personId: 'p-' + studentId, firstName: 'X', lastName: 'Y', gender: 'female',
  grade: 11, kind: 'student', active: true, studentId, match: 'auto', updatedAt: T, consent });

const slActor = (o: Partial<Actor> = {}): Actor => ({ id: 'u-sl', role: 'leader', displayName: 'Sam Student', grade: null, quad: 'g1012', leaderId: LID, ...o } as Actor);
const quadActor = (): Actor => ({ id: 'u-q', role: 'quad', displayName: 'Quad', grade: null, quad: 'g1012', gender: 'female' } as Actor);
const adminActor = (): Actor => ({ id: 'u-admin', role: 'admin', displayName: 'Admin Sample', grade: null, quad: null } as Actor);
const code = (p: Promise<unknown>) => p.then(() => 'OK', (e) => (e as { statusCode?: number }).statusCode ?? 'ERR');
const wire = (x: unknown) => JSON.stringify(x);

let students: InstanceType<typeof InMemoryStudentRepository>, leaders: InstanceType<typeof InMemoryLeaderRepository>;
let conns: InstanceType<typeof InMemoryConnectionRepository>, settings: InstanceType<typeof InMemorySettingsRepository>;
let users: InstanceType<typeof InMemoryUserRepository>, notices: InstanceType<typeof InMemoryNoticeRepository>;
const addLeader = (id: string, fullName: string, gender: Leader['gender'], o: Partial<Leader> = {}) =>
  leaders.save({ id, fullName, gender, grades: [], active: true, createdByGrade: null, smsTemplate: null, createdAt: T, updatedAt: T, ...o } as Leader);

beforeEach(async () => {
  students = new InMemoryStudentRepository(); leaders = new InMemoryLeaderRepository(); conns = new InMemoryConnectionRepository();
  settings = new InMemorySettingsRepository(); users = new InMemoryUserRepository(); notices = new InMemoryNoticeRepository();
  await Promise.all([students.init(), leaders.init(), conns.init(), settings.init(), users.init(), notices.init()]);
  await settings.updateSettings({ ministryConfig: MinistryConfigSchema.parse({ modules: { idChecks: 'on', notices: 'on' } }) });
  for (const s of [SAM, AMY, DEE, BEA, CAL]) await students.save(s);
  await addLeader(LID, 'Sam Student', 'female', { studentId: SAM.id });
  for (const s of [AMY, DEE]) await conns.save({ id: 'c-' + s.id, studentId: s.id, leaderId: LID, assignedByRole: 'admin', createdAt: T });
  invalidateOverviewCache(); invalidateTrendsCache(); invalidateLgStatsCache();
});

describe('student shaped routes: personal details only for connected students', () => {
  const dnc = () => makeDnc({ link: { roster: async () => [rosterRow(DEE.id, 'all'), rosterRow(AMY.id, 'ok')] }, students, settings });
  it('a connected student has phones; a connected DNC student has none', async () => {
    const svc = makeStudentService(students, settings, conns, undefined, dnc());
    const amy = await svc.get(slActor(), AMY.id);
    expect(amy.mobile).toBe('0400000011');
    expect(amy.parentPhone).toBe('0411000011');
    const dee = await svc.get(slActor(), DEE.id);
    expect(dee.mobile).toBeNull();
    expect(dee.parentPhone).toBeNull();
  });
  it('a student of its own quad it is not connected to: get 404, connections 403, nothing in the list', async () => {
    const svc = makeStudentService(students, settings, conns, undefined, dnc());
    expect(await code(svc.get(slActor(), BEA.id))).toBe(404);
    expect(await code(svc.get(slActor(), CAL.id))).toBe(404);
    const csvc = makeConnectionService(conns, students, leaders, settings, dnc());
    expect(await code(csvc.listByStudent(slActor(), BEA.id))).toBe(403);
    const list = wire(await svc.list(slActor()));
    for (const s of ['Bea', 'Dummyton', 'Cal', '0400000022', '0400000044', BEA.id, CAL.id]) expect(list, s).not.toContain(s);
    const all = wire(await csvc.listAll(slActor()));
    for (const s of ['Bea', 'Dummyton', 'Cal', BEA.id, CAL.id]) expect(all, s).not.toContain(s);
  });
  it('having a quad does not widen it: the same checks with and without a quad give the same answer', async () => {
    const svc = makeStudentService(students, settings, conns, undefined, dnc());
    for (const quad of [null, 'g1012', 'b79'] as const) {
      expect(await code(svc.get(slActor({ quad }), BEA.id)), String(quad)).toBe(404);
      expect((await svc.list(slActor({ quad }))).map((s) => s.id).sort(), String(quad)).toEqual([AMY.id, DEE.id]);
    }
  });
});

describe('stats: own quad, numbers only', () => {
  const make = () => { const sessions = new InMemoryServiceSessionRepository(); return {
    overview: makeOverviewService(students, leaders, conns, settings),
    trends: makeTrendsService(students, sessions, new InMemoryServiceAttendanceRepository(), settings),
    lg: makeLifegroupStatsService(students, new InMemoryLifegroupRepository(), new InMemoryLifegroupWeekRepository(), new InMemoryLifegroupAttendanceRepository(), sessions, settings),
  }; };
  it('with a quad: all three succeed, scoped like the quad login, and carry no student name or id', async () => {
    const m = make();
    const ov = await m.overview.getStats(slActor());
    const qov = await m.overview.getStats(quadActor());
    expect(ov).toEqual(qov);
    expect(ov.ministryTotal).toBe((await m.overview.getStats(adminActor())).ministryTotal - 1); // the other quad's Cal is left out
    const tr = await m.trends.get(slActor()), lg = await m.lg.get(slActor());
    expect(tr).toEqual(await m.trends.get(quadActor()));
    expect(lg).toEqual(await m.lg.get(quadActor()));
    for (const e of [...tr.byQuad, ...tr.byGrade]) for (const k of ['uniqueAttenders', 'prevUniqueAttenders', 'prevAverageAttendance'] as const) expect(typeof e[k], k).toBe('number');
    for (const reply of [ov, tr, lg]) for (const s of SECRET) expect(wire(reply), s).not.toContain(s);
  });
  it('without a quad: 403 on all three, as today', async () => {
    const m = make();
    const a = slActor({ quad: null });
    expect(await code(m.overview.getStats(a))).toBe(403);
    expect(await code(m.trends.get(a))).toBe(403);
    expect(await code(m.lg.get(a))).toBe(403);
  });
});

describe('permissions', () => {
  it('Bus: no use, roster or coordinate; lift, link and intake stay', () => {
    const a = slActor();
    for (const x of ['bus:use', 'bus:roster', 'bus:coordinate'] as const) expect(can(a, x), x).toBe(false);
    for (const x of ['bus:lift', 'link:use', 'intake:write'] as const) expect(can(a, x), x).toBe(true);
    expect(liftOnly(a)).toBe(true);
    expect(liftOnly(door() as Actor)).toBe(true);
    expect(liftOnly(quadActor())).toBe(false);
    expect(canLifegroupReport(a)).toBe(false);
    expect(canLifegroupReport(quadActor())).toBe(true);
  });
  it('a lift-only login reads a checked-in student by person id only (no studentId)', async () => {
    const f = await busFixture();
    const ctx = { ...f.ctx('leader'), actor: slActor() };
    await expect(f.svc.liftAddress(ctx as never, { studentId: 's1' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(f.svc.getRun(ctx as never)).rejects.toMatchObject({ statusCode: 403 });
  });
  it('the leader-only message names Student leaders', async () => {
    const csvc = makeConnectionService(conns, students, leaders, settings);
    await expect(csvc.listByLeader(slActor(), 'L-other')).rejects.toThrow('Student leaders can only view their own connections');
  });
});

describe('Elvanto link', () => {
  it('check-in read has the same shape as a quad login of that quad, with leaders; the lifegroup report is refused', async () => {
    const w = await linkWorld();
    const sl = linkActor(ID.leader, 'leader', { leaderId: ID.lCody, quad: 'g79' }), q = linkActor(ID.quad, 'quad', { quad: 'g79', gender: 'female' });
    const a = await w.svc.checkin(sl, ID.stTonight), b = await w.svc.checkin(q, ID.stTonight);
    expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
    expect(a.leaders!.length).toBeGreaterThan(0);
    expect(a.people!.map((p) => p.name)).toEqual(b.people!.map((p) => p.name));
    expect(await code(w.svc.lifegroups(sl))).toBeGreaterThanOrEqual(403);
    expect(await code(w.svc.lifegroups(q))).toBe('OK');
    const r = await oneItem(w.svc, sl, { kind: 'action', id: nid(), type: 'submitReport', payload: {}, note: null, leaderId: null });
    expect(r.outcome).toBe('refused');
  });
  it('the check-in login gains leaders (name, in or not) and may check a leader in; people stay students only', async () => {
    const w = await linkWorld();
    const v = await w.svc.checkin(door(), ID.stTonight);
    expect(v.leaders).toEqual([{ leaderId: ID.lCody, name: 'Cody Codeman', personId: ID.pCody, checkedIn: false, action: null, mine: false }]);
    expect(v.people!.every((p) => p.leader === false)).toBe(true);
    expect(await oneItem(w.svc, door(), checkInItem(ID.pCody))).toMatchObject({ outcome: 'saved' });
    expect((await w.svc.checkin(door(), ID.stTonight)).leaders![0]).toMatchObject({ checkedIn: true, action: null, mine: false });
    void DEV;
  });
});

describe('alerts: a Student leader with a quad is told of a new person in its quad', () => {
  it('receivesAlertKind and quadAlertLogin', () => {
    expect(receivesAlertKind({ role: 'leader', quad: 'g1012' }, 'newp')).toBe(true);
    expect(receivesAlertKind({ role: 'leader', quad: null }, 'newp')).toBe(false);
    for (const quad of ['g1012', null]) for (const k of ['newp_assign', 'newp_follow']) expect(receivesAlertKind({ role: 'leader', quad }, k), `${quad} ${k}`).toBe(true);
    expect(receivesAlertKind({ role: 'leader', quad: 'g1012' }, 'dnc')).toBe(false);
    expect(quadAlertLogin({ role: 'leader', quad: 'g1012' }, 'g1012')).toBe(true);
    expect(quadAlertLogin({ role: 'leader', quad: 'g1012' }, 'b79')).toBe(false);
    expect(quadAlertLogin({ role: 'leader', quad: null }, 'g1012')).toBe(false);
    expect(quadAlertLogin({ role: 'quad', quad: 'g1012' }, 'g1012')).toBe(true);
    expect(quadAlertLogin({ role: 'admin', quad: 'g1012' }, 'g1012')).toBe(false);
  });
  it('the arrival push reaches it and the quad login; one with no quad or another quad gets nothing', async () => {
    const NOW = new Date('2026-12-04T09:00:00Z');
    const us = [{ id: 'u-q', role: 'quad', quad: 'g79' }, { id: 'u-sl', role: 'leader', quad: 'g79', leaderId: 'L1' }, { id: 'u-slno', role: 'leader', quad: null, leaderId: 'L2' },
      { id: 'u-slb', role: 'leader', quad: 'b79', leaderId: 'L3' }].map((u) => ({ displayName: 'X', status: 'active', ...u }));
    const subs = new InMemoryNoticePushRepository(), repo = new InMemoryNewPersonRepository();
    for (const u of us) await subs.save({ id: `d-${u.id}`, userId: u.id, endpoint: `https://push.example.com/${u.id}`, p256dh: 'p', auth: 'a', createdAt: NOW.toISOString(),
      leaderId: (u as { leaderId?: string }).leaderId ?? null, bdayOn: true, lgremOn: true });
    const sent: string[] = [];
    const run = makeAlertRun({
      subs, users: { findAll: async () => us as never },
      leaders: { findAll: async () => ['L1', 'L2', 'L3'].map((id) => ({ id, active: true, gender: 'female', grades: [] })) as never },
      settings: { getSettings: async () => ({ ministryConfig: { modules: { notices: 'on' }, structure: { timeZone: 'Australia/Brisbane', gradeLabel: 'Grade' } } }) } as never,
      claims: new InMemoryAlertSendRepository(), env: { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:x@example.com' }, errorLog: { record: async () => {} },
      sender: async (s) => { sent.push(s.endpoint.split('/').pop()!); },
    }, makeNewPersonKinds({ repo, students: { findById: async () => null }, dnc: { ids: async () => new Set() }, roster: async () => [],
      link: { flows: async () => [], flowAssignments: async () => [] },
      settings: { getSettings: async () => ({ ministryConfig: MinistryConfigSchema.parse({}) }) as never } }));
    await repo.upsert({ id: '00000000-0000-4000-8000-00000000000a', firstName: 'Avery', grade: 8, gender: 'female', nameKey: 'k', createdBy: 'u-q', createdAt: NOW.toISOString(),
      sentAt: NOW.toISOString(), personId: null, studentId: null, matchedAt: null, returning: false, nudgedAt: null } as never);
    await run.run(NOW, ['newp']);
    expect(sent.sort()).toEqual(['u-q', 'u-sl']);
  });
  it('the feed: its quad\'s new person row shows for it; with no quad, or another quad, it does not', async () => {
    const svc = makeNoticeService(notices, settings);
    await notices.add(feedNotice({ kind: 'newp', key: 'k1', ref: 'np-1', title: 'New person', body: 'Avery, Grade 8', recipients: ['g1012'] }, new Date()));
    expect((await svc.list(slActor())).map((n) => n.kind)).toEqual(['newp']);
    expect(await svc.list(slActor({ quad: null }))).toEqual([]);
    expect(await svc.list(slActor({ quad: 'b79' }))).toEqual([]);
  });
});

describe('accounts', () => {
  const make = () => makeAccountService(users, settings, notices, { leaders, students, connections: conns });
  const body = (o: Record<string, unknown>) => ({ displayName: 'Login Sample', email: 'sample' + randomUUID().slice(0, 6), password: 'correcthorse1', role: 'leader', quad: 'g1012', ...o });
  it('create with studentId makes a Leader { fullName, gender, grades: [], studentId }; the reply carries quad and leaderId', async () => {
    const svc = make();
    const u = await svc.create(adminActor(), body({ studentId: CAL.id, quad: 'b79' }));
    expect(u).toMatchObject({ role: 'leader', quad: 'b79' });
    const l = await leaders.findById(u.leaderId!);
    expect(l).toMatchObject({ fullName: 'Cal Sample', gender: 'male', grades: [], studentId: CAL.id, active: true });
  });
  it('a second login for the same student reuses its Leader record', async () => {
    const svc = make();
    const a = await svc.create(adminActor(), body({ studentId: CAL.id })), b = await svc.create(adminActor(), body({ studentId: CAL.id }));
    expect(b.leaderId).toBe(a.leaderId);
    expect((await leaders.findAll()).filter((l) => l.studentId === CAL.id)).toHaveLength(1);
  });
  it('an active same-name Leader with no studentId is bound and stamped, not duplicated', async () => {
    await addLeader('L-bea', 'Bea  Dummyton', 'female'); // matchFold folds the spacing
    const u = await make().create(adminActor(), body({ studentId: BEA.id }));
    expect(u.leaderId).toBe('L-bea');
    expect(await leaders.findById('L-bea')).toMatchObject({ studentId: BEA.id, active: true });
    expect(await leaders.findAll()).toHaveLength(2);
  });
  it('a leader login needs studentId or leaderId; quad is optional; an unknown student is 404', async () => {
    const svc = make();
    expect(await code(svc.create(adminActor(), body({})))).toBe(400);
    expect(await code(svc.create(adminActor(), body({ studentId: 'nobody' })))).toBe(404);
    expect((await svc.create(adminActor(), body({ leaderId: LID, quad: null }))).quad).toBeNull();
  });
  it('deactivate and delete set a student-made Leader inactive; reactivating the account brings it back', async () => {
    const svc = make();
    const u = await svc.create(adminActor(), body({ studentId: CAL.id }));
    await svc.toggleStatus(adminActor(), u.id);
    expect((await leaders.findById(u.leaderId!))!.active).toBe(false);
    await svc.toggleStatus(adminActor(), u.id);
    expect((await leaders.findById(u.leaderId!))!.active).toBe(true);
    await svc.remove(adminActor(), u.id);
    expect((await leaders.findById(u.leaderId!))!.active).toBe(false);
  });
  it('an account bound to an adult Leader (no studentId): the Leader stays active', async () => {
    await addLeader('L-adult', 'Gina Sample', 'female');
    const svc = make();
    const u = await svc.create(adminActor(), body({ leaderId: 'L-adult' }));
    await svc.toggleStatus(adminActor(), u.id);
    expect((await leaders.findById('L-adult'))!.active).toBe(true);
    await svc.remove(adminActor(), u.id);
    expect((await leaders.findById('L-adult'))!.active).toBe(true);
  });
  const err = (p: Promise<unknown>) => p.then(() => null, (e) => e as { statusCode: number; code: string; extra?: Record<string, unknown>; message: string });
  it('S1: editing an account into a Student leader takes studentId; moving it to another student retires the old student-made Leader', async () => {
    const svc = make();
    const q = await svc.create(adminActor(), body({ role: 'quad', quad: 'g1012' }));
    const u = await svc.update(adminActor(), q.id, { role: 'leader', quad: 'g1012', studentId: CAL.id });
    expect(u.role).toBe('leader');
    expect(await leaders.findById(u.leaderId!)).toMatchObject({ studentId: CAL.id, active: true });
    const v = await svc.update(adminActor(), q.id, { studentId: BEA.id });
    expect(v.leaderId).not.toBe(u.leaderId);
    expect((await leaders.findById(u.leaderId!))!.active).toBe(false);
    expect(await leaders.findById(v.leaderId!)).toMatchObject({ studentId: BEA.id, active: true });
  });
  it('N4: a role change away from leader retires a student-made Leader; an adult Leader stays', async () => {
    const svc = make();
    const u = await svc.create(adminActor(), body({ studentId: CAL.id }));
    await svc.update(adminActor(), u.id, { role: 'quad', quad: 'g1012' });
    expect((await leaders.findById(u.leaderId!))!.active).toBe(false);
    await addLeader('L-adult', 'Gina Sample', 'female');
    const a = await svc.create(adminActor(), body({ leaderId: 'L-adult' }));
    await svc.update(adminActor(), a.id, { role: 'quad', quad: 'g1012' });
    expect((await leaders.findById('L-adult'))!.active).toBe(true);
  });
  it('S2: archiving one of two logins on the same student leaves the Leader active; the last one retires it', async () => {
    const svc = make();
    const a = await svc.create(adminActor(), body({ studentId: CAL.id })), b = await svc.create(adminActor(), body({ studentId: CAL.id }));
    await svc.remove(adminActor(), a.id);
    expect((await leaders.findById(b.leaderId!))!.active).toBe(true);
    await svc.toggleStatus(adminActor(), b.id);
    expect((await leaders.findById(b.leaderId!))!.active).toBe(false);
  });
  it('S3: an adult Leader with connected students and the same name is refused 409 LEADER_NAME_TAKEN, not stamped; a confirm with leaderId binds it', async () => {
    await addLeader('L-bea', 'Bea Dummyton', 'female');
    await conns.save({ id: 'c-bea', studentId: AMY.id, leaderId: 'L-bea', assignedByRole: 'admin', createdAt: T });
    const svc = make();
    const e = await err(svc.create(adminActor(), body({ studentId: BEA.id })));
    expect(e).toMatchObject({ statusCode: 409, code: 'LEADER_NAME_TAKEN', extra: { candidates: [{ leaderId: 'L-bea', connected: 1 }] } });
    expect(JSON.stringify(e!.extra)).not.toContain('Bea');
    expect((await leaders.findById('L-bea'))!.studentId).toBeFalsy();
    expect(await users.findAll()).toHaveLength(0);
    const u = await svc.create(adminActor(), body({ studentId: BEA.id, leaderId: 'L-bea' }));
    expect(u.leaderId).toBe('L-bea');
    expect(await leaders.findById('L-bea')).toMatchObject({ studentId: BEA.id });
  });
  it('S3: two same-name candidates, a candidate with an account, or a gender mismatch all refuse; update refuses the same way', async () => {
    await addLeader('L-1', 'Bea Dummyton', 'female'); await addLeader('L-2', 'Bea Dummyton', 'female');
    const svc = make();
    const e = await err(svc.create(adminActor(), body({ studentId: BEA.id })));
    expect(e).toMatchObject({ statusCode: 409, code: 'LEADER_NAME_TAKEN' });
    expect((e!.extra!.candidates as unknown[]).length).toBe(2);
    await leaders.save({ ...(await leaders.findById('L-2'))!, active: false });
    await svc.create(adminActor(), body({ leaderId: 'L-1', quad: null })); // an account is bound to L-1 now
    expect((await err(svc.create(adminActor(), body({ studentId: BEA.id }))))?.code).toBe('LEADER_NAME_TAKEN');
    await addLeader('L-m', 'Cal Sample', 'female'); // same name as CAL (male), no account
    expect((await err(svc.create(adminActor(), body({ studentId: CAL.id }))))?.code).toBe('LEADER_NAME_TAKEN');
    const q = await svc.create(adminActor(), body({ role: 'quad', quad: 'g1012' }));
    expect((await err(svc.update(adminActor(), q.id, { role: 'leader', studentId: CAL.id })))?.code).toBe('LEADER_NAME_TAKEN');
  });
  it('S3: an explicit leaderId stamped with a different student is refused; one already stamped with this student is always reused', async () => {
    await addLeader('L-x', 'Zed Sample', 'female', { studentId: AMY.id });
    const svc = make();
    expect((await err(svc.create(adminActor(), body({ studentId: BEA.id, leaderId: 'L-x' }))))?.statusCode).toBe(409);
    await addLeader('L-bea', 'Bea Dummyton', 'female', { studentId: BEA.id });
    await conns.save({ id: 'c-bea', studentId: AMY.id, leaderId: 'L-bea', assignedByRole: 'admin', createdAt: T });
    expect((await svc.create(adminActor(), body({ studentId: BEA.id }))).leaderId).toBe('L-bea');
  });
  it('update keeps and changes the quad of a leader login', async () => {
    const svc = make();
    const u = await svc.create(adminActor(), body({ studentId: CAL.id }));
    expect((await svc.update(adminActor(), u.id, { quad: 'b79' })).quad).toBe('b79');
    expect((await svc.update(adminActor(), u.id, { displayName: 'Cal Login' })).quad).toBe('b79');
  });
});

describe('Leaders Discipleship: the assigned quad adds the person', () => {
  const NOW = new Date('2026-12-10T02:00:00Z');
  const LD = '00000000-0000-4000-8000-0000000000b2'; // no connections: only its assigned quad can bring it into scope
  const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  async function world() {
    const lgs = new InMemoryLifegroupRepository(), weeks = new InMemoryLifegroupWeekRepository(), sessions = new InMemoryServiceSessionRepository();
    const marks = new InMemoryLifegroupLeaderAttendanceRepository();
    const svc = makeIdCheckService({ repo: new InMemoryIdCheckRepository(async (id) => !!(await leaders.findById(id))), leaders, users, connections: conns, students, settings,
      now: () => NOW, lifegroupLeaderAttendance: marks, lifegroups: lgs, lifegroupWeeks: weeks, sessions });
    const mk = (id: string, role: User['role'], quad: string | null = null, o: Partial<User> = {}) =>
      users.save({ id, displayName: id, email: id, role, status: 'active', quad, createdAt: T, updatedAt: T, ...o } as User);
    await addLeader(LD, 'Dana Dummyton', 'female', { studentId: BEA.id });
    const U = { admin: u(1), g1012: u(2), b79: u(3), sl: u(4) };
    await mk(U.admin, 'admin'); await mk(U.g1012, 'oversight', 'g1012'); await mk(U.b79, 'oversight', 'b79');
    await mk(U.sl, 'leader', 'g1012', { leaderId: LD });
    const act = (id: keyof typeof U): Actor => ({ id: U[id], role: id === 'admin' ? 'admin' : 'oversight', displayName: id, grade: null, quad: id === 'g1012' ? 'g1012' : id === 'b79' ? 'b79' : null } as Actor);
    const lg = { id: randomUUID(), fullName: 'Senior Girls - Sample', shortName: 'Senior Girls - Sample', grade: null, gender: null, quad: null, createdAt: T };
    await lgs.save(lg as never);
    await sessions.save({ id: randomUUID(), importId: null, sessionDate: '2026-12-04', sessionName: 'Friday', isRegular: true, isValid: true, totalAttendance: 50, sortOrder: 0, createdAt: T });
    await marks.saveMany([{ leaderId: LD, lifegroupId: lg.id, weekStart: '2026-11-28', attended: true }]);
    return { svc, act, U };
  }
  it('overview and gifts: admin and the g1012 quad oversight list it, the b79 one does not', async () => {
    const { svc, act, U } = await world();
    for (const u of ['g1012', 'b79', 'admin'] as const) await svc.setAccess(act('admin'), { userId: U[u], leaderIds: [LD], on: true });
    await svc.upsert(act('admin'), randomUUID(), { leaderId: LD, kind: 'check', heldOn: '2026-12-01', finished: false,
      content: { answers: { gifts01: { asked: true, note: '', picks: [GIFTS[0]!.key] } }, nextTime: '' } });
    for (const [u, want] of [['admin', true], ['g1012', true], ['b79', false]] as const) {
      expect((await svc.overview(act(u))).leaders.some((l) => l.id === LD), `overview ${u}`).toBe(want);
      expect((await svc.gifts(act(u))).leaders.some((l) => l.leaderId === LD), `gifts ${u}`).toBe(want);
    }
    expect((await svc.overview(act('g1012'))).leaders.find((l) => l.id === LD)!.groups).toEqual(['g1012']);
  });
  it('lifegroups: admin and the g1012 quad oversight list it with no tick; the b79 one does not', async () => {
    const { svc, act, U } = await world();
    for (const [u, want] of [['admin', true], ['g1012', true], ['b79', false]] as const) {
      const r = await svc.lifegroups(act(u), {}) as { leaders: { leaderId: string }[] };
      expect(r.leaders.some((l) => l.leaderId === LD), u).toBe(want);
    }
  });
});
