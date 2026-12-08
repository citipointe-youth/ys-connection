import { describe, it, expect } from 'vitest';
import { busFixture, recordingRouting, stubRouting } from './helpers/bus-fixtures';
import { FakeRoutingProvider } from '../services/routing/fake-routing-provider';
import { RoutingError } from '../services/routing/routing-provider';
import { optimizeToursBody, autocompleteBody } from '../services/routing/google-requests';
import { mergeMinistryConfig } from '../core/ministry-config';
import { generateId } from '../utils/id';
import { HISTORY_WEIGHT_MIN } from '../services/bus-plan';

const future = (ms: number) => new Date(Date.now() + ms).toISOString();

describe('generate', () => {
  it('places everyone within capacity, numbers stops 1..n, records undo, bumps version, releases the lock', async () => {
    const f = await busFixture();
    const a = await f.car('Van A', 8, ['L1', 'L2']); const b = await f.car('Van B', 8, ['L3', 'L4']);
    for (const s of ['s1', 's2', 's3', 's4']) await f.rider(s);
    const v0 = await f.svc.getRun(f.admin);
    const res = await f.svc.generate(f.admin, { mode: 'all' });
    expect(res).toMatchObject({ placed: 4, unassigned: 0, noAddressPin: 0 });
    const v = await f.svc.getRun(f.admin);
    // I3: tryLock + releaseLock each bump the version too, not just the write — so this is now
    // more than +1, just always higher than before the generate.
    expect(v.run.version).toBeGreaterThan(v0.run.version);
    expect(v.run.lockBy).toBeNull();
    expect(v.run.undoUntil).not.toBeNull();
    for (const car of [a, b]) {
      const s = v.riders.filter((r) => r.runVehicleId === car).map((r) => r.stopOrder!).sort((x, y) => x - y);
      expect(s).toEqual(s.map((_, i) => i + 1));
    }
    expect(Object.keys(res.routeMin).every((id) => [a, b].includes(id))).toBe(true);
  });

  it('keeps pinned riders in their car; Fit in only places new riders', async () => {
    const f = await busFixture();
    await f.car('Van A', 8, ['L1', 'L2']); const b = await f.car('Van B', 8, ['L3', 'L4']);
    const jess = await f.rider('s1'); await f.rider('s2');
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: b });
    await f.svc.generate(f.admin, { mode: 'all' });
    let v = await f.svc.getRun(f.admin);
    const byName = (n: string) => v.riders.find((r) => r.name === n)!;
    expect(byName('Jess Tranfake')).toMatchObject({ runVehicleId: b, pinned: true });
    const samCar = byName('Sam Odefake').runVehicleId;
    expect(samCar).not.toBeNull();
    await f.rider('s3');
    await f.svc.generate(f.admin, { mode: 'fit' });
    v = await f.svc.getRun(f.admin);
    expect(byName('Sam Odefake').runVehicleId).toBe(samCar);
    expect(byName('Riley Kimfake').runVehicleId).not.toBeNull();
  });

  // Prod 2026-10-06: riders moved to Unassigned by hand were silently skipped, so Generate "worked" but placed no one.
  // Owner 2026-10-06: moving someone to Unassigned unpins them, so the next Generate / Fit in places them again.
  it('a rider moved to Unassigned by hand is pinned (D11), kept by Fit in and re-placed by Generate all', async () => {
    const f = await busFixture();
    const a = await f.car('Van A', 8, ['L1', 'L2']);
    const jess = await f.rider('s1');
    expect(await f.svc.moveRider(f.admin, jess.id, { runVehicleId: null })).toMatchObject({ runVehicleId: null, pinned: true });
    expect(await f.svc.generate(f.admin, { mode: 'fit' })).toMatchObject({ placed: 0, unassigned: 1 }); // a hand move is final under Fit in (D11)
    expect(await f.svc.generate(f.admin, { mode: 'all' })).toMatchObject({ placed: 1, unassigned: 0 }); // Generate all re-places them
    expect((await f.svc.getRun(f.admin)).riders[0]).toMatchObject({ runVehicleId: a, pinned: false });
  });

  it('not enough seats: leftovers stay Unassigned', async () => {
    const f = await busFixture();
    await f.car('Small', 3, ['L1', 'L2']); // 1 youth seat
    await f.rider('s1'); await f.rider('s2');
    expect(await f.svc.generate(f.admin, { mode: 'all' })).toMatchObject({ placed: 1, unassigned: 1 });
  });

  it('pool auto-fill puts an available pool leader on a car with fewer than 2 leaders', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1']);
    await f.rider('s1');
    await f.svc.setPool(f.admin, { availableLeaderIds: ['L2'] });
    await f.svc.generate(f.admin, { mode: 'all' });
    expect((await f.svc.getRun(f.admin)).vehicles.find((x) => x.id === a)!.leaderIds).toEqual(['L1', 'L2']);
  });

  it('own-car riders stay out of the fleet solve', async () => {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1'); await f.rider('s2');
    await f.svc.saveOwnCar(f.ctx('quad', 'L3'), { car: { name: "Amy's car", seats: 4, plate: null, endsAt: 'last_drop', endsAddress: null, endsPlaceId: null }, riderIds: [jess.id] });
    rec.calls.solve.length = 0;
    await f.svc.generate(f.admin, { mode: 'all' });
    expect(rec.calls.solve[0]!.stops).toHaveLength(1);
    const v = await f.svc.getRun(f.admin);
    expect(v.vehicles.find((x) => x.id === v.riders.find((r) => r.id === jess.id)!.runVehicleId)!.ownerLeaderId).toBe('L3');
  });

  it('a rider with no map pin is not sent to Google, keeps their seat and is counted', async () => {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    await f.car('Van', 8, ['L1', 'L2']);
    await f.rider('s1', null); await f.rider('s2');
    const res = await f.svc.generate(f.admin, { mode: 'all' });
    expect(rec.calls.solve[0]!.stops.map((s) => s.point.placeId)).toEqual(['fake:s2']);
    expect(res).toMatchObject({ placed: 1, noAddressPin: 1, unassigned: 1 });
  });

  // Task D (owner, 2026-10-08): deleting a rider's current address (now allowed) leaves them with
  // no place — Generate must skip them (noAddressPin), same as the no-map-pin case above, and
  // must never auto-assign them even though they're still on tonight's run.
  it('a rider whose current address was deleted stays unassigned through Generate', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1');
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: a });
    const current = (await f.svc.riderAddresses(f.admin, jess.id))[0]!;
    await f.svc.deleteRiderAddress(f.admin, jess.id, current.id);
    await f.rider('s2');
    const res = await f.svc.generate(f.admin, { mode: 'all' });
    expect(res).toMatchObject({ placed: 1, noAddressPin: 1 }); // only s2 placed
    const v = await f.svc.getRun(f.admin);
    expect(v.riders.find((r) => r.id === jess.id)).toMatchObject({ runVehicleId: null, address: '', placeId: null });
  });

  it('no names, phones or grades in anything sent to Google', async () => {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    await f.car('Van', 8, ['L1', 'L2']);
    await f.rider('s1'); await f.rider('s2');
    await f.svc.generate(f.admin, { mode: 'all' });
    await f.svc.autocomplete(f.admin, '24 Wynnum Rd', 'sess-12345678');
    const sent = JSON.stringify([...rec.calls.solve.map((p) => optimizeToursBody(p)),
      ...rec.calls.autocomplete.map((c) => autocompleteBody(c.input, c.session))]);
    // Deviation from the brief: a plain substring check on 'Tranfake' false-positives against
    // optimizeToursBody's own "populateTransitionPolylines" key (Task 1 code, unrelated to the
    // rider's surname) — bound the match so it can't land inside an unrelated identifier.
    for (const pii of ['Jess', 'Tranfake', 'Sam', 'Odefake', '0412345678', '0499888777', 'Tom', 'Sarah', 'Van'])
      expect(sent).not.toMatch(new RegExp(`(?<![A-Za-z0-9])${pii}(?![a-z])`));
    expect(sent).not.toMatch(/"(grade|gender|name|phone|mobile)"/i);
  });

  it('a second generate during a lock gets 409 naming who; Move is blocked too; an expired lock is taken over', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1');
    const run = (await f.svc.getRun(f.admin)).run;
    await f.bus.tryLock(run.id, 'Sarah', new Date().toISOString(), future(30_000));
    await expect(f.svc.generate(f.admin, { mode: 'all' })).rejects.toMatchObject({ statusCode: 409, message: 'Sarah is generating routes…' });
    await expect(f.svc.moveRider(f.admin, jess.id, { runVehicleId: a })).rejects.toMatchObject({ statusCode: 409 });
    // saveRun was removed (dead code — this stale-lock setup was its only caller); poke the
    // in-memory store's run map directly instead.
    (f.bus as unknown as { runs: Map<string, { lockUntil: string | null }> }).runs.get(run.id)!.lockUntil = new Date(Date.now() - 1000).toISOString();
    await expect(f.svc.generate(f.admin, { mode: 'all' })).resolves.toMatchObject({ placed: 1 });
    expect((await f.bus.getRun(run.id))!.lockBy).toBeNull();
  });

  // I1 (controller ruling): these three writers feed the solve (car seats/running state,
  // leader pool/fixed-car prefs) — a mid-solve edit could write riders into a stale car, so
  // they now throw the same 409 lock error Move/generate already use.
  it('I1: updateRunVehicle, saveVehicle (tonight part) and setLeaderPrefs are blocked by an active lock', async () => {
    const f = await busFixture();
    const rvId = await f.car('Van', 8, ['L1']);
    const run = (await f.svc.getRun(f.admin)).run;
    const vehicleId = (await f.svc.getRun(f.admin)).vehicles.find((x) => x.id === rvId)!.vehicleId!;
    await f.bus.tryLock(run.id, 'Sarah', new Date().toISOString(), future(30_000));
    await expect(f.svc.updateRunVehicle(f.admin, rvId, { running: false })).rejects.toMatchObject({ statusCode: 409, message: 'Sarah is generating routes…' });
    await expect(f.svc.saveVehicle(f.admin, { id: vehicleId, name: 'Van', seats: 5, prefGrades: [], endsAt: 'church' }))
      .rejects.toMatchObject({ statusCode: 409 });
    await expect(f.svc.setLeaderPrefs(f.admin, 'L2', { inPool: true })).rejects.toMatchObject({ statusCode: 409 });
    const after = await f.svc.getRun(f.admin);
    expect(after.run.lockBy).toBe('Sarah'); // untouched by the rejected calls
    expect(after.vehicles.find((x) => x.id === rvId)).toMatchObject({ running: true, seats: 8 }); // tonight's car unchanged
  });

  // I1 (controller ruling): setPool now throws the same 409 lock error as Move/generate while
  // a solve is in flight, instead of the old "write survives, lock untouched" behaviour — the
  // pool feeds the solve's auto-fill, so changing it mid-solve could feed a since-stale pool.
  it('I1: ticking pool availability during a generate is blocked (409)', async () => {
    const f = await busFixture();
    await f.car('Van', 8, ['L1']);
    const run = (await f.svc.getRun(f.admin)).run;
    await f.bus.tryLock(run.id, 'Sarah', new Date().toISOString(), future(30_000));
    await expect(f.svc.setPool(f.admin, { availableLeaderIds: ['L2'] })).rejects.toMatchObject({ statusCode: 409, message: 'Sarah is generating routes…' });
    expect((await f.bus.getRun(run.id))!).toMatchObject({ lockBy: 'Sarah', availablePoolLeaderIds: [] });
  });

  // Task 2: roster writes feed the solve same as the car/pool writers above — a mid-solve
  // addRider/removeRider/saveOwnCar/etc. could write into a stale or now-gone car.
  it('addRider, removeRider and saveOwnCar are blocked by an active lock', async () => {
    const f = await busFixture();
    await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1');
    const run = (await f.svc.getRun(f.admin)).run;
    await f.bus.tryLock(run.id, 'Sarah', new Date().toISOString(), future(30_000));
    await expect(f.svc.addRider(f.admin, { studentId: 's2', newAddress: { address: 'Second St', placeId: 'fake:s2' } }))
      .rejects.toMatchObject({ statusCode: 409, message: 'Sarah is generating routes…' });
    await expect(f.svc.removeRider(f.admin, jess.id)).rejects.toMatchObject({ statusCode: 409 });
    await expect(f.svc.saveOwnCar(f.ctx('quad', 'L3'),
      { car: { name: "Amy's car", seats: 4, plate: null, endsAt: 'last_drop', endsAddress: null, endsPlaceId: null }, riderIds: [jess.id] }))
      .rejects.toMatchObject({ statusCode: 409 });
    expect((await f.svc.getRun(f.admin)).riders).toHaveLength(1); // untouched by the rejected calls
  });

  it('Google failure: 502, nothing changes, lock released', async () => {
    const f = await busFixture({ routing: stubRouting({ solve: async () => { throw new RoutingError('Google route optimisation timed out'); } }) });
    await f.car('Van', 8, ['L1', 'L2']);
    await f.rider('s1');
    const before = await f.svc.getRun(f.admin);
    await expect(f.svc.generate(f.admin, { mode: 'all' })).rejects.toMatchObject({ statusCode: 502, code: 'ROUTING_FAILED' });
    const after = await f.svc.getRun(f.admin);
    // I3: tryLock + releaseLock each bump the version (the business data below is still
    // untouched — that's the "nothing changes" this test is really about).
    expect(after.run.version).toBe(before.run.version + 2);
    expect(after.riders.map((r) => r.runVehicleId)).toEqual(before.riders.map((r) => r.runVehicleId));
    expect(after.run).toMatchObject({ lockBy: null, undoUntil: null });
  });

  // Task 4 (owner): when Google names a SPECIFIC placeId it (and Place Details) couldn't
  // locate, generate() maps it back to the rider/car/church it belongs to for a fixable
  // message — a genuine network/5xx failure (tested just above) still gets the generic one.
  describe('Task 4: a Google-rejected placeId maps to a fixable name, not the generic failure', () => {
    it("names the rider whose address Google couldn't locate", async () => {
      const f = await busFixture({ routing: stubRouting({ solve: async () => {
        throw new RoutingError('Google route optimisation failed (400)', 'fake:s1');
      } }) });
      await f.car('Van', 8, ['L1', 'L2']);
      await f.rider('s1');
      await expect(f.svc.generate(f.admin, { mode: 'all' })).rejects.toMatchObject({ statusCode: 422, code: 'ROUTING_BAD_ADDRESS',
        message: "Google can't locate Jess Tranfake's address — re-pick it from the suggestions (Fix address)." });
    });
    it('names the car whose end address Google could not locate', async () => {
      const f = await busFixture({ routing: stubRouting({ solve: async () => {
        throw new RoutingError('Google route optimisation failed (400)', 'fake:van-end');
      } }) });
      await f.car('Van', 8, ['L1', 'L2']); // default endsAt: 'church'
      const run = await f.svc.getRun(f.admin);
      const rv = run.vehicles[0]!;
      // endsAt and endsPlaceId must be set together — a real placeId is required once endsAt is 'address' (Task 2)
      await f.svc.updateRunVehicle(f.admin, rv.id, { endsAt: 'address', endsPlaceId: 'fake:van-end', endsAddress: 'X' });
      await f.rider('s1');
      await expect(f.svc.generate(f.admin, { mode: 'all' })).rejects.toMatchObject({ statusCode: 422, code: 'ROUTING_BAD_ADDRESS',
        message: "Google can't locate Van end address — re-pick it from the suggestions (Fix address)." });
    });
    it('names the church when the church address could not be located', async () => {
      const f = await busFixture({ routing: stubRouting({ solve: async () => {
        throw new RoutingError('Google route optimisation failed (400)', 'fake:church');
      } }) });
      await f.car('Van', 8, ['L1', 'L2']);
      await f.rider('s1');
      await expect(f.svc.generate(f.admin, { mode: 'all' })).rejects.toMatchObject({ statusCode: 422, code: 'ROUTING_BAD_ADDRESS',
        message: "Google can't locate the church address — re-pick it from the suggestions (Fix address)." });
    });
    it('an unrecognised placeId (Place Details resolved it, then something else failed) falls back to the generic message', async () => {
      const f = await busFixture({ routing: stubRouting({ solve: async () => {
        throw new RoutingError('Google route optimisation failed (400)', 'fake:totally-unknown');
      } }) });
      await f.car('Van', 8, ['L1', 'L2']);
      await f.rider('s1');
      await expect(f.svc.generate(f.admin, { mode: 'all' })).rejects.toMatchObject({ statusCode: 502, code: 'ROUTING_FAILED' });
    });
  });

  it('a rider removed while Google is solving is not re-created', async () => {
    const fake = new FakeRoutingProvider();
    let victim = '';
    // eslint-disable-next-line prefer-const
    let f: Awaited<ReturnType<typeof busFixture>>;
    f = await busFixture({ routing: stubRouting({ solve: async (p, s) => { if (victim) await f.bus.deleteRunRider(victim); return fake.solve(p, s); } }) });
    await f.car('Van', 8, ['L1', 'L2']);
    victim = (await f.rider('s1')).id; await f.rider('s2');
    // Task 1: placed/unassigned must reflect who was actually written, not the solver's plan —
    // the solver placed both riders, but the victim was deleted before the write and must not
    // count as placed.
    const res = await f.svc.generate(f.admin, { mode: 'all' });
    expect(res).toMatchObject({ placed: 1, unassigned: 0 });
    expect((await f.svc.getRun(f.admin)).riders.map((r) => r.name)).toEqual(['Sam Odefake']);
  });

  it('needs a church pin and a running car; every login can generate (PM-1)', async () => {
    const noChurch = await busFixture({ churchPlaceId: '' });
    await expect(noChurch.svc.generate(noChurch.admin, { mode: 'all' })).rejects.toMatchObject({ statusCode: 400 });
    const f = await busFixture();
    await f.rider('s1');
    await expect(f.svc.generate(f.admin, { mode: 'all' })).rejects.toMatchObject({ statusCode: 400, message: 'Turn on at least one car in Car setup' });
    await f.car('Van', 8, ['L1', 'L2']);
    await expect(f.svc.generate(f.ctx('leader'), { mode: 'all' })).resolves.toBeTruthy();
    await expect(f.svc.generate(f.ctx('quad'), { mode: 'all' })).resolves.toBeTruthy();
  });

  it('a self-identified coordinator can generate from a grade login', async () => {
    const f = await busFixture();
    const s = await f.settings.getSettings();
    await f.settings.updateSettings({ ministryConfig: mergeMinistryConfig(s.ministryConfig, { busMinistry: { coordinatorLeaderIds: ['L1'] } }) });
    await f.car('Van', 8, ['L1', 'L2']); await f.rider('s1');
    await expect(f.svc.generate(f.ctx('quad', 'L1'), { mode: 'all' })).resolves.toMatchObject({ placed: 1 });
  });
});

