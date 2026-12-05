// L1 T5 (G1-20, CI-?4 B): the Elvanto link's flows, reassign and lifegroups scope quad oversight to its quad; a junior
// leader reports for its own group only.
import { describe, it, expect } from 'vitest';
import { makeLinkService } from '../services/link.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import {
  InMemorySettingsRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryUserRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository,
} from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import type { Actor } from '../core/entities/user';
import type { Capabilities } from '../core/link-types';
import { parseGroupName } from '../services/import.service';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = new Date('2026-10-16T09:00:00.000Z');
const T0 = '2026-10-01T00:00:00.000Z';
const P_JB = u(101), P_SG = u(102), P_JAMES = u(103), P_RACHEL = u(104), P_MIKE = u(105);
const L_JAMES = u(301), L_RACHEL = u(302), L_MIKE = u(303);
const G_JB = u(401), G_SG = u(402);
const FLOW = u(501), STEP = u(502), ROW_JB = u(503), ROW_SG = u(504);
const CONSOLE = u(601);

const actor = (id: string, role: string, o: Partial<Actor> = {}): Actor =>
  ({ id, role: role as Actor['role'], displayName: `${role} login`, grade: null, quad: null, gender: null, leaderId: null, ...o });
const QO = actor(u(11), 'oversight', { quad: 'b79' });
const O = actor(u(12), 'oversight');
const JUNIOR = actor(u(13), 'leader', { leaderId: L_JAMES });
const CAPS: Capabilities = { checkIn: 'live', checkOut: 'live', submitReport: 'live', editReport: 'live', completeStep: 'live',
  firstTimerCheckIn: 'live', addGroupMember: 'live', removeGroupMember: 'live' };

async function setup() {
  const link = new InMemoryLinkRepository({ now: () => NOW });
  const settings = new InMemorySettingsRepository();
  const students = new InMemoryStudentRepository();
  const leaders = new InMemoryLeaderRepository();
  const users = new InMemoryUserRepository();
  const sessions = new InMemoryServiceSessionRepository();
  const attendance = new InMemoryServiceAttendanceRepository();
  for (const r of [settings, students, leaders, users, sessions, attendance]) await r.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS,
    modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, checkin: 'on', lifegroupReport: 'on', flows: 'on' } } } as never);
  for (const a of [QO, O, JUNIOR]) {
    await users.save({ id: a.id, email: a.id, displayName: 'x', role: a.role, quad: a.quad, leaderId: a.leaderId, status: 'active', createdAt: T0, updatedAt: T0 } as never);
  }
  for (const [id, fullName, gender, grades] of [[L_JAMES, 'James Thompson', 'male', [7, 8]], [L_RACHEL, 'Rachel Green', 'female', [10, 11]],
    [L_MIKE, 'Michael Roberts', 'male', [8, 9]]] as const) {
    await leaders.save({ id, fullName, gender, grades: [...grades], active: true, createdByGrade: null, smsTemplate: null, createdAt: T0, updatedAt: T0 } as never);
  }
  const meta = { takenAt: '2026-10-16T08:00:00.000Z', consoleId: CONSOLE };
  const person = (personId: string, firstName: string, lastName: string, gender: 'male' | 'female', grade: number | null, kind: string) =>
    ({ personId, firstName, lastName, gender, grade, kind, consent: 'ok' });
  await link.replaceMirror('roster', [person(P_JB, 'Sample', 'Codeman', 'male', 8, 'student'), person(P_SG, 'Sample', 'Dummyton', 'female', 11, 'student'),
    person(P_JAMES, 'James', 'Thompson', 'male', null, 'leader'), person(P_RACHEL, 'Rachel', 'Green', 'female', null, 'leader'),
    person(P_MIKE, 'Michael', 'Roberts', 'male', null, 'leader')] as never, meta);
  const group = (groupId: string, name: string, members: unknown[]) => ({ groupId, name, meets: 'Tue 6:30 PM', thisWeek: 'none', lastReport: null,
    history: [], members, ...parseGroupName(name) });
  await link.replaceMirror('groups', [
    group(G_JB, 'Grade 8 Boys', [{ personId: P_JB, name: 'Sample Codeman', leader: false }, { personId: P_JAMES, name: 'James Thompson', leader: true }]),
    group(G_SG, 'Grade 11 Girls', [{ personId: P_SG, name: 'Sample Dummyton', leader: false }, { personId: P_RACHEL, name: 'Rachel Green', leader: true }]),
  ] as never, meta);
  const row = (rowId: string, personId: string, name: string, grade: number, gender: string) => ({ rowId, flowId: FLOW, flowName: 'Youth - Follow up',
    stepId: STEP, stepName: 'Call them', stepOrder: 3, personId, name, due: '2026-10-20', assignedTo: '', grade, gender, mobile: '0400000000',
    mobileIsParent: false, consent: 'ok' });
  await link.replaceMirror('flows', [row(ROW_JB, P_JB, 'Sample Codeman', 8, 'male'), row(ROW_SG, P_SG, 'Sample Dummyton', 11, 'female')] as never, meta);
  await link.claim({ console: { consoleId: CONSOLE, label: 'PC', contractVersion: 1, consoleVersion: '1', inWindow: true, pollSeconds: 60,
    capabilities: CAPS, linkRev: 21 }, max: 0, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 } as never);
  const svc = makeLinkService({ link, settings, students, leaders, users, serviceSessions: sessions, serviceAttendance: attendance,
    limiter: { isBlocked: () => false }, now: () => NOW });
  return { svc, link };
}

