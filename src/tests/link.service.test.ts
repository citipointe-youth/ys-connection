// link.service (lane D, plan Tasks D1–D6; spec 2026-10-12-elvanto-link-app-design.md §6, §8.2, §9.1).
import type { ConsoleHealth } from '../core/link-contract';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeSyncService } from '../services/sync.service';
import { makeLinkService, stepHidden, LINK_RATE_MAX, LINK_RATE_WINDOW_MS, type LinkService } from '../services/link.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { dncFullyOn } from '../services/dnc';
import { loadFns } from './helpers/extract-fn';
import {
  InMemorySettingsRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryUserRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository,
} from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { RateLimiter } from '../utils/rate-limiter';
import type { Actor } from '../core/entities/user';
import type { Capabilities, LinkGroupRow } from '../core/link-types';
import { parseGroupName } from '../services/import.service';
import { leaderFitsPerson } from '../services/link-rules';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = new Date('2026-10-16T09:00:00.000Z'); // Friday 19:00 Brisbane
const TODAY = '2026-10-16';
const T0 = '2026-10-01T00:00:00.000Z';

// ---- ids
const ADMIN_ID = u(1), DIR_ID = u(2), QUAD_ID = u(3), GRADE_ID = u(4), LEAD_ID = u(5), GRADE2_ID = u(6), QB_ID = u(7);
const P_AMY = u(101), P_BEN = u(102), P_CODY = u(103), P_EVE1 = u(104), P_EVE2 = u(105), P_OLD = u(106), P_TOM = u(107),
  P_PAT = u(108);
const ST = u(201), ST_SUN = u(202), ST_OLD = u(203), SVC = u(211), SVC_SUN = u(212), SVC_OLD = u(213), ROOM = u(221);
const L_CODY = u(301), L_DANA = u(302), L_EVE = u(303), L_FAY = u(304);
const G9F = u(401), G10M = u(402), GX = u(403), R1 = u(411), R2 = u(412);
const FR1 = u(501), FR2 = u(502), FR3 = u(503), FLOW_A = u(511), FLOW_B = u(512), STEP1 = u(521), STEP2 = u(522), STEP3 = u(523);
// T4: each flow's lowest step is "step 0" (admin/oversight only), so each flow gets one ahead of the steps tested here.
const FR0B = u(504), FR0A = u(505), STEP0B = u(524), STEP0A = u(525);
const CONSOLE = u(601), CONSOLE2 = u(602);
const S_AMY = u(701), S_BEN = u(702), S_TOM = u(703);

const actor = (id: string, role: string, o: Partial<Actor> = {}): Actor =>
  ({ id, role: role as Actor['role'], displayName: `${role} login`, grade: null, quad: null, gender: null, leaderId: null, ...o });
const ADMIN = actor(ADMIN_ID, 'admin');
const OVERSIGHT = actor(DIR_ID, 'oversight');
const QUAD = actor(QUAD_ID, 'quad', { quad: 'g79' });
const QUAD_B = actor(QB_ID, 'quad', { quad: 'b1012' });
const GRADE = actor(GRADE_ID, 'quad', { quad: 'g79' }) /* L1: was a grade 9 girls login */;
const GRADE2 = actor(GRADE2_ID, 'quad', { quad: 'b79' }) /* L1: was a grade 9 boys login */;
const LEADER = actor(LEAD_ID, 'leader', { leaderId: L_CODY });
const DEV = { id: 'dev-1', label: 'iPhone · Safari' };

const CAPS: Capabilities = { checkIn: 'live', checkOut: 'live', submitReport: 'live', editReport: 'live',
  completeStep: 'live', firstTimerCheckIn: 'live' };

let idn = 9000;
const nid = () => u(++idn);

type Mode = 'off' | 'admin' | 'on';
interface H {
  svc: LinkService; link: InMemoryLinkRepository; clock: { now: Date };
  sessions: InMemoryServiceSessionRepository; attendance: InMemoryServiceAttendanceRepository;
  leaders: InMemoryLeaderRepository; students: InMemoryStudentRepository; settings: InMemorySettingsRepository; users: InMemoryUserRepository;
}

const student = (id: string, first: string, last: string, gender: 'male' | 'female', grade: number) => ({
  id, firstName: first, lastName: last, gender, grade, quad: null, mobile: '0400000000', parentPhone: null,
  dateOfBirth: '2011-05-01', svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0,
  prevSvcAttended: 0, prevSvcTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0, atRiskStatus: null, dataSource: null,
  createdAt: T0, updatedAt: T0,
});
const leader = (id: string, fullName: string, gender: 'male' | 'female' | null, active = true) => ({
  id, fullName, gender, grades: [9, 10], active, createdByGrade: null, smsTemplate: null, createdAt: T0, updatedAt: T0,
});

const group = (g: Omit<LinkGroupRow, 'grade' | 'gender' | 'history'> & Partial<Pick<LinkGroupRow, 'history'>>): LinkGroupRow =>
  ({ history: [], ...g, ...parseGroupName(g.name) });

type Modes = Partial<Record<'newYouthForms' | 'checkin' | 'lifegroupReport' | 'flows', Mode>> & { newPersonFollowUp?: 'claims' | 'night' };
async function setup(mode: Mode | Modes = 'on', o: { console?: boolean; caps?: Partial<Capabilities>; limiter?: { isBlocked(k: string): boolean }; newPeople?: { rematch(): Promise<void> } } = {}): Promise<H> {
  const modes = typeof mode === 'string' ? { newYouthForms: mode, checkin: mode, lifegroupReport: mode, flows: mode }
    : { newYouthForms: 'off', checkin: 'off', lifegroupReport: 'off', flows: 'off', ...mode };
  const clock = { now: NOW };
  const link = new InMemoryLinkRepository({ now: () => clock.now });
  const settings = new InMemorySettingsRepository();
  const students = new InMemoryStudentRepository();
  const leaders = new InMemoryLeaderRepository();
  const users = new InMemoryUserRepository();
  const sessions = new InMemoryServiceSessionRepository();
  const attendance = new InMemoryServiceAttendanceRepository();
  for (const r of [settings, students, leaders, users, sessions, attendance]) await r.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS,
    modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, newPersonFollowUp: 'claims', ...modes } } } as never);
  for (const [id, email, role] of [[ADMIN_ID, 'admin', 'admin'], [DIR_ID, 'oversight', 'oversight'], [QUAD_ID, 'g79', 'quad'],
    [GRADE_ID, 'juniorgirls', 'quad'], [LEAD_ID, 'cody', 'leader'], [GRADE2_ID, 'juniorguys', 'quad'], [QB_ID, 'b1012', 'quad']] as const) {
    await users.save({ id, email, displayName: `${email} name`, role, status: 'active', createdAt: T0, updatedAt: T0 } as never);
  }
  await students.save(student(S_AMY, 'Amy', 'Adams', 'female', 9) as never);
  await students.save(student(S_BEN, 'Ben', 'Brown', 'male', 9) as never);
  await students.save(student(S_TOM, 'Tom', 'Ten', 'male', 10) as never);
  for (const l of [leader(L_CODY, 'Cody  Codeman', 'male'), leader(L_DANA, 'Dana Day', 'female'), leader(L_EVE, 'Eve Evans', 'female'),
    leader(L_FAY, 'Fay Fox', 'female', false)]) await leaders.save(l as never);

  const meta = (takenAt: string) => ({ takenAt, consoleId: CONSOLE });
  const person = (personId: string, firstName: string, lastName: string, gender: 'male' | 'female' | null, grade: number | null,
    kind: 'student' | 'leader' | 'other') => ({ personId, firstName, lastName, gender, grade, kind });
  const roster = [person(P_AMY, 'Amy', 'Adams', 'female', 9, 'student'), person(P_BEN, 'Ben', 'Brown', 'male', 9, 'student'),
    person(P_CODY, 'Cody', 'Codeman', 'male', null, 'leader'), person(P_EVE1, 'Eve', 'Evans', 'female', 10, 'student'),
    person(P_EVE2, 'Eve', 'Evans', 'female', 10, 'student'), person(P_TOM, 'Tom', 'Ten', 'male', 10, 'student'),
    person(P_PAT, 'Pat', 'Parent', 'female', null, 'other')];
  await link.replaceMirror('roster', [...roster, person(P_OLD, 'Old', 'Person', 'male', 9, 'student')], meta('2026-10-16T07:00:00.000Z'));
  await link.replaceMirror('roster', roster, meta('2026-10-16T08:00:00.000Z'));
  await link.setMatches([{ personId: P_AMY, studentId: S_AMY, match: 'auto' }, { personId: P_TOM, studentId: S_TOM, match: 'manual' }]);
  await link.replaceMirror('services', [
    { serviceTimeId: ST, serviceId: SVC, name: 'Youth', startsAt: '2026-10-16T08:30:00.000Z', ymd: TODAY,
      rooms: [{ id: ROOM, name: 'Youth Program' }], checkedIn: [{ personId: P_BEN, roomId: ROOM }] },
    { serviceTimeId: ST_SUN, serviceId: SVC_SUN, name: 'Connect', startsAt: '2026-10-11T00:15:00.000Z', ymd: '2026-10-11',
      rooms: [], checkedIn: [] },
    { serviceTimeId: ST_OLD, serviceId: SVC_OLD, name: 'Old', startsAt: '2026-10-01T08:30:00.000Z', ymd: '2026-10-01',
      rooms: [], checkedIn: [] },
  ], meta('2026-10-16T08:00:00.000Z'));
  await link.replaceMirror('groups', [
    group({ groupId: G9F, name: 'Grade 9 Girls', meets: 'Tue 6:30 PM', members: [{ personId: P_AMY, name: 'Amy Adams', leader: false },
      { personId: P_EVE1, name: 'Eve Evans', leader: false }], thisWeek: 'reported',
      lastReport: { reportId: R1, date: '2026-10-13', time: '18:30', didNotMeet: false, attendees: [P_AMY], guests: 1,
        serviceTimeId: null, editable: true, blocked: null } }),
    group({ groupId: G10M, name: 'Grade 10 Boys', meets: 'Wednesday', members: [{ personId: P_TOM, name: 'Tom Ten', leader: false }],
      thisWeek: 'none', lastReport: { reportId: R2, date: '2026-10-14', time: '19:00', didNotMeet: false, attendees: [P_TOM],
        guests: 0, serviceTimeId: null, editable: false, blocked: 'multi-service' } }),
    group({ groupId: GX, name: 'Connect group', meets: '', members: [], thisWeek: 'none', lastReport: null }),
  ], meta('2026-10-16T08:00:00.000Z'));
  await link.replaceMirror('flows', [
    { rowId: FR1, flowId: FLOW_B, flowName: 'Bravo', stepId: STEP1, stepName: 'Welcome call', stepOrder: 2, personId: P_AMY,
      name: 'Amy Adams', due: null, assignedTo: 'Admin' },
    { rowId: FR2, flowId: FLOW_B, flowName: 'Bravo', stepId: STEP2, stepName: 'Follow up', stepOrder: 3, personId: null,
      name: 'Unknown Kid', due: null, assignedTo: 'Admin' },
    { rowId: FR0B, flowId: FLOW_B, flowName: 'Bravo', stepId: STEP0B, stepName: 'Intake', stepOrder: 1, personId: P_BEN,
      name: 'Ben Brown', due: null, assignedTo: '' },
    { rowId: FR0A, flowId: FLOW_A, flowName: 'Alpha', stepId: STEP0A, stepName: 'Intake', stepOrder: 1, personId: null,
      name: 'Pre Kid', due: null, assignedTo: '' },
    { rowId: FR3, flowId: FLOW_A, flowName: 'Alpha', stepId: STEP3, stepName: 'Coffee', stepOrder: 2, personId: P_TOM,
      name: 'Tom Ten', due: '2026-10-20', assignedTo: 'Admin' },
  ], meta('2026-10-16T08:00:00.000Z'));
  if (o.console !== false) await registerConsole(link, CONSOLE, { ...CAPS, ...o.caps });

  const svc = makeLinkService({ link, settings, students, leaders, users, serviceSessions: sessions,
    serviceAttendance: attendance, limiter: o.limiter ?? new RateLimiter(LINK_RATE_MAX, LINK_RATE_WINDOW_MS), now: () => clock.now, newPeople: o.newPeople });
  return { svc, link, clock, sessions, attendance, leaders, students, settings, users };
}

async function registerConsole(link: InMemoryLinkRepository, consoleId: string, capabilities: Capabilities, pollSeconds = 60, linkRev = 1) {
  await link.claim({ console: { consoleId, label: 'Office PC', contractVersion: 1, consoleVersion: '1.0', inWindow: true,
    pollSeconds, capabilities, linkRev }, max: 0, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
}

const setRow = (link: InMemoryLinkRepository, id: string, cols: Record<string, string>) => {
  for (const [k, v] of Object.entries(cols)) link._backdate('link_outbox', id, k, v);
};
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code ?? 'THREW');

const checkIn = (personId = P_AMY, extra: Record<string, unknown> = {}) =>
  ({ id: nid(), type: 'checkIn', payload: { serviceTimeId: ST, serviceId: SVC, personId }, note: null, leaderId: null, ...extra });
const checkOut = (personId = P_AMY, extra: Record<string, unknown> = {}) =>
  ({ id: nid(), type: 'checkOut', payload: { serviceTimeId: ST, personId }, note: null, leaderId: null, ...extra });
const report = (p: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id: nid(), type: 'submitReport',
  payload: { groupId: G9F, date: '2026-10-13', didNotMeet: false, attendees: [P_AMY], guests: 0, notesPrivate: false,
    serviceTimeId: null, ...p }, note: null, leaderId: L_DANA, ...extra });
const edit = (p: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id: nid(), type: 'editReport',
  payload: { groupId: G9F, reportId: R1, date: '2026-10-13', didNotMeet: false, attendees: [P_AMY, P_EVE1], guests: 1,
    notesPrivate: false, serviceTimeId: null,
    base: { date: '2026-10-13', didNotMeet: false, attendees: [P_AMY], guests: 1, serviceTimeId: null }, ...p },
  note: null, leaderId: L_DANA, ...extra });
const step = (p: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id: nid(), type: 'completeStep',
  payload: { rowId: FR1, flowId: FLOW_B, stepId: STEP1, personId: P_AMY, notePrivate: false, ...p }, note: null,
  leaderId: L_DANA, ...extra });
const firstTimer = (extra: Record<string, unknown> = {}) => ({ id: nid(), type: 'firstTimerCheckIn',
  payload: { serviceTimeId: ST, serviceId: SVC, firstName: 'New', lastName: 'Kid', grade: 8, gender: 'male' }, note: null,
  leaderId: null, ...extra });

// Writes go through /link/batch only (T-42): one item per call here, the result is that item's result.
type Dev = { id: string | null; label: string | null };
/** The outcome, or the code of a refusal. */
const oc = (r: { outcome: string; code?: string }) => (r.outcome === 'refused' ? r.code : r.outcome);
const one = async (s: LinkService, a: Actor, item: object, device: Dev) => (await s.batch(a, { device, items: [item] })).results[0]!;
const enq = (s: LinkService, a: Actor, item: object, device: Dev) => one(s, a, { kind: 'action', ...item }, device);
const cancel = (s: LinkService, a: Actor, id: string, leaderId: string | null, device: Dev) =>
  one(s, a, { kind: 'cancel', id, leaderId }, device);
const undo = (s: LinkService, a: Actor, id: string, leaderId: string | null, newId: string, device: Dev) =>
  one(s, a, { kind: 'undo', id, leaderId, newId }, device);

// =====================================================================================================================
describe('D1 the switch (every public method)', () => {
  const use: [string, (s: LinkService, a: Actor) => Promise<unknown>][] = [
    ['status', (s, a) => s.status(a)],
    ['checkin', (s, a) => s.checkin(a)],
    ['enqueue', (s, a) => enq(s, a, checkIn(), DEV)],
    ['cancel', (s, a) => cancel(s, a, u(8888), null, DEV)],
    ['undo', (s, a) => undo(s, a, u(8888), null, u(8889), DEV)],
    ['listActions', (s, a) => s.listActions(a, { ids: u(8888) })],
    ['batch', (s, a) => s.batch(a, { device: DEV, items: [{ kind: 'identity', id: nid(), at: NOW.toISOString(), from: null, to: L_CODY }] })],
    ['lifegroups', (s, a) => s.lifegroups(a)],
    ['flows', (s, a) => s.flows(a)],
  ];
  const adm: [string, (s: LinkService, a: Actor) => Promise<unknown>][] = [
    ['rosterForMatching', (s, a) => s.rosterForMatching(a, {})],
    ['setMatch', (s, a) => s.setMatch(a, P_BEN, { studentId: null })],
    ['log', (s, a) => s.log(a, {})],
  ];
  const everyone = [ADMIN, OVERSIGHT, QUAD, GRADE, LEADER];

  // T9: the admin page (status, listActions, cancel via batch, the admin routes) works for the admin in every module state.
  const adminNotlisteds = new Set(['status', 'listActions', 'enqueue', 'cancel', 'undo', 'batch']);

  it('off: 404 MODULE_DISABLED for every role; the admin keeps its page (T9); admin routes 403 for the rest', async () => {
    const h = await setup('off');
    for (const [name, f] of use) for (const a of everyone) {
      const want = a === ADMIN && adminNotlisteds.has(name) ? 'ok' : 'MODULE_DISABLED';
      expect(`${name}:${a.role}:${await code(f(h.svc, a))}`).toBe(`${name}:${a.role}:${want}`);
    }
    for (const [name, f] of adm) for (const a of everyone) {
      expect(`${name}:${a.role}:${await code(f(h.svc, a))}`).toBe(`${name}:${a.role}:${a === ADMIN ? 'ok' : 'FORBIDDEN'}`);
    }
  });

  it('admin: admin only; everyone else 404 (403 on the admin routes)', async () => {
    const h = await setup('admin');
    for (const [name, f] of [...use, ...adm]) {
      expect(`${name}:${await code(f(h.svc, ADMIN))}`).toBe(`${name}:ok`);
      const want = adm.some(([n]) => n === name) ? 'FORBIDDEN' : 'MODULE_DISABLED';
      for (const a of [OVERSIGHT, QUAD, GRADE, LEADER]) expect(`${name}:${a.role}:${await code(f(h.svc, a))}`).toBe(`${name}:${a.role}:${want}`);
    }
  });

  it('on: link:use for every role; link:admin 403 for everyone but the admin (T9: oversights too)', async () => {
    const h = await setup('on');
    for (const [name, f] of use) for (const a of everyone) expect(`${name}:${a.role}:${await code(f(h.svc, a))}`).toBe(`${name}:${a.role}:${name === 'lifegroups' && a === LEADER ? 'MODULE_DISABLED' : 'ok'}`); // a leader login has no lifegroup report (2026-12-17)
    for (const [name, f] of adm) {
      expect(`${name}:admin:${await code(f(h.svc, ADMIN))}`).toBe(`${name}:admin:ok`);
      for (const a of [OVERSIGHT, QUAD, GRADE, LEADER]) expect(`${name}:${a.role}:${await code(f(h.svc, a))}`).toBe(`${name}:${a.role}:FORBIDDEN`);
    }
  });

  it('T10: each screen follows its own module; /link/checkin serves check-in or the report form', async () => {
    const only = async (m: Modes) => {
      const h = await setup(m);
      return Object.fromEntries(await Promise.all([...use].map(async ([n, f]) => [n, await code(f(h.svc, GRADE))])));
    };
    const ok = (names: string[]) => Object.fromEntries(use.map(([n]) => [n, names.includes(n) ? 'ok' : 'MODULE_DISABLED']));
    // batch-borne names (enqueue/cancel/undo/batch) pass the envelope when any link screen is usable; items are checked alone.
    const shared = ['status', 'listActions', 'enqueue', 'cancel', 'undo', 'batch'];
    expect(await only({ checkin: 'on' })).toEqual(ok([...shared, 'checkin']));
    expect(await only({ lifegroupReport: 'on' })).toEqual(ok([...shared, 'checkin', 'lifegroups']));
    expect(await only({ flows: 'on' })).toEqual(ok([...shared, 'flows']));
    expect(await only({ newYouthForms: 'on' })).toEqual(ok([])); // New person alone opens no link screen
  });

  it('T10: a batch item is refused when its own module is off (report off, check-in on)', async () => {
    const h = await setup({ checkin: 'on' });
    expect(await enq(h.svc, GRADE, report(), DEV)).toMatchObject({ outcome: 'refused', code: 'MODULE_DISABLED' });
    expect(await enq(h.svc, GRADE, step(), DEV)).toMatchObject({ outcome: 'refused', code: 'MODULE_DISABLED' });
    expect((await enq(h.svc, GRADE, checkIn(), DEV)).outcome).toBe('saved');
  });
});

