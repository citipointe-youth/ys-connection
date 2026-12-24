// Rev 36 (25 Dec 2026): grade and gender set in the app (POST /link/admin/profile). Server side.
import { describe, it, expect } from 'vitest';
import { makeLinkService } from '../services/link.service';
import { makeSyncService } from '../services/sync.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import {
  InMemorySettingsRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryUserRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository,
} from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { computeQuad } from '../core/types/enums';
import { LinkOpenDuplicate } from '../core/errors/link-errors';
import type { Actor } from '../core/entities/user';
import type { Capabilities } from '../core/link-types';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = new Date('2026-12-25T01:00:00.000Z');
const T0 = '2026-10-01T00:00:00.000Z';
const CONSOLE = u(601), ADMIN_ID = u(1);
const P1 = u(101), P2 = u(102), S1 = u(201), S2 = u(202);
const ADMIN = { id: ADMIN_ID, role: 'admin', displayName: 'admin', grade: null, quad: null, gender: null, leaderId: null } as Actor;
const CAPS: Capabilities = { checkIn: 'live', rosterRefresh: 'live', profileSet: 'live' };

async function setup(o: { linkRev?: number; modules?: object } = {}) {
  const now = () => NOW;
  const link = new InMemoryLinkRepository({ now });
  const settings = new InMemorySettingsRepository(), students = new InMemoryStudentRepository(), leaders = new InMemoryLeaderRepository();
  const users = new InMemoryUserRepository(), sessions = new InMemoryServiceSessionRepository(), attendance = new InMemoryServiceAttendanceRepository();
  for (const r of [settings, students, leaders, users, sessions, attendance]) await r.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules,
    checkin: 'on', busMinistry: false, ...o.modules } } } as never);
  await users.save({ id: ADMIN_ID, email: 'admin', displayName: 'admin', role: 'admin', status: 'active', createdAt: T0, updatedAt: T0 } as never);
  // P1 is matched to S1 (grade unknown in Elvanto); P2 has no YS student.
  await link.replaceMirror('roster', [
    { personId: P1, firstName: 'Sam', lastName: 'Sample', gender: 'female', grade: null, kind: 'student' },
    { personId: P2, firstName: 'Alex', lastName: 'Dummyton', gender: null, grade: 9, kind: 'student' },
  ], { takenAt: '2026-12-25T00:00:00.000Z', consoleId: CONSOLE });
  const student = (id: string, firstName: string) => students.save({ id, firstName, lastName: 'Sample', grade: 9, gender: 'female',
    quad: computeQuad(9, 'female'), createdAt: T0, updatedAt: T0 } as never);
  await student(S1, 'Sam'); await student(S2, 'Kit');
  await link.setMatches([{ personId: P1, studentId: S1, match: 'manual' }]);
  const svc = makeLinkService({ link, settings, students, leaders, users, serviceSessions: sessions, serviceAttendance: attendance,
    limiter: { isBlocked: () => false }, now });
  const sync = makeSyncService({ link, settings, students, users, now });
  const claim = async () => sync.claim({ contractVersion: 1, consoleId: CONSOLE, consoleLabel: 'PC', consoleVersion: '1', inWindow: false,
    pollSeconds: 10, leaseSeconds: 180, max: 20, capabilities: CAPS, linkRev: o.linkRev ?? 36 });
  await claim();
  const set = (body: object, actor = ADMIN) => svc.setProfile(actor, body);
  const rows = () => link.listActions({ types: ['profileSet'] });
  const stu = async (id = S1) => (await students.findById(id))!;
  return { link, svc, claim, set, rows, stu };
}

