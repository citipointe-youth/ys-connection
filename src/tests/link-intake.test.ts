// T4 (contract X19): admin Intakes + Consents, server side. Repo (memory + Supabase SQL text + encryption), purge and
// 24 h expiry, service (RBAC, module, stale, keys in plan, note), sync (pushes, hint, results with steps/stop, error log).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { makeLinkService, type LinkService } from '../services/link.service';
import { makeIntakeService, checkIntakeItem, INTAKE_STALE_MS, revertRefusedMarks } from '../services/link-intake.service';
import { makeSyncService } from '../services/sync.service';
import { makeSettingsService } from '../services/settings.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { InMemoryLinkIntakeRepository } from '../repositories/in-memory/link-intake.repository';
import { detailAad } from '../repositories/supabase/supabase.link-intake';
import {
  InMemoryAuditRepository, InMemorySettingsRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryUserRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository,
} from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS, MinistryConfigSchema } from '../core/ministry-config';
import { ClaimResponse, INTAKE_TYPES, PUSH_SCHEMAS } from '../core/link-contract';
import { dedupeKey } from '../services/link-rules';
import { candidates, dncTest } from '../services/hub-pick';
import { ForbiddenError } from '../core/errors/app-error';
import { decryptField, maybeEncrypt } from '../utils/field-crypto';
import type { Actor } from '../core/entities/user';
import type { Capabilities } from '../core/link-types';

const DIR = join(__dirname, 'fixtures', 'elvanto-link');
const fx = (f: string): any => JSON.parse(readFileSync(join(DIR, f), 'utf8'));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T0 = '2026-10-01T00:00:00.000Z';
const NOW = new Date('2026-10-16T09:50:00.000Z'); // Fri 19:50 Brisbane; the fixture plans were taken at 09:41
const DATE = '2026-10-16';
const CONSOLE = fx('push-intake.json').consoleId as string;
const ADMIN_ID = u(1), DIR_ID = u(2);
const actor = (id: string, role: string): Actor =>
  ({ id, role: role as Actor['role'], displayName: `${role} login`, grade: null, quad: null, gender: null, leaderId: null });
const ADMIN = actor(ADMIN_ID, 'admin');
const OVERSIGHT = actor(DIR_ID, 'oversight');
const DEV = { id: 'dev-1', label: 'iPhone' };
const BASE_CAPS: Capabilities = { checkIn: 'live', checkOut: 'live', submitReport: 'live', editReport: 'live', completeStep: 'live',
  firstTimerCheckIn: 'live' };
const INTAKE_CAPS: Capabilities = { ...BASE_CAPS, intakeAnswer: 'live', intakeSave: 'live', consentSave: 'live', intakeText: 'live', intakeMark: 'live' };
const SUB_S = '5b000000-0000-4000-8000-000000000001', SUB_P = '5b000000-0000-4000-8000-000000000002';
const P_STU = '9e000000-0000-4000-8000-000000000011';
const row1 = () => fx('push-intake.json').rows[0];
/** A rev-4 console's claim (the same console id as the setup's, so it keeps its intake capabilities). */
const CLAIM4 = (o: Record<string, unknown> = {}) => ({ ...fx('claim-request.json'), linkRev: 12,
  capabilities: { ...fx('claim-request.json').capabilities, intakeAnswer: 'live', intakeSave: 'live', consentSave: 'live', intakeText: 'live' }, ...o });
const keysOf = (r: any) => r.steps.map((s: any) => s.key) as string[];
let idn = 5000;
const nid = () => u(++idn);

async function setup(o: { intake?: 'off' | 'on'; push?: boolean; rev?: number; caps?: Capabilities } = {}) {
  const clock = { now: NOW };
  const now = () => clock.now;
  const link = new InMemoryLinkRepository({ now });
  const intakeRepo = new InMemoryLinkIntakeRepository(now);
  const settings = new InMemorySettingsRepository();
  const users = new InMemoryUserRepository();
  const students = new InMemoryStudentRepository();
  const leaders = new InMemoryLeaderRepository();
  const sessions = new InMemoryServiceSessionRepository();
  const attendance = new InMemoryServiceAttendanceRepository();
  for (const r of [settings, users, students, leaders, sessions, attendance]) await r.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS,
    modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, intakeAdmin: o.intake ?? 'on' } } } as never);
  for (const [id, email, role] of [[ADMIN_ID, 'admin', 'admin'], [DIR_ID, 'oversight', 'oversight']] as const) {
    await users.save({ id, email, displayName: `${email} name`, role, status: 'active', createdAt: T0, updatedAt: T0 } as never);
  }
  const errorLog = { record: vi.fn(async () => {}) };
  const svc: LinkService = makeLinkService({ link, settings, students, leaders, users, serviceSessions: sessions,
    serviceAttendance: attendance, limiter: { isBlocked: () => false }, now, errorLog, intake: intakeRepo });
  const intake = makeIntakeService({ intake: intakeRepo, link, settings, status: (a) => svc.status(a), now, errorLog });
  const sync = makeSyncService({ link, settings, students, users, now, errorLog, intake, intakeRows: () => intakeRepo.rows('intake') });
  // The console: rev 4 with the intake capabilities (unless the test says otherwise).
  await link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true,
    pollSeconds: 60, capabilities: o.caps ?? INTAKE_CAPS, linkRev: o.rev ?? 4 }, max: 0, leaseSeconds: 180, cutoffDays: 3,
    leaseLostMs: 3_600_000 });
  if (o.push !== false && (o.intake ?? 'on') === 'on') {
    await sync.push('intakePlan', fx('push-intake.json'));
    await sync.push('consentPlan', fx('push-consent.json'));
  }
  return { clock, link, intakeRepo, settings, users, svc, intake, sync, errorLog };
}
type Hx = Awaited<ReturnType<typeof setup>>;
const batch = (h: Hx, items: unknown[], who: Actor = ADMIN) =>
  h.svc.batch(who, { device: DEV, sentAt: h.clock.now.toISOString(), items });
const act = (type: string, payload: unknown, note: string | null = null, id = nid()) =>
  ({ kind: 'action', id, type, payload, note, leaderId: null });
const one = async (h: Hx, item: unknown, who: Actor = ADMIN) => (await batch(h, [item], who)).results[0]!;
const saveP = (over: Record<string, unknown> = {}) => ({ date: DATE, row: SUB_S, confirmed: keysOf(row1()).slice(0, 2), one: false, ...over });
const answerP = (over: Record<string, unknown> = {}) => ({ date: DATE, family: [SUB_S, SUB_P], choices: { [SUB_S]: 'new' },
  pairs: { [SUB_S]: SUB_P }, undo: false, ...over });
const NOTE = JSON.stringify({ fixes: { [SUB_S]: { last: 'Sample' } }, keeps: {} });

// ---------------------------------------------------------------- repository

describe('intake repo (memory)', () => {
  it('a push replaces its (mode, date) only; an older or equal takenAt is ignored; done rows keep no detail', async () => {
    const h = await setup();
    const rows = await h.intakeRepo.rows('intake', DATE);
    expect(rows.map((r) => [r.key, r.status, r.fromApp, r.reason])).toEqual([
      [SUB_S, 'needs-you', true, 'Check the match'], ['5b000000-0000-4000-8000-000000000003', 'done', false, '']]);
    expect((await h.intakeRepo.detail('intake', DATE, '5b000000-0000-4000-8000-000000000003'))!.detail).toBeNull();
    expect(((await h.intakeRepo.detail('intake', DATE, SUB_S))!.detail as any).forms.student.values.mobile).toBe('0400000001');
    expect(rows[0]!.hasText).toBe(false); // the text step is 'wait', not 'todo'
    const same = await h.sync.push('intakePlan', fx('push-intake.json'));
    expect(same).toEqual({ applied: false });
    const later = { ...fx('push-intake.json'), takenAt: '2026-10-16T09:45:00.000Z', rows: [], listsOk: true };
    expect(await h.sync.push('intakePlan', later)).toEqual({ applied: true, rows: 0 });
    expect(await h.intakeRepo.rows('intake', DATE)).toEqual([]);
    expect((await h.intakeRepo.rows('consent', DATE)).map((r) => r.outcome)).toEqual(['No contact', '']); // other mode untouched; outcome kept for the chip
  });
  it('hasText: a todo parent-text step in the plan', async () => {
    const h = await setup({ push: false });
    const p = fx('push-intake.json'); p.rows[0].steps[4].state = 'todo';
    await h.sync.push('intakePlan', p);
    expect((await h.intakeRepo.rows('intake', DATE))[0]!.hasText).toBe(true);
  });
  it('refresh asks: an open ask keeps its first time; only a push whose read began at or after it clears it', async () => {
    const h = await setup();
    expect((await h.intakeRepo.askRefresh('intake', DATE)).asked).toBe(true);
    expect((await h.intakeRepo.askRefresh('intake', DATE)).asked).toBe(false);
    expect((await h.intakeRepo.askRefresh('consent', DATE)).asked).toBe(true);
    h.clock.now = new Date(NOW.getTime() + 61_000);
    expect((await h.intakeRepo.askRefresh('intake', DATE)).asked).toBe(false);
    const ask = async () => (await h.intakeRepo.dates('intake'))[0]!.refreshAskedAt;
    expect(await ask()).toBe(NOW.toISOString());
    await h.sync.push('intakePlan', { ...fx('push-intake.json'), takenAt: '2026-10-16T09:49:59.000Z' });
    expect(await ask()).toBe(NOW.toISOString()); // that read began before the tap
    await h.sync.push('intakePlan', { ...fx('push-intake.json'), takenAt: NOW.toISOString() });
    expect(await ask()).toBeNull();
  });
  it('an ask nobody answered starts again after 20 min', async () => {
    const h = await setup();
    await h.intakeRepo.askRefresh('intake', DATE);
    h.clock.now = new Date(NOW.getTime() + 20 * 60_000);
    expect((await h.intakeRepo.askRefresh('intake', DATE)).asked).toBe(true);
    expect((await h.intakeRepo.dates('intake'))[0]!.refreshAskedAt).toBe(h.clock.now.toISOString());
  });
  it('six asks: the hint carries the four oldest, oldest first', async () => {
    const h = await setup(), days = ['2026-10-16', '2026-10-09', '2026-10-02', '2026-09-25', '2026-09-18', '2026-09-11'];
    for (const [i, date] of days.entries()) { h.clock.now = new Date(NOW.getTime() + i * 1000); await h.intake.refresh(ADMIN, { mode: 'intake', date }); }
    expect((await h.intake.hint(await h.settings.getSettings())).refresh.map((x) => x.date)).toEqual(days.slice(0, 4));
  });
  it('purge drops done rows older than the cut-off, keeps unprocessed ones and their date; clear drops everything', async () => {
    const h = await setup();
    await h.intakeRepo.purge('2026-10-16', '2026-08-01');
    expect(await h.intakeRepo.rows('intake')).toHaveLength(2);
    const open = async () => [...await h.intakeRepo.rows('intake'), ...await h.intakeRepo.rows('consent')]
      .filter((r) => r.status !== 'done').map((r) => [r.mode, r.key]);
    const before = await open();
    expect(before.length).toBeGreaterThan(0);
    await h.intakeRepo.purge('2026-10-17', '2026-08-01');
    expect(await open()).toEqual(before); // needs-you / ready rows are never purged
    expect((await h.intakeRepo.rows('intake')).map((r) => r.key)).toEqual([SUB_S]); // the done row went
    expect((await h.intakeRepo.dates()).map((x) => `${x.mode}|${x.date}`).sort()).toEqual([`consent|${DATE}`, `intake|${DATE}`]);
    await h.sync.push('intakePlan', { ...fx('push-intake.json'), takenAt: '2026-10-16T09:45:00.000Z', rows: [], listsOk: true }); // now processed
    await h.intakeRepo.purge('2026-10-17', '2026-08-01');
    expect(await h.intakeRepo.rows('intake')).toEqual([]);
    expect((await h.intakeRepo.dates('intake')).map((x) => x.date)).toEqual([DATE]); // its last push was empty: kept until the Refresh reach ("an emptied week")
    await h.intakeRepo.purge('2026-10-17', '2026-10-17'); // past the Refresh reach: unprocessed rows go too
    expect([await h.intakeRepo.rows('consent'), await h.intakeRepo.dates()]).toEqual([[], []]);
    const h2 = await setup(); await h2.intakeRepo.markViewed(); await h2.intakeRepo.clear();
    expect([await h2.intakeRepo.dates(), await h2.intakeRepo.viewedAt()]).toEqual([[], null]);
  });
});

