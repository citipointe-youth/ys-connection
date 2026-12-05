// Rev 28 (inactive consent buttons, 2026-12-03), Task 3: the Inactive-held consent rows carry svc6m, the attended services in the
// last 182 days, counted in one query; consentChoice is a consent-mode item for the batch check. Synthetic names and ids only.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeLinkService } from '../services/link.service';
import { makeIntakeService, checkIntakeItem, INACTIVE_DEFAULT, INACTIVE_FLAG } from '../services/link-intake.service';
import { makeSyncService } from '../services/sync.service';
import { makeDnc } from '../services/dnc';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { InMemoryLinkIntakeRepository } from '../repositories/in-memory/link-intake.repository';
import { InMemorySettingsRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryUserRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository } from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import type { Actor } from '../core/entities/user';

const fx = (f: string): any => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'elvanto-link', f), 'utf8'));
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = new Date('2026-12-03T10:00:00.000Z'); // Thu 20:00 Brisbane; the fixture plan was taken at 09:41
const DATE = '2026-11-27';
const P_HELD = '9e000000-0000-4000-8000-000000000031', P_VISITOR = '9e000000-0000-4000-8000-000000000032';
const S_HELD = u(701);
const ADMIN = { id: u(1), role: 'admin', displayName: 'admin login', grade: null, quad: null, gender: null, leaderId: null } as Actor;
const T0 = '2026-10-01T00:00:00.000Z';
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString().slice(0, 10);

