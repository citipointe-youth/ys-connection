// L6 T5 (CI-X3, AD-X4): GET /link/tonight (what went to Elvanto tonight) and GET /link/admin/leaders-missing.
import { describe, it, expect } from 'vitest';
import { makeLinkService, LINK_RATE_MAX, LINK_RATE_WINDOW_MS } from '../services/link.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import {
  InMemorySettingsRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryUserRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository,
} from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { RateLimiter } from '../utils/rate-limiter';
import type { Actor } from '../core/entities/user';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = new Date('2026-12-04T09:00:00.000Z'); // Fri 7 pm Brisbane
const TODAY = '2026-12-04';
const who = (role: string, quad: string | null = null) => ({ id: u(900), role, displayName: role, grade: null, quad, gender: null, leaderId: null }) as unknown as Actor;
const SAMPLE = u(101), CASEY = u(102);

async function setup() {
  const link = new InMemoryLinkRepository({ now: () => NOW });
  const settings = new InMemorySettingsRepository(), students = new InMemoryStudentRepository(), leaders = new InMemoryLeaderRepository();
  const users = new InMemoryUserRepository(), sessions = new InMemoryServiceSessionRepository(), attendance = new InMemoryServiceAttendanceRepository();
  for (const r of [settings, students, leaders, users, sessions, attendance]) await r.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, checkin: 'on', flows: 'on', lifegroupReport: 'on' } } } as never);
  await link.replaceMirror('roster', [
    { personId: SAMPLE, firstName: 'Sample', lastName: 'Dummyton', gender: 'female', grade: 8, kind: 'student' },
    { personId: CASEY, firstName: 'Casey', lastName: 'Codeman', gender: 'male', grade: 11, kind: 'student' },
    { personId: u(201), firstName: 'Jordan', lastName: 'Codeman', gender: 'male', grade: 10, kind: 'leader' },
    { personId: u(202), firstName: 'Robin', lastName: 'Sample', gender: 'female', grade: 9, kind: 'leader' },
  ] as never, { takenAt: '2026-12-04T08:00:00.000Z', consoleId: u(601) });
  const svc = makeLinkService({ link, settings, students, leaders, users, serviceSessions: sessions, serviceAttendance: attendance,
    limiter: new RateLimiter(LINK_RATE_MAX, LINK_RATE_WINDOW_MS), now: () => NOW } as never);
  let n = 1000;
  const add = async (personId: string, status: string, reason: string | null = null) => {
    const id = u(n++);
    await link.insertAction({ id, type: 'checkIn', payload: { personId, serviceTimeId: 'st1' }, note: null, dedupeKey: id,
      serviceDate: TODAY, studentId: null, personId, createdBy: u(1), leaderId: null, leaderName: 'x' } as never);
    const e = (link as any).outbox.get(id).row; e.status = status; e.reason = reason;
    return id;
  };
  return { link, leaders, svc, add };
}

describe('GET /link/tonight', () => {
  it('admin gets both; counts; an unclear one is a problem with its name, a sent one is not', async () => {
    const h = await setup();
    await h.add(SAMPLE, 'unclear', 'No reply');
    await h.add(CASEY, 'sent');
    const t = await h.svc.tonight(who('admin'));
    expect(t.checkins.n).toBe(2);
    expect(t.checkins.problems.map((r) => r.name)).toEqual(['Sample Dummyton']);
    expect(t.checkins.problems[0]!.reason).toBe('No reply');
    expect(t.reports.n).toBe(0);
    expect(t.flows.n).toBe(0);
  });
  it('quad oversight for junior girls sees only Sample; all-quad oversight sees both', async () => {
    const h = await setup();
    await h.add(SAMPLE, 'refused'); await h.add(CASEY, 'refused');
    const qo = await h.svc.tonight(who('oversight', 'g79'));
    expect(qo.checkins.n).toBe(1);
    expect(qo.checkins.problems.map((r) => r.name)).toEqual(['Sample Dummyton']);
    expect((await h.svc.tonight(who('oversight'))).checkins.n).toBe(2);
  });
  it('a leader and a quad login get 403', async () => {
    const h = await setup();
    await expect(h.svc.tonight(who('leader'))).rejects.toMatchObject({ statusCode: 403 });
    await expect(h.svc.tonight(who('quad', 'g79'))).rejects.toMatchObject({ statusCode: 403 });
  });
  it('caps problems at 50 with more', async () => {
    const h = await setup();
    for (let i = 0; i < 60; i++) await h.add(SAMPLE, 'refused');
    const t = await h.svc.tonight(who('admin'));
    expect(t.checkins.problems.length).toBe(50);
    expect(t.checkins.more).toBe(10);
  });
  it('counts every waiting row, late or not', async () => {
    const h = await setup();
    await h.add(SAMPLE, 'pending'); await h.add(CASEY, 'claimed'); await h.add(CASEY, 'sent');
    const t = await h.svc.tonight(who('admin'));
    expect(t.checkins).toMatchObject({ n: 3, waiting: 2, problems: [] });
    expect(t.reports.waiting).toBe(0);
  });
  it('a pending row is a problem only after 15 minutes', async () => {
    const h = await setup();
    const id = await h.add(SAMPLE, 'pending');
    expect((await h.svc.tonight(who('admin'))).checkins.problems).toEqual([]);
    (h.link as any).outbox.get(id).row.createdAt = '2026-12-04T08:40:00.000Z';
    expect((await h.svc.tonight(who('admin'))).checkins.problems.length).toBe(1);
  });
});