// Task 7 (owner, replaces the old lone-girl rule): a girl may only be PLACED by Generate/Fit in
// in a car with >=1 female leader (hard constraint, via buildFleetProblem's allowedVehicles).
// Real FakeRoutingProvider (not a stub) is enough here — it already honours allowedVehicles.
describe('female-leader rule', () => {
  it('a girl is placed in the car with a female leader, never the all-male car', async () => {
    const f = await busFixture();
    const carMale = await f.car('Van A', 8, ['L1', 'L4']);   // Tom, Ben — no female leader
    const carFemale = await f.car('Van B', 8, ['L2', 'L3']); // Sarah, Amy — female leader
    const jess = await f.rider('s1'); // girl
    const res = await f.svc.generate(f.admin, { mode: 'all' });
    expect(res.noFemaleLeader).toBe(0);
    const v = await f.svc.getRun(f.admin);
    expect(v.riders.find((r) => r.id === jess.id)!.runVehicleId).toBe(carFemale);
    expect(v.vehicles.find((x) => x.id === carMale)!.needsFemaleLeader).toBe(false); // she never landed there
  });

  it('a girl with no eligible car ends Unassigned, noFemaleLeader:1', async () => {
    const f = await busFixture();
    await f.car('Van', 8, ['L1', 'L4']); // Tom, Ben — no female leader anywhere tonight
    const jess = await f.rider('s1');
    const res = await f.svc.generate(f.admin, { mode: 'all' });
    expect(res).toMatchObject({ placed: 0, unassigned: 1, noFemaleLeader: 1 });
    const v = await f.svc.getRun(f.admin);
    expect(v.riders.find((r) => r.id === jess.id)).toMatchObject({ runVehicleId: null, stopOrder: null, pinned: false });
  });

  it('a hand-pinned girl keeps her all-male car; Generate does not move her, and the car is flagged needsFemaleLeader', async () => {
    const f = await busFixture();
    const carMale = await f.car('Van', 8, ['L1', 'L4']); // Tom, Ben
    const jess = await f.rider('s1');
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: carMale }); // hand placement — pins her
    const res = await f.svc.generate(f.admin, { mode: 'all' });
    expect(res.noFemaleLeader).toBe(0); // fixed/pinned riders are excluded from the count
    const v = await f.svc.getRun(f.admin);
    expect(v.riders.find((r) => r.id === jess.id)!.runVehicleId).toBe(carMale);
    expect(v.vehicles.find((x) => x.id === carMale)!.needsFemaleLeader).toBe(true);
  });

  it('boys are never restricted by the female-leader rule', async () => {
    const f = await busFixture();
    const carFemale = await f.car('Van', 8, ['L2', 'L3']); // Sarah, Amy — no male leader
    const sam = await f.rider('s2'); // boy
    const res = await f.svc.generate(f.admin, { mode: 'all' });
    expect(res).toMatchObject({ placed: 1, unassigned: 0, noFemaleLeader: 0 });
    const v = await f.svc.getRun(f.admin);
    expect(v.riders.find((r) => r.id === sam.id)!.runVehicleId).toBe(carFemale);
  });
});