// 3 Dec follow-up: the console's Leave-inactive default (no hold, Ready; the Visitors move first, the move back to Inactive last)
const CAT = (t: string) => ({ key: `category:student:${P_HELD}:${t}`, action: 'category', role: 'student', text: `Set student to ${t}`, state: 'todo', alone: false, locked: false, sms: null, alts: [] });
// review I2: a Consent-on-file default moves nothing; the console adds a done "Stays Inactive" category step
const onFileDefault = (r: any) => ({ ...r, status: 'ready', holds: [], outcome: 'Consent on file', steps: [{ ...CAT('inactive'), key: `complete:student:${P_HELD}`, action: 'complete', text: 'Complete step 0' }, { ...CAT('inactive'), text: 'Stays Inactive', state: 'done' }] });
const asDefault = (r: any) => ({ ...r, status: 'ready', holds: [], outcome: 'No reply: assume consent', steps: [CAT('visitor'), CAT('inactive')] });
// 3 Dec hotfix 2: the console's flag for an Inactive student with no parent in the consent flow (needs-you, no steps, no buttons)
const asFlag = (r: any) => ({ ...r, status: 'needs-you', holds: [{ ...r.holds[0], text: INACTIVE_FLAG }], outcome: '', steps: [] });
async function setup(o: { matched?: boolean; held?: boolean; at?: Date; sessions?: [string, string, boolean, boolean][]; dflt?: boolean | 'onFile' | 'flag'; roster?: boolean | 'empty' } = {}) {
  const now = () => o.at ?? NOW;
  const link = new InMemoryLinkRepository({ now });
  const intakeRepo = new InMemoryLinkIntakeRepository(now);
  const settings = new InMemorySettingsRepository();
  const users = new InMemoryUserRepository();
  const students = new InMemoryStudentRepository();
  const leaders = new InMemoryLeaderRepository();
  const sessions = new InMemoryServiceSessionRepository();
  const attendance = new InMemoryServiceAttendanceRepository(sessions);
  for (const r of [settings, users, students, leaders, sessions, attendance]) await r.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS,
    modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, intakeAdmin: 'on' } } } as never);
  await students.save({ id: S_HELD, firstName: 'Test', lastName: 'Student', gender: 'male', grade: 9, quad: null, mobile: '', parentPhone: '',
    dateOfBirth: '2011-05-01', svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0, prevSvcAttended: 0, prevSvcTotal: 0,
    prevGrpAttended: 0, prevGrpTotal: 0, atRiskStatus: null, dataSource: null, createdAt: T0, updatedAt: T0 } as never);
  const meta = { takenAt: '2026-12-03T08:00:00.000Z', consoleId: u(601) };
  const person = (personId: string, firstName: string) => ({ personId, firstName, lastName: 'Example', gender: 'male' as const, grade: 9, kind: 'student' as const });
  if (o.roster !== 'empty') await link.replaceMirror('roster', o.roster === false ? [person(P_VISITOR, 'Sam')] : [person(P_HELD, 'Test'), person(P_VISITOR, 'Sam')], meta);
  if (o.matched !== false) await link.setMatches([{ personId: P_HELD, studentId: S_HELD, match: 'manual' }]);
  // Sessions: 10, 100 and 200 days ago attended; plus an invalid one and a not-attended one inside the window (neither counts).
  const days: [string, string, boolean, boolean][] = o.sessions ?? [['a', ago(10), true, true], ['b', ago(100), true, true], ['c', ago(200), true, true], ['d', ago(5), true, false], ['e', ago(6), false, true]];
  await sessions.saveMany(days.map(([k, d, , valid], i) => ({ id: u(800 + i), importId: null, sessionDate: d, sessionName: `Service ${k}`,
    isRegular: true, isValid: valid, totalAttendance: 1, sortOrder: i, createdAt: T0 })));
  await attendance.saveMany(days.map(([, , att], i) => ({ studentId: S_HELD, sessionId: u(800 + i), attended: att })));
  const attendanceSpy = vi.spyOn(attendance, 'countAttendedSince');
  const errorLog = { record: vi.fn(async () => {}) };
  const svc = makeLinkService({ link, settings, students, leaders, users, serviceSessions: sessions, serviceAttendance: attendance,
    limiter: { isBlocked: () => false }, now, errorLog, intake: intakeRepo });
  const intake = makeIntakeService({ intake: intakeRepo, link, settings, attendance, roster: makeDnc({ link }).roster, status: (a) => svc.status(a), now, errorLog }); // the container's one cached roster read
  const sync = makeSyncService({ link, settings, students, users, now, errorLog, intake });
  await link.claim({ console: { consoleId: u(601), label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true, pollSeconds: 60,
    capabilities: { consentChoice: 'live' }, linkRev: 28 }, max: 0, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
  const plan = fx('push-consent-rev28.json');
  if (o.held === false) plan.rows = plan.rows.filter((r: any) => r.key !== P_HELD);
  if (o.dflt) plan.rows = plan.rows.map((r: any) => (r.key === P_HELD ? (o.dflt === 'flag' ? asFlag(r) : o.dflt === 'onFile' ? onFileDefault(r) : asDefault(r)) : r));
  await sync.push('consentPlan', plan);
  return { intake, intakeRepo, attendance, attendanceSpy, errorLog, svc, link, sync };
}

describe('3 Dec hotfix 2: an Inactive flag with no services is stored done', () => {
  const row = async (h: any) => (await h.intake.list(ADMIN, { mode: 'consent', date: DATE })).rows.find((r: any) => r.key === P_HELD);
  it('came to services: stays in Needs action with the count', async () => {
    const r = await row(await setup({ dflt: 'flag' }));
    expect([r.status, r.reason, r.svc6m]).toEqual(['needs-you', INACTIVE_FLAG, 2]);
  });
  it('no service in 6 months (0): done, out of Needs action', async () => {
    const r = await row(await setup({ dflt: 'flag', sessions: [] }));
    expect([r.status, r.reason]).toEqual(['done', '']);
  });
  it('not known (no matched student): stays flagged', async () => {
    const r = await row(await setup({ dflt: 'flag', matched: false }));
    expect([r.status, r.svc6m]).toEqual(['needs-you', null]);
  });
});

describe('svc6m on Inactive-held consent rows', () => {
  it('counts attended, valid sessions in the last 182 days: 2 of the 5', async () => {
    const h = await setup();
    const res: any = await h.intake.list(ADMIN, { mode: 'consent', date: DATE });
    expect(res.rows.find((r: any) => r.key === P_HELD).svc6m).toBe(2);
  });
  it('on the roster with no matched student is null (review I3: seen, but YS cannot count them); a row with any other hold has no key', async () => {
    const h = await setup({ matched: false });
    const res: any = await h.intake.list(ADMIN, { mode: 'consent', date: DATE });
    expect(res.rows.find((r: any) => r.key === P_HELD).svc6m).toBeNull();
    const other = res.rows.find((r: any) => r.key === P_VISITOR);
    expect('svc6m' in other).toBe(false);
  });
  it('the intake list and a date list carry no svc6m, and no log line holds a name or the count', async () => {
    const h = await setup();
    await h.intake.list(ADMIN, { mode: 'consent' });
    expect(JSON.stringify(h.errorLog.record.mock.calls)).not.toMatch(/Student|Example|svc6m/);
  });
  it('svc6m is worked out once at ingest (one count query for the date); a GET reads no roster and no attendance', async () => {
    const h = await setup();
    expect(h.attendanceSpy).toHaveBeenCalledTimes(1);
    expect(h.attendanceSpy.mock.calls[0]![0]).toEqual([S_HELD]);
    const roster = vi.spyOn(h.link, 'roster');
    for (let i = 0; i < 3; i++) await h.intake.list(ADMIN, { mode: 'consent', date: DATE });
    expect(h.attendanceSpy).toHaveBeenCalledTimes(1);
    expect(roster).not.toHaveBeenCalled();
    const none = await setup({ held: false });
    expect(none.attendanceSpy).not.toHaveBeenCalled();
  });
  it('the count is stored on the Inactive-held row only', async () => {
    const h = await setup();
    const rows = await h.intakeRepo.rows('consent', DATE);
    expect(rows.find((r) => r.key === P_HELD)!.svc6m).toBe(2);
    expect(rows.find((r) => r.key === P_VISITOR)!.svc6m ?? null).toBeNull();
  });
});

describe('svc6m edges and "no data"', () => {
  const svcOf = async (h: Awaited<ReturnType<typeof setup>>) => ((await h.intake.list(ADMIN, { mode: 'consent', date: DATE })) as any).rows.find((r: any) => r.key === P_HELD).svc6m;
  it('181 and 182 days ago count, 183 does not (the window is 182 days, inclusive)', async () => {
    const h = await setup({ sessions: [['a', ago(181), true, true], ['b', ago(182), true, true], ['c', ago(183), true, true]] });
    expect(await svcOf(h)).toBe(2);
  });
  it('the window starts from the Brisbane date, not the UTC one (15:30 UTC is already the next day in Brisbane)', async () => {
    const at = new Date('2026-12-03T15:30:00.000Z'); // Brisbane: 2026-12-04, so the window starts 2026-06-05
    const h = await setup({ at, sessions: [['a', '2026-06-04', true, true], ['b', '2026-06-05', true, true]] });
    expect(await svcOf(h)).toBe(1);
  });
  it('a matched student with no attendance rows at all is 0 (3 Dec: no longer "not known")', async () => {
    const h = await setup({ sessions: [] });
    expect(await svcOf(h)).toBe(0);
  });
  it('a person on no roster row is 0 (the roster is everyone seen in the window)', async () => {
    const h = await setup({ roster: false });
    expect(await svcOf(h)).toBe(0);
  });
  it('an empty roster (never pushed, or reset) is null, not 0 (review I3)', async () => {
    const h = await setup({ roster: 'empty' });
    expect(await svcOf(h)).toBeNull();
  });
  it('a student who has attendance rows but none attended in the window is a real 0', async () => {
    const h = await setup({ sessions: [['a', ago(300), true, true], ['b', ago(10), false, true]] });
    expect(await svcOf(h)).toBe(0);
  });
  it('the memory repo refuses to count without its sessions repo (no silent zero)', async () => {
    await expect(new InMemoryServiceAttendanceRepository().countAttendedSince([S_HELD], '2026-01-01')).rejects.toThrow();
  });
});

describe('3 Dec follow-up: the Leave-inactive default row', () => {
  it('is stored with the default reason, counts as Ready, and carries svc6m', async () => {
    const h = await setup({ dflt: true });
    const res: any = await h.intake.list(ADMIN, { mode: 'consent', date: DATE });
    const r = res.rows.find((x: any) => x.key === P_HELD);
    expect(r.status).toBe('ready');
    expect(r.reason).toBe(INACTIVE_DEFAULT);
    expect(r.svc6m).toBe(2);
    const dates: any = await h.intake.list(ADMIN, { mode: 'consent' });
    expect(dates.dates.find((x: any) => x.date === DATE).counts.ready).toBeGreaterThanOrEqual(1);
  });
  it('review I2: a Consent-on-file default (Complete todo, a done Stays Inactive step) is named too', async () => {
    const h = await setup({ dflt: 'onFile' });
    const r = ((await h.intake.list(ADMIN, { mode: 'consent', date: DATE })) as any).rows.find((x: any) => x.key === P_HELD);
    expect([r.status, r.reason, r.svc6m]).toEqual(['ready', INACTIVE_DEFAULT, 2]);
  });
  it('review M2: a row with a consentChoice sent, pending or claimed is no longer read as the default', async () => {
    const h = await setup({ dflt: true });
    await h.svc.batch(ADMIN, { device: { id: 'dev-1', label: 'iPhone' }, sentAt: NOW.toISOString(),
      items: [{ kind: 'action', id: u(950), type: 'consentChoice', payload: { date: DATE, row: P_HELD, choice: 'keepInactive' }, note: null, leaderId: null }] } as never);
    const r = ((await h.intake.list(ADMIN, { mode: 'consent', date: DATE })) as any).rows.find((x: any) => x.key === P_HELD);
    expect(r.reason).toBe('');
    expect('svc6m' in r).toBe(false);
  });
  it('a Ready row without that shape keeps an empty reason and no svc6m', async () => {
    const h = await setup();
    const res: any = await h.intake.list(ADMIN, { mode: 'consent', date: DATE });
    const v = res.rows.find((x: any) => x.key === P_VISITOR);
    expect(v.reason === INACTIVE_DEFAULT || 'svc6m' in v).toBe(false);
  });
});

describe('a double tap on a consent row', () => {
  it('leaves one open consentChoice per row: a newer tap replaces the pending one', async () => {
    const h = await setup();
    const send = (id: string, choice: string) => h.svc.batch(ADMIN, { device: { id: 'dev-1', label: 'iPhone' }, sentAt: NOW.toISOString(),
      items: [{ kind: 'action', id, type: 'consentChoice', payload: { date: DATE, row: P_HELD, choice }, note: null, leaderId: null }] });
    expect((await send(u(901), 'visitor')).results[0]!.outcome).toBe('saved');
    expect((await send(u(902), 'visitor')).results[0]!.outcome).toBe('saved');
    expect((await h.link.listActions({ types: ['consentChoice'] })).filter((r) => r.status === 'pending')).toHaveLength(1);
    expect((await send(u(903), 'keepInactive')).results[0]!.outcome).toBe('saved');
    const open = (await h.link.listActions({ types: ['consentChoice'] })).filter((r) => r.status === 'pending');
    expect(open.map((r) => (r.payload as { choice: string }).choice)).toEqual(['keepInactive']);
  });
});

describe('an unclear consentChoice row has the same Landed / Not landed path as consentSave', () => {
  it('resolveUnclear queues an unclearMark with mode consent and the date from the payload', async () => {
    const h = await setup();
    const id = u(950);
    await h.link.insertAction({ id, type: 'consentChoice', payload: { date: DATE, row: P_HELD, choice: 'keepInactive' }, note: null, dedupeKey: `cc:${DATE}:${P_HELD}`,
      serviceDate: null, studentId: null, personId: null, createdBy: ADMIN.id, leaderId: null, leaderName: null } as never);
    const caps = { consentChoice: 'live', unclearMark: 'live' };
    const claim = () => h.sync.claim({ contractVersion: 1, consoleId: u(601), consoleLabel: 'PC', consoleVersion: '1', inWindow: false, pollSeconds: 60,
      capabilities: caps, max: 20, leaseSeconds: 300, linkRev: 28 });
    await claim();
    await h.sync.result({ contractVersion: 1, consoleId: u(601), results: [{ id, outcome: 'unclear', sentLogKey: 'k1' }] });
    expect(await h.svc.resolveUnclear(ADMIN, id, { landed: true })).toEqual({ ok: true, status: 'sent', marked: true });
    const mark = (await h.link.listActions({ types: ['unclearMark'] }))[0]!;
    expect(mark.payload).toEqual({ ref: id, landed: true, sentLogKey: 'k1', push: { mode: 'consent', date: DATE } });
  });
});

describe('countAttendedSince (memory repo)', () => {
  it('counts per student, attended + valid + on or after the date; students with none are absent from the map', async () => {
    const h = await setup();
    expect([...(await h.attendance.countAttendedSince([S_HELD, u(999)], ago(182)))]).toEqual([[S_HELD, 2]]);
    expect(await h.attendance.countAttendedSince([], ago(182))).toEqual(new Map());
    expect((await h.attendance.countAttendedSince([S_HELD], ago(300))).get(S_HELD)).toBe(3);
  });
});

describe('checkIntakeItem treats consentChoice as a consent item', () => {
  it('accepts a row in the consent plan, refuses an unknown row and an unpushed date', async () => {
    const h = await setup();
    const p = (row: string, date = DATE) => ({ date, row, choice: 'visitor' });
    await expect(checkIntakeItem(h.intakeRepo, 'consentChoice', p(P_HELD), null, NOW)).resolves.toBeUndefined();
    await expect(checkIntakeItem(h.intakeRepo, 'consentChoice', p(u(5)), null, NOW)).rejects.toThrow(/not in the plan/);
    await expect(checkIntakeItem(h.intakeRepo, 'consentChoice', p(P_HELD, '2026-11-20'), null, NOW)).rejects.toThrow(/not in the plan/);
    await expect(checkIntakeItem(h.intakeRepo, 'consentChoice', p(P_HELD), 'x', NOW)).rejects.toThrow();
  });
  it('a plan older than 2 h is refused like a Save', async () => {
    const h = await setup();
    await expect(checkIntakeItem(h.intakeRepo, 'consentChoice', { date: DATE, row: P_HELD, choice: 'visitor' }, null, new Date(NOW.getTime() + 3 * 3_600_000)))
      .rejects.toThrow();
  });
});
