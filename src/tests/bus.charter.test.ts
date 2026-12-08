// BUS-2 Charter bus (2026-10-18): a fleet vehicle with kind 'bus' is a charter to its ends address.
import { describe, it, expect } from 'vitest';
import { busFixture, recordingRouting } from './helpers/bus-fixtures';

/** lastUsedAt is ms-resolution: step past it so "most recently used" is never a same-ms tie in a test. */
const tick = () => new Promise((r) => setTimeout(r, 3));
const DROP = { endsAt: 'address' as const, endsAddress: '9 Hall St, Carina QLD', endsPlaceId: 'fake:hall' };
async function busCar(f: Awaited<ReturnType<typeof busFixture>>, seats = 10, leaderIds: string[] = ['L1']) {
  const v = await f.svc.saveVehicle(f.admin, { name: 'Charter', seats, kind: 'bus', ...DROP });
  const rv = (await f.svc.getRun(f.admin)).vehicles.find((x) => x.vehicleId === v.id)!;
  await f.svc.updateRunVehicle(f.admin, rv.id, { leaderIds });
  return { vehicleId: v.id, rvId: rv.id };
}

describe('BUS-2 vehicle kind', () => {
  it('a bus needs its drop-off address', async () => {
    const f = await busFixture();
    await expect(f.svc.saveVehicle(f.admin, { name: 'B', seats: 20, kind: 'bus', endsAt: 'church' })).rejects.toThrow(/drop-off address/);
    const { rvId } = await busCar(f);
    await expect(f.svc.updateRunVehicle(f.admin, rvId, { endsAt: 'church' })).rejects.toThrow(/drop-off address/);
  });
  it('a car is still a car (kind defaults)', async () => {
    const f = await busFixture();
    const carId = await f.car('Van', 8, ['L1']);
    expect((await f.svc.getRun(f.admin)).vehicles.find((x) => x.id === carId)!.kind).toBe('car');
  });
  it('review M2: a save with no kind (old cached SPA) keeps a bus a bus; an explicit car still demotes', async () => {
    const f = await busFixture();
    const { vehicleId, rvId } = await busCar(f);
    const saved = await f.svc.saveVehicle(f.admin, { id: vehicleId, name: 'Charter 2', seats: 12, ...DROP });
    expect(saved.kind).toBe('bus');
    expect((await f.svc.getRun(f.admin)).vehicles.find((x) => x.id === rvId)!.kind).toBe('bus');
    await expect(f.svc.saveVehicle(f.admin, { id: vehicleId, name: 'Charter 2', seats: 12, endsAt: 'church' })).rejects.toThrow(/drop-off address/);
    expect((await f.svc.saveVehicle(f.admin, { id: vehicleId, name: 'Van', seats: 8, endsAt: 'church', kind: 'car' })).kind).toBe('car');
  });
  it('tonight copy carries kind; next week too', async () => {
    const f = await busFixture();
    const { vehicleId } = await busCar(f);
    expect((await f.svc.getRun(f.admin)).vehicles.find((x) => x.vehicleId === vehicleId)!.kind).toBe('bus');
    const next = { ...f.admin, localNow: '2026-10-16T19:00' };
    expect((await f.svc.getRun(next)).vehicles.find((x) => x.vehicleId === vehicleId)!.kind).toBe('bus');
  });
  it('no female-leader flag on a bus', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f, 10, ['L1']); // male leader only
    await f.svc.addRider(f.admin, { studentId: 's1', busRunVehicleId: rvId }); // s1 = girl
    expect((await f.svc.getRun(f.admin)).vehicles.find((x) => x.id === rvId)!.needsFemaleLeader).toBe(false);
  });
  it('generate never sends the bus or its riders to the solver, and works with only a bus running', async () => {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    const { rvId } = await busCar(f);
    await f.rider('s2'); // home address, no car
    const res = await f.svc.generate(f.admin, { mode: 'all' }); // must not throw "Turn on at least one car"
    expect(res.unassigned).toBe(1);
    const carId = await f.car('Van', 8, ['L2', 'L4']);
    await f.svc.generate(f.admin, { mode: 'all' });
    const p = rec.calls.solve.at(-1)!;
    expect(p.vehicles).toHaveLength(1); // the van only
    const v = await f.svc.getRun(f.admin);
    expect((await f.rows()).find((r) => r.studentId === 's2')!.runVehicleId).toBe(carId);
    expect(v.vehicles.find((x) => x.id === rvId)!.kind).toBe('bus');
  });
  it('pool auto-fill still gives a bus a leader', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f, 20, []);
    await f.svc.setPool(f.admin, { availableLeaderIds: ['L3'] });
    await f.svc.generate(f.admin, { mode: 'all' });
    expect((await f.svc.getRun(f.admin)).vehicles.find((x) => x.id === rvId)!.leaderIds).toContain('L3');
  });
  it('car→bus conversion: riders with home addresses leave it', async () => {
    const f = await busFixture();
    const carId = await f.car('Van', 8, ['L1'], { endsAt: 'church' });
    const r = await f.rider('s2');
    await f.svc.moveRider(f.admin, r.id, { runVehicleId: carId });
    const vid = (await f.svc.getRun(f.admin)).vehicles.find((x) => x.id === carId)!.vehicleId!;
    await f.svc.saveVehicle(f.admin, { id: vid, name: 'Van', seats: 8, kind: 'bus', ...DROP });
    const v = await f.svc.getRun(f.admin);
    expect(v.vehicles.find((x) => x.id === carId)).toMatchObject({ kind: 'bus', endsAt: 'address', endsPlaceId: 'fake:hall' });
    expect(v.riders.find((x) => x.id === r.id)!.runVehicleId).toBeNull();
  });
});