describe('moveRider: unpin', () => {
  it('unpins a rider without changing their car or stop order', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1');
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: a });
    const before = (await f.svc.getRun(f.admin)).riders.find((r) => r.id === jess.id)!;
    expect(before.pinned).toBe(true);
    const res = await f.svc.moveRider(f.admin, jess.id, { unpin: true });
    expect(res).toMatchObject({ runVehicleId: a, stopOrder: before.stopOrder, pinned: false });
    expect((await f.svc.getRun(f.admin)).riders.find((r) => r.id === jess.id))
      .toMatchObject({ runVehicleId: a, stopOrder: before.stopOrder, pinned: false });
  });

  it('unpins a rider sitting in Unassigned; blocked by an active lock', async () => {
    const f = await busFixture();
    const jess = await f.rider('s1');
    await f.bus.saveRunRider({ ...(await f.bus.getRunRider(jess.id))!, pinned: true }); // legacy pinned-in-Unassigned row
    const res = await f.svc.moveRider(f.admin, jess.id, { unpin: true });
    expect(res).toMatchObject({ runVehicleId: null, pinned: false });
    const run = (await f.svc.getRun(f.admin)).run;
    await f.bus.tryLock(run.id, 'Sarah', new Date().toISOString(), future(30_000));
    await expect(f.svc.moveRider(f.admin, jess.id, { unpin: true })).rejects.toMatchObject({ statusCode: 409 });
  });
});

