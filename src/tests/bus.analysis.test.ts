import { describe, it, expect } from 'vitest';
import { busFixture, recordingRouting, stubRouting } from './helpers/bus-fixtures';
import { BUS_CAR_COLOURS } from '../services/bus-logic';

// One car, two riders: legs church→Jess 600s, Jess→Sam 300s, Sam→church 900s; every skip leg 700s.
const fixed = stubRouting({
  solve: async (p) => ({ skipped: [], routes: [{ vehicle: 0, stops: p.stops.map((_, i) => i),
    legsSec: p.stops.length === 2 ? [600, 300, 900] : p.stops.map(() => 60), totalSec: 1800, polyline: null, legPolylines: [] }] }),
  matrix: async (pairs) => pairs.map(() => 700),
});

describe('route analysis', () => {
  it('ranks riders by detour and flags ≥ detourMin or ≥ detourPct', async () => {
    const f = await busFixture({ routing: fixed });
    const van = await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1'); const sam = await f.rider('s2');
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: van });
    await f.svc.moveRider(f.admin, sam.id, { runVehicleId: van });
    const a = await f.svc.analysis(f.ctx('oversight'));
    expect(a.cars).toHaveLength(1);
    expect(a.cars[0]).toMatchObject({ runVehicleId: van, name: 'Van', routeMin: 30 });
    expect(a.cars[0]!.riders.map((r) => [r.name, r.stop, r.detourMin, r.detourPct, r.flagged])).toEqual([
      ['Sam Odefake', 2, 8, 28, true],      // 300+900−700 = 500s; 28% of 1800s ≥ 20%
      ['Jess Tranfake', 1, 3, 11, false],   // 600+300−700 = 200s
    ]);
    expect(a).toMatchObject({ detourMin: 10, detourPct: 20, unassigned: 0, longestMin: 30, totalMin: 30 });
  });

  // I5 (controller ruling): one small matrix per car, built from that car's own skip pairs —
  // not every car's legs mixed into shared 25-pair chunks — and cached alongside the solve.
  it('I5: one matrix call per car, not one combined call across all cars — and the result is cached per run version', async () => {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    const vanA = await f.car('Van A', 8, ['L1', 'L2']);
    const vanB = await f.car('Van B', 8, ['L3', 'L4']);
    const jess = await f.rider('s1'); const sam = await f.rider('s2');
    const riley = await f.rider('s3'); const mia = await f.rider('s4');
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: vanA });
    await f.svc.moveRider(f.admin, sam.id, { runVehicleId: vanA });
    await f.svc.moveRider(f.admin, riley.id, { runVehicleId: vanB });
    await f.svc.moveRider(f.admin, mia.id, { runVehicleId: vanB });
    const a = await f.svc.analysis(f.ctx('oversight'));
    expect(a.cars).toHaveLength(2);
    // One call per car (not 1 combined call across both cars' pairs), each scoped to just that
    // car's own small set of skip pairs — never the whole run mixed together.
    expect(rec.calls.matrix).toBe(2);
    for (const pairs of rec.calls.matrixCalls) expect(pairs.length).toBe(2);
    // Re-opening analysis at the same run version must not pay Google again.
    rec.calls.matrix = 0; rec.calls.matrixCalls = [];
    await f.svc.analysis(f.ctx('oversight'));
    expect(rec.calls.matrix).toBe(0);
  });

  // M6: a Bus-settings change (church/leave time/target route length) doesn't bump the run
  // version, so without them in the cache key a warm instance would keep serving a stale solve.
  it('M6: a target-route-length change busts the analysis cache even though the run version is unchanged', async () => {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    await f.car('Van', 8, ['L1', 'L2']);
    await f.rider('s1'); await f.rider('s2');
    await f.svc.generate(f.admin, { mode: 'all' });
    rec.calls.solve.length = 0;
    const v0 = (await f.svc.getRun(f.admin)).run.version;
    await f.svc.analysis(f.ctx('oversight'));
    expect(rec.calls.solve).toHaveLength(1);
    const s = await f.settings.getSettings();
    await f.settings.updateSettings({ ministryConfig: { ...s.ministryConfig,
      busMinistry: { ...s.ministryConfig.busMinistry, targetRouteMin: s.ministryConfig.busMinistry.targetRouteMin + 5 } } });
    expect((await f.svc.getRun(f.admin)).run.version).toBe(v0); // a settings change alone never touches the run
    await f.svc.analysis(f.ctx('oversight'));
    expect(rec.calls.solve).toHaveLength(2); // re-solved, not served stale from the old key
  });

  // M5: an empty map (no riders placed yet) always 400s against the real Static Maps API —
  // fail fast server-side instead of a guaranteed-failing Google call on every open.
  it('M5: no routes placed yet → 400 before any map call', async () => {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    await f.car('Van', 8, ['L1', 'L2']); // a running car but no riders placed into it
    await expect(f.svc.analysisMap(f.ctx('oversight'))).rejects.toMatchObject({ statusCode: 400 });
    expect(rec.calls.map).toHaveLength(0);
  });

  // Task 4: analysisSolve used to keep exactly one cached solve (module-level `lastAnalysis`),
  // so analysing a SECOND run (or the same run under a different settings-driven key) evicted
  // the first — re-opening it then paid Google again even though nothing about it had changed.
  it('Task 4: analysing two different runs in sequence does not evict either from the cache', async () => {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    const bigId = await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1');
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: bigId });

    const week2 = { ...f.admin, localNow: '2026-10-16T19:00' };
    const sam = await f.svc.addRider(week2, { studentId: 's2', newAddress: { label: 'Home', address: 's2 Test St, Testville', placeId: 'fake:s2' } });
    const vanWeek2 = (await f.svc.getRun(week2)).vehicles.find((v) => v.name === 'Van')!.id;
    await f.svc.moveRider(week2, sam.id, { runVehicleId: vanWeek2 });

    await f.svc.analysis(f.ctx('oversight'));                                 // week 1 → solve #1
    await f.svc.analysis({ ...f.ctx('oversight'), localNow: week2.localNow }); // week 2 → solve #2
    expect(rec.calls.solve).toHaveLength(2);
    await f.svc.analysis(f.ctx('oversight')); // re-open week 1 — must be served from cache
    expect(rec.calls.solve).toHaveLength(2);
    await f.svc.analysis({ ...f.ctx('oversight'), localNow: week2.localNow }); // and week 2 again
    expect(rec.calls.solve).toHaveLength(2);
  });

  // Task 1 (bug): fleetNow already excluded an own car's drive time from "before" (filtering on
  // now.cars[k].vehicleId); "after" must exclude it the same way — own-car riders are never part
  // of the "Try +N cars" reshuffle question, on either side of the comparison.
  it("Task 1: before/after both exclude a leader's own car from drive-time totals", async () => {
    const f = await busFixture();
    const bigId = await f.car('Big', 8, ['L1', 'L2']);
    const jess = await f.rider('s1');
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: bigId });
    const riley = await f.rider('s3'); const mia = await f.rider('s4');
    await f.svc.saveOwnCar(f.ctx('quad', 'L3'), { car: { name: "Amy's car", seats: 4, plate: null, endsAt: 'church', endsAddress: null, endsPlaceId: null },
      riderIds: [riley.id, mia.id] });
    const x = await f.svc.extraCars(f.admin, { count: 1, seats: 6 });
    // Only Jess (the one fleet rider) counts on either side — Amy's own car's drive time never
    // shows up in before OR after, and no extra/own-car entry appears in the per-car breakdown.
    expect(x.before).toMatchObject({ unassigned: 0 });
    expect(x.after).toMatchObject({ unassigned: 0 });
    expect(x.before.totalMin).toBe(x.after.totalMin);
    expect(x.before.longestMin).toBe(x.after.longestMin);
    expect(x.cars.map((c) => c.label)).toEqual(['Big']);
  });

  it('every Bus login except a non-coordinating junior leader (2026-10-15); module off → 404', async () => {
    const f = await busFixture();
    await expect(f.svc.analysis(f.ctx('quad'))).resolves.toBeTruthy();
    await expect(f.svc.analysis(f.ctx('quad'))).resolves.toBeTruthy();
    await expect(f.svc.analysis(f.ctx('leader'))).rejects.toMatchObject({ statusCode: 403 });
    const s0 = await f.settings.getSettings();
    await f.settings.updateSettings({ ministryConfig: { ...s0.ministryConfig, busMinistry: { ...s0.ministryConfig.busMinistry, coordinatorLeaderIds: ['L1'] } } });
    await expect(f.svc.analysis(f.ctx('quad', 'L1'))).resolves.toBeTruthy();
    const off = await busFixture();
    const s = await off.settings.getSettings();
    await off.settings.updateSettings({ ministryConfig: { ...s.ministryConfig, modules: { ...s.ministryConfig.modules, busMinistry: false } } });
    await expect(off.svc.analysis(off.admin)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('Try +1 car re-solves with a virtual car and saves nothing', async () => {
    const f = await busFixture();
    await f.car('Small', 4, ['L1', 'L2']); // 2 youth seats
    for (const s of ['s1', 's2', 's3', 's4']) await f.rider(s);
    await f.svc.generate(f.admin, { mode: 'all' });
    const before = await f.svc.getRun(f.admin);
    const x = await f.svc.extraCars(f.admin, { count: 1, seats: 6 });
    expect(x).toMatchObject({ count: 1, seats: 6, before: { unassigned: 2 }, after: { unassigned: 0 } });
    const after = await f.svc.getRun(f.admin);
    expect(after.run.version).toBe(before.run.version);
    expect(after.riders.map((r) => r.runVehicleId)).toEqual(before.riders.map((r) => r.runVehicleId));
    await expect(f.svc.extraCars(f.admin, { count: 3, seats: 6 })).rejects.toMatchObject({ statusCode: 400 });
    // Task 8 (owner): per-car breakdown, built from the same solve — existing car keeps its
    // name, the hypothetical one is "Extra car N"; every rider is placed across the two.
    expect(x.cars.map((c) => c.label).sort()).toEqual(['Extra car 1', 'Small']);
    expect(x.cars.reduce((n, c) => n + c.riders, 0)).toBe(4);
    for (const c of x.cars) {
      expect(c.extra).toBe(c.label === 'Extra car 1');
      expect(c.stops).toHaveLength(c.riders);
      for (const s of c.stops) {
        expect(s.name).toBeTruthy();
        expect(s.arriveAt).toMatch(/^\d{2}:\d{2}$/);
      }
      expect(c.finishAt).toMatch(/^\d{2}:\d{2}$/);
      expect(c.driveMinutes).toBeGreaterThanOrEqual(0);
    }
  });

  it('static map: numbered markers in car colours, no names sent, solve reused from analysis', async () => {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    await f.car('Van', 8, ['L1', 'L2']);
    // Task 4: two riders of the same gender — a mixed pair in the one car would trigger the
    // "never exactly one girl" rule (no alternative car here) and bump one to Unassigned,
    // which isn't what this test is about.
    await f.rider('s2'); await f.rider('s3');
    await f.svc.generate(f.admin, { mode: 'all' });
    rec.calls.solve.length = 0;
    await f.svc.analysis(f.admin);
    const img = await f.svc.analysisMap(f.admin);
    expect(rec.calls.solve).toHaveLength(1);
    expect(img.contentType).toBe('image/svg+xml');
    const { paths, markers } = rec.calls.map[0]!;
    expect(markers.map((m) => m.label)).toEqual(['1', '2']);
    expect(new Set([...paths, ...markers].map((x) => x.colour))).toEqual(new Set([BUS_CAR_COLOURS[0]]));
    // markers carry only colour, 1-char label and numbers (paths are encoded polylines, so not string-checked)
    expect(markers.every((m) => Object.keys(m).sort().join() === 'colour,label,lat,lng')).toBe(true);
  });

  it('Google failure → 502 ROUTING_FAILED', async () => {
    const f = await busFixture({ routing: stubRouting({ matrix: async () => { throw new Error('down'); } }) });
    const van = await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1'); const sam = await f.rider('s2');
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: van });
    await f.svc.moveRider(f.admin, sam.id, { runVehicleId: van });
    await expect(f.svc.analysis(f.admin)).rejects.toMatchObject({ statusCode: 502, code: 'ROUTING_FAILED' });
  });
});

