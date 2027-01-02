// Rev 38 (owner, 2 Jan 2027): an unclear save is re-checked by itself (reads only), and the admin's mark reaches the console for every type.
import { describe, it, expect } from 'vitest';
import { makeLinkService, LINK_RATE_MAX, LINK_RATE_WINDOW_MS, RECHECK_TEXT } from '../services/link.service';
import { makeSyncService } from '../services/sync.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { InMemorySettingsRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryUserRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository } from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { brisbaneElvanto } from './helpers/brisbane-elvanto';
import { RateLimiter } from '../utils/rate-limiter';
import type { Actor } from '../core/entities/user';
import type { ActionType } from '../core/link-types';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ADMIN = { id: u(1), role: 'admin', displayName: 'Admin', grade: null, quad: null, gender: null, leaderId: null } as Actor;
const CONSOLE = u(601), GROUP = u(701), MIN = 60_000;
const CAPS = { submitReport: 'live', checkIn: 'live', recheck: 'live', unclearMark: 'live' } as Record<string, string>;
const REPORT = { groupId: GROUP, date: '2026-10-16', didNotMeet: false, attendees: [], guests: 0, notesPrivate: false, serviceTimeId: null };

async function setup(o: { key?: string | null; type?: ActionType; payload?: Record<string, unknown> } = {}) {
  let t = Date.parse('2026-10-16T12:00:00.000Z');
  const now = () => new Date(t);
  const link = new InMemoryLinkRepository({ now });
  const settings = new InMemorySettingsRepository(), students = new InMemoryStudentRepository(), leaders = new InMemoryLeaderRepository();
  const users = new InMemoryUserRepository(), sessions = new InMemoryServiceSessionRepository(), attendance = new InMemoryServiceAttendanceRepository();
  for (const r of [settings, students, leaders, users, sessions, attendance]) await r.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, elvanto: brisbaneElvanto(),
    modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, lifegroupReport: 'on', checkin: 'on', intakeAdmin: 'on' } } } as never);
  await users.save({ id: ADMIN.id, email: 'admin', displayName: 'Admin', role: 'admin', status: 'active', createdAt: now().toISOString(), updatedAt: now().toISOString() } as never);
  const svc = makeLinkService({ link, settings, students, leaders, users, serviceSessions: sessions, serviceAttendance: attendance,
    limiter: new RateLimiter(LINK_RATE_MAX, LINK_RATE_WINDOW_MS), now });
  const sync = makeSyncService({ link, settings, students, users, now });
  const claim = (x: { consoleId?: string; linkRev?: number; inWindow?: boolean; max?: number; caps?: Record<string, string> } = {}) => sync.claim({ contractVersion: 1, consoleId: x.consoleId ?? CONSOLE, consoleLabel: 'PC',
    consoleVersion: '1', inWindow: x.inWindow ?? false, pollSeconds: 60, capabilities: x.caps ?? CAPS, max: x.max ?? 20, leaseSeconds: 300, linkRev: x.linkRev ?? 38 });
  const result = (results: object[]) => sync.result({ contractVersion: 1, consoleId: CONSOLE, results });
  const id = u(8001), type = o.type ?? 'submitReport';
  await link.insertAction({ id, type, payload: o.payload ?? REPORT, note: null, dedupeKey: 'k1', serviceDate: '2026-10-16', studentId: null, personId: null,
    createdBy: ADMIN.id, leaderId: null, leaderName: 'Dana Day' });
  await claim();
  if (o.key === null) { t += 70 * MIN; await claim({ consoleId: u(602) }); } // another PC took over: unclear (lease-lost), no key
  else await result([{ id, outcome: 'unclear', sentLogKey: o.key ?? `submitReport:lifegroup:${GROUP}` }]);
  const rechecks = () => link.listActions({ types: ['recheck'] });
  return { link, svc, claim, result, rechecks, id, pass: (min: number) => { t += min * MIN; } };
}