describe('GET /link/admin/leaders-missing', () => {
  it('lists an Elvanto leader with no YS leader, not a matched or inactive one', async () => {
    const h = await setup();
    await h.leaders.save({ id: u(301), fullName: 'Robin Sample', gender: 'female', grades: [9], active: true } as never);
    await h.link.addRoster([{ personId: u(203), firstName: 'Old', lastName: 'Codeman', gender: 'male', grade: null, kind: 'leader' }]);
    await h.link.replaceMirror('roster', [
      { personId: u(201), firstName: 'Jordan', lastName: 'Codeman', gender: 'male', grade: 10, kind: 'leader' },
      { personId: u(202), firstName: 'Robin', lastName: 'Sample', gender: 'female', grade: 9, kind: 'leader' },
    ] as never, { takenAt: '2026-12-04T08:30:00.000Z', consoleId: u(601) });
    expect((await h.link.roster()).find((r) => r.personId === u(203))?.active).toBe(false); // the push left Old Codeman out
    const out = await h.svc.leadersMissing(who('admin'));
    expect(out.rows.map((r) => `${r.firstName} ${r.lastName}`)).toContain('Jordan Codeman');
    expect(out.rows.map((r) => r.firstName)).not.toContain('Robin');
    expect(out.rows.map((r) => r.firstName)).not.toContain('Old');
    expect(out.more).toBe(0);
    await expect(h.svc.leadersMissing(who('oversight'))).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe('L6 T7 (HC-Q6): status.nextServiceAt for admin', () => {
  it('the earliest service start from now on; leaders do not get it', async () => {
    const h = await setup();
    const row = (id: number, startsAt: string) => ({ serviceTimeId: u(id), serviceId: u(id + 50), name: 'Youth', startsAt, ymd: startsAt.slice(0, 10) });
    await h.link.replaceMirror('services', [row(301, '2026-12-04T08:00:00.000Z'), row(303, '2026-12-18T08:00:00.000Z'), row(302, '2026-12-11T08:00:00.000Z')] as never,
      { takenAt: '2026-12-04T08:00:00.000Z', consoleId: u(601) });
    expect((await h.svc.status(who('admin'))).nextServiceAt).toBe('2026-12-11T08:00:00.000Z');
    expect((await h.svc.status(who('quad', 'g79'))).nextServiceAt).toBeUndefined();
  });
});

describe('T13 decline an Elvanto leader (hidden for good, admin only)', () => {
  const JORDAN = u(201);
  const setup13 = async () => { // Robin is already a YS leader; Jordan is the one missing
    const h = await setup();
    await h.leaders.save({ id: u(301), fullName: 'Robin Sample', gender: 'female', grades: [9], active: true } as never);
    return h;
  };
  it('decline hides the row from rows and lists it under declined; undo brings it back', async () => {
    const h = await setup13();
    expect((await h.svc.leadersMissing(who('admin'))).rows.map((r) => r.personId)).toEqual([JORDAN]);
    expect(await h.svc.declineLeader(who('admin'), JORDAN, { declined: true })).toEqual({ personId: JORDAN, declined: true });
    const out = await h.svc.leadersMissing(who('admin'));
    expect(out.rows).toEqual([]);
    expect(out.declined.map((r) => `${r.firstName} ${r.lastName}`)).toEqual(['Jordan Codeman']);
    await h.svc.declineLeader(who('admin'), JORDAN, { declined: false });
    const back = await h.svc.leadersMissing(who('admin'));
    expect(back.rows.map((r) => r.personId)).toEqual([JORDAN]);
    expect(back.declined).toEqual([]);
  });
  it('declining twice is fine; a decline for a person with no YS leader but not on the roster as a leader = 404; a student = 404', async () => {
    const h = await setup13();
    await h.svc.declineLeader(who('admin'), JORDAN, { declined: true });
    await h.svc.declineLeader(who('admin'), JORDAN, { declined: true });
    expect((await h.svc.leadersMissing(who('admin'))).declined).toHaveLength(1);
    await expect(h.svc.declineLeader(who('admin'), u(999), { declined: true })).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.svc.declineLeader(who('admin'), SAMPLE, { declined: true })).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.svc.declineLeader(who('admin'), JORDAN, {})).rejects.toMatchObject({ statusCode: 400 });
  });
  it('a decline survives a roster rebuild (same person id comes back in the next mirror)', async () => {
    const h = await setup13();
    await h.svc.declineLeader(who('admin'), JORDAN, { declined: true });
    await h.link.replaceMirror('roster', [
      { personId: u(201), firstName: 'Jordan', lastName: 'Codeman', gender: 'male', grade: 10, kind: 'leader' },
      { personId: u(202), firstName: 'Robin', lastName: 'Sample', gender: 'female', grade: 9, kind: 'leader' },
    ] as never, { takenAt: '2026-12-05T08:00:00.000Z', consoleId: u(601) });
    const out = await h.svc.leadersMissing(who('admin'));
    expect(out.rows).toEqual([]);
    expect(out.declined.map((r) => r.personId)).toEqual([JORDAN]);
  });
  it('a declined person who later gets a YS leader leaves the declined list too', async () => {
    const h = await setup13();
    await h.svc.declineLeader(who('admin'), JORDAN, { declined: true });
    await h.leaders.save({ id: u(302), fullName: 'Jordan Codeman', gender: 'male', grades: [10], active: true } as never);
    expect((await h.svc.leadersMissing(who('admin'))).declined).toEqual([]);
  });
  it('only admin: oversight, quad and leader get 403 and nothing is stored', async () => {
    const h = await setup13();
    for (const w of [who('oversight'), who('quad', 'g79'), who('leader')]) {
      await expect(h.svc.declineLeader(w, JORDAN, { declined: true })).rejects.toMatchObject({ statusCode: 403 });
    }
    expect((await h.svc.leadersMissing(who('admin'))).declined).toEqual([]);
  });
});

describe('leaders-missing: why each row reads as a leader (seen)', () => {
  const JORDAN = u(201);
  it('no grade, in Flows, in a Lifegroup as leader, latest pushed check-in, category; a declined row is only under declined', async () => {
    const h = await setup();
    await h.leaders.save({ id: u(301), fullName: 'Robin Sample', gender: 'female', grades: [9], active: true } as never);
    await h.link.replaceMirror('roster', [
      { personId: JORDAN, firstName: 'Jordan', lastName: 'Codeman', gender: 'male', grade: null, kind: 'leader', category: 'Visitor' },
      { personId: u(203), firstName: 'Sam', lastName: 'Dummyton', gender: 'male', grade: 11, kind: 'leader' },
    ] as never, { takenAt: '2026-12-05T08:00:00.000Z', consoleId: u(601) });
    await h.link.replaceMirror('flows', [{ rowId: u(711), flowId: u(712), flowName: 'Sample flow', stepId: u(713), stepName: 'Step', stepOrder: 1, personId: JORDAN,
      name: 'Jordan Codeman', due: null, assignedTo: 'x', grade: null, gender: 'male', mobile: null, mobileIsParent: false }] as never, { takenAt: '2026-12-05T08:00:00.000Z', consoleId: u(601) });
    await h.link.replaceMirror('groups', [{ groupId: u(701), name: 'Sample Group', grade: 9, gender: 'male', meets: 'Tue', thisWeek: 'none', lastReport: null, history: [],
      members: [{ personId: JORDAN, name: 'Jordan Codeman', leader: false }, { personId: JORDAN, name: 'Jordan Codeman', leader: true }] }] as never, { takenAt: '2026-12-05T08:00:00.000Z', consoleId: u(601) });
    const sv = (id: number, ymd: string) => ({ serviceTimeId: u(id), serviceId: u(id + 50), name: 'Youth', startsAt: `${ymd}T08:00:00.000Z`, ymd, rooms: [],
      checkedIn: [{ personId: JORDAN, roomId: u(1) }] });
    await h.link.replaceMirror('services', [sv(401, '2026-11-27'), sv(402, '2026-12-04')] as never, { takenAt: '2026-12-05T08:00:00.000Z', consoleId: u(601) });
    const out = await h.svc.leadersMissing(who('admin'));
    expect(out.rows.find((r) => r.personId === JORDAN)!.seen).toEqual({ noGrade: true, flow: true, group: 'leader', checkin: '2026-12-04', category: 'Visitor' });
    expect(out.rows.find((r) => r.personId === u(203))!.seen).toEqual({ noGrade: false, flow: false, group: null, checkin: null, category: null });
    await h.svc.declineLeader(who('admin'), JORDAN, { declined: true });
    const after = await h.svc.leadersMissing(who('admin'));
    expect(after.rows.map((r) => r.personId)).not.toContain(JORDAN);
    expect(after.declined.map((r) => r.personId)).toEqual([JORDAN]);
    expect(after.declined[0]!.seen.flow).toBe(true);
  });
});