let n = 9000;
const complete = (rowId: string, personId: string, assignTo?: string) => ({ kind: 'action', id: u(++n), type: 'completeStep',
  payload: { rowId, flowId: FLOW, stepId: STEP, personId, notePrivate: false, ...(assignTo ? { assignTo } : {}) }, leaderId: L_MIKE });
const report = (groupId: string, attendees: string[]) => ({ kind: 'action', id: u(++n), type: 'submitReport', leaderId: L_JAMES,
  payload: { groupId, date: '2026-10-14', didNotMeet: false, attendees, guests: 0, notesPrivate: false, serviceTimeId: null } });
const one = async (svc: Awaited<ReturnType<typeof setup>>['svc'], a: Actor, item: object) => (await svc.batch(a, { items: [item] })).results[0]!;

describe('quad oversight on the link', () => {
  it('flows: its quad\'s rows only; pick list without senior or girl leaders', async () => {
    const { svc } = await setup();
    const f = await svc.flows(QO);
    expect(f.rows.map((r) => r.rowId)).toEqual([ROW_JB]);
    expect((f.leaders ?? []).map((l) => l.name).sort()).toEqual(['James Thompson', 'Michael Roberts']);
  });
  it('all-quad oversight: both rows, every leader', async () => {
    const { svc } = await setup();
    const f = await svc.flows(O);
    expect(f.rows.map((r) => r.rowId).sort()).toEqual([ROW_JB, ROW_SG].sort());
    expect((f.leaders ?? []).length).toBe(3);
  });
  it('assignFlow: a senior leader 403, a junior-guys leader ok', async () => {
    const { svc } = await setup();
    await expect(svc.assignFlow(QO, { flowId: FLOW, personId: P_JB, leaderId: L_RACHEL })).rejects.toMatchObject({ statusCode: expect.any(Number) });
    await expect(svc.assignFlow(QO, { flowId: FLOW, personId: P_JB, leaderId: L_MIKE })).resolves.toEqual({ ok: true });
  });
  it('assignFlow: a leader who fits the row but sits outside the quad is 403', async () => {
    const { svc } = await setup();
    // Rachel fits the senior-girl row, but QO cannot see that row either: refused as not one of its people.
    await expect(svc.assignFlow(QO, { flowId: FLOW, personId: P_SG, leaderId: L_RACHEL })).rejects.toMatchObject({ statusCode: 403 });
  });
  it('batch completeStep: assignTo a senior leader is refused; a junior-guys leader is queued', async () => {
    const { svc } = await setup();
    const bad = await one(svc, QO, complete(ROW_JB, P_JB, P_RACHEL));
    expect(bad.outcome).toBe('refused');
    const ok = await one(svc, QO, complete(ROW_JB, P_JB, P_MIKE));
    expect(ok.outcome, JSON.stringify(ok)).not.toBe('refused');
    expect((await one(svc, QO, complete(ROW_SG, P_SG))).outcome).toBe('refused');
  });
  it('status: the DNC state reads its own quad\'s roster rows only', async () => {
    const { svc, link } = await setup();
    // A DNC senior girl must not make QO's DNC state differ from a roster with only its own rows.
    const base = (await svc.status(QO)).dncReady;
    const roster = await link.roster();
    await link.replaceMirror('roster', roster.map((r) => (r.personId === P_SG ? { ...r, consent: 'unknown' } : r)) as never,
      { takenAt: '2026-10-16T08:30:00.000Z', consoleId: CONSOLE });
    expect((await svc.status(QO)).dncReady).toBe(base);
  });
});

describe('CI-?4 B pin: a junior leader reports for its own group', () => {
  it('own group saved; another group refused; lifegroups lists its group as mine', async () => {
    const { svc } = await setup();
    expect((await one(svc, JUNIOR, report(G_JB, [P_JB]))).outcome).not.toBe('refused');
    const r = await one(svc, JUNIOR, report(G_SG, [P_SG]));
    expect(r.outcome).toBe('refused');
    expect(JSON.stringify(r)).toContain('This group is not one of yours.');
    const lg = await svc.lifegroups(JUNIOR, { leaderId: L_JAMES });
    expect(lg.groups.find((g) => g.groupId === G_JB)).toMatchObject({ mine: true });
  });
});