describe('D1 status', () => {
  it('online within 2 × pollSeconds + 60 s; capabilities from the newest console; consoles seen in 10 min', async () => {
    const h = await setup();
    h.clock.now = new Date(NOW.getTime() - 11 * 60_000);
    await registerConsole(h.link, CONSOLE2, { ...CAPS, checkIn: 'off' }, 30); // older
    h.clock.now = new Date(NOW.getTime() + 180_000);
    let s = await h.svc.status(ADMIN);
    expect(s.console).toMatchObject({ lastSeenAt: NOW.toISOString(), online: true, inWindow: true, pollSeconds: 60,
      capabilities: CAPS, consoles: 1 });
    expect(s.mirrors.roster).toEqual({ takenAt: '2026-10-16T08:00:00.000Z', ageSeconds: 3780 });
    h.clock.now = new Date(NOW.getTime() + 181_000);
    s = await h.svc.status(ADMIN);
    expect(s.console.online).toBe(false);
  });

  it('Y4: staleLists goes to the admin only', async () => {
    const h = await setup();
    h.clock.now = new Date(NOW.getTime() + 13 * 3600_000);
    await registerConsole(h.link, CONSOLE, CAPS);
    expect((await h.svc.status(ADMIN)).staleLists).toContainEqual({ kind: 'roster', takenAt: '2026-10-16T08:00:00.000Z' });
    expect(await h.svc.status(OVERSIGHT)).not.toHaveProperty('staleLists');
  });

  it('no console yet: online false, capabilities null', async () => {
    const h = await setup('on', { console: false });
    const s = await h.svc.status(GRADE);
    expect(s.console).toEqual({ lastSeenAt: null, online: false, inWindow: false, pollSeconds: null, capabilities: null, consoles: 0, progress: {} });
  });
});

describe('D1 checkin read', () => {
  it('no service: today, the pick list newest first, the Friday default', async () => {
    const h = await setup();
    const r = await h.svc.checkin(GRADE);
    expect(r.today).toBe(TODAY);
    expect(r.services.map((s) => s.serviceTimeId)).toEqual([ST, ST_SUN]);
    expect(r.defaultServiceTimeId).toBe(ST);
    expect(r.people).toBeUndefined();
  });

  it('APP-43: each pick-list service says whether it is its own day’s default (Friday; Sunday 10:15 only)', async () => {
    const h = await setup();
    await h.link.replaceMirror('services', [
      { serviceTimeId: ST, serviceId: SVC, name: 'Youth', startsAt: '2026-10-16T08:30:00.000Z', ymd: TODAY, rooms: [], checkedIn: [] },
      { serviceTimeId: ST_SUN, serviceId: SVC_SUN, name: 'Connect', startsAt: '2026-10-11T00:15:00.000Z', ymd: '2026-10-11', rooms: [], checkedIn: [] },
      { serviceTimeId: ST_OLD, serviceId: SVC_OLD, name: 'Evening', startsAt: '2026-10-11T08:00:00.000Z', ymd: '2026-10-11', rooms: [], checkedIn: [] },
    ], { takenAt: '2026-10-16T08:59:00.000Z', consoleId: CONSOLE });
    const r = await h.svc.checkin(GRADE);
    expect(Object.fromEntries(r.services.map((s) => [s.serviceTimeId, s.isDefault]))).toEqual({ [ST]: true, [ST_SUN]: true, [ST_OLD]: false });
  });

  it('B9 / D3: at 00:30 on Saturday the default is still Friday\u2019s service; Sunday stays 10:15 only', async () => {
    const h = await setup();
    h.clock.now = new Date('2026-10-16T14:30:00.000Z'); // Sat 00:30 Brisbane
    const r = await h.svc.checkin(GRADE);
    expect(r.today).toBe('2026-10-17');
    expect(r.defaultServiceTimeId).toBe(ST);
    h.clock.now = new Date('2026-10-16T17:00:00.000Z'); // Sat 03:00
    expect((await h.svc.checkin(GRADE)).defaultServiceTimeId).toBeNull();
  });

  it('one service: active student + leader rows, sorted, name/grade/leader only', async () => {
    const h = await setup();
    const r = await h.svc.checkin(GRADE, ST);
    expect(r.people!.map((p) => p.name)).toEqual(['Amy Adams', 'Ben Brown', 'Cody Codeman', 'Eve Evans', 'Eve Evans', 'Tom Ten']);
    for (const p of r.people!) {
      expect(Object.keys(p).sort()).toEqual(['action', 'checkedIn', 'gender', 'grade', 'leader', 'mine', 'name', 'personId']);
    }
    const ben = r.people!.find((p) => p.personId === P_BEN)!;
    expect(ben).toMatchObject({ checkedIn: true, action: null, mine: false, grade: 9, leader: false });
    expect(r.people!.find((p) => p.personId === P_CODY)!.leader).toBe(true);
  });

  it('action is the newest row by any login; mine is createdBy === actor', async () => {
    const h = await setup();
    const it1 = checkIn(P_AMY);
    expect((await enq(h.svc, GRADE, it1, DEV)).outcome).toBe('saved');
    const mine = (await h.svc.checkin(GRADE, ST)).people!.find((p) => p.personId === P_AMY)!;
    expect(mine).toMatchObject({ checkedIn: true, mine: true, action: { id: it1.id, type: 'checkIn', status: 'pending', reason: null } });
    const theirs = (await h.svc.checkin(ADMIN, ST)).people!.find((p) => p.personId === P_AMY)!;
    expect(theirs).toMatchObject({ checkedIn: true, mine: false, action: { id: it1.id } });
  });

  it('leaders: active app leaders A–Z, matched to the roster by name', async () => {
    const h = await setup();
    const r = await h.svc.checkin(QUAD, ST);
    expect(r.leaders!.map((l) => l.name)).toEqual(['Cody  Codeman', 'Dana Day', 'Eve Evans']); // Fay is inactive
    for (const l of r.leaders!) {
      expect(Object.keys(l).sort()).toEqual(['action', 'checkedIn', 'leaderId', 'mine', 'name', 'personId']);
    }
    const by = Object.fromEntries(r.leaders!.map((l) => [l.leaderId, l]));
    expect(by[L_CODY]!.personId).toBe(P_CODY);        // one match (spaces folded)
    expect(by[L_DANA]).toMatchObject({ personId: null, checkedIn: false, action: null }); // no match
    expect(by[L_EVE]).toMatchObject({ personId: null, checkedIn: false, action: null });  // two roster rows
  });

  it('genders must agree when both are set', async () => {
    const h = await setup();
    await h.link.replaceMirror('roster', [{ personId: P_CODY, firstName: 'Dana', lastName: 'Day', gender: 'male', grade: null,
      kind: 'leader' }], { takenAt: '2026-10-16T08:30:00.000Z', consoleId: CONSOLE });
    const r = await h.svc.checkin(GRADE, ST);
    expect(r.leaders!.find((l) => l.leaderId === L_DANA)!.personId).toBeNull();
  });
});

describe('B11 / T-34 leader mapping and person kind (APP-10, APP-31, APP-55)', () => {
  it('APP-10: an app leader with a same-name student and no leader row is Not linked', async () => {
    const h = await setup();
    await h.leaders.save(leader(u(305), 'Amy Adams', 'female') as never);
    const r = await h.svc.checkin(QUAD, ST);
    expect(r.leaders!.find((l) => l.leaderId === u(305))).toMatchObject({ personId: null, checkedIn: false });
  });
  it('APP-55: two active app leaders that fold to the same name are both Not linked', async () => {
    const h = await setup();
    await h.leaders.save(leader(u(306), 'cody codeman', 'male') as never);
    const r = await h.svc.checkin(QUAD, ST);
    expect(r.leaders!.filter((l) => l.name.toLowerCase().replace(/\s+/g, ' ') === 'cody codeman').map((l) => l.personId)).toEqual([null, null]);
    await h.leaders.save(leader(u(306), 'cody codeman', 'male', false) as never); // an inactive namesake does not count
    expect((await h.svc.checkin(QUAD, ST)).leaders!.find((l) => l.leaderId === L_CODY)!.personId).toBe(P_CODY);
  });
  it('APP-31: a check-in for an other-kind person is refused; a check-out is allowed', async () => {
    const h = await setup();
    expect(await enq(h.svc, GRADE, checkIn(P_PAT), DEV)).toMatchObject({ outcome: 'refused', code: 'BAD_REQUEST',
      message: 'Only youth and leaders can be checked in here.' });
    await h.link.replaceMirror('services', [{ serviceTimeId: ST, serviceId: SVC, name: 'Youth', startsAt: '2026-10-16T08:30:00.000Z',
      ymd: TODAY, rooms: [], checkedIn: [{ personId: P_PAT, roomId: ROOM }] }], { takenAt: '2026-10-16T08:50:00.000Z', consoleId: CONSOLE });
    expect((await enq(h.svc, GRADE, checkOut(P_PAT), DEV)).outcome).toBe('saved');
  });
});

// =====================================================================================================================
describe('D2 enqueue', () => {
  it('saved: fills student_id from the roster match and service_date from the service', async () => {
    const h = await setup();
    const it1 = checkIn(P_AMY);
    const r = await enq(h.svc, GRADE, it1, DEV);
    expect(r).toMatchObject({ id: it1.id, kind: 'action', outcome: 'saved',
      action: { id: it1.id, type: 'checkIn', status: 'pending', reason: null } });
    const row = (await h.link.getAction(it1.id))!;
    expect(row).toMatchObject({ studentId: S_AMY, personId: P_AMY, serviceDate: TODAY, createdBy: GRADE_ID,
      leaderId: null, leaderName: 'quad login', dedupeKey: `checkIn:${ST}:${P_AMY}` });
  });

  it('B12 / T-36: 600 new inserts per login in 10 min; the 601st is refused RATE_LIMITED; replays and duplicates never count', async () => {
    expect(LINK_RATE_MAX).toBe(600);
    expect(LINK_RATE_WINDOW_MS).toBe(600_000);
    const h = await setup();
    const it1 = checkIn(P_AMY);
    for (let i = 0; i < 300; i++) expect((await enq(h.svc, GRADE, it1, DEV)).outcome).not.toBe('refused'); // 1 insert + 299 replays
    for (let i = 0; i < 50; i++) expect((await enq(h.svc, GRADE, checkIn(P_AMY), DEV)).outcome).toBe('duplicate');
    const ft = (i: number) => firstTimer({ payload: { serviceTimeId: ST, serviceId: SVC, firstName: 'New', lastName: `Kid${i}`, grade: 8, gender: 'male' } });
    for (let i = 0; i < 599; i++) expect((await enq(h.svc, GRADE, ft(i), DEV)).outcome).toBe('saved');
    expect(await enq(h.svc, GRADE, ft(999), DEV)).toMatchObject({ outcome: 'refused', code: 'RATE_LIMITED' });
    expect((await enq(h.svc, GRADE, it1, DEV)).outcome).toBe('replay'); // still answered after the limit
    expect((await enq(h.svc, QUAD, ft(1000), DEV)).outcome).toBe('saved'); // per login
  });

  it('replay (same id, same body) returns the row; same id, other body → LINK_ID_REUSED', async () => {
    const h = await setup();
    const it1 = checkIn(P_AMY);
    await enq(h.svc, GRADE, it1, DEV);
    expect(await enq(h.svc, GRADE, { ...it1, payload: { personId: P_AMY, serviceId: SVC, serviceTimeId: ST } }, DEV))
      .toMatchObject({ outcome: 'replay', action: { id: it1.id, status: 'pending' } });
    expect(await enq(h.svc, GRADE, { ...it1, payload: { ...it1.payload, personId: P_BEN } }, DEV))
      .toMatchObject({ outcome: 'refused', code: 'LINK_ID_REUSED' });
  });

  it('LINK_UNAVAILABLE when the newest console has the type off; no console → allowed', async () => {
    const h = await setup('on', { caps: { checkIn: 'off' } });
    expect(await enq(h.svc, GRADE, checkIn(), DEV)).toMatchObject({ outcome: 'refused', code: 'LINK_UNAVAILABLE' });
    const h2 = await setup('on', { console: false });
    expect((await enq(h2.svc, GRADE, checkIn(), DEV)).outcome).toBe('saved');
  });

  it('check-in type checks: service not in the pick list, wrong serviceId, person inactive or unknown', async () => {
    const h = await setup();
    const bad = async (it: object) => oc(await enq(h.svc, GRADE, it, DEV));
    expect(await bad(checkIn(P_AMY, { payload: { serviceTimeId: ST_OLD, serviceId: SVC_OLD, personId: P_AMY } }))).toBe('BAD_REQUEST');
    expect(await bad(checkIn(P_AMY, { payload: { serviceTimeId: ST, serviceId: SVC_SUN, personId: P_AMY } }))).toBe('BAD_REQUEST');
    expect(await bad(checkIn(P_OLD))).toBe('BAD_REQUEST');
    expect(await bad(checkIn(u(999)))).toBe('BAD_REQUEST');
    expect(await bad({ id: nid(), type: 'checkIn', payload: { serviceTimeId: ST } })).toBe('VALIDATION_ERROR'); // Zod
  });

  it('report type checks: date window, attendees ⊆ members, didNotMeet, serviceTimeId in link_services', async () => {
    const h = await setup();
    const st = async (it: object) => oc(await enq(h.svc, OVERSIGHT, it, DEV));
    expect(await st(report({ date: '2026-10-17' }))).toBe('BAD_REQUEST');                   // > today
    expect(await st(report({ date: '2026-08-20' }))).toBe('BAD_REQUEST');                   // < today − 56 (T3, 2026-10-21)
    expect(await st(report({ date: '2026-08-21' }))).toBe('saved');                   // = today − 56
    expect(await st(report({ date: '2026-10-03', attendees: [P_BEN] }))).toBe('BAD_REQUEST'); // not a member
    expect(await st(report({ date: '2026-10-04', didNotMeet: true }))).toBe('VALIDATION_ERROR');  // attendees with didNotMeet
    expect(await st(report({ date: '2026-10-05', serviceTimeId: u(998) }))).toBe('BAD_REQUEST');
    expect(await st(report({ date: '2026-10-06', serviceTimeId: ST_OLD }))).toBe('saved'); // in link_services, not the pick list
    expect(await st(report({ date: '2026-10-07', groupId: u(997) }))).toBe('BAD_REQUEST');
  });

  it('report scope: a group out of scope is 403', async () => {
    const h = await setup();
    expect(await enq(h.svc, GRADE, report({ groupId: G10M, attendees: [P_TOM] }), DEV))
      .toMatchObject({ outcome: 'refused', code: 'FORBIDDEN' });
  });

  it('flow step checks: unknown row, step moved, out of scope', async () => {
    const h = await setup();
    expect((await enq(h.svc, OVERSIGHT, step({ rowId: u(996) }), DEV)).code).toBe('BAD_REQUEST');
    expect((await enq(h.svc, OVERSIGHT, step({ stepId: STEP2 }), DEV)).code).toBe('BAD_REQUEST');
    expect((await enq(h.svc, GRADE2, step({}, { leaderId: L_CODY }), DEV)).code).toBe('FORBIDDEN'); // F1: an in-scope "I am" for the boys login
    expect((await enq(h.svc, GRADE, step({ rowId: FR2, stepId: STEP2, personId: null }), DEV)).code).toBe('FORBIDDEN');
    const ok = step();
    expect(await enq(h.svc, GRADE, ok, DEV)).toMatchObject({ outcome: 'saved' });
    expect(await h.link.getAction(ok.id)).toMatchObject({ serviceDate: TODAY, personId: P_AMY, studentId: S_AMY });
  });

  it('names over 60 characters are refused', async () => {
    const h = await setup();
    const it1 = firstTimer();
    (it1.payload as Record<string, unknown>).firstName = 'x'.repeat(61);
    expect((await enq(h.svc, GRADE, it1, DEV)).code).toBe('VALIDATION_ERROR');
    const ok = firstTimer();
    expect(await enq(h.svc, GRADE, ok, DEV)).toMatchObject({ outcome: 'saved' });
    expect(await h.link.getAction(ok.id)).toMatchObject({ personId: null, studentId: null, serviceDate: TODAY });
  });

  it('notes: only on note types; 1,800 ok, 1,801 refused', async () => {
    const h = await setup();
    expect((await enq(h.svc, GRADE, checkIn(P_AMY, { note: 'hi' }), DEV)).code).toBe('BAD_REQUEST');
    expect((await enq(h.svc, GRADE, step({}, { note: 'x'.repeat(1801) }), DEV)).code).toBe('BAD_REQUEST');
    expect((await enq(h.svc, GRADE, step({}, { note: 'x'.repeat(1800) }), DEV)).outcome).toBe('saved');
  });

  it('notes: the leader note is capped so "Self identified leader: <name> — <note>" fits 1,900 (X1)', async () => {
    const h = await setup();
    const r1900 = await enq(h.svc, GRADE, step({}, { note: 'x'.repeat(1900) }), DEV);
    expect(r1900).toMatchObject({ outcome: 'refused', code: 'BAD_REQUEST', message: 'A note can be up to 1800 characters.' });
    const LONG = 'c0000000-0000-4000-8000-00000000abcd';
    const name = 'N'.repeat(90);
    await h.leaders.save(leader(LONG, name, 'female') as never);
    const room = 1900 - 'Self identified leader: '.length - name.length - ' — '.length; // 1783
    const over = await enq(h.svc, GRADE, step({}, { note: 'x'.repeat(room + 1), leaderId: LONG }), DEV);
    expect(over).toMatchObject({ outcome: 'refused', code: 'BAD_REQUEST', message: `A note can be up to ${room} characters.` });
    const fits = step({}, { note: 'x'.repeat(room), leaderId: LONG });
    expect((await enq(h.svc, GRADE, fits, DEV)).outcome).toBe('saved');
    // The stored note stays the leader's own words.
    expect(h.link._peekNote(fits.id)).toBe('x'.repeat(room));
  });

  it('"I am" is required for reports and flow steps', async () => {
    const h = await setup();
    for (const it of [report({}, { leaderId: null }), edit({}, { leaderId: u(995) }), step({}, { leaderId: undefined })]) {
      expect(await enq(h.svc, OVERSIGHT, it, DEV)).toMatchObject({ outcome: 'refused', code: 'BAD_REQUEST', message: 'Answer "Who are you?" first.' });
    }
  });

  it('a junior leader login always gets its bound leaderId; other types fall back to the login name', async () => {
    const h = await setup();
    const it1 = checkIn(P_AMY, { leaderId: L_DANA });
    await enq(h.svc, LEADER, it1, DEV);
    expect(await h.link.getAction(it1.id)).toMatchObject({ leaderId: L_CODY, leaderName: 'Cody  Codeman' });
    const it2 = checkIn(P_BEN, { leaderId: L_DANA });
    await enq(h.svc, GRADE, it2, DEV);
    expect(await h.link.getAction(it2.id)).toMatchObject({ leaderId: L_DANA, leaderName: 'Dana Day' });
    const it3 = checkIn(P_TOM);
    await enq(h.svc, GRADE, it3, DEV);
    expect(await h.link.getAction(it3.id)).toMatchObject({ leaderId: null, leaderName: 'quad login' });
  });

  it('same-action dedupe: a second checkIn from another login → duplicate + existingId, one row', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    await enq(h.svc, GRADE, a, DEV);
    setRow(h.link, a.id, { status: 'sent', result_at: NOW.toISOString() }); // not open any more
    expect(await enq(h.svc, QUAD, checkIn(P_AMY), DEV)).toMatchObject({ outcome: 'duplicate', existingId: a.id, action: { id: a.id, status: 'sent' } });
    expect(await h.link.listActions({ personId: P_AMY })).toHaveLength(1);
  });

  it('a sent check-in then a kiosk check-out (newer mirror, out) allows a new check-in', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    await enq(h.svc, GRADE, a, DEV);
    setRow(h.link, a.id, { status: 'sent', result_at: '2026-10-16T08:40:00.000Z' });
    await h.link.replaceMirror('services', [{ serviceTimeId: ST, serviceId: SVC, name: 'Youth', startsAt: '2026-10-16T08:30:00.000Z',
      ymd: TODAY, rooms: [], checkedIn: [] }], { takenAt: '2026-10-16T08:50:00.000Z', consoleId: CONSOLE });
    expect((await enq(h.svc, QUAD, checkIn(P_AMY), DEV)).outcome).toBe('saved');
  });

  it('a junior leader\'s cancel is owned and logged under its bound leader', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    await enq(h.svc, LEADER, a, DEV);
    expect((await cancel(h.svc, LEADER, a.id, L_DANA, DEV)).outcome).toBe('cancelled');
    const log = await h.link.listLog({ from: T0, to: '2026-11-01T00:00:00.000Z', event: 'cancel', limit: 5 });
    expect(log[0]).toMatchObject({ leaderId: L_CODY, leaderName: 'Cody  Codeman' });
  });

  it('checkOut after a pending check-in → cancelled (B4); after a sent check-in → saved; with no check-in → 400', async () => {
    const h = await setup();
    await enq(h.svc, GRADE, checkIn(P_AMY), DEV);
    expect((await enq(h.svc, GRADE, checkOut(P_AMY), DEV)).outcome).toBe('cancelled');
    const c = checkIn(P_TOM);
    await enq(h.svc, GRADE, c, DEV);
    setRow(h.link, c.id, { status: 'sent', result_at: NOW.toISOString() });
    expect((await enq(h.svc, GRADE, checkOut(P_TOM), DEV)).outcome).toBe('saved');
    expect((await enq(h.svc, GRADE, checkOut(P_EVE1), DEV)).code).toBe('BAD_REQUEST');
    expect((await enq(h.svc, GRADE, checkOut(P_BEN), DEV)).outcome).toBe('saved'); // in by the mirror
  });

  it('report duplicate by key → duplicate + existingId', async () => {
    const h = await setup();
    const a = report({ date: '2026-10-14' });
    await enq(h.svc, OVERSIGHT, a, DEV);
    expect(await enq(h.svc, GRADE, report({ date: '2026-10-14' }), DEV)).toMatchObject({ outcome: 'duplicate', existingId: a.id });
  });

  it('editReport: last report, editable, base, date', async () => {
    const h = await setup();
    const st = async (it: object, a: Actor = OVERSIGHT) => enq(h.svc, a, it, DEV);
    expect((await st(edit({ reportId: u(994) }))).code).toBe('BAD_REQUEST');
    expect(await st(edit({ groupId: G10M, reportId: R2, date: '2026-10-14', attendees: [P_TOM],
      base: { date: '2026-10-14', didNotMeet: false, attendees: [P_TOM], guests: 0, serviceTimeId: null } })))
      .toMatchObject({ outcome: 'refused', code: 'LINK_EDIT_IN_ELVANTO', reason: 'multi-service' });
    expect((await st(edit({ base: { date: '2026-10-13', didNotMeet: false, attendees: [P_AMY], guests: 2, serviceTimeId: null } }))).code).toBe('BAD_REQUEST');
    expect((await st(edit({ date: '2026-10-12' }))).code).toBe('BAD_REQUEST');
    expect((await st(edit())).outcome).toBe('saved');
  });

  it('editReport: the overlay (newest sent submit with report_id after the groups push) is the last report', async () => {
    const h = await setup();
    const sub = report({ date: '2026-10-15' });
    await enq(h.svc, OVERSIGHT, sub, DEV);
    const NEW_R = u(413);
    setRow(h.link, sub.id, { status: 'sent', result_at: '2026-10-16T08:45:00.000Z', report_id: NEW_R });
    expect((await enq(h.svc, OVERSIGHT, edit({ reportId: u(998) }), DEV)).code).toBe('BAD_REQUEST'); // not in the group at all
    expect((await enq(h.svc, OVERSIGHT, edit({ reportId: NEW_R, date: '2026-10-15',
      base: { date: '2026-10-15', didNotMeet: false, attendees: [P_AMY], guests: 0, serviceTimeId: null } }), DEV)).outcome).toBe('saved');
  });
});

