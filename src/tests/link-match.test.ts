// L2 T22 (IA-73, IA-77): Matching never drops a DNC flag. Fictional names only.
import { describe, it, expect } from 'vitest';
import { makeLinkService } from '../services/link.service';
import { makeDnc } from '../services/dnc';
import { rematchRoster } from '../services/sync.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import {
  InMemorySettingsRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryUserRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository,
} from '../repositories/in-memory';
import type { Actor } from '../core/entities/user';
import type { Student } from '../core/entities/student';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T0 = '2026-01-01T00:00:00.000Z';
const ADMIN = { id: 'u-admin', role: 'admin', displayName: 'Admin', grade: null, quad: null, gender: null, leaderId: null } as unknown as Actor;
const P_OLD = u(1), P_OK = u(2), P_UNK = u(3), P_DNC = u(4), P_OLD2 = u(5);
const stu = (id: string, firstName: string, lastName: string): Student => ({ id, firstName, lastName, gender: 'male', grade: 9, quad: 'g79',
  mobile: null, parentPhone: null, dateOfBirth: null, svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0,
  prevSvcAttended: 0, prevSvcTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0, atRiskStatus: 'regular', dataSource: null, createdAt: T0, updatedAt: T0 });
const row = (personId: string, firstName: string, lastName: string, consent: string) =>
  ({ personId, firstName, lastName, gender: 'male' as const, grade: 9, kind: 'student' as const, consent: consent as never });
const sS = u(11), sT = u(12), sU = u(13);
const MSG = 'This student was Do Not Contact on an older Elvanto profile. Set the flag on the new profile first.';

async function setup() {
  const link = new InMemoryLinkRepository();
  const settings = new InMemorySettingsRepository(); const students = new InMemoryStudentRepository();
  const deps = [settings, students, new InMemoryLeaderRepository(), new InMemoryUserRepository(), new InMemoryServiceSessionRepository(), new InMemoryServiceAttendanceRepository()] as const;
  for (const r of deps) await r.init();
  await students.save(stu(sS, 'Sam', 'Sample'));
  await students.save(stu(sT, 'Tom', 'Dummyton'));
  await students.save(stu(sU, 'Uma', 'Codeman'));
  const all = [row(P_OLD, 'Sam', 'Sample', 'contact'), row(P_OK, 'Samuel', 'Sample', 'ok'), row(P_UNK, 'Sammy', 'Sample', 'unknown'),
    row(P_DNC, 'Samson', 'Sample', 'all'), row(P_OLD2, 'Uma', 'Codeman', 'ok')];
  await link.replaceMirror('roster', all, { takenAt: '2026-12-01T00:00:00.000Z', consoleId: u(900) });
  await link.setMatches([{ personId: P_OLD, studentId: sS, match: 'manual' }, { personId: P_OLD2, studentId: sU, match: 'manual' }]);
  await link.replaceMirror('roster', all.filter((r) => r.personId !== P_OLD && r.personId !== P_OLD2), { takenAt: '2026-12-01T01:00:00.000Z', consoleId: u(900) });
  const svc = makeLinkService({ link, settings, students, leaders: deps[2], users: deps[3], serviceSessions: deps[4], serviceAttendance: deps[5],
    limiter: { isBlocked: () => false } });
  return { link, students, settings, svc };
}
const byId = async (h: Awaited<ReturnType<typeof setup>>, id: string) => (await h.link.roster()).find((r) => r.personId === id)!;

describe('L2 T22 IA-73: a DNC holder blocks a match to a non-DNC profile', () => {
  for (const [label, target] of [['ok', P_OK], ['unknown (F-15)', P_UNK]] as const) {
    it(`a match to a ${label} target is refused and nothing changes`, async () => {
      const h = await setup();
      await expect(h.svc.setMatch(ADMIN, target, { studentId: sS })).rejects.toMatchObject({ code: 'CONFLICT', message: MSG });
      expect(await byId(h, P_OLD)).toMatchObject({ studentId: sS, match: 'manual' });
      expect((await byId(h, target)).studentId ?? null).toBeNull();
    });
  }
  it('a match to a DNC target succeeds; the old holder is released as none', async () => {
    const h = await setup();
    expect(await h.svc.setMatch(ADMIN, P_DNC, { studentId: sS })).toEqual({ personId: P_DNC, studentId: sS, match: 'manual' });
    expect(await byId(h, P_OLD)).toMatchObject({ studentId: null, match: 'none' });
  });
});