// Task 3: moveRider's capacity check used rv.leaderIds.length raw — vehicleViews/prepareFleet
// already filter out leaders who no longer exist (the "I7" pattern), so a deleted leader still
// named in a car's leaderIds made Move reject a genuinely free seat as "full".
describe('moveRider: capacity ignores a deleted leader (I7 pattern)', () => {
  it('a deleted leader still listed in leaderIds does not shrink the free-seat count', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 3, ['L1', 'L2']); // 3 seats, 2 leaders -> 1 free seat while both exist
    const jess = await f.rider('s1');
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: a }); // fills the only seat
    await f.leaders.delete('L2'); // L2 leaves; the car's own leaderIds still names them until edited
    const sam = await f.rider('s2');
    // Real capacity is now seats(3) - knownLeaders(1) = 2, with 1 taken -> 1 free. The raw
    // leaderIds.length(2) would compute capacity 1, already "full", and wrongly reject this.
    await expect(f.svc.moveRider(f.admin, sam.id, { runVehicleId: a })).resolves.toMatchObject({ runVehicleId: a });
  });
});

describe('undo', () => {
  it('restores placements within 2 minutes, then there is nothing to undo', async () => {
    const f = await busFixture();
    await f.car('Van', 8, ['L1', 'L2']);
    await f.rider('s1'); await f.rider('s2');
    await f.svc.generate(f.admin, { mode: 'all' });
    await f.svc.undo(f.admin);
    const v = await f.svc.getRun(f.admin);
    expect(v.riders.every((r) => r.runVehicleId === null)).toBe(true);
    expect(v.run.undoUntil).toBeNull();
    await expect(f.svc.undo(f.admin)).rejects.toMatchObject({ statusCode: 400 });
  });
  it('an expired undo is refused; a car turned off since is not restored into', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1');
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: a });
    await f.svc.generate(f.admin, { mode: 'all' });
    const run = (await f.svc.getRun(f.admin)).run;
    const r = (await f.bus.getRun(run.id))!;
    await f.svc.updateRunVehicle(f.admin, a, { running: false });
    await f.svc.undo(f.admin);
    expect((await f.svc.getRun(f.admin)).riders[0]!.runVehicleId).toBeNull();
    await f.bus.setUndo(r.id, r.undoSnapshot, new Date(Date.now() - 1000).toISOString());
    await expect(f.svc.undo(f.admin)).rejects.toMatchObject({ statusCode: 400 });
  });

  // I2 (controller ruling): Move, own-car save and rider removal clear the snapshot, so a
  // later Undo can only ever revert a generate nobody has touched since. The SPA's own
  // "!v.run.undoUntil" check (the Undo bar/toast) then stops offering Undo on its own.
  it('I2: Move after a generate clears the snapshot', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1'); await f.rider('s2');
    await f.svc.generate(f.admin, { mode: 'all' });
    expect((await f.svc.getRun(f.admin)).run.undoUntil).not.toBeNull();
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: a });
    expect((await f.svc.getRun(f.admin)).run.undoUntil).toBeNull();
    await expect(f.svc.undo(f.admin)).rejects.toMatchObject({ statusCode: 400 });
  });
  it('I2: saving an own car after a generate clears the snapshot', async () => {
    const f = await busFixture();
    await f.car('Van', 8, ['L1', 'L2']);
    await f.rider('s1');
    await f.svc.generate(f.admin, { mode: 'all' });
    // Review B: Jess is in the Van now and would be skipped (and a skip-only new trip is not saved), so save no riders.
    await f.svc.saveOwnCar(f.ctx('quad', 'L3'),
      { car: { name: "Amy's car", seats: 4, plate: null, endsAt: 'last_drop', endsAddress: null, endsPlaceId: null }, riderIds: [] });
    expect((await f.svc.getRun(f.admin)).run.undoUntil).toBeNull();
    await expect(f.svc.undo(f.admin)).rejects.toMatchObject({ statusCode: 400 });
  });
  it('I2: removing a rider after a generate clears the snapshot', async () => {
    const f = await busFixture();
    await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1'); await f.rider('s2');
    await f.svc.generate(f.admin, { mode: 'all' });
    await f.svc.removeRider(f.admin, jess.id);
    expect((await f.svc.getRun(f.admin)).run.undoUntil).toBeNull();
    await expect(f.svc.undo(f.admin)).rejects.toMatchObject({ statusCode: 400 });
  });
  it('I2: Undo never pulls a rider out of an own car, even if a stale snapshot says otherwise', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1');
    const run = (await f.svc.getRun(f.admin)).run;
    await f.svc.saveOwnCar(f.ctx('quad', 'L3'),
      { car: { name: "Amy's car", seats: 4, plate: null, endsAt: 'last_drop', endsAddress: null, endsPlaceId: null }, riderIds: [jess.id] });
    const ownCarRvId = (await f.svc.getRun(f.admin)).riders.find((r) => r.id === jess.id)!.runVehicleId!;
    // Directly re-set a snapshot claiming Jess belongs back on the fleet van — isolates the
    // undo()-loop's own-car guard from the (already-tested) snapshot-clearing above.
    await f.bus.setUndo(run.id, [{ riderId: jess.id, runVehicleId: a, stopOrder: 1, pinned: false }], future(120_000));
    await f.svc.undo(f.admin);
    expect((await f.svc.getRun(f.admin)).riders.find((r) => r.id === jess.id)!.runVehicleId).toBe(ownCarRvId);
  });
});

