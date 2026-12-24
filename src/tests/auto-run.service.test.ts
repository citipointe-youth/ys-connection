// Auto run, Task 5: the schedule (look + go pushes, missed, prune), Skip, promptHold, state. The save / record pass is Task 6.
import { describe, it, expect } from 'vitest';
import { InMemoryAutoRunRepository, InMemoryNoticePushRepository } from '../repositories/in-memory/in-memory.repositories';
import { MINISTRY_CONFIG_DEFAULTS, MinistryConfigSchema } from '../core/ministry-config';
import { autoId, makeAutoRun, planOf } from '../services/auto-run.service';
import { makeLinkService } from '../services/link.service';
import { makeIntakeService } from '../services/link-intake.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { InMemoryLinkIntakeRepository } from '../repositories/in-memory/link-intake.repository';
import { InMemorySettingsRepository, InMemoryUserRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository } from '../repositories/in-memory';
import type { PushSender } from '../services/push-send';
import { instantOf } from '../services/link-rules';

const VAPID = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:x@example.com' };
const TZ = 'Australia/Brisbane';
const DATE = '2026-12-11'; // a Friday, the service day
const T = instantOf(DATE, '19:45', TZ);
const MIN = 60_000;
const atT = (min: number) => new Date(T + min * MIN);
const SET_OLD = '2026-12-01T00:00:00.000Z'; // saved long before any window
const ADMIN = { id: 'u1', role: 'admin', status: 'active', displayName: 'Admin Login' };
const sub = (id: string, userId: string) => ({ id, userId, endpoint: `https://push.example.com/${id}`, p256dh: 'p', auth: 'a', createdAt: SET_OLD, leaderId: null, bdayOn: true, lgremOn: true });
type Auto = { save?: { at?: string | null; text?: boolean; setAt?: string | null }; record?: { at?: string | null; setAt?: string | null } };

function make(o: { auto?: Auto; env?: Record<string, string>; users?: any[]; needLook?: number; save?: number; failRuns?: boolean; module?: 'on' | 'off'; clock?: number } = {}) {
  let auto: Auto = o.auto ?? { save: { at: '19:45', setAt: SET_OLD } };
  const runs = new InMemoryAutoRunRepository();
  const subs = new InMemoryNoticePushRepository();
  const pushes: any[] = [];
  const logged: any[] = [];
  const refreshed: string[] = [];
  const batches: any[] = [];
  const statuses: Record<string, string> = {};
  const counts = { save: o.save ?? 0, text: 0, needLook: o.needLook ?? 0 };
  const users = o.users ?? [ADMIN];
  const sender: PushSender = async (_s, payload) => { pushes.push(JSON.parse(payload)); };
  const runsRepo = o.failRuns ? { ...runs, get: async () => { throw new Error('db down'); }, prune: async (b: string) => runs.prune(b), latest: runs.latest.bind(runs) } as any : runs;
  const svc = makeAutoRun({
    runs: runsRepo,
    settings: { getSettings: async () => ({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, intakeAdmin: o.module ?? 'on' }, autoRun: MinistryConfigSchema.parse({ autoRun: auto }).autoRun } }) } as any,
    users: { findAll: async () => users as any, findById: async (id: string) => (users.find((u) => u.id === id) ?? null) as any, findByRole: async () => users.filter((u) => u.role === 'admin') as any },
    subs,
    intake: { notReceived: async () => [], pick: async () => ({ items: [], skipped: [] }) as any, counts: async () => ({ ...counts }) },
    intakeRepo: { askRefresh: async (m: string, d: string) => { refreshed.push(`${m}|${d}`); return { asked: true, at: '' }; }, dates: async () => [] },
    link: { batch: async (_a: any, b: any) => { batches.push(b); return { results: b.items.map((i: any) => ({ id: i.id, kind: 'cancel', outcome: 'cancelled' })) }; } } as any,
    linkRepo: { getAction: async (id: string) => ({ id, status: statuses[id] ?? 'pending' }) } as any,
    errorLog: { record: async (r: any) => { logged.push(r); } },
    sender, env: o.env ?? VAPID, clock: () => o.clock ?? T,
  });
  const seedSubs = async () => { await subs.save(sub('d1', 'u1')); };
  return { svc, runs, subs, pushes, logged, refreshed, batches, counts, statuses, seedSubs, setAuto: (a: Auto) => { auto = a; } };
}
const tickAt = (m: ReturnType<typeof make>, min: number) => m.svc.tick(atT(min), Date.now() + 45_000);