// =====================================================================================================================
describe('B6 / T-30 undo and ownership (APP-5, APP-50)', () => {
  it('two "I am" leaders on one login: the second can check out (and Undo) the first leader sent check-in', async () => {
    const h = await setup();
    const a = checkIn(P_AMY, { leaderId: L_DANA });
    await enq(h.svc, GRADE, a, DEV);
    expect(await undo(h.svc, GRADE, a.id, L_CODY, nid(), DEV)).toMatchObject({ outcome: 'refused', code: 'LINK_NOT_YOURS' }); // pending: a cancel
    setRow(h.link, a.id, { status: 'sent', result_at: NOW.toISOString() });
    const newId = nid();
    expect(await undo(h.svc, GRADE, a.id, L_CODY, newId, DEV)).toMatchObject({ outcome: 'saved',
      action: { id: newId, type: 'checkOut', status: 'pending' }, mine: true });
    const b = checkIn(P_TOM, { leaderId: L_DANA });
    await enq(h.svc, GRADE, b, DEV);
    setRow(h.link, b.id, { status: 'sent', result_at: NOW.toISOString() });
    expect((await enq(h.svc, GRADE2, checkOut(P_TOM, { leaderId: L_CODY }), DEV)).outcome).toBe('saved');
  });
  it('mine comes from the server: true on saved and replay, false on duplicate', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    expect((await enq(h.svc, GRADE, a, DEV)).mine).toBe(true);
    expect((await enq(h.svc, GRADE, a, DEV)).mine).toBe(true); // replay
    const r = await h.svc.batch(QUAD, { items: [{ kind: 'action', ...checkIn(P_AMY) }] });
    expect(r.results[0]).toMatchObject({ outcome: 'duplicate', existingId: a.id, mine: false });
  });
});

describe('B8 / T-39 tap time (APP-16), /link/batch only', () => {
  const at = (iso: string) => new Date(iso);
  it('APP-16 A: a queue opened 6 days later is refused too-old (tap time, not arrival time)', async () => {
    const h = await setup();
    h.clock.now = at('2026-10-22T09:00:00.000Z'); // Thu next week; last Friday is still in the pick list
    const old = { kind: 'action', ...checkIn(P_AMY), queuedAt: '2026-10-16T08:40:00.000Z' };
    const fresh = { kind: 'action', ...checkIn(P_TOM), queuedAt: '2026-10-22T08:59:00.000Z' };
    const r = await h.svc.batch(GRADE, { device: DEV, sentAt: '2026-10-22T09:00:00.000Z', items: [old, fresh] });
    expect(r.results[0]).toMatchObject({ outcome: 'refused', code: 'LINK_TOO_OLD', reason: 'too-old',
      message: 'Too late to send. Do it in Elvanto.' });
    expect(r.results[1]).toMatchObject({ outcome: 'saved' });
    expect(await h.link.getAction(old.id)).toBeNull();
  });
  it('APP-16 B: A taps in at 7:00 offline; B checks in at 7:01 and out at 9:00; A flushes at 9:30 → stale', async () => {
    const h = await setup();
    h.clock.now = at('2026-10-16T09:01:00.000Z');
    const b1 = checkIn(P_AMY);
    await enq(h.svc, QUAD, b1, DEV);
    setRow(h.link, b1.id, { status: 'sent', result_at: '2026-10-16T09:02:00.000Z' });
    h.clock.now = at('2026-10-16T11:00:00.000Z');
    expect((await enq(h.svc, QUAD, checkOut(P_AMY), DEV)).outcome).toBe('saved');
    h.clock.now = at('2026-10-16T11:30:00.000Z');
    // A's phone clock runs 1 h slow: tapped at its 08:00 (server 09:00), sent at its 10:30 (server 11:30)
    const a = { kind: 'action', ...checkIn(P_AMY), queuedAt: '2026-10-16T08:00:00.000Z' };
    const r = await h.svc.batch(GRADE, { device: DEV, sentAt: '2026-10-16T10:30:00.000Z', items: [a] });
    expect(r.results[0]).toMatchObject({ outcome: 'refused', code: 'LINK_STALE', reason: 'stale',
      message: 'Someone else changed this after your tap. Reload.' });
  });
  it('B8 follow-up: a phone\u2019s own earlier batch never makes its later item stale; another phone\u2019s newer row does', async () => {
    const h = await setup();
    const at = (iso: string) => new Date(iso);
    const PHONE_A = { id: 'dev-a', label: 'iPhone · Safari' }, PHONE_B = { id: 'dev-b', label: 'Android · Chrome' };
    // batch 1 (a full batch of 50) lands at 09:10; Amy's check-in was tapped at 09:00
    h.clock.now = at('2026-10-16T09:10:00.000Z');
    const amyIn = { kind: 'action', ...checkIn(P_AMY), queuedAt: '2026-10-16T09:00:00.000Z' };
    const fill = Array.from({ length: 49 }, (_, i) => ({ kind: 'action', ...firstTimer({ payload: { serviceTimeId: ST, serviceId: SVC,
      firstName: 'New', lastName: `Kid${i}`, grade: 8, gender: 'male' } }), queuedAt: '2026-10-16T09:00:00.000Z' }));
    const r1 = await h.svc.batch(GRADE, { device: PHONE_A, sentAt: '2026-10-16T09:10:00.000Z', items: [amyIn, ...fill] });
    expect(r1.results.every((x) => x.outcome === 'saved')).toBe(true);
    setRow(h.link, amyIn.id, { status: 'sent', result_at: '2026-10-16T09:11:00.000Z' });
    // batch 2 from the same phone: Amy's check-out was tapped at 09:05, before batch 1 reached the server
    h.clock.now = at('2026-10-16T09:12:00.000Z');
    const amyOut = { kind: 'action', ...checkOut(P_AMY), queuedAt: '2026-10-16T09:05:00.000Z' };
    expect((await h.svc.batch(GRADE, { device: PHONE_A, sentAt: '2026-10-16T09:12:00.000Z', items: [amyOut] })).results[0])
      .toMatchObject({ outcome: 'saved' });
    // another phone (same shared login): Tom checked in at 09:20 by phone B; phone A's check-out tapped at 09:15 is stale
    h.clock.now = at('2026-10-16T09:20:00.000Z');
    const tomIn = { kind: 'action', ...checkIn(P_TOM) };
    await h.svc.batch(GRADE, { device: PHONE_B, items: [tomIn] });
    setRow(h.link, tomIn.id, { status: 'sent', result_at: '2026-10-16T09:21:00.000Z' });
    h.clock.now = at('2026-10-16T09:30:00.000Z');
    const tomOut = { kind: 'action', ...checkOut(P_TOM), queuedAt: '2026-10-16T09:15:00.000Z' };
    expect((await h.svc.batch(GRADE, { device: PHONE_A, sentAt: '2026-10-16T09:30:00.000Z', items: [tomOut] })).results[0])
      .toMatchObject({ outcome: 'refused', code: 'LINK_STALE' });
    // and a phone with no device id gets no exemption
    const tomOut2 = { kind: 'action', ...checkOut(P_TOM), queuedAt: '2026-10-16T09:15:00.000Z' };
    expect((await h.svc.batch(GRADE, { sentAt: '2026-10-16T09:30:00.000Z', items: [tomOut2] })).results[0])
      .toMatchObject({ code: 'LINK_STALE' });
  });
  it('items of the same batch never make each other stale; no queuedAt counts as now; the single routes are unchanged', async () => {
    const h = await setup();
    const inn = { kind: 'action', ...checkIn(P_AMY), queuedAt: '2026-10-16T08:00:00.000Z' };
    const out = { kind: 'action', ...checkOut(P_TOM), queuedAt: '2026-10-16T08:10:00.000Z' };
    const tomIn = { kind: 'action', ...checkIn(P_TOM), queuedAt: '2026-10-16T08:05:00.000Z' };
    // Tom: in then out within one batch (B4 cancels the pending check-in)
    const r = await h.svc.batch(GRADE, { device: DEV, sentAt: NOW.toISOString(), items: [inn, tomIn, out] });
    expect(r.results.map((x) => x.outcome)).toEqual(['saved', 'saved', 'cancelled']);
    const plain = { kind: 'action', ...checkIn(P_EVE1) };
    expect((await h.svc.batch(GRADE, { device: DEV, items: [plain] })).results[0]!.outcome).toBe('saved');
    // a future tap (phone clock ahead) is clamped to now
    const ahead = { kind: 'action', ...checkIn(P_EVE2), queuedAt: '2026-10-17T09:00:00.000Z' };
    expect((await h.svc.batch(GRADE, { device: DEV, sentAt: NOW.toISOString(), items: [ahead] })).results[0]!.outcome).toBe('saved');
  });
});

describe('R2-G1 G1-2: a same-direction tap after another leader’s answers duplicate, not stale', () => {
  const at = (iso: string) => new Date(iso);
  for (const status of ['pending', 'sent'] as const) {
    it(`B tapped in at 09:00:00, A's check-in row (${status}) was stored at 09:00:01 -> B gets duplicate with A's row`, async () => {
      const h = await setup();
      const PHONE_A = { id: 'dev-a', label: 'iPhone · Safari' }, PHONE_B = { id: 'dev-b', label: 'Android · Chrome' };
      h.clock.now = at('2026-10-16T09:00:01.000Z');
      const aIn = checkIn(P_AMY);
      expect((await enq(h.svc, QUAD, aIn, PHONE_A)).outcome).toBe('saved');
      if (status === 'sent') setRow(h.link, aIn.id, { status: 'sent', result_at: '2026-10-16T09:00:20.000Z' });
      h.clock.now = at('2026-10-16T09:00:30.000Z');
      const bIn = { kind: 'action', ...checkIn(P_AMY), queuedAt: '2026-10-16T09:00:00.000Z' };
      const r = await h.svc.batch(GRADE, { device: PHONE_B, sentAt: '2026-10-16T09:00:30.000Z', items: [bIn] });
      expect(r.results[0]).toMatchObject({ outcome: 'duplicate', existingId: aIn.id, mine: false });
      expect(await h.link.getAction(bIn.id)).toBeNull(); // no second row
    });
  }
});

describe('B4 / T-24 ordering (APP-3, APP-45)', () => {
  // M2 (operator ruling 2026-10-24): over a claimed (mid-send) check-in, a check-out is queued behind it, not refused.
  const lease = (h: Awaited<ReturnType<typeof setup>>) => h.link.claim({ console: { consoleId: CONSOLE, label: 'Office PC', contractVersion: 1,
    consoleVersion: '1.0', inWindow: true, pollSeconds: 60, capabilities: CAPS, linkRev: 1 }, max: 10, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
  it('APP-3 A: a checkOut over a pending check-in cancels it and answers cancelled; over a claimed one it queues behind it (M2)', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    await enq(h.svc, GRADE, a, DEV);
    setRow(h.link, a.id, { status: 'claimed' });
    const q = checkOut(P_AMY);
    expect(await enq(h.svc, QUAD, q, DEV)).toMatchObject({ outcome: 'saved', action: { id: q.id, type: 'checkOut', status: 'pending' } });
    expect((await lease(h)).map((r) => r.row.id)).not.toContain(q.id); // the claim holds it behind the claimed check-in
    setRow(h.link, a.id, { status: 'sent', result_at: NOW.toISOString() });
    expect((await lease(h)).map((r) => r.row.id)).toContain(q.id);
  });
  it('M2 + retry (link seam review #1): a console retry on the claimed check-in cancels it and the check-out queued behind it', async () => {
    for (const queued of [true, false]) {
      const h = await setup();
      const sync = makeSyncService({ link: h.link, settings: h.settings, students: h.students, users: h.users, now: () => h.clock.now });
      const a = checkIn(P_AMY);
      await enq(h.svc, GRADE, a, DEV);
      expect((await lease(h)).map((r) => r.row.id)).toContain(a.id);
      const q = checkOut(P_AMY);
      if (queued) expect((await enq(h.svc, QUAD, q, DEV)).outcome).toBe('saved');
      await sync.result({ contractVersion: 1, consoleId: CONSOLE, results: [{ id: a.id, outcome: 'retry', retrySeconds: 60, reason: 'console-busy' }] });
      // Nothing reached Elvanto yet, so the Undo / Check out wins, as before M2: neither row is sent. With nothing queued, the retry stands.
      expect((await h.link.getAction(a.id))!.status).toBe(queued ? 'cancelled' : 'pending');
      if (queued) expect((await h.link.getAction(q.id))!.status).toBe('cancelled');
    }
  });
  it('APP-3 A (pending): a checkOut over a pending check-in cancels it and answers cancelled', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    await enq(h.svc, GRADE, a, DEV);
    setRow(h.link, a.id, { status: 'pending', retry_at: '2026-10-16T09:01:00.000Z' }); // the console answered retry
    const out = checkOut(P_AMY);
    expect(await enq(h.svc, QUAD, out, DEV)).toMatchObject({ outcome: 'cancelled',
      action: { id: a.id, type: 'checkIn', status: 'cancelled' } });
    expect((await h.link.getAction(a.id))!.status).toBe('cancelled');
    expect(await h.link.getAction(out.id)).toBeNull();
  });
  it('APP-3 B: Undo of a claimed check-in queues a check-out behind it (M2); Undo of a pending one cancels it', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    await enq(h.svc, GRADE, a, DEV);
    setRow(h.link, a.id, { status: 'claimed' });
    const outId = nid();
    expect(await undo(h.svc, GRADE, a.id, null, outId, DEV)).toMatchObject({ id: a.id, kind: 'undo', outcome: 'saved' });
    expect(await h.link.getAction(outId)).toMatchObject({ type: 'checkOut', status: 'pending', personId: P_AMY });
  });
  it('APP-3 B (pending): Undo of a pending check-in cancels it, no check-out', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    await enq(h.svc, GRADE, a, DEV);
    expect((await undo(h.svc, GRADE, a.id, null, nid(), DEV)).outcome).toBe('cancelled');
    expect(await h.link.listActions({ personId: P_AMY, types: ['checkOut'] })).toHaveLength(0);
  });
  it('an unclear opposite row refuses both ways', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    await enq(h.svc, GRADE, a, DEV);
    setRow(h.link, a.id, { status: 'unclear' });
    expect(await enq(h.svc, GRADE, checkOut(P_AMY), DEV)).toMatchObject({ code: 'LINK_STILL_SENDING' });
    const b = checkIn(P_TOM);
    await enq(h.svc, GRADE, b, DEV);
    setRow(h.link, b.id, { status: 'sent', result_at: NOW.toISOString() });
    const o = checkOut(P_TOM);
    await enq(h.svc, GRADE, o, DEV);
    setRow(h.link, o.id, { status: 'claimed' });
    expect(await enq(h.svc, GRADE, checkIn(P_TOM), DEV)).toMatchObject({ code: 'LINK_STILL_SENDING' });
  });
  it('APP-45 in-out-in: a checkIn over a pending check-out cancels the check-out and returns the open check-in as duplicate', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    await enq(h.svc, GRADE, a, DEV);
    setRow(h.link, a.id, { status: 'sent', result_at: NOW.toISOString() });
    const o = checkOut(P_AMY);
    expect((await enq(h.svc, QUAD, o, DEV)).outcome).toBe('saved');
    expect(await enq(h.svc, GRADE, checkIn(P_AMY), DEV)).toMatchObject({ outcome: 'duplicate', existingId: a.id,
      action: { id: a.id, type: 'checkIn', status: 'sent' } });
    expect((await h.link.getAction(o.id))!.status).toBe('cancelled');
    // console offline the whole time: in (pending), out cancels it, in again is a fresh check-in
    const b = checkIn(P_TOM);
    await enq(h.svc, GRADE, b, DEV);
    expect((await enq(h.svc, QUAD, checkOut(P_TOM), DEV)).outcome).toBe('cancelled');
    const c = checkIn(P_TOM);
    expect((await enq(h.svc, GRADE, c, DEV)).outcome).toBe('saved');
    expect((await h.link.listActions({ personId: P_TOM, statuses: ['pending'] })).map((r) => r.id)).toEqual([c.id]);
  });
  it('smoke-2: a re-sent check-out that cancelled a pending check-in answers cancelled again (same id only)', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    const o = checkOut(P_AMY);
    const items = [{ kind: 'action', ...a }, { kind: 'action', ...o }];
    const first = (await h.svc.batch(QUAD, { device: DEV, items })).results;
    expect(first.map(oc)).toEqual(['saved', 'cancelled']);
    const again = (await h.svc.batch(QUAD, { device: DEV, items })).results; // lost reply: the phone re-sends
    expect(again.map(oc)).toEqual(['replay', 'cancelled']);
    expect(again[1]).toMatchObject({ id: o.id, action: { id: a.id, type: 'checkIn', status: 'cancelled' } });
    expect(await h.link.getAction(o.id)).toBeNull();
    // precise: a NEW check-out (other id) is still refused, the person is not in
    expect(await enq(h.svc, QUAD, checkOut(P_AMY), DEV)).toMatchObject({ outcome: 'refused', message: 'Not checked in to this service.' });
    // the same id as a different type is id reuse, not a replay
    expect(await enq(h.svc, QUAD, { ...checkIn(P_AMY), id: o.id }, DEV)).toMatchObject({ outcome: 'refused', code: 'LINK_ID_REUSED' });
  });
  it('smoke-2 mirror: a re-sent check-in that cancelled a pending check-out answers the same duplicate', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    await enq(h.svc, GRADE, a, DEV);
    setRow(h.link, a.id, { status: 'sent', result_at: NOW.toISOString() });
    const o = checkOut(P_AMY);
    expect((await enq(h.svc, QUAD, o, DEV)).outcome).toBe('saved');
    const b = checkIn(P_AMY);
    const want = { outcome: 'duplicate', existingId: a.id, action: { id: a.id, type: 'checkIn', status: 'sent' } };
    expect(await enq(h.svc, GRADE, b, DEV)).toMatchObject(want);
    // the person is then checked out at the kiosk (a sent check-out); the lost-reply re-send must not check them in again
    const k = checkOut(P_AMY);
    await enq(h.svc, QUAD, k, DEV);
    setRow(h.link, k.id, { status: 'sent', result_at: NOW.toISOString() });
    expect(await enq(h.svc, GRADE, b, DEV)).toMatchObject({ outcome: 'duplicate' });
    expect(await h.link.getAction(b.id)).toBeNull();
  });
  it('a check-in without serviceId gets a specific message', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    delete (a.payload as Record<string, unknown>).serviceId;
    expect(await enq(h.svc, GRADE, a, DEV)).toMatchObject({ outcome: 'refused', message: 'A check-in needs the service (serviceId).' });
  });
});

