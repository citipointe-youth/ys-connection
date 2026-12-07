// Auto run, Task 5: the schedule (look + go pushes, missed, prune), Skip, promptHold, state. The save / record pass is Task 6.
import { describe, it, expect } from 'vitest';
import { InMemoryAutoRunRepository, InMemoryNoticePushRepository } from '../repositories/in-memory/in-memory.repositories';
import { MinistryConfigSchema } from '../core/ministry-config';
import { makeAutoRun, planOf } from '../services/auto-run.service';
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

function make(o: { auto?: Auto; env?: Record<string, string>; users?: any[]; needLook?: number; save?: number; failRuns?: boolean } = {}) {
  let auto: Auto = o.auto ?? { save: { at: '19:45', setAt: SET_OLD } };
  const runs = new InMemoryAutoRunRepository();
  const subs = new InMemoryNoticePushRepository();
  const pushes: any[] = [];
  const logged: any[] = [];
  const refreshed: string[] = [];
  const batches: any[] = [];
  const counts = { save: o.save ?? 0, text: 0, needLook: o.needLook ?? 0 };
  const users = o.users ?? [ADMIN];
  const sender: PushSender = async (_s, payload) => { pushes.push(JSON.parse(payload)); };
  const runsRepo = o.failRuns ? { ...runs, get: async () => { throw new Error('db down'); }, prune: async (b: string) => runs.prune(b), latest: runs.latest.bind(runs) } as any : runs;
  const svc = makeAutoRun({
    runs: runsRepo,
    settings: { getSettings: async () => ({ ministryConfig: MinistryConfigSchema.parse({ autoRun: auto }) }) } as any,
    users: { findAll: async () => users as any, findByRole: async () => users.filter((u) => u.role === 'admin') as any },
    subs,
    intake: { pick: async () => ({ items: [], skipped: [] }) as any, counts: async () => ({ ...counts }) },
    intakeRepo: { askRefresh: async (m: string, d: string) => { refreshed.push(`${m}|${d}`); return true; }, dates: async () => [] },
    link: { batch: async (_a: any, b: any) => { batches.push(b); return { results: b.items.map((i: any) => ({ id: i.id, kind: 'cancel', outcome: 'cancelled' })) }; } } as any,
    linkRepo: { getAction: async (id: string) => ({ id }) } as any,
    errorLog: { record: async (r: any) => { logged.push(r); } },
    sender, env: o.env ?? VAPID,
  });
  const seedSubs = async () => { await subs.save(sub('d1', 'u1')); };
  return { svc, runs, subs, pushes, logged, refreshed, batches, counts, seedSubs, setAuto: (a: Auto) => { auto = a; } };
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

describe('auto run: promptHold and state', () => {
  const rec = (setAt: string | null = SET_OLD): Auto => ({ record: { at: '07:30', setAt } });
  const RD = '2026-12-12'; // a Saturday plan date is fine for promptHold: it only uses the date given
  it('record at 07:30 and no row: wait', async () => {
    const m = make({ auto: rec() });
    expect(await m.svc.promptHold('record', RD)).toBe('wait');
  });
  it('a done row: done; skipped / missed / failed: pass; noticed / warned / running / saved: wait', async () => {
    const m = make({ auto: { save: { at: '19:45', setAt: '2026-10-01T00:00:00.000Z' } } });
    const seed = async (state: any) => { const d = `2026-11-${String(10 + ['done', 'skipped', 'missed', 'failed', 'noticed', 'warned', 'running', 'saved'].indexOf(state)).padStart(2, '0')}`;
      await m.runs.insert({ kind: 'save', date: d, state, noticedAt: null, warnedAt: null, counts: {} }); return d; };
    expect(await m.svc.promptHold('save', await seed('done'))).toBe('done');
    for (const s of ['skipped', 'missed', 'failed']) expect(await m.svc.promptHold('save', await seed(s))).toBe('pass');
    for (const s of ['noticed', 'warned', 'running', 'saved']) expect(await m.svc.promptHold('save', await seed(s))).toBe('wait');
  });
  it('at null or setAt after T-30m (save) / T (record): pass', async () => {
    expect(await make({ auto: {} }).svc.promptHold('save', DATE)).toBe('pass');
    expect(await make({ auto: { save: { at: '19:45', setAt: atT(-29).toISOString() } } }).svc.promptHold('save', DATE)).toBe('pass');
    expect(await make({ auto: { save: { at: '19:45', setAt: atT(-31).toISOString() } } }).svc.promptHold('save', DATE)).toBe('wait');
    expect(await make({ auto: { save: { at: '19:45', setAt: null } } }).svc.promptHold('save', DATE)).toBe('pass');
    const T2 = instantOf(RD, '07:30', TZ);
    expect(await make({ auto: rec(new Date(T2 + MIN).toISOString()) }).svc.promptHold('record', RD)).toBe('pass');
    expect(await make({ auto: rec(new Date(T2 - 20 * MIN).toISOString()) }).svc.promptHold('record', RD)).toBe('wait');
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
