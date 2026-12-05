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

describe('L2 T22 IA-77: releasing an inactive DNC row keeps the student DNC', () => {
  it('stores ignored; after rematchRoster it is still unmatched and the student reads dnc by name', async () => {
    const h = await setup();
    expect(await h.svc.setMatch(ADMIN, P_OLD, { studentId: null })).toMatchObject({ studentId: null, match: 'ignored' });
    await rematchRoster(h.link, h.students);
    expect(await byId(h, P_OLD)).toMatchObject({ studentId: null, match: 'ignored' });
    const c = await makeDnc({ link: h.link, students: h.students, settings: h.settings }).contact(sS);
    expect([c.state, c.byName]).toEqual(['dnc', true]);
  });
  it('a release of an active row, or of an inactive non-DNC row, stays none', async () => {
    const h = await setup();
    await h.svc.setMatch(ADMIN, P_OK, { studentId: sT });
    expect(await h.svc.setMatch(ADMIN, P_OK, { studentId: null })).toMatchObject({ match: 'none' });
    expect(await h.svc.setMatch(ADMIN, P_OLD2, { studentId: null })).toMatchObject({ match: 'none' });
  });
});
