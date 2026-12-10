import { describe, it, expect } from 'vitest';
import { busFixture, recordingRouting } from './helpers/bus-fixtures';
import { GoogleRoutingProvider } from '../services/routing/google-routing-provider';
import { brisbaneMonth, ROUTING_FREE_SHIPMENTS, ROUTING_LIMIT_MSG } from '../services/routing/routing-guard';
import { InMemoryRoutingUsageRepository } from '../repositories/in-memory';
import type { SolveProblem } from '../services/routing/routing-provider';
import type { BusCtx } from '../services/bus.service';

// T10: Google Route Optimization monthly cost guard (1,000 free shipments per Brisbane calendar month).
const thisMonth = () => brisbaneMonth(new Date());

async function guarded(used: number) {
  const usage = new InMemoryRoutingUsageRepository();
  if (used) await usage.add(thisMonth(), used);
  const { provider, calls } = recordingRouting();
  const f = await busFixture({ routing: provider, routingUsage: usage });
  const rv = await f.car('Van A', 8, ['L1', 'L2']);
  const a = await f.rider('s1'), b = await f.rider('s2');
  await f.svc.moveRider(f.admin, a.id, { runVehicleId: rv });
  await f.svc.moveRider(f.admin, b.id, { runVehicleId: rv });
  calls.solve.length = 0;
  const as = (role: string, override = false): BusCtx => ({ ...f.admin, actor: { ...f.admin.actor, id: 'u-' + role, role } as BusCtx['actor'], routingOverride: override });
  return { f, usage, calls, rv, a, b, as };
}

describe('brisbaneMonth', () => {
  it('rolls over at Brisbane midnight on the 1st (14:00Z the day before)', () => {
    expect(brisbaneMonth(new Date('2026-12-31T13:59:59Z'))).toBe('2026-12-01');
    expect(brisbaneMonth(new Date('2026-12-31T14:00:00Z'))).toBe('2027-01-01');
    expect(brisbaneMonth(new Date('2026-02-28T14:00:00Z'))).toBe('2026-03-01');
  });
});

describe('in-memory routing usage', () => {
  it('adds per month and reads 0 for an unseen month', async () => {
    const u = new InMemoryRoutingUsageRepository();
    await u.add('2026-12-01', 3); await u.add('2026-12-01', 4); await u.add('2027-01-01', 1);
    expect(await u.get('2026-12-01')).toBe(7);
    expect(await u.get('2027-01-01')).toBe(1);
    expect(await u.get('2026-11-01')).toBe(0);
  });
});

describe('monthly routing guard (bus service)', () => {
  it('lets a solve that lands exactly on 1,000 through', async () => {
    const { f, calls, as } = await guarded(ROUTING_FREE_SHIPMENTS - 2); // the map solve has 2 stops
    await f.svc.analysisMap(as('oversight'));
    expect(calls.solve).toHaveLength(1);
  });

  it('blocks a non-admin one shipment over, with the exact message, and never calls Google', async () => {
    const { f, calls, as } = await guarded(ROUTING_FREE_SHIPMENTS - 1);
    await expect(f.svc.analysisMap(as('oversight'))).rejects.toMatchObject({ code: 'ROUTING_LIMIT', message: ROUTING_LIMIT_MSG });
    expect(ROUTING_LIMIT_MSG).toBe('Monthly free routing limit reached; resets on the 1st');
    expect(calls.solve).toHaveLength(0);
  });

  it('a non-admin override flag changes nothing', async () => {
    const { f, as } = await guarded(ROUTING_FREE_SHIPMENTS);
    await expect(f.svc.analysisMap(as('oversight', true))).rejects.toMatchObject({ code: 'ROUTING_LIMIT' });
  });

  it('asks the admin to confirm (distinct code), and runs with the override flag', async () => {
    const { f, calls, as } = await guarded(ROUTING_FREE_SHIPMENTS);
    await expect(f.svc.analysisMap(as('admin'))).rejects.toMatchObject({ code: 'ROUTING_LIMIT_CONFIRM', statusCode: 409 });
    expect(calls.solve).toHaveLength(0);
    await f.svc.analysisMap(as('admin', true));
    expect(calls.solve).toHaveLength(1);
  });

  it('Suggest: a non-admin sees the message as the reason; the admin gets the confirm error', async () => {
    const { f, as } = await guarded(ROUTING_FREE_SHIPMENTS);
    expect(await f.svc.suggest(as('oversight'))).toMatchObject({ unavailable: true, reason: ROUTING_LIMIT_MSG });
    await expect(f.svc.suggest(as('admin'))).rejects.toMatchObject({ code: 'ROUTING_LIMIT_CONFIRM' });
  });

  it('last month does not count (month rollover)', async () => {
    const { f, usage, calls, as } = await guarded(0);
    await usage.add('2000-01-01', 5000);
    await f.svc.analysisMap(as('oversight'));
    expect(calls.solve).toHaveLength(1);
  });

  it('a blocked car re-order keeps the current stop order without an error', async () => {
    const { f, calls, rv, as } = await guarded(ROUTING_FREE_SHIPMENTS);
    const c = await f.rider('s3');
    const before = (await f.svc.getRun(f.admin)).riders.filter((r) => r.runVehicleId === rv).map((r) => [r.id, r.stopOrder]);
    const moved = await f.svc.moveRider(as('oversight'), c.id, { runVehicleId: rv });
    expect(moved).toMatchObject({ runVehicleId: rv, reordered: true });
    expect(calls.solve).toHaveLength(0);
    const after = (await f.svc.getRun(f.admin)).riders.filter((r) => r.runVehicleId === rv);
    for (const [id, order] of before) expect(after.find((r) => r.id === id)!.stopOrder).toBe(order);
    expect(after.find((r) => r.id === c.id)!.stopOrder).toBe(3); // appended last
    // the admin's implicit re-order is not a confirm either
    const d = await f.rider('s4');
    await expect(f.svc.moveRider(f.admin, d.id, { runVehicleId: rv })).resolves.toMatchObject({ reordered: true });
  });
});

