// L1 T10 (F-05, G1-10): the round's push kinds, one always-run list, login-wide and junior recipients.
import { InMemoryErrorLogRepository } from '../repositories/in-memory/error-log.repository';
import { makeErrorLogService } from '../services/error-log.service';
import { describe, it, expect } from 'vitest';
import { InMemoryNoticePushRepository, InMemoryAlertSendRepository, InMemorySettingsRepository } from '../repositories/in-memory/in-memory.repositories';
import { makeAlertRun, ALWAYS_RUN_KINDS, type AlertKind, type AlertCtx } from '../services/alert-run.service';
import { makeSyncController } from '../api/controllers/sync.controller';
import { makeHealthKind } from '../services/health-alert';
import { LINK_CONTRACT_VERSION } from '../core/link-contract';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { makeNoticeService } from '../services/notice.service';
import { receivesAlertKind } from '../services/access-control';
import type { Actor } from '../core/entities/user';

const VAPID = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:x@example.com' };
const NOW = new Date('2026-12-05T22:00:00Z');
const lid = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const sub = (n: string, userId: string, leaderId: string | null) =>
  ({ id: n, userId, endpoint: `https://push.example.com/${n}`, p256dh: 'p', auth: 'a', createdAt: NOW.toISOString(), leaderId, bdayOn: true, lgremOn: true });
const USERS = [
  { id: 'q1', role: 'quad', quad: 'b79', status: 'active' },
  { id: 'j1', role: 'leader', leaderId: lid(1), status: 'active' },
  { id: 'j2', role: 'leader', leaderId: lid(2), status: 'active' },
];

async function make(kinds: AlertKind[]) {
  const subs = new InMemoryNoticePushRepository(), claims = new InMemoryAlertSendRepository();
  await subs.init();
  await subs.save(sub('quad-noleader', 'q1', null));
  await subs.save(sub('quad-leader', 'q1', lid(1)));
  await subs.save(sub('junior-own', 'j1', lid(1)));
  await subs.save(sub('junior-other', 'j2', lid(1))); // a junior whose device names another leader: not its own
  await subs.save(sub('quad-out', 'q1', lid(2))); // review X2: a Junior Guys login that picked a Senior Girls leader
  const once: string[] = [], per: string[] = [];
  const spy = { ...claims, prune: async () => {},
    claim: async (k: string, key: string, l: string) => { per.push(`${k}|${key}|${l}`); return true; },
    claimOnce: async (k: string, key: string) => { once.push(`${k}|${key}`); return true; } };
  const sent: string[] = [];
  const run = makeAlertRun({
    subs, users: { findAll: async () => USERS as any }, leaders: { findAll: async () => [{ id: lid(1), active: true, gender: 'male', grades: [7] }, { id: lid(2), active: true, gender: 'female', grades: [11] }] as any },
    settings: { getSettings: async () => ({ ministryConfig: { modules: { notices: 'on' }, structure: { timeZone: 'Australia/Brisbane' } } }) } as any,
    claims: spy as any, sender: async (s) => { sent.push(s.endpoint.split('/').pop()!); }, env: VAPID, errorLog: { record: async () => {} },
  }, kinds);
  return { run, sent, once, per };
}

describe('T10 recipients', () => {
  it('newp_assign reaches a junior\'s own device; bday never sees a junior sub', async () => {
    const seen: AlertCtx[] = [];
    const m = await make([
      { kind: 'newp_assign', async plan(ctx) { seen.push(ctx); return { skipped: null, items: [{ key: 'k', leaderId: lid(1), subs: ctx.juniorSubs, payload: {} }] }; } },
      { kind: 'bday', async plan(ctx) { seen.push(ctx); return { skipped: null, items: [] }; } },
    ]);
    await m.run.run(NOW, ['newp_assign', 'bday']);
    expect(m.sent).toEqual(['junior-own']);
    expect(m.per).toEqual([`newp_assign|k|${lid(1)}`]);
    expect(seen[1]!.subs.map((s) => s.id)).toEqual(['quad-leader']); // review X2: quad-out (out-of-scope pick) is dropped
  });
  it('a login-wide once kind reaches a quad login with no leader picked; claimOnce', async () => {
    const m = await make([{ kind: 'newp', async plan(ctx) {
      return { skipped: null, items: [{ key: 's1', leaderId: '', subs: ctx.logins, payload: {}, once: true }] }; } }]);
    await m.run.run(NOW, ['newp']);
    expect(m.sent.sort()).toEqual(['quad-leader', 'quad-noleader', 'quad-out']); // login-wide: the pick does not matter
    expect(m.once).toEqual(['newp|s1']);
  });
});