describe('BUS-2 bus drop-off choice', () => {
  const NEXT = '2026-10-16T19:00';
  it('choosing the bus seats them on it at the drop-off, even over capacity', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f, 2, ['L1']); // capacity 1
    for (const s of ['s1', 's2']) await f.svc.addRider(f.admin, { studentId: s, busRunVehicleId: rvId });
    const v = await f.svc.getRun(f.admin);
    expect(v.riders.filter((r) => r.runVehicleId === rvId)).toHaveLength(2); // over capacity, nobody moved
    const on = (await f.rows()).filter((r) => r.runVehicleId === rvId);
    expect(on.every((r) => r.pinned && r.placeId === 'fake:hall' && r.address === DROP.endsAddress)).toBe(true);
  });
  it('a bus that is not running is refused', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    await f.svc.updateRunVehicle(f.admin, rvId, { running: false });
    await expect(f.svc.addRider(f.admin, { studentId: 's1', busRunVehicleId: rvId })).rejects.toThrow(/isn't running tonight/);
  });
  it('exactly one of addressId / newAddress / busRunVehicleId', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    await expect(f.svc.addRider(f.admin, { studentId: 's1' })).rejects.toThrow(/Choose an address/);
    await expect(f.svc.addRider(f.admin, { studentId: 's1', busRunVehicleId: rvId, addressId: 'x' })).rejects.toThrow(/Choose an address/);
  });
  it('remembered next week: Past riders addressId puts them back on the bus', async () => {
    const f = await busFixture();
    await f.rider('s1'); // home address first
    const { rvId } = await busCar(f);
    await tick();
    await f.svc.updateRider(f.admin, (await f.rows())[0]!.id, { busRunVehicleId: rvId });
    const next = { ...f.admin, localNow: NEXT };
    const past = (await f.svc.getRun(next)).pastRiders.find((p) => p.studentId === 's1')!;
    expect(past.suburb).toBe('Bus drop off');
    await f.svc.addRider(next, { studentId: 's1', addressId: past.addressId });
    const v = await f.svc.getRun(next);
    const busRv = v.vehicles.find((x) => x.kind === 'bus')!;
    expect(v.riders[0]!.runVehicleId).toBe(busRv.id);
  });
  it('bus off next week → their home address, choice still remembered', async () => {
    const f = await busFixture();
    await f.rider('s1');
    const { rvId } = await busCar(f);
    const rid = (await f.rows())[0]!.id;
    await f.svc.updateRider(f.admin, rid, { busRunVehicleId: rvId });
    const next = { ...f.admin, localNow: NEXT };
    const nextBus = (await f.svc.getRun(next)).vehicles.find((x) => x.kind === 'bus')!;
    await f.svc.updateRunVehicle(next, nextBus.id, { running: false });
    const past = (await f.svc.getRun(next)).pastRiders.find((p) => p.studentId === 's1')!;
    await f.svc.addRider(next, { studentId: 's1', addressId: past.addressId });
    const r = (await f.rows(next))[0]!;
    expect(r.runVehicleId).toBeNull();
    expect(r.placeId).toBe('fake:s1'); // home
    expect(r.addressId).toBe(past.addressId); // still the bus choice
  });
  it('bus row, bus off, no home address → refused', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    await f.svc.addRider(f.admin, { studentId: 's3', busRunVehicleId: rvId });
    const next = { ...f.admin, localNow: NEXT };
    const nextBus = (await f.svc.getRun(next)).vehicles.find((x) => x.kind === 'bus')!;
    await f.svc.updateRunVehicle(next, nextBus.id, { running: false });
    const past = (await f.svc.getRun(next)).pastRiders.find((p) => p.studentId === 's3')!;
    await expect(f.svc.addRider(next, { studentId: 's3', addressId: past.addressId })).rejects.toThrow(/home address/);
  });
  it('review L1: turning a bus on leaves a rider in a locked car alone', async () => {
    const f = await busFixture();
    await f.rider('s1');
    const { rvId } = await busCar(f);
    const rid = (await f.rows())[0]!.id;
    await f.svc.updateRider(f.admin, rid, { busRunVehicleId: rvId });
    await f.svc.updateRunVehicle(f.admin, rvId, { running: false });
    const van = await f.car('Van', 8, ['L2']);
    await f.svc.moveRider(f.admin, rid, { runVehicleId: van });
    await f.svc.updateRunVehicle(f.admin, van, { locked: true });
    await f.svc.updateRunVehicle(f.admin, rvId, { running: true });
    expect((await f.rows()).find((r) => r.id === rid)!.runVehicleId).toBe(van);
  });
  it('review E11: a bus rider with no home address is flagged noHome (for the turn-off confirm)', async () => {
    const f = await busFixture();
    await f.rider('s1');
    const { rvId } = await busCar(f);
    const rid = (await f.rows())[0]!.id;
    await f.svc.updateRider(f.admin, rid, { busRunVehicleId: rvId });
    const r3 = await f.svc.addRider(f.admin, { studentId: 's3', busRunVehicleId: rvId });
    const v = await f.svc.getRun(f.admin);
    expect(v.riders.find((r) => r.id === r3.id)!.noHome).toBe(true);
    expect(v.riders.find((r) => r.id === rid)!.noHome).toBeUndefined();
  });
  it('review L6: a PATCH cannot clear a bus drop-off', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    await expect(f.svc.updateRunVehicle(f.admin, rvId, { endsPlaceId: null })).rejects.toThrow(/drop-off address/);
  });
  it('sync on running toggle: off → home + Unassigned (no pin if no home); on → back on the bus', async () => {
    const f = await busFixture();
    await f.rider('s1');
    const { rvId } = await busCar(f);
    const rid = (await f.rows())[0]!.id;
    await f.svc.updateRider(f.admin, rid, { busRunVehicleId: rvId });
    await f.svc.addRider(f.admin, { studentId: 's3', busRunVehicleId: rvId }); // no home address
    await f.svc.updateRunVehicle(f.admin, rvId, { running: false });
    let v = await f.rows();
    expect(v.find((r) => r.id === rid)).toMatchObject({ runVehicleId: null, placeId: 'fake:s1' });
    expect(v.find((r) => r.studentId === 's3')).toMatchObject({ runVehicleId: null, placeId: null });
    await f.svc.updateRunVehicle(f.admin, rvId, { running: true });
    v = await f.rows();
    expect(v.filter((r) => r.runVehicleId === rvId)).toHaveLength(2);
  });
  it('ends change re-snaps every bus rider', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    await f.svc.addRider(f.admin, { studentId: 's1', busRunVehicleId: rvId });
    await f.svc.updateRunVehicle(f.admin, rvId, { endsAt: 'address', endsAddress: '1 Park Rd, Wynnum', endsPlaceId: 'fake:park' });
    expect((await f.rows())[0]).toMatchObject({ placeId: 'fake:park', address: '1 Park Rd, Wynnum' });
  });
  it('picking a home address takes them off the bus', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    const r = await f.svc.addRider(f.admin, { studentId: 's1', busRunVehicleId: rvId });
    await f.svc.updateRider(f.admin, r.id, { newAddress: { label: '', address: '1 Home St, Carina', placeId: 'fake:home' } });
    expect((await f.rows())[0]).toMatchObject({ runVehicleId: null, placeId: 'fake:home' });
  });
  it('address lists flag the bus row; junior search still has none', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    const r = await f.svc.addRider(f.admin, { studentId: 's1', busRunVehicleId: rvId });
    expect((await f.svc.search(f.admin, 'Jess'))[0]).not.toHaveProperty('addresses'); // PM-4: a hit never carries addresses
    expect((await f.svc.riderAddresses(f.admin, r.id))[0]!.vehicleId).toBeTruthy();
    expect((await f.svc.personAddresses(f.admin, { studentId: 's1' }))[0]!.label).toBe('Bus drop off');
  });
});

