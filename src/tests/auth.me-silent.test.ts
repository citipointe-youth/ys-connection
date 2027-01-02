// L8 T24: an admin or oversight opening the app (GET /auth/me) also checks whether the church PC has gone quiet. At most once
// per 10 min per instance, a cheap pre-check first, the alert run inside 3 s; me always answers.
// On the youth service day (the site's own day and time zone) any login checks, after 35 min of silence instead of 6 h.
import { describe, it, expect } from 'vitest';
import { makeAuthController } from '../api/controllers/auth.controller';
import { makeSilentCheck } from '../services/silent-console-alert';
import { TEXT } from '../services/error-log-text';

const NOW = Date.parse('2026-12-08T06:10:00Z');
const H = 3_600_000, MIN = 60_000;
// NOW is Tue 4:10 pm in Brisbane. Default site: youth on Friday, so NOW is another day; TUE makes NOW a youth day.
const FRI = { serviceDayOfWeek: 5, timeZone: 'Australia/Brisbane' }, TUE = { ...FRI, serviceDayOfWeek: 2 };
const USER = { id: 'u1', role: 'admin', status: 'active', displayName: 'Sam Sample' };

function make(opts: { silentFor?: number; run?: () => Promise<unknown>; site?: typeof FRI; at?: number } = {}) {
  let now = opts.at ?? NOW;
  const runs: string[][] = [], recorded: unknown[] = [];
  let lists = 0, reads = 0;
  const settings = { getSettings: async () => { reads++; return { ministryConfig: { structure: { ...(opts.site ?? FRI) } } } as never; } };
  const check = makeSilentCheck({
    settings,
    link: { listConsoles: async () => { lists++; return [{ lastSeenAt: new Date((opts.at ?? NOW) - (opts.silentFor ?? 7 * H)).toISOString() }] as never; } },
    alerts: { run: async (_n: Date, which: string[]) => { runs.push(which); return opts.run ? opts.run() as never : {}; } },
    errorLog: { record: async (r: unknown) => { recorded.push(r); } },
    clock: () => now,
  });
  const ctl = makeAuthController({ auth: {} as never, users: { findById: async () => USER } as never, silentCheck: check });
  const me = (role: string) => ctl.me({ ctx: { id: 'u1', role } } as never);
  return { me, runs, recorded, settings, lists: () => lists, reads: () => reads, tick: (ms: number) => { now += ms; } };
}

describe('GET /auth/me for the shared door login', () => {
  it('carries no device list or sign-in history; another role keeps only the history', async () => {
    const full = { id: 'u1', status: 'active', displayName: 'Door', passwordHash: 'h', loginDevices: [{ id: 'dev-1', label: 'iPhone' }], loginHistory: ['2026-12-08T08:00:00Z'] };
    const ctl = (role: string) => makeAuthController({ auth: {} as never, users: { findById: async () => ({ ...full, role }) } as never, silentCheck: async () => {} });
    const door = await ctl('checkin').me({ ctx: { id: 'u1', role: 'checkin' } } as never);
    expect(door).not.toHaveProperty('loginDevices');
    expect(door).not.toHaveProperty('loginHistory');
    expect(door).not.toHaveProperty('passwordHash');
    const quad = await ctl('quad').me({ ctx: { id: 'u1', role: 'quad' } } as never);
    expect(quad).not.toHaveProperty('loginDevices'); // other phones' ids, picks and alert state
    expect(quad).toHaveProperty('loginHistory');
  });
});

describe('GET /auth/me silent check', () => {
  it('admin at 7 h silent -> one alert run of silent', async () => {
    const m = make();
    expect(await m.me('admin')).toMatchObject({ id: 'u1' });
    expect(m.runs).toEqual([['silent', 'health']]);
  });
  it('oversight triggers it too', async () => {
    const m = make();
    await m.me('oversight');
    expect(m.runs).toEqual([['silent', 'health']]);
  });
  it('not silent -> no alerts.run call', async () => {
    const m = make({ silentFor: 2 * H });
    await m.me('admin');
    expect(m.lists()).toBe(1);
    expect(m.runs).toEqual([]);
  });
  it('another day: a leader, quad or door login -> no check, and no query once the youth day is known', async () => {
    const m = make();
    await m.settings.getSettings(); // any other request on this instance
    for (const r of ['leader', 'quad', 'checkin']) await m.me(r);
    expect(m.reads()).toBe(1);
    expect(m.lists()).toBe(0);
  });
  it('another day, new instance: the youth day is read once, then a leader login reads nothing', async () => {
    const m = make();
    await m.me('leader');
    m.tick(11 * MIN);
    await m.me('quad');
    expect(m.reads()).toBe(1);
    expect(m.lists()).toBe(0);
  });
  it('a leader login on another day does not use up the 10 minutes of an admin', async () => {
    const m = make();
    await m.me('leader');
    await m.me('admin');
    expect(m.lists()).toBe(1);
  });
  it('another day keeps 6 h for an admin', async () => {
    const m = make({ silentFor: 5 * H });
    await m.me('admin');
    expect(m.runs).toEqual([]);
  });
  it('youth day: any login checks, after 35 min of silence', async () => {
    for (const r of ['leader', 'quad', 'checkin', 'oversight', 'admin']) {
      const m = make({ site: TUE, silentFor: 36 * MIN });
      await m.me(r);
      expect(m.runs).toEqual([['silent', 'health']]);
    }
    const quiet = make({ site: TUE, silentFor: 34 * MIN });
    await quiet.me('leader');
    expect(quiet.lists()).toBe(1);
    expect(quiet.runs).toEqual([]);
  });
  it('the youth day is the one in the site time zone', async () => {
    // Tue 11 pm in Brisbane is Wed 2 am in Auckland.
    const m = make({ at: Date.parse('2026-12-08T13:00:00Z'), site: { serviceDayOfWeek: 3, timeZone: 'Pacific/Auckland' }, silentFor: H });
    await m.me('leader');
    expect(m.runs).toEqual([['silent', 'health']]);
  });
  it('a changed youth day is picked up from the next settings read', async () => {
    const site = { ...FRI };
    const m = make({ site, silentFor: H });
    await m.me('leader');
    site.serviceDayOfWeek = 2;
    await m.settings.getSettings();
    await m.me('leader');
    expect(m.runs).toEqual([['silent', 'health']]);
  });
  it('a second admin me within 10 min -> no check; after 10 min -> checks again', async () => {
    const m = make();
    await m.me('admin');
    m.tick(9 * 60_000);
    await m.me('admin');
    expect(m.lists()).toBe(1);
    m.tick(2 * 60_000);
    await m.me('admin');
    expect(m.lists()).toBe(2);
  });
  it('alerts.run throws -> me still answers; recorded by count only', async () => {
    const m = make({ run: async () => { throw new Error('push down'); } });
    expect(await m.me('admin')).toMatchObject({ id: 'u1' });
    expect(m.recorded).toEqual([{ category: 'server', code: 'SILENT_CHECK_FAILED', route: 'auth/me', count: 1 }]);
    expect(TEXT.SILENT_CHECK_FAILED).toBeDefined();
  });
  it('alerts.run hangs -> me answers within 3.5 s', async () => {
    const m = make({ run: () => new Promise(() => {}) });
    const t0 = Date.now();
    expect(await m.me('admin')).toMatchObject({ id: 'u1' });
    expect(Date.now() - t0).toBeLessThan(3500);
  }, 5000);
});