describe('Move re-orders the car', () => {
  const reversed = stubRouting({ solve: async (p) => ({ skipped: [], routes: [{ vehicle: 0, stops: p.stops.map((_, i) => i).reverse(),
    legsSec: [], totalSec: 0, polyline: null, legPolylines: [] }] }) });
  it('uses a single-car solve; if Google fails the rider is still moved (appended)', async () => {
    const f = await busFixture({ routing: reversed });
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const jess = await f.rider('s1'); const sam = await f.rider('s2');
    await f.svc.moveRider(f.admin, jess.id, { runVehicleId: a });
    const moved = await f.svc.moveRider(f.admin, sam.id, { runVehicleId: a });
    expect(moved.stopOrder).toBe(1);
    expect((await f.svc.getRun(f.admin)).riders.find((r) => r.id === jess.id)!.stopOrder).toBe(2);

    const g = await busFixture({ routing: stubRouting({ solve: async () => { throw new RoutingError('down'); } }) });
    const b = await g.car('Van', 8, ['L1', 'L2']);
    const j2 = await g.rider('s1'); const s2 = await g.rider('s2');
    await g.svc.moveRider(g.admin, j2.id, { runVehicleId: b });
    expect((await g.svc.moveRider(g.admin, s2.id, { runVehicleId: b })).stopOrder).toBe(2);
  });
  it('own car riders are ordered by a single-car solve too', async () => {
    const f = await busFixture({ routing: reversed });
    const jess = await f.rider('s1'); const sam = await f.rider('s2');
    await f.svc.saveOwnCar(f.ctx('quad', 'L3'), { car: { name: 'Car', seats: 5, plate: null, endsAt: 'last_drop', endsAddress: null, endsPlaceId: null },
      riderIds: [jess.id, sam.id] });
    const v = await f.svc.getRun(f.admin);
    expect(v.riders.find((r) => r.id === sam.id)!.stopOrder).toBe(1);
  });
});

