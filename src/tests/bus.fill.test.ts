// FL-1 to FL-4: Fill empty seats.
import { describe, it, expect } from 'vitest';
import { busFixture, recordingRouting } from './helpers/bus-fixtures';
import { generateId } from '../utils/id';

type F = Awaited<ReturnType<typeof busFixture>>;
const carOf = async (f: F, id: string) => (await f.rows()).find((r) => r.id === id)!.runVehicleId;
const fillable = async (f: F) => (await f.svc.getRun(f.admin)).fillable;

describe('Fill empty seats', () => {
  it('places Needs-a-car students and never moves a placed one', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const b = await f.car('Wagon', 8, ['L3', 'L4']);
    const [s1, s2, s3] = [await f.rider('s1'), await f.rider('s2'), await f.rider('s3')];
    await f.svc.moveRider(f.admin, s1.id, { runVehicleId: b });
    expect(await fillable(f)).toBe(2);
    const out = await f.svc.fillEmptySeats(f.admin);
    expect(out.placed).toBe(2);
    expect(out.undoUntil).toBeTruthy();
    expect(await carOf(f, s1.id)).toBe(b); // untouched
    expect(await carOf(f, s2.id)).toBeTruthy();
    expect(await carOf(f, s3.id)).toBeTruthy();
    expect(await fillable(f)).toBe(0);
    expect((await f.rows()).filter((r) => r.id !== s1.id).every((r) => r.pinned === false && r.stopOrder != null)).toBe(true);
    void a;
  });
  it('a girl never goes to a car with no female leader; guys still do', async () => {
    const f = await busFixture();
    await f.car('Guys', 8, ['L1', 'L4']);
    const g = await f.rider('s1'); const m = await f.rider('s2');
    expect((await f.svc.fillEmptySeats(f.admin)).placed).toBe(1);
    expect(await carOf(f, g.id)).toBeNull();
    expect(await carOf(f, m.id)).toBeTruthy();
  });
  it('fillable equals placed, and is 0 with no candidates', async () => {
    const f = await busFixture();
    expect(await fillable(f)).toBe(0);
    await f.car('Van', 8, ['L1', 'L2']);
    await f.rider('s1'); await f.rider('s2');
    const n = await fillable(f);
    expect(n).toBe(2);
    expect((await f.svc.fillEmptySeats(f.admin)).placed).toBe(n);
    expect((await f.svc.fillEmptySeats(f.admin))).toEqual({ placed: 0, undoUntil: null });
  });
  it('a student hand-moved to Needs a car is still filled', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const s = await f.rider('s2');
    await f.svc.moveRider(f.admin, s.id, { runVehicleId: a });
    await f.svc.moveRider(f.admin, s.id, { runVehicleId: null });
    expect((await f.svc.fillEmptySeats(f.admin)).placed).toBe(1);
    expect(await carOf(f, s.id)).toBe(a);
  });
  it('Undo puts exactly the placed students back and nothing else; a hand move afterwards clears the snapshot', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const s1 = await f.rider('s1'); const s2 = await f.rider('s2'); const s3 = await f.rider('s3');
    await f.svc.moveRider(f.admin, s1.id, { runVehicleId: a });
    await f.svc.fillEmptySeats(f.admin);
    await f.svc.undo(f.admin);
    const rows = await f.rows();
    expect(rows.find((r) => r.id === s1.id)!.runVehicleId).toBe(a);
    expect(rows.find((r) => r.id === s2.id)!.runVehicleId).toBeNull();
    expect(rows.find((r) => r.id === s3.id)!.runVehicleId).toBeNull();
    await f.svc.fillEmptySeats(f.admin);
    await f.svc.moveRider(f.admin, s2.id, { runVehicleId: null });
    await expect(f.svc.undo(f.admin)).rejects.toThrow('Nothing to undo');
  });
  it('refused with the lock conflict while a solve holds the run', async () => {
    const f = await busFixture();
    await f.car('Van', 8, ['L1', 'L2']); await f.rider('s2');
    const run = (await f.svc.getRun(f.admin)).run;
    await f.bus.tryLock(run.id, 'Sarah', new Date().toISOString(), new Date(Date.now() + 30_000).toISOString());
    await expect(f.svc.fillEmptySeats(f.admin)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('sets lastChangeBy; makes no routing solve call', async () => {
    const { provider, calls } = recordingRouting();
    const f = await busFixture({ routing: provider });
    await f.car('Van', 8, ['L1', 'L2']); await f.rider('s2'); await f.rider('s3');
    const before = calls.solve.length;
    await f.svc.fillEmptySeats(f.ctx('quad', 'L1'));
    expect(calls.solve.length).toBe(before);
    expect((await f.svc.getRun(f.admin)).run.lastChangeBy).toBeTruthy();
  });
  it('own, locked and full cars take nobody; placed students get stopOrder max + 1', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const locked = await f.car('Locked', 8, ['L3', 'L4']);
    await f.svc.updateRunVehicle(f.admin, locked, { locked: true });
    const s1 = await f.rider('s1'); const s2 = await f.rider('s2');
    await f.svc.moveRider(f.admin, s1.id, { runVehicleId: a });
    await f.svc.fillEmptySeats(f.admin);
    const rows = await f.rows();
    expect(rows.find((r) => r.id === s2.id)!.runVehicleId).toBe(a);
    expect(rows.find((r) => r.id === s2.id)!.stopOrder).toBe(2);
    expect(rows.some((r) => r.runVehicleId === locked)).toBe(false);
  });
  it('degenerate runs: no cars, no leaders, no students, charter only -> placed 0', async () => {
    const f = await busFixture();
    expect(await f.svc.fillEmptySeats(f.admin)).toMatchObject({ placed: 0 }); // zero students, zero cars
    await f.rider('s1');
    expect(await f.svc.fillEmptySeats(f.admin)).toMatchObject({ placed: 0 }); // zero cars
    await f.car('Leaderless', 8, []);
    expect(await f.svc.fillEmptySeats(f.admin)).toMatchObject({ placed: 0 }); // no leaders
    expect(await fillable(f)).toBe(0);
  });
  it('null gender and null grade never throw', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const s = await f.rider('s2');
    const row = (await f.bus.getRunRider(s.id))!;
    await f.bus.saveRunRider({ ...row, snapGender: null, snapGrade: null });
    expect((await f.svc.fillEmptySeats(f.admin)).placed).toBe(1);
    expect(await carOf(f, s.id)).toBe(a);
  });
  it('caps one call at 50 placements', async () => {
    const f = await busFixture();
    await f.car('Big', 60, ['L1', 'L2']);
    const base = (await f.bus.getRunRider((await f.rider('s2')).id))!;
    for (let i = 0; i < 59; i++) await f.bus.saveRunRider({ ...base, id: generateId(), studentId: null, guestId: null, snapName: 'Kid ' + String(i).padStart(2, '0') });
    expect(await fillable(f)).toBe(50);
    expect((await f.svc.fillEmptySeats(f.admin)).placed).toBe(50);
    expect(await fillable(f)).toBe(8); // the car's 58 seats are then full
  });
  it('charter off: a student on the hidden bus is Needs a car and Fill seats them from their home address', async () => {
    const f = await busFixture();
    await f.car('Van', 8, ['L1', 'L2']);
    const v = await f.svc.saveVehicle(f.admin, { name: 'Charter', seats: 10, kind: 'bus', endsAt: 'address', endsAddress: '9 Hall St, Carina QLD', endsPlaceId: 'fake:hall' });
    const bus = (await f.svc.getRun(f.admin)).vehicles.find((x) => x.vehicleId === v.id)!;
    await f.svc.updateRunVehicle(f.admin, bus.id, { leaderIds: ['L1'] });
    const s = await f.rider('s2');
    await f.svc.moveRider(f.admin, s.id, { runVehicleId: bus.id });
    const cur = (await f.settings.getSettings()).ministryConfig;
    await f.settings.updateSettings({ ministryConfig: { ...cur, modules: { ...cur.modules, busCharter: 'off' } } });
    expect(await fillable(f)).toBe(1);
    expect((await f.svc.fillEmptySeats(f.admin)).placed).toBe(1);
    const row = (await f.rows()).find((r) => r.id === s.id)!;
    expect(row.runVehicleId).not.toBe(bus.id);
    expect(row.address).toContain('s2 Test St');
  });
  const charterOff = async (f: F) => {
    const cur = (await f.settings.getSettings()).ministryConfig;
    await f.settings.updateSettings({ ministryConfig: { ...cur, modules: { ...cur.modules, busCharter: 'off' } } });
  };
  const hiddenBusStudent = async (f: F, id: string, busRv: string) => {
    const s = await f.rider(id);
    await f.svc.moveRider(f.admin, s.id, { runVehicleId: busRv });
    return s;
  };
  const addBus = async (f: F) => {
    const v = await f.svc.saveVehicle(f.admin, { name: 'Charter', seats: 10, kind: 'bus', endsAt: 'address', endsAddress: '9 Hall St, Carina QLD', endsPlaceId: 'fake:hall' });
    const bus = (await f.svc.getRun(f.admin)).vehicles.find((x) => x.vehicleId === v.id)!;
    await f.svc.updateRunVehicle(f.admin, bus.id, { leaderIds: ['L1'] });
    return bus.id;
  };
  it('I3: charter off, a hidden-bus student with no home address is left out of the count, the placement and the seat they would have taken', async () => {
    const f = await busFixture();
    await f.car('Van', 3, ['L1', 'L2']); // capacity 1
    const busRv = await addBus(f);
    const a = await hiddenBusStudent(f, 's1', busRv); // no home after the next line
    await f.bus.deleteAddressesOf({ studentId: 's1' });
    const b = await f.rider('s2'); // plain Needs a car, behind a in the order only if a took the seat
    await charterOff(f);
    const run = await f.svc.getRun(f.admin);
    expect(run.summary.needCar).toBe(2); // both read as Needs a car on the Board
    expect(run.fillable).toBe(1); // but only the one Fill can seat
    const out = await f.svc.fillEmptySeats(f.admin);
    expect(out.placed).toBe(run.fillable);
    expect(await carOf(f, b.id)).toBeTruthy();
    expect((await f.rows()).find((r) => r.id === a.id)!.runVehicleId).toBe(busRv);
  });
  it('M1: a live lock taken between the plan and a write stops the write with the lock conflict', async () => {
    const f = await busFixture();
    await f.car('Van', 8, ['L1', 'L2']);
    await f.rider('s1'); await f.rider('s2');
    const run = (await f.svc.getRun(f.admin)).run;
    const real = f.bus.listRunVehicles.bind(f.bus);
    let calls = 0;
    f.bus.listRunVehicles = async (id: string) => { if (++calls === 2) await f.bus.tryLock(run.id, 'Sarah', new Date().toISOString(), new Date(Date.now() + 30_000).toISOString()); return real(id); };
    await expect(f.svc.fillEmptySeats(f.admin)).rejects.toMatchObject({ statusCode: 409 });
  });
  it('M1: a car that filled up since the plan takes nobody more', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 3, ['L1', 'L2']); // capacity 1
    const s1 = await f.rider('s1'); const s2 = await f.rider('s2');
    const real = f.bus.getRunByDate.bind(f.bus);
    let once = false;
    f.bus.getRunByDate = async (d: string) => { if (!once) { once = true; await f.svc.moveRider(f.admin, s1.id, { runVehicleId: a }); } return real(d); };
    const out = await f.svc.fillEmptySeats(f.admin);
    expect(out.placed).toBe(0);
    expect(await carOf(f, s1.id)).toBe(a); expect(await carOf(f, s2.id)).toBeNull();
  });
  it('N1: a girl is not written into a car whose female leader left since the plan', async () => {
    const f = await busFixture();
    const a = await f.car('Van', 8, ['L1', 'L2']);
    const g = await f.rider('s1');
    const real = f.bus.getRunByDate.bind(f.bus);
    let calls = 0; // call 1 is the gate, call 2 is the first write
    f.bus.getRunByDate = async (d: string) => {
      if (++calls === 2) { const run = (await real(d))!; const rv = (await f.bus.listRunVehicles(run.id)).find((x) => x.id === a)!; await f.bus.saveRunVehicle({ ...rv, leaderIds: ['L1', 'L4'] }); }
      return real(d);
    };
    expect((await f.svc.fillEmptySeats(f.admin)).placed).toBe(0);
    expect(await carOf(f, g.id)).toBeNull();
  });
  it('M2: Undo puts a re-homed hidden-bus student back on the bus with the bus address, not their home', async () => {
    const f = await busFixture();
    await f.car('Van', 8, ['L1', 'L2']);
    const busRv = await addBus(f);
    const s = await hiddenBusStudent(f, 's2', busRv);
    const before = (await f.rows()).find((r) => r.id === s.id)!;
    await charterOff(f);
    expect((await f.svc.fillEmptySeats(f.admin)).placed).toBe(1);
    const mid = (await f.rows()).find((r) => r.id === s.id)!;
    expect(mid.runVehicleId).not.toBe(busRv); expect(mid.address).toContain('s2 Test St');
    await f.svc.undo(f.admin);
    const after = (await f.rows()).find((r) => r.id === s.id)!;
    expect(after.runVehicleId).toBe(busRv);
    expect(after.address).toBe(before.address); expect(after.placeId).toBe(before.placeId); expect(after.addressId).toBe(before.addressId);
  });
  it('I2: an address fixed after Fill survives Undo', async () => {
    const f = await busFixture();
    await f.car('Van', 8, ['L1', 'L2']);
    const s1 = await f.rider('s1'); const s2 = await f.rider('s2');
    await f.svc.fillEmptySeats(f.admin);
    await f.svc.updateRider(f.admin, s1.id, { newAddress: { label: '', address: '5 Fixed St, Carina QLD', placeId: 'fake:fixed' } });
    await f.svc.undo(f.admin).catch(() => undefined); // the snapshot may be cleared by the edit; either way the address stays
    expect((await f.rows()).find((r) => r.id === s1.id)!.address).toBe('5 Fixed St, Carina QLD');
    void s2;
  });
  it('I2: Fill snapshots addresses only for riders it re-homes off a hidden bus', async () => {
    const f = await busFixture();
    await f.car('Van', 8, ['L1', 'L2']);
    const busRv = await addBus(f);
    const hid = await hiddenBusStudent(f, 's2', busRv);
    await f.rider('s3');
    await charterOff(f);
    await f.svc.fillEmptySeats(f.admin);
    const snap = (await f.bus.getRunByDate((await f.svc.getRun(f.admin)).run.serviceDate))!.undoSnapshot!;
    expect(snap.filter((e) => e.snapAddress !== undefined).map((e) => e.riderId)).toEqual([hid.id]);
  });
});
