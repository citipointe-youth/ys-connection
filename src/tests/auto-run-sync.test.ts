// Auto run, Task 7: POST /sync/alerts ticks the auto run, filters the console's own consent prompts (spec 3.6), lowers the alert budget;
// POST /link/auto-run/skip is on the route table; hub().autoRun reads the service.
import { describe, it, expect } from 'vitest';
import { makeSyncController } from '../api/controllers/sync.controller';
import { LINK_CONTRACT_VERSION } from '../core/link-contract';
import { buildContainer } from '../container';
import { buildRoutes } from '../api/http/router';

const BODY = { contractVersion: LINK_CONTRACT_VERSION, consoleId: '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a' };
const counts = { save: 3, text: 0, record: 2, assume: 0, move: 0, held: 0 };
const DATE = '2026-12-11';
const ZERO = { leaders: 0, sent: 0, failed: 0, skipped: null };
type Hold = 'pass' | 'wait' | 'done';

function make(o: { hold?: Partial<Record<'save' | 'record', Hold | 'throw'>>; tick?: (now: Date, deadline: number) => Promise<void>; clock?: () => number; runMs?: number; alertsThrow?: boolean } = {}) {
  const seen: { which: string[]; due: any[]; budget: unknown }[] = [], holds: string[] = [], ticks: { now: Date; deadline: number }[] = [];
  let t = 1_000_000;
  const clock = o.clock ?? (() => t);
  const alerts = { run: async (_n: Date, which: string[], due: any[] = [], budget?: number) => {
    seen.push({ which, due, budget }); t += o.runMs ?? 0;
    if (o.alertsThrow) throw new Error('alerts down');
    return { bday: { leaders: 1, sent: 1, failed: 0, skipped: null }, ...Object.fromEntries(which.filter((w) => w.startsWith('consent')).map((w) => [w, { leaders: 1, sent: 1, failed: 0, skipped: null }])) }; } };
  const autoRun = {
    tick: async (now: Date, deadline: number) => { ticks.push({ now, deadline }); if (o.tick) await o.tick(now, deadline); },
    promptHold: async (kind: 'save' | 'record', date: string) => { holds.push(`${kind}|${date}`); const h = o.hold?.[kind] ?? 'pass'; if (h === 'throw') throw new Error('db down'); return h; },
  };
  const ctl = makeSyncController({ sync: { housekeep: async () => {} } as never, reconcile: {} as never, nightSummary: {} as never, alerts: alerts as never, autoRun, clock });
  const due = (kind: 'consentText' | 'consentRecord') => ({ kind, date: DATE, counts });
  return { ctl, seen, holds, ticks, due };
}

describe('POST /sync/alerts: the auto run tick', () => {
  it('a tick that rejects never breaks the alerts reply', async () => {
    const m = make({ tick: async () => { throw new Error('boom'); } });
    await expect(m.ctl.alerts({ body: BODY } as any)).resolves.toEqual({ bday: { leaders: 1, sent: 1, failed: 0, skipped: null } });
    expect(m.ticks).toHaveLength(1);
  });

  it('M-8: an alerts.run that throws still ticks the auto run, then the error goes on', async () => {
    const m = make({ alertsThrow: true });
    await expect(m.ctl.alerts({ body: BODY } as any)).rejects.toThrow('alerts down');
    expect(m.ticks).toHaveLength(1);
  });

  it('budgets: alerts.run gets 20 s; tick gets start + 45 s', async () => {
    const m = make({ runMs: 20_000 });
    await m.ctl.alerts({ body: BODY } as any);
    expect(m.seen[0]!.budget).toBe(20_000);
    expect(m.ticks[0]!.deadline).toBe(1_000_000 + 45_000);
  });

  it('a 20 s alert run plus a tick that stops at its deadline answers before 60 s', async () => {
    let now = 0;
    const ctl = makeSyncController({ sync: { housekeep: async () => {} } as never, reconcile: {} as never, nightSummary: {} as never,
      alerts: { run: async () => { now += 20_000; return {}; } } as never, clock: () => now,
      autoRun: { tick: async (_n: Date, deadline: number) => { while (now < deadline) now += 5_000; }, promptHold: async () => 'pass' as const } });
    await ctl.alerts({ body: BODY } as any);
    expect(now).toBeLessThan(60_000);
  });
});