// B1 (2026-10-20, operator): preferred grades were removed from the planner. Saved vehicle or
// leader prefGrades must not change what is sent to the solver or where riders land.
describe('preferred grades are ignored by the solver', () => {
  it('the same plan with and without vehicle + leader prefGrades', async () => {
    const plan = async (withPrefs: boolean) => {
      const rec = recordingRouting();
      const f = await busFixture({ routing: rec.provider });
      await f.car('Van A', 8, ['L1', 'L2'], withPrefs ? { prefGrades: [8] } : {});
      await f.car('Van B', 8, ['L3', 'L4']);
      if (withPrefs) await f.svc.setLeaderPrefs(f.admin, 'L3', { prefGrades: [10] }); // an old client may still send it
      await f.rider('s1'); await f.rider('s3');
      await f.svc.generate(f.admin, { mode: 'all' });
      const v = await f.svc.getRun(f.admin);
      const carName = (id: string | null) => v.vehicles.find((x) => x.id === id)?.name ?? null;
      return { problem: rec.calls.solve, placed: v.riders.map((r) => [r.name, carName(r.runVehicleId)]).sort() };
    };
    const without = await plan(false), withPrefs = await plan(true);
    expect(without.problem).toHaveLength(1);
    expect(withPrefs).toEqual(without);
  });
});

// Task 1: generate() can make two Google solves (main + a lone-girl re-solve), each previously
// getting its own fresh 15s routingDeadline() — together with the per-rider writes between them,
// that could outlast LOCK_MS. Fixed by sharing one AbortSignal (a ~30s budget) across both solves.
describe('generate: one shared solve deadline (Task 1)', () => {
  // Task 7 note: this used to also check a 2nd ("lone-girl re-solve") call shared the same
  // signal — that machinery is gone (replaced by a hard constraint in buildFleetProblem, so
  // there's only ever one solve per generate() call now). Still worth pinning that the solve
  // gets a real AbortSignal from the shared GENERATE_SOLVE_BUDGET_MS deadline.
  it('passes a real AbortSignal to the solve', async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const f = await busFixture({ routing: stubRouting({ solve: async (p, s) => {
      signals.push(s);
      return new FakeRoutingProvider().solve(p, s);
    } }) });
    await f.car('Van A', 8, ['L1', 'L2']); await f.car('Van B', 8, ['L3', 'L4']);
    await f.rider('s1'); await f.rider('s2'); await f.rider('s4');
    await f.svc.generate(f.admin, { mode: 'all' });
    expect(signals).toHaveLength(1);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
  });

  it('the lock window covers the shared solve budget comfortably (LOCK_MS well above ~30s)', async () => {
    let capturedUntil = '';
    const f = await busFixture({ routing: stubRouting({ solve: async (p, s) => {
      capturedUntil = (await f.bus.getRun((await f.svc.getRun(f.admin)).run.id))!.lockUntil!;
      return new FakeRoutingProvider().solve(p, s);
    } }) });
    await f.car('Van', 8, ['L1', 'L2']);
    await f.rider('s1');
    const before = Date.now();
    await f.svc.generate(f.admin, { mode: 'all' });
    expect(Date.parse(capturedUntil) - before).toBeGreaterThanOrEqual(45_000);
  });
});