// L7 T9 (VA-B1): Routes with no church set is an expected "not set up yet" state, not a failed request.
describe('VA-B1: analysis with no church', () => {
  it('answers 200 with setup: church and an empty shape; routing is never called', async () => {
    const rec = recordingRouting();
    const f = await busFixture({ churchPlaceId: '', routing: rec.provider });
    const van = await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1');
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: van });
    const a = await f.svc.analysis(f.admin);
    expect(a).toMatchObject({ setup: 'church', cars: [], longestMin: 0, totalMin: 0, unassigned: 0, detourMin: 10, detourPct: 20 });
    expect(typeof a.version).toBe('number');
    expect(rec.calls.solve.length + rec.calls.matrix).toBe(0);
  });
});

// SG-3 characterisation: pins today's skip-pair order and detour numbers before the matrix helper is shared with Suggest.
describe('SG-3 skip matrix (characterisation)', () => {
  it('one matrix call per car with the skip pairs church→next and previous→church, mapped back onto each stop', async () => {
    const rec = recordingRouting(stubRouting({
      solve: async (p) => ({ skipped: [], routes: [{ vehicle: 0, stops: p.stops.map((_, i) => i), legsSec: [600, 300, 900], totalSec: 1800, polyline: null, legPolylines: [] }] }),
      matrix: async (pairs) => pairs.map((_, i) => (i === 0 ? 400 : 1000)),
    }));
    const f = await busFixture({ routing: rec.provider });
    const van = await f.car('Van', 8, ['L1', 'L2']);
    await f.svc.moveRider(f.admin, (await f.rider('s1')).id, { runVehicleId: van });
    await f.svc.moveRider(f.admin, (await f.rider('s2')).id, { runVehicleId: van });
    const a = await f.svc.analysis(f.ctx('oversight'));
    expect(rec.calls.matrixCalls.map((ps) => ps.map((p) => [p.from.placeId, p.to.placeId]))).toEqual([[['fake:church', 'fake:s2'], ['fake:s1', 'fake:church']]]);
    // Jess: 600+300−400 = 500s = 8 min; Sam: 300+900−1000 = 200s = 3 min
    expect(a.cars[0]!.riders.map((r) => [r.name, r.detourMin])).toEqual([['Jess Tranfake', 8], ['Sam Odefake', 3]]);
  });

  it('I3: with the charter off the hidden bus is left out of the solve, and flipping the switch busts the cache', async () => {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    const van = await f.car('Van', 8, ['L1', 'L2']);
    const v = await f.svc.saveVehicle(f.admin, { name: 'Charter', seats: 10, kind: 'bus', endsAt: 'address', endsAddress: '9 Hall St, Carina QLD', endsPlaceId: 'fake:hall' });
    const bus = (await f.svc.getRun(f.admin)).vehicles.find((x) => x.vehicleId === v.id)!;
    await f.svc.updateRunVehicle(f.admin, bus.id, { leaderIds: ['L1'] });
    const [a, b] = [await f.rider('s2'), await f.rider('s3')];
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: van });
    await f.svc.moveRider(f.admin, b.id, { runVehicleId: bus.id });
    await f.svc.analysis(f.admin);
    expect(rec.calls.solve.at(-1)!.vehicles).toHaveLength(2);
    const cur = (await f.settings.getSettings()).ministryConfig;
    await f.settings.updateSettings({ ministryConfig: { ...cur, modules: { ...cur.modules, busCharter: 'off' } } });
    await f.svc.analysis(f.admin);
    expect(rec.calls.solve).toHaveLength(2);
    expect(rec.calls.solve.at(-1)!.vehicles).toHaveLength(1);
  });
});