describe('auto run: schedule', () => {
  it('planOf: null when off; the service day; at 00:00 plans the next day', () => {
    const cfg = (auto: Auto) => MinistryConfigSchema.parse({ autoRun: auto });
    expect(planOf(cfg({}), 'save', atT(0))).toBeNull();
    expect(planOf(cfg({ save: { at: '19:45' } }), 'save', atT(0))).toEqual({ date: DATE, T });
    expect(planOf(cfg({ save: { at: '19:45' } }), 'save', atT(-31))).toMatchObject({ date: '2026-12-04' }); // before T-30m: last week's day
    const mid = instantOf(DATE, '00:00', TZ); // Fri 00:00: warn Thu 23:30
    expect(planOf(cfg({ save: { at: '00:00' } }), 'save', new Date(mid - 25 * MIN))).toEqual({ date: DATE, T: mid });
  });

  it('T-25m with need-a-look 2: row noticed, one look push, exact copy, no name or kind key', async () => {
    const m = make({ needLook: 2, save: 5 });
    await m.seedSubs();
    await tickAt(m, -25);
    expect((await m.runs.get('save', DATE))).toMatchObject({ state: 'noticed', counts: { needLook: 2 } });
    expect(m.pushes).toEqual([{ title: 'Auto-save', body: 'Auto-save at 19:45: 2 need a look first. Tap to open.', tag: 'autoSave', screen: 'consentweek', mode: 'intake', date: DATE }]);
    expect('kind' in m.pushes[0]).toBe(false);
    expect(m.refreshed).toEqual([`intake|${DATE}`]);
  });

  it('T-25m with need-a-look 0: row noticed, no push', async () => {
    const m = make({ needLook: 0, save: 4 });
    await m.seedSubs();
    await tickAt(m, -25);
    expect((await m.runs.get('save', DATE))!.state).toBe('noticed');
    expect(m.pushes).toEqual([]);
  });

  it('T-10m after a look push: warned, one go push with the same tag, no look clause', async () => {
    const m = make({ needLook: 3, save: 12 });
    await m.seedSubs();
    await tickAt(m, -25);
    await tickAt(m, -10);
    expect((await m.runs.get('save', DATE))).toMatchObject({ state: 'warned' });
    expect((await m.runs.get('save', DATE))!.warnedAt).toBe(atT(-10).toISOString());
    expect(m.pushes).toHaveLength(2);
    expect(m.pushes[1].body).toBe('Auto-save at 19:45: 12 will go. Tap to skip.');
    expect(m.pushes[1].tag).toBe(m.pushes[0].tag);
    expect(m.refreshed).toHaveLength(2);
  });

  it('the go push says "then parents texted" only when text is on', async () => {
    const m = make({ auto: { save: { at: '19:45', text: true, setAt: SET_OLD } }, save: 2 });
    await m.seedSubs();
    await tickAt(m, -10);
    expect(m.pushes[0].body).toBe('Auto-save at 19:45: 2 will go, then parents texted. Tap to skip.');
  });

  it('go push goes even when every count is 0', async () => {
    const m = make();
    await m.seedSubs();
    await tickAt(m, -10);
    expect(m.pushes).toHaveLength(1);
    expect(m.pushes[0].body).toBe('Auto-save at 19:45: 0 will go. Tap to skip.');
  });

  it('catch-up: first tick at T-10m with need-a-look 3 folds the clause in; a prior look push does not', async () => {
    const a = make({ needLook: 3, save: 7, auto: { save: { at: '19:45', text: true, setAt: SET_OLD } } });
    await a.seedSubs();
    await tickAt(a, -10);
    expect(a.pushes[0].body).toBe('Auto-save at 19:45: 7 will go, then parents texted, 3 need a look. Tap to skip.');
    expect((await a.runs.get('save', DATE))!.state).toBe('warned');
    const b = make({ needLook: 3, save: 7 });
    await b.seedSubs();
    await tickAt(b, -25);
    await tickAt(b, -10);
    expect(b.pushes[1].body).not.toContain('need a look');
  });

  it('a noticed row with needLook 0 (no look push went) still gets the clause when rows appeared by go time', async () => {
    const m = make({ needLook: 0, save: 7 });
    await m.seedSubs();
    await tickAt(m, -25);
    m.counts.needLook = 2;
    await tickAt(m, -10);
    expect(m.pushes).toHaveLength(1);
    expect(m.pushes[0].body).toBe('Auto-save at 19:45: 7 will go, 2 need a look. Tap to skip.');
  });

  it('two concurrent ticks in each window send one push each', async () => {
    const m = make({ needLook: 2, save: 3 });
    await m.seedSubs();
    await Promise.all([tickAt(m, -25), tickAt(m, -25)]);
    expect(m.pushes).toHaveLength(1);
    await Promise.all([tickAt(m, -10), tickAt(m, -10)]);
    expect(m.pushes).toHaveLength(2);
    await Promise.all([tickAt(m, -12), tickAt(m, -11)]);
    expect(m.pushes).toHaveLength(2);
    // the no-row go window too
    const n = make({ save: 3 });
    await n.seedSubs();
    await Promise.all([tickAt(n, -10), tickAt(n, -10)]);
    expect(n.pushes).toHaveLength(1);
  });

  it('no push when setAt is after T-30m, or setAt is null, or at is null', async () => {
    for (const setAt of [atT(-29).toISOString(), null]) {
      const m = make({ auto: { save: { at: '19:45', setAt } }, needLook: 2 });
      await m.seedSubs();
      await tickAt(m, -25);
      await tickAt(m, -10);
      await tickAt(m, 130);
      expect(m.pushes).toEqual([]);
      expect(await m.runs.get('save', DATE)).toBeNull();
    }
    const off = make({ auto: { save: { at: null, setAt: SET_OLD } } });
    await off.seedSubs();
    await tickAt(off, -10);
    expect(off.pushes).toEqual([]);
  });

  it('record kind: ticks at T-25m and T-10m create no row and send nothing', async () => {
    const m = make({ auto: { record: { at: '19:45', setAt: SET_OLD } }, needLook: 2, save: 2 });
    await m.seedSubs();
    await tickAt(m, -25);
    await tickAt(m, -10);
    expect(await m.runs.get('record', DATE)).toBeNull();
    expect(m.pushes).toEqual([]);
  });

  it('record at >= T+2h with no row: missed + one push (Auto-record copy, consent tag), a second tick sends none', async () => {
    const m = make({ auto: { record: { at: '19:45', setAt: SET_OLD } } });
    await m.seedSubs();
    await tickAt(m, 120);
    await tickAt(m, 135);
    expect((await m.runs.get('record', DATE))!.state).toBe('missed');
    expect(m.pushes).toEqual([{ title: 'Auto-record', body: "Auto-record for Fri 11 Dec didn't run (no check-in from the church PC). Open the list to run it.",
      tag: 'autoRecord', screen: 'consentweek', mode: 'consent', date: DATE }]);
  });

  it('record saved after T: no missed', async () => {
    const m = make({ auto: { record: { at: '19:45', setAt: atT(5).toISOString() } } });
    await m.seedSubs();
    await tickAt(m, 130);
    expect(await m.runs.get('record', DATE)).toBeNull();
    expect(m.pushes).toEqual([]);
  });

  it('save at >= T+2h from no row / noticed / warned: missed + one push, a second tick sends none', async () => {
    const none = make();
    await none.seedSubs();
    await tickAt(none, 125);
    await tickAt(none, 140);
    expect((await none.runs.get('save', DATE))!.state).toBe('missed');
    expect(none.pushes).toHaveLength(1);
    expect(none.pushes[0]).toMatchObject({ title: 'Auto-save', tag: 'autoSave', mode: 'intake', body: "Auto-save for Fri 11 Dec didn't run (no check-in from the church PC). Open the list to run it." });
    for (const upTo of [-25, -10]) {
      const m = make();
      await m.seedSubs();
      await tickAt(m, upTo);
      m.pushes.length = 0;
      await Promise.all([tickAt(m, 125), tickAt(m, 125)]);
      await tickAt(m, 140);
      expect((await m.runs.get('save', DATE))!.state).toBe('missed');
      expect(m.pushes).toHaveLength(1);
    }
  });

  it('Off after the go push: later ticks do nothing (no missed push)', async () => {
    const m = make({ save: 2 });
    await m.seedSubs();
    await tickAt(m, -10);
    m.setAuto({ save: { at: null, setAt: null } });
    await tickAt(m, 0);
    await tickAt(m, 130);
    expect(m.pushes).toHaveLength(1);
    expect((await m.runs.get('save', DATE))!.state).toBe('warned');
  });

  it('at 00:00 look-pushes the day before', async () => {
    const mid = instantOf(DATE, '00:00', TZ);
    const m = make({ auto: { save: { at: '00:00', setAt: SET_OLD } }, needLook: 1 });
    await m.seedSubs();
    await m.svc.tick(new Date(mid - 25 * MIN), Date.now() + 45_000);
    expect(await m.runs.get('save', DATE)).toMatchObject({ state: 'noticed' });
    expect(m.pushes[0]).toMatchObject({ date: DATE, body: 'Auto-save at 00:00: 1 need a look first. Tap to open.' });
  });

  it('no push reaches a non-admin login; a missing VAPID sends nothing but the row still goes', async () => {
    const q = make({ users: [{ id: 'u1', role: 'quad', status: 'active', displayName: 'Quad' }] });
    await q.seedSubs();
    await tickAt(q, -10);
    expect(q.pushes).toEqual([]);
    const v = make({ env: {}, save: 1 });
    await v.seedSubs();
    await tickAt(v, -10);
    expect(v.pushes).toEqual([]);
    expect((await v.runs.get('save', DATE))!.state).toBe('warned');
    expect(v.refreshed).toEqual([`intake|${DATE}`]);
  });

  it('tick with a repo that throws resolves and logs auto-run-error', async () => {
    const m = make({ failRuns: true });
    await m.seedSubs();
    await expect(tickAt(m, -10)).resolves.toBeUndefined();
    expect(m.logged).toEqual([{ category: 'server', code: 'auto-run-error', route: 'alerts', count: 1 }]);
  });

  it('tick prunes a 31-day-old row even when VAPID is unset', async () => {
    const m = make({ env: {} });
    await m.runs.insert({ kind: 'save', date: '2026-10-01', state: 'done', noticedAt: null, warnedAt: null, counts: {} });
    await m.svc.tick(new Date(Date.now() + 31 * 86_400_000), Date.now() + 45_000);
    expect(await m.runs.get('save', '2026-10-01')).toBeNull();
  });

  it('pushes carry counts and dates only', async () => {
    const m = make({ needLook: 2, save: 3 });
    await m.seedSubs();
    await tickAt(m, -25);
    await tickAt(m, -10);
    await tickAt(m, 130);
    for (const p of m.pushes) expect(Object.keys(p).sort()).toEqual(['body', 'date', 'mode', 'screen', 'tag', 'title']);
  });
});

