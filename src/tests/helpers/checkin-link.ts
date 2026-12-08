// A small door world for the checkin.* tests: a link service on the in-memory repos, a Friday night (19:00 Brisbane),
// a roster of fictional people, a service tonight and one last week (with a check-in that must never reach the door login).
import { makeLinkService, LINK_RATE_MAX, LINK_RATE_WINDOW_MS, type LinkService } from '../../services/link.service';
import { InMemoryLinkRepository } from '../../repositories/in-memory/link.repository';
import { InMemorySettingsRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryUserRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository } from '../../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../../core/ministry-config';
import { RateLimiter } from '../../utils/rate-limiter';
import type { Actor } from '../../core/entities/user';
import type { Capabilities } from '../../core/link-types';

export const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const NOW = new Date('2026-10-16T09:00:00.000Z'); // Friday 19:00 Brisbane
export const TODAY = '2026-10-16';
export const LAST_WEEK = '2026-10-09';
const T0 = '2026-10-01T00:00:00.000Z';
export const ID = {
  admin: u(1), door: u(2), leader: u(3), quad: u(4),
  pAmy: u(101), pBen: u(102), pCody: u(103), pZara: u(104),
  stTonight: u(201), stLast: u(202), svTonight: u(211), svLast: u(212), room: u(221),
  sAmy: u(301), lCody: u(401),
};
export const DEV = { id: 'dev-1', label: 'iPhone' };
let idn = 9000;
export const nid = () => u(++idn);

export const actor = (id: string, role: string, o: Partial<Actor> = {}): Actor =>
  ({ id, role: role as Actor['role'], displayName: `${role} login`, grade: null, quad: null, gender: null, leaderId: null, ...o });
/** The door login as the adapter hands it to a service: displayName already carries the door name (CI-W1). */
export const door = (name = 'Jess T (check-in login)') => actor(ID.door, 'checkin', { displayName: name });

const CAPS: Capabilities = { checkIn: 'live', checkOut: 'live', submitReport: 'live', editReport: 'live', completeStep: 'live', firstTimerCheckIn: 'live' };
const person = (personId: string, firstName: string, lastName: string, gender: 'male' | 'female' | null, grade: number | null, kind: 'student' | 'leader' | 'other') =>
  ({ personId, firstName, lastName, gender, grade, kind });

export async function linkWorld() {
  const clock = { now: NOW };
  const link = new InMemoryLinkRepository({ now: () => clock.now });
  const settings = new InMemorySettingsRepository(), students = new InMemoryStudentRepository(), leaders = new InMemoryLeaderRepository();
  const users = new InMemoryUserRepository(), sessions = new InMemoryServiceSessionRepository(), attendance = new InMemoryServiceAttendanceRepository();
  for (const r of [settings, students, leaders, users, sessions, attendance]) await r.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS,
    modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, newYouthForms: 'on', checkin: 'on', lifegroupReport: 'on', flows: 'on' } } } as never);
  for (const [id, email, role] of [[ID.admin, 'admin', 'admin'], [ID.door, 'door', 'checkin'], [ID.leader, 'cody', 'leader'], [ID.quad, 'g79', 'quad']] as const) {
    await users.save({ id, email, displayName: `${email} name`, role, status: 'active', createdAt: T0, updatedAt: T0 } as never);
  }
  await students.save({ id: ID.sAmy, firstName: 'Amy', lastName: 'Sample', gender: 'female', grade: 9, quad: null, mobile: '0400000001', parentPhone: '0400000002',
    dateOfBirth: '2011-05-01', svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0, prevSvcAttended: 0, prevSvcTotal: 0,
    prevGrpAttended: 0, prevGrpTotal: 0, atRiskStatus: null, dataSource: null, createdAt: T0, updatedAt: T0 } as never);
  await leaders.save({ id: ID.lCody, fullName: 'Cody Codeman', gender: 'male', grades: [9, 10], active: true, createdByGrade: null, smsTemplate: null,
    createdAt: T0, updatedAt: T0 } as never);
  const meta = { takenAt: '2026-10-16T08:00:00.000Z', consoleId: u(601) };
  await link.replaceMirror('roster', [person(ID.pAmy, 'Amy', 'Sample', 'female', 9, 'student'), person(ID.pBen, 'Ben', 'Dummyton', 'male', 8, 'student'),
    person(ID.pZara, 'Zara', 'K', null, null, 'student'), person(ID.pCody, 'Cody', 'Codeman', 'male', null, 'leader')], meta);
  await link.setMatches([{ personId: ID.pAmy, studentId: ID.sAmy, match: 'auto' }]);
  await link.replaceMirror('services', [
    { serviceTimeId: ID.stTonight, serviceId: ID.svTonight, name: 'Youth', startsAt: '2026-10-16T08:30:00.000Z', ymd: TODAY,
      rooms: [{ id: ID.room, name: 'Youth Program' }], checkedIn: [] },
    { serviceTimeId: ID.stLast, serviceId: ID.svLast, name: 'Youth', startsAt: '2026-10-09T08:30:00.000Z', ymd: LAST_WEEK,
      rooms: [{ id: ID.room, name: 'Youth Program' }], checkedIn: [{ personId: ID.pBen, roomId: ID.room }] },
  ], meta);
  await link.claim({ console: { consoleId: u(601), label: 'Office PC', contractVersion: 1, consoleVersion: '1.0', inWindow: true, pollSeconds: 60,
    capabilities: CAPS, linkRev: 1 }, max: 0, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
  const svc: LinkService = makeLinkService({ link, settings, students, leaders, users, serviceSessions: sessions, serviceAttendance: attendance,
    limiter: new RateLimiter(LINK_RATE_MAX, LINK_RATE_WINDOW_MS), now: () => clock.now });
  return { svc, link, clock, settings, students, leaders, users };
}

export const checkInItem = (personId = ID.pAmy, serviceTimeId = ID.stTonight, serviceId = ID.svTonight) =>
  ({ kind: 'action', id: nid(), type: 'checkIn', payload: { serviceTimeId, serviceId, personId }, note: null, leaderId: null });
export const oneItem = async (s: LinkService, a: Actor, item: object) => (await s.batch(a, { device: DEV, items: [item] })).results[0]!;