describe('D3 cancel, undo, listActions', () => {
  it('cancel: same login + same "I am" → cancelled; other "I am" or other login → LINK_NOT_YOURS; null/null is the same', async () => {
    const h = await setup();
    const a = checkIn(P_AMY, { leaderId: L_DANA });
    await enq(h.svc, GRADE, a, DEV);
    expect(await cancel(h.svc, GRADE, a.id, L_CODY, DEV)).toMatchObject({ outcome: 'refused', code: 'LINK_NOT_YOURS' });
    expect(await cancel(h.svc, GRADE2, a.id, L_DANA, DEV)).toMatchObject({ outcome: 'refused', code: 'LINK_NOT_YOURS' });
    expect(await cancel(h.svc, GRADE, a.id, L_DANA, DEV)).toMatchObject({ outcome: 'cancelled' });
    const b = checkIn(P_BEN);
    await enq(h.svc, GRADE, b, DEV);
    expect((await cancel(h.svc, GRADE, b.id, null, DEV)).outcome).toBe('cancelled');
  });

  it('admin (On) can cancel anyone\'s, an oversight login no longer can (T9); not pending → too-late', async () => {
    const h = await setup();
    const a = checkIn(P_AMY, { leaderId: L_DANA });
    await enq(h.svc, GRADE, a, DEV);
    expect(await cancel(h.svc, OVERSIGHT, a.id, null, DEV)).toMatchObject({ outcome: 'refused', code: 'LINK_NOT_YOURS' });
    expect((await cancel(h.svc, ADMIN, a.id, null, DEV)).outcome).toBe('cancelled');
    const b = report();
    await enq(h.svc, GRADE, b, DEV);
    setRow(h.link, b.id, { status: 'claimed' });
    expect(await cancel(h.svc, GRADE, b.id, L_DANA, DEV)).toMatchObject({ outcome: 'too-late', code: 'LINK_TOO_LATE' });
  });

  it('undo: pending check-in → cancelled; sent check-in → a new checkOut; non-check-in → 400', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    await enq(h.svc, GRADE, a, DEV);
    expect((await undo(h.svc, GRADE, a.id, null, nid(), DEV)).outcome).toBe('cancelled');
    const b = checkIn(P_TOM);
    await enq(h.svc, GRADE, b, DEV);
    setRow(h.link, b.id, { status: 'sent', result_at: NOW.toISOString() });
    const newId = nid();
    expect(await undo(h.svc, GRADE, b.id, null, newId, DEV)).toMatchObject({ outcome: 'saved',
      action: { id: newId, type: 'checkOut', status: 'pending' } });
    // B6: past pending, Undo is a plain check-out (no owner rule); the check-out already waits, so a duplicate
    expect(await undo(h.svc, QUAD, b.id, null, nid(), DEV)).toMatchObject({ outcome: 'duplicate', existingId: newId });
    const c = step();
    await enq(h.svc, GRADE, c, DEV);
    expect((await undo(h.svc, GRADE, c.id, L_DANA, nid(), DEV)).code).toBe('BAD_REQUEST');
  });

  it('listActions: own rows only for non-admins; detail for link:admin only; contract shape', async () => {
    const h = await setup();
    const a = step({}, { note: 'private words' });
    const b = checkIn(P_BEN);
    await enq(h.svc, GRADE, a, DEV);
    await enq(h.svc, QUAD, b, DEV);
    setRow(h.link, b.id, { detail: 'console sentence' });
    const ids = [a.id, b.id].join(',');
    const mine = await h.svc.listActions(GRADE, { ids });
    expect(mine.map((r) => r.id)).toEqual([a.id]);
    expect(Object.keys(mine[0]!).sort()).toEqual(['createdAt', 'hasNote', 'id', 'leaderName', 'login', 'reason', 'resultAt',
      'status', 'type']);
    expect(mine[0]).toMatchObject({ login: 'juniorgirls', leaderName: 'Dana Day', hasNote: true });
    expect(JSON.stringify(mine)).not.toContain('private words');
    expect(await h.svc.listActions(OVERSIGHT, { ids })).toEqual([]); // T9: an oversight login sees its own rows only
    const all = await h.svc.listActions(ADMIN, { ids });
    expect(all.map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
    expect(all.find((r) => r.id === b.id)).toMatchObject({ detail: 'console sentence', login: 'g79', hasNote: false });
    expect((await h.svc.listActions(ADMIN, { serviceDate: TODAY, type: 'checkIn' })).map((r) => r.id)).toEqual([b.id]);
  });
  it('Plan F: a door login (check-in the only feature on) reads its own check-in rows by id with the console result; other logins see the pending tap as checked in', async () => {
    const h = await setup({ newYouthForms: 'off', checkin: 'on', lifegroupReport: 'off', flows: 'off' });
    const a = checkIn(P_AMY), b = checkIn(P_BEN);
    await enq(h.svc, LEADER, a, DEV);
    await enq(h.svc, GRADE, b, DEV);
    // Other phones: a pending tap from another login already counts as checked in on their 60 s list reload.
    expect((await h.svc.checkin(GRADE, ST)).people!.find((p) => p.personId === P_AMY)).toMatchObject({ checkedIn: true, mine: false, action: { id: a.id, status: 'pending' } });
    setRow(h.link, a.id, { status: 'sent', result_at: NOW.toISOString() });
    const rows = await h.svc.listActions(LEADER, { ids: [a.id, b.id].join(',') });
    expect(rows.map((r) => r.id)).toEqual([a.id]); // another login's tap is never returned to a non-admin
    expect(rows[0]).toMatchObject({ type: 'checkIn', status: 'sent', resultAt: NOW.toISOString() });
  });
  it('B3 / T-7: an unclear row carries the person for link:admin only; other rows and other roles never do', async () => {
    const h = await setup();
    const a = checkIn(P_BEN);
    const b = checkIn(P_AMY);
    await enq(h.svc, GRADE, a, DEV);
    await enq(h.svc, GRADE, b, DEV);
    setRow(h.link, a.id, { status: 'unclear', reason: 'lease-lost' });
    const all = await h.svc.listActions(ADMIN, { serviceDate: TODAY, type: 'checkIn' });
    expect(all.find((r) => r.id === a.id)).toMatchObject({ status: 'unclear', type: 'checkIn', name: 'Ben Brown' });
    expect(all.find((r) => r.id === b.id)).not.toHaveProperty('name');
    expect((await h.svc.listActions(GRADE, { ids: a.id }))[0]).not.toHaveProperty('name');
  });
  it('B17: a first-timer row carries its name for link:admin (the waiting list), never for others', async () => {
    const h = await setup();
    const f = firstTimer();
    await enq(h.svc, GRADE, f, DEV);
    expect((await h.svc.listActions(ADMIN, { serviceDate: TODAY, type: 'firstTimerCheckIn' }))[0]).toMatchObject({ name: 'New Kid' });
    expect((await h.svc.listActions(GRADE, { ids: f.id }))[0]).not.toHaveProperty('name');
  });
});

// =====================================================================================================================
describe('D4 batch and the action log', () => {
  it('envelope: 0 or 51 items, or no items array → 400 VALIDATION_ERROR', async () => {
    const h = await setup();
    expect(await code(h.svc.batch(GRADE, { device: DEV, items: [] }))).toBe('VALIDATION_ERROR');
    const many = Array.from({ length: 51 }, () => ({ kind: 'action', ...checkIn() }));
    expect(await code(h.svc.batch(GRADE, { device: DEV, items: many }))).toBe('VALIDATION_ERROR');
    expect(await code(h.svc.batch(GRADE, { device: DEV }))).toBe('VALIDATION_ERROR');
    const h2 = await setup('off');
    expect(await code(h2.svc.batch(GRADE, { device: DEV, items: [] }))).toBe('MODULE_DISABLED');
  });

  it('A7 / APP-17: a bad item is refused alone; one corrupt item in 40 leaves 39 saved', async () => {
    const h = await setup();
    const good = Array.from({ length: 39 }, (_, i) => ({ kind: 'action', v: 1, ...firstTimer(),
      payload: { serviceTimeId: ST, serviceId: SVC, firstName: 'New', lastName: `Kid${i}`, grade: 8, gender: 'male' } }));
    const items: unknown[] = [...good.slice(0, 20), { kind: 'cancel', id: 'nope' }, ...good.slice(20)];
    const r = await h.svc.batch(GRADE, { device: DEV, items });
    expect(r.results).toHaveLength(40);
    expect(r.results[20]).toMatchObject({ id: 'nope', kind: 'cancel', outcome: 'refused', code: 'VALIDATION_ERROR' });
    expect(r.results.filter((x) => x.outcome === 'saved')).toHaveLength(39);
    const odd = await h.svc.batch(GRADE, { device: DEV, items: [{ kind: 'weird', id: 7 }, null] });
    expect(odd.results).toEqual([
      expect.objectContaining({ id: '', kind: 'action', outcome: 'refused', code: 'VALIDATION_ERROR' }),
      expect.objectContaining({ id: '', kind: 'action', outcome: 'refused', code: 'VALIDATION_ERROR' })]);
  });

  it('a mixed batch: one result per item, in order; a refusal does not stop the next', async () => {
    const h = await setup();
    const pend = checkIn(P_TOM);
    await enq(h.svc, GRADE, pend, DEV);
    const a = checkIn(P_AMY), dup = checkIn(P_AMY), bad = checkIn(P_OLD), undoNew = nid(), ident = nid();
    const r = await h.svc.batch(GRADE, { device: DEV, items: [
      { kind: 'action', ...a },
      { kind: 'action', ...dup },
      { kind: 'cancel', id: a.id, leaderId: null },
      { kind: 'undo', id: pend.id, leaderId: null, newId: undoNew },
      { kind: 'identity', id: ident, at: NOW.toISOString(), from: L_CODY, to: L_DANA },
      { kind: 'action', ...bad },
      { kind: 'action', ...checkIn(P_BEN) },
    ] });
    expect(r.results.map((x) => [x.kind, x.outcome])).toEqual([['action', 'saved'], ['action', 'duplicate'],
      ['cancel', 'cancelled'], ['undo', 'cancelled'], ['identity', 'logged'], ['action', 'refused'], ['action', 'saved']]);
    expect(r.results[1]).toMatchObject({ id: dup.id, existingId: a.id });
    expect(r.results[5]).toMatchObject({ id: bad.id, code: 'BAD_REQUEST' });
    for (const x of r.results) expect(x).not.toHaveProperty('httpStatus');
  });

  it('a DB error on item 3 fails the whole call 503; the replay gives replay for items 1–2', async () => {
    const h = await setup();
    const items = [checkIn(P_AMY), checkIn(P_BEN), checkIn(P_TOM)].map((x) => ({ kind: 'action', ...x }));
    const orig = h.link.insertAction.bind(h.link);
    let n = 0;
    h.link.insertAction = async (row) => { if (++n === 3) throw Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }); return orig(row); };
    const e = await h.svc.batch(GRADE, { device: DEV, items }).catch((x: { code: string; statusCode: number }) => x);
    expect(e).toMatchObject({ code: 'SERVICE_UNAVAILABLE', statusCode: 503 });
    const r = await h.svc.batch(GRADE, { device: DEV, items });
    expect(r.results.map((x) => x.outcome)).toEqual(['replay', 'replay', 'saved']);
  });

  const ft = (i: number) => ({ kind: 'action', ...firstTimer(),
    payload: { serviceTimeId: ST, serviceId: SVC, firstName: 'New', lastName: `Kid${i}`, grade: 8, gender: 'male' } });

  it('A8 / APP-7: a TypeError in one item refuses that item alone (INTERNAL), logs name/message/stack, never the body', async () => {
    const h = await setup();
    const items = [ft(1), ft(2), ft(3)];
    const orig = h.link.getAction.bind(h.link);
    h.link.getAction = async (id) => { if (id === items[1]!.id) throw new TypeError('x is undefined'); return orig(id); };
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await h.svc.batch(GRADE, { device: DEV, items });
    expect(r.results.map((x) => x.outcome)).toEqual(['saved', 'refused', 'saved']);
    expect(r.results[1]).toMatchObject({ code: 'INTERNAL' });
    const logged = JSON.stringify(err.mock.calls);
    err.mockRestore();
    expect(logged).toContain('TypeError');
    expect(logged).toContain('x is undefined');
    expect(logged).not.toContain('Kid2');
    const log = await h.link.listLog({ from: '2026-10-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z', limit: 50 });
    expect(log.map((l) => l.outcome).sort()).toEqual(['refused:INTERNAL', 'saved', 'saved']);
  });

  it('A8 / APP-7: a DB blip on item 30 of 40 → 503, and the 29 log rows already collected are written first', async () => {
    const h = await setup();
    const items = Array.from({ length: 40 }, (_, i) => ft(i));
    const orig = h.link.insertAction.bind(h.link);
    let n = 0;
    h.link.insertAction = async (row) => { if (++n === 30) throw Object.assign(new Error('reset'), { code: 'ECONNRESET' }); return orig(row); };
    const e = await h.svc.batch(GRADE, { device: DEV, items }).catch((x: { code: string; statusCode: number }) => x);
    expect(e).toMatchObject({ code: 'SERVICE_UNAVAILABLE', statusCode: 503 });
    const range = { from: '2026-10-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z', limit: 100 };
    expect((await h.link.listLog(range)).filter((l) => l.outcome === 'saved')).toHaveLength(29);
    // The retry: 29 replays with their target filled from the stored row, then 11 saved.
    h.link.insertAction = orig;
    const r = await h.svc.batch(GRADE, { device: DEV, items });
    expect(r.results.filter((x) => x.outcome === 'replay')).toHaveLength(29);
    const replays = (await h.link.listLog(range)).filter((l) => l.outcome === 'replay');
    expect(replays).toHaveLength(29);
    for (const l of replays) expect(l).toMatchObject({ targetKind: 'person', targetName: expect.stringMatching(/^New Kid\d+$/) });
  });

  it('A8 / APP-72: two concurrent flushes of the same id → one saved, one replay, one row', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    const [r1, r2] = await Promise.all([h.svc.batch(GRADE, { device: DEV, items: [{ kind: 'action', ...a }] }),
      h.svc.batch(GRADE, { device: DEV, items: [{ kind: 'action', ...a }] })]);
    expect([r1.results[0]!.outcome, r2.results[0]!.outcome].sort()).toEqual(['replay', 'saved']);
    expect(await h.link.listActions({ ids: [a.id] })).toHaveLength(1);
  });

  it('A8 / APP-30: replay equality includes the note and the leader; a replay log row names the person', async () => {
    const h = await setup();
    const s = step({}, { note: 'first' });
    expect((await enq(h.svc, GRADE, s, DEV)).outcome).toBe('saved');
    expect((await enq(h.svc, GRADE, s, DEV)).outcome).toBe('replay');
    expect(await enq(h.svc, GRADE, { ...s, note: null }, DEV)).toMatchObject({ outcome: 'refused', code: 'LINK_ID_REUSED' });
    expect(await enq(h.svc, GRADE, { ...s, leaderId: L_EVE }, DEV)).toMatchObject({ outcome: 'refused', code: 'LINK_ID_REUSED' });
    const a = checkIn(P_AMY);
    await enq(h.svc, GRADE, a, DEV);
    await enq(h.svc, GRADE, a, DEV);
    const log = await h.link.listLog({ from: '2026-10-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z', limit: 50 });
    const rep = log.filter((l) => l.event === 'checkIn' && l.outcome === 'replay');
    expect(rep).toHaveLength(1);
    expect(rep[0]).toMatchObject({ targetKind: 'person', targetId: P_AMY, targetName: 'Amy Adams', outboxId: a.id });
    const stepReplay = log.find((l) => l.event === 'completeStep' && l.outcome === 'replay')!;
    expect(stepReplay).toMatchObject({ targetKind: 'flowRow', targetId: FR1, targetName: 'Amy Adams', leaderId: L_DANA });
  });

  it('A8 / APP-71: a retried identity item writes one log row (log id = item id)', async () => {
    const h = await setup();
    const ident = { kind: 'identity', id: nid(), at: NOW.toISOString(), from: L_CODY, to: L_DANA };
    for (let i = 0; i < 3; i++) await h.svc.batch(GRADE, { device: DEV, items: [ident] });
    const log = await h.link.listLog({ from: '2026-10-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z', limit: 50 });
    expect(log.filter((l) => l.event === 'identity').map((l) => l.id)).toEqual([ident.id]);
  });

  it('log: one addLog per batch, one row per item, no note text', async () => {
    const h = await setup();
    const calls: unknown[][] = [];
    const orig = h.link.addLog.bind(h.link);
    h.link.addLog = async (rows) => { calls.push(rows); return orig(rows); };
    const a = checkIn(P_AMY, { leaderId: L_DANA }), s = step({}, { note: 'SECRET NOTE' }), rep = report({ date: '2026-10-15' });
    const refused = checkIn(P_OLD);
    await h.svc.batch(GRADE, { device: DEV, items: [
      { kind: 'action', ...a }, { kind: 'action', ...a }, { kind: 'action', ...checkIn(P_AMY) }, { kind: 'action', ...refused },
      { kind: 'action', ...s }, { kind: 'action', ...rep },
      { kind: 'cancel', id: s.id, leaderId: L_CODY },
      { kind: 'cancel', id: rep.id, leaderId: L_DANA },
      { kind: 'identity', id: nid(), at: NOW.toISOString(), from: L_CODY, to: L_DANA },
    ] });
    expect(calls).toHaveLength(1);
    const rows = calls[0] as Record<string, unknown>[];
    expect(rows.map((r) => `${r.event}:${r.outcome}`)).toEqual(['checkIn:saved', 'checkIn:replay', 'checkIn:duplicate',
      'checkIn:refused:BAD_REQUEST', 'completeStep:saved', 'submitReport:saved', 'cancel:refused:LINK_NOT_YOURS',
      'cancel:cancelled', 'identity:logged']);
    for (const r of rows) expect(r).toMatchObject({ userId: GRADE_ID, login: 'juniorgirls', deviceId: DEV.id, deviceLabel: DEV.label });
    expect(rows[0]).toMatchObject({ leaderId: L_DANA, leaderName: 'Dana Day', targetKind: 'person', targetId: P_AMY,
      targetName: 'Amy Adams', outboxId: a.id });
    expect(rows[2]).toMatchObject({ outboxId: a.id });
    expect(rows[4]).toMatchObject({ targetKind: 'flowRow', targetId: FR1, targetName: 'Amy Adams' });
    expect(rows[5]).toMatchObject({ targetKind: 'group', targetId: G9F, targetName: 'Grade 9 Girls' });
    expect(rows[7]).toMatchObject({ targetKind: 'action', targetId: rep.id });
    expect(rows[8]).toMatchObject({ prevLeaderId: L_CODY, prevLeaderName: 'Cody  Codeman', leaderId: L_DANA, leaderName: 'Dana Day' });
    expect(JSON.stringify(rows)).not.toContain('SECRET NOTE');
    expect(JSON.stringify(rows)).not.toContain('0400000000');
  });

  it('the single routes (enqueue, cancel, undo) write one log row each with the device given', async () => {
    const h = await setup();
    const a = checkIn(P_AMY);
    await enq(h.svc, GRADE, a, { id: 'hdr-dev', label: 'Pixel · Chrome' });
    await cancel(h.svc, GRADE, a.id, null, { id: 'hdr-dev', label: null });
    const log = await h.link.listLog({ from: '2026-10-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z', limit: 10 });
    expect(log.map((l) => `${l.event}:${l.outcome}:${l.deviceId}`).sort()).toEqual(['cancel:cancelled:hdr-dev', 'checkIn:saved:hdr-dev']);
  });
});

