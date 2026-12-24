// Rev 36 (25 Dec 2026): Matching's "Refresh from Elvanto" (type rosterRefresh + push kind rosterRows). Server side.
import { describe, it, expect } from 'vitest';
import { makeLinkService } from '../services/link.service';
import { makeSyncService } from '../services/sync.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import {
  InMemorySettingsRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryUserRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository,
} from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import type { Actor } from '../core/entities/user';
import type { Capabilities } from '../core/link-types';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = new Date('2026-12-25T01:00:00.000Z');
const T0 = '2026-10-01T00:00:00.000Z';
const CONSOLE = u(601), OTHER = u(602), ADMIN_ID = u(1);
const P1 = u(101), P2 = u(102), P3 = u(103);
const ADMIN = { id: ADMIN_ID, role: 'admin', displayName: 'admin', grade: null, quad: null, gender: null, leaderId: null } as Actor;
const OVERSIGHT = { ...ADMIN, id: u(2), role: 'oversight' } as Actor;
const CAPS: Capabilities = { checkIn: 'live', completeStep: 'live', rosterRefresh: 'live', profileSet: 'live' };
const row = (personId: string, o: object = {}) => ({ personId, firstName: 'Sam', lastName: `Sample${personId.slice(-1)}`,
  gender: 'female' as const, grade: 9, kind: 'student' as const, ...o });
let idn = 9500;
const nid = () => u(++idn);

async function setup(o: { linkRev?: number; caps?: Capabilities; off?: boolean; roster?: ReturnType<typeof row>[] } = {}) {
  const now = () => NOW;
  const link = new InMemoryLinkRepository({ now });
  const settings = new InMemorySettingsRepository(), students = new InMemoryStudentRepository(), leaders = new InMemoryLeaderRepository();
  const users = new InMemoryUserRepository(), sessions = new InMemoryServiceSessionRepository(), attendance = new InMemoryServiceAttendanceRepository();
  for (const r of [settings, students, leaders, users, sessions, attendance]) await r.init();
  const mode = o.off ? 'off' : 'on';
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules,
    checkin: mode, lifegroupReport: mode, flows: mode, newYouthForms: mode, intakeAdmin: 'off', busMinistry: false } } } as never);
  await users.save({ id: ADMIN_ID, email: 'admin', displayName: 'admin', role: 'admin', status: 'active', createdAt: T0, updatedAt: T0 } as never);
  await link.replaceMirror('roster', o.roster ?? [row(P1), row(P2)], { takenAt: '2026-12-25T00:00:00.000Z', consoleId: CONSOLE });
  const svc = makeLinkService({ link, settings, students, leaders, users, serviceSessions: sessions, serviceAttendance: attendance,
    limiter: { isBlocked: () => false }, now });
  const sync = makeSyncService({ link, settings, students, users, now });
  const claim = async (max = 20, consoleId = CONSOLE, caps = o.caps ?? CAPS, linkRev = o.linkRev ?? 36) =>
    sync.claim({ contractVersion: 1, consoleId, consoleLabel: 'PC', consoleVersion: '1', inWindow: false, pollSeconds: 10,
      leaseSeconds: 180, max, capabilities: caps, linkRev });
  await claim(0);
  const push = (requestId: string, rows: unknown[] = [], gone: string[] = [], consoleId = CONSOLE) =>
    sync.push('rosterRows', { contractVersion: 1, consoleId, takenAt: NOW.toISOString(), requestId, rows, gone });
  const student = async (id: string, firstName: string, lastName: string, o2: object = {}) => students.save({ id, firstName, lastName,
    grade: 9, gender: 'female', quad: null, createdAt: T0, updatedAt: T0, ...o2 } as never);
  /** Queue a refresh and have the console claim it. */
  const claimed = async (ids: string[]) => { const { id } = await svc.refreshRoster(ADMIN, { personIds: ids }); await claim(); return id; };
  const person = async (id: string) => (await link.roster()).find((r) => r.personId === id)!;
  return { link, svc, sync, claim, push, students, student, claimed, person };
}