describe('GoogleRoutingProvider counts every optimizeTours POST', () => {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  const problem: SolveProblem = { startIso: '2026-10-09T21:00:00.000Z', targetRouteMin: 45, polylines: false,
    vehicles: [{ start: { placeId: 'C' }, end: null, capacity: 3 }],
    stops: ['A', 'B', 'D'].map((id, i) => ({ point: { placeId: id }, allowedVehicles: i === 2 ? [] : null, costs: [], optional: true })) };
  const cfg = { apiKey: 'k', saEmail: 'e', saPrivateKey: 'x', projectId: 'p' };

  it('counts the shipments actually sent (no-car stops left out) and counts a re-POST again', async () => {
    let posts = 0;
    const fetchFn = (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.startsWith('https://places.googleapis.com/')) return json({ location: { latitude: -27.5, longitude: 153.1 } });
      posts++;
      if (posts === 1) return new Response(JSON.stringify({ error: { message: 'No LatLng location for placeId "A" available' } }), { status: 400 });
      return json({ routes: [{ visits: [{}, {}], transitions: [{ travelDuration: '60s' }, {}, {}] }] });
    }) as typeof fetch;
    const counted: number[] = [];
    const g = new GoogleRoutingProvider(cfg, fetchFn, Date.now, async (n) => { counted.push(n); });
    (g as unknown as { token: unknown }).token = { value: 't', expiresAt: Date.now() + 3600_000 }; // skip the JWT sign-in
    await g.solve(problem, new AbortController().signal);
    expect(posts).toBe(2);
    expect(counted).toEqual([2, 2]);
  });
});

describe('SPA: routing line and admin confirm', () => {
  it('admin header line: plain, amber from 800, red from 1,000; nothing without the count', async () => {
    const { loadFns } = await import('./helpers/extract-fn');
    const { _busRoutingLine } = loadFns(['_busRoutingLine', 'esc']);
    expect(_busRoutingLine(undefined)).toBe('');
    expect(_busRoutingLine({ routingUsed: 12 })).toContain('Routing this month: 12 / 1,000 stops');
    expect(_busRoutingLine({ routingUsed: 12 })).not.toContain('style=');
    expect(_busRoutingLine({ routingUsed: 800 })).toContain('var(--warn)');
    expect(_busRoutingLine({ routingUsed: 1000 })).toContain('var(--bad)');
  });
  it('_busGet retries once with routingOverride=1 only after the admin says yes', async () => {
    const { loadFns } = await import('./helpers/extract-fn');
    const mk = (yes: boolean) => loadFns(['_busGet', '_busRoutingRetry', '_busOverride'], `
      const urls = []; let n = 0;
      const _busQs = (x) => 'now=1' + (x ? '&' + x : '');
      const confirm = () => ${yes};
      const API = { fresh: async (u) => { urls.push(u); if (n++ === 0) { const e = new Error('x'); e.code = 'ROUTING_LIMIT_CONFIRM'; throw e; } return { ok: 1 }; } };
      const __urls = () => urls;`, ['_busGet', '__urls']);
    const y = mk(true);
    expect(await y._busGet('/bus/run/suggest')).toEqual({ ok: 1 });
    expect(y.__urls()).toEqual(['/bus/run/suggest?now=1', '/bus/run/suggest?now=1&routingOverride=1']);
    const no = mk(false);
    await expect(no._busGet('/bus/run/suggest')).rejects.toMatchObject({ code: 'ROUTING_LIMIT_CONFIRM' });
    expect(no.__urls()).toHaveLength(1);
  });
});