describe('T10 always-run list', () => {
  const BODY = { contractVersion: LINK_CONTRACT_VERSION, consoleId: '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a' };
  it('POST runs ALWAYS_RUN_KINDS; the cron runs them and silent (L8 T23)', async () => {
    const calls: string[][] = [];
    const c = makeSyncController({ sync: { housekeep: async () => {} } as never, reconcile: {} as never, nightSummary: {} as never, autoRun: { tick: async () => {}, promptHold: async () => "pass" as const },
      alerts: { run: async (_n: Date, which: string[]) => { calls.push(which); return {}; } } as never });
    await c.alerts({ body: BODY } as any);
    await c.alertsCron();
    expect(ALWAYS_RUN_KINDS).toEqual(['bday', 'lgrem', 'dnc', 'dnc_lift', 'newp', 'newp_assign', 'newp_nudge', 'newp_follow', 'health']); // L2 T24 appends dnc, dnc_lift; L5 T9 newp*; rev 32 health
    expect(calls).toEqual([ALWAYS_RUN_KINDS, [...ALWAYS_RUN_KINDS, 'silent']]);
  });
});

describe('T10 junior leader push', () => {
  const JUNIOR: Actor = { id: 'j1', role: 'leader', displayName: 'J', grade: null, quad: null, gender: null, leaderId: lid(1) };
  it('receivesAlertKind', () => {
    expect(receivesAlertKind({ role: 'leader' }, 'dnc')).toBe(false);
    expect(receivesAlertKind({ role: 'leader' }, 'newp_assign')).toBe(true);
    expect(receivesAlertKind({ role: 'quad' }, 'dnc')).toBe(true);
  });
  it('a junior subscribes with its own leader whatever the body says; pushConfig is not 403', async () => {
    const settings = new InMemorySettingsRepository(); await settings.init();
    await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, notices: 'on' } } } as never);
    const subs = new InMemoryNoticePushRepository(); await subs.init();
    const svc = makeNoticeService({} as never, settings, () => NOW, { subs, users: { findAll: async () => [] },
      leaders: { findAll: async () => [{ id: lid(1), active: true }, { id: lid(2), active: true }] as any, findById: async () => null }, env: VAPID });
    await expect(svc.pushConfig(JUNIOR)).resolves.toMatchObject({ publicKey: 'pub' });
    const r = await svc.subscribe(JUNIOR, { endpoint: 'https://push.example.com/x', keys: { p256dh: 'p', auth: 'a' }, leaderId: lid(2) });
    expect(r.leaderId).toBe(lid(1));
    expect((await subs.findAll())[0]!.leaderId).toBe(lid(1));
    await expect(svc.unsubscribe(JUNIOR, { endpoint: 'https://push.example.com/x' })).resolves.toEqual({ ok: true });
  });
});