describe('rev 36 Matching refresh: queue', () => {
  it('the admin queues it: its own id is the ref', async () => {
    const h = await setup();
    const { id } = await h.svc.refreshRoster(ADMIN, { personIds: [P1, P2] });
    expect(await h.link.getAction(id)).toMatchObject({ type: 'rosterRefresh', status: 'pending', payload: { ref: id, personIds: [P1, P2] } });
  });
  it('not the admin: 403; an id that is not on the roster, none, or 26: 400', async () => {
    const h = await setup();
    await expect(h.svc.refreshRoster(OVERSIGHT, { personIds: [P1] })).rejects.toMatchObject({ statusCode: 403 });
    for (const personIds of [[P3], [], Array.from({ length: 26 }, () => P1)]) {
      await expect(h.svc.refreshRoster(ADMIN, { personIds })).rejects.toMatchObject({ statusCode: 400 });
    }
  });
  it('the same people asked again while waiting are one request; over 100 people waiting is refused', async () => {
    const ids = Array.from({ length: 125 }, (_, i) => u(1000 + i));
    const h = await setup({ roster: ids.map((i) => row(i)) });
    const ask = (from: number) => h.svc.refreshRoster(ADMIN, { personIds: ids.slice(from, from + 25) });
    const a = await ask(0);
    expect(await h.svc.refreshRoster(ADMIN, { personIds: ids.slice(0, 25).reverse() })).toEqual(a);
    for (const n of [25, 50, 75]) await ask(n);
    await expect(ask(100)).rejects.toMatchObject({ statusCode: 409 });
    expect(await h.link.listActions({ types: ['rosterRefresh'] })).toHaveLength(4);
  });
  it('refused while the church PC is rev 35, or does not list it', async () => {
    for (const o of [{ linkRev: 35 }, { caps: { checkIn: 'live' } as Capabilities }]) {
      const h = await setup(o);
      await expect(h.svc.refreshRoster(ADMIN, { personIds: [P1] })).rejects.toMatchObject({ code: 'LINK_UNAVAILABLE' });
    }
  });
  it('a phone batch refuses both rev 36 types', async () => {
    const h = await setup();
    for (const [type, payload] of [['rosterRefresh', { ref: nid(), personIds: [P1] }], ['profileSet', { personId: P1, field: 'grade', value: '9', seen: null }]] as const) {
      const r = (await h.svc.batch(ADMIN, { device: { id: 'd', label: 'p' }, sentAt: NOW.toISOString(),
        items: [{ kind: 'action', id: nid(), type, payload, note: null, leaderId: null }] })).results[0]!;
      expect(r).toMatchObject({ outcome: 'refused', message: expect.stringMatching(/admin/i) });
    }
  });
  it('is claimed with every link screen off (Matching works then); profileSet is not', async () => {
    const h = await setup({ off: true });
    const { id } = await h.svc.refreshRoster(ADMIN, { personIds: [P1] });
    await h.link.insertAction({ id: nid(), type: 'profileSet', payload: { personId: P1, field: 'grade', value: '9', seen: null }, note: null,
      dedupeKey: 'x', serviceDate: '2026-12-25', studentId: null, personId: P1, createdBy: ADMIN_ID, leaderId: null, leaderName: 'admin' });
    expect((await h.claim()).rows.map((r) => r.id)).toEqual([id]);
  });
});