describe('BUS-2 move + history', () => {
  it('Move onto a full bus is allowed and becomes their choice', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f, 1, ['L1']); // capacity 0
    const r = await f.rider('s2');
    await tick();
    await f.svc.moveRider(f.admin, r.id, { runVehicleId: rvId });
    const got = (await f.rows())[0]!;
    expect(got).toMatchObject({ runVehicleId: rvId, placeId: 'fake:hall', pinned: true });
    expect((await f.svc.personAddresses(f.admin, { studentId: 's2' }))[0]!.label).toBe('Bus drop off');
  });
  it('Move off the bus goes back to the home address', async () => {
    const f = await busFixture();
    await f.rider('s1');
    const { rvId } = await busCar(f);
    const carId = await f.car('Van', 8, ['L2']);
    const rid = (await f.rows())[0]!.id;
    await f.svc.updateRider(f.admin, rid, { busRunVehicleId: rvId });
    await f.svc.moveRider(f.admin, rid, { runVehicleId: carId });
    expect((await f.rows())[0]).toMatchObject({ runVehicleId: carId, placeId: 'fake:s1' });
  });
  it('R19-L5: a no-home bus rider moves to Unassigned with no address (row kept, pinned as a hand move (D11), Generate leaves them off the bus)', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    const r3 = await f.svc.addRider(f.admin, { studentId: 's3', busRunVehicleId: rvId }); // no home address
    await f.svc.moveRider(f.admin, r3.id, { runVehicleId: null });
    const got = () => f.rows().then((v) => v.find((x) => x.id === r3.id)!);
    expect(await got()).toMatchObject({ runVehicleId: null, addressId: null, address: '', placeId: null, pinned: true });
    await f.svc.generate(f.admin, { mode: 'all' });
    expect((await got()).runVehicleId).toBeNull();
  });
  it('R19-K1: a no-home bus rider moved into an own car has no address, not the bus drop-off', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    const r3 = await f.svc.addRider(f.admin, { studentId: 's3', busRunVehicleId: rvId });
    const own = await f.svc.saveOwnCar(f.ctx('admin', 'L3'), { car: { name: "Amy's car", seats: 5, endsAt: 'last_drop' }, riderIds: [] });
    await f.svc.moveRider(f.admin, r3.id, { runVehicleId: own.id });
    expect((await f.rows()).find((x) => x.id === r3.id)).toMatchObject({ runVehicleId: own.id, addressId: null, address: '', placeId: null });
  });
  it('R19-S1 pin: Move onto the bus = bus row, drop-off snap, pinned, no stop, Undo cleared', async () => {
    const f = await busFixture();
    const carId = await f.car('Van', 8, ['L2']);
    const r = await f.rider('s2');
    const { rvId } = await busCar(f);
    await f.svc.moveRider(f.admin, r.id, { runVehicleId: carId });
    await f.svc.generate(f.admin, { mode: 'all' }); // leaves an undo snapshot
    expect((await f.svc.getRun(f.admin)).run.undoUntil).not.toBeNull();
    await f.svc.moveRider(f.admin, r.id, { runVehicleId: rvId });
    const v = await f.svc.getRun(f.admin);
    const got = (await f.rows()).find((x) => x.id === r.id)!;
    expect(got).toMatchObject({ runVehicleId: rvId, address: DROP.endsAddress, placeId: 'fake:hall', pinned: true, stopOrder: null });
    expect((await f.svc.riderAddresses(f.admin, r.id)).find((a) => a.id === got.addressId)!.vehicleId).toBeTruthy();
    expect(v.run.undoUntil).toBeNull();
  });
  it('R19-S1 pin: Move off the bus with a home → home row; Unassigned unpinned, a car pinned with a stop', async () => {
    const f = await busFixture();
    const r = await f.rider('s1');
    const homeId = (await f.rows())[0]!.addressId;
    const { rvId } = await busCar(f);
    const carId = await f.car('Van', 8, ['L2']);
    await f.svc.updateRider(f.admin, r.id, { busRunVehicleId: rvId });
    await f.svc.moveRider(f.admin, r.id, { runVehicleId: null });
    expect((await f.rows())[0]).toMatchObject({ runVehicleId: null, addressId: homeId, placeId: 'fake:s1', pinned: true, stopOrder: null });
    await f.svc.moveRider(f.admin, r.id, { runVehicleId: rvId });
    await f.svc.moveRider(f.admin, r.id, { runVehicleId: carId });
    expect((await f.rows())[0]).toMatchObject({ runVehicleId: carId, addressId: homeId, placeId: 'fake:s1', pinned: true, stopOrder: 1 });
  });
  it('R19-S1 pin: Unpin a bus rider keeps them on the bus', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    const r = await f.svc.addRider(f.admin, { studentId: 's1', busRunVehicleId: rvId });
    await f.svc.moveRider(f.admin, r.id, { unpin: true });
    expect((await f.rows())[0]).toMatchObject({ runVehicleId: rvId, pinned: false, placeId: 'fake:hall' });
  });
  it('Unassign all and Undo leave bus riders on the bus', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    await f.svc.addRider(f.admin, { studentId: 's1', busRunVehicleId: rvId });
    await f.svc.generate(f.admin, { mode: 'all' });
    await f.svc.unassignAll(f.admin);
    expect((await f.rows())[0]!.runVehicleId).toBe(rvId);
  });
  it('Past marks the bus', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    await f.svc.addRider(f.admin, { studentId: 's1', busRunVehicleId: rvId });
    const h = await f.svc.history({ ...f.admin, localNow: '2026-10-16T19:00' });
    expect(h.rides[0]!.car).toBe('Charter (bus)');
  });
});