// Task 2: the real prod bug is the SAME leader generating from two devices (same displayName) —
// not two different leaders (that's the pre-existing M1 repo test). A stale generate's `finally`
// must not clear a later generate's lock just because they share a display name.
describe('generate: lock release is per-call, not per-name (Task 2)', () => {
  it("a stale generate's release does not clear a later generate's lock held under the same display name", async () => {
    let resolveA: () => void = () => {}, resolveB: () => void = () => {};
    const gateA = new Promise<void>((res) => { resolveA = res; });
    const gateB = new Promise<void>((res) => { resolveB = res; });
    let calls = 0;
    const f = await busFixture({ routing: stubRouting({ solve: async (p, s) => {
      const callIdx = ++calls; // capture now — `calls` keeps moving while this call sits on its own gate below
      if (callIdx === 1) await gateA;
      if (callIdx === 2) await gateB;
      return new FakeRoutingProvider().solve(p, s);
    } }) });
    await f.car('Van', 8, ['L1', 'L2']); await f.rider('s1');
    const run0 = (await f.svc.getRun(f.admin)).run;
    const pendingA = f.svc.generate(f.admin, { mode: 'all' }); // "device A" — admin account
    await new Promise((res) => setTimeout(res, 0)); // let A's tryLock land
    expect((await f.svc.getRun(f.admin)).run.lockBy).toBe('ADMIN'); // display name only — no token leaks through
    // Device A's generate overran its lock window without finishing (simulated, as the existing
    // "an expired lock is taken over" test does).
    (f.bus as unknown as { runs: Map<string, { lockUntil: string | null }> }).runs.get(run0.id)!.lockUntil = new Date(Date.now() - 1000).toISOString();
    const pendingB = f.svc.generate(f.admin, { mode: 'all' }); // "device B" — same account, same display name
    await new Promise((res) => setTimeout(res, 0)); // let B's tryLock land
    const bLockUntil = (await f.bus.getRun(run0.id))!.lockUntil;
    resolveA(); // device A's stale generate now finishes and runs its (now-stale) release
    await pendingA;
    const afterA = await f.bus.getRun(run0.id);
    expect(afterA!.lockBy).not.toBeNull(); // B's lock must survive A's stale release
    expect(afterA!.lockUntil).toBe(bLockUntil);
    expect((await f.svc.getRun(f.admin)).run.lockBy).toBe('ADMIN'); // still shown as the bare display name
    resolveB(); // device B finishes normally and releases its own lock
    await pendingB;
    expect((await f.bus.getRun(run0.id))!.lockBy).toBeNull();
  });
});

describe('autocomplete', () => {
  it('short input returns [] without calling Google; the session is passed through', async () => {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    expect(await f.svc.autocomplete(f.admin, 'ab', 'sess-12345678')).toEqual([]);
    expect(rec.calls.autocomplete).toHaveLength(0);
    const hits = await f.svc.autocomplete(f.admin, '24 Wynnum', 'sess-12345678');
    expect(hits[0]).toEqual({ placeId: 'fake:24-wynnum:1', text: '24 Wynnum 1, Testville' });
    expect(rec.calls.autocomplete[0]).toEqual({ input: '24 Wynnum', session: 'sess-12345678' });
  });
});

describe('unassignAll', () => {
  it('clears non-pinned riders, keeps pinned ones, and can be undone', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const pinned = await f.rider('s1'); await f.rider('s2'); await f.rider('s3');
    await f.svc.moveRider(f.admin, pinned.id, { runVehicleId: a }); // hand-moved = pinned
    await f.svc.generate(f.admin, { mode: 'all' });
    expect(await f.svc.unassignAll(f.admin)).toEqual({ unassigned: 2 });
    let v = await f.svc.getRun(f.admin);
    expect(v.riders.filter((r) => r.runVehicleId).map((r) => r.id)).toEqual([pinned.id]);
    await f.svc.undo(f.admin);
    v = await f.svc.getRun(f.admin);
    expect(v.riders.every((r) => r.runVehicleId === a)).toBe(true);
  });
});

// I11 (2026-10-17): Lock per car per night. Bulk actions leave a locked car alone; manual moves don't.
describe('Bus Lock (I11)', () => {
  const lock = async (f: Awaited<ReturnType<typeof busFixture>>, id: string) => f.svc.updateRunVehicle(f.admin, id, { locked: true });
  it('Fit in places no new rider in a locked car; its riders and stop order are unchanged', async () => {
    const f = await busFixture();
    const a = await f.car('Van A', 8, ['L1', 'L2']); const b = await f.car('Van B', 8, ['L3', 'L4']);
    await f.rider('s1'); await f.rider('s2');
    await f.svc.generate(f.admin, { mode: 'all' });
    await lock(f, a);
    const before = (await f.svc.getRun(f.admin)).riders.filter((r) => r.runVehicleId === a).map((r) => [r.id, r.stopOrder]);
    await f.rider('s3'); await f.rider('s4');
    await f.svc.generate(f.admin, { mode: 'fit' });
    const v = await f.svc.getRun(f.admin);
    expect(v.riders.filter((r) => r.runVehicleId === a).map((r) => [r.id, r.stopOrder])).toEqual(before);
    expect(v.riders.filter((r) => ['Riley Kimfake', 'Mia Leefake'].includes(r.name)).every((r) => r.runVehicleId === b)).toBe(true);
  });
  it("Generate all leaves a locked car's unpinned riders in place", async () => {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    const a = await f.car('Van A', 8, ['L1', 'L2']); await f.car('Van B', 8, ['L3', 'L4']);
    for (const s of ['s1', 's2', 's3']) await f.rider(s);
    await f.svc.generate(f.admin, { mode: 'all' });
    const onA = (await f.svc.getRun(f.admin)).riders.filter((r) => r.runVehicleId === a && !r.pinned).map((r) => r.id).sort();
    expect(onA.length).toBeGreaterThan(0);
    await lock(f, a);
    rec.calls.solve.length = 0;
    await f.svc.generate(f.admin, { mode: 'all' });
    for (const p of rec.calls.solve) expect(p.vehicles).toHaveLength(1); // the locked car is never sent to the solver
    expect((await f.svc.getRun(f.admin)).riders.filter((r) => r.runVehicleId === a).map((r) => r.id).sort()).toEqual(onA);
  });
  it('pool auto-fill adds no leader to a locked car', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1']); await f.car('Van B', 8, ['L3', 'L4']);
    await f.rider('s1');
    await f.svc.setPool(f.admin, { availableLeaderIds: ['L2'] });
    await lock(f, a);
    await f.svc.generate(f.admin, { mode: 'all' });
    expect((await f.svc.getRun(f.admin)).vehicles.find((x) => x.id === a)!.leaderIds).toEqual(['L1']);
  });
  it('every running car locked: Generate says so', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']); await f.rider('s1');
    await lock(f, a);
    await expect(f.svc.generate(f.admin, { mode: 'all' })).rejects.toMatchObject({ statusCode: 400, message: 'Every car is locked. Untick Lock on a car to Generate' });
  });
});