describe("rev 36 Matching refresh: the console's answer", () => {
  it('only the claimed row, its own console and its own people', async () => {
    const h = await setup();
    const { id } = await h.svc.refreshRoster(ADMIN, { personIds: [P1] });
    expect(await h.push(id, [row(P1, { firstName: 'Alex' })])).toEqual({ applied: false }); // not claimed yet
    await h.claim();
    expect(await h.push(id, [row(P1, { firstName: 'Alex' })], [], OTHER)).toEqual({ applied: false });
    expect(await h.push(nid(), [row(P1, { firstName: 'Alex' })])).toEqual({ applied: false });
    expect(await h.push(id, [row(P2, { firstName: 'Alex' })])).toEqual({ applied: false });
    expect(await h.push(id, [], [P2])).toEqual({ applied: false });
    expect((await h.person(P1)).firstName).toBe('Sam');
    expect(await h.push(id, [row(P1, { firstName: 'Alex' })])).toEqual({ applied: true, rows: 1 });
    expect((await h.person(P1)).firstName).toBe('Alex');
  });
  it('a profileSet row may push its own person only', async () => {
    const h = await setup();
    const id = nid();
    await h.link.insertAction({ id, type: 'profileSet', payload: { personId: P1, field: 'grade', value: '10', seen: null }, note: null,
      dedupeKey: 'y', serviceDate: '2026-12-25', studentId: null, personId: P1, createdBy: ADMIN_ID, leaderId: null, leaderName: 'admin' });
    await h.claim();
    expect(await h.push(id, [row(P2, { grade: 10 })])).toEqual({ applied: false });
    expect(await h.push(id, [row(P1, { grade: 10 })])).toEqual({ applied: true, rows: 1 });
  });
  it('merges: others stay active; gone turns inactive and keeps its consent', async () => {
    const h = await setup({ roster: [row(P1, { consent: 'contact' }), row(P2), row(P3)] });
    const id = await h.claimed([P1, P2]);
    await h.push(id, [row(P2)], [P1]);
    expect(await h.person(P1)).toMatchObject({ active: false, consent: 'contact' });
    expect(await h.person(P3)).toMatchObject({ active: true });
  });
  it('a new do not contact lands with its date and refuses the waiting contact row', async () => {
    const h = await setup();
    await h.link.replaceMirror('flows', [{ rowId: u(801), flowId: u(802), flowName: 'Follow up', stepId: u(803), stepName: 'Call', stepOrder: 0,
      personId: P1, name: 'Sam Sample1', due: null, assignedTo: '' }], { takenAt: '2026-12-25T00:00:00.000Z', consoleId: CONSOLE });
    const id = await h.claimed([P1]);
    const waiting = nid();
    await h.link.insertAction({ id: waiting, type: 'completeStep', payload: { rowId: u(801), flowId: u(802), stepId: u(803), personId: P1 }, note: null,
      dedupeKey: 'z', serviceDate: '2026-12-25', studentId: null, personId: P1, createdBy: ADMIN_ID, leaderId: null, leaderName: 'admin' });
    await h.push(id, [row(P1, { consent: 'all' })]);
    expect(await h.person(P1)).toMatchObject({ consent: 'all', dncSince: NOW.toISOString() });
    expect(await h.link.getAction(waiting)).toMatchObject({ status: 'cancelled' });
  });
  it('a refresh never clears do not contact on unknown, or on no answer', async () => {
    const h = await setup({ roster: [row(P1, { consent: 'contact' }), row(P2, { consent: 'all' })] });
    const id = await h.claimed([P1, P2]);
    await h.push(id, [row(P1, { consent: 'unknown' }), row(P2)]);
    expect((await h.person(P1)).consent).toBe('contact');
    expect((await h.person(P2)).consent).toBe('all');
  });
  it('more than five lifts in one push keep their flags', async () => {
    const ids = Array.from({ length: 6 }, (_, i) => u(110 + i));
    const h = await setup({ roster: ids.map((i) => row(i, { consent: 'all' })) });
    const id = await h.claimed(ids);
    await h.push(id, ids.map((i) => row(i, { consent: 'ok' })));
    expect((await h.link.roster()).map((r) => r.consent)).toEqual(Array(6).fill('all'));
  });
  it('no grade key keeps the grade; a blank over Year 12 keeps 12 so the next full roster still graduates', async () => {
    const h = await setup({ roster: [row(P1), row(P2, { grade: 12 })] });
    await h.student(u(201), 'Sam', 'Sample2', { grade: 12 });
    await h.link.setMatches([{ personId: P2, studentId: u(201), match: 'manual' }]);
    const id = await h.claimed([P1, P2]);
    const { grade: _g, ...noKey } = row(P1);
    await h.push(id, [noKey, row(P2, { grade: null })]);
    expect((await h.person(P1)).grade).toBe(9);
    expect((await h.person(P2)).grade).toBe(12);
    expect((await h.students.findById(u(201)))?.grade).toBe(12);
    await h.sync.push('roster', { contractVersion: 1, consoleId: CONSOLE, takenAt: '2026-12-25T01:00:30.000Z',
      rows: [row(P1), row(P2, { grade: null })] });
    expect((await h.students.findById(u(201)))?.graduatedAt).toBeTruthy();
  });
  it('a corrected name pairs by itself; a new gender makes Create possible', async () => {
    const h = await setup({ roster: [row(P1, { firstName: 'Smm' }), { ...row(P2), gender: null } as never] });
    await h.student(u(202), 'Sam', 'Sample1');
    const create = async () => (await h.svc.rosterForMatching(ADMIN, {})).rows.find((r) => r.personId === P2)!.create;
    expect(await create()).toBeFalsy();
    const id = await h.claimed([P1, P2]);
    await h.push(id, [row(P1), row(P2)]);
    expect(await h.person(P1)).toMatchObject({ match: 'auto', studentId: u(202) });
    expect(await create()).toBe(true);
  });
  it('no phone number reaches the Matching reply', async () => {
    const h = await setup({ roster: [row(P1, { consent: 'all' })] });
    await h.student(u(203), 'Kit', 'Sample1', { mobile: '0400 111 222', parentPhone: '0400 333 444' });
    const id = await h.claimed([P1]);
    await h.push(id, [row(P1, { consent: 'all' })]);
    const reply = JSON.stringify(await h.svc.rosterForMatching(ADMIN, {}));
    expect(reply).toContain('Kit Sample1'); // the candidate is there
    expect(reply).not.toMatch(/0400|mobile|phone/i);
  });
  it('a lease lost to another console is not asked about as unclear; its own ids still read it', async () => {
    const h = await setup();
    const id = await h.claimed([P1]);
    await h.link.applyResults(CONSOLE, [{ id, outcome: 'unclear', sentLogKey: 'rr' }], NOW);
    expect(await h.svc.listActions(ADMIN, { status: 'unclear' })).toEqual([]);
    expect(await h.svc.listActions(ADMIN, { ids: id })).toMatchObject([{ id, status: 'unclear' }]);
  });
});