describe('rev 36 grade and gender', () => {
  it('a linked student: saved in YS (quad too) and queued for Elvanto', async () => {
    const h = await setup();
    const r = await h.set({ studentId: S1, field: 'grade', value: '11' });
    expect(r).toMatchObject({ ys: true, elvanto: 'queued' });
    expect(await h.stu()).toMatchObject({ grade: 11, quad: computeQuad(11, 'female') });
    expect(await h.link.getAction(r.id!)).toMatchObject({ type: 'profileSet', studentId: S1, personId: P1,
      payload: { personId: P1, field: 'grade', value: '11', seen: null } });
  });
  it('the same by the Elvanto person', async () => {
    const h = await setup();
    expect(await h.set({ personId: P1, field: 'gender', value: 'male' })).toMatchObject({ ys: true, elvanto: 'queued' });
    expect((await h.stu()).gender).toBe('male');
  });
  it('a student with no Elvanto link: YS only', async () => {
    const h = await setup();
    expect(await h.set({ studentId: S2, field: 'grade', value: '10' })).toEqual({ ys: true, elvanto: 'notLinked' });
    expect((await h.stu(S2)).grade).toBe(10);
    expect(await h.rows()).toEqual([]);
  });
  it('link off, or every link screen off, or an old church PC: YS only, and it says why', async () => {
    const off = { checkin: 'off', lifegroupReport: 'off', flows: 'off', newYouthForms: 'off' };
    for (const [o, why] of [[{ modules: { liveLink: false } }, 'off'], [{ modules: off }, 'off'], [{ linkRev: 35 }, 'needsUpdate']] as const) {
      const h = await setup(o);
      expect(await h.set({ studentId: S1, field: 'grade', value: '10' })).toEqual({ ys: true, elvanto: why });
      expect((await h.stu()).grade).toBe(10);
      expect(await h.rows()).toEqual([]);
      // Elvanto only and it cannot be sent: nothing is saved, so it is a refusal.
      await expect(h.set({ personId: P2, field: 'gender', value: 'male' })).rejects.toMatchObject({ statusCode: 409 });
    }
  });
  it('an Elvanto person with no YS student: queued only', async () => {
    const h = await setup();
    expect(await h.set({ personId: P2, field: 'gender', value: 'male' })).toMatchObject({ ys: false, elvanto: 'queued' });
  });
  it('refused: not the admin, a grade outside the ministry, a bad value, both ids or neither', async () => {
    const h = await setup();
    await expect(h.set({ studentId: S1, field: 'grade', value: '10' }, { ...ADMIN, role: 'oversight' } as Actor)).rejects.toMatchObject({ statusCode: 403 });
    for (const body of [{ studentId: S1, field: 'grade', value: '5' }, { personId: P2, field: 'grade', value: '6' },
      { studentId: S1, field: 'gender', value: 'other' }, { studentId: S1, personId: P1, field: 'grade', value: '10' },
      { field: 'grade', value: '10' }, { personId: u(999), field: 'grade', value: '10' }]) {
      await expect(h.set(body)).rejects.toMatchObject({ statusCode: expect.any(Number) });
    }
    expect((await h.stu()).grade).toBe(9);
    expect(await h.rows()).toEqual([]);
  });
  it('a second choice replaces the waiting one; while it is being sent the next is refused', async () => {
    const h = await setup();
    const a = await h.set({ studentId: S1, field: 'grade', value: '10' });
    const b = await h.set({ studentId: S1, field: 'grade', value: '11' });
    expect((await h.link.getAction(a.id!))!.status).toBe('cancelled');
    await h.claim();
    await expect(h.set({ studentId: S1, field: 'grade', value: '12' })).rejects.toMatchObject({ statusCode: 409, message: 'Still sending the last change.' });
    expect((await h.link.getAction(b.id!))!.status).toBe('claimed');
  });
  it('the last change leaving for Elvanto between the check and the queue: it says Elvanto did not get this one', async () => {
    const h = await setup();
    h.link.insertAction = async () => { throw new LinkOpenDuplicate(u(900)); };
    await expect(h.set({ studentId: S1, field: 'grade', value: '10' })).rejects.toMatchObject({ statusCode: 409,
      message: 'Saved in YS. Not sent to Elvanto: it is still getting the last change. Choose again soon.' });
  });
  it('an unsure one is settled as not saved, then the new one queues', async () => {
    const h = await setup();
    const a = await h.set({ studentId: S1, field: 'grade', value: '10' });
    await h.claim();
    await h.link.applyResults(CONSOLE, [{ id: a.id!, outcome: 'unclear', sentLogKey: 'k' }], NOW);
    expect(await h.set({ studentId: S1, field: 'grade', value: '11' })).toMatchObject({ elvanto: 'queued' });
    expect((await h.link.getAction(a.id!))!.status).not.toBe('unclear');
  });
  it("Elvanto holds another value: the admin reads its word, and Replace sends it back as seen", async () => {
    const h = await setup();
    const a = await h.set({ studentId: S1, field: 'grade', value: '10' });
    await h.claim();
    await h.link.applyResults(CONSOLE, [{ id: a.id!, outcome: 'refused', reason: 'value-differs', detail: 'Year 8' }], NOW);
    expect(await h.svc.listActions(ADMIN, { ids: a.id! })).toMatchObject([{ status: 'refused', reason: 'value-differs', detail: 'Year 8' }]);
    const b = await h.set({ studentId: S1, field: 'grade', value: '10', seen: 'Year 8' });
    expect((await h.link.getAction(b.id!))!.payload).toMatchObject({ seen: 'Year 8' });
  });
  it('Matching rows carry the gender', async () => {
    const h = await setup();
    expect((await h.svc.rosterForMatching(ADMIN, {})).rows.find((r) => r.personId === P2)).toMatchObject({ gender: null, grade: 9 });
  });
});