describe('CB-1 / CB-3 charter switch', () => {
  async function setCharter(f: Awaited<ReturnType<typeof busFixture>>, v: 'on' | 'off') {
    const cur = (await f.settings.getSettings()).ministryConfig;
    await f.settings.updateSettings({ ministryConfig: { ...cur, modules: { ...cur.modules, busCharter: v } } });
  }
  it('defaults: off, suggestMinSaveMin 5, suggestMax 3', async () => {
    const { MINISTRY_CONFIG_DEFAULTS: D } = await import('../core/ministry-config');
    expect([D.modules.busCharter, D.busMinistry.suggestMinSaveMin, D.busMinistry.suggestMax]).toEqual(['off', 5, 3]);
  });
  it('off: buses vanish from the run and fleet, their riders show Needs a car; on: they come back', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    const r = await f.rider('s1');
    await f.svc.moveRider(f.admin, r.id, { runVehicleId: rvId });
    expect((await f.svc.getRun(f.admin)).busCharter).toBe(true);
    await setCharter(f, 'off');
    const off = await f.svc.getRun(f.admin);
    expect(off.busCharter).toBe(false);
    expect(off.vehicles.some((v) => v.kind === 'bus')).toBe(false);
    expect(off.fleet.some((v) => v.kind === 'bus')).toBe(false);
    expect(off.riders.find((x) => x.id === r.id)!.runVehicleId).toBeNull();
    await setCharter(f, 'on');
    const on = await f.svc.getRun(f.admin);
    expect(on.riders.find((x) => x.id === r.id)!.runVehicleId).toBe(rvId); // view only: the data never changed
    expect(on.vehicles.some((v) => v.kind === 'bus')).toBe(true);
  });
  it('I2: off: the cars list hides the bus and counts its students as unassigned; on: back', async () => {
    const f = await busFixture();
    const { rvId } = await busCar(f);
    await f.car('Van', 8, ['L2', 'L3']);
    await f.svc.moveRider(f.admin, (await f.rider('s1')).id, { runVehicleId: rvId });
    expect((await f.svc.carsView(f.admin)).cars.map((c) => c.name).sort()).toEqual(['Charter', 'Van']);
    await setCharter(f, 'off');
    const off = await f.svc.carsView(f.admin);
    expect(off.cars.map((c) => c.name)).toEqual(['Van']);
    expect(off.unassigned).toBe(1);
    expect(off.unassigned).toBe((await f.svc.getRun(f.admin)).summary.needCar);
    await setCharter(f, 'on');
    expect((await f.svc.carsView(f.admin)).unassigned).toBe(0);
  });
  it('off: saving a bus is a 400 "Charter bus is off"; a car still saves', async () => {
    const f = await busFixture();
    await setCharter(f, 'off');
    await expect(f.svc.saveVehicle(f.admin, { name: 'Charter', seats: 10, kind: 'bus', ...DROP })).rejects.toMatchObject({ statusCode: 400, message: 'Charter bus is off' });
    await expect(f.svc.saveVehicle(f.admin, { name: 'Van', seats: 8, endsAt: 'church' })).resolves.toBeTruthy();
  });
  it('a bus is never a Fill / carry-over target', async () => {
    const { isFillTarget } = await import('../services/bus-plan');
    expect(isFillTarget({ running: true, vehicleId: 'v', kind: 'bus', ownerLeaderId: null, locked: false, leaderIds: ['L1'], capacity: 9, eligibility: { female: true, male: true } } as never)).toBe(false);
  });
});