// =====================================================================================================================
describe('D5 lifegroups and flows', () => {
  // 2026-11-21 (Tom): a name with no grade, band or gender ("Connect group") is mixed across all four quads, so every
  // grade and quad login sees it (was oversight/admin only).
  it('scope: grade sees its grade+gender, quad its bracket+gender, a mixed name everyone, junior leader none', async () => {
    const h = await setup();
    const ids = async (a: Actor) => (await h.svc.lifegroups(a)).groups.map((g) => g.groupId);
    expect(await ids(GRADE)).toEqual([G9F, GX]);
    expect(await ids(GRADE2)).toEqual([GX]);
    expect(await ids(QUAD)).toEqual([G9F, GX]);
    expect(await ids(QUAD_B)).toEqual([G10M, GX]);
    expect((await ids(OVERSIGHT)).sort()).toEqual([G9F, G10M, GX].sort());
    await expect(ids(LEADER)).rejects.toMatchObject({ statusCode: 404 }); // a leader login has no lifegroup report (2026-12-17)
  });

  it('row shape: defaultDate from meets, lastReport, openAction', async () => {
    const h = await setup();
    const open = report({ date: '2026-10-15' });
    await enq(h.svc, GRADE, open, DEV);
    const g = (await h.svc.lifegroups(GRADE)).groups[0]!;
    expect(Object.keys(g).sort()).toEqual(['defaultDate', 'gender', 'grade', 'groupId', 'history', 'lastReport', 'meets', 'members',
      'name', 'openAction', 'thisWeek']);
    expect(g).toMatchObject({ defaultDate: '2026-10-13', thisWeek: 'reported', lastReport: { reportId: R1, editable: true },
      openAction: { id: open.id, type: 'submitReport', status: 'pending', reason: null, date: '2026-10-15' } }); // the app matches the report to the week on screen
    expect(JSON.stringify(g.lastReport)).not.toMatch(/note/i);
  });

  it('the overlay: newest sent submit with report_id after the groups push → lastReport, editable', async () => {
    const h = await setup();
    const sub = report({ date: '2026-10-15', guests: 3 });
    await enq(h.svc, GRADE, sub, DEV);
    const NEW_R = u(414);
    setRow(h.link, sub.id, { status: 'sent', result_at: '2026-10-16T08:45:00.000Z', report_id: NEW_R });
    const g = (await h.svc.lifegroups(GRADE)).groups[0]!;
    expect(g.lastReport).toMatchObject({ reportId: NEW_R, date: '2026-10-15', guests: 3, editable: true, blocked: null });
    expect(g.openAction).toBeNull();
    // a sent submit from before the push does not overlay
    setRow(h.link, sub.id, { result_at: '2026-10-16T07:45:00.000Z' });
    expect((await h.svc.lifegroups(GRADE)).groups[0]!.lastReport!.reportId).toBe(R1);
  });

  it('2026-10-14: a report carries who sent it from the app (by); one made in Elvanto has by null', async () => {
    const h = await setup();
    expect((await h.svc.lifegroups(GRADE)).groups[0]!.lastReport!.by).toBeNull();
    const sub = report({ date: '2026-10-13' });
    await enq(h.svc, GRADE, sub, DEV);
    setRow(h.link, sub.id, { status: 'sent', result_at: '2026-10-16T07:45:00.000Z', report_id: R1 }); // before the push: the mirror's R1 stays
    const g = (await h.svc.lifegroups(GRADE)).groups[0]!;
    expect(g.lastReport!.reportId).toBe(R1);
    expect(g.lastReport!.by).toEqual(expect.stringMatching(/\S/));
    expect(g.history.find((x) => x.reportId === R1)!.by).toBe(g.lastReport!.by);
  });

  it('T-27 / APP-29: the overlay is the newest sent submit OR edit, by report date then resultAt', async () => {
    const h = await setup();
    // submit D1 (newer date) sent, then an older-date submit D0 sent later: D1 stays the last report
    const s1 = report({ date: '2026-10-15', guests: 3 });
    const s0 = report({ date: '2026-10-14', guests: 7 });
    await enq(h.svc, GRADE, s1, DEV);
    await enq(h.svc, GRADE, s0, DEV);
    const R_S1 = u(415), R_S0 = u(416);
    setRow(h.link, s1.id, { status: 'sent', result_at: '2026-10-16T08:40:00.000Z', report_id: R_S1 });
    setRow(h.link, s0.id, { status: 'sent', result_at: '2026-10-16T08:50:00.000Z', report_id: R_S0 });
    let g = (await h.svc.lifegroups(GRADE)).groups[0]!;
    expect(g.lastReport).toMatchObject({ reportId: R_S1, date: '2026-10-15', guests: 3 });
    // an edit of D1 is sent: its values are the last report (same reportId), not the submit's
    const e1 = edit({ reportId: R_S1, date: '2026-10-15', guests: 5,
      base: { date: '2026-10-15', didNotMeet: false, attendees: [P_AMY], guests: 3, serviceTimeId: null } });
    expect((await enq(h.svc, OVERSIGHT, e1, DEV)).outcome).toBe('saved');
    setRow(h.link, e1.id, { status: 'sent', result_at: '2026-10-16T08:55:00.000Z' });
    g = (await h.svc.lifegroups(GRADE)).groups[0]!;
    expect(g.lastReport).toMatchObject({ reportId: R_S1, date: '2026-10-15', guests: 5, attendees: [P_AMY, P_EVE1], editable: true });
    // a second edit is checked against the first edit's values
    const e2base = { date: '2026-10-15', didNotMeet: false, attendees: [P_AMY, P_EVE1], guests: 5, serviceTimeId: null };
    expect((await enq(h.svc, OVERSIGHT, edit({ reportId: R_S1, date: '2026-10-15', guests: 6, base: e2base }), DEV)).outcome).toBe('saved');
  });

  it('flows: scoped by the roster grade/gender, unknown person for oversight/admin, ordered by flow then step', async () => {
    const h = await setup();
    const ids = async (a: Actor) => (await h.svc.flows(a)).rows.map((r) => r.rowId);
    expect((await ids(OVERSIGHT)).filter((x) => x !== FR0A && x !== FR0B)).toEqual([FR3, FR1, FR2]); // admin/oversight also see step 0 (T11)
    expect(await ids(GRADE2)).not.toContain(FR0B);        // a leader never does
    expect(await ids(GRADE)).toEqual([FR1]);
    expect(await ids(QUAD_B)).toEqual([FR3]);
    expect(await ids(LEADER)).toEqual([]);
    const s = step();
    const r = (await h.svc.flows(GRADE)).rows[0]!;
    expect(r).toMatchObject({ rowId: FR1, flowId: FLOW_B, stepId: STEP1, flowName: 'Bravo', stepName: 'Welcome call', name: 'Amy Adams', personId: P_AMY });
    await enq(h.svc, GRADE, s, DEV);
    expect((await h.svc.flows(GRADE)).rows).toEqual([]); // C15: a queued Complete hides the row from a quad login
    expect((await h.svc.flows(ADMIN)).rows.find((x) => x.rowId === FR1)).toMatchObject({ hold: 'updating', openAction: { id: s.id, type: 'completeStep', status: 'pending' } });
  });
});

// =====================================================================================================================
describe('B18 / T-8 an empty flows push', () => {
  it('after a push of [] the flows screen shows none', async () => {
    const h = await setup();
    expect((await h.svc.flows(ADMIN)).rows.length).toBeGreaterThan(0);
    await h.link.replaceMirror('flows', [], { takenAt: '2026-10-16T08:59:00.000Z', consoleId: CONSOLE });
    expect((await h.svc.flows(ADMIN)).rows).toEqual([]);
  });
});

describe('D6 admin: matching, log', () => {
  let h: H;
  beforeEach(async () => { h = await setup(); });

  it('rosterForMatching: rows + candidates (same name key or same last name)', async () => {
    const r = await h.svc.rosterForMatching(ADMIN, { match: 'none' });
    expect(r.rows.every((x) => x.match === 'none')).toBe(true);
    const ben = r.rows.find((x) => x.personId === P_BEN)!;
    expect(ben.candidates).toEqual([{ studentId: S_BEN, name: 'Ben Brown', grade: 9, dob: '2011-05-01' }]);
    expect(r.rows.find((x) => x.personId === P_EVE1)!.candidates).toEqual([]);
  });

  it('2026-10-14 candidates: same surname, first name starts alike or grade within 1, not held by an active person', async () => {
    await h.students.save(student(u(711), 'Benjamin', 'Brown', 'male', 3) as never); // first name starts alike
    await h.students.save(student(u(712), 'Zara', 'Brown', 'female', 10) as never); // grade within 1
    await h.students.save(student(u(713), 'Zed', 'Brown', 'male', 12) as never); // neither: hidden
    await h.students.save(student(u(714), 'Bo', 'Brown', 'male', 9) as never); // held by an active person: hidden
    await h.link.setMatches([{ personId: P_AMY, studentId: u(714), match: 'manual' }]);
    const ben = (await h.svc.rosterForMatching(ADMIN, { match: 'none' })).rows.find((x) => x.personId === P_BEN)!;
    expect(ben.candidates.map((c) => c.name).sort()).toEqual(['Ben Brown', 'Benjamin Brown', 'Zara Brown']);
  });

  it('A6 / APP-40: only student rows that still need a match; candidates only for none/ambiguous; no unused fields', async () => {
    const all = (await h.svc.rosterForMatching(ADMIN, {})).rows;
    expect(all.map((x) => x.personId).sort()).toEqual([P_BEN, P_EVE1, P_EVE2, P_TOM].sort()); // no auto, leader or other
    expect(all.some((x) => x.match === 'auto')).toBe(false);
    for (const x of all) {
      expect(Object.keys(x).filter((k) => !['why', 'seenIn', 'create', 'noCreate'].includes(k)).sort()).toEqual(['active', 'candidates', 'gender', 'grade', 'kind', 'match', 'name', 'personId', 'studentId']);
      for (const c of x.candidates) expect(Object.keys(c).sort()).toEqual(['dob', 'grade', 'name', 'studentId']);
    }
    expect(all.find((x) => x.personId === P_TOM)!.candidates).toEqual([]); // manual: no candidates computed
  });

  it('round 2026-10-21 (L3): an Unmatched row with a same-name YS student says why (later / gender / held)', async () => {
    const why = async (id: string) => (await h.svc.rosterForMatching(ADMIN, { match: 'none' })).rows.find((x) => x.personId === id)!.why;
    expect(await why(P_BEN)).toBe('later');       // free, gender fits: pairs at the next roster push or import
    expect(await why(P_EVE1)).toBeUndefined();    // no YS student of that name
    await h.students.save({ ...(await h.students.findById(S_BEN))!, gender: 'female' } as never);
    expect(await why(P_BEN)).toBe('gender');      // genderFits refuses it
    await h.students.save({ ...(await h.students.findById(S_BEN))!, gender: 'male' } as never);
    await h.link.setMatches([{ personId: P_OLD, studentId: S_BEN, match: 'manual' }]);
    expect(await why(P_BEN)).toBe('held');        // another roster row (a duplicate profile) holds it
  });

  it('round 2026-10-21 (L3 r2): an Unmatched row says where YS shows them from Elvanto (flow / lifegroup)', async () => {
    const rows = (await h.svc.rosterForMatching(ADMIN, { match: 'none' })).rows;
    expect(rows.find((x) => x.personId === P_EVE1)!.seenIn).toEqual(['lifegroup']);
    expect(rows.find((x) => x.personId === P_BEN)!.seenIn).toEqual(['flow']);
    expect(rows.find((x) => x.personId === P_EVE2)!.seenIn).toBeUndefined();
  });

  it('round 2026-10-21 (L3 r3): createStudents makes + links a YS student for each no-candidate Unmatched row, once', async () => {
    const P_NIA = u(120);
    const now = await h.link.roster();
    await h.link.replaceMirror('roster', [...now.filter((r) => r.active).map((r) => ({ personId: r.personId, firstName: r.firstName,
      lastName: r.lastName, gender: r.gender, grade: r.grade, kind: r.kind })),
      { personId: P_NIA, firstName: 'Nia', lastName: 'New', gender: 'female', grade: 8, kind: 'student' }],
      { takenAt: '2026-10-16T09:30:00.000Z', consoleId: CONSOLE });
    const before = (await h.students.findAll()).length;
    // P_BEN has a candidate; P_EVE1/P_EVE2 share one name in Elvanto (a likely duplicate): both skipped.
    expect(await h.svc.createStudents(ADMIN, { personIds: [P_NIA, P_BEN, P_EVE1, P_EVE2] })).toEqual({ created: 1, skipped: { candidate: 1, sameNameTwice: 2 },
      skips: [{ personId: P_BEN, why: 'candidate' }, { personId: P_EVE1, why: 'sameNameTwice' }, { personId: P_EVE2, why: 'sameNameTwice' }] });
    const r = (await h.link.roster()).find((x) => x.personId === P_NIA)!;
    expect(r).toMatchObject({ match: 'manual' });
    const s = (await h.students.findById(r.studentId!))!;
    expect(s).toMatchObject({ firstName: 'Nia', lastName: 'New', gender: 'female', grade: 8, dateOfBirth: null,
      svcAttended: 0, grpAttended: 0, prevSvcAttended: 0, prevGrpAttended: 0 }); // never attended: off Connect + Health
    // Student Connect (renderConnectView ownScope) and Health (renderAtRisk) both keep only _hasAttended students.
    expect(loadFns(['_hasAttended'])._hasAttended(s)).toBe(false);
    expect((await h.students.findAll()).length).toBe(before + 1);
    // Idempotent: a second tap creates nothing, never a duplicate.
    expect(await h.svc.createStudents(ADMIN, { personIds: [P_NIA, P_BEN, P_EVE1, P_EVE2] })).toMatchObject({ created: 0, skipped: { notUnmatched: 1, candidate: 1, sameNameTwice: 2 } });
    expect((await h.students.findAll()).length).toBe(before + 1);
    // One row: only that row; a row that is already linked is skipped.
    expect(await h.svc.createStudents(ADMIN, { personIds: [P_NIA] })).toEqual({ created: 0, skipped: { notUnmatched: 1 }, skips: [{ personId: P_NIA, why: 'notUnmatched' }] });
    expect(await h.svc.createStudents(ADMIN, { personIds: [P_BEN] })).toMatchObject({ created: 0, skipped: { candidate: 1 } });
    await expect(h.svc.createStudents(OVERSIGHT, { personIds: [P_NIA] })).rejects.toThrow();
    await expect(h.svc.createStudents(ADMIN, {})).rejects.toThrow(); // ids are required (the SPA sends batches)
    // Check-in still finds them (the roster lists them, as before).
    expect((await h.svc.checkin(ADMIN, ST)).people!.some((p) => p.personId === P_NIA)).toBe(true);
  });

  it('round 2026-10-21 (L3 r4): repeated ids create once; no gender / no grade / blank name are not eligible', async () => {
    const [P_A, P_NOG, P_NOGR, P_NOLAST] = [u(121), u(122), u(123), u(124)];
    const now = await h.link.roster();
    await h.link.replaceMirror('roster', [...now.filter((r) => r.active).map((r) => ({ personId: r.personId, firstName: r.firstName,
      lastName: r.lastName, gender: r.gender, grade: r.grade, kind: r.kind })),
      { personId: P_A, firstName: 'Ann', lastName: 'Once', gender: 'female', grade: 8, kind: 'student' },
      { personId: P_NOG, firstName: 'Gee', lastName: 'Blank', gender: null, grade: 8, kind: 'student' },
      { personId: P_NOGR, firstName: 'Gra', lastName: 'Deless', gender: 'male', grade: null, kind: 'student' },
      { personId: P_NOLAST, firstName: 'Solo', lastName: '', gender: 'male', grade: 9, kind: 'student' }],
      { takenAt: '2026-10-16T09:30:00.000Z', consoleId: CONSOLE });
    const rows = (await h.svc.rosterForMatching(ADMIN, { match: 'none' })).rows;
    const row = (id: string) => rows.find((x) => x.personId === id)!;
    expect(row(P_A).create).toBe(true);
    expect(row(P_NOG)).toMatchObject({ noCreate: 'noGender' });
    expect(row(P_NOG).create).toBeUndefined();
    expect(row(P_NOGR)).toMatchObject({ noCreate: 'badData' });
    expect(row(P_NOLAST)).toMatchObject({ noCreate: 'badData' });
    const before = (await h.students.findAll()).length;
    expect(await h.svc.createStudents(ADMIN, { personIds: [P_A, P_A] })).toEqual({ created: 1, skipped: {}, skips: [] });
    expect(await h.svc.createStudents(ADMIN, { personIds: [P_NOG, P_NOGR, P_NOLAST] }))
      .toMatchObject({ created: 0, skipped: { noGender: 1, badData: 2 } });
    expect((await h.students.findAll()).length).toBe(before + 1); // never created as 'other', never a duplicate
  });

  it('F1 (round 2026-10-22): two admins pressing Create at the same moment make ONE student (the create claim)', async () => {
    const P_TWIN = u(125);
    const now = await h.link.roster();
    await h.link.replaceMirror('roster', [...now.filter((r) => r.active).map((r) => ({ personId: r.personId, firstName: r.firstName,
      lastName: r.lastName, gender: r.gender, grade: r.grade, kind: r.kind })),
      { personId: P_TWIN, firstName: 'Tess', lastName: 'Twice', gender: 'female', grade: 8, kind: 'student' }],
      { takenAt: '2026-10-16T09:30:00.000Z', consoleId: CONSOLE });
    const before = (await h.students.findAll()).length;
    const [a, b] = await Promise.all([h.svc.createStudents(ADMIN, { personIds: [P_TWIN] }), h.svc.createStudents(ADMIN, { personIds: [P_TWIN] })]);
    expect(a.created + b.created).toBe(1);
    expect((await h.students.findAll()).length).toBe(before + 1);
    expect((await h.link.roster()).find((x) => x.personId === P_TWIN)).toMatchObject({ match: 'manual' });
  });
  it('24 Dec 2026: a person whose YS student was made before and came unlinked is offered that student (any surname), never Create', async () => {
    const P_MADE = u(140);
    const now = await h.link.roster();
    const push = (lastName: string) => h.link.replaceMirror('roster', [...now.filter((r) => r.active).map((r) => ({ personId: r.personId, firstName: r.firstName,
      lastName: r.lastName, gender: r.gender, grade: r.grade, kind: r.kind })),
      { personId: P_MADE, firstName: 'Mae', lastName, gender: 'female' as const, grade: 8, kind: 'student' as const }], { takenAt: '2026-10-16T09:30:00.000Z', consoleId: CONSOLE });
    const row = async () => (await h.svc.rosterForMatching(ADMIN, { match: 'none' })).rows.find((x) => x.personId === P_MADE);
    await push('Dummyton');
    expect((await h.svc.createStudents(ADMIN, { personIds: [P_MADE] })).created).toBe(1);
    const sid = (await h.link.roster()).find((x) => x.personId === P_MADE)!.studentId!;
    await push('Codeman'); // the surname changed in Elvanto
    await h.svc.setMatch(ADMIN, P_MADE, { studentId: null }); // Set by hand > Clear
    const r = (await row())!;
    expect(r.candidates).toEqual([{ studentId: sid, name: 'Mae Dummyton', grade: 8, dob: null, made: true }]);
    expect(r.create).toBeUndefined();
    const before = (await h.students.findAll()).length;
    expect(await h.svc.createStudents(ADMIN, { personIds: [P_MADE] })).toEqual({ created: 0, skipped: { candidate: 1 }, skips: [{ personId: P_MADE, why: 'candidate' }] });
    // Held by someone else: nothing to offer, and still no Create that could never work.
    await h.link.setMatches([{ personId: P_EVE1, studentId: sid, match: 'manual' }]);
    expect(await row()).toMatchObject({ candidates: [], noCreate: 'alreadyMade' });
    expect(await h.svc.createStudents(ADMIN, { personIds: [P_MADE] })).toMatchObject({ created: 0, skipped: { alreadyMade: 1 } });
    await h.link.setMatches([{ personId: P_EVE1, studentId: null, match: 'none' }]);
    await h.svc.setMatch(ADMIN, P_MADE, { studentId: sid }); // Match puts it right
    expect(await row()).toBeUndefined();
    expect((await h.students.findAll()).length).toBe(before);
  });
  it('F1: a create that fails releases its claim, so a later Create can still make the student', async () => {
    const P_LATE = u(126);
    expect(await h.link.claimCreate(P_LATE)).toBe(true);
    expect(await h.link.claimCreate(P_LATE)).toBe(false); // the person id is the key: a second claim is a no-op
    await h.link.settleCreate(P_LATE, null);
    expect(await h.link.claimCreate(P_LATE)).toBe(true);
  });
  it('F1 review: a claim with no student is stuck only 5 minutes (a create that died mid-way), a finished one never', async () => {
    let t = Date.parse('2026-10-23T09:00:00.000Z');
    const repo = new InMemoryLinkRepository({ now: () => new Date(t) });
    const [A, B] = [u(127), u(128)];
    expect(await repo.claimCreate(A)).toBe(true);
    expect(await repo.claimCreate(B)).toBe(true);
    await repo.settleCreate(B, u(129));
    t += 4 * 60_000;
    expect(await repo.claimCreate(A)).toBe(false); // still being made
    t += 2 * 60_000;
    expect(await repo.claimCreate(A)).toBe(true); // over 5 minutes with no student: taken again
    expect(await repo.claimCreate(A)).toBe(false); // and that new claim is fresh
    expect(await repo.claimCreate(B)).toBe(false); // a made student holds its claim for good
  });

  it('A6 / APP-11 B: an inactive holder is listed and released by setMatch', async () => {
    // P_OLD (inactive) holds S_BEN by hand; the new profile P_BEN must still be matchable.
    await h.link.setMatches([{ personId: P_OLD, studentId: S_BEN, match: 'manual' }]);
    const held = (await h.svc.rosterForMatching(ADMIN, { match: 'manual' })).rows.find((x) => x.personId === P_OLD)!;
    expect(held).toMatchObject({ active: false, studentId: S_BEN, match: 'manual' });
    expect(await h.svc.setMatch(ADMIN, P_BEN, { studentId: S_BEN })).toEqual({ personId: P_BEN, studentId: S_BEN, match: 'manual' });
    const roster = await h.link.roster();
    expect(roster.find((r) => r.personId === P_OLD)).toMatchObject({ studentId: null, match: 'none' });
    expect(roster.find((r) => r.personId === P_BEN)).toMatchObject({ studentId: S_BEN, match: 'manual' });
    // An inactive holder can also be cleared directly.
    await h.link.setMatches([{ personId: P_BEN, studentId: null, match: 'none' }, { personId: P_OLD, studentId: S_BEN, match: 'manual' }]);
    expect(await h.svc.setMatch(ADMIN, P_OLD, { studentId: null })).toMatchObject({ studentId: null, match: 'none' });
  });

  it('setMatch: manual / none / ignored; a student matched to another person → 409', async () => {
    expect(await h.svc.setMatch(ADMIN, P_BEN, { studentId: S_BEN })).toEqual({ personId: P_BEN, studentId: S_BEN, match: 'manual' });
    expect(await h.svc.setMatch(ADMIN, P_BEN, { studentId: null })).toMatchObject({ studentId: null, match: 'none' });
    expect(await h.svc.setMatch(ADMIN, P_BEN, { studentId: null, ignore: true })).toMatchObject({ match: 'ignored' });
    expect(await code(h.svc.setMatch(ADMIN, P_BEN, { studentId: S_AMY }))).toBe('CONFLICT');
    expect(await code(h.svc.setMatch(ADMIN, u(990), { studentId: null }))).toBe('NOT_FOUND');
    const roster = await h.link.roster();
    expect(roster.find((r) => r.personId === P_BEN)).toMatchObject({ match: 'ignored', studentId: null });
  });

  it('log: newest first, filters from/to/login/event, max 2,000', async () => {
    const at = (iso: string) => ({ id: nid(), at: iso, userId: GRADE_ID, login: 'juniorgirls', deviceId: null, deviceLabel: null,
      event: 'checkIn' as const, leaderId: null, leaderName: null, prevLeaderId: null, prevLeaderName: null, targetKind: null,
      targetId: null, targetName: null, outboxId: null, outcome: 'saved' });
    await h.link.addLog([at('2026-10-15T10:00:00.000Z'), at('2026-10-16T05:00:00.000Z'), at('2026-10-01T05:00:00.000Z'),
      { ...at('2026-10-16T06:00:00.000Z'), userId: QUAD_ID, login: 'g79', event: 'identity' }]);
    const all = await h.svc.log(ADMIN, {});
    expect(all.rows.map((r) => r.at)).toEqual(['2026-10-16T06:00:00.000Z', '2026-10-16T05:00:00.000Z', '2026-10-15T10:00:00.000Z']);
    expect((await h.svc.log(ADMIN, { login: 'g79' })).rows.map((r) => r.login)).toEqual(['g79']);
    expect((await h.svc.log(ADMIN, { event: 'checkIn' })).rows).toHaveLength(2);
    expect((await h.svc.log(ADMIN, { from: '2026-10-01', to: '2026-10-01' })).rows).toHaveLength(1);
    expect((await h.svc.log(ADMIN, { login: 'nobody' })).rows).toEqual([]);
    await h.link.addLog(Array.from({ length: 2005 }, () => at('2026-10-14T05:00:00.000Z')));
    expect((await h.svc.log(ADMIN, {})).rows).toHaveLength(2000);
  });
});

