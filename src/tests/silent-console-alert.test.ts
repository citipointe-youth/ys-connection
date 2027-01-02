// L8 T23 (RB-?1 A, RB-X1): the church PC has gone quiet. One push per silent spell, to admins only, from the daily cron.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { InMemoryNoticePushRepository, InMemoryAlertSendRepository } from '../repositories/in-memory/in-memory.repositories';
import { makeAlertRun, type AlertCtx } from '../services/alert-run.service';
import { makeSilentKind } from '../services/silent-console-alert';
import { makeSyncController } from '../api/controllers/sync.controller';

const VAPID = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:x@example.com' };
const NOW = new Date('2026-12-08T06:10:00Z'); // Tue 4:10 pm Brisbane
const H = 3_600_000;
const seen = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const link = (...at: string[]) => ({ listConsoles: async () => at.map((lastSeenAt, i) => ({ consoleId: `c${i}`, label: 'PC', lastSeenAt } as never)) });
const ADMIN = { id: 'a1', userId: 'u1' } as never, LEADER = { id: 'l1', userId: 'u2' } as never;
const ctx = (now = NOW, serviceDayOfWeek = 5): AlertCtx => ({ now, tz: 'Australia/Brisbane', structure: { timeZone: 'Australia/Brisbane', serviceDayOfWeek }, admins: [ADMIN], logins: [ADMIN, LEADER] as never, subs: [LEADER] as never } as unknown as AlertCtx);

describe('makeSilentKind', () => {
  it('5 h silent -> no item', async () => {
    expect((await makeSilentKind({ link: link(seen(5 * H)) }).plan(ctx())).items).toEqual([]);
  });
  it('7 h silent -> one once item, key = lastSeenAt, admins only, the plain words', async () => {
    const last = new Date('2026-12-07T23:10:00Z').toISOString(); // Tue 9:10 am Brisbane, 7 h before NOW
    const p = await makeSilentKind({ link: link(seen(30 * H), last) }).plan(ctx());
    expect(p.items).toHaveLength(1);
    const it0 = p.items[0]!;
    expect(it0).toMatchObject({ key: last, once: true, leaderId: '', subs: [ADMIN] });
    expect(it0.payload).toMatchObject({ title: 'The church PC is off',
      body: 'It hasn’t been in touch since Tue 9:10 am. Check-ins, reminders and syncs are waiting.' });
  });
  it('on the youth service day 35 min of silence is enough; 34 is not', async () => {
    const at = async (min: number) => (await makeSilentKind({ link: link(seen(min * 60_000)) }).plan(ctx(NOW, 2))).items.length; // NOW is a Tuesday
    expect(await at(36)).toBe(1);
    expect(await at(34)).toBe(0);
    expect((await makeSilentKind({ link: link(seen(36 * 60_000)) }).plan(ctx())).items).toEqual([]); // a Friday site: 6 h
  });
  it('no consoles -> no item', async () => {
    expect((await makeSilentKind({ link: link() }).plan(ctx())).items).toEqual([]);
  });
});

describe('silent through the alert run: one push per spell', () => {
  async function make(at: () => string) {
    const subs = new InMemoryNoticePushRepository(), claims = new InMemoryAlertSendRepository();
    await subs.init();
    await subs.save({ id: 'adm', userId: 'u1', endpoint: 'https://push.example.com/adm', p256dh: 'p', auth: 'a', createdAt: NOW.toISOString(), leaderId: null, bdayOn: true, lgremOn: true } as never);
    const sent: string[] = [];
    const run = makeAlertRun({ subs, users: { findAll: async () => [{ id: 'u1', role: 'admin', status: 'active' }] as never }, leaders: { findAll: async () => [] },
      settings: { getSettings: async () => ({ ministryConfig: { modules: { notices: 'on' }, structure: { timeZone: 'Australia/Brisbane' } } }) } as never,
      claims, sender: async (s) => { sent.push(s.endpoint); }, env: VAPID, errorLog: { record: async () => {} } },
    [makeSilentKind({ link: { listConsoles: async () => [{ lastSeenAt: at() }] as never } })]);
    return { run, sent };
  }
  it('a second run in the same spell sends nothing; a new spell sends again', async () => {
    let last = seen(7 * H);
    const m = await make(() => last);
    await m.run.run(NOW, ['silent']);
    await m.run.run(new Date(NOW.getTime() + 24 * H), ['silent']);
    expect(m.sent).toHaveLength(1);
    last = new Date(NOW.getTime() + 30 * H).toISOString(); // the PC came back, then went quiet again
    await m.run.run(new Date(NOW.getTime() + 40 * H), ['silent']);
    expect(m.sent).toHaveLength(2);
  });
  it('pinning (N3): a list naming the unregistered newp_nudge does not throw', async () => {
    const m = await make(() => seen(H));
    await expect(m.run.run(NOW, ['silent', 'newp_nudge'])).resolves.toBeDefined();
  });
});

describe('the daily cron', () => {
  it('alertsCron runs the always-run kinds and silent', async () => {
    const calls: string[][] = [];
    const c = makeSyncController({ sync: { housekeep: async () => {} } as never, reconcile: {} as never, nightSummary: {} as never, autoRun: { tick: async () => {}, promptHold: async () => "pass" as const },
      alerts: { run: async (_n: Date, which: string[]) => { calls.push(which); return {}; } } as never });
    await c.alertsCron();
    expect(calls).toEqual([['bday', 'lgrem', 'dnc', 'dnc_lift', 'newp', 'newp_assign', 'newp_nudge', 'newp_follow', 'health', 'silent']]); // L5 T9
  });
  it('vercel.json has exactly the one cron', () => {
    const v = JSON.parse(readFileSync(join(__dirname, '..', '..', 'vercel.json'), 'utf8'));
    expect(v.crons).toEqual([{ path: '/sync/alerts', schedule: '0 23 * * *' }]);
  });
});