describe('auto run: skip', () => {
  const admin = { id: 'u1', role: 'admin', displayName: 'Admin Login' } as any;
  it('record has no Skip: 400', async () => {
    const m = make();
    await expect(m.svc.skip(admin, { kind: 'record', date: DATE })).rejects.toMatchObject({ statusCode: 400 });
    await expect(m.svc.skip(admin, { kind: 'save', date: 'nope' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('a non-admin is refused', async () => {
    const m = make();
    await expect(m.svc.skip({ id: 'u2', role: 'quad' } as any, { kind: 'save', date: DATE })).rejects.toMatchObject({ statusCode: 403 });
  });

  it('Skip on noticed: skipped, byUser set, and the T-10m tick sends no go push', async () => {
    const m = make({ needLook: 2, save: 3 });
    await m.seedSubs();
    await tickAt(m, -25);
    expect(await m.svc.skip(admin, { kind: 'save', date: DATE })).toEqual({ state: 'skipped', cancelled: 0, notStopped: 0 });
    expect(await m.runs.get('save', DATE)).toMatchObject({ state: 'skipped', byUser: 'u1' });
    m.pushes.length = 0;
    await tickAt(m, -10);
    await tickAt(m, 130);
    expect(m.pushes).toEqual([]);
  });

  it('Skip on warned: skipped', async () => {
    const m = make();
    await m.seedSubs();
    await tickAt(m, -10);
    expect((await m.svc.skip(admin, { kind: 'save', date: DATE })).state).toBe('skipped');
  });

  it('Skip on done: unchanged', async () => {
    const m = make();
    await m.runs.insert({ kind: 'save', date: DATE, state: 'done', noticedAt: null, warnedAt: null, counts: {} });
    expect(await m.svc.skip(admin, { kind: 'save', date: DATE })).toEqual({ state: 'done', cancelled: 0, notStopped: 0 });
    expect((await m.runs.get('save', DATE))!.state).toBe('done');
  });

  it('Skip with no row: 404', async () => {
    const m = make();
    await expect(m.svc.skip(admin, { kind: 'save', date: DATE })).rejects.toMatchObject({ statusCode: 404 });
  });

  it('Skip vs warned to running race: the runner or Skip wins the claim, the row never ends running', async () => {
    const m = make();
    await m.seedSubs();
    await tickAt(m, -10);
    const [s, r] = await Promise.all([
      m.svc.skip(admin, { kind: 'save', date: DATE }),
      m.runs.update('save', DATE, { states: ['warned'] }, { state: 'running' }),
    ]);
    expect(s.state).toBe('skipped');
    expect((await m.runs.get('save', DATE))!.state).toBe('skipped');
    expect(r === null || r.state === 'running').toBe(true); // the runner either lost, or won first and was then stopped
  });

  it('Skip on running cancels the planned ids in chunks of 20 and counts what could not stop', async () => {
    const m = make();
    const ids = Array.from({ length: 45 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    await m.runs.insert({ kind: 'save', date: DATE, state: 'warned', noticedAt: null, warnedAt: null, counts: {} });
    await m.runs.update('save', DATE, { states: ['warned'] }, { state: 'running', ids });
    const out = await m.svc.skip(admin, { kind: 'save', date: DATE });
    expect(out).toEqual({ state: 'skipped', cancelled: 45, notStopped: 0 });
    expect(m.batches.map((b) => b.items.length)).toEqual([20, 20, 5]);
    expect(m.batches[0].device).toEqual({ id: 'auto-run', label: 'Auto run' });
    expect(m.batches[0].items[0]).toEqual({ kind: 'cancel', id: ids[0] });
  });
});

describe('auto run: M-6 skip counts only live rows', () => {
  const admin = { id: 'u1', role: 'admin', displayName: 'Admin Login' } as any;
  it('Skip on running: a sent or final id is not "could not be stopped" and is not sent to cancel', async () => {
    const m = make();
    const ids = [1, 2, 3, 4].map((i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    m.statuses[ids[1]!] = 'sent'; m.statuses[ids[2]!] = 'refused';
    await m.runs.insert({ kind: 'save', date: DATE, state: 'warned', noticedAt: null, warnedAt: null, counts: {} });
    await m.runs.update('save', DATE, { states: ['warned'] }, { state: 'running', ids });
    expect(await m.svc.skip(admin, { kind: 'save', date: DATE })).toEqual({ state: 'skipped', cancelled: 2, notStopped: 0 });
    expect(m.batches.flatMap((b) => b.items.map((i: any) => i.id))).toEqual([ids[0], ids[3]]);
  });
  it('a claimed id still counts (the console has it)', async () => {
    const m = make();
    const id = '00000000-0000-4000-8000-000000000001';
    m.statuses[id] = 'claimed';
    await m.runs.insert({ kind: 'save', date: DATE, state: 'warned', noticedAt: null, warnedAt: null, counts: {} });
    await m.runs.update('save', DATE, { states: ['warned'] }, { state: 'running', ids: [id] });
    await m.svc.skip(admin, { kind: 'save', date: DATE });
    expect(m.batches).toHaveLength(1);
  });
});

describe('auto run: M-5 module off, M-9 unplanned date', () => {
  it('module off: no look and no go push, no row; the console prompt passes; missed sends nothing either', async () => {
    const m = make({ module: 'off', needLook: 2, save: 3 });
    await m.seedSubs();
    await tickAt(m, -25);
    await tickAt(m, -10);
    await tickAt(m, 130);
    expect(m.pushes).toEqual([]);
    expect(await m.runs.get('save', DATE)).toBeNull();
    expect(await m.svc.promptHold('save', DATE)).toBe('pass');
  });
  it('record with the module off: promptHold passes', async () => {
    const m = make({ module: 'off', auto: { record: { at: '07:30', setAt: SET_OLD } } });
    expect(await m.svc.promptHold('record', DATE)).toBe('pass');
  });
  it('no row and the date is not the planned date: pass; with a row: wait', async () => {
    const m = make();
    expect(await m.svc.promptHold('save', DATE)).toBe('wait');
    expect(await m.svc.promptHold('save', '2026-12-18')).toBe('pass'); // next Friday: the tick will not plan it yet
    expect(await m.svc.promptHold('save', '2026-12-12')).toBe('pass'); // not a service day
    await m.runs.insert({ kind: 'save', date: '2026-12-18', state: 'warned', noticedAt: null, warnedAt: null, counts: {} });
    expect(await m.svc.promptHold('save', '2026-12-18')).toBe('wait');
  });
});

describe('auto run: promptHold and state', () => {
  const rec = (setAt: string | null = SET_OLD): Auto => ({ record: { at: '07:30', setAt } });
  const RD = DATE; // the plan date the clock (T) is in
  it('record at 07:30 and no row: wait', async () => {
    const m = make({ auto: rec(), clock: instantOf(RD, '07:00', TZ) }); // inside [T-24h, T+2h)
    expect(await m.svc.promptHold('record', RD)).toBe('wait');
  });
  it('Review Focus 6: the console prompt BEFORE today\'s plan window still waits (06:30 vs auto-record 07:30; 19:45 vs auto-save 21:00)', async () => {
    const at0630 = instantOf(RD, '06:30', TZ), at1945 = instantOf(RD, '19:45', TZ);
    expect(await make({ auto: rec(), clock: at0630 }).svc.promptHold('record', RD)).toBe('wait');
    expect(await make({ auto: { save: { at: '21:00', setAt: SET_OLD } }, clock: at1945 }).svc.promptHold('save', RD)).toBe('wait');
    expect(await make({ auto: rec(), clock: instantOf(RD, '10:59', TZ) }).svc.promptHold('record', RD)).toBe('wait'); // 24 Dec: the 2 h run from the 09:00 cut-off
    expect(await make({ auto: rec(), clock: instantOf(RD, '11:01', TZ) }).svc.promptHold('record', RD)).toBe('pass'); // past it, no row
  });
  it('a done row: done; skipped / missed / failed: pass; noticed / warned / running / saved: wait', async () => {
    const m = make({ auto: { save: { at: '19:45', setAt: '2026-10-01T00:00:00.000Z' } } });
    const seed = async (state: any) => { const d = `2026-11-${String(10 + ['done', 'skipped', 'missed', 'failed', 'noticed', 'warned', 'running', 'saved'].indexOf(state)).padStart(2, '0')}`;
      await m.runs.insert({ kind: 'save', date: d, state, noticedAt: null, warnedAt: null, counts: {} }); return d; };
    expect(await m.svc.promptHold('save', await seed('done'))).toBe('pass'); // Text off: the run texted nobody, the console's prompt goes
    for (const s of ['skipped', 'missed', 'failed']) expect(await m.svc.promptHold('save', await seed(s))).toBe('pass');
    for (const s of ['noticed', 'warned', 'running', 'saved']) expect(await m.svc.promptHold('save', await seed(s))).toBe('wait');
  });
  it('I-1: a done row holds the prompt (done) when the run texted (save, Text on) and for record; Text off passes', async () => {
    const seed = async (m: ReturnType<typeof make>, kind: 'save' | 'record') => { await m.runs.insert({ kind, date: '2026-11-10', state: 'done', noticedAt: null, warnedAt: null, counts: {} }); return '2026-11-10'; };
    const on = make({ auto: { save: { at: '19:45', text: true, setAt: '2026-10-01T00:00:00.000Z' } } });
    expect(await on.svc.promptHold('save', await seed(on, 'save'))).toBe('done');
    const rec = make({ auto: { record: { at: '07:30', setAt: '2026-10-01T00:00:00.000Z' } } });
    expect(await rec.svc.promptHold('record', await seed(rec, 'record'))).toBe('done');
  });
  it('at null or setAt after T-30m (save) / T (record): pass', async () => {
    expect(await make({ auto: {} }).svc.promptHold('save', DATE)).toBe('pass');
    expect(await make({ auto: { save: { at: '19:45', setAt: atT(-29).toISOString() } } }).svc.promptHold('save', DATE)).toBe('pass');
    expect(await make({ auto: { save: { at: '19:45', setAt: atT(-31).toISOString() } } }).svc.promptHold('save', DATE)).toBe('wait');
    expect(await make({ auto: { save: { at: '19:45', setAt: null } } }).svc.promptHold('save', DATE)).toBe('pass');
    const T2 = instantOf(RD, '09:00', TZ); // 07:30, but never before the cut-off (24 Dec)
    expect(await make({ auto: rec(new Date(T2 + MIN).toISOString()), clock: T2 - 60 * MIN }).svc.promptHold('record', RD)).toBe('pass');
    expect(await make({ auto: rec(new Date(T2 - 20 * MIN).toISOString()), clock: T2 - 60 * MIN }).svc.promptHold('record', RD)).toBe('wait');
  });

  it('state: the latest row per kind with the skipper display name', async () => {
    const m = make();
    await m.seedSubs();
    expect(await m.svc.state()).toEqual({ save: null, record: null });
    await tickAt(m, -10);
    await m.svc.skip({ id: 'u1', role: 'admin', displayName: 'Admin Login' } as any, { kind: 'save', date: DATE });
    const s = await m.svc.state();
    expect(s.record).toBeNull();
    expect(s.save).toMatchObject({ date: DATE, state: 'skipped', counts: expect.any(Object), skippedBy: 'Admin Login' });
    expect(typeof s.save!.at).toBe('string');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Task 6: the pass, through a REAL link service (memory repos) so the gates, ids, replay and link_log are the live ones.
// Only the picker is a stub: it returns the rows the test planted, minus any whose deterministic id already has an action.
describe('pass', () => {
  const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const ROW = (i: number) => `5c000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
  const CON = '8f5a1c2e-0000-4000-8000-000000000001';
  const ADMIN_ID = u(1), SKIP_ID = u(9);
  const BASE = { checkIn: 'live', checkOut: 'live', submitReport: 'live', editReport: 'live', completeStep: 'live', firstTimerCheckIn: 'live' } as const;
  const CAPS = { ...BASE, intakeAnswer: 'live', intakeSave: 'live', consentSave: 'live', intakeText: 'live', intakeMark: 'live' } as any;
  const SAVE_ON = (text = false): Auto => ({ save: { at: '19:45', text, setAt: SET_OLD } });
  const REC_ON = (): Auto => ({ record: { at: '19:45', setAt: SET_OLD } });
  const actor = (id: string): any => ({ id, role: 'admin', displayName: 'Skipper Login', grade: null, grades: [], quad: null, gender: null, leaderId: null });

  async function pm(o: { auto?: Auto; n?: number; assume?: number; caps?: any; module?: 'on' | 'off'; adminStatus?: string; noAdmin?: boolean;
    takenAt?: number; plan?: boolean; realPick?: boolean } = {}) {
    const clock = { now: atT(-40) }, real = { ms: 1_000_000 };
    const now = () => clock.now;
    const link = new InMemoryLinkRepository({ now });
    const intakeRepo = new InMemoryLinkIntakeRepository(now);
    const settings = new InMemorySettingsRepository(), users = new InMemoryUserRepository();
    const students = new InMemoryStudentRepository(), leaders = new InMemoryLeaderRepository();
    const sessions = new InMemoryServiceSessionRepository(), attendance = new InMemoryServiceAttendanceRepository();
    for (const r of [settings, users, students, leaders, sessions, attendance]) await r.init();
    const auto = o.auto ?? SAVE_ON();
    // the stored config as the app keeps it (not through the module resolver, which turns Intakes off without its prerequisites)
    let mod: 'on' | 'off' = o.module ?? 'on', cur: Auto = o.auto ?? SAVE_ON();
    const setAuto = (a: Auto) => settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, intakeAdmin: mod },
      autoRun: MinistryConfigSchema.parse({ autoRun: (cur = a) }).autoRun } } as never);
    const setModule = (m: 'on' | 'off') => { mod = m; return setAuto(cur); };
    await setAuto(auto);
    if (!o.noAdmin) await users.save({ id: ADMIN_ID, email: 'admin', displayName: 'Admin Login', role: 'admin', status: o.adminStatus ?? 'active', createdAt: SET_OLD, updatedAt: SET_OLD } as never);
    const errLog: any[] = [];
    const errorLog = { record: async (r: any) => { errLog.push(r); } };
    const svc = makeLinkService({ link, settings, students, leaders, users, serviceSessions: sessions, serviceAttendance: attendance,
      limiter: { isBlocked: () => false }, now, errorLog, intake: intakeRepo } as any);
    await link.claim({ console: { consoleId: CON, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true, pollSeconds: 60,
      capabilities: o.caps ?? CAPS, linkRev: 12 }, max: 0, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });

    const n = o.n ?? 3, assume = o.assume ?? 0;
    const rows = (mode: 'intake' | 'consent') => Array.from({ length: n }, (_, i) => ({ key: ROW(i + 1), status: 'ready' as const, title: `Sample ${i + 1}`, reason: '',
      fromApp: false, hasText: mode === 'intake', outcome: mode === 'consent' && i < assume ? 'No reply: assume consent' : '', personId: null, family: null,
      detail: { steps: [{ key: `step${i + 1}`, action: 'x' }, { key: `complete:parent:${i + 1}`, action: 'y' }] } }));
    const push = (mode: 'intake' | 'consent', takenAt: Date, rs = rows(mode)) =>
      intakeRepo.replace(mode, { date: DATE, takenAt: takenAt.toISOString(), consoleId: CON, cut: false, inputs: null }, rs as never);
    const takenAt = new Date(T + (o.takenAt ?? -60) * MIN);
    if (o.plan !== false) { await push('intake', takenAt); await push('consent', takenAt); }

    const item = (kind: 'save' | 'consent' | 'text', i: number, drop = 0) => ({ key: ROW(i), title: `Sample ${i}`, outcome: '', assume: kind === 'consent' && i <= assume,
      payload: kind === 'text' ? { date: DATE, row: ROW(i), key: `complete:parent:${i}` } : { date: DATE, row: ROW(i), confirmed: [`step${i}`], ...(kind === 'save' ? { one: false } : {}) } });
    const idOf = (kind: 'save' | 'consent' | 'text', key: string) => kind === 'consent' ? autoId('record', DATE, 'record', key) : autoId('save', DATE, kind, key);
    const st = { n, picks: { save: n, consent: n, text: n } as Record<string, number>, nr: [] as any[], nrErr: false, skipped: [] as any[], textCount: 0, needLook: 0, refreshed: [] as string[], repick: false };
    const pick = async (kind: 'save' | 'consent' | 'text') => {
      const items: any[] = [];
      for (let i = 1; i <= st.picks[kind]!; i++) {
        const a = await link.getAction(idOf(kind, ROW(i)));
        if (!a || (st.repick && a.status === 'refused')) items.push(item(kind, i)); // hub-pick readyRow re-picks a refused save
      }
      return { items, skipped: st.skipped };
    };
    const hook: { before?: (b: any) => Promise<void>; after?: (b: any, r: any) => Promise<void>; fail?: boolean } = {};
    const batches: any[] = [];
    // the link service's own Complete rules are tested in link.rev6; here every one is accepted, when the server says it is the auto run
    const nrBatch = (b: any, o: any, r: any) => ({ results: b.items.map((x: any) => (x.type !== 'completeStep' ? r.results.find((y: any) => y.id === x.id)
      : (st.nr = st.nr.filter((y) => y.key !== x.payload.rowId), { id: x.id, kind: 'action', outcome: o?.auto === true ? 'saved' : 'refused' }))) }); // an accepted one has an open action, so it is not picked again
    const admin = { id: ADMIN_ID };
    const subs = new InMemoryNoticePushRepository();
    await subs.save(sub('d1', ADMIN_ID));
    const pushes: any[] = [], sender: PushSender = async (_s, p) => { pushes.push(JSON.parse(p)); };
    const runs = new InMemoryAutoRunRepository();
    const real_ = o.realPick ? makeIntakeService({ intake: intakeRepo, link, settings, status: (a: any) => svc.status(a), now } as any) : null; // the server's own picker
    const intakeStub = real_ ?? { pick: (k: any) => pick(k), notReceived: async () => { if (st.nrErr) throw new Error('pool'); return st.nr; }, counts: async () => ({ save: st.picks.save!, text: st.textCount, needLook: st.needLook }) };
    const wrapped = { askRefresh: async (m: string, d: string) => { st.refreshed.push(`${m}|${d}`); return { asked: true, at: '' }; }, dates: (m?: any) => intakeRepo.dates(m) };
    const auto_ = makeAutoRun({
      runs, settings, users, subs, intake: intakeStub as any, intakeRepo: wrapped as any,
      link: { batch: async (a: any, b: any, o: any) => { batches.push(b); if (hook.before) await hook.before(b); const r = st.nr.length && b.items.some((x: any) => x.type === 'completeStep') ? nrBatch(b, o, b.items.every((x: any) => x.type === 'completeStep') ? { results: [] } : await svc.batch(a, { ...b, items: b.items.filter((x: any) => x.type !== 'completeStep') })) : await svc.batch(a, b, o); if (hook.after) await hook.after(b, r); return r; } } as any,
      linkRepo: link as any, errorLog, sender, env: VAPID, clock: () => real.ms,
    });
    const tick = async (min: number, budget = 45_000) => { clock.now = atT(min); await auto_.tick(clock.now, real.ms + budget); };
    const all = (types?: string[]) => link.listActions({ types: types as any, limit: 500 });
    const logs = () => link.listLog({ from: '2026-12-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z', limit: 1000 });
    /** the console claims everything pending and reports it sent (or refused) */
    const consoleDone = async (outcome: 'sent' | 'refused' = 'sent') => {
      const got = await link.claim({ console: { consoleId: CON, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true, pollSeconds: 60,
        capabilities: CAPS, linkRev: 12 }, max: 100, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
      await link.applyResults(CON, got.map((g) => (outcome === 'sent' ? { id: g.row.id, outcome: 'sent', sentLogKey: 'k' } : { id: g.row.id, outcome: 'refused', reason: 'not-found', detail: 'x' })) as any, clock.now);
      return got.length;
    };
    return { setAuto, setModule, link, intakeRepo, runs, svc: auto_, st, hook, batches, pushes, errLog, clock, real, tick, all, logs, consoleDone, push, rows, admin, subs };
  }
  type Pm = Awaited<ReturnType<typeof pm>>;
  const save = (p: Pm) => p.all(['intakeSave']);

  it('save runs only at T and only after the go push is 10 minutes old; rows carry the admin and device "Auto run"', async () => {
    const p = await pm({ n: 3 });
    await p.tick(-10); // warns
    await p.tick(-5);
    expect(await save(p)).toHaveLength(0);
    await p.tick(0); // warnedAt T-10m <= T-10m: runs
    const rows = await save(p);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.createdBy === ADMIN_ID)).toBe(true);
    expect((await p.runs.get('save', DATE))).toMatchObject({ state: 'done', counts: { picked: 3, saved: 3, refused: 0 } });
    const log = await p.logs();
    expect(log.length).toBeGreaterThan(0);
    expect(log.every((l) => l.deviceLabel === 'Auto run' && l.deviceId === 'auto-run')).toBe(true);
    expect(p.batches.every((b) => b.device.label === 'Auto run' && b.items.every((i: any) => !('resend' in i.payload) && i.type === 'intakeSave'))).toBe(true);
    expect(p.pushes.map((x) => x.body)).toEqual(['Auto-save at 19:45: 3 will go. Tap to skip.']); // the go push only: a clean run sends no result push
  });

  it('catch-up: the first tick at T+20m warns, a tick 5 minutes later waits, T+35m runs', async () => {
    const p = await pm({ n: 2 });
    await p.tick(20);
    expect((await p.runs.get('save', DATE))!.state).toBe('warned');
    await p.tick(25);
    expect(await save(p)).toHaveLength(0);
    await p.tick(35);
    expect(await save(p)).toHaveLength(2);
  });

  it('Skip before T leaves no outbox rows', async () => {
    const p = await pm({ n: 3 });
    await p.tick(-10);
    await p.svc.skip(actor(SKIP_ID), { kind: 'save', date: DATE });
    await p.tick(0);
    await p.tick(5);
    expect(await save(p)).toHaveLength(0);
    expect((await p.runs.get('save', DATE))!.state).toBe('skipped');
  });

  it('two concurrent ticks write one set of rows', async () => {
    const p = await pm({ n: 4 });
    await p.tick(-10);
    await Promise.all([p.tick(0), p.tick(0)]);
    expect(await save(p)).toHaveLength(4);
    expect((await p.runs.get('save', DATE))!.state).toBe('done');
  });

  it('record: 9 recorded + 3 assume at T -> consentSave rows, done, ONE push, no look/go push T-30m..T+30m; a second tick sends nothing', async () => {
    const p = await pm({ auto: REC_ON(), n: 12, assume: 3 });
    for (const m of [-30, -25, -15, -10, -5]) await p.tick(m);
    expect(await p.all()).toHaveLength(0);
    await p.tick(0);
    await p.tick(15);
    await p.tick(30);
    const rows = await p.all(['consentSave']);
    expect(rows).toHaveLength(12);
    expect(rows.every((r) => r.createdBy === ADMIN_ID)).toBe(true);
    expect((await p.runs.get('record', DATE))).toMatchObject({ state: 'done', counts: { picked: 12, saved: 12, refused: 0, assumed: 3 } });
    expect(p.pushes).toEqual([{ title: 'Auto-record', body: 'Consent recorded for Fri 11 Dec: 9 recorded, 3 assumed, 12 moved on', tag: 'autoRecord',
      screen: 'consentweek', mode: 'consent', date: DATE }]);
  });

  it('record with one refused: the body ends ", 1 not done"', async () => {
    const p = await pm({ auto: REC_ON(), n: 12, assume: 3 });
    // one picked family is not in the plan any more: the batch refuses it
    await p.intakeRepo.replace('consent', { date: DATE, takenAt: atT(-30).toISOString(), consoleId: CON, cut: false, inputs: null }, p.rows('consent').filter((r) => r.key !== ROW(12)) as never);
    await p.tick(0);
    expect(p.pushes).toHaveLength(1);
    expect(p.pushes[0].body).toBe('Consent recorded for Fri 11 Dec: 8 recorded, 3 assumed, 11 moved on, 1 not done');
    await p.tick(10);
    expect(p.pushes).toHaveLength(1);
  });

  it('record at T+2h or later: no run, missed', async () => {
    const p = await pm({ auto: REC_ON(), n: 2 });
    await p.tick(125);
    expect(await p.all()).toHaveLength(0);
    expect((await p.runs.get('record', DATE))!.state).toBe('missed');
  });

  it('budget cut leaves running; the next tick resumes the same ids with no second row', async () => {
    const p = await pm({ n: 50 });
    await p.tick(-10);
    p.hook.after = async () => { p.real.ms += 25_000; }; // a slow repo: 25 s a chunk
    await p.tick(0); // 3 chunks of 20/20/10: chunk 1 ends at 25 s, chunk 2 starts (25 s <= 40 s) ends 50 s, chunk 3 is not claimed
    expect((await p.runs.get('save', DATE))!.state).toBe('running');
    const planned = (await p.runs.get('save', DATE))!.ids;
    expect(planned).toHaveLength(50);
    expect(await save(p)).toHaveLength(40);
    p.hook.after = undefined;
    await p.tick(1); // the lease (2 min) is still live: nothing
    expect(await save(p)).toHaveLength(40);
    await p.tick(3);
    expect(await save(p)).toHaveLength(50);
    expect(new Set((await save(p)).map((r) => r.id)).size).toBe(50);
    expect((await p.runs.get('save', DATE))).toMatchObject({ state: 'done', ids: planned, counts: { picked: 50, saved: 50, refused: 0 } });
  });

  it('M-1: a resumed pass counts a replayed, console-refused save as refused, not saved', async () => {
    const p = await pm({ n: 25 });
    await p.tick(-10);
    p.hook.after = async (b) => { if (b.items[0].kind === 'action') p.real.ms += 41_000; }; // the first chunk ends past the cut line
    await p.tick(0);
    expect((await p.runs.get('save', DATE))!.state).toBe('running');
    expect(await p.consoleDone('refused')).toBe(20);
    p.hook.after = undefined; p.st.repick = true;
    await p.tick(3);
    const row = (await p.runs.get('save', DATE))!;
    expect(row.state).toBe('done');
    expect(row.counts.refused).toBe(20);
    expect(p.pushes.some((x) => /need you/.test(x.body))).toBe(true);
  });

  it('a whole 50-item save + text run fits the 60 s budget with a slow repo (12 s a call)', async () => {
    const p = await pm({ auto: SAVE_ON(true), n: 50 });
    await p.tick(-10);
    p.hook.after = async () => { p.real.ms += 12_000; };
    const t0 = p.real.ms;
    await p.tick(0);
    expect(p.real.ms - t0).toBeLessThan(60_000);
    expect((await p.runs.get('save', DATE))!.state).toBe('saved');
    expect(await save(p)).toHaveLength(50);
  });

  it('Skip between chunks: the rest is not posted, the posted ids are cancelled, the cancel log names the skipper', async () => {
    const p = await pm({ n: 25 });
    await p.tick(-10);
    let out: any;
    p.hook.after = async (b) => { if (!out && b.items[0].kind === 'action') out = await p.svc.skip(actor(SKIP_ID), { kind: 'save', date: DATE }); };
    await p.tick(0);
    expect(out).toMatchObject({ state: 'skipped', cancelled: 20, notStopped: 0 });
    const rows = await save(p);
    expect(rows).toHaveLength(20);
    expect(rows.every((r) => r.status === 'cancelled')).toBe(true);
    expect((await p.runs.get('save', DATE))!.state).toBe('skipped');
    const cancels = (await p.logs()).filter((l) => l.event === 'cancel');
    expect(cancels).toHaveLength(20);
    expect(cancels.every((l) => l.userId === SKIP_ID && l.deviceLabel === 'Auto run')).toBe(true);
    await p.tick(15);
    expect(await save(p)).toHaveLength(20);
  });

  it('Skip after the console claimed a chunk: notStopped counts it and the row stays claimed', async () => {
    const p = await pm({ n: 25 });
    await p.tick(-10);
    let out: any;
    p.hook.after = async (b) => { if (!out && b.items[0].kind === 'action') { await p.link.claim({ console: { consoleId: CON, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true,
      pollSeconds: 60, capabilities: CAPS, linkRev: 12 }, max: 100, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 }); out = await p.svc.skip(actor(SKIP_ID), { kind: 'save', date: DATE }); } };
    await p.tick(0);
    expect(out).toMatchObject({ state: 'skipped', cancelled: 0, notStopped: 20 });
    expect((await save(p)).every((r) => r.status === 'claimed')).toBe(true);
    expect(await save(p)).toHaveLength(20);
  });

  it('stale plan (every item IntakeStale): no rows, askRefresh each tick, running until T+2h, then failed + one push', async () => {
    const p = await pm({ n: 3, takenAt: -180 }); // the plan is 3 h old at T
    await p.tick(-10);
    const n0 = p.st.refreshed.length;
    await p.tick(0);
    await p.tick(5);
    await p.tick(60);
    expect(await save(p)).toHaveLength(0);
    expect((await p.runs.get('save', DATE))!.state).toBe('running');
    expect(p.st.refreshed.length - n0).toBe(3);
    expect(p.st.refreshed.every((x) => x === `intake|${DATE}`)).toBe(true);
    await p.tick(120);
    await p.tick(135);
    expect((await p.runs.get('save', DATE))!.state).toBe('failed');
    expect(p.pushes.map((x) => x.body).filter((b) => b.includes("didn't run"))).toEqual(["Auto-save didn't run (the plan was too old, open the list to refresh)"]);
  });

  it('stale plan seen by the picker (nothing pickable, "over 2 hours old"): stays running and asks again, then failed', async () => {
    const p = await pm({ n: 3 });
    p.st.picks.save = 0;
    p.st.skipped = [{ title: 'Sample 1', why: 'over 2 hours old (tap Refresh)' }];
    await p.tick(-10);
    await p.tick(0);
    expect((await p.runs.get('save', DATE))!.state).toBe('running');
    p.st.skipped = [];
    p.st.picks.save = 3;
    await p.tick(5); // the plan is back: resumes and saves
    expect(await save(p)).toHaveLength(3);
    const q = await pm({ n: 3 });
    q.st.picks.save = 0;
    q.st.skipped = [{ title: 'Sample 1', why: 'over 2 hours old (tap Refresh)' }];
    await q.tick(-10); await q.tick(0); await q.tick(121);
    expect((await q.runs.get('save', DATE))!.state).toBe('failed');
  });

  it('nothing to save and text off: done at once, no result push', async () => {
    const p = await pm({ n: 3 });
    p.st.picks.save = 0;
    await p.tick(-10);
    await p.tick(0);
    expect((await p.runs.get('save', DATE))).toMatchObject({ state: 'done', counts: { picked: 0, saved: 0, refused: 0 } });
    expect(p.pushes).toHaveLength(1); // the go push
  });

  it('texts wait for every save id to be final AND for a plan push after the newest result', async () => {
    const p = await pm({ auto: SAVE_ON(true), n: 3 });
    await p.tick(-10);
    await p.tick(0);
    expect((await p.runs.get('save', DATE))!.state).toBe('saved');
    await p.tick(2);
    await p.tick(4);
    expect(await p.all(['intakeText'])).toHaveLength(0); // saves still pending
    expect(p.st.refreshed.length).toBeGreaterThan(2); // a saved tick that waits asks again
    p.clock.now = atT(5);
    await p.consoleDone('sent'); // all final, resultAt T+5m
    await p.tick(6);
    expect(await p.all(['intakeText'])).toHaveLength(0); // the plan was taken at T-60m: not re-pushed since the results
    await p.push('intake', atT(7));
    await p.tick(8);
    const texts = await p.all(['intakeText']);
    expect(texts).toHaveLength(3);
    expect(texts.every((r) => r.createdBy === ADMIN_ID)).toBe(true);
    expect((await p.runs.get('save', DATE))).toMatchObject({ state: 'done', counts: { picked: 3, saved: 3, texted: 3, refused: 0 } });
    await p.tick(10);
    expect(await p.all(['intakeText'])).toHaveLength(3);
    expect(p.pushes.map((x) => x.body)).toEqual(['Auto-save at 19:45: 3 will go, then parents texted. Tap to skip.']);
  });

  it('a tick asks for a read only when the plan is too old or the texts need a newer one', async () => {
    const p = await pm({ auto: SAVE_ON(true), n: 3 });
    await p.tick(-10);
    await p.tick(0);
    p.clock.now = atT(5);
    await p.consoleDone('sent');
    const n = p.st.refreshed.length;
    await p.tick(6);
    expect(p.st.refreshed.length - n).toBe(1); // no push since the results
    await p.push('intake', atT(7));
    await p.tick(8);
    expect((await p.runs.get('save', DATE))!.state).toBe('done');
    expect(p.st.refreshed.length - n).toBe(1); // the texts had what they needed
  });

  it('two ticks on saved make one text pass', async () => {
    const p = await pm({ auto: SAVE_ON(true), n: 3 });
    await p.tick(-10);
    await p.tick(0);
    p.clock.now = atT(5);
    await p.consoleDone('sent');
    await p.push('intake', atT(7));
    await Promise.all([p.tick(8), p.tick(8)]);
    expect(await p.all(['intakeText'])).toHaveLength(3);
    expect((await p.runs.get('save', DATE))!.state).toBe('done');
  });

  it('a refused save is final (the texts go), is never re-sent, and the result push counts it', async () => {
    const p = await pm({ auto: SAVE_ON(true), n: 3 });
    await p.tick(-10);
    await p.tick(0);
    p.clock.now = atT(5);
    await p.consoleDone('refused'); // the console refuses all three saves
    await p.push('intake', atT(7));
    p.st.picks.text = 2; // the picker no longer offers the refused family's text
    await p.tick(8);
    expect(await save(p)).toHaveLength(3); // no new save row
    expect((await p.all(['intakeText'])).length).toBe(2);
  });

  it('text deadline: not final by T+2h -> done, left = n, ONE push, nothing sent', async () => {
    const p = await pm({ auto: SAVE_ON(true), n: 3 });
    p.st.textCount = 3;
    await p.tick(-10);
    await p.tick(0);
    await p.tick(60);
    await p.tick(121);
    await p.tick(135);
    expect(await p.all(['intakeText'])).toHaveLength(0);
    expect((await p.runs.get('save', DATE))).toMatchObject({ state: 'done', counts: { saved: 3, left: 3 } });
    expect(p.pushes.map((x) => x.body).filter((b) => b.includes('not texted'))).toEqual(['Auto-save: 3 parents not texted yet. Open the list.']);
    expect(p.pushes).toHaveLength(2); // go push + deadline push, no result push on top
  });

  it('text turned on after done: nothing more is sent that date', async () => {
    const p = await pm({ auto: SAVE_ON(false), n: 3 });
    await p.tick(-10);
    await p.tick(0);
    expect((await p.runs.get('save', DATE))!.state).toBe('done');
    await p.consoleDone('sent');
    await p.push('intake', atT(7));
    await p.setAuto(SAVE_ON(true)); // text switched on after the run finished
    await p.tick(8);
    await p.tick(20);
    expect(await p.all(['intakeText'])).toHaveLength(0);
  });

  it('result push: a clean run sends none; 2 refused sends one "Auto-save: <s> saved, 2 need you."', async () => {
    const p = await pm({ n: 5 });
    await p.intakeRepo.replace('intake', { date: DATE, takenAt: atT(-30).toISOString(), consoleId: CON, cut: false, inputs: null }, p.rows('intake').slice(0, 3) as never);
    await p.tick(-10);
    await p.tick(0);
    expect(p.pushes.map((x) => x.body)).toEqual(['Auto-save at 19:45: 5 will go. Tap to skip.', 'Auto-save: 3 saved, 2 need you.']);
    expect(p.pushes[1]).toEqual({ title: 'Auto-save', body: 'Auto-save: 3 saved, 2 need you.', tag: 'autoSave', screen: 'consentweek', mode: 'intake', date: DATE });
    await p.tick(15);
    expect(p.pushes).toHaveLength(2);
  });

  it('module switched off after the go push: failed + one module-off push, no rows', async () => {
    const p = await pm({ n: 2 });
    await p.tick(-10);
    await p.setModule('off');
    await p.tick(0);
    expect((await p.runs.get('save', DATE))!.state).toBe('failed');
    expect(await p.all()).toHaveLength(0);
    expect(p.pushes.map((x) => x.body)).toContain("Auto-save didn't run (the module is switched off)");
    await p.tick(10);
    expect(p.pushes.filter((x) => x.body.includes("didn't run"))).toHaveLength(1);
  });

  it('record with the module off: failed + a module-off push (Auto-record copy)', async () => {
    const p = await pm({ auto: REC_ON(), n: 2, module: 'off' });
    await p.tick(0);
    expect((await p.runs.get('record', DATE))!.state).toBe('failed');
    expect(p.pushes).toHaveLength(1);
    expect(p.pushes[0]).toMatchObject({ title: 'Auto-record', tag: 'autoRecord', mode: 'consent', body: "Auto-record didn't run (the module is switched off)" });
  });

  it('console capability off for the batch type: failed + capability-off push, no rows', async () => {
    const p = await pm({ n: 2, caps: { ...BASE, intakeText: 'live' } });
    await p.tick(-10);
    await p.tick(0);
    expect((await p.runs.get('save', DATE))!.state).toBe('failed');
    expect(await p.all()).toHaveLength(0);
    expect(p.pushes.map((x) => x.body)).toContain("Auto-save didn't run (the church PC cannot do it yet)");
  });

  it('inactive or missing admin user: failed + Error log row (code + count), no push', async () => {
    for (const o of [{ adminStatus: 'inactive' }, { noAdmin: true }]) {
      const p = await pm({ n: 2, ...o });
      await p.tick(-10);
      p.pushes.length = 0;
      await p.tick(0);
      expect((await p.runs.get('save', DATE))!.state).toBe('failed');
      expect(await p.all()).toHaveLength(0);
      expect(p.pushes).toEqual([]);
      expect(p.errLog).toEqual([{ category: 'server', code: 'auto-run-failed', route: 'alerts', count: 1 }]);
    }
  });

  it('I-2: a Skip that lands while a chunk is being inserted cancels that chunk too', async () => {
    const p = await pm({ n: 25 });
    await p.tick(-10);
    let did = false;
    p.hook.before = async (b) => { if (!did && b.items[0].kind === 'action') { did = true; await p.svc.skip(actor(SKIP_ID), { kind: 'save', date: DATE }); } };
    await p.tick(0);
    const rows = await save(p);
    expect(rows).toHaveLength(20);
    expect(rows.every((r) => r.status === 'cancelled')).toBe(true);
    expect((await p.runs.get('save', DATE))!.state).toBe('skipped');
  });

  it('I-2: the same on the last chunk (no later heartbeat)', async () => {
    const p = await pm({ n: 5 });
    await p.tick(-10);
    let did = false;
    p.hook.before = async (b) => { if (!did && b.items[0].kind === 'action') { did = true; await p.svc.skip(actor(SKIP_ID), { kind: 'save', date: DATE }); } };
    await p.tick(0);
    expect((await save(p)).every((r) => r.status === 'cancelled')).toBe(true);
    expect((await p.runs.get('save', DATE))!.state).toBe('skipped');
  });

  it('I-3: text deadline with the saves never final and a list text count of 0: still ONE push (n = saved)', async () => {
    const p = await pm({ auto: SAVE_ON(true), n: 3 });
    p.st.textCount = 0;
    await p.tick(-10);
    await p.tick(0);
    await p.tick(121);
    await p.tick(135);
    expect((await p.runs.get('save', DATE))).toMatchObject({ state: 'done', counts: { saved: 3, left: 3 } });
    expect(p.pushes.map((x) => x.body).filter((b) => b.includes('not texted'))).toEqual(['Auto-save: 3 parents not texted yet. Open the list.']);
  });

  it('I-4: Text turned Off while saved: done at the next tick, no texts, no push', async () => {
    const p = await pm({ auto: SAVE_ON(true), n: 3 });
    await p.tick(-10);
    await p.tick(0);
    expect((await p.runs.get('save', DATE))!.state).toBe('saved');
    await p.setAuto(SAVE_ON(false));
    p.clock.now = atT(5);
    await p.consoleDone('sent');
    await p.push('intake', atT(7));
    const n0 = p.pushes.length;
    await p.tick(8);
    expect((await p.runs.get('save', DATE))!.state).toBe('done');
    expect(await p.all(['intakeText'])).toHaveLength(0);
    expect(p.pushes).toHaveLength(n0);
  });

  it('M-1: the record row is inserted with its lease', async () => {
    const p = await pm({ auto: REC_ON(), n: 2 });
    const seen: any[] = [], orig = p.runs.insert.bind(p.runs);
    p.runs.insert = async (r: any) => { seen.push(r); return orig(r); };
    await p.tick(0);
    expect(seen).toHaveLength(1);
    expect(seen[0].leaseUntil).toBe(new Date(atT(0).getTime() + 2 * MIN).toISOString());
  });

  it('M-2: the heartbeat before a chunk carries the live saved and assumed counts', async () => {
    const p = await pm({ auto: REC_ON(), n: 25, assume: 3 });
    let seen: any, k = 0;
    p.hook.before = async () => { if (++k === 2) seen = (await p.runs.get('record', DATE))!.counts; };
    await p.tick(0);
    expect(seen).toMatchObject({ saved: 20, assumed: 3 });
  });

  it('M-3: a stale plan with one other refusal still waits and asks again (no done)', async () => {
    const p = await pm({ n: 3, takenAt: -180 });
    await p.tick(-10);
    await p.intakeRepo.setDeclined('intake', DATE, ROW(1), true); // refused for a reason other than stale
    const n0 = p.st.refreshed.length;
    await p.tick(0);
    expect((await p.runs.get('save', DATE))!.state).toBe('running');
    expect(p.st.refreshed.length).toBeGreaterThan(n0);
  });

  // ---- 24 Dec 2026: older step-0 students with no reply, and the list read before the cut-off
  const NR = (i: number) => ({ key: `nr${i}`, title: `Dummyton ${i}`, outcome: '', payload: { rowId: `nr${i}`, flowId: 'f', stepId: 's', personId: `p${i}`, notePrivate: false } });

  it('24 Dec: record also completes the older students with no reply; the push counts them apart', async () => {
    const p = await pm({ auto: REC_ON(), n: 4, assume: 1 });
    p.st.nr = [NR(1), NR(2)];
    await p.tick(0);
    const sent = p.batches.flatMap((b) => b.items).filter((x: any) => x.type === 'completeStep');
    expect(sent.map((x: any) => [x.id, x.payload, x.leaderId])).toEqual([1, 2].map((i) => [autoId('record', DATE, 'notReceived', `nr${i}`), NR(i).payload, null]));
    expect((await p.runs.get('record', DATE))).toMatchObject({ state: 'done', counts: { picked: 6, saved: 6, assumed: 1, notReceived: 2 } });
    expect(p.pushes.map((x) => x.body)).toEqual(['Consent recorded for Fri 11 Dec: 3 recorded, 1 assumed, 2 not received, 6 moved on']);
  });
  it('24 Dec: with nobody on the list, the older students still go', async () => {
    const p = await pm({ auto: REC_ON(), n: 0 });
    p.st.nr = [NR(1)];
    await p.tick(0);
    expect((await p.runs.get('record', DATE))).toMatchObject({ state: 'done', counts: { saved: 1, notReceived: 1 } });
  });
  it('24 Dec: the cap of 50 covers both together, the list first', async () => {
    const p = await pm({ auto: REC_ON(), n: 48 });
    p.st.nr = [NR(1), NR(2), NR(3), NR(4)];
    await p.tick(0);
    expect((await p.runs.get('record', DATE))!.counts).toMatchObject({ picked: 50, notReceived: 2 });
  });
  it('24 Dec: a save run never takes them', async () => {
    const p = await pm({ n: 2 });
    p.st.nr = [NR(1)];
    await p.tick(-10); await p.tick(0);
    expect(p.batches.flatMap((b) => b.items).every((x: any) => x.type === 'intakeSave')).toBe(true);
  });
  it('24 Dec: a list read before the cut-off is waited out, not finished with 0 (the no-replies are still "Waiting" on it)', async () => {
    const REC7: Auto = { record: { at: '09:15', setAt: SET_OLD } }; // cut-off 09:00 by default
    const at915 = (instantOf(DATE, '09:15', TZ) - T) / MIN;
    const p = await pm({ auto: REC7, n: 2, takenAt: at915 - 45 }); // read 08:30: under 2 h old, before the cut-off
    p.st.picks.consent = 0; // the picker takes no waiting rows
    p.st.nr = [NR(1)];
    await p.tick(at915);
    expect((await p.runs.get('record', DATE))!).toMatchObject({ state: 'running', leaseUntil: null });
    expect(p.batches).toHaveLength(0);
    expect(p.st.refreshed).toEqual([`consent|${DATE}`]);
    await p.push('consent', atT(at915 + 5));
    p.st.picks.consent = 2; p.st.nr = [];
    await p.tick(at915 + 15);
    expect((await p.runs.get('record', DATE))!).toMatchObject({ state: 'done', counts: { saved: 2 } });
    expect(p.pushes).toHaveLength(1);
  });
  it('24 Dec: a time before the cut-off runs at the cut-off, with its own 2 hours, and holds the console prompt till then', async () => {
    const m = (hhmm: string) => (instantOf(DATE, hhmm, TZ) - T) / MIN;
    const p = await pm({ auto: { record: { at: '06:30', setAt: SET_OLD } }, n: 2, takenAt: m('08:20') });
    await p.tick(m('06:30')); await p.tick(m('08:45'));
    expect(await p.runs.get('record', DATE)).toBeNull();
    p.real.ms = instantOf(DATE, '08:45', TZ);
    expect(await p.svc.promptHold('record', DATE)).toBe('wait');
    await p.tick(m('09:00'));
    expect((await p.runs.get('record', DATE))!.state).toBe('running'); // waits for a list read after 09:00
    await p.push('consent', atT(m('09:05')));
    await p.tick(m('09:15'));
    expect((await p.runs.get('record', DATE))!).toMatchObject({ state: 'done', counts: { saved: 2 } });
  });
  it('24 Dec: the older students failing to load, or Complete switched off, never stops the list rows', async () => {
    const p = await pm({ auto: REC_ON(), n: 2 });
    p.st.nrErr = true;
    await p.tick(0);
    expect((await p.runs.get('record', DATE))!).toMatchObject({ state: 'done', counts: { saved: 2 } });
    const caps = { ...CAPS } as Record<string, string>; delete caps.completeStep;
    const q = await pm({ auto: REC_ON(), n: 2, caps } as any);
    q.st.nr = [NR(1)];
    await q.tick(0);
    expect(q.batches.flatMap((b) => b.items).some((x: any) => x.type === 'completeStep')).toBe(false);
    expect((await q.runs.get('record', DATE))!.counts).toMatchObject({ saved: 2, refused: 0 });
  });
  it('24 Dec: cut after the first chunk, then resumed: every planned person once, a new list row never pushes one out', async () => {
    const p = await pm({ auto: REC_ON(), n: 10 });
    p.st.nr = Array.from({ length: 45 }, (_, i) => NR(i));
    let n = 0;
    p.hook.before = async () => { if (++n === 2) throw new Error('pool'); };
    await p.tick(0);
    expect((await p.runs.get('record', DATE))!).toMatchObject({ state: 'running', counts: { picked: 50, saved: 20, notReceived: 10 } });
    p.hook.before = undefined;
    p.st.picks.consent = 14; // 4 more rows turned ready between the ticks
    await p.tick(15);
    const done = (await p.runs.get('record', DATE))!;
    expect(new Set(done.ids).size).toBe(50);
    const sent = p.batches.flatMap((b) => b.items.map((x: any) => x.id));
    expect(done.ids.every((id) => sent.includes(id))).toBe(true);
    expect(sent.every((id: string) => done.ids.includes(id))).toBe(true);
  });
  it('24 Dec: no list after the cut-off by T+2h: failed with a push, never a quiet 0', async () => {
    const at915 = (instantOf(DATE, '09:15', TZ) - T) / MIN;
    const p = await pm({ auto: { record: { at: '09:15', setAt: SET_OLD } }, n: 2, takenAt: at915 - 45 });
    p.st.picks.consent = 0;
    await p.tick(at915); await p.tick(at915 + 121);
    expect((await p.runs.get('record', DATE))!.state).toBe('failed');
    expect(p.pushes).toHaveLength(1);
  });
  it('25 Dec: a date with only 3 rows whose student steps are done queues 3 texts and no save; another run queues none', async () => {
    const p = await pm({ auto: SAVE_ON(true), realPick: true, plan: false });
    const rows = (t: Date) => p.push('intake', t, p.rows('intake').map((r, i) => ({ ...r, stepsLeft: false, parentId: `par${i}`,
      detail: { holds: [], steps: [{ key: `step${i}`, state: 'done' }, { key: `complete:parent:${i}`, state: 'todo', text: 'Text' }] } })) as never);
    await rows(atT(-12));
    await p.tick(-10); await p.tick(0); await p.tick(1);
    expect(await save(p)).toEqual([]);
    const texts = await p.all(['intakeText']);
    expect(texts.map((x) => (x.payload as any).key).sort()).toEqual([0, 1, 2].map((i) => `complete:parent:${i}`));
    expect((await p.runs.get('save', DATE))!).toMatchObject({ state: 'done', counts: { texted: 3 } });
    await p.consoleDone();
    await rows(atT(5)); // the plan still shows the step open (Elvanto's read lags)
    await p.runs.update('save', DATE, { states: ['done'] }, { state: 'saved', leaseUntil: null }); // the text step again
    await p.tick(10);
    expect((await p.runs.get('save', DATE))!.state).toBe('done');
    expect(await p.all(['intakeText'])).toHaveLength(3);
  });
});