// =====================================================================================================================
describe('Y6c status dncReady (admin and oversight only)', () => {
  it('false while active students are unmatched, true once each is matched or marked Not in YS; leaders never get it', async () => {
    const h = await setup();
    expect((await h.svc.status(ADMIN)).dncReady).toBe(false); // Ben and both Eves are unmatched
    expect((await h.svc.status(OVERSIGHT)).dncReady).toBe(false);
    expect(await h.svc.status(GRADE)).not.toHaveProperty('dncReady');
    await h.link.setMatches([{ personId: P_BEN, studentId: S_BEN, match: 'manual' }, { personId: P_EVE1, studentId: null, match: 'ignored' },
      { personId: P_EVE2, studentId: null, match: 'ignored' }]);
    expect((await h.svc.status(ADMIN)).dncReady).toBe(true);
    expect((await h.svc.status(OVERSIGHT)).dncReady).toBe(true);
  });
  it('fix round: not sent while every link screen is off (a site that does not use the link yet), and only the admin reads the roster', async () => {
    const h = await setup('off');
    const read = vi.spyOn(h.link, 'roster');
    expect(await h.svc.status(ADMIN)).not.toHaveProperty('dncReady');
    expect(read).toHaveBeenCalledTimes(1); // item 2: Needs you counts the people to match with every screen off
    const one = await setup({ flows: 'admin' });
    expect((await one.svc.status(ADMIN)).dncReady).toBe(false);
  });
  it('item 2: matching (admin only) counts what the Unmatched and Several possible tabs show', async () => {
    const h = await setup();
    const row = (n: number, o: object = {}) => ({ personId: u(n), firstName: 'Sam', lastName: `Sample${n}`, gender: 'female' as const, grade: 9, kind: 'student' as const, ...o });
    await h.link.replaceMirror('roster', [row(901), row(902), row(903), row(904), row(905), row(906, { kind: 'leader' }), row(908)], { takenAt: '2026-10-16T08:10:00.000Z', consoleId: CONSOLE });
    await h.link.setMatches([{ personId: u(902), studentId: null, match: 'ambiguous' }, { personId: u(903), studentId: S_BEN, match: 'manual' },
      { personId: u(904), studentId: null, match: 'ignored' }, { personId: u(905), studentId: u(955), match: 'auto' }]);
    const tabs = (await h.svc.rosterForMatching(ADMIN, {})).rows.filter((r) => r.kind === 'student' && (r.match === 'none' || r.match === 'ambiguous'));
    const n = (m: string) => tabs.filter((r) => r.match === m).length;
    expect((await h.svc.status(ADMIN)).matching).toEqual({ none: n('none'), ambiguous: 1 });
    expect(n('none')).toBe(2);
    expect(await h.svc.status(OVERSIGHT)).not.toHaveProperty('matching');
    expect((await (await setup('off')).svc.status(ADMIN)).matching).toBeDefined();
  });
  it('dncFullyOn: never pushed = not on; inactive, leader and other rows do not count', () => {
    const row = (o: object) => ({ active: true, kind: 'student' as const, match: 'auto' as const, ...o });
    expect(dncFullyOn(false, [])).toBe(false);
    expect(dncFullyOn(true, [])).toBe(true);
    expect(dncFullyOn(true, [row({}), row({ match: 'manual' }), row({ match: 'ignored' })])).toBe(true);
    expect(dncFullyOn(true, [row({ match: 'none' })])).toBe(false);
    expect(dncFullyOn(true, [row({ match: 'ambiguous' })])).toBe(false);
    expect(dncFullyOn(true, [row({ match: 'none', active: false }), row({ match: 'none', kind: 'leader' }), row({ match: 'none', kind: 'other' })])).toBe(true);
  });
});

