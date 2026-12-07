// L1 T10 (F-05, G1-10): the round's push kinds, one always-run list, login-wide and junior recipients.
import { describe, it, expect } from 'vitest';
import { InMemoryNoticePushRepository, InMemoryAlertSendRepository, InMemorySettingsRepository } from '../repositories/in-memory/in-memory.repositories';
import { makeAlertRun, ALWAYS_RUN_KINDS, type AlertKind, type AlertCtx } from '../services/alert-run.service';
import { makeSyncController } from '../api/controllers/sync.controller';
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
    expect(ALWAYS_RUN_KINDS).toEqual(['bday', 'lgrem', 'dnc', 'dnc_lift', 'newp', 'newp_assign', 'newp_nudge']); // L2 T24 appends dnc, dnc_lift; L5 T9 newp*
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