const HOLD = 'This student is Do Not Contact through this Elvanto profile. Match the student to a profile with the flag set, or clear the flag in Elvanto, first.';
const dncOf = (h: Awaited<ReturnType<typeof setup>>, id: string) => makeDnc({ link: h.link, students: h.students, settings: h.settings }).contact(id);

describe('L2 fix L2D-1/L2D-2 (IA-77 refuse): a DNC row never lets go of its student by matching', () => {
  it('L2D-1: release of an inactive DNC holder is refused; a same-name unknown profile cannot take the student on rematch', async () => {
    const h = await setup();
    const live = [row(P_OK, 'Samuel', 'Sample', 'ok'), row(P_UNK, 'Sammy', 'Sample', 'unknown'), row(P_DNC, 'Samson', 'Sample', 'all'),
      row(u(6), 'Sam', 'Sample', 'unknown')];
    await h.link.replaceMirror('roster', live, { takenAt: '2026-12-01T02:00:00.000Z', consoleId: u(900) });
    await expect(h.svc.setMatch(ADMIN, P_OLD, { studentId: null })).rejects.toMatchObject({ code: 'CONFLICT', message: HOLD });
    await expect(h.svc.setMatch(ADMIN, P_OLD, { studentId: null, ignore: true })).rejects.toMatchObject({ code: 'CONFLICT', message: HOLD });
    await rematchRoster(h.link, h.students);
    expect(await byId(h, P_OLD)).toMatchObject({ studentId: sS });
    expect((await dncOf(h, sS)).state).toBe('dnc');
  });
  it('L2D-2: a differing-name manual DNC match: release, ignore and move are refused; the student stays dnc', async () => {
    const h = await setup();
    await h.svc.setMatch(ADMIN, P_DNC, { studentId: sT }); // Samson Sample -> Tom Dummyton: the name key misses
    await expect(h.svc.setMatch(ADMIN, P_DNC, { studentId: null })).rejects.toMatchObject({ code: 'CONFLICT', message: HOLD });
    await expect(h.svc.setMatch(ADMIN, P_DNC, { studentId: null, ignore: true })).rejects.toMatchObject({ code: 'CONFLICT', message: HOLD });
    await expect(h.svc.setMatch(ADMIN, P_DNC, { studentId: sS })).rejects.toMatchObject({ code: 'CONFLICT', message: HOLD });
    expect(await byId(h, P_DNC)).toMatchObject({ studentId: sT, match: 'manual' });
    expect(await byId(h, P_OLD)).toMatchObject({ studentId: sS, match: 'manual' });
    expect((await dncOf(h, sT)).state).toBe('dnc');
  });
  it('a release of an active row, or of an inactive non-DNC row, stays none; a DNC row with no student may be ignored', async () => {
    const h = await setup();
    await h.svc.setMatch(ADMIN, P_OK, { studentId: sT });
    expect(await h.svc.setMatch(ADMIN, P_OK, { studentId: null })).toMatchObject({ match: 'none' });
    expect(await h.svc.setMatch(ADMIN, P_OLD2, { studentId: null })).toMatchObject({ match: 'none' });
    expect(await h.svc.setMatch(ADMIN, P_DNC, { studentId: null, ignore: true })).toMatchObject({ match: 'ignored' });
  });
  it('L2 fix residual: an unmatched DNC row with a namesake student cannot be ignored, so a same-name profile never takes the student', async () => {
    const h = await setup();
    const P_GONE = u(7), P_NEW = u(8);
    const base = [row(P_OK, 'Samuel', 'Sample', 'ok'), row(P_UNK, 'Sammy', 'Sample', 'unknown'), row(P_DNC, 'Samson', 'Sample', 'all')];
    await h.link.replaceMirror('roster', [...base, row(P_GONE, 'Tom', 'Dummyton', 'contact')], { takenAt: '2026-12-01T02:00:00.000Z', consoleId: u(900) });
    await h.link.replaceMirror('roster', base, { takenAt: '2026-12-01T03:00:00.000Z', consoleId: u(900) }); // P_GONE inactive, unmatched
    expect((await dncOf(h, sT)).state).toBe('dnc'); // by name
    await expect(h.svc.setMatch(ADMIN, P_GONE, { studentId: null, ignore: true })).rejects.toMatchObject({ code: 'CONFLICT' });
    await h.link.replaceMirror('roster', [...base, row(P_NEW, 'Tom', 'Dummyton', 'unknown')], { takenAt: '2026-12-01T04:00:00.000Z', consoleId: u(900) });
    await rematchRoster(h.link, h.students);
    expect((await byId(h, P_NEW)).studentId ?? null).toBeNull();
    expect((await dncOf(h, sT)).state).toBe('dnc');
  });
  it('L2 fix residual (a): an unmatched DNC row may be matched only to a namesake student, never to another one', async () => {
    const h = await setup();
    const P_GONE = u(7);
    const base = [row(P_OK, 'Samuel', 'Sample', 'ok'), row(P_UNK, 'Sammy', 'Sample', 'unknown'), row(P_DNC, 'Samson', 'Sample', 'all')];
    await h.link.replaceMirror('roster', [...base, row(P_GONE, 'Tom', 'Dummyton', 'contact')], { takenAt: '2026-12-01T02:00:00.000Z', consoleId: u(900) });
    await h.link.replaceMirror('roster', base, { takenAt: '2026-12-01T03:00:00.000Z', consoleId: u(900) });
    await expect(h.svc.setMatch(ADMIN, P_GONE, { studentId: sU })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await dncOf(h, sT)).state).toBe('dnc');
    expect(await h.svc.setMatch(ADMIN, P_GONE, { studentId: sT })).toMatchObject({ studentId: sT, match: 'manual' });
  });
  it('L2 fix guard-bypass: ignore plus a namesake studentId is a bad request, and the row stays unmatched', async () => {
    const h = await setup();
    const P_GONE = u(7);
    const base = [row(P_OK, 'Samuel', 'Sample', 'ok')];
    await h.link.replaceMirror('roster', [...base, row(P_GONE, 'Tom', 'Dummyton', 'contact')], { takenAt: '2026-12-01T02:00:00.000Z', consoleId: u(900) });
    await h.link.replaceMirror('roster', base, { takenAt: '2026-12-01T03:00:00.000Z', consoleId: u(900) });
    await expect(h.svc.setMatch(ADMIN, P_GONE, { studentId: sT, ignore: true })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect((await byId(h, P_GONE)).match).not.toBe('ignored');
  });
  it('L2 fix residual (b): the namesake check uses autoMatch\'s key (hyphen, apostrophe, diacritic) and skips graduated students', async () => {
    const h = await setup();
    const sZ = u(14), sG = u(15), P_Z = u(7), P_G = u(8);
    await h.students.save(stu(sZ, 'Zoe', "O'Sample-Codeman"));
    await h.students.save(stu(sG, 'Gus', 'Dummyton')); await h.students.setGraduated(sG, T0);
    const base = [row(P_OK, 'Samuel', 'Sample', 'ok')];
    await h.link.replaceMirror('roster', [...base, row(P_Z, 'Zoë', 'OSample Codeman', 'contact'), row(P_G, 'Gus', 'Dummyton', 'contact')], { takenAt: '2026-12-01T02:00:00.000Z', consoleId: u(900) });
    await h.link.replaceMirror('roster', base, { takenAt: '2026-12-01T03:00:00.000Z', consoleId: u(900) });
    await expect(h.svc.setMatch(ADMIN, P_Z, { studentId: null, ignore: true })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await h.svc.setMatch(ADMIN, P_G, { studentId: null, ignore: true })).toMatchObject({ match: 'ignored' });
  });
});