describe('UX batch 2026-10-12 (lane Y1)', () => {
  const META = (takenAt = '2026-10-16T08:30:00.000Z') => ({ takenAt, consoleId: CONSOLE });

  it('T1: status carries consoleLinkRev (null before any console) and appLinkRev', async () => {
    const h = await setup();
    expect(await h.svc.status(ADMIN)).toMatchObject({ consoleLinkRev: 1, appLinkRev: 37 }); // rev 27: consent hub (unclearMark, consentApprove, blocks, Consent on file); rev 26: tolerant claim capabilities; rev 24: intakeMark + declined + unclear name; rev 23: roster dob; rev 22: flows admins + reassignStep; rev 21: flows offered + consentSnap.askedAt; rev 20: doorSearch; rev 18: bus consent forms; rev 16: Connection Audit push; rev 15: L7 recheck + L2 multi-name consent links; rev 14: X1 claim site; rev 13: flows serviceVisits; rev 12: C01 re-hand; rev 11: P4 consentLookup since; rev 10: R8 flows textedOn; rev 9: R4 notReceived; rev 8: Consents Other; fix16 C-1
    await registerConsole(h.link, CONSOLE, CAPS, 60, 2);
    expect((await h.svc.status(GRADE)).consoleLinkRev).toBe(2);
    const none = await setup('on', { console: false });
    expect(await none.svc.status(ADMIN)).toMatchObject({ consoleLinkRev: null, appLinkRev: 37 });
  });

  it('T3: a checked-in person with no roster row is listed by the pushed name (leader by room name); no name, not listed', async () => {
    const h = await setup();
    const P_NEW = u(150), P_LEAD = u(151), P_ANON = u(152), LROOM = u(222);
    await h.link.replaceMirror('services', [{ serviceTimeId: ST, serviceId: SVC, name: 'Youth', startsAt: '2026-10-16T08:30:00.000Z',
      ymd: TODAY, rooms: [{ id: ROOM, name: 'Youth Program' }, { id: LROOM, name: 'Kids/Youth Leaders' }],
      checkedIn: [{ personId: P_BEN, roomId: ROOM, firstName: 'Ben', lastName: 'Brown' },
        { personId: P_NEW, roomId: ROOM, firstName: 'Zed', lastName: 'Zulu' },
        { personId: P_LEAD, roomId: LROOM, firstName: 'Lee', lastName: 'Avery' },
        { personId: P_ANON, roomId: ROOM }] }], META('2026-10-16T08:59:00.000Z'));
    const people = (await h.svc.checkin(GRADE, ST)).people!;
    expect(people.map((p) => p.name)).toEqual(['Amy Adams', 'Lee Avery', 'Ben Brown', 'Cody Codeman', 'Eve Evans', 'Eve Evans', 'Tom Ten', 'Zed Zulu']);
    expect(people.find((p) => p.personId === P_NEW)).toEqual({ personId: P_NEW, name: 'Zed Zulu', grade: null, gender: null, leader: false,
      checkedIn: true, action: null, mine: false, noRoster: true });
    expect(people.find((p) => p.personId === P_LEAD)!.leader).toBe(true);
    expect(people.some((p) => p.personId === P_ANON)).toBe(false);
  });

  it('T4: flow rows carry grade, gender, mobile, mobileIsParent and the assignee', async () => {
    const h = await setup();
    const r = (await h.svc.flows(ADMIN)).rows.find((x) => x.rowId === FR1)!;
    expect(Object.keys(r).sort()).toEqual(['assignedLeaderId', 'assignedLeaderName', 'assignedTo', 'consent', 'consentDone', 'consentFriday', 'consentStep', 'currentLeaderId', 'currentLeaderLinked', 'dnc', 'due', 'flowId', 'flowName',
      'gender', 'grade', 'hold', 'mobile', 'mobileIsParent', 'name', 'notReceivedOk', 'openAction', 'personId', 'rowId', 'serviceVisits', 'stepId', 'stepName', 'stepOrder']);
    expect(r).toMatchObject({ grade: null, gender: null, mobile: null, mobileIsParent: false, assignedLeaderId: null, assignedLeaderName: null });
  });

  // ---- Flows reassign (plan 2026-10-24 Task 2; rulings Q1, Q4, Q9) ----
  let pushN = 10;
  const repush = async (h: H, tweak: Record<string, Record<string, unknown>>) => h.link.replaceMirror('flows',
    (await h.link.flows()).map((f) => ({ ...f, ...tweak[f.rowId] })), { takenAt: `2026-10-16T08:${++pushN}:00.000Z`, consoleId: CONSOLE });
  const tom = (p: Record<string, unknown> = {}) => step({ rowId: FR3, flowId: FLOW_A, stepId: STEP3, personId: P_TOM, ...p });

  it('2026-10-24: ADMIN/OVERSIGHT get leaders (active, by name, personId or null); others get none; nobody gets assignees', async () => {
    const h = await setup();
    const want = [{ id: L_CODY, name: 'Cody  Codeman', personId: P_CODY, gender: 'male', grades: [9, 10] },
      { id: L_DANA, name: 'Dana Day', personId: null, gender: 'female', grades: [9, 10] },
      { id: L_EVE, name: 'Eve Evans', personId: null, gender: 'female', grades: [9, 10] }]; // Fay: inactive
    for (const a of [ADMIN, OVERSIGHT]) {
      const v = await h.svc.flows(a);
      expect(v.leaders).toEqual(want);
      expect(v).not.toHaveProperty('assignees');
    }
    for (const a of [GRADE, LEADER]) {
      const v = await h.svc.flows(a);
      expect(v).not.toHaveProperty('leaders');
      expect(v).not.toHaveProperty('assignees');
    }
  });

  it('2026-10-24: currentLeaderId = the app assignment, else the one active leader named by assignedTo, else null', async () => {
    const h = await setup();
    await repush(h, { [FR3]: { assignedTo: 'Dana Day' }, [FR1]: { assignedTo: 'Eve Evans' } });
    const cur = async (a: Actor, rowId: string) => (await h.svc.flows(a)).rows.find((r) => r.rowId === rowId)!.currentLeaderId;
    expect(await cur(ADMIN, FR3)).toBe(L_DANA);            // Elvanto's assignee, matched by name
    expect(await cur(GRADE, FR1)).toBe(L_EVE);             // every login gets it
    await h.link.setFlowAssign({ flowId: FLOW_B, personId: P_AMY, leaderId: L_CODY, assignedBy: 'admin' });
    expect(await cur(GRADE, FR1)).toBe(L_CODY);            // the app assignment wins
    await repush(h, { [FR3]: { assignedTo: 'Fay Fox' } });
    expect(await cur(ADMIN, FR3)).toBeNull();              // inactive = no hit
    await repush(h, { [FR3]: { assignedTo: 'Admin' } });
    expect(await cur(ADMIN, FR3)).toBeNull();              // no hit
    await h.leaders.save(leader(u(305), 'Dana  Day', 'female') as never);
    await repush(h, { [FR3]: { assignedTo: 'Dana Day' } });
    expect(await cur(ADMIN, FR3)).toBeNull();              // two hits
  });

  it('2026-10-24: currentLeaderLinked = the current leader has an Elvanto person (every login), else false', async () => {
    const h = await setup();
    await repush(h, { [FR1]: { assignedTo: 'Dana Day' }, [FR3]: { assignedTo: 'Admin' } });
    const lk = async (a: Actor, rowId: string) => (await h.svc.flows(a)).rows.find((r) => r.rowId === rowId)!.currentLeaderLinked;
    expect(await lk(GRADE, FR1)).toBe(false);              // Dana: a known leader, no Elvanto person
    expect(await lk(ADMIN, FR3)).toBe(false);              // no current leader
    await h.link.setFlowAssign({ flowId: FLOW_B, personId: P_AMY, leaderId: L_CODY, assignedBy: 'admin' });
    expect(await lk(GRADE, FR1)).toBe(true);               // Cody: matched to P_CODY
  });

  it('2026-10-24: admin Complete: a fitting leader is saved, a non-fitting one refused, the current one always accepted', async () => {
    const h = await setup();
    expect((await enq(h.svc, ADMIN, step({ assignTo: 'x' }), DEV)).code).toBe('VALIDATION_ERROR');
    const fit = tom({ assignTo: P_CODY }); // Tom: grade 10 boy; Cody: grades 9-10, male
    expect((await enq(h.svc, ADMIN, fit, DEV)).outcome).toBe('saved');
    expect((await h.link.getAction(fit.id))!.payload).toMatchObject({ assignTo: P_CODY });
    const bad = await enq(h.svc, OVERSIGHT, step({ assignTo: P_CODY }), DEV); // Amy: grade 9 girl
    expect(bad).toMatchObject({ code: 'BAD_REQUEST', message: 'Pick a leader from the list.' });
    const g = await setup();
    await repush(g, { [FR1]: { assignedTo: 'Cody Codeman' } });
    const cur = step({ assignTo: P_CODY });
    expect((await enq(g.svc, ADMIN, cur, DEV)).outcome).toBe('saved'); // the current assignee, though he does not fit
    const none = tom();
    expect((await enq(g.svc, ADMIN, none, DEV)).outcome).toBe('saved');
    expect((await g.link.getAction(none.id))!.payload).not.toHaveProperty('assignTo'); // Elvanto's usual pick
  });

  it('2026-10-24: a non-admin Complete ignores any assignTo and hands the next step to the current assignee', async () => {
    const h = await setup();
    const a = step({ assignTo: P_CODY });
    expect((await enq(h.svc, GRADE, a, DEV)).outcome).toBe('saved');
    expect((await h.link.getAction(a.id))!.payload).not.toHaveProperty('assignTo'); // no current assignee: Elvanto picks (Q9)
    const g = await setup();
    await g.link.setFlowAssign({ flowId: FLOW_B, personId: P_AMY, leaderId: L_CODY, assignedBy: 'admin' });
    const b = step();
    expect((await enq(g.svc, GRADE, b, DEV)).outcome).toBe('saved');
    expect((await g.link.getAction(b.id))!.payload).toMatchObject({ assignTo: P_CODY });
    expect((await enq(g.svc, GRADE, b, DEV)).outcome).toBe('replay'); // the phone item has no assignTo: not a conflict
    const e = await setup();
    await e.link.setFlowAssign({ flowId: FLOW_B, personId: P_AMY, leaderId: L_DANA, assignedBy: 'admin' });
    const c = step({ assignTo: P_CODY });
    expect((await enq(e.svc, GRADE, c, DEV)).outcome).toBe('saved');
    expect((await e.link.getAction(c.id))!.payload).not.toHaveProperty('assignTo'); // Dana has no Elvanto match (Q9)
  });

  // Round 2026-10-30 (LINK_REV 21, ruling Q4): the console pushes each step's offered next assignees; known = enforced.
  const offer = async (h: H, offered: string[] | undefined) => h.link.replaceMirror('flows', await h.link.flows(),
    { takenAt: `2026-10-16T08:${++pushN}:00.000Z`, consoleId: CONSOLE, steps: (await h.link.flows()).map((f) =>
      ({ flowId: f.flowId, flowName: f.flowName, stepId: f.stepId, stepName: f.stepName, stepOrder: f.stepOrder, ...(offered ? { offered } : {}) })) });
  it('r30 Q4: an admin assignTo Elvanto does not offer is refused; offered (any case) is saved; unknown or empty offered = today', async () => {
    const h = await setup();
    await offer(h, [u(999)]);
    expect(await enq(h.svc, ADMIN, tom({ assignTo: P_CODY }), DEV))
      .toMatchObject({ code: 'BAD_REQUEST', message: "Elvanto doesn't offer that leader for the next step. Pick another, or leave it to Elvanto." });
    expect((await enq(h.svc, ADMIN, tom(), DEV)).outcome).toBe('saved'); // no pick: Elvanto's own
    for (const o of [[P_CODY.toUpperCase()], undefined, []]) {
      const g = await setup();
      await offer(g, o);
      expect((await enq(g.svc, ADMIN, tom({ assignTo: P_CODY }), DEV)).outcome).toBe('saved');
    }
  });
  it('r30 Q4: a non-admin whose current leader is not offered hands the step to Elvanto (no assignTo); unknown offered = today', async () => {
    const h = await setup();
    await h.link.setFlowAssign({ flowId: FLOW_B, personId: P_AMY, leaderId: L_CODY, assignedBy: 'admin' });
    await offer(h, [u(999)]);
    const a = step();
    expect((await enq(h.svc, GRADE, a, DEV)).outcome).toBe('saved');
    expect((await h.link.getAction(a.id))!.payload).not.toHaveProperty('assignTo');
    const g = await setup();
    await g.link.setFlowAssign({ flowId: FLOW_B, personId: P_AMY, leaderId: L_CODY, assignedBy: 'admin' });
    await offer(g, undefined);
    const b = step();
    expect((await enq(g.svc, GRADE, b, DEV)).outcome).toBe('saved');
    expect((await g.link.getAction(b.id))!.payload).toMatchObject({ assignTo: P_CODY });
  });
  it('r30 fix 1: offered gates only the Elvanto-bound Complete assignTo, never the app-only Reassign', async () => {
    const h = await setup();
    await offer(h, [u(999)]);
    expect(await h.svc.assignFlow(ADMIN, { flowId: FLOW_B, personId: P_AMY, leaderId: L_DANA })).toEqual({ ok: true }); // Dana: not offered, no Elvanto person
    expect(await h.svc.assignFlow(ADMIN, { flowId: FLOW_A, personId: P_TOM, leaderId: L_CODY })).toEqual({ ok: true }); // Cody: linked, not offered
  });
  it('r30: GET /link/flows steps carry a known offered for admin/oversight only', async () => {
    const h = await setup();
    await offer(h, [P_CODY]);
    expect((await h.svc.flows(ADMIN)).steps.every((s: any) => s.offered?.[0] === P_CODY)).toBe(true);
    expect((await h.svc.flows(GRADE)).steps.some((s: any) => 'offered' in s)).toBe(false);
    await offer(h, []);
    expect((await h.svc.flows(ADMIN)).steps.some((s: any) => 'offered' in s)).toBe(false);
  });

  it('2026-10-24 review: flowAssignments is read once per batch, not once per completeStep', async () => {
    const h = await setup();
    const spy = vi.spyOn(h.link, 'flowAssignments');
    const r = await h.svc.batch(ADMIN, { device: DEV, items: [{ kind: 'action', ...step() }, { kind: 'action', ...tom() }] });
    expect(r.results.map((x: any) => x.outcome)).toEqual(['saved', 'saved']);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('2026-10-24 review: an inactive app assignee is no current leader (no assignTo, not linked, no currentLeaderId)', async () => {
    const h = await setup();
    await h.link.setFlowAssign({ flowId: FLOW_B, personId: P_AMY, leaderId: L_CODY, assignedBy: 'admin' });
    await h.leaders.save(leader(L_CODY, 'Cody  Codeman', 'male', false) as never);
    const r = (await h.svc.flows(GRADE)).rows.find((x) => x.rowId === FR1)!;
    expect(r).toMatchObject({ currentLeaderId: null, currentLeaderLinked: false });
    const b = step();
    expect((await enq(h.svc, GRADE, b, DEV)).outcome).toBe('saved');
    expect((await h.link.getAction(b.id))!.payload).not.toHaveProperty('assignTo'); // Elvanto picks (Q9)
  });

  it('T4: visibility uses the own grade/gender of the row first, then the roster; step 0 (the 7-day wait) is never listed', async () => {
    const h = await setup();
    const ids = async (a: Actor) => (await h.svc.flows(a)).rows.map((r) => r.rowId);
    expect(await ids(GRADE2)).toEqual([]);                    // Ben (9 boy) sits in the step 0 of Bravo
    expect(await ids(ADMIN)).toContain(FR0B);                 // T11: admin/oversight still see step 0 on Flow Steps
    expect(await ids(OVERSIGHT)).toContain(FR0B);
    const flows = await h.link.flows();
    const P_UNK = u(160);
    await h.link.replaceMirror('flows', [
      ...flows.map((f) => (f.rowId === FR1 ? { ...f, grade: 10, gender: 'male' } : f)), // the row of Amy says Year 10 boy
      { rowId: u(506), flowId: FLOW_B, flowName: 'Bravo', stepId: STEP1, stepName: 'Welcome call', stepOrder: 2, personId: P_UNK,
        name: 'Una Known', due: null, assignedTo: '', grade: 9, gender: 'female', mobile: '0411111111', mobileIsParent: true },
    ], META('2026-10-16T08:59:00.000Z'));
    expect(await ids(GRADE)).toEqual([u(506)]);               // not in the roster, but its own grade/gender match
    expect(await ids(QUAD_B)).toEqual([FR3, FR1]);
    expect((await h.svc.flows(GRADE)).rows[0]).toMatchObject({ grade: 9, gender: 'female', mobile: '0411111111', mobileIsParent: true });
  });

  it('T4/T11: a step-0 row cannot be completed by a leader login (it moves on its own); admin can', async () => {
    const h = await setup();
    const s = step({ rowId: FR0B, flowId: FLOW_B, stepId: STEP0B, personId: P_BEN });
    expect((await enq(h.svc, GRADE2, { ...s, leaderId: L_CODY }, DEV)).code).toBe('FORBIDDEN'); // F1: in-scope "I am"
    expect((await enq(h.svc, ADMIN, { ...s, id: nid() }, DEV)).outcome).toBe('saved'); // T11: admin can complete it
  });

  it("2026-10-14: a manual Match on name + grade sets the YS student's gender to Elvanto's", async () => {
    const h = await setup();
    await h.students.save({ ...(await h.students.findById(S_BEN))!, gender: 'other' });
    await h.svc.setMatch(ADMIN, P_BEN, { studentId: S_BEN });
    expect((await h.students.findById(S_BEN))!.gender).toBe('male');
  });

  it('2026-10-14: the hidden step is the admin pick per flow (none / another step); admin gets every step', async () => {
    const h = await setup();
    const ids = async (a: Actor) => (await h.svc.flows(a)).rows.map((r) => r.rowId);
    expect((await h.svc.flows(ADMIN)).steps!.map((x) => x.stepId)).toContain(STEP0B);
    expect((await h.svc.flows(GRADE2)).steps.map((x) => x.stepId)).not.toContain(STEP0B); // T12+T11: a non-admin login, hidden step left out
    const flows = await h.link.flows();
    const other = flows.find((f) => f.flowId === FLOW_B && f.stepId !== STEP0B)!;
    const pick = async (v: string) => {
      const s = await h.settings.getSettings();
      await h.settings.updateSettings({ ...s, ministryConfig: { ...s.ministryConfig, modules: { ...s.ministryConfig.modules, flowHiddenStep: { [FLOW_B]: v } } } } as never);
    };
    expect(await ids(GRADE2)).not.toContain(FR0B);
    await pick('none');
    expect(await ids(OVERSIGHT)).toContain(FR0B);
    expect((await enq(h.svc, OVERSIGHT, step({ rowId: FR0B, flowId: FLOW_B, stepId: STEP0B, personId: P_BEN }), DEV)).outcome).toBe('saved');
    await pick(other.stepId);
    expect(await ids(OVERSIGHT)).toContain(FR0B);
    expect(await ids(OVERSIGHT)).toContain(other.rowId); // admin/oversight are never hidden from (T11); leaders: see the stepHidden tests
  });

  it('T6: assign, reassign and unassign a flow person; rows carry the leader id and name', async () => {
    const h = await setup();
    const row = async (a: Actor) => (await h.svc.flows(a)).rows.find((r) => r.rowId === FR1)!;
    expect(await h.svc.assignFlow(ADMIN, { flowId: FLOW_B, personId: P_AMY, leaderId: L_DANA })).toEqual({ ok: true });
    expect(await row(GRADE)).toMatchObject({ assignedLeaderId: L_DANA, assignedLeaderName: 'Dana Day', currentLeaderId: L_DANA });
    expect((await h.link.flowAssignments())[0]).toMatchObject({ assignedBy: 'admin' });
    await h.svc.assignFlow(OVERSIGHT, { flowId: FLOW_B, personId: P_AMY, leaderId: L_EVE });
    expect(await row(ADMIN)).toMatchObject({ assignedLeaderId: L_EVE, assignedLeaderName: 'Eve Evans' });
    await h.svc.assignFlow(ADMIN, { flowId: FLOW_B, personId: P_AMY, leaderId: null });
    expect(await row(GRADE)).toMatchObject({ assignedLeaderId: null, assignedLeaderName: null });
  });

  it('T6: 404 module off, 403 outside scope or step 0, 400 unknown/inactive leader or no such person', async () => {
    const h = await setup();
    const a = (actor: Actor, b: object) => code(h.svc.assignFlow(actor, { flowId: FLOW_B, personId: P_AMY, leaderId: L_DANA, ...b }));
    expect(await a(GRADE, {})).toBe('FORBIDDEN');                             // 2026-10-24 (Q4): only admin/oversight reassign
    expect(await a(GRADE2, {})).toBe('FORBIDDEN');
    expect(await a(ADMIN, { leaderId: u(399) })).toBe('BAD_REQUEST');         // unknown leader
    expect(await a(ADMIN, { leaderId: L_FAY })).toBe('BAD_REQUEST');          // inactive leader
    expect(await a(ADMIN, { personId: P_TOM })).toBe('BAD_REQUEST');          // not in this flow
    expect(await a(ADMIN, { personId: null })).toBe('VALIDATION_ERROR');      // a row with no person cannot be assigned
    const off = await setup({ checkin: 'on', lifegroupReport: 'on' });
    expect(await code(off.svc.assignFlow(ADMIN, { flowId: FLOW_B, personId: P_AMY, leaderId: L_DANA }))).toBe('MODULE_DISABLED');
  });

  it('End of night: a quad login gets the leaders and changes a person it sees, within its quad, in the app only', async () => {
    const h = await setup({ newYouthForms: 'on', flows: 'on', newPersonFollowUp: 'night' });
    const a = (actor: Actor, leaderId: string | null) => code(h.svc.assignFlow(actor, { flowId: FLOW_B, personId: P_AMY, leaderId }));
    expect((await h.svc.flows(GRADE)).leaders!.map((l) => l.id)).toEqual([L_DANA, L_EVE]); // the girls' leaders only
    expect(await a(GRADE, L_DANA)).toBe('ok');
    expect((await h.link.flowAssignments())[0]).toMatchObject({ personId: P_AMY, leaderId: L_DANA });
    expect(await h.link.listActions({})).toEqual([]); // nothing queued for Elvanto
    expect(await a(GRADE, L_CODY)).toBe('BAD_REQUEST'); // a boys' leader
    expect(await a(GRADE2, L_DANA)).toBe('FORBIDDEN'); // the boys' login does not see Amy
    expect(await a(LEADER, L_DANA)).toBe('FORBIDDEN');
    expect(await h.svc.flows(LEADER)).not.toHaveProperty('leaders');
    const off = await setup({ newYouthForms: 'off', flows: 'on', newPersonFollowUp: 'night' }); // New person off: as before
    expect(await code(off.svc.assignFlow(GRADE, { flowId: FLOW_B, personId: P_AMY, leaderId: L_DANA }))).toBe('FORBIDDEN');
  });

  it('T8: lifegroups carry grade, gender and history (overlay first), sorted 6..12, girls then boys, no grade last', async () => {
    const h = await setup();
    const gs0 = await h.link.groups();
    const lr = gs0.find((g) => g.groupId === G9F)!.lastReport!;
    const old = { ...lr, reportId: u(417), date: '2026-10-06' };
    await h.link.replaceMirror('groups', [...gs0.map((g) => (g.groupId === G9F ? { ...g, history: [lr, old] } : g)),
      group({ groupId: u(431), name: 'Grade 9 Boys', meets: '', members: [], thisWeek: 'none', lastReport: null }),
      group({ groupId: u(432), name: 'Grade 7 Girls', meets: '', members: [], thisWeek: 'none', lastReport: null }),
      group({ groupId: u(433), name: 'Grade 6 Boys', meets: '', members: [], thisWeek: 'none', lastReport: null }),
      group({ groupId: u(434), name: 'Grade 6 Girls', meets: '', members: [], thisWeek: 'none', lastReport: null }),
    ], META('2026-10-16T08:30:00.000Z'));
    const r = await h.svc.lifegroups(OVERSIGHT);
    expect(r.groups.map((g) => g.name)).toEqual(['Grade 6 Girls', 'Grade 6 Boys', 'Grade 7 Girls', 'Grade 9 Girls', 'Grade 9 Boys',
      'Grade 10 Boys', 'Connect group']);
    const g9 = r.groups.find((g) => g.groupId === G9F)!;
    expect(g9).toMatchObject({ grade: 9, gender: 'female' });
    expect(g9.history.map((x) => x.reportId)).toEqual([R1, u(417)]);
    expect(r.groups.find((g) => g.groupId === GX)!.history).toEqual([]);
    // a report sent after the push leads the history
    const sub = report({ date: '2026-10-15', guests: 3 });
    await enq(h.svc, GRADE, sub, DEV);
    setRow(h.link, sub.id, { status: 'sent', result_at: '2026-10-16T08:45:00.000Z', report_id: u(418) });
    expect((await h.svc.lifegroups(GRADE)).groups.find((g) => g.groupId === G9F)!.history.map((x) => x.reportId)).toEqual([u(418), R1, u(417)]);
  });
  it('I2: within a grade + gender, Mon..Sun then no day, then name', async () => {
    const h = await setup();
    const gs0 = await h.link.groups();
    await h.link.replaceMirror('groups', [...gs0,
      group({ groupId: u(441), name: 'Grade 8 Girls Thu', meets: 'Thursday 7pm', members: [], thisWeek: 'none', lastReport: null }),
      group({ groupId: u(442), name: 'Grade 8 Girls none', meets: '', members: [], thisWeek: 'none', lastReport: null }),
      group({ groupId: u(443), name: 'Grade 8 Girls Mon', meets: 'Mon 6:30 PM', members: [], thisWeek: 'none', lastReport: null }),
      group({ groupId: u(444), name: 'Grade 8 Girls Sun', meets: 'Sunday', members: [], thisWeek: 'none', lastReport: null }),
    ], { takenAt: '2026-10-16T08:30:00.000Z', consoleId: CONSOLE });
    const names = (await h.svc.lifegroups(OVERSIGHT)).groups.filter((g) => g.grade === 8 && g.gender === 'female').map((g) => g.name);
    expect(names).toEqual(['Grade 8 Girls Mon', 'Grade 8 Girls Thu', 'Grade 8 Girls Sun', 'Grade 8 Girls none']);
  });
});

// =====================================================================================================================
describe('RFIX (review of the UX batch)', () => {
  const META = (takenAt = '2026-10-16T08:30:00.000Z') => ({ takenAt, consoleId: CONSOLE });

  it('T8: an older week can be edited (the submit window is for submit only); submit stops at 8 weeks (T3, 2026-10-21)', async () => {
    const h = await setup();
    const OLD = u(419), NEWER = u(420);
    const oldRep = { reportId: OLD, date: '2026-09-22', time: '18:30', didNotMeet: false, attendees: [P_AMY], guests: 0,
      serviceTimeId: null, editable: true, blocked: null };
    const gs = await h.link.groups();
    await h.link.replaceMirror('groups', gs.map((g) => (g.groupId === G9F
      ? { ...g, history: [g.lastReport!, { ...oldRep, reportId: NEWER, date: '2026-10-06' }, oldRep] } : g)), META('2026-10-16T08:59:00.000Z'));
    const oldEdit = edit({ reportId: OLD, date: '2026-09-22', attendees: [P_AMY, P_EVE1], guests: 0,
      base: { date: '2026-09-22', didNotMeet: false, attendees: [P_AMY], guests: 0, serviceTimeId: null } });
    expect((await enq(h.svc, OVERSIGHT, oldEdit, DEV)).outcome).toBe('saved');
    expect((await enq(h.svc, OVERSIGHT, report({ date: '2026-08-20' }), DEV)).code).toBe('BAD_REQUEST'); // submit: past 8 weeks
    expect((await enq(h.svc, OVERSIGHT, report({ date: '2026-09-01' }), DEV)).outcome).toBe('saved'); // 6 weeks back: now allowed
    // a report that is nowhere in the group is still refused
    expect((await enq(h.svc, OVERSIGHT, edit({ reportId: u(999) }), DEV)).code).toBe('BAD_REQUEST');
  });

  it('T8: an older report whose base differs is refused as changed', async () => {
    const h = await setup();
    const OLD = u(419);
    const gs = await h.link.groups();
    await h.link.replaceMirror('groups', gs.map((g) => (g.groupId === G9F ? { ...g, history: [g.lastReport!, { ...g.lastReport!, reportId: OLD, date: '2026-10-06' }] } : g)),
      META('2026-10-16T08:59:00.000Z'));
    const bad = edit({ reportId: OLD, date: '2026-10-06', base: { date: '2026-10-06', didNotMeet: false, attendees: [P_AMY], guests: 5, serviceTimeId: null } });
    expect((await enq(h.svc, OVERSIGHT, bad, DEV)).code).toBe('BAD_REQUEST');
  });

  it('T3: a checked-in person with no roster row can be checked out, never checked in; strangers are refused', async () => {
    const h = await setup();
    const P_NEW = u(150), P_STR = u(153);
    await h.link.replaceMirror('services', [{ serviceTimeId: ST, serviceId: SVC, name: 'Youth', startsAt: '2026-10-16T08:30:00.000Z',
      ymd: TODAY, rooms: [{ id: ROOM, name: 'Youth Program' }],
      checkedIn: [{ personId: P_NEW, roomId: ROOM, firstName: 'Zed', lastName: 'Zulu' }] }], META('2026-10-16T08:59:00.000Z'));
    const v = (await h.svc.checkin(GRADE, ST)).people!.find((p) => p.personId === P_NEW)!;
    expect(v).toMatchObject({ checkedIn: true, noRoster: true });
    expect((await h.svc.checkin(GRADE, ST)).people!.find((p) => p.personId === P_AMY)).not.toHaveProperty('noRoster');
    expect((await enq(h.svc, GRADE, checkOut(P_NEW), DEV)).outcome).toBe('saved');
    expect((await enq(h.svc, GRADE, checkIn(P_NEW), DEV)).code).toBe('BAD_REQUEST');
    expect((await enq(h.svc, GRADE, checkOut(P_STR), DEV)).code).toBe('BAD_REQUEST'); // not on the roster, not checked in
  });

  it('2026-10-24: assignFlow takes only a leader who fits the person (or the current assignee)', async () => {
    const h = await setup();
    const a = (actor: Actor, leaderId: string | null, personId = P_AMY, flowId = FLOW_B) => code(h.svc.assignFlow(actor, { flowId, personId, leaderId }));
    expect(await a(ADMIN, L_CODY)).toBe('BAD_REQUEST');   // Amy is a grade 9 girl; Cody is male
    expect(await a(ADMIN, L_DANA)).toBe('ok');
    expect(await a(OVERSIGHT, L_CODY, P_TOM, FLOW_A)).toBe('ok'); // Tom: grade 10 boy
    expect(await a(ADMIN, null)).toBe('ok');
    await h.leaders.save({ ...leader(u(306), 'Nora None', null), grades: [] } as never); // no grades = oversight level (Q1)
    expect(await a(ADMIN, u(306))).toBe('ok');
    expect(await a(ADMIN, null)).toBe('ok'); // no app assignee, so Elvanto's assignedTo names the current one
    await h.link.replaceMirror('flows', (await h.link.flows()).map((f) => (f.rowId === FR1 ? { ...f, assignedTo: 'Cody Codeman' } : f)),
      { takenAt: '2026-10-16T08:30:00.000Z', consoleId: CONSOLE });
    expect(await a(ADMIN, L_CODY)).toBe('ok');            // the current assignee stays pickable
  });

  it('2026-10-24: leaderFitsPerson (ruling Q1)', () => {
    const L = (grades: number[], gender: string | null, active = true) => ({ active, grades, gender });
    for (const [g, s] of [[8, 'male'], [8, 'female'], [null, null], [12, null]] as const) expect(leaderFitsPerson(L([], null), g, s)).toBe(true);
    expect(leaderFitsPerson(L([], 'female'), 8, 'male')).toBe(true); // no grades = oversight/admin level, any gender
    const m8 = L([8], 'male');
    expect(leaderFitsPerson(m8, 8, 'male')).toBe(true);
    expect(leaderFitsPerson(m8, 8, 'female')).toBe(false);
    expect(leaderFitsPerson(m8, 10, 'male')).toBe(false);
    expect(leaderFitsPerson(m8, null, 'male')).toBe(false);
    expect(leaderFitsPerson(L([8], null), 8, 'male')).toBe(true);
    expect(leaderFitsPerson(L([8], null), 8, 'female')).toBe(true);
    expect(leaderFitsPerson(L([], null, false), 8, 'male')).toBe(false);
    expect(leaderFitsPerson(L([8], 'male', false), 8, 'male')).toBe(false);
  });
});

describe('stepHidden is actor-aware (T11)', () => {
  const row = (stepId: string, stepOrder: number) => ({ flowId: 'f1', stepId, stepOrder });
  it('hides the first step from leaders by default, never from admin/oversight', () => {
    expect(stepHidden(actor('l', 'quad'), row('s1', 1), undefined)).toBe(true);
    expect(stepHidden(actor('l', 'quad'), row('s2', 2), {})).toBe(false);
    expect(stepHidden(actor('a', 'admin'), row('s1', 1), undefined)).toBe(false);
    expect(stepHidden(actor('d', 'oversight'), row('s1', 1), {})).toBe(false);
  });
  it('none hides nothing; a step id hides that step for leaders only', () => {
    expect(stepHidden(actor('l', 'grade'), row('s1', 1), { f1: 'none' })).toBe(false);
    expect(stepHidden(actor('l', 'grade'), row('s2', 2), { f1: 's2' })).toBe(true);
    expect(stepHidden(actor('a', 'admin'), row('s2', 2), { f1: 's2' })).toBe(false);
  });
});

describe('UX batch 2026-10-14b (T8, T12)', () => {
  it('T8: a leader matches on matchFold (hyphens, spaces, case), as students do', async () => {
    const h = await setup();
    await h.leaders.save(leader(u(307), 'mary-jane SMITH', 'female') as never);
    await h.link.replaceMirror('roster', [...(await h.link.roster()).filter((r) => r.active), { personId: u(109), firstName: 'Mary Jane',
      lastName: 'Smith', gender: null, grade: null, kind: 'leader' }], { takenAt: '2026-10-16T09:00:00.000Z', consoleId: CONSOLE });
    expect((await h.svc.checkin(QUAD, ST)).leaders!.find((l) => l.leaderId === u(307))!.personId).toBe(u(109));
  });
  it('T12: pushed steps show empty ones to every login; no pushed list = the steps of the rows', async () => {
    const h = await setup();
    const before = (await h.svc.flows(QUAD)).steps.map((x) => x.stepId);
    expect(before).toEqual([STEP3, STEP1, STEP2]); // Alpha then Bravo, step order; step 0 hidden
    const EMPTY = u(526);
    const steps = (await h.link.flows()).map((f) => ({ flowId: f.flowId, flowName: f.flowName, stepId: f.stepId, stepName: f.stepName, stepOrder: f.stepOrder }))
      .concat([{ flowId: FLOW_B, flowName: 'Bravo', stepId: EMPTY, stepName: 'Done', stepOrder: 4 }]);
    await h.link.replaceMirror('flows', await h.link.flows(), { takenAt: '2026-10-16T09:00:00.000Z', consoleId: CONSOLE, steps });
    expect((await h.svc.flows(QUAD)).steps.map((x) => x.stepId)).toEqual([STEP3, STEP1, STEP2, EMPTY]);
    expect((await h.svc.flows(OVERSIGHT)).steps.map((x) => x.stepId)).toEqual([STEP0A, STEP3, STEP0B, STEP1, STEP2, EMPTY]); // T11: oversight sees the hidden step
    expect((await h.svc.flows(ADMIN)).steps.map((x) => x.stepId)).toEqual([STEP0A, STEP3, STEP0B, STEP1, STEP2, EMPTY]);
  });
});

describe('F1 (review 2026-10-16): "I am" is limited to leaders in scope', () => {
  // GRADE = grade-9 girls login; L_CODY is male -> out of leaderInScope. L_DANA is female, grades [9, 10] -> in scope.
  it('a plain action under an out-of-scope leader is recorded under the login, not that leader', async () => {
    const h = await setup();
    const it1 = checkIn(P_AMY, { leaderId: L_CODY });
    expect((await enq(h.svc, GRADE, it1, DEV)).outcome).toBe('saved');
    expect(await h.link.getAction(it1.id)).toMatchObject({ leaderId: null, leaderName: 'quad login' });
  });
  it('a note type under an out-of-scope leader is refused like a missing "I am"', async () => {
    const h = await setup();
    expect(await enq(h.svc, GRADE, step({}, { note: 'Called mum', leaderId: L_CODY }), DEV))
      .toMatchObject({ outcome: 'refused', code: 'BAD_REQUEST', message: 'Answer "Who are you?" first.' });
  });
  it('a leader with no grades (CSV import shape) counts as no leader for a grade login, but admin may still act as them', async () => {
    const h = await setup();
    const noGrades = u(399);
    await h.leaders.save({ ...leader(noGrades, 'Gail Grades', 'female'), grades: [] } as never);
    const a = checkIn(P_AMY, { leaderId: noGrades });
    await enq(h.svc, GRADE, a, DEV);
    expect(await h.link.getAction(a.id)).toMatchObject({ leaderId: null });
    const b = checkIn(P_BEN, { leaderId: noGrades });
    await enq(h.svc, ADMIN, b, DEV);
    expect(await h.link.getAction(b.id)).toMatchObject({ leaderId: noGrades, leaderName: 'Gail Grades' });
  });
  it('an out-of-scope "I am" never owns a pending row (cancel refused); oversight may act as any leader', async () => {
    const h = await setup();
    const a = checkIn(P_AMY, { leaderId: L_DANA });
    await enq(h.svc, GRADE, a, DEV);
    expect(await cancel(h.svc, GRADE, a.id, L_CODY, DEV)).toMatchObject({ outcome: 'refused', code: 'LINK_NOT_YOURS' });
    const d = checkIn(P_BEN, { leaderId: L_CODY });
    await enq(h.svc, OVERSIGHT, d, DEV);
    expect(await h.link.getAction(d.id)).toMatchObject({ leaderId: L_CODY, leaderName: 'Cody  Codeman' });
  });
  it('a junior leader login still resolves to its bound leader whatever id it sends', async () => {
    const h = await setup();
    const a = checkIn(P_AMY, { leaderId: L_DANA });
    await enq(h.svc, LEADER, a, DEV);
    expect(await h.link.getAction(a.id)).toMatchObject({ leaderId: L_CODY });
  });
});

// 2026-11-06 (Tom, reverses the 24 Oct ruling Q3): Reassign also changes the assignee in Elvanto. LINK_REV 22: the console
// pushes each step's admins (who Elvanto's Re-assign modal lists for the CURRENT step); type reassignStep queues the change.
describe('LINK_REV 22: reassignStep (Reassign changes the leader in Elvanto too)', () => {
  let n = 40;
  const withAdmins = async (h: H, admins: string[] | undefined) => h.link.replaceMirror('flows', await h.link.flows(),
    { takenAt: `2026-10-16T08:${++n}:00.000Z`, consoleId: CONSOLE, steps: (await h.link.flows()).map((f) =>
      ({ flowId: f.flowId, flowName: f.flowName, stepId: f.stepId, stepName: f.stepName, stepOrder: f.stepOrder, ...(admins ? { admins } : {}) })) });
  const ra = (p: Record<string, unknown> = {}) => ({ id: nid(), type: 'reassignStep',
    payload: { rowId: FR3, flowId: FLOW_A, stepId: STEP3, personId: P_TOM, assignTo: P_CODY, ...p }, note: null, leaderId: null });
  const live = { reassignStep: 'live' as const };

  it('an admin or oversight Reassign to a leader Elvanto lists for the step queues a reassignStep row (no "I am" needed)', async () => {
    for (const a of [ADMIN, OVERSIGHT]) {
      const h = await setup('on', { caps: live });
      await withAdmins(h, [P_CODY.toUpperCase()]);
      const it = ra();
      expect((await enq(h.svc, a, it, DEV)).outcome).toBe('saved');
      expect(await h.link.getAction(it.id)).toMatchObject({ type: 'reassignStep', status: 'pending', personId: P_TOM,
        payload: { rowId: FR3, flowId: FLOW_A, stepId: STEP3, personId: P_TOM, assignTo: P_CODY } });
    }
  });
  it('other logins may not change the leader (the r21 rule stays)', async () => {
    const h = await setup('on', { caps: live });
    await withAdmins(h, [P_CODY]);
    for (const a of [GRADE, LEADER, QUAD]) expect(oc(await enq(h.svc, a, ra(), DEV))).toBe('FORBIDDEN');
  });
  it('refused when the step admins are unknown or do not list the leader; a leader YS does not know is refused', async () => {
    for (const admins of [undefined, []]) {
      const h = await setup('on', { caps: live });
      await withAdmins(h, admins);
      expect(oc(await enq(h.svc, ADMIN, ra(), DEV))).toBe('BAD_REQUEST');
    }
    const h = await setup('on', { caps: live });
    await withAdmins(h, [u(999)]);
    expect(oc(await enq(h.svc, ADMIN, ra(), DEV))).toBe('BAD_REQUEST');
    await withAdmins(h, [u(999), P_CODY]);
    expect(oc(await enq(h.svc, ADMIN, ra({ assignTo: u(999) }), DEV))).toBe('BAD_REQUEST'); // in admins, but no YS leader
    expect(oc(await enq(h.svc, ADMIN, ra({ stepId: STEP1 }), DEV))).toBe('BAD_REQUEST'); // the row is not in that step
  });
  it('a console that does not list reassignStep: the type is unavailable (nothing queued)', async () => {
    const h = await setup('on');
    await withAdmins(h, [P_CODY]);
    expect(oc(await enq(h.svc, ADMIN, ra(), DEV))).toBe('LINK_UNAVAILABLE');
  });
  it('a newer Reassign of the same row replaces a pending one; a note is refused', async () => {
    const h = await setup('on', { caps: live });
    await withAdmins(h, [P_CODY]);
    const a = ra(), b = ra();
    expect((await enq(h.svc, ADMIN, a, DEV)).outcome).toBe('saved');
    expect((await enq(h.svc, ADMIN, b, DEV)).outcome).toBe('saved');
    expect((await h.link.getAction(a.id))!.status).toBe('cancelled');
    expect(oc(await enq(h.svc, ADMIN, { ...ra(), note: 'hi', leaderId: L_DANA }, DEV))).toBe('BAD_REQUEST');
  });
  it('GET /link/flows steps carry a known admins list for admin/oversight only', async () => {
    const h = await setup();
    await withAdmins(h, [P_CODY]);
    for (const a of [ADMIN, OVERSIGHT]) expect((await h.svc.flows(a)).steps.every((s: any) => s.admins?.[0] === P_CODY)).toBe(true);
    expect((await h.svc.flows(GRADE)).steps.some((s: any) => 'admins' in s)).toBe(false);
    await withAdmins(h, []);
    expect((await h.svc.flows(ADMIN)).steps.some((s: any) => 'admins' in s)).toBe(false);
  });
  it('assignFlow (the instant YS view) still writes link_flow_assign only', async () => {
    const h = await setup('on', { caps: live });
    await withAdmins(h, [P_CODY]);
    expect(await h.svc.assignFlow(ADMIN, { flowId: FLOW_A, personId: P_TOM, leaderId: L_CODY })).toEqual({ ok: true });
    expect((await h.link.listActions({ types: ['reassignStep'] })).length).toBe(0);
  });
});

describe('L5 T7: createStudents and setMatch match new people', () => {
  it('setMatch to a student calls rematch once; createStudents that makes one calls it once', async () => {
    const rematch = vi.fn(async () => {});
    const h = await setup('on', { newPeople: { rematch } });
    await h.svc.setMatch(ADMIN, P_BEN, { studentId: S_BEN });
    expect(rematch).toHaveBeenCalledTimes(1);
    const P_NIA = u(120);
    const now = await h.link.roster();
    await h.link.replaceMirror('roster', [...now.filter((r) => r.active).map((r) => ({ personId: r.personId, firstName: r.firstName,
      lastName: r.lastName, gender: r.gender, grade: r.grade, kind: r.kind })),
      { personId: P_NIA, firstName: 'Nia', lastName: 'New', gender: 'female', grade: 8, kind: 'student' }],
      { takenAt: '2026-10-16T09:30:00.000Z', consoleId: CONSOLE });
    expect((await h.svc.createStudents(ADMIN, { personIds: [P_NIA] })).created).toBe(1);
    expect(rematch).toHaveBeenCalledTimes(2);
  });
});

describe('rev 32 status: health and consoleVersion (admin only)', () => {
  const HEALTH: ConsoleHealth = { lastFriday: { at: '2026-12-04T11:10:00.000Z', outcome: 'done' as const, code: null }, digest: null,
    mail: { ok: true, at: '2026-12-07T21:15:00.000Z', code: null, since: null }, update: null };
  const claimAs = (h: Awaited<ReturnType<typeof setup>>, consoleId: string, linkRev: number, health: ConsoleHealth | undefined, version = '11.1@abc1234') =>
    h.link.claim({ console: { consoleId, label: 'Office PC', contractVersion: 1, consoleVersion: version, inWindow: true, pollSeconds: 60, capabilities: CAPS, linkRev,
      ...(health ? { health } : {}) }, max: 0, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
  it('admin gets health and consoleVersion', async () => {
    const h = await setup('on', { console: false });
    await claimAs(h, CONSOLE, 32, HEALTH);
    const s = await h.svc.status(ADMIN);
    expect(s.health).toEqual(HEALTH);
    expect(s.consoleVersion).toBe('11.1@abc1234');
  });
  it('oversight, quad and leader get neither', async () => {
    const h = await setup('on', { console: false });
    await claimAs(h, CONSOLE, 32, HEALTH);
    for (const a of [OVERSIGHT, QUAD, LEADER]) {
      const s = await h.svc.status(a);
      expect(s, a.role).not.toHaveProperty('health');
      expect(s, a.role).not.toHaveProperty('consoleVersion');
    }
  });
  it('health is null while the newest console\'s linkRev < 32 (a rolled-back console); consoleVersion still shows', async () => {
    const h = await setup('on', { console: false });
    await claimAs(h, CONSOLE, 32, HEALTH);
    await claimAs(h, CONSOLE, 31, undefined); // rolled back: the stored rev-32 report stays in the row but must not stay live
    const s = await h.svc.status(ADMIN);
    expect(s.health).toBeNull();
    expect(s.consoleVersion).toBe('11.1@abc1234');
  });
  it('two consoles: the newest by lastSeenAt supplies both fields', async () => {
    const h = await setup('on', { console: false });
    h.clock.now = new Date(NOW.getTime() - 60_000);
    await claimAs(h, CONSOLE2, 32, { ...HEALTH, mail: { ok: false, at: '2026-12-07T21:15:00.000Z', code: 'auth', since: '2026-12-07T21:15:00.000Z' } }, '11.1@old0000');
    h.clock.now = NOW;
    await claimAs(h, CONSOLE, 32, HEALTH, '11.1@new1111');
    const s = await h.svc.status(ADMIN);
    expect(s.health).toEqual(HEALTH);
    expect(s.consoleVersion).toBe('11.1@new1111');
  });
  it('no console: both null', async () => {
    const h = await setup('on', { console: false });
    const s = await h.svc.status(ADMIN);
    expect(s.health).toBeNull();
    expect(s.consoleVersion).toBeNull();
  });
  it('a rev 32 console that has not reported health: null', async () => {
    const h = await setup('on', { console: false });
    await claimAs(h, CONSOLE, 32, undefined);
    expect((await h.svc.status(ADMIN)).health).toBeNull();
  });
});