describe('rev 32: health kind (admin handover 3.2)', () => {
  const HNOW = new Date('2026-12-08T03:00:00.000Z');
  const ago = (ms: number) => new Date(HNOW.getTime() - ms).toISOString();
  const H = 3_600_000, D = 24 * H;
  const ADMIN = { id: 'a1', userId: 'u1' } as never, LEADER = { id: 'l1', userId: 'u2' } as never;
  const ctxA = (admins: unknown[] = [ADMIN]): AlertCtx => ({ now: HNOW, tz: 'Australia/Brisbane', admins, logins: [ADMIN, LEADER], subs: [LEADER] } as unknown as AlertCtx);
  const cons = (health: object | null, o: object = {}) => ({ consoleId: 'c1', label: 'PC', linkRev: 32, lastSeenAt: ago(60_000), health, ...o } as never);
  const noRows = { list: async () => [] };
  const kind = (...cs: unknown[]) => makeHealthKind({ link: { listConsoles: async () => cs as never }, errorRows: noRows });
  const MAIL = { ok: false, at: ago(H), code: 'auth' as const, since: ago(2 * D) };
  const FRI_FAIL = { at: ago(2 * D), outcome: 'failed' as const, code: 'NETWORK' };

  it('three pushes with the exact titles and bodies, tag health:${key}, admins only, once', async () => {
    const stale = { at: ago(8 * D), outcome: 'done' as const, code: null };
    const m = (await kind(cons({ mail: MAIL })).plan(ctxA())).items;
    expect(m).toEqual([{ key: `mail:${MAIL.since}`, leaderId: '', once: true, subs: [ADMIN],
      payload: { title: 'Console email is failing', body: 'Alert emails from the church PC are not arriving. Open Admin > Is it working?', tag: `health:mail:${MAIL.since}` } }]);
    const f = (await kind(cons({ lastFriday: FRI_FAIL })).plan(ctxA())).items;
    expect(f).toEqual([{ key: `friday:${FRI_FAIL.at}`, leaderId: '', once: true, subs: [ADMIN],
      payload: { title: 'Friday run failed', body: "This week's Friday run failed. Open Admin > Is it working?", tag: `health:friday:${FRI_FAIL.at}` } }]);
    const x = (await kind(cons({ lastFriday: stale })).plan(ctxA())).items;
    expect(x).toEqual([{ key: `friday-missing:${stale.at}`, leaderId: '', once: true, subs: [ADMIN],
      payload: { title: 'No Friday run this week', body: "The church PC is on but the Friday run didn't happen. Open Admin > Is it working?", tag: `health:friday-missing:${stale.at}` } }]);
  });
  it('rev 33: late backups push once per last good time, also when the PC is off', async () => {
    const lastOkAt = ago(60 * H), backup = { ok: true, at: lastOkAt, lastOkAt, code: null };
    expect((await kind(cons({ backup }, { linkRev: 33, lastSeenAt: ago(9 * D) })).plan(ctxA())).items).toEqual([{ key: `backup:${lastOkAt}`, leaderId: '', once: true, subs: [ADMIN],
      payload: { title: 'Database backups have stopped', body: 'No good backup for over 2 days. Open Admin > Is it working?', tag: `health:backup:${lastOkAt}` } }]);
    const never = (await kind(cons({ backup: { ...backup, ok: false, lastOkAt: null } }, { linkRev: 33 })).plan(ctxA())).items[0]!;
    expect(never.payload).toMatchObject({ title: 'No database backup yet', body: 'The last try failed. Open Admin > Is it working?' });
    expect((await kind(cons({ backup: null }, { linkRev: 33 })).plan(ctxA())).items).toEqual([]);
  });
  it('no push for digest or update failures; none with lastFriday null; none below rev 32; none with no console', async () => {
    const bad = { digest: { at: ago(D), outcome: 'failed' as const, code: null }, update: { ok: false, at: ago(H), code: 'broken' as const }, lastFriday: null };
    expect((await kind(cons(bad)).plan(ctxA())).items).toEqual([]);
    expect((await kind(cons({ mail: MAIL, lastFriday: FRI_FAIL }, { linkRev: 31 })).plan(ctxA())).items).toEqual([]);
    expect((await kind().plan(ctxA())).items).toEqual([]);
    expect((await kind(cons(null)).plan(ctxA())).items).toEqual([]);
  });
  it('Y4: old lists push once per streak, six hours in, so a PC catching up after a night off says nothing', async () => {
    const at = (min: number) => new Date(HNOW.getTime() + min * 60_000);
    const m = (k: string, age: number) => ({ kind: k, takenAt: ago(age), rowCount: 5 });
    let t = at(0), mirrors: object[] = [];
    const link = { listActions: async () => [], listConsoles: async () => [cons(null, { lastSeenAt: t.toISOString() })] as never, mirrorState: async () => mirrors as never };
    const repo = new InMemoryErrorLogRepository();
    const log = makeErrorLogService({ repo, link, now: () => t });
    const run = async (min: number, now: object[]) => { t = at(min); mirrors = now; await log.sweep();
      return (await makeHealthKind({ link, errorRows: repo }).plan({ ...ctxA(), now: t, modules: MINISTRY_CONFIG_DEFAULTS.modules })).items; };
    const old = [m('groups', 2 * D), m('roster', 14 * H)];
    expect(await run(0, old)).toEqual([]);
    expect(await run(40, [m('groups', 0), m('roster', 0)])).toEqual([]); // caught up in time: the row is gone, nothing sent
    expect(await run(100, old)).toEqual([]);                             // a new streak starts its own wait
    expect(await run(459, old)).toEqual([]);
    const key = `lists:${at(100).toISOString()}`;
    expect(await run(460, old)).toEqual([{ key, leaderId: '', once: true, subs: [ADMIN],
      payload: { title: 'Elvanto lists are out of date', body: 'Open Is it working?', tag: `health:${key}` } }]);
    expect((await run(500, [m('groups', 0), m('roster', 14 * H)])).map((i) => i.key)).toEqual([key]); // the oldest recovers, another has not: the same key
    expect(await run(510, [m('groups', 0), m('roster', 0)])).toEqual([]);
  });
  it('a mail server that cannot be reached is pushed only after 6 h; a refused password or sender at once', async () => {
    const items = async (mail: object) => (await kind(cons({ mail: { ok: false, at: ago(60_000), ...mail } })).plan(ctxA())).items;
    expect(await items({ code: 'other', since: ago(6 * H - 60_000) })).toEqual([]);
    expect((await items({ code: 'other', since: ago(6 * H) })).map((i) => i.key)).toEqual([`mail:${ago(6 * H)}`]);
    for (const code of ['auth', 'sender']) expect(await items({ code, since: ago(60_000) })).toHaveLength(1);
    expect(await items({ code: 'other', since: null })).toHaveLength(1); // no start time to wait from: tell
  });
  describe('a push that reached nobody is tried again (health, silent); leader kinds stay at-most-once', () => {
    const send = async (kindName: 'health' | 'silent' | 'newp' | 'bday', outcomes: boolean[]) => {
      const subs = new InMemoryNoticePushRepository(), claims = new InMemoryAlertSendRepository();
      await subs.init();
      let tries = 0;
      const targets = outcomes.map((_, i) => sub(`s${i}`, 'u1', null));
      const once = kindName !== 'bday';
      const run = makeAlertRun({ subs, users: { findAll: async () => [] }, leaders: { findAll: async () => [] },
        settings: { getSettings: async () => ({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, notices: 'on' } } }) } as never,
        claims, env: VAPID, errorLog: { record: async () => {} },
        sender: async () => { if (!outcomes[tries++ % outcomes.length]) throw new Error('offline'); } } as never,
      [{ kind: kindName, async plan() { return { skipped: null, items: [{ key: 'k', leaderId: '', subs: targets, payload: {}, ...(once ? { once: true as const } : {}) }] }; } }]);
      await run.run(HNOW, [kindName]);
      const first = tries;
      await run.run(new Date(HNOW.getTime() + 15 * 60_000), [kindName]);
      return tries - first;
    };
    it('every send failed: health and silent go again', async () => {
      expect(await send('health', [false])).toBe(1);
      expect(await send('silent', [false])).toBe(1);
    });
    it('one send got through: no repeat', async () => { expect(await send('health', [true, false])).toBe(0); });
    it('leader and consent kinds keep the claim', async () => {
      expect(await send('newp', [false])).toBe(0);
      expect(await send('bday', [false])).toBe(0);
    });
  });
  it('Review Focus 4: zero admins gives no items, so claimOnce burns no key', async () => {
    expect((await kind(cons({ mail: MAIL, lastFriday: FRI_FAIL })).plan(ctxA([]))).items).toEqual([]);
  });
  it('a future at or since (more than 24 h ahead) pushes nothing', async () => {
    const ahead = new Date(HNOW.getTime() + D + 1).toISOString();
    expect((await kind(cons({ lastFriday: { ...FRI_FAIL, at: ahead }, mail: { ...MAIL, since: ahead } })).plan(ctxA())).items).toEqual([]);
  });
  it('two consoles: the newest by lastSeenAt decides', async () => {
    const olderBad = cons({ mail: MAIL }, { consoleId: 'c0', lastSeenAt: ago(3 * H) });
    const newerOk = cons({ mail: { ok: true, at: ago(H), code: null, since: null } });
    expect((await kind(olderBad, newerOk).plan(ctxA())).items).toEqual([]);
    expect((await kind(newerOk, olderBad).plan(ctxA())).items).toEqual([]);
    const newerBad = cons({ mail: MAIL }, { consoleId: 'c2', lastSeenAt: ago(1000) });
    expect((await kind(newerOk, newerBad).plan(ctxA())).items).toHaveLength(1);
  });
  it('through the alert run: one push per key, a repeat run sends nothing, a new failure pushes again', async () => {
    const subs = new InMemoryNoticePushRepository(), claims = new InMemoryAlertSendRepository();
    await subs.init();
    await subs.save(sub('adm', 'u1', null));
    await subs.save(sub('lead', 'u2', lid(1)));
    const sent: string[] = [], bodies: string[] = [];
    let health: object = { mail: MAIL, lastFriday: FRI_FAIL };
    const run = makeAlertRun({ subs, users: { findAll: async () => [{ id: 'u1', role: 'admin', status: 'active' }, { id: 'u2', role: 'leader', leaderId: lid(1), status: 'active' }] as never },
      leaders: { findAll: async () => [] }, settings: { getSettings: async () => ({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, notices: 'on' } } }) } as never,
      claims, sender: async (s: { endpoint: string }, p: string) => { sent.push(s.endpoint); bodies.push(JSON.parse(p).tag); }, env: VAPID, errorLog: { record: async () => {} } } as never,
    [makeHealthKind({ link: { listConsoles: async () => [cons(health)] as never }, errorRows: noRows })]);
    const r1 = await run.run(HNOW, ['health']);
    expect(r1.health).toMatchObject({ sent: 2, failed: 0 });
    expect(new Set(sent)).toEqual(new Set(['https://push.example.com/adm'])); // the admin's device only, never the leader's
    expect(bodies.sort()).toEqual([`health:friday:${FRI_FAIL.at}`, `health:mail:${MAIL.since}`]);
    await run.run(new Date(HNOW.getTime() + 15 * 60_000), ['health']);
    expect(sent).toHaveLength(2);
    health = { mail: { ...MAIL, since: ago(H) }, lastFriday: FRI_FAIL }; // the mail recovered and failed again: a new since
    await run.run(new Date(HNOW.getTime() + 30 * 60_000), ['health']);
    expect(sent).toHaveLength(3);
  });
});