describe('POST /sync/alerts: I-1 the deadline starts with the request', () => {
  it('a slow housekeep (15 s) eats into the tick budget: deadline = request start + 45 s', async () => {
    let now = 1_000_000;
    const ticks: number[] = [];
    const ctl = makeSyncController({ sync: { housekeep: async () => { now += 15_000; } } as never, reconcile: {} as never, nightSummary: {} as never,
      alerts: { run: async () => ({}) } as never, clock: () => now,
      autoRun: { tick: async (_n: Date, deadline: number) => { ticks.push(deadline); }, promptHold: async () => 'pass' as const } });
    await ctl.alerts({ body: BODY } as any);
    expect(ticks).toEqual([1_000_000 + 45_000]);
  });
});

describe('POST /sync/alerts: the console prompt hold (spec 3.6)', () => {
  it('done: consentText is not passed to alerts.run; reply keeps the kind as zeros', async () => {
    const m = make({ hold: { save: 'done' } });
    const r = await m.ctl.alerts({ body: { ...BODY, due: [m.due('consentText')] } } as any);
    expect(m.seen[0]!.which).not.toContain('consentText');
    expect(m.seen[0]!.due).toEqual([]);
    expect(r).toEqual({ bday: { leaders: 1, sent: 1, failed: 0, skipped: null }, consentText: ZERO });
    expect(m.holds).toEqual([`save|${DATE}`]);
  });

  it('wait: consentRecord is not passed and the reply has no consentRecord key', async () => {
    const m = make({ hold: { record: 'wait' } });
    const r = await m.ctl.alerts({ body: { ...BODY, due: [m.due('consentRecord')] } } as any);
    expect(m.seen[0]!.which).not.toContain('consentRecord');
    expect(m.seen[0]!.due).toEqual([]);
    expect('consentRecord' in r).toBe(false);
    expect(m.holds).toEqual([`record|${DATE}`]);
  });

  it('pass: the entry goes through unchanged', async () => {
    const m = make({ hold: { save: 'pass' } });
    const d = m.due('consentText');
    const r = await m.ctl.alerts({ body: { ...BODY, due: [d] } } as any);
    expect(m.seen[0]!.which).toContain('consentText');
    expect(m.seen[0]!.due).toEqual([d]);
    expect(r).toHaveProperty('consentText');
  });

  it('a promptHold throw counts as pass', async () => {
    const m = make({ hold: { record: 'throw' } });
    await m.ctl.alerts({ body: { ...BODY, due: [m.due('consentRecord')] } } as any);
    expect(m.seen[0]!.which).toContain('consentRecord');
    expect(m.seen[0]!.due).toHaveLength(1);
  });

  it('two entries: one waits, one passes', async () => {
    const m = make({ hold: { save: 'wait', record: 'pass' } });
    const r = await m.ctl.alerts({ body: { ...BODY, due: [m.due('consentText'), m.due('consentRecord')] } } as any);
    expect(m.seen[0]!.which).toContain('consentRecord');
    expect(m.seen[0]!.which).not.toContain('consentText');
    expect(m.seen[0]!.due.map((d) => d.kind)).toEqual(['consentRecord']);
    expect('consentText' in r).toBe(false);
  });

  it('no due entries: promptHold is never asked', async () => {
    const m = make();
    await m.ctl.alerts({ body: BODY } as any);
    expect(m.holds).toEqual([]);
  });
});

describe('POST /link/auto-run/skip route', () => {
  it('is on the table, session auth, intake:admin scope', async () => {
    const { services } = await buildContainer();
    const r = buildRoutes(services).find((x) => x.method === 'POST' && x.path === '/link/auto-run/skip');
    expect(r).toBeTruthy();
    expect(r!.auth).toBe(true);
    expect(r!.scope).toMatchObject({ by: 'role' });
    expect((r!.scope as { why: string }).why).toContain('intake:admin');
  });
});