describe('intake repo (Supabase): SQL text + encryption at rest', () => {
  const src = readFileSync(join(__dirname, '..', 'repositories', 'supabase', 'supabase.link-intake.ts'), 'utf8').replace(/\s+/g, ' ');
  const KEY = { FIELD_ENCRYPTION_KEY: randomBytes(32).toString('base64'), FIELD_ENCRYPTION_KEY_ID: 't1' };
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => { for (const [k, v] of Object.entries(KEY)) { saved[k] = process.env[k]; process.env[k] = v; } });
  afterEach(() => { for (const k of Object.keys(KEY)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
  it('detail is encrypted with the row-bound AAD; done rows store none; jsonb is never cast from a string', () => {
    expect(src).toContain('detail: done ? null : maybeEncrypt(JSON.stringify(x.detail), detailAad(mode, m.date, x.key))');
    expect(src).not.toContain('::jsonb');
    expect(src).toMatch(/select \$\{m\.takenAt\}::timestamptz <= taken_at as stale/);
    expect(src).toContain('pg_advisory_xact_lock');
  });
  it('the envelope is v1. ciphertext, readable only under the same (mode, date, key)', () => {
    const blob = maybeEncrypt(JSON.stringify(row1()), detailAad('intake', DATE, SUB_S))!;
    expect(blob.startsWith('v1.')).toBe(true);
    expect(blob).not.toContain('0400000001');
    expect(JSON.parse(decryptField(blob, detailAad('intake', DATE, SUB_S))).title).toBe('Ava Sample');
    expect(() => decryptField(blob, detailAad('intake', DATE, SUB_P))).toThrow();
  });
  it('a detail that will not decrypt reads as unreadable, never failing the read', () => {
    expect(src).toMatch(/catch \{ return \{ row: toLite\(r\), detail: null, unreadable: true \}; \}/);
  });
  it('the refresh rate limit and the module-Off clear are in SQL', () => {
    expect(src).toContain("link_intake_dates.refresh_asked_at < now() - interval '20 minutes'");
    expect(src).toContain('returning refresh_asked_at, refresh_asked_at = now() as asked'); // the stored ask time goes back to the phone
    expect(src).toContain('refresh_asked_at = case when excluded.taken_at >= link_intake_dates.refresh_asked_at then null else link_intake_dates.refresh_asked_at end');
    expect(src).toMatch(/delete from link_intake_rows`; await tx`delete from link_intake_dates`; await tx`delete from link_intake_view`/);
  });
  it('the purge deletes done rows only, and a date only once none of its rows is left', () => {
    expect(src).toContain("delete from link_intake_rows where (date < ${before} and status = 'done') or date < ${openBefore}");
    expect(src).toContain('delete from link_intake_dates d where date < ${before} and not exists'
      + ' (select 1 from link_intake_rows r where r.mode = d.mode and r.date = d.date)');
  });
});

describe('link_outbox: intake expiry and purge', () => {
  const link = readFileSync(join(__dirname, '..', 'repositories', 'supabase', 'supabase.link.ts'), 'utf8').replace(/\s+/g, ' ');
  const LIST = "('intakeAnswer','intakeSave','consentSave','intakeText','intakeMark','unclearMark','consentChoice')";
  it('Supabase: a 24 h sweep for the intake types (too-old), notes nulled when final, rows deleted after 14 days', () => {
    expect(LIST).toBe(`(${INTAKE_TYPES.map((t) => `'${t}'`).join(',')})`);
    expect(link).toContain(`select id from link_outbox where status = 'pending' and created_at < now() - interval '24 hours' and type in ${LIST}`);
    expect(link).toContain(`update link_outbox set note = null where type in ${LIST} and note is not null`);
    expect(link).toContain("update link_outbox set note = null where type = 'phoneEdit' and note is not null and status in ('sent','refused','cancelled','unclear')"); // L2 T20a
    expect(link).toContain(`delete from link_outbox where type in ${LIST.replace(')', ",'consentClear')")} and created_at < now() - interval '14 days'`);
    expect(link).toContain('JSONB_COLS.has(k) && v != null ? this.j(v) : v');
  });
  it('memory: an intake row unclaimed for 24 h is refused too-old (swept, for the error log); a check-in is not', async () => {
    const h = await setup();
    const r = await one(h, act('intakeAnswer', answerP(), NOTE));
    expect(r.outcome).toBe('saved');
    const other = nid();
    await h.link.insertAction({ id: other, type: 'checkIn', payload: {}, note: null, dedupeKey: 'x', serviceDate: DATE, studentId: null,
      personId: null, createdBy: ADMIN_ID, leaderId: null, leaderName: 'A' });
    h.clock.now = new Date(NOW.getTime() + 25 * 3_600_000);
    await h.sync.claim({ ...fx('claim-request.json'), max: 0 });
    expect((await h.link.getAction(r.id))!).toMatchObject({ status: 'refused', reason: 'too-old' });
    await h.sync.housekeep(); // RB-Q1: the note goes at the next /sync/alerts
    expect((await h.link.getAction(r.id))!.hasNote).toBe(false);
    expect((await h.link.getAction(other))!.status).toBe('pending');
    expect(h.errorLog.record).toHaveBeenCalledWith({ category: 'link', code: 'too-old', route: 'intakeAnswer', role: 'console', count: 1 });
    h.clock.now = new Date(NOW.getTime() + 15 * 86_400_000);
    await h.sync.housekeep(); // RB-Q1: the 14-day delete runs from /sync/alerts, not claim
    expect(await h.link.getAction(r.id)).toBeNull();
  });
});

// ---------------------------------------------------------------- service: routes

describe('GET /link/intake*, POST /link/intake/refresh', () => {
  const MORE = { snapshot: async () => ({ snap: 1 }), flows: async () => ({ rows: [] }) };
  /** The hub's one outbox read fails; every other read of it still works. */
  const outboxDown = (h: Awaited<ReturnType<typeof setup>>) => { const real = h.link.listActions.bind(h.link);
    vi.spyOn(h.link, 'listActions').mockImplementation(async (f) => { if (f.types?.includes('intakeSave')) throw new Error('pool'); return real(f); }); };
  const noHead = (l: any) => { const { console: _c, consoleLinkRev: _a, appLinkRev: _b, ...rest } = l; return rest; };
  it('CH-X4: /link/hub returns both modes, every date list, snap and flows in one call', async () => {
    const h = await setup();
    const r = await h.intake.hub(ADMIN, {}, MORE);
    expect(Object.keys(r.lists).sort()).toEqual([`consent|${DATE}`, `intake|${DATE}`]);
    expect(r.failed).toEqual([]);
    expect(r.snap).toEqual({ snap: 1 });
    expect(r.flows).toEqual({ rows: [] });
    expect(r.head.consoleLinkRev).toBe(4);
    expect(r.intake!.dates.map((x) => x.date)).toEqual([DATE]);
    expect(r.consent!.dates.map((x) => x.date)).toEqual([DATE]);
    for (const m of ['intake', 'consent'] as const) expect(r.lists[`${m}|${DATE}`]).toEqual(noHead(await h.intake.list(ADMIN, { mode: m, date: DATE })));
    expect(await h.intakeRepo.viewedAt()).toBeNull();
    await h.intake.hub(ADMIN, { view: '1' }, MORE);
    expect(await h.intakeRepo.viewedAt()).toBe(NOW.toISOString());
  });
  it('24 Dec: hub carries the Mark all not received rows; null when a list or the form copy was not read', async () => {
    const h = await setup();
    const k0 = { total: 0, takenAt: NOW.toISOString(), rows: [] }, SNAP = { kinds: { forms: k0, mismatches: k0, unlinked: k0 } };
    const fl = (rowId: string, textedOn: string | null) => ({ rowId, flowId: 'f', stepId: 's', personId: 'p-' + rowId, name: 'Sample, Jo', dnc: false, notReceivedOk: true,
      consentFriday: '2026-09-11', textedOn, openAction: null });
    const more = { snapshot: async () => SNAP, flows: async () => ({ rows: [fl('a', '2026-09-04'), fl('b', null)] }) };
    expect((await h.intake.hub(ADMIN, {}, more)).notReceived).toEqual({ ids: ['a'], left: ['b'] });
    expect(await h.intake.notReceived(more)).toEqual([{ key: 'a', title: 'Sample, Jo', outcome: '', payload: { rowId: 'a', flowId: 'f', stepId: 's', personId: 'p-a', notePrivate: false } }]);
    expect((await h.intake.hub(ADMIN, {}, MORE)).notReceived).toBeNull(); // no form copy
    h.clock.now = new Date(NOW.getTime() + 10_000); // past the 2.5 s list cache
    outboxDown(h);
    expect((await h.intake.hub(ADMIN, {}, more)).notReceived).toBeNull();
  });
  it('CH-X4: lists whose outbox read fails are named in failed, the dates still come; a failed snap/flows is null', async () => {
    const h = await setup();
    outboxDown(h);
    const r = await h.intake.hub(ADMIN, {}, { snapshot: async () => { throw new Error('x'); }, flows: async () => { throw new Error('y'); } });
    expect(r.failed).toEqual([`intake|${DATE}`, `consent|${DATE}`]);
    expect(r.lists).toEqual({});
    expect([r.intake!.dates.length, r.consent.dates.length]).toEqual([1, 1]);
    expect(r.snap).toBeNull();
    expect(r.flows).toBeNull();
  });
  it('CH-X4: the dates or the rows read failing is a thrown error (the SPA backs off), and is not kept', async () => {
    for (const read of ['dates', 'rows'] as const) {
      const h = await setup();
      const spy = vi.spyOn(h.intakeRepo, read).mockRejectedValue(new Error('pool'));
      await expect(h.intake.hub(ADMIN, {}, MORE)).rejects.toThrow('pool');
      spy.mockRestore();
      expect((await h.intake.hub(ADMIN, {}, MORE)).failed).toEqual([]);
    }
  });
  it('26 Dec: a hub poll reads rows once per mode and the outbox once however many dates; each list is still its own date only', async () => {
    const h = await setup(), D2 = '2026-10-09';
    const p2 = fx('push-intake.json');
    await h.sync.push('intakePlan', { ...p2, date: D2, rows: [{ ...p2.rows[0], key: u(901), title: 'Other Week' }] });
    await one(h, act('intakeSave', saveP()));
    h.clock.now = new Date(NOW.getTime() + 10_000);
    const rows = vi.spyOn(h.intakeRepo, 'rows'), acts = vi.spyOn(h.link, 'listActions');
    const r = await h.intake.hub(ADMIN, {}, MORE);
    expect(rows).toHaveBeenCalledTimes(2);
    expect(acts.mock.calls.filter(([f]) => f.types?.includes('intakeSave'))).toHaveLength(1);
    const L = r.lists as any;
    expect(L[`intake|${D2}`].rows.map((x: any) => x.key)).toEqual([u(901)]);
    expect(L[`intake|${DATE}`].rows.map((x: any) => x.key)).not.toContain(u(901));
    expect(L[`intake|${DATE}`].rows.find((x: any) => x.key === SUB_S).actions).toHaveLength(1);
    expect(L[`intake|${D2}`].rows[0].actions).toEqual([]);
  });
  it('26 Dec: an admin tap shows on the family page and to the picker at once, on the list within 2.5 s', async () => {
    const h = await setup();
    await h.intake.hub(ADMIN, {}, MORE);
    h.clock.now = new Date(NOW.getTime() + 2_400);
    await one(h, act('intakeSave', saveP()));
    expect((await h.intake.row(ADMIN, { mode: 'intake', date: DATE, key: SUB_S })).actions).toHaveLength(1);
    expect((await h.intake.pick('save', { date: DATE })).items.map((x) => x.key)).not.toContain(SUB_S);
    h.clock.now = new Date(NOW.getTime() + 2_500);
    const l: any = await h.intake.list(ADMIN, { mode: 'intake', date: DATE });
    expect(l.rows.find((x: any) => x.key === SUB_S).actions).toHaveLength(1);
  });
  it('I-1 fix 4: two reads inside 2.5 s hit the repo once; a push clears it; past 2.5 s it reads again', async () => {
    const h = await setup();
    const spy = vi.spyOn(h.intakeRepo, 'rows');
    await h.intake.hub(ADMIN, {}, MORE);
    await h.intake.hub(ADMIN, {}, MORE);
    const keys = () => spy.mock.calls.map(([m, d]) => `${m}|${d ?? ''}`).sort();
    expect(keys()).toEqual(['consent|', 'intake|']);
    await h.sync.push('consentPlan', fx('push-consent.json'));
    spy.mockClear();
    await h.intake.hub(ADMIN, {}, MORE);
    expect(keys()).toEqual(['consent|', 'intake|']);
    spy.mockClear();
    h.clock.now = new Date(NOW.getTime() + 2_600);
    await h.intake.list(ADMIN, { mode: 'intake', date: DATE });
    expect(keys()).toEqual(['intake|']);
  });
  it('W0-2-09: one hub call reads the dates of each mode once (the per-date lists reuse it)', async () => {
    const h = await setup();
    const spy = vi.spyOn(h.intakeRepo, 'dates');
    await h.intake.hub(ADMIN, {}, MORE);
    expect(spy.mock.calls.map(([m]) => m).sort()).toEqual(['consent', 'intake']);
  });
  it('CH-X4: Intakes off -> intake null, consent lists still read', async () => {
    const h = await setup();
    const cur = await h.settings.getSettings();
    await h.settings.updateSettings({ ministryConfig: { ...cur.ministryConfig, modules: { ...cur.ministryConfig.modules, intakeAdmin: 'off', busConsentForm: true } } } as never);
    const r = await h.intake.hub(ADMIN, {}, MORE);
    expect(r.intake).toBeNull();
    expect(Object.keys(r.lists)).toEqual([`consent|${DATE}`]);
  });
  it('CH-X4: a non-admin gets 403 for the whole hub', async () => {
    const h = await setup();
    await expect(h.intake.hub(OVERSIGHT, {}, MORE)).rejects.toMatchObject({ statusCode: 403 });
  });
  it('module Off: 404 for everyone; On: admin only (oversight 403)', async () => {
    const off = await setup({ intake: 'off' });
    await expect(off.intake.list(ADMIN, { mode: 'intake' })).rejects.toMatchObject({ statusCode: 404, code: 'MODULE_DISABLED' });
    const h = await setup();
    await expect(h.intake.list(OVERSIGHT, { mode: 'intake' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(h.intake.row(OVERSIGHT, { mode: 'intake', date: DATE, key: SUB_S })).rejects.toMatchObject({ statusCode: 403 });
    await expect(h.intake.refresh(OVERSIGHT, { mode: 'intake', date: DATE })).rejects.toMatchObject({ statusCode: 403 });
  });
  it('the dates list: counts, stale flag, inputs, the console; opening it marks the view (hurry hint)', async () => {
    const h = await setup();
    const r = await h.intake.list(ADMIN, { mode: 'intake', view: '1' });
    expect(r.consoleLinkRev).toBe(4);
    expect(r.console.online).toBe(true);
    expect((r as any).dates).toEqual([{ date: DATE, takenAt: '2026-10-16T09:41:00.000Z', stale: false, cut: false,
      inputs: { from: 'app', at: '2026-10-16T09:40:12.000Z' }, refreshAskedAt: null, counts: { needsYou: 1, waiting: 0, ready: 0, done: 1, declined: 0 } }]);
    expect(await h.intakeRepo.viewedAt()).toBe(NOW.toISOString());
    h.clock.now = new Date(Date.parse('2026-10-16T09:41:00.000Z') + INTAKE_STALE_MS + 1000);
    expect(((await h.intake.list(ADMIN, { mode: 'intake' })) as any).dates[0].stale).toBe(true);
  });
  it('one date: rows with their latest actions (no cancelled), newest first; row detail + history', async () => {
    const h = await setup();
    const a = await one(h, act('intakeAnswer', answerP(), NOTE));
    const r = await h.intake.list(ADMIN, { mode: 'intake', date: DATE }) as any;
    expect(r.rows.map((x: any) => [x.title, x.actions.map((y: any) => [y.type, y.status])])).toEqual([
      ['Ava Sample', [['intakeAnswer', 'pending']]], ['Liam Example', []]]);
    const d = await h.intake.row(ADMIN, { mode: 'intake', date: DATE, key: SUB_S });
    expect(d.unreadable).toBe(false);
    expect((d.detail as any).match.kind).toBe('app');
    expect(d.actions.map((x) => x.id)).toEqual([a.id]);
    await expect(h.intake.list(ADMIN, { mode: 'bogus' })).rejects.toBeTruthy();
  });
  it('refresh: within 8 weeks only; an open ask is not asked again; the claim hint carries it', async () => {
    const h = await setup();
    await expect(h.intake.refresh(ADMIN, { mode: 'intake', date: '2026-10-17' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(h.intake.refresh(ADMIN, { mode: 'intake', date: '2026-08-01' })).rejects.toMatchObject({ statusCode: 400 });
    // T14: a consent date may be up to a week ahead (its repliers are pushed early)
    await expect(h.intake.refresh(ADMIN, { mode: 'consent', date: '2026-10-31' })).rejects.toMatchObject({ statusCode: 400 });
    expect(await h.intake.refresh(ADMIN, { mode: 'consent', date: '2026-10-09' })).toEqual({ asked: true, at: NOW.toISOString() });
    expect(await h.intake.refresh(ADMIN, { mode: 'consent', date: '2026-10-09' })).toEqual({ asked: false, at: NOW.toISOString() });
    const reply = await h.sync.claim({ ...fx('claim-request.json'), linkRev: 12 });
    expect(reply.intake!.refresh).toEqual([{ mode: 'consent', date: '2026-10-09' }]);
    expect(await h.intake.refresh(ADMIN, { mode: 'consent', date: '2026-10-23' })).toEqual({ asked: true, at: NOW.toISOString() });
    expect((await h.intake.hint(await h.settings.getSettings())).refresh).toContainEqual({ mode: 'consent', date: '2026-10-23' });
  });
  it('R2: a refresh ask is offered for 20 min only', async () => {
    const h = await setup();
    await h.intake.refresh(ADMIN, { mode: 'consent', date: '2026-10-09' });
    h.clock.now = new Date(NOW.getTime() + 60_000);
    expect((await h.intake.hint(await h.settings.getSettings())).refresh).toHaveLength(1);
    h.clock.now = new Date(NOW.getTime() + 21 * 60_000);
    expect((await h.intake.hint(await h.settings.getSettings())).refresh).toEqual([]);
  });
  it('R6: list purges at most hourly, and only the dates list marks the view', async () => {
    const h = await setup();
    const purge = vi.spyOn(h.intakeRepo, 'purge'); const viewed = vi.spyOn(h.intakeRepo, 'markViewed');
    await h.intake.list(ADMIN, { mode: 'intake', view: '1' }); await h.intake.list(ADMIN, { mode: 'intake', view: '1' }); // B18: view=1 on page entry
    expect(purge).toHaveBeenCalledTimes(1);
    expect(viewed).toHaveBeenCalledTimes(2);
    await h.intake.list(ADMIN, { mode: 'intake', date: DATE });
    expect(viewed).toHaveBeenCalledTimes(2);
    await h.sync.claim(CLAIM4());
    expect(purge).toHaveBeenCalledTimes(1);
  });
  it('an unreadable detail goes to the error log by code only', async () => {
    const h = await setup();
    vi.spyOn(h.intakeRepo, 'detail').mockResolvedValueOnce({ row: (await h.intakeRepo.rows('intake', DATE))[0]!, detail: null, unreadable: true });
    expect((await h.intake.row(ADMIN, { mode: 'intake', date: DATE, key: SUB_S })).unreadable).toBe(true);
    expect(h.errorLog.record).toHaveBeenCalledWith({ category: 'link', code: 'intake-unreadable', route: 'GET /link/intake/row', role: 'admin' });
  });
});

// ---------------------------------------------------------------- service: batch items

describe('/link/batch intake items', () => {
  it('admin + module on: an answer, a save, a consent save and the text are queued with their dedupe keys', async () => {
    const h = await setup();
    const text = row1().steps[4].key;
    const res = (await batch(h, [act('intakeAnswer', answerP(), NOTE), act('intakeSave', saveP()),
      act('consentSave', { date: DATE, row: P_STU, confirmed: keysOf(fx('push-consent.json').rows[0]) }),
      act('intakeText', { date: DATE, row: SUB_S, key: text })])).results;
    expect(res.map((r) => r.outcome)).toEqual(['saved', 'saved', 'saved', 'saved']);
    const rows = await h.link.listActions({ types: [...INTAKE_TYPES] });
    expect(rows.map((r) => r.dedupeKey).sort()).toEqual([`cs:${DATE}:${P_STU}`, `ia:${DATE}:${SUB_S}`, `is:${DATE}:${SUB_S}`, `it:${text}`]);
    expect(rows.every((r) => r.serviceDate === DATE && r.personId === null)).toBe(true);
    expect(h.link._peekNote(res[0]!.id)).toBe(NOTE);
    expect(dedupeKey('intakeAnswer', answerP())).toBe(`ia:${DATE}:${SUB_S}`);
    // one open row per family: a second save is a duplicate of the first
    expect((await one(h, act('intakeSave', saveP()))).outcome).toBe('duplicate');
  });
  it('RBAC and module: an oversight login is refused 403 (even with a link screen on); module off 404', async () => {
    const h = await setup();
    await h.settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS,
      modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, intakeAdmin: 'on', checkin: 'on' } } } as never);
    expect(await one(h, act('intakeSave', saveP()), OVERSIGHT)).toMatchObject({ outcome: 'refused', code: 'FORBIDDEN' });
    const off = await setup({ intake: 'off' });
    expect(await one(off, act('intakeSave', saveP()))).toMatchObject({ outcome: 'refused', code: 'MODULE_DISABLED' });
  });
  it('a console that does not list the intake types (rev 3): LINK_UNAVAILABLE', async () => {
    const h = await setup({ rev: 3, caps: BASE_CAPS });
    expect(await one(h, act('intakeSave', saveP()))).toMatchObject({ outcome: 'refused', code: 'LINK_UNAVAILABLE' });
  });
  it('a plan over 2 h old: Save / Text / consent Save refuse INTAKE_STALE (409); an answer is still queued', async () => {
    const h = await setup();
    h.clock.now = new Date(Date.parse('2026-10-16T09:41:00.000Z') + INTAKE_STALE_MS + 60_000);
    expect(await one(h, act('intakeSave', saveP()))).toMatchObject({ outcome: 'refused', code: 'INTAKE_STALE' });
    expect(await one(h, act('intakeText', { date: DATE, row: SUB_S, key: row1().steps[4].key }))).toMatchObject({ code: 'INTAKE_STALE' });
    expect((await one(h, act('intakeAnswer', answerP(), NOTE))).outcome).toBe('saved');
  });
  it('keys must be in the stored plan of that row (400); the text never rides a Save; one = an alone step or an extra', async () => {
    const h = await setup();
    expect(await one(h, act('intakeSave', saveP({ confirmed: ['approve:student:forged'] })))).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await one(h, act('intakeSave', saveP({ confirmed: [row1().steps[4].key] })))).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await one(h, act('intakeSave', saveP({ one: true, confirmed: [row1().steps[0].key] })))).toMatchObject({ code: 'BAD_REQUEST' });
    expect((await one(h, act('intakeSave', saveP({ one: true, confirmed: [row1().steps[3].key] })))).outcome).toBe('saved'); // alone
    const h2 = await setup();
    expect((await one(h2, act('intakeSave', saveP({ one: true, confirmed: [row1().extras[0].key] })))).outcome).toBe('saved'); // extra
    expect(await one(h2, act('consentSave', { date: DATE, row: P_STU, confirmed: [row1().steps[0].key] }))).toMatchObject({ code: 'BAD_REQUEST' });
  });
  it('the date must be pushed and the row in it; a done row (no detail) cannot be saved', async () => {
    const h = await setup();
    expect(await one(h, act('intakeSave', saveP({ date: '2026-10-09' })))).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await one(h, act('intakeAnswer', answerP({ family: [SUB_P] }), NOTE))).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await one(h, act('intakeSave', saveP({ row: '5b000000-0000-4000-8000-000000000003',
      confirmed: ['approve:student:5b000000-0000-4000-8000-000000000003:h0'] })))).toMatchObject({ code: 'BAD_REQUEST' });
  });
  it('the answer note: an IntakeNote within 1,900 characters; no note on the other types', async () => {
    const h = await setup();
    const long = JSON.stringify({ fixes: { [SUB_S]: Object.fromEntries(['first', 'last', 'birthday', 'mobile', 'parentName', 'parentPhone']
      .map((k) => [k, 'x'.repeat(80)])) }, keeps: { [SUB_S]: { parentName: 'y'.repeat(200), parentPhone: 'z'.repeat(200) },
      [SUB_P]: { parentName: 'y'.repeat(200), parentPhone: 'z'.repeat(200) }, [u(77)]: { parentName: 'y'.repeat(200), parentPhone: 'z'.repeat(200) } } });
    expect(long.length).toBeGreaterThan(1900);
    expect(await one(h, act('intakeAnswer', answerP(), long))).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await one(h, act('intakeAnswer', answerP(), '{"fixes":{"x":{}}}'))).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await one(h, act('intakeAnswer', answerP(), 'not json'))).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await one(h, act('intakeSave', saveP(), 'a note'))).toMatchObject({ code: 'BAD_REQUEST' });
  });
  it('F4: nearPurge counts unfinished rows aged 42-55 days (dates index only)', async () => {
    const h = await setup();
    const old = (days: number) => new Date(NOW.getTime() - days * 864e5).toISOString().slice(0, 10);
    for (const [days, status] of [[43, 'needs-you'], [50, 'ready'], [44, 'done'], [30, 'needs-you']] as const) {
      const px = fx('push-intake.json');
      px.date = old(days); px.rows = [{ ...px.rows[0], status }];
      await h.sync.push('intakePlan', px);
    }
    expect(((await h.intake.list(ADMIN, { mode: 'intake' })) as any).nearPurge).toBe(2);
  });
  it('F4: purging an unfinished row writes one error-log line with a count, no ids or names', async () => {
    const h = await setup();
    const px = fx('push-intake.json');
    px.date = new Date(NOW.getTime() - 50 * 864e5).toISOString().slice(0, 10); px.rows = [{ ...px.rows[0], status: 'needs-you' }];
    await h.sync.push('intakePlan', px);
    h.clock.now = new Date(NOW.getTime() + 7 * 864e5);
    await h.intake.list(ADMIN, { mode: 'intake' });
    const calls = h.errorLog.record.mock.calls.map((c: any[]) => c[0]).filter((r: any) => r.code === 'intake-purge-open');
    expect(calls).toEqual([{ category: 'link', code: 'intake-purge-open', route: 'intake purge', count: 1 }]);
  });
  it('a declined row past the limit is not a form removed without being done', async () => {
    const h = await setup();
    const px = fx('push-intake.json');
    px.date = new Date(NOW.getTime() - 50 * 864e5).toISOString().slice(0, 10); px.rows = [{ ...px.rows[0], status: 'needs-you', declined: true }];
    expect(await h.sync.push('intakePlan', px)).toMatchObject({ applied: true });
    h.clock.now = new Date(NOW.getTime() + 7 * 864e5);
    await h.intake.list(ADMIN, { mode: 'intake' });
    expect(h.errorLog.record.mock.calls.filter((c: any[]) => c[0].code === 'intake-purge-open')).toEqual([]);
  });
  it('rev 25 resend: only keys the console named stuck, and only the writers safe to repeat', async () => {
    const h = await setup();
    const r = row1(), cat = r.steps.find((s: any) => s.action === 'category').key, nw = r.steps.find((s: any) => s.action === 'approveNew').key;
    expect(await one(h, act('intakeSave', saveP({ confirmed: [cat], resend: true })))).toMatchObject({ code: 'BAD_REQUEST' }); // not stuck
    const px = fx('push-intake.json');
    px.rows[0] = { ...px.rows[0], status: 'needs-you', holds: [{ role: 'parent', text: 'Saved before, not in Elvanto now' }], stuck: [cat, nw] };
    px.takenAt = new Date(Date.parse(px.takenAt) + 1000).toISOString();
    expect(await h.sync.push('intakePlan', px)).toMatchObject({ applied: true });
    expect((await one(h, act('intakeSave', saveP({ confirmed: [cat], resend: true })))).outcome).toBe('saved');
    expect(await one(h, act('intakeSave', saveP({ confirmed: [nw], resend: true })))).toMatchObject({ code: 'BAD_REQUEST' }); // a new profile: never twice
  });
  it('checkIntakeItem without a repo detail: refused, never thrown as a 500', async () => {
    const repo = new InMemoryLinkIntakeRepository(() => NOW);
    await expect(checkIntakeItem(repo, 'intakeSave', saveP(), null, NOW)).rejects.toMatchObject({ statusCode: 400 });
  });
});

// ---------------------------------------------------------------- sync: claim hint, pushes, results

describe('sync: intake hint, pushes, results', () => {
  it('the hint: mode, hurry (pending row or a recent view), and it parses', async () => {
    const h = await setup();
    let reply = await h.sync.claim(CLAIM4());
    expect(ClaimResponse.parse(reply).intake).toEqual({ mode: 'on', hurry: false, refresh: [] });
    await h.intake.list(ADMIN, { mode: 'intake', view: '1' }); // viewed now
    expect((await h.sync.claim(CLAIM4())).intake!.hurry).toBe(true);
    h.clock.now = new Date(NOW.getTime() + 31 * 60_000);
    expect((await h.sync.claim(CLAIM4())).intake!.hurry).toBe(false);
    expect((await one(h, act('intakeAnswer', answerP(), NOTE))).outcome).toBe('saved');
    reply = await h.sync.claim(CLAIM4({ max: 0 }));
    expect(reply.intake!.hurry).toBe(true);
  });
  it('L8 (2026-10-21): a consentLookup made in the last 5 min keeps hurry on, also after its own claim leased and answered it', async () => {
    const h = await setup();
    const C = (o: Record<string, unknown> = {}) => CLAIM4({ capabilities: { ...CLAIM4().capabilities, consentLookup: 'live' }, inWindow: false, ...o }); // the fixture claims in the window
    expect((await h.sync.claim(C())).intake!.hurry).toBe(false);
    const id = nid();
    expect((await one(h, act('consentLookup', { kind: 'forms', page: 1, ref: id }, null, id))).outcome).toBe('saved');
    const r = await h.sync.claim(C());
    expect(r.rows.map((x) => x.id)).toContain(id); // leased in this claim, so it is no longer pending
    expect(r.intake!.hurry).toBe(true);
    await h.sync.result({ contractVersion: 1, consoleId: C().consoleId, results: [{ id, outcome: 'planned' }] });
    h.clock.now = new Date(NOW.getTime() + 4 * 60_000);
    expect((await h.sync.claim(C())).intake!.hurry).toBe(true);
    expect((await h.sync.claim(C({ capabilities: { ...CLAIM4().capabilities, consentLookup: 'off' } }))).intake!.hurry).toBe(false); // a console with lookups off is not hurried
    h.clock.now = new Date(NOW.getTime() + 6 * 60_000);
    expect((await h.sync.claim(C())).intake!.hurry).toBe(false);
  });
  it('L8 fix 1: inside the service window a recent lookup does not turn hurry on (the window cadence is the console one)', async () => {
    const h = await setup();
    const C = (o: Record<string, unknown> = {}) => CLAIM4({ capabilities: { ...CLAIM4().capabilities, consentLookup: 'live' }, inWindow: false, ...o }); // the fixture claims in the window
    await h.sync.claim(C()); // the console is known (a lookup needs a console)
    const id = nid();
    expect((await one(h, act('consentLookup', { kind: 'forms', page: 1, ref: id }, null, id))).outcome).toBe('saved');
    const r = await h.sync.claim(C({ inWindow: true }));
    expect(r.rows.map((x) => x.id)).toContain(id);
    expect(r.intake!.hurry).toBe(false);
    expect((await h.sync.claim(C({ inWindow: false }))).intake!.hurry).toBe(true);
  });
  it('module Off: hint mode off, the Off save clears the intake tables, a push not stored, nothing leased by the intake switch alone', async () => {
    const h = await setup();
    const users = new InMemoryUserRepository(); const audit = new InMemoryAuditRepository();
    for (const r of [users, audit]) await r.init();
    await makeSettingsService(h.settings, audit, users, () => h.intake.off()).update(ADMIN, { ministryConfig: { modules: { intakeAdmin: 'off' } }, confirmIntakeOff: true });
    await h.settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS,
      modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, intakeAdmin: 'off', checkin: 'off', lifegroupReport: 'off', flows: 'off' } } } as never);
    expect((await h.sync.claim({ ...fx('claim-request.json'), linkRev: 12 })).intake).toEqual({ mode: 'off', hurry: false, refresh: [] });
    expect(await h.intakeRepo.dates()).toEqual([]);
    expect(await h.sync.push('intakePlan', { ...fx('push-intake.json'), takenAt: '2026-10-16T09:49:00.000Z' })).toEqual({ applied: false });
  });
  it('review fix: intake Off with other link screens on never leases a queued intake row (an intakeText SMS is irreversible)', async () => {
    const h = await setup();
    const r = await one(h, act('intakeAnswer', answerP(), NOTE));
    expect(r.outcome).toBe('saved');
    await h.settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS,
      modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, intakeAdmin: 'off', checkin: 'on' } } } as never);
    expect((await h.sync.claim(CLAIM4({ max: 10 }))).rows).toEqual([]);
    expect((await h.link.getAction(r.id))!.status).toBe('pending');
  });
  it('review fix: the Off save cancels intake rows nobody has leased yet, and only those', async () => {
    const h = await setup();
    const r = await one(h, act('intakeAnswer', answerP(), NOTE));
    const users = new InMemoryUserRepository(); const audit = new InMemoryAuditRepository();
    for (const x of [users, audit]) await x.init();
    await makeSettingsService(h.settings, audit, users, () => h.intake.off()).update(ADMIN, { ministryConfig: { modules: { intakeAdmin: 'off' } }, confirmIntakeOff: true });
    expect((await h.link.getAction(r.id))!.status).toBe('cancelled');
  });
  it('review fix: the claim hint clears nothing while Off and purges at most hourly while On', async () => {
    const h = await setup();
    const purge = vi.spyOn(h.intakeRepo, 'purge'); const clear = vi.spyOn(h.intakeRepo, 'clear');
    await h.sync.claim(CLAIM4()); await h.sync.claim(CLAIM4());
    expect(purge).toHaveBeenCalledTimes(1);
    h.clock.now = new Date(NOW.getTime() + 61 * 60_000);
    await h.sync.claim(CLAIM4());
    expect(purge).toHaveBeenCalledTimes(2);
    await h.settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS,
      modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, intakeAdmin: 'off' } } } as never);
    await h.sync.claim(CLAIM4()); await h.sync.claim(CLAIM4());
    expect(clear).not.toHaveBeenCalled();
    expect(await h.intakeRepo.dates()).not.toEqual([]);
  });
  it('26 Dec: the claim hint reads one thing at a time (two at once open a second database connection)', async () => {
    const h = await setup();
    let live = 0, max = 0;
    const slow = (o: any, k: string) => { const real = o[k].bind(o);
      vi.spyOn(o, k).mockImplementation(async (...a: unknown[]) => { max = Math.max(max, ++live); await new Promise((r) => setTimeout(r, 2)); try { return await real(...a); } finally { live--; } }); };
    slow(h.link, 'listActions'); slow(h.intakeRepo, 'viewedAt'); slow(h.intakeRepo, 'dates');
    await h.intake.hint(await h.settings.getSettings(), { consentLookup: 'live' } as Capabilities);
    expect(max).toBe(1);
  });
  it('bus-only hub (Public consent form on, Intakes off): the claim hint still carries the consent refresh; a consent lookup hurries the console', async () => {
    const h = await setup();
    await h.intake.refresh(ADMIN, { mode: 'consent', date: '2026-10-09' });
    await h.intake.refresh(ADMIN, { mode: 'intake', date: '2026-10-09' });
    const mods = (o: Record<string, unknown>) => h.settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS,
      modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, ...o } } } as never);
    await mods({ intakeAdmin: 'off', busConsentForm: true });
    const hubOnly = await h.intake.hint(await h.settings.getSettings(), { consentLookup: 'live' } as Capabilities);
    expect(hubOnly.mode).toBe('off');
    expect(hubOnly.refresh).toEqual([{ mode: 'consent', date: '2026-10-09' }]); // the intake date's ask is dropped with Intakes
    await h.link.insertAction({ id: nid(), type: 'consentLookup', payload: {}, note: null, dedupeKey: 'cl-hub', serviceDate: DATE, studentId: null, personId: null,
      createdBy: ADMIN_ID, leaderId: null, leaderName: 'A' } as never);
    expect((await h.intake.hint(await h.settings.getSettings(), { consentLookup: 'live' } as Capabilities)).hurry).toBe(true);
    await mods({ intakeAdmin: 'off', busConsentForm: false });
    expect(await h.intake.hint(await h.settings.getSettings(), { consentLookup: 'live' } as Capabilities)).toMatchObject({ mode: 'off', refresh: [] }); // no hub, nothing more
  });
  it('a push with a bad row is a 400 for the whole push (strict whitelist)', async () => {
    const h = await setup({ push: false });
    const p = fx('push-intake.json'); p.rows[0].forms.student.values.suburb = 'Carindale';
    await expect(h.sync.push('intakePlan', p)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(PUSH_SCHEMAS.intakePlan.safeParse(fx('push-intake.json')).success).toBe(true);
  });
  it('results: planned -> sent/planned; steps + stop kept; refused/unclear to the error log (type + reason only)', async () => {
    const h = await setup();
    const ids = (await batch(h, [act('intakeAnswer', answerP(), NOTE), act('intakeSave', saveP()),
      act('consentSave', { date: DATE, row: P_STU, confirmed: keysOf(fx('push-consent.json').rows[0]) })])).results.map((r) => r.id);
    const claim = await h.sync.claim(CLAIM4());
    expect(claim.rows.map((r) => r.type).sort()).toEqual(['consentSave', 'intakeAnswer', 'intakeSave']);
    expect(claim.rows.find((r) => r.type === 'intakeAnswer')!.note).toBe(NOTE); // not attributed: the raw IntakeNote
    const tpl = fx('result-request-intake.json').results;
    const reply = await h.sync.result({ contractVersion: 1, consoleId: CONSOLE, results: [
      { ...tpl[0], id: ids[0] }, { ...tpl[1], id: ids[1] }, { ...tpl[3], id: ids[2] }] });
    expect(reply.applied).toHaveLength(3);
    expect(await h.link.getAction(ids[0]!)).toMatchObject({ status: 'sent', reason: 'planned' });
    expect(await h.link.getAction(ids[1]!)).toMatchObject({ status: 'sent', steps: tpl[1].steps, stop: tpl[1].stop });
    expect(await h.link.getAction(ids[2]!)).toMatchObject({ status: 'refused', reason: 'plan-changed', stop: tpl[3].stop });
    expect(h.errorLog.record).toHaveBeenCalledWith({ category: 'link', code: 'plan-changed', route: 'consentSave', role: 'console', count: 1 });
    for (const call of h.errorLog.record.mock.calls) expect(JSON.stringify(call)).not.toMatch(/Sample|0400|approve:|complete:/);
    // the final intake rows lose their notes at the next housekeep (RB-Q1: /sync/alerts, no longer claim)
    await h.sync.housekeep();
    expect((await h.link.getAction(ids[0]!))!.hasNote).toBe(false);
  });
});

describe('settings: turning Intake Off deletes every intake row at once', () => {
  it('calls the hook only on an on -> off save', async () => {
    const repo = new InMemorySettingsRepository(); const audit = new InMemoryAuditRepository(); const users = new InMemoryUserRepository();
    for (const r of [repo, audit, users]) await r.init();
    const hook = vi.fn(async () => {});
    const s = makeSettingsService(repo, audit, users, hook);
    // Intakes needs New person form (module tree); seeded straight into the repo, as turning New person on needs Elvanto.
    await repo.updateSettings({ ministryConfig: MinistryConfigSchema.parse({ modules: { newYouthForms: 'on' } }) });
    await s.update(ADMIN, { ministryConfig: { modules: { intakeAdmin: 'on' } } });
    expect(hook).not.toHaveBeenCalled();
    await expect(s.update(ADMIN, { ministryConfig: { modules: { intakeAdmin: 'off' } } })).rejects.toMatchObject({ code: 'INTAKE_OFF_CONFIRM', statusCode: 400 });
    expect(hook).not.toHaveBeenCalled();
    await s.update(ADMIN, { ministryConfig: { modules: { intakeAdmin: 'off' } }, confirmIntakeOff: true });
    expect(hook).toHaveBeenCalledTimes(1);
    await s.update(ADMIN, { ministryConfig: { modules: { intakeAdmin: 'off' } } });
    expect(hook).toHaveBeenCalledTimes(1);
    expect((await repo.getSettings()).ministryConfig.modules.intakeAdmin).toBe('off');
    await expect(s.update(ADMIN, { ministryConfig: { modules: { intakeAdmin: 'shadow' } } })).rejects.toBeTruthy();
  });
});

void clone;

describe('consent hub (2026-10-23): person and family on list rows; 28-day keep', () => {
  it('intake rows carry the student profile id (null before one exists) and the parent form; consent rows their own key', async () => {
    const h = await setup();
    const i = await h.intake.list(ADMIN, { mode: 'intake', date: DATE }) as any;
    expect(i.rows.map((r: any) => [r.title, r.personId, r.family])).toEqual([
      ['Ava Sample', null, SUB_P], ['Liam Example', '9e000000-0000-4000-8000-000000000014', null]]);
    const c = await h.intake.list(ADMIN, { mode: 'consent', date: DATE }) as any;
    expect(c.rows.every((r: any) => r.personId === r.key && r.family === null)).toBe(true);
  });
  it('a 27-day-old date survives the purge; at 29 days its done rows go, the unprocessed row stays listed', async () => {
    const h = await setup();
    h.clock.now = new Date(NOW.getTime() + 27 * 864e5);
    await h.intake.list(ADMIN, { mode: 'intake' });
    expect((await h.intakeRepo.rows('intake', DATE)).length).toBe(2);
    h.clock.now = new Date(NOW.getTime() + 29 * 864e5 + 2 * 3_600_000);
    const l = await h.intake.list(ADMIN, { mode: 'intake' }) as any;
    expect((await h.intakeRepo.rows('intake', DATE)).map((r) => r.status)).toEqual(['needs-you']);
    expect(l.dates.map((x: any) => [x.date, x.counts])).toEqual([[DATE, { needsYou: 1, waiting: 0, ready: 0, done: 0, declined: 0 }]]);
    h.clock.now = new Date(NOW.getTime() + 30 * 864e5 + 4 * 3_600_000); // the row is processed: the console pushes it done
    const p = fx('push-intake.json'); p.takenAt = h.clock.now.toISOString(); p.rows = p.rows.filter((r: any) => r.key === SUB_S).map((r: any) => ({ ...r, status: 'done' }));
    await h.sync.push('intakePlan', p);
    h.clock.now = new Date(h.clock.now.getTime() + 2 * 3_600_000);
    await h.intake.list(ADMIN, { mode: 'intake' });
    expect(await h.intakeRepo.rows('intake', DATE)).toEqual([]);
    h.clock.now = new Date(NOW.getTime() + 57 * 864e5); // 8 weeks: an unprocessed consent row can no longer be refreshed, so it goes
    await h.intake.list(ADMIN, { mode: 'intake' });
    expect([await h.intakeRepo.rows('consent', DATE), await h.intakeRepo.dates()]).toEqual([[], []]);
  });
});

describe('isWaiting (13 Nov 2026)', () => {
  it('a needs-you row held for replies is Waiting; any other row is not', async () => {
    const { isWaiting } = await import('../services/link-intake.service');
    expect(isWaiting({ status: 'needs-you', reason: 'Waiting for replies until Friday 6 am' })).toBe(true);
    expect(isWaiting({ status: 'needs-you', reason: 'Same person?' })).toBe(false);
    expect(isWaiting({ status: 'ready', reason: 'Waiting for replies until Friday 6 am' })).toBe(false);
  });
});

describe('rev 24: intakeMark (Decline / Undo) and declined plan rows', () => {
  const markP = (over: Record<string, unknown> = {}) => ({ mode: 'intake', date: DATE, row: SUB_S, mark: 'decline', ...over });
  it('decline then undo are queued for the row (admin only, no note), dedupe im:<mode>:<date>:<row>, the newer supersedes the pending one', async () => {
    const h = await setup();
    const d = await one(h, act('intakeMark', markP()));
    expect(d.outcome).toBe('saved');
    expect(dedupeKey('intakeMark', markP())).toBe(`im:intake:${DATE}:${SUB_S}`);
    const u2 = await one(h, act('intakeMark', markP({ mark: 'undo' })));
    expect(u2.outcome).toBe('saved');
    expect((await h.link.getAction(d.id))!.status).toBe('cancelled'); // superseded while pending
    const open = (await h.link.listActions({ types: ['intakeMark'] })).filter((r) => r.status === 'pending');
    expect(open.map((r) => (r.payload as any).mark)).toEqual(['undo']);
    // shown on the row's actions, taken by payload.mode
    const l = await h.intake.list(ADMIN, { mode: 'intake', date: DATE }) as any;
    expect(l.rows[0].actions.map((a: any) => a.type)).toEqual(['intakeMark']);
    expect(((await h.intake.list(ADMIN, { mode: 'consent', date: DATE })) as any).rows.every((r: any) => r.actions.length === 0)).toBe(true);
  });
  it('refused: a date or row not in the plan, a note; works on a stale plan (no staleness check)', async () => {
    const h = await setup();
    expect(await one(h, act('intakeMark', markP({ row: u(9) })))).toMatchObject({ outcome: 'refused', code: 'BAD_REQUEST' });
    expect(await one(h, act('intakeMark', markP({ date: '2026-10-09' })))).toMatchObject({ outcome: 'refused', code: 'BAD_REQUEST' });
    expect(await one(h, act('intakeMark', markP(), 'a note'))).toMatchObject({ outcome: 'refused', code: 'BAD_REQUEST' });
    expect(await one(h, act('intakeMark', markP({ mode: 'consent', row: u(9) })))).toMatchObject({ outcome: 'refused', code: 'BAD_REQUEST' });
    h.clock.now = new Date(Date.parse('2026-10-16T09:41:00.000Z') + INTAKE_STALE_MS + 60_000);
    expect((await one(h, act('intakeMark', markP()))).outcome).toBe('saved');
    expect((await one(h, act('intakeMark', markP({ mode: 'consent', row: P_STU })))).outcome).toBe('saved');
  });
  it('22 Nov: mode form (an unmatched consent form) needs no plan date or row', async () => {
    const h = await setup();
    expect((await one(h, act('intakeMark', markP({ mode: 'form', date: '2026-08-14', row: u(9) })))).outcome).toBe('saved');
    expect(await one(h, act('intakeMark', markP({ mode: 'nope' })))).toMatchObject({ outcome: 'refused' });
    expect(await one(h, act('intakeMark', markP({ mode: 'form', date: '2026-08-14', row: u(9) }), 'a note'))).toMatchObject({ outcome: 'refused', code: 'BAD_REQUEST' });
  });
  it('a pending mark is cancelled by the Off save like the other intake rows', async () => {
    const h = await setup();
    const r = await one(h, act('intakeMark', markP()));
    await h.intake.off();
    expect((await h.link.getAction(r.id))!.status).toBe('cancelled');
  });
  it('a pushed declined row is stored, listed with declined: true and left out of the counts (shown apart)', async () => {
    const h = await setup();
    expect(await h.sync.push('intakePlan', fx('push-intake-rev24.json'))).toEqual({ applied: true, rows: 2 });
    const dates = ((await h.intake.list(ADMIN, { mode: 'intake' })) as any).dates;
    expect(dates[0].counts).toEqual({ needsYou: 0, waiting: 0, ready: 0, done: 1, declined: 1 });
    const l = await h.intake.list(ADMIN, { mode: 'intake', date: DATE }) as any;
    expect(l.rows.map((r: any) => [r.title, r.declined])).toEqual([['Ava Sample', true], ['Liam Example', false]]);
    expect((await h.intake.row(ADMIN, { mode: 'intake', date: DATE, key: SUB_S })).row.declined).toBe(true);
  });
  // ---- L2 T17 (CH-X2, CH-B2, RB-X2): YS owns the Decline ----
  const declinedOf = async (h: Hx, mode: 'intake' | 'consent', key: string) => (await h.intakeRepo.rows(mode, DATE)).find((r) => r.key === key)!.declined;
  let tick = 0;
  const repush = (h: Hx, mutate: (b: any) => void = () => {}) => {
    const b = fx('push-intake.json'); b.takenAt = new Date(Date.parse(b.takenAt) + (++tick) * 1000).toISOString(); mutate(b);
    return h.sync.push('intakePlan', b);
  };
  it('T17: a decline accepted in the batch shows declined on the next list(), with no console push', async () => {
    const h = await setup();
    expect((await one(h, act('intakeMark', markP()))).outcome).toBe('saved');
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(true);
    const l = await h.intake.list(ADMIN, { mode: 'intake', date: DATE }) as any;
    expect(l.rows.find((r: any) => r.key === SUB_S).declined).toBe(true);
    expect((await one(h, act('intakeMark', markP({ mode: 'consent', row: P_STU })))).outcome).toBe('saved');
    expect(await declinedOf(h, 'consent', P_STU)).toBe(true);
  });
  it('T17: a push without the flag keeps it; a push with the flag turns a known row on; a new key is seeded from the push', async () => {
    const h = await setup();
    await one(h, act('intakeMark', markP()));
    await h.link.cancelPending((await h.link.listActions({ types: ['intakeMark'], statuses: ['pending'] }))[0]!.id); // the console took it
    expect(await repush(h)).toMatchObject({ applied: true });
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(true);
    const other = fx('push-intake.json').rows[1]?.key as string | undefined;
    if (other) {
      expect(await declinedOf(h, 'intake', other)).toBe(false);
      await repush(h, (b) => { b.rows[1].declined = true; });
      expect(await declinedOf(h, 'intake', other)).toBe(true);
    }
    const h2 = await setup({ push: false });
    await repush(h2, (b) => { b.rows[0].declined = true; });
    expect(await declinedOf(h2, 'intake', SUB_S)).toBe(true);
  });
  it('T17: with an undo open, a pushed flag does not turn it back on; undo then a clean push stays off', async () => {
    const h = await setup();
    await one(h, act('intakeMark', markP()));
    await one(h, act('intakeMark', markP({ mark: 'undo' })));
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(false);
    await repush(h, (b) => { b.rows[0].declined = true; }); // the console's old mark, before it took the undo
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(false);
    for (const r of await h.link.listActions({ types: ['intakeMark'], statuses: ['pending'] })) await h.link.cancelPending(r.id);
    await repush(h);
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(false);
  });
  it('L2 fix X2-1: an undo the console already answered (sent) still wins over a stale pushed flag; a later Decline turns it on', async () => {
    const h = await setup();
    await one(h, act('intakeMark', markP()));
    const un = await one(h, act('intakeMark', markP({ mark: 'undo' })));
    await h.link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true,
      pollSeconds: 60, capabilities: INTAKE_CAPS, linkRev: 29 }, max: 5, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
    await h.link.applyResults(CONSOLE, [{ id: un.id, outcome: 'already' }], NOW);
    expect((await h.link.getAction(un.id))!.status).toBe('sent');
    await repush(h, (b) => { b.rows[0].declined = true; }); // a stale console plan that still carries the old mark
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(false);
    await one(h, act('intakeMark', markP()));
    await repush(h, (b) => { b.rows[0].declined = true; });
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(true);
  });
  it('L2 fix X2-2: a refused Decline puts the row back; a refused Undo puts the Decline back; a newer mark is left alone', async () => {
    const h = await setup();
    const dec = await one(h, act('intakeMark', markP()));
    const MK = () => CLAIM4({ linkRev: 29, capabilities: { ...CLAIM4().capabilities, intakeMark: 'live' } });
    await h.sync.claim(MK());
    await h.sync.result({ contractVersion: 1, consoleId: CONSOLE, results: [{ id: dec.id, outcome: 'refused', reason: 'plan-changed' }] });
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(false);
    await one(h, act('intakeMark', markP()));
    const un = await one(h, act('intakeMark', markP({ mark: 'undo' })));
    await h.sync.claim(MK());
    await h.sync.result({ contractVersion: 1, consoleId: CONSOLE, results: [{ id: un.id, outcome: 'refused', reason: 'locked' }] });
    // IA-102: the second Decline was superseded (cancelled) by the Undo, so no mark reached the console: back to before the first Decline
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(false);
  });
  // IA-102: a refused Decline + Undo pair falls back to the newest non-refused mark; with none, to the state before the run.
  // A mark on a row whose earlier mark is claimed is refused at the door, so the pair is answered one after the other.
  const pair = async (decOutcome: Record<string, unknown>) => {
    const h = await setup();
    const MK = () => CLAIM4({ linkRev: 29, capabilities: { ...CLAIM4().capabilities, intakeMark: 'live' } });
    const dec = await one(h, act('intakeMark', markP()));
    await h.sync.claim(MK());
    await h.sync.result({ contractVersion: 1, consoleId: CONSOLE, results: [{ id: dec.id, ...decOutcome }] });
    const un = await one(h, act('intakeMark', markP({ mark: 'undo' })));
    expect(un.outcome).toBe('saved');
    await h.sync.claim(MK());
    await h.sync.result({ contractVersion: 1, consoleId: CONSOLE, results: [{ id: un.id, outcome: 'refused', reason: 'locked' }] });
    return { h, dec: dec.id, un: un.id };
  };
  it('IA-102: Decline then Undo, both refused -> not declined', async () => {
    const { h } = await pair({ outcome: 'refused', reason: 'locked' });
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(false);
  });
  it('IA-102: refused in the other order', async () => {
    const { h, dec, un } = await pair({ outcome: 'refused', reason: 'locked' });
    await h.intakeRepo.setDeclined('intake', DATE, SUB_S, true); // a stale flag, then the refusals re-posted Undo first (the sweep)
    await revertRefusedMarks(h.link, h.intakeRepo, [un, dec]);
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(false);
  });
  it('IA-102: a sent Decline under a refused Undo stays declined', async () => {
    const { h } = await pair({ outcome: 'sent', sentLogKey: 'k0' });
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(true);
  });
  it('L2 fix X2-2: a Decline the too-old sweep refuses puts the row back', async () => {
    const h = await setup();
    await one(h, act('intakeMark', markP()));
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(true);
    h.clock.now = new Date(NOW.getTime() + 25 * 3_600_000);
    await h.sync.claim(CLAIM4());
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(false);
  });
  it('L2 fix X2-5: when setDeclined fails after the insert, the client retry of the same id (replay) sets it', async () => {
    const h = await setup();
    const real = h.intakeRepo.setDeclined.bind(h.intakeRepo);
    h.intakeRepo.setDeclined = async () => { throw new Error('db blip'); };
    const it1 = act('intakeMark', markP());
    await batch(h, [it1]).catch(() => {});
    h.intakeRepo.setDeclined = real;
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(false);
    expect((await one(h, it1)).outcome).toBe('replay');
    expect(await declinedOf(h, 'intake', SUB_S)).toBe(true);
  });
  it('T17: intakeSave, consentSave, intakeText and consentChoice on a declined row are refused; intakeMark is not (consentApprove never reaches checkIntakeItem)', async () => {
    const h = await setup();
    await one(h, act('intakeMark', markP()));
    await one(h, act('intakeMark', markP({ mode: 'consent', row: P_STU })));
    const msg = 'This one is declined. Undo the decline first.';
    expect(await one(h, act('intakeSave', saveP()))).toMatchObject({ outcome: 'refused', code: 'BAD_REQUEST', message: msg });
    expect(await one(h, act('intakeText', { date: DATE, row: SUB_S, key: row1().steps[4].key }))).toMatchObject({ outcome: 'refused', message: msg });
    expect(await one(h, act('consentSave', { date: DATE, row: P_STU, confirmed: keysOf(fx('push-consent.json').rows[0]) }))).toMatchObject({ outcome: 'refused', message: msg });
    await expect(checkIntakeItem(h.intakeRepo, 'consentChoice', { date: DATE, row: P_STU, choice: 'visitor' }, null, NOW)).rejects.toThrow(msg);
    expect((await one(h, act('intakeMark', markP({ mark: 'undo' })))).outcome).toBe('saved');
    expect((await one(h, act('intakeSave', saveP()))).outcome).toBe('saved');
  });
  it('T17 (OP-7): mode form and mark later never touch declined', async () => {
    const h = await setup();
    await one(h, act('intakeMark', markP({ mode: 'form', date: '2026-08-14', row: u(9) })));
    await one(h, act('intakeMark', markP({ mark: 'later' })));
    expect((await h.intakeRepo.rows('intake', DATE)).some((r) => r.declined)).toBe(false);
  });
  it('T17: in memory, setDeclined and replace in either order hold the OR rule', async () => {
    for (const order of ['mark-first', 'push-first']) {
      const h = await setup();
      const push = () => repush(h);
      const mark = () => h.intakeRepo.setDeclined('intake', DATE, SUB_S, true);
      if (order === 'mark-first') { await mark(); await push(); } else { await push(); await mark(); }
      expect(await declinedOf(h, 'intake', SUB_S)).toBe(true);
      expect(await h.intakeRepo.setDeclined('intake', DATE, u(9), true)).toBe(false); // no such row
    }
  });
  it('T17 rollback safety (F-02): after a decline and after an undo the intakeMark is still queued for the console and handed out', async () => {
    for (const mark of ['decline', 'undo']) {
      const h = await setup();
      const r = await one(h, act('intakeMark', markP({ mark })));
      const q = await h.link.listActions({ types: ['intakeMark'], statuses: ['pending'] });
      expect(q.map((x) => [x.id, x.payload])).toEqual([[r.id, markP({ mark })]]);
      const got = await h.link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true,
        pollSeconds: 60, capabilities: INTAKE_CAPS, linkRev: 28 }, max: 5, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
      expect(got.map((c) => c.row.id)).toContain(r.id);
    }
  });
  it('an unclear result carries the family name, kept on the row and used as its target name', async () => {
    const h = await setup();
    const r = await one(h, act('intakeSave', saveP()));
    const [c] = (await h.link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true,
      pollSeconds: 60, capabilities: INTAKE_CAPS, linkRev: 24 }, max: 3, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 }));
    expect(c!.row.id).toBe(r.id);
    await h.link.applyResults(CONSOLE, [{ id: r.id, outcome: 'unclear', sentLogKey: 'k', name: 'Ava Sample' }], NOW);
    expect((await h.link.getAction(r.id))!.resultName).toBe('Ava Sample');
  });
});

// ---------------------------------------------------------------- auto run picker (Task 2)

describe('auto run picker', () => {
  const MORE = { snapshot: async () => ({}), flows: async () => ({ rows: [] }) };
  const QUAD = actor(u(3), 'quad');
  const K = [u(801), u(802), u(803)];
  // Three ready intake rows (same shape as the fixture's first row, ready and with no holds) on DATE; `held` turns the last one needs-you.
  const readyPlan = (held = false) => {
    const b = clone(fx('push-intake.json')); b.takenAt = new Date(NOW.getTime() - 60_000).toISOString();
    const t = row1();
    b.rows = K.map((key, i) => ({ ...clone(t), key, title: ['Sample, Sample', 'Dummyton, Dummyton', 'Codeman, Codeman'][i], status: held && i === 2 ? 'needs-you' : 'ready',
      holds: held && i === 2 ? [{ role: 'student', text: 'Profile archived' }] : [], verdicts: [], match: { ...t.match, parentSub: null } }));
    return b;
  };
  async function seeded(held = false) {
    const h = await setup({ push: false });
    await h.sync.push('intakePlan', readyPlan(held));
    return h;
  }
  it('hub().bulk counts the picker rows list-level; autoRun is null without the dep', async () => {
    const h = await seeded();
    const r = await h.intake.hub(ADMIN, {}, MORE);
    expect(r.bulk!.save[DATE]).toEqual({ n: 3, assume: 0 });
    const lists = r.lists as any;
    expect(candidates(lists, 'save', dncTest([])).length).toBe(3);
    expect(r.autoRun).toBeNull();
  });
  it('pick reads the details one at a time and returns every ready row as an item', async () => {
    const h = await seeded();
    let live = 0, max = 0;
    const real = h.intakeRepo.detail.bind(h.intakeRepo);
    vi.spyOn(h.intakeRepo, 'detail').mockImplementation(async (m, d, k) => {
      max = Math.max(max, ++live);
      await new Promise((r) => setTimeout(r, 5));
      try { return await real(m, d, k); } finally { live--; }
    });
    const r = await h.intake.pick('save', { date: DATE });
    expect(max).toBe(1);
    expect(r.items.length).toBe(3);
    expect(r.skipped).toEqual([]);
    expect(r.items[0]!.payload).toMatchObject({ date: DATE, one: false });
    expect((await h.intake.pick('save', { date: '2026-01-01' })).items).toEqual([]);
  });
  it('pickFor: admin only, the intake module for save / text, and the query is parsed', async () => {
    const h = await seeded();
    await expect(h.intake.pickFor(QUAD, { kind: 'save', date: DATE })).rejects.toBeInstanceOf(ForbiddenError);
    expect((await h.intake.pickFor(ADMIN, { kind: 'save', date: DATE })).items.length).toBe(3);
    await expect(h.intake.pickFor(ADMIN, { kind: 'nope' })).rejects.toThrow();
    await expect(h.intake.pickFor(ADMIN, { kind: 'save', date: 'x' })).rejects.toThrow();
  });
  it('counts(date): one ready, one held and one sent-save row', async () => {
    const h = await seeded(true);
    // the first row's save went (sent): it is neither a save nor a look
    const r = await one(h, act('intakeSave', { date: DATE, row: K[0], confirmed: keysOf(row1()).slice(0, 1), one: false }));
    const [c] = await h.link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true,
      pollSeconds: 60, capabilities: INTAKE_CAPS, linkRev: 24 }, max: 3, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
    expect(c!.row.id).toBe(r.id);
    await h.link.applyResults(CONSOLE, [{ id: r.id, outcome: 'sent', sentLogKey: 'k' }], NOW);
    h.clock.now = new Date(NOW.getTime() + 3000); // past the 2.5 s list cache
    expect(await h.intake.counts(DATE)).toEqual({ save: 1, text: 0, needLook: 1 });
  });
});

describe('B1: Decline cancels waiting work', () => {
  const markP = (over: Record<string, unknown> = {}) => ({ mode: 'intake', date: DATE, row: SUB_S, mark: 'decline', ...over });
  const textP = () => ({ date: DATE, row: SUB_S, key: row1().steps[4].key });
  const consentP = () => ({ date: DATE, row: P_STU, confirmed: keysOf(fx('push-consent.json').rows[0]) });
  const status = async (h: Hx, id: string) => (await h.link.getAction(id))!.status;
  const choice = (h: Hx, id: string) => h.link.insertAction({ id, type: 'consentChoice', payload: { date: DATE, row: P_STU, choice: 'visitor' }, note: null,
    dedupeKey: dedupeKey('consentChoice', { date: DATE, row: P_STU, choice: 'visitor' }), serviceDate: DATE, studentId: null, personId: null,
    createdBy: ADMIN_ID, leaderId: null, leaderName: null } as never);
  const claim = (h: Hx) => h.link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true,
    pollSeconds: 60, capabilities: INTAKE_CAPS, linkRev: 28 }, max: 9, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });

  it('pending save and text of the declined row end cancelled; the result says how many; another row, the other mode and the key are free', async () => {
    const h = await setup();
    const s = await one(h, act('intakeSave', saveP())), t = await one(h, act('intakeText', textP()));
    const c = await one(h, act('consentSave', consentP()));
    const mk = await one(h, act('intakeMark', markP()));
    expect(mk).toMatchObject({ outcome: 'saved', cancelled: 2, inFlight: 0 });
    expect([await status(h, s.id), await status(h, t.id), await status(h, c.id)]).toEqual(['cancelled', 'cancelled', 'pending']);
    expect(await one(h, act('intakeSave', saveP()))).toMatchObject({ outcome: 'refused', message: 'This one is declined. Undo the decline first.' });
    expect((await one(h, act('intakeMark', markP({ mark: 'undo' })))).outcome).toBe('saved');
    expect(await status(h, s.id)).toBe('cancelled'); // undo does not bring it back
    expect((await one(h, act('intakeSave', saveP()))).outcome).toBe('saved'); // the key is free
  });
  it('consent mode: a pending consentSave and consentChoice are cancelled', async () => {
    const h = await setup();
    const c = await one(h, act('consentSave', consentP()));
    await choice(h, nid());
    const ch = (await h.link.listActions({ types: ['consentChoice'] }))[0]!;
    expect(await one(h, act('intakeMark', markP({ mode: 'consent', row: P_STU })))).toMatchObject({ cancelled: 2, inFlight: 0 });
    expect([await status(h, c.id), await status(h, ch.id)]).toEqual(['cancelled', 'cancelled']);
  });
  it('a claimed save cannot be stopped: counted inFlight, and the console result still applies', async () => {
    const h = await setup();
    const s = await one(h, act('intakeSave', saveP()));
    await claim(h);
    expect(await status(h, s.id)).toBe('claimed');
    expect(await one(h, act('intakeMark', markP()))).toMatchObject({ cancelled: 0, inFlight: 1 });
    expect(await status(h, s.id)).toBe('claimed');
    await h.link.applyResults(CONSOLE, [{ id: s.id, outcome: 'sent', sentLogKey: 'k' }], NOW);
    expect(await status(h, s.id)).toBe('sent');
  });
  // IA-2: a consent Decline also cancels that person's waiting form approve and form fix (keyed by the payload's personId).
  const formRow = (h: Hx, type: 'consentApprove' | 'consentFix', personId: string | null, decision = 'approve') => {
    const sub = nid(), payload = type === 'consentFix' ? { personId, subId: sub } : { subId: sub, block: 0, personId, decision };
    return h.link.insertAction({ id: nid(), type, payload, note: null, dedupeKey: dedupeKey(type, payload), serviceDate: DATE, studentId: null, personId,
      createdBy: ADMIN_ID, leaderId: null, leaderName: null } as never);
  };
  it('IA-2: a consent Decline cancels that person\'s pending approve and fix; another person, an unlinked approve and an intake Decline leave them', async () => {
    const h = await setup();
    const a = await formRow(h, 'consentApprove', P_STU), f = await formRow(h, 'consentFix', P_STU);
    const other = await formRow(h, 'consentApprove', u(77)), unl = await formRow(h, 'consentApprove', null, 'decline');
    expect(await one(h, act('intakeMark', markP({ mark: 'decline' })))).toMatchObject({ cancelled: 0 }); // the intake row of another key: nothing
    expect([await status(h, a.id), await status(h, f.id)]).toEqual(['pending', 'pending']);
    expect(await one(h, act('intakeMark', markP({ mode: 'consent', row: P_STU })))).toMatchObject({ cancelled: 2, inFlight: 0 });
    expect([await status(h, a.id), await status(h, f.id), await status(h, other.id), await status(h, unl.id)]).toEqual(['cancelled', 'cancelled', 'pending', 'pending']);
  });
  it('IA-2: a claimed approve is counted inFlight, not cancelled', async () => {
    const h = await setup();
    const a = await formRow(h, 'consentApprove', P_STU);
    await h.link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true, pollSeconds: 60,
      capabilities: { ...BASE_CAPS, consentApprove: 'live', intakeMark: 'live' }, linkRev: 28 }, max: 9, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
    expect(await status(h, a.id)).toBe('claimed');
    expect(await one(h, act('intakeMark', markP({ mode: 'consent', row: P_STU })))).toMatchObject({ cancelled: 0, inFlight: 1 });
    expect(await status(h, a.id)).toBe('claimed');
  });
  it('fix 1: cancelWaiting failed half-way, the console answered the mark, the same-id retry cancels the rest', async () => {
    const h = await setup();
    const s1 = await one(h, act('intakeSave', saveP())), t1 = await one(h, act('intakeText', textP()));
    const real = h.link.cancelPending.bind(h.link);
    let n = 0;
    h.link.cancelPending = async (id: string, by: string) => { if (++n === 2) throw new Error('db blip'); return real(id, by); };
    const m = act('intakeMark', markP());
    await batch(h, [m]).catch(() => {});
    h.link.cancelPending = real;
    expect([await status(h, s1.id), await status(h, t1.id)].filter((x) => x === 'cancelled')).toHaveLength(1);
    await h.link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true, pollSeconds: 60, capabilities: { ...BASE_CAPS, intakeMark: 'live' }, linkRev: 28 }, max: 9, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 }); // only the mark goes to the console, which answers it
    await h.link.applyResults(CONSOLE, [{ id: m.id, outcome: 'already' }], NOW);
    expect(await one(h, m)).toMatchObject({ outcome: 'replay', cancelled: 1, inFlight: 0 });
    expect([await status(h, s1.id), await status(h, t1.id)]).toEqual(['cancelled', 'cancelled']);
  });
  it('replaying the same mark id returns zero counts and changes nothing; an Undo cancels nothing', async () => {
    const h = await setup();
    const s = await one(h, act('intakeSave', saveP()));
    const m = act('intakeMark', markP());
    expect(await one(h, m)).toMatchObject({ cancelled: 1 });
    expect(await one(h, m)).toMatchObject({ outcome: 'replay', cancelled: 0, inFlight: 0 });
    expect(await status(h, s.id)).toBe('cancelled');
    const h2 = await setup();
    const s2 = await one(h2, act('intakeSave', saveP()));
    const u2 = await one(h2, act('intakeMark', markP({ mark: 'undo' })));
    expect(u2.cancelled).toBeUndefined();
    expect(await status(h2, s2.id)).toBe('pending');
  });
});

// Rev 36 part D / E: Elvanto can hide forms behind a remembered filter, so an empty push proves nothing by itself.
describe('an emptied week', () => {
  const empty = (o: Record<string, unknown> = {}) => ({ ...fx('push-intake.json'), takenAt: '2026-10-16T09:45:00.000Z', rows: [], ...o });
  const at = async (h: Hx, mode: 'intake' | 'consent' = 'intake', date = DATE) => (await h.intakeRepo.dates(mode)).find((x) => x.date === date);
  const put = (h: Hx, mode: 'intake' | 'consent', date: string, takenAt: string, rows: unknown[] = []) =>
    h.intakeRepo.replace(mode, { date, takenAt, consoleId: CONSOLE, cut: false, inputs: null }, rows as never);
  const wr = (key: string, status: string) => ({ key, status, title: 'Codeman Sample', reason: '', outcome: '', fromApp: false, hasText: false, personId: null, family: null, detail: null });
  const DAY = 86_400_000;

  it('unfinished rows and no proof: the week is kept with its old read time, logged, and the ask is answered', async () => {
    const h = await setup();
    const was = await at(h);
    h.clock.now = new Date('2026-10-16T09:44:00.000Z');
    await h.intakeRepo.askRefresh('intake', DATE);
    expect(await h.sync.push('intakePlan', empty())).toEqual({ applied: false });
    expect(await h.intakeRepo.rows('intake', DATE)).toHaveLength(2);
    expect(await at(h)).toEqual(was); // takenAt unchanged; the ask gone, or the console would read the week again each minute for 20 min
    expect(h.errorLog.record).toHaveBeenCalledWith({ category: 'link', code: 'push-empty-week', route: 'intakePlan', role: 'console', count: 1 });
  });
  it('listsOk (the console proved its lists), or nothing unfinished (done or declined): it clears', async () => {
    const a = await setup();
    expect(await a.sync.push('intakePlan', empty({ listsOk: true }))).toEqual({ applied: true, rows: 0 });
    const b = await setup();
    await b.intakeRepo.setDeclined('intake', DATE, SUB_S, true);
    expect(await b.sync.push('intakePlan', empty())).toEqual({ applied: true, rows: 0 });
    expect(await b.intakeRepo.rows('intake', DATE)).toEqual([]);
  });
  it('listsOk false (not proved yet): a push without most of the week is refused too; proved, an older console, or a few rows fewer is taken', async () => {
    const go = async (o: Record<string, unknown>, held: number) => {
      const h = await setup({ push: false });
      await put(h, 'intake', DATE, '2026-10-16T09:00:00.000Z', Array.from({ length: held }, (_, i) => wr(u(i + 1), i ? 'done' : 'ready')));
      const r = await h.sync.push('intakePlan', { ...fx('push-intake.json'), takenAt: '2026-10-16T09:45:00.000Z', ...o });
      return [r.applied, (await h.intakeRepo.rows('intake', DATE)).length];
    };
    expect(await go({ listsOk: false }, 25)).toEqual([false, 25]);
    expect(await go({}, 25)).toEqual([true, 2]);
    expect(await go({ listsOk: false }, 4)).toEqual([true, 2]);
  });
  it('a consent week before its cut-off is exempt; after it, not', async () => {
    const h = await setup(), early = '2026-10-23';
    await put(h, 'consent', early, '2026-10-16T09:00:00.000Z', [wr(u(1), 'ready')]);
    expect(await h.sync.push('consentPlan', { ...fx('push-consent.json'), date: early, takenAt: '2026-10-16T09:45:00.000Z', rows: [] })).toEqual({ applied: true, rows: 0 });
    expect(await h.sync.push('consentPlan', { ...fx('push-consent.json'), takenAt: '2026-10-16T09:45:00.000Z', rows: [] })).toEqual({ applied: false });
  });
  it('Supabase: the same rule, inside the lock and before the delete', () => {
    const src = readFileSync(join(__dirname, '..', 'repositories', 'supabase', 'supabase.link-intake.ts'), 'utf8').replace(/\s+/g, ' ');
    const i = src.indexOf("status <> 'done' and not declined");
    expect(i).toBeGreaterThan(src.indexOf('pg_advisory_xact_lock'));
    expect(i).toBeLessThan(src.indexOf('delete from link_intake_rows'));
    expect(src).toContain('and (row_count > 0 or taken_at is null or date < ${openBefore})');
  });

  const asks = async (h: Hx) => { await h.intake.hint(await h.settings.getSettings()); return (await h.intake.hint(await h.settings.getSettings())).refresh; };
  it('is asked for again once a day, one week a claim', async () => {
    const h = await setup({ push: false }), W = { mode: 'consent', date: '2026-10-09' };
    await put(h, 'consent', W.date, '2026-10-14T00:00:00.000Z');
    expect(await asks(h)).toEqual([W]);
    h.clock.now = new Date(NOW.getTime() + DAY - 60_000);
    expect(await asks(h)).toEqual([]);
    h.clock.now = new Date(NOW.getTime() + DAY);
    expect(await asks(h)).toEqual([W]);
  });
  it('never: a week with rows, one read under a day ago, one before its cut-off, one over 8 weeks old, in the service window, or with Intakes off', async () => {
    const h = await setup({ push: false }), OLD = '2026-10-14T00:00:00.000Z';
    await put(h, 'consent', '2026-10-02', OLD, [wr(u(1), 'done')]);
    await put(h, 'consent', '2026-10-09', '2026-10-16T00:00:00.000Z');
    await put(h, 'consent', '2026-10-23', OLD);
    await put(h, 'consent', '2026-08-14', OLD);
    expect(await asks(h)).toEqual([]);
    await put(h, 'intake', '2026-10-02', OLD);
    const s = await h.settings.getSettings();
    await h.intake.hint(s, undefined, true);
    await h.intake.hint({ ...s, ministryConfig: { ...s.ministryConfig, modules: { ...s.ministryConfig.modules, intakeAdmin: 'off' } } });
    expect((await at(h, 'intake', '2026-10-02'))!.refreshAskedAt).toBeNull();
    expect(await asks(h)).toEqual([{ mode: 'intake', date: '2026-10-02' }]);
  });
  it('the 28-day purge keeps an emptied date (gone = finished), a finished one goes; both are gone at 8 weeks', async () => {
    const h = await setup({ push: false }), OLD = '2026-09-10T00:00:00.000Z';
    await put(h, 'consent', '2026-09-04', OLD);
    await put(h, 'consent', '2026-08-28', OLD, [wr(u(1), 'done')]);
    await h.intakeRepo.purge('2026-09-18', '2026-08-21');
    expect((await h.intakeRepo.dates()).map((x) => x.date)).toEqual(['2026-09-04']);
    await h.intakeRepo.purge('2026-09-18', '2026-09-11');
    expect(await h.intakeRepo.dates()).toEqual([]);
  });
});

// ---------------------------------------------------------------- 25 Dec 2026: stepsLeft / parentId (0078) and the do-not-contact check on a parent text

describe('parent texts: stepsLeft, one text per parent, do not contact', () => {
  const OLD = '2026-10-09', PAR = u(901), KID = u(902), SIB = u(903), K1 = u(911), K2 = u(912);
  const TEXT = row1().steps[4].key as string;
  type Mk = { key: string; title?: string; student?: string | null; parent?: string | null; family?: string | null; left?: boolean; textKey?: string; status?: string; holds?: string[] };
  const prof = (id: string | null | undefined) => (id ? { id, name: 'Sample Sample', archived: false } : null);
  /** A pushed row: the student steps done (or one left), the parent text to do. */
  const mk = (o: Mk) => {
    const r = clone(row1());
    return { ...r, key: o.key, title: o.title ?? 'Sample, Codeman', status: o.status ?? 'ready', holds: (o.holds ?? []).map((text) => ({ role: 'student', text })), verdicts: [],
      match: { ...r.match, parentSub: o.family ?? null }, profiles: { student: prof(o.student), parent: prof(o.parent) },
      steps: r.steps.map((s: any, i: number) => ({ ...s, key: i === 4 ? o.textKey ?? s.key : s.key, state: i === 4 ? 'todo' : i === 0 && o.left ? 'todo' : 'done' })) };
  };
  const pushRows = (h: Hx, date: string, rows: unknown[]) => h.sync.push('intakePlan', { ...fx('push-intake.json'), date, takenAt: new Date(h.clock.now.getTime() - 60_000).toISOString(), rows });
  const roster = (h: Hx, dnc: string[]) => h.link.replaceMirror('roster', [[KID, 'Codeman'], [SIB, 'Dummyton']].map(([personId, firstName]) =>
    ({ personId, firstName, lastName: 'Sample', gender: null, grade: 8, kind: 'student', consent: dnc.includes(personId!) ? 'contact' : 'ok' })) as never, { takenAt: h.clock.now.toISOString(), consoleId: CONSOLE });
  const textOf = (row: string, date = DATE, key = TEXT) => act('intakeText', { date, row, key });

  it('ingest: stepsLeft is false when only the text is to do, true with a waiting step; only student steps count while waiting for the parent form; parentId is kept', async () => {
    const h = await setup({ push: false });
    const wait = mk({ key: u(922), parent: PAR }); wait.steps[2].state = 'wait';
    const held = mk({ key: u(923), status: 'needs-you', holds: ['Waiting for parent form'] }); held.steps[1].state = 'todo'; // a parent step
    const heldKid = mk({ key: u(924), status: 'needs-you', holds: ['Waiting for parent form'], left: true });
    await pushRows(h, DATE, [mk({ key: u(921), parent: PAR }), wait, held, heldKid]);
    const rows = await h.intakeRepo.rows('intake', DATE), of = (k: string) => rows.find((r) => r.key === k)!;
    expect([921, 922, 923, 924].map((n) => of(u(n)).stepsLeft)).toEqual([false, true, false, true]);
    expect([of(u(921)).parentId, of(u(923)).parentId]).toEqual([PAR, null]);
    await h.sync.push('consentPlan', fx('push-consent.json'));
    expect((await h.intakeRepo.rows('consent', DATE)).every((r) => r.stepsLeft === null && r.parentId === null)).toBe(true);
    const list = await h.intake.list(ADMIN, { mode: 'intake', date: DATE }) as any;
    expect(list.rows.find((r: any) => r.key === u(921))).toMatchObject({ stepsLeft: false, parentId: PAR });
  });
  it('Supabase: both columns are written, listed and read back', () => {
    const src = readFileSync(join(__dirname, '..', 'repositories', 'supabase', 'supabase.link-intake.ts'), 'utf8');
    expect(src).toContain('steps_left: x.stepsLeft ?? null, parent_id: x.parentId ?? null');
    expect(src).toContain('stepsLeft: r.steps_left ?? null, parentId: r.parent_id ?? null');
    expect(src).toMatch(/svc6m, steps_left, parent_id, taken_at, done_at from link_intake_rows/);
  });
  it('rows whose student steps were done in Elvanto: Text all offers them, Save all does not, and the hub counts agree', async () => {
    const h = await setup({ push: false }), keys = [1, 2, 3].map((n) => `complete:parent:${u(930 + n)}`);
    await pushRows(h, DATE, keys.map((textKey, i) => mk({ key: u(941 + i), textKey })));
    expect((await h.intake.pick('text')).items.map((x) => x.payload.key)).toEqual(keys);
    expect((await h.intake.pick('save')).items).toEqual([]);
    expect(await h.intake.counts(DATE)).toMatchObject({ save: 0, text: 3 });
  });
  it('one parent on two week lists: one item, the other named as skipped; after it is queued or sent, none', async () => {
    const h = await setup({ push: false });
    await pushRows(h, OLD, [mk({ key: K1, student: KID })]); // no parent profile on this one: only the step key says it is the same parent
    await pushRows(h, DATE, [mk({ key: K2, title: 'Sample, Dummyton', student: SIB, parent: PAR })]);
    const p = await h.intake.pick('text');
    expect([p.items.length, p.skipped]).toEqual([1, [{ title: 'Sample, Dummyton', why: 'same parent, one text only' }]]);
    const r = await one(h, act('intakeText', p.items[0]!.payload));
    expect(r.outcome).toBe('saved');
    h.clock.now = new Date(NOW.getTime() + 3000); // past the 2.5 s list cache
    expect((await h.intake.pick('text')).items).toEqual([]);
    await h.link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true, pollSeconds: 60, capabilities: INTAKE_CAPS, linkRev: 28 },
      max: 3, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
    await h.link.applyResults(CONSOLE, [{ id: r.id, outcome: 'sent', sentLogKey: 'k' }], NOW);
    h.clock.now = new Date(NOW.getTime() + 6000);
    expect((await h.intake.pick('text')).items).toEqual([]);
    // the single button on the other week's row: the same parent, so nothing new is queued
    expect(await one(h, textOf(K2))).toMatchObject({ outcome: 'duplicate', existingId: r.id });
    // and on the texted row itself, from a phone whose list still shows the button
    expect(await one(h, textOf(K1, OLD), actor(u(7), 'admin'))).toMatchObject({ outcome: 'duplicate', existingId: r.id });
    expect(await h.link.listActions({ types: ['intakeText'] })).toHaveLength(1);
  });
  it('two taps at the same moment on two week lists: one text is queued', async () => {
    const h = await setup({ push: false });
    await pushRows(h, OLD, [mk({ key: K1, parent: PAR })]);
    await pushRows(h, DATE, [mk({ key: K2, parent: PAR })]);
    const r = await Promise.all([one(h, textOf(K1, OLD)), one(h, textOf(K2), actor(u(7), 'admin'))]);
    expect(r.map((x) => x.outcome).sort()).toEqual(['duplicate', 'saved']);
    expect(await h.link.listActions({ types: ['intakeText'] })).toHaveLength(1);
  });
  it('the same text from two logins: the second is a duplicate; the same while the first is unclear', async () => {
    const h = await setup({ push: false }), AD2 = actor(u(7), 'admin');
    await pushRows(h, DATE, [mk({ key: K1, parent: PAR })]);
    const a = await one(h, textOf(K1));
    expect(a.outcome).toBe('saved');
    expect(await one(h, textOf(K1), AD2)).toMatchObject({ outcome: 'duplicate', existingId: a.id });
    await h.link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true, pollSeconds: 60, capabilities: INTAKE_CAPS, linkRev: 28 },
      max: 3, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
    await h.link.applyResults(CONSOLE, [{ id: a.id, outcome: 'unclear', reason: 'not-confirmed', detail: 'x' }] as never, NOW);
    expect((await h.link.getAction(a.id))!.status).toBe('unclear');
    expect(await one(h, textOf(K1), AD2)).toMatchObject({ outcome: 'duplicate', existingId: a.id });
  });
  it.each([
    ['the student', [mk({ key: K1, student: KID })], null],
    ['a brother or sister on the same parent form', [mk({ key: K1, student: KID, family: SUB_P }), mk({ key: K2, title: 'Sample, Dummyton', student: SIB, family: SUB_P })], null],
    ['a brother or sister with the same parent in another week', [mk({ key: K1, student: KID, parent: PAR })], [mk({ key: K2, title: 'Sample, Dummyton', student: SIB, parent: PAR })]],
  ])('a single text is refused when %s is do not contact, and nothing is queued', async (who, now, old) => {
    const h = await setup({ push: false });
    await pushRows(h, DATE, now);
    if (old) await pushRows(h, OLD, old);
    await roster(h, [who === 'the student' ? KID : SIB]);
    expect(await one(h, textOf(K1))).toMatchObject({ outcome: 'refused', code: 'LINK_DNC', message: "Do not contact: this parent can't be texted." });
    expect(await h.link.listActions({ types: ['intakeText'] })).toEqual([]);
  });
  it('another family is unaffected; a roster that cannot be read queues nothing', async () => {
    const h = await setup({ push: false });
    await pushRows(h, DATE, [mk({ key: K1, student: KID, parent: PAR }), mk({ key: K2, title: 'Sample, Dummyton', student: SIB, parent: u(999), textKey: 'complete:parent:other' })]);
    await roster(h, [SIB]);
    expect((await one(h, textOf(K1))).outcome).toBe('saved');
    vi.spyOn(h.link, 'roster').mockRejectedValue(new Error('pool'));
    await one(h, textOf(K2, DATE, 'complete:parent:other')).catch(() => null);
    expect(await h.link.listActions({ types: ['intakeText'] })).toHaveLength(1);
  });
});