describe('an unclear save is looked at again by itself', () => {
  it('after about 10 min, once; then once more an hour later; never a third', async () => {
    const h = await setup();
    h.pass(6); await h.claim();
    expect(await h.rechecks()).toHaveLength(0);
    h.pass(6);
    const first = (await h.claim()).rows;
    expect(first.map((r) => r.type)).toEqual(['recheck']); // a read, never the save again
    expect(first[0]!.payload).toMatchObject({ ref: h.id, type: 'submitReport', payload: REPORT, sentLogKey: `submitReport:lifegroup:${GROUP}` });
    await h.result([{ id: first[0]!.id, outcome: 'refused', reason: 'console-cannot-read' }]);
    h.pass(20); expect((await h.claim()).rows).toEqual([]);
    h.pass(50);
    const second = (await h.claim()).rows;
    expect(second).toHaveLength(1);
    await h.result([{ id: second[0]!.id, outcome: 'refused', reason: 'console-cannot-read' }]);
    for (let i = 0; i < 4; i++) { h.pass(90); expect((await h.claim()).rows).toEqual([]); }
    expect((await h.link.getAction(h.id))!.status).toBe('unclear'); // still there for the admin
    expect(await h.rechecks()).toHaveLength(2);
  });
  it('the answer settles the card', async () => {
    const h = await setup();
    h.pass(11);
    const [r] = (await h.claim()).rows;
    await h.result([{ id: r!.id, outcome: 'already' }, { id: h.id, outcome: 'resolved', landed: true }]);
    expect((await h.link.getAction(h.id))!.status).toBe('sent');
    h.pass(90); expect((await h.claim()).rows).toEqual([]);
  });
  it('never from an older console, one with no recheck, a claim that leases nothing, or a report in the service window', async () => {
    for (const x of [{ linkRev: 37 }, { caps: { submitReport: 'live' } }, { max: 0 }, { inWindow: true }]) {
      const h = await setup();
      h.pass(11); await h.claim(x);
      expect(await h.rechecks(), JSON.stringify(x)).toHaveLength(0);
    }
  });
  it('a check-in is still looked at in the service window', async () => {
    const h = await setup({ type: 'checkIn', payload: { serviceTimeId: u(401), personId: u(101) }, key: `checkIn:service:${u(401)}:${u(101)}` });
    h.pass(11); await h.claim({ inWindow: true });
    expect(await h.rechecks()).toHaveLength(1);
  });
  it('a re-check the console put back for 10 min says so instead of spinning', async () => {
    const h = await setup();
    await h.claim();
    const { id } = await h.svc.recheckUnclear(ADMIN, h.id);
    await h.claim();
    await h.result([{ id, outcome: 'retry', reason: 'console-busy', retrySeconds: 600 }]);
    expect(await h.svc.recheckState(ADMIN, id)).toMatchObject({ state: 'unclear', text: RECHECK_TEXT.later });
  });
});

describe("the admin's mark clears the church PC's hold on a report", () => {
  const marks = async (h: Awaited<ReturnType<typeof setup>>) => (await h.link.listActions({ types: ['unclearMark'] })).map((r) => r.payload);
  it('rev 38: sent with the key; with none (cut off by a restart) by ref alone', async () => {
    const h = await setup();
    await h.claim();
    expect(await h.svc.resolveUnclear(ADMIN, h.id, { landed: false })).toMatchObject({ marked: true });
    expect(await marks(h)).toEqual([{ ref: h.id, landed: false, sentLogKey: `submitReport:lifegroup:${GROUP}`, push: null }]);
    const k = await setup({ key: null });
    await k.svc.resolveUnclear(ADMIN, k.id, { landed: true });
    expect(await marks(k)).toEqual([{ ref: k.id, landed: true, sentLogKey: null, push: null }]);
  });
  it('an older console is sent nothing', async () => {
    const h = await setup();
    await h.claim({ linkRev: 37 });
    expect(await h.svc.resolveUnclear(ADMIN, h.id, { landed: false })).toEqual({ ok: true, status: 'refused' });
    expect(await marks(h)).toEqual([]);
  });
});