// L7 T6 (G2-4): Generate prefers the fleet car a rider last rode in (a soft cost, place ids and numbers only to Google).
describe('L7 T6: last fleet car ridden', () => {
  const LAST_FRI = '2026-10-02', T = '2026-01-01T00:00:00.000Z';
  async function world() {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    const a = await f.car('Van A', 8, ['L1', 'L2']); const b = await f.car('Van B', 8, ['L3', 'L4']); // both mixed: no gender cost
    const fleetOf = async (rvId: string) => (await f.svc.getRun(f.admin)).vehicles.find((v) => v.id === rvId)!.vehicleId!;
    /** Last Friday: student `sid` rode in a past run vehicle built from fleet vehicle `vehicleId` (null = own car), `kind` car/bus. */
    async function lastWeek(sid: string, vehicleId: string | null, kind: 'car' | 'bus' = 'car') {
      const { run } = await f.bus.insertRunIfAbsent({ id: generateId(), serviceDate: LAST_FRI, version: 0, availablePoolLeaderIds: [], lockBy: null,
        lockUntil: null, lastChangeBy: null, lastChangeAt: null, undoSnapshot: null, undoUntil: null, createdAt: T });
      const rv = await f.bus.saveRunVehicle({ id: generateId(), runId: run.id, vehicleId, ownerLeaderId: vehicleId ? null : 'L1', name: 'Old', seats: 8,
        plate: null, running: true, leaderIds: ['L1'], endsAt: 'church', endsAddress: null, endsPlaceId: null, colourIndex: 0, locked: false,
        leaderSnap: [], kind });
      await f.bus.saveRunRider({ id: generateId(), runId: run.id, studentId: sid, guestId: null, addressId: null, runVehicleId: rv.id, stopOrder: 1,
        pinned: false, addedBy: 'x', addedAt: T, snapName: 'Casey Sample', snapGrade: 9, snapGender: 'male', snapAddress: '', snapPlaceId: null,
        droppedAt: null, droppedBy: null, notRiding: false, noShow: false, note: null, wasGuest: false, droppedElsewhere: null });
    }
    /** The costs Google got for the stop at fake:<sid>, as { carIndex: cost }. */
    const costsFor = (sid: string) => {
      const p = rec.calls.solve[rec.calls.solve.length - 1]!;
      const st = p.stops.find((x) => x.point.placeId === `fake:${sid}`)!;
      return Object.fromEntries(st.costs.map((c) => [c.vehicle, c.cost]));
    };
    return { ...f, rec, a, b, fleetOf, lastWeek, costsFor };
  }
  it('rode fleet car V last Friday: every other car costs HISTORY_WEIGHT_MIN', async () => {
    const w = await world();
    await w.lastWeek('s2', await w.fleetOf(w.b));
    await w.rider('s2'); await w.rider('s3');
    await w.svc.generate(w.admin, { mode: 'all' });
    expect(w.costsFor('s2')).toEqual({ 0: HISTORY_WEIGHT_MIN }); // A is car 0, B (preferred) is car 1
    expect(w.costsFor('s3')).toEqual({});
  });
  it('last ride in an own car or the bus: no preference', async () => {
    const w = await world();
    await w.lastWeek('s2', null);
    await w.lastWeek('s3', await w.fleetOf(w.b), 'bus');
    await w.rider('s2'); await w.rider('s3');
    await w.svc.generate(w.admin, { mode: 'all' });
    expect([w.costsFor('s2'), w.costsFor('s3')]).toEqual([{}, {}]);
  });
  it('V not running or locked tonight: no preference', async () => {
    const w = await world();
    await w.lastWeek('s2', await w.fleetOf(w.b));
    // AL-4: lock B before the add, or the add itself would seat s2 in B (carry-over) and leave Generate nothing to route.
    await w.svc.updateRunVehicle(w.admin, w.b, { locked: true });
    await w.rider('s2');
    await w.svc.generate(w.admin, { mode: 'all' });
    expect(w.costsFor('s2')).toEqual({});
    await w.svc.updateRunVehicle(w.admin, w.b, { locked: false, running: false });
    await w.svc.generate(w.admin, { mode: 'all' });
    expect(w.costsFor('s2')).toEqual({});
  });
});
