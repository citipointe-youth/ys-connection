// L7 (round 2026-12) G2-5 / G2-10: the door's "Lift home tonight?" — candidates, the once-per-night claim, the yes.
import { describe, it, expect } from 'vitest';
import { busFixture, FRI_7PM } from './helpers/bus-fixtures';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { addDays } from '../services/bus-logic';
import { serviceDay } from '../services/link-rules';
import { generateId } from '../utils/id';
import type { BusCtx } from '../services/bus.service';
import type { BusRunRider } from '../core/entities/bus';
import type { Actor } from '../core/entities/user';
import { makeBusController } from '../api/controllers/bus.controller';

const TONIGHT = '2026-10-09', WED = '2026-10-14T19:00';
// M-4: the check-in login's "tonight" is the server's service day, so its tests mirror a service on that day as well.
const SERVER_DAY = serviceDay(new Date(), 'Australia/Brisbane');
const NAMES = ['Jess', 'Tranfake', 'Sam', 'Odefake', 'Riley', 'Kimfake', 'Mia', 'Leefake'];

async function world() {
  const link = new InMemoryLinkRepository();
  const ns = ['1', '2', '3', '4'];
  await link.addRoster(ns.map((n) => ({ personId: `p${n}`, firstName: 'Casey', lastName: 'Sample', gender: null, grade: 9, kind: 'student' as const })));
  await link.setMatches(ns.map((n) => ({ personId: `p${n}`, studentId: `s${n}`, match: 'manual' as const })));
  const f = await busFixture({ link });
  const me = f.ctx('quad', 'L1');
  /** A past ride straight in the repo (a run on `date`, one rider row). */
  async function pastRide(date: string, over: Partial<BusRunRider> & { studentId?: string | null } = {}) {
    const { run } = await f.bus.insertRunIfAbsent({ id: generateId(), serviceDate: date, version: 0, availablePoolLeaderIds: [], lockBy: null,
      lockUntil: null, lastChangeBy: null, lastChangeAt: null, undoSnapshot: null, undoUntil: null, createdAt: '2026-01-01T00:00:00.000Z' });
    await f.bus.saveRunRider({ id: generateId(), runId: run.id, studentId: 's1', guestId: null, addressId: null, runVehicleId: null, stopOrder: null,
      pinned: false, addedBy: 'x', addedAt: '2026-01-01T00:00:00.000Z', snapName: 'Casey Sample', snapGrade: 9, snapGender: 'male', snapAddress: '',
      snapPlaceId: null, droppedAt: null, droppedBy: null, notRiding: false, noShow: false, note: null, wasGuest: false, droppedElsewhere: null, ...over });
  }
  const tonightRows = async (studentId: string) => {
    const run = (await f.svc.getRun(f.admin)).run;
    return (await f.bus.listRunRiders(run.id)).filter((r) => r.studentId === studentId);
  };
  return { ...f, link, me, pastRide, tonightRows };
}

describe('liftCandidates', () => {
  it('rode in the last 56 days: in; 57 days: out; riding tonight, asked, guest, noShow / notRiding: out', async () => {
    const w = await world();
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.pastRide(addDays(TONIGHT, -56), { studentId: 's2' });
    await w.pastRide(addDays(TONIGHT, -57), { studentId: 's3' });
    await w.pastRide(addDays(TONIGHT, -14), { studentId: 's4', noShow: true });
    await w.pastRide(addDays(TONIGHT, -21), { studentId: 's4', notRiding: true });
    await w.pastRide(addDays(TONIGHT, -7), { studentId: null, guestId: 'g1' });
    expect((await w.svc.liftCandidates(w.me)).personIds.sort()).toEqual(['p1', 'p2']);
    await w.rider('s1'); // riding tonight
    expect((await w.svc.liftCandidates(w.me)).personIds).toEqual(['p2']);
    await w.svc.lift(w.me, { personId: 'p2' }); // asked
    expect((await w.svc.liftCandidates(w.me)).personIds).toEqual([]);
  });
  it('not a bus night: empty and no run is made; no door link: empty', async () => {
    const w = await world();
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    const runs = (await w.bus.listRuns()).length;
    expect(await w.svc.liftCandidates({ ...w.me, localNow: WED })).toEqual({ personIds: [] });
    expect((await w.bus.listRuns()).length).toBe(runs);
    const bare = await busFixture();
    expect(await bare.svc.liftCandidates(bare.ctx('quad', 'L1'))).toEqual({ personIds: [] });
  });
});

describe('lift: claim', () => {
  it('true once, then false; two phones at once get exactly one true; unknown person is false', async () => {
    const w = await world();
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's2', id: generateId() });
    expect(await w.svc.lift(w.me, { personId: 'p1' })).toEqual({ ask: true });
    expect(await w.svc.lift(w.me, { personId: 'p1' })).toEqual({ ask: false });
    const both = await Promise.all([w.svc.lift(w.me, { personId: 'p2' }), w.svc.lift(w.ctx('quad', 'L2'), { personId: 'p2' })]);
    expect(both.filter((x) => 'ask' in x && x.ask)).toHaveLength(1);
    expect(await w.svc.lift(w.me, { personId: 'nobody' })).toEqual({ ask: false });
    expect(await w.svc.lift(w.me, { personId: 'p3' })).toEqual({ ask: false }); // not a recent rider
  });
  it('L7 T14 (fable #5a): a lost reply: the same phone claim gets { ask: true } again, another phone false', async () => {
    const w = await world();
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    expect(await w.svc.lift(w.me, { personId: 'p1', claim: 'tab-aaaa1111' })).toEqual({ ask: true });
    expect(await w.svc.lift(w.me, { personId: 'p1', claim: 'tab-aaaa1111' })).toEqual({ ask: true });
    expect(await w.svc.lift(w.ctx('quad', 'L2'), { personId: 'p1', claim: 'tab-bbbb2222' })).toEqual({ ask: false });
    await expect(w.svc.lift(w.me, { personId: 'p1', claim: 'x'.repeat(65) })).rejects.toThrow();
  });
});

describe('lift: yes', () => {
  it('places the student in Unassigned at their newest address and marks needsLift', async () => {
    const w = await world();
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    for (const [id, at] of [['a-old', '2026-09-01T00:00:00.000Z'], ['a-new', '2026-10-01T00:00:00.000Z']] as const)
      await w.bus.saveAddress({ id, studentId: 's1', guestId: null, label: 'Home', address: `${id} Sample St, Testville`, placeId: `fake:${id}`, lastUsedAt: at, createdAt: at });
    expect(await w.svc.lift(w.me, { personId: 'p1', lift: true })).toMatchObject({ ok: true }); // S2: placed / carName are additive
    const [row, ...more] = await w.tonightRows('s1');
    expect(more).toEqual([]);
    expect(row).toMatchObject({ runVehicleId: null, addressId: 'a-new', notRiding: false });
    const run = (await w.svc.getRun(w.admin)).run;
    expect(await w.bus.listLiftAsks(run.id)).toEqual([{ studentId: 's1', needsLift: true }]); // no ask row first: still set (N2)
  });
  it('I5: no address in the body = the newest HOME address, never a newer "Bus drop off" row', async () => {
    const w = await world();
    const v = await w.svc.saveVehicle(w.admin, { name: 'Charter', seats: 10, kind: 'bus', endsAt: 'address', endsAddress: '9 Hall St, Testville', endsPlaceId: 'fake:hall' });
    const busRv = (await w.svc.getRun(w.admin)).vehicles.find((x) => x.vehicleId === v.id)!;
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.bus.saveAddress({ id: 'a-home', studentId: 's1', guestId: null, label: 'Home', address: '1 Sample St, Testville', placeId: 'fake:home',
      lastUsedAt: '2026-09-01T00:00:00.000Z', createdAt: '2026-09-01T00:00:00.000Z' });
    await w.bus.saveAddress({ id: 'a-bus', studentId: 's1', guestId: null, label: 'Bus drop off', address: '9 Hall St, Testville', placeId: 'fake:hall',
      lastUsedAt: '2026-10-05T00:00:00.000Z', createdAt: '2026-10-05T00:00:00.000Z', vehicleId: v.id });
    await w.svc.lift(w.me, { personId: 'p1', lift: true });
    const row = (await w.tonightRows('s1'))[0]!;
    expect(row.runVehicleId).not.toBe(busRv.id);
    expect(row.addressId).toBe('a-home');
  });
  it('no saved address: placed bare', async () => {
    const w = await world();
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.svc.lift(w.me, { personId: 'p1' });
    await w.svc.lift(w.me, { personId: 'p1', lift: true });
    expect(await w.tonightRows('s1')).toMatchObject([{ runVehicleId: null, addressId: null, snapAddress: '' }]);
  });
  it('an explicitly chosen "Bus drop off" address lands them on the running bus (I5: never the default)', async () => {
    const w = await world();
    const v = await w.svc.saveVehicle(w.admin, { name: 'Charter', seats: 10, kind: 'bus', endsAt: 'address', endsAddress: '9 Hall St, Testville', endsPlaceId: 'fake:hall' });
    const busRv = (await w.svc.getRun(w.admin)).vehicles.find((x) => x.vehicleId === v.id)!;
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.bus.saveAddress({ id: 'a-bus', studentId: 's1', guestId: null, label: 'Bus drop off', address: '9 Hall St, Testville', placeId: 'fake:hall',
      lastUsedAt: '2026-10-05T00:00:00.000Z', createdAt: '2026-10-05T00:00:00.000Z', vehicleId: v.id });
    await w.svc.lift(w.me, { personId: 'p1', lift: true, addressId: 'a-bus' });
    expect((await w.tonightRows('s1'))[0]!.runVehicleId).toBe(busRv.id);
  });
  it('review-L7 #2: a "Bus drop off" address with that bus not running and no home address: placed bare', async () => {
    const w = await world();
    const v = await w.svc.saveVehicle(w.admin, { name: 'Charter', seats: 10, kind: 'bus', endsAt: 'address', endsAddress: '9 Hall St, Testville', endsPlaceId: 'fake:hall' });
    const busRv = (await w.svc.getRun(w.admin)).vehicles.find((x) => x.vehicleId === v.id)!;
    await w.svc.updateRunVehicle(w.admin, busRv.id, { running: false });
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.bus.saveAddress({ id: 'a-bus', studentId: 's1', guestId: null, label: 'Bus drop off', address: '9 Hall St, Testville', placeId: 'fake:hall',
      lastUsedAt: '2026-10-05T00:00:00.000Z', createdAt: '2026-10-05T00:00:00.000Z', vehicleId: v.id });
    expect(await w.svc.lift(w.me, { personId: 'p1', lift: true })).toMatchObject({ ok: true }); // S2: placed / carName are additive
    expect(await w.tonightRows('s1')).toMatchObject([{ runVehicleId: null, addressId: null, snapAddress: '' }]);
  });
  it('review-L7-T5 #2: a revived rider who is given a running bus address lands on the bus', async () => {
    const w = await world();
    const v = await w.svc.saveVehicle(w.admin, { name: 'Charter', seats: 10, kind: 'bus', endsAt: 'address', endsAddress: '9 Hall St, Testville', endsPlaceId: 'fake:hall' });
    const busRv = (await w.svc.getRun(w.admin)).vehicles.find((x) => x.vehicleId === v.id)!;
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    const r = await w.rider('s1');
    await w.svc.removeRider(w.admin, r.id);
    await w.bus.saveAddress({ id: 'a-bus', studentId: 's1', guestId: null, label: 'Bus drop off', address: '9 Hall St, Testville', placeId: 'fake:hall',
      lastUsedAt: '2099-01-01T00:00:00.000Z', createdAt: '2026-10-08T00:00:00.000Z', vehicleId: v.id }); // newer than the rider's home
    await w.svc.lift(w.me, { personId: 'p1', lift: true, addressId: 'a-bus' });
    expect(await w.tonightRows('s1')).toMatchObject([{ id: r.id, notRiding: false, runVehicleId: busRv.id }]);
  });
  it('not a candidate: 400; lock held: 409; a junior leader login may say yes', async () => {
    const w = await world();
    await expect(w.svc.lift(w.me, { personId: 'p3', lift: true })).rejects.toMatchObject({ statusCode: 400, message: 'Check them in first' });
    await expect(w.svc.lift({ ...w.me, localNow: WED }, { personId: 'p1', lift: true })).rejects.toMatchObject({ statusCode: 400 });
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's2', id: generateId() });
    const run = (await w.svc.getRun(w.admin)).run;
    await w.bus.tryLock(run.id, 'Someone#x', new Date().toISOString(), new Date(Date.now() + 60_000).toISOString());
    await expect(w.svc.lift(w.me, { personId: 'p1', lift: true })).rejects.toMatchObject({ statusCode: 409 });
    await w.bus.releaseLock(run.id, 'Someone#x');
    const jr: BusCtx = { actor: { id: 'u-jr', role: 'leader', displayName: 'JR', grade: null, quad: null, leaderId: 'L3' } as unknown as Actor,
      asLeaderId: null, localNow: FRI_7PM };
    expect(await w.svc.lift(jr, { personId: 'p2', lift: true })).toMatchObject({ ok: true }); // S2: placed / carName are additive
  });
  it('a student taken off earlier tonight is revived: one row, droppedElsewhere cleared', async () => {
    const w = await world();
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    const r = await w.rider('s1');
    await w.svc.setElsewhere(w.me, r.id, { note: 'Park' });
    await w.svc.removeRider(w.admin, r.id);
    await w.svc.lift(w.me, { personId: 'p1', lift: true });
    expect(await w.tonightRows('s1')).toMatchObject([{ id: r.id, notRiding: false, droppedElsewhere: null }]);
  });
  it('review S4: a repeat yes after a coordinator moved them leaves the row alone', async () => {
    const w = await world();
    const van = await w.car('Van', 8, ['L1']);
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.bus.saveAddress({ id: 'a1', studentId: 's1', guestId: null, label: 'Home', address: '1 Sample St, Testville', placeId: 'fake:a1',
      lastUsedAt: '2026-10-01T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' });
    await w.svc.lift(w.me, { personId: 'p1', lift: true });
    const [row] = await w.tonightRows('s1');
    await w.svc.moveRider(w.admin, row!.id, { runVehicleId: van });
    await w.bus.saveAddress({ id: 'a2', studentId: 's1', guestId: null, label: 'Other', address: '2 Sample St, Testville', placeId: 'fake:a2',
      lastUsedAt: '2026-10-08T00:00:00.000Z', createdAt: '2026-10-08T00:00:00.000Z' });
    expect(await w.svc.lift(w.me, { personId: 'p1', lift: true })).toMatchObject({ ok: true }); // S2: placed / carName are additive
    expect(await w.tonightRows('s1')).toMatchObject([{ id: row!.id, runVehicleId: van, addressId: 'a1', snapAddress: row!.snapAddress }]);
  });
  it('no response names a student', async () => {
    const w = await world();
    for (const s of ['s1', 's2', 's3', 's4']) await w.pastRide(addDays(TONIGHT, -7), { studentId: s, id: generateId() });
    const out = [await w.svc.liftCandidates(w.me), await w.svc.lift(w.me, { personId: 'p1' }), await w.svc.lift(w.me, { personId: 'p2', lift: true })];
    for (const n of NAMES) expect(JSON.stringify(out)).not.toContain(n);
  });
});

describe('AL-4 carry-over on add (S5)', () => {
  const LAST_FRI = '2026-10-02', T = '2026-01-01T00:00:00.000Z';
  async function cw() {
    const w = await world();
    const a = await w.car('Frogs Van', 8, ['L1', 'L2']); // mixed leaders: takes a girl
    const fleetOf = async (rvId: string) => (await w.svc.getRun(w.admin)).vehicles.find((v) => v.id === rvId)!.vehicleId!;
    /** A past ride: `studentId` sat in a run vehicle built from fleet vehicle `vehicleId` (null = own car). */
    async function ride(date: string, studentId: string, vehicleId: string | null, kind: 'car' | 'bus' = 'car') {
      const { run } = await w.bus.insertRunIfAbsent({ id: generateId(), serviceDate: date, version: 0, availablePoolLeaderIds: [], lockBy: null,
        lockUntil: null, lastChangeBy: null, lastChangeAt: null, undoSnapshot: null, undoUntil: null, createdAt: T });
      const rv = await w.bus.saveRunVehicle({ id: generateId(), runId: run.id, vehicleId, ownerLeaderId: vehicleId ? null : 'L1', name: 'Old', seats: 8,
        plate: null, running: true, leaderIds: ['L1'], endsAt: 'church', endsAddress: null, endsPlaceId: null, colourIndex: 0, locked: false, leaderSnap: [], kind });
      await w.bus.saveRunRider({ id: generateId(), runId: run.id, studentId, guestId: null, addressId: null, runVehicleId: rv.id, stopOrder: 1,
        pinned: false, addedBy: 'x', addedAt: T, snapName: 'Casey Sample', snapGrade: 9, snapGender: 'male', snapAddress: '', snapPlaceId: null,
        droppedAt: null, droppedBy: null, notRiding: false, noShow: false, note: null, wasGuest: false, droppedElsewhere: null });
    }
    const add = (sid: string) => w.svc.addRider(w.admin, { studentId: sid, newAddress: { label: 'Home', address: `${sid} Test St, Testville`, placeId: `fake:${sid}` } });
    return { ...w, a, fleetOf, ride, add };
  }
  it('fits: placed in the car they last rode, unpinned, last stop', async () => {
    const w = await cw();
    await w.ride(LAST_FRI, 's2', await w.fleetOf(w.a));
    await w.ride(LAST_FRI, 's3', await w.fleetOf(w.a));
    await w.add('s3');
    const r = await w.add('s2');
    expect(r).toMatchObject({ runVehicleId: w.a, stopOrder: 2, pinned: false });
  });
  it('car off, full, girl without a female leader, no known leader, own car, locked: Needs a car', async () => {
    const w = await cw();
    const fleet = await w.fleetOf(w.a);
    await w.ride(LAST_FRI, 's2', fleet); await w.ride(LAST_FRI, 's1', fleet);
    await w.svc.updateRunVehicle(w.admin, w.a, { running: false });
    expect((await w.add('s2')).runVehicleId).toBeNull();
    await w.svc.updateRunVehicle(w.admin, w.a, { running: true, locked: true } as never);
    await w.svc.removeRider(w.admin, (await w.tonightRows('s2'))[0]!.id);
    expect((await w.add('s2')).runVehicleId).toBeNull(); // locked
    await w.svc.updateRunVehicle(w.admin, w.a, { locked: false } as never);
    await w.svc.updateRunVehicle(w.admin, w.a, { leaderIds: ['L1'] }); // male-only: girl s1 refused, boy s2 fine
    expect((await w.add('s1')).runVehicleId).toBeNull();
    await w.svc.updateRunVehicle(w.admin, w.a, { leaderIds: [] });
    await w.svc.removeRider(w.admin, (await w.tonightRows('s2'))[0]!.id);
    expect((await w.add('s2')).runVehicleId).toBeNull(); // zero known leaders
  });
  it('a leader no longer on the roster does not count as a known leader', async () => {
    const w = await cw();
    await w.ride(LAST_FRI, 's2', await w.fleetOf(w.a));
    await w.svc.updateRunVehicle(w.admin, w.a, { leaderIds: ['L1'] });
    await w.leaders.delete('L1');
    expect((await w.add('s2')).runVehicleId).toBeNull();
  });
  it('full car: Needs a car', async () => {
    const w = await cw();
    const small = await w.car('YA Van', 3, ['L3']); // capacity 2
    const fleet = await w.fleetOf(small);
    for (const s of ['s2', 's3']) await w.ride(LAST_FRI, s, fleet);
    await w.ride(LAST_FRI, 's1', fleet);
    expect((await w.add('s2')).runVehicleId).toBe(small);
    expect((await w.add('s3')).runVehicleId).toBe(small);
    expect((await w.add('s1')).runVehicleId).toBeNull();
  });
  it('own-car and bus rides never carry over; first-timer and walk-in guest: Needs a car', async () => {
    const w = await cw();
    await w.ride(LAST_FRI, 's2', null);
    await w.ride(LAST_FRI, 's3', 'V-bus', 'bus');
    expect((await w.add('s2')).runVehicleId).toBeNull();
    expect((await w.add('s3')).runVehicleId).toBeNull();
    expect((await w.add('s4')).runVehicleId).toBeNull(); // never rode
    const g = await w.svc.createGuest(w.admin, { firstName: 'Zoe', lastName: 'Dummyton', grade: 8, gender: 'female', phone: null });
    const gr = await w.svc.addRider(w.admin, { guestId: g.id, newAddress: { label: 'Home', address: '5 Test St, Testville', placeId: 'fake:g' } });
    expect(gr.runVehicleId).toBeNull();
  });
  it('busPatch already seated them on a running bus: carry-over is skipped, they stay on the bus (pinned)', async () => {
    const w = await cw();
    await w.ride(LAST_FRI, 's2', await w.fleetOf(w.a)); // last rode Frogs Van
    const v = await w.svc.saveVehicle(w.admin, { name: 'Charter', seats: 10, kind: 'bus', endsAt: 'address', endsAddress: '9 Hall St, Testville', endsPlaceId: 'fake:hall' });
    const busRv = (await w.svc.getRun(w.admin)).vehicles.find((x) => x.vehicleId === v.id)!;
    await w.bus.saveAddress({ id: 'a-bus', studentId: 's2', guestId: null, label: 'Bus drop off', address: '9 Hall St, Testville', placeId: 'fake:hall',
      lastUsedAt: '2026-10-05T00:00:00.000Z', createdAt: '2026-10-05T00:00:00.000Z', vehicleId: v.id });
    const r = await w.svc.addRider(w.admin, { studentId: 's2', addressId: 'a-bus' });
    expect(r).toMatchObject({ runVehicleId: busRv.id, pinned: true });
    expect(r.runVehicleId).not.toBe(w.a);
  });
  it('consent missing: still placed', async () => {
    const w = await cw();
    await w.ride(LAST_FRI, 's2', await w.fleetOf(w.a));
    const r = await w.add('s2');
    expect(r.runVehicleId).toBe(w.a);
    expect(r.consent.current).toBe(false);
  });
  it('already riding elsewhere: untouched; revived from notRiding: carried over', async () => {
    const w = await cw();
    const other = await w.car('Other Van', 8, ['L3', 'L4']);
    await w.ride(LAST_FRI, 's2', await w.fleetOf(w.a));
    const first = await w.add('s2'); // carried into Frogs Van
    await w.svc.moveRider(w.admin, first.id, { runVehicleId: other });
    expect((await w.add('s2')).runVehicleId).toBe(other); // re-added: untouched
    await w.svc.removeRider(w.admin, first.id);
    expect((await w.add('s2'))).toMatchObject({ id: first.id, runVehicleId: w.a, pinned: false });
  });
  it('a later own-car ride does not change the carry-over car; the last fleet car deleted: Needs a car, no throw', async () => {
    const w = await cw();
    await w.ride(LAST_FRI, 's2', await w.fleetOf(w.a));
    await w.ride('2026-10-03', 's2', null); // newer, own car (Saturday log)
    expect((await w.add('s2')).runVehicleId).toBe(w.a);
    const w2 = await cw();
    await w2.ride(LAST_FRI, 's2', 'V-deleted');
    expect((await w2.add('s2')).runVehicleId).toBeNull();
  });
});

describe('S2 POST /bus/lift: address, carry-over, undo', () => {
  const LAST_FRI = '2026-10-02', T = '2026-01-01T00:00:00.000Z';
  async function lw() {
    const w = await world();
    const a = await w.car('Frogs Van', 8, ['L1', 'L2']);
    const fleet = (await w.svc.getRun(w.admin)).vehicles.find((v) => v.id === a)!.vehicleId!;
    const ride = async (sid: string) => {
      const { run } = await w.bus.insertRunIfAbsent({ id: generateId(), serviceDate: LAST_FRI, version: 0, availablePoolLeaderIds: [], lockBy: null,
        lockUntil: null, lastChangeBy: null, lastChangeAt: null, undoSnapshot: null, undoUntil: null, createdAt: T });
      const rv = (await w.bus.listRunVehicles(run.id))[0] ?? await w.bus.saveRunVehicle({ id: generateId(), runId: run.id, vehicleId: fleet, ownerLeaderId: null, name: 'Old', seats: 8,
        plate: null, running: true, leaderIds: ['L1'], endsAt: 'church', endsAddress: null, endsPlaceId: null, colourIndex: 0, locked: false, leaderSnap: [], kind: 'car' });
      await w.bus.saveRunRider({ id: generateId(), runId: run.id, studentId: sid, guestId: null, addressId: null, runVehicleId: rv.id, stopOrder: 1,
        pinned: false, addedBy: 'x', addedAt: T, snapName: 'Casey Sample', snapGrade: 9, snapGender: 'male', snapAddress: '', snapPlaceId: null,
        droppedAt: null, droppedBy: null, notRiding: false, noShow: false, note: null, wasGuest: false, droppedElsewhere: null });
    };
    /** Tonight's service mirror with these people checked in. */
    const services = async (personIds: string[], days = [TONIGHT, SERVER_DAY]) => w.link.replaceMirror('services', days.map((ymd, i) => ({ serviceTimeId: `st${i + 1}`, serviceId: `sv${i + 1}`, name: 'Youth',
      startsAt: `${ymd}T09:00:00.000Z`, ymd, rooms: [], checkedIn: personIds.map((personId) => ({ personId, roomId: 'r1' })) })) as never, { takenAt: '2026-10-09T08:00:00.000Z', consoleId: 'c1' });
    const addr = (id: string, studentId: string, label = 'Home') => w.bus.saveAddress({ id, studentId, guestId: null, label, address: `${id} Sample St, Testville`, placeId: `fake:${id}`,
      lastUsedAt: '2026-10-01T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' });
    return { ...w, a, ride, services, addr };
  }
  it('old body: ok + carry-over placed, with carName', async () => {
    const w = await lw();
    await w.ride('s2'); await w.pastRide(addDays(TONIGHT, -7), { studentId: 's2' });
    await w.addr('ad2', 's2');
    expect(await w.svc.lift(w.me, { personId: 'p2', lift: true })).toEqual({ ok: true, placed: 'car', carName: 'Frogs Van' });
    expect((await w.tonightRows('s2'))[0]).toMatchObject({ runVehicleId: w.a, pinned: false });
  });
  it('no fleet history: placed needs', async () => {
    const w = await lw();
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's2' });
    expect(await w.svc.lift(w.me, { personId: 'p2', lift: true })).toEqual({ ok: true, placed: 'needs' });
  });
  it('addressId: owned = used; another student address refused', async () => {
    const w = await lw();
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's2', id: generateId() });
    await w.addr('ad1a', 's1'); await w.addr('ad1b', 's1'); await w.addr('ad2', 's2');
    await w.svc.lift(w.me, { personId: 'p1', lift: true, addressId: 'ad1a' });
    expect((await w.tonightRows('s1'))[0]).toMatchObject({ addressId: 'ad1a', snapAddress: 'ad1a Sample St, Testville' });
    await expect(w.svc.lift(w.me, { personId: 'p2', lift: true, addressId: 'ad1b' })).rejects.toMatchObject({ statusCode: 404 });
    expect(await w.tonightRows('s2')).toEqual([]);
  });
  it('newAddress: saved as the student address and read back next week; both address forms refused; no place id refused', async () => {
    const w = await lw();
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.svc.lift(w.me, { personId: 'p1', lift: true, newAddress: { label: 'Home', address: '9 New St, Testville', placeId: 'ChIJreal1' } });
    expect((await w.tonightRows('s1'))[0]).toMatchObject({ snapAddress: '9 New St, Testville', snapPlaceId: 'ChIJreal1' });
    expect((await w.bus.listAddresses({ studentId: 's1' }))[0]).toMatchObject({ address: '9 New St, Testville', placeId: 'ChIJreal1' });
    await expect(w.svc.lift(w.me, { personId: 'p1', lift: true, newAddress: { label: '', address: '9 New St, Testville' } as never, addressId: 'x' }))
      .rejects.toMatchObject({ statusCode: 400 }); // both = refused
    await expect(w.svc.lift(w.me, { personId: 'p3', lift: true, newAddress: { label: '', address: '1 X St, Testville', placeId: null } }))
      .rejects.toMatchObject({ statusCode: 400 }); // no real place id (also: p3 is not checked in)
  });
  it('a bare new address (no place id) is refused for a checked-in student', async () => {
    const w = await lw();
    await w.services(['p3']);
    await expect(w.svc.lift(w.me, { personId: 'p3', lift: true, newAddress: { label: '', address: '1 X St, Testville', placeId: null } }))
      .rejects.toMatchObject({ statusCode: 400, message: 'Pick the address from the suggestions list' });
  });
  it('checked in tonight but never rode: accepted, placed needs; not checked in and no rides: 400', async () => {
    const w = await lw();
    await expect(w.svc.lift(w.me, { personId: 'p3', lift: true })).rejects.toMatchObject({ statusCode: 400, message: 'Check them in first' });
    await w.services(['p3']);
    expect(await w.svc.lift(w.me, { personId: 'p3', lift: true })).toEqual({ ok: true, placed: 'needs' });
  });
  it('checkin login + already-riding student who is not checked in: 400, no car name; checked in: sees the placement', async () => {
    const w = await lw();
    await w.ride('s2');
    await w.addr('ad2', 's2');
    await w.svc.lift(w.me, { personId: 'p2', lift: true, addressId: 'ad2' }); // a coordinator-side yes puts them in Frogs Van
    const door = { ...w.ctx('checkin', null), actor: { ...w.ctx('checkin').actor, leaderId: null } } as BusCtx;
    const out = await w.svc.lift(door, { personId: 'p2', lift: true }).catch((e) => e);
    expect(out).toMatchObject({ statusCode: 400, message: 'Check them in first' });
    expect(JSON.stringify(out)).not.toContain('Frogs Van');
    await w.services(['p2']);
    expect(await w.svc.lift(door, { personId: 'p2', lift: true })).toMatchObject({ ok: true, placed: 'car' });
  });
  it('M-2 checkin login: undo answers the same 400 whether the student rides (a lift by another login) or not', async () => {
    const w = await lw();
    await w.ride('s2'); await w.pastRide(addDays(TONIGHT, -7), { studentId: 's2' });
    await w.svc.lift(w.me, { personId: 'p2', lift: true });
    const door = { ...w.ctx('checkin', null), actor: { ...w.ctx('checkin').actor, leaderId: null } } as BusCtx;
    const riding = await w.svc.lift(door, { personId: 'p2', undo: true }).catch((e) => e);
    const absent = await w.svc.lift(door, { personId: 'p3', undo: true }).catch((e) => e);
    expect(riding).toMatchObject({ statusCode: 400, message: 'Nothing to undo' });
    expect(absent).toMatchObject({ statusCode: 400, message: 'Nothing to undo' });
    expect((await w.tonightRows('s2'))[0]).toMatchObject({ notRiding: false }); // and nothing was removed
  });
  it('M-7 a Change address on a student already riding saves the address for later and leaves the row alone', async () => {
    const w = await lw();
    await w.ride('s2'); await w.addr('ad2', 's2'); await w.pastRide(addDays(TONIGHT, -7), { studentId: 's2' });
    await w.svc.lift(w.me, { personId: 'p2', lift: true, addressId: 'ad2' });
    const [before] = await w.tonightRows('s2');
    await w.svc.lift(w.me, { personId: 'p2', lift: true, newAddress: { label: 'Nan', address: '9 Test Rd, Testville', placeId: 'fake:nan' } });
    expect((await w.bus.listAddresses({ studentId: 's2' })).map((a) => a.label)).toContain('Nan');
    expect((await w.tonightRows('s2'))[0]).toMatchObject({ id: before!.id, addressId: 'ad2' });
  });
  it('Y21: already riding with a different address answers kept and leaves the row alone', async () => {
    const w = await lw();
    await w.ride('s2'); await w.addr('ad2', 's2'); await w.addr('ad2b', 's2'); await w.pastRide(addDays(TONIGHT, -7), { studentId: 's2' });
    const said = (over: object) => w.svc.lift(w.me, { personId: 'p2', lift: true, ...over });
    expect(await said({ addressId: 'ad2' })).toEqual({ ok: true, placed: 'car', carName: 'Frogs Van' }); // a first add: no kept
    const before = await w.tonightRows('s2');
    expect(await said({ newAddress: { label: 'Nan', address: '9 Test Rd, Testville', placeId: 'fake:nan' } })).toEqual({ ok: true, placed: 'car', carName: 'Frogs Van', kept: true });
    expect(await said({ addressId: 'ad2b' })).toMatchObject({ kept: true });
    expect(await w.tonightRows('s2')).toEqual(before);
    expect((await w.bus.listAddresses({ studentId: 's2' })).map((a) => a.address)).toContain('9 Test Rd, Testville'); // saved for later weeks
    // the same address again: same id, same place, or same text; and no address at all
    for (const same of [{ addressId: 'ad2' }, { newAddress: { label: '', address: 'Ad2 Sample Street', placeId: 'fake:ad2' } },
      { newAddress: { label: '', address: 'ad2 Sample St, Testville', placeId: 'fake:other' } }, {}]) expect(await said(same)).not.toHaveProperty('kept');
    expect(await w.tonightRows('s2')).toEqual(before);
  });
  it('Y21: an address id that is not this student\'s says nothing about whose it is', async () => {
    const w = await lw();
    await w.ride('s2'); await w.addr('ad1', 's1'); await w.addr('ad2', 's2'); await w.pastRide(addDays(TONIGHT, -7), { studentId: 's2' });
    await w.svc.lift(w.me, { personId: 'p2', lift: true, addressId: 'ad2' });
    const [foreign, unknown] = [await w.svc.lift(w.me, { personId: 'p2', lift: true, addressId: 'ad1' }), await w.svc.lift(w.me, { personId: 'p2', lift: true, addressId: 'nope' })];
    expect(foreign).toEqual(unknown);
  });
  it('a pending check-in counts (accepted risk Q2)', async () => {
    const w = await lw();
    await w.link.insertAction({ id: generateId(), type: 'checkIn', payload: { personId: 'p4', serviceTimeId: 'st1' }, note: null, dedupeKey: 'k1',
      serviceDate: TONIGHT, studentId: null, personId: 'p4', createdBy: 'u1', leaderId: null, leaderName: 'x' } as never);
    await w.services([]);
    expect(await w.svc.lift(w.me, { personId: 'p4', lift: true })).toMatchObject({ ok: true });
  });
  it('gate is bus:lift: leader, quad and checkin may call it', async () => {
    const w = await lw();
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's2', id: generateId() });
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's3', id: generateId() });
    for (const [role, p] of [['leader', 'p1'], ['quad', 'p2'], ['checkin', 'p3']] as const) {
      const ctx = { ...w.ctx(role, null), actor: { ...w.ctx(role).actor, leaderId: role === 'leader' ? 'L3' : null } } as BusCtx;
      expect(await w.svc.lift(ctx, { personId: p, lift: true }), role).toMatchObject({ ok: true });
    }
  });
  it('undo: a car-placed lift by the same login is removed and the ask cleared; the pinned one, another login, and not-tonight are refused', async () => {
    const w = await lw();
    await w.ride('s2'); await w.pastRide(addDays(TONIGHT, -7), { studentId: 's2' });
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1', id: generateId() });
    await w.svc.lift(w.me, { personId: 'p2', lift: true });
    const run = (await w.svc.getRun(w.admin)).run;
    expect(await w.bus.listLiftAsks(run.id)).toEqual([{ studentId: 's2', needsLift: true }]);
    await expect(w.svc.lift(w.ctx('quad', 'L2'), { personId: 'p2', undo: true })).rejects.toMatchObject({ statusCode: 403 }); // another label
    await expect(w.svc.lift({ ...w.me, localNow: WED }, { personId: 'p2', undo: true })).rejects.toMatchObject({ statusCode: 400 });
    expect(await w.svc.lift(w.me, { personId: 'p2', undo: true })).toEqual({ ok: true });
    expect(await w.tonightRows('s2')).toMatchObject([{ notRiding: true, runVehicleId: null }]);
    expect(await w.bus.listLiftAsks(run.id)).toEqual([{ studentId: 's2', needsLift: false }]);
    await expect(w.svc.lift(w.me, { personId: 'p2', undo: true })).rejects.toMatchObject({ statusCode: 400 }); // nothing left
    // a hand move pins the row: no undo
    await w.svc.lift(w.me, { personId: 'p1', lift: true });
    const [row] = await w.tonightRows('s1');
    await w.svc.moveRider(w.admin, row!.id, { runVehicleId: w.a });
    await expect(w.svc.lift(w.me, { personId: 'p1', undo: true })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('S3 GET /bus/lift address read', () => {
  async function aw() {
    const w = await world();
    const services = (personIds: string[], days = [TONIGHT, SERVER_DAY]) => w.link.replaceMirror('services', days.map((ymd, i) => ({ serviceTimeId: `st${i + 1}`, serviceId: `sv${i + 1}`, name: 'Youth',
      startsAt: `${ymd}T09:00:00.000Z`, ymd, rooms: [], checkedIn: personIds.map((personId) => ({ personId, roomId: 'r1' })) })) as never, { takenAt: '2026-10-09T08:00:00.000Z', consoleId: 'c1' });
    const addr = (id: string, studentId: string, at: string, over: Record<string, unknown> = {}) => w.bus.saveAddress({ id, studentId, guestId: null, label: 'Home',
      address: `${id} Sample St, Testville`, placeId: `fake:${id}`, lastUsedAt: at, createdAt: at, ...over } as never);
    const door = { ...w.ctx('checkin', null), actor: { ...w.ctx('checkin').actor, leaderId: null } } as BusCtx;
    return { ...w, services, addr, door };
  }
  it('personId resolves to its student; the newest HOME address wins over a later bus drop-off', async () => {
    const w = await aw();
    await w.addr('old', 's1', '2026-09-01T00:00:00.000Z');
    await w.addr('new', 's1', '2026-10-01T00:00:00.000Z');
    await w.addr('bus', 's1', '2026-10-05T00:00:00.000Z', { label: 'Bus drop off', vehicleId: 'V1' });
    expect(await w.svc.liftAddress(w.me, { personId: 'p1' })).toEqual({ name: 'Jess Tranfake', grade: 9, gender: 'female',
      address: { id: 'new', label: 'Home', address: 'new Sample St, Testville', placeId: 'fake:new' }, checkedIn: false });
  });
  it('a student with no address, and a guest with none: address null', async () => {
    const w = await aw();
    expect((await w.svc.liftAddress(w.me, { personId: 'p2' })).address).toBeNull();
    const g = await w.svc.createGuest(w.admin, { firstName: 'Zoe', lastName: 'Dummyton', grade: 8, gender: 'female', phone: null });
    expect(await w.svc.liftAddress(w.me, { guestId: g.id })).toMatchObject({ name: 'Zoe Dummyton', grade: 8, gender: 'female', address: null, checkedIn: false });
  });
  it('checkin login: checked in (a pending check-in too) gets the address; not checked in, studentId and guestId forms: 403', async () => {
    const w = await aw();
    await w.addr('a1', 's1', '2026-10-01T00:00:00.000Z'); await w.addr('a2', 's2', '2026-10-01T00:00:00.000Z');
    await w.services(['p1']);
    expect(await w.svc.liftAddress(w.door, { personId: 'p1' })).toMatchObject({ address: { id: 'a1' }, checkedIn: true });
    await w.link.insertAction({ id: generateId(), type: 'checkIn', payload: { personId: 'p2', serviceTimeId: 'st1' }, note: null, dedupeKey: 'k2',
      serviceDate: TONIGHT, studentId: null, personId: 'p2', createdBy: 'u1', leaderId: null, leaderName: 'x' } as never);
    await w.link.insertAction({ id: generateId(), type: 'checkIn', payload: { personId: 'p2', serviceTimeId: 'st2' }, note: null, dedupeKey: 'k3',
      serviceDate: SERVER_DAY, studentId: null, personId: 'p2', createdBy: 'u1', leaderId: null, leaderName: 'x' } as never);
    expect(await w.svc.liftAddress(w.door, { personId: 'p2' })).toMatchObject({ address: { id: 'a2' }, checkedIn: true }); // pending: accepted risk
    await expect(w.svc.liftAddress(w.door, { personId: 'p3' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(w.svc.liftAddress(w.door, { personId: 'nobody' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(w.svc.liftAddress(w.door, { studentId: 's1' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(w.svc.liftAddress(w.door, { guestId: 'g1' })).rejects.toMatchObject({ statusCode: 403 });
  });
  it('M-4 checkin login: a check-in on the phone day alone does not count, the server service day does', async () => {
    const w = await aw();
    await w.addr('a1', 's1', '2026-10-01T00:00:00.000Z');
    await w.services(['p1'], [TONIGHT]); // the phone says TONIGHT; the server's day is SERVER_DAY
    await expect(w.svc.liftAddress(w.door, { personId: 'p1' })).rejects.toMatchObject({ statusCode: 403 });
    expect((await w.svc.liftAddress(w.me, { personId: 'p1' })).checkedIn).toBe(true); // other logins keep the phone's night
    await w.link.replaceMirror('services', [{ serviceTimeId: 'st9', serviceId: 'sv9', name: 'Youth', startsAt: `${SERVER_DAY}T09:00:00.000Z`, ymd: SERVER_DAY, rooms: [],
      checkedIn: [{ personId: 'p1', roomId: 'r1' }] }] as never, { takenAt: '2026-10-09T09:00:00.000Z', consoleId: 'c1' });
    expect(await w.svc.liftAddress(w.door, { personId: 'p1' })).toMatchObject({ checkedIn: true });
  });
  it('a quad login reads any student by studentId (PM-3), a leader only by person id; checkedIn reflects tonight', async () => {
    const w = await aw();
    await w.addr('a1', 's1', '2026-10-01T00:00:00.000Z');
    await w.services(['p1']);
    // Student leader (2026-12): a leader is lift-only like the door, so by studentId it is refused (by person id it works)
    const sl: BusCtx = { actor: { id: 'u-sl', role: 'leader', displayName: 'SL', grade: null, quad: null, leaderId: 'L3' } as unknown as Actor, asLeaderId: null, localNow: FRI_7PM };
    await expect(w.svc.liftAddress(sl, { studentId: 's1' })).rejects.toMatchObject({ statusCode: 403 });
    expect(await w.svc.liftAddress(sl, { personId: 'p1' })).toMatchObject({ address: { id: 'a1' }, checkedIn: true });
    const jr: BusCtx = { actor: { id: 'u-jr', role: 'quad', displayName: 'JR', grade: null, quad: null, leaderId: 'L3' } as unknown as Actor, asLeaderId: null, localNow: FRI_7PM };
    expect(await w.svc.liftAddress(jr, { studentId: 's1' })).toMatchObject({ address: { id: 'a1' }, checkedIn: true });
    expect((await w.svc.liftAddress(jr, { studentId: 's2' })).checkedIn).toBe(false);
    await expect(w.svc.liftAddress(jr, {})).rejects.toMatchObject({ statusCode: 400 });
    await expect(w.svc.liftAddress(jr, { studentId: 'nope' })).rejects.toMatchObject({ statusCode: 404 });
  });
  it('student leader (lift-only): reads a student checked in tonight (the request itself is the gate test above) and sees no more than the check-in login does', async () => {
    const w = await aw();
    await w.addr('a1', 's1', '2026-10-01T00:00:00.000Z');
    await w.services(['p1']);
    const sl: BusCtx = { actor: { id: 'u-sl', role: 'leader', displayName: 'SL', grade: null, quad: null, leaderId: 'L3' } as unknown as Actor, asLeaderId: null, localNow: FRI_7PM };
    const asLeader = await w.svc.liftAddress(sl, { personId: 'p1' });
    expect(asLeader).toEqual(await w.svc.liftAddress(w.door, { personId: 'p1' })); // same reply as the door
    expect(Object.keys(asLeader).sort()).toEqual(['address', 'checkedIn', 'gender', 'grade', 'name']);
    expect(Object.keys(asLeader.address!).sort()).toEqual(['address', 'id', 'label', 'placeId']); // no phone, no parent, no student id
    await expect(w.svc.liftAddress(sl, { personId: 'p2' })).rejects.toMatchObject({ statusCode: 403 });
  });
  it('the route: no id returns { personIds } (also for a checkin login); with an id it returns the address', async () => {
    const w = await aw();
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.addr('a1', 's1', '2026-10-01T00:00:00.000Z');
    const ctl = makeBusController({ bus: w.svc });
    const req = (ctx: Actor, query: Record<string, string>) => ({ ctx, query: { now: new Date().toISOString().slice(0, 16), ...query }, params: {}, body: undefined }) as never;
    // the request clock is "now", so a bus night is not guaranteed: only the shape is pinned here
    expect(await ctl.liftCandidates(req(w.door.actor, {}))).toHaveProperty('personIds');
    await w.services(['p1']);
    expect(await w.svc.liftCandidates(w.door)).toEqual({ personIds: ['p1'] }); // the check-in login may ask the old form
    await expect(ctl.liftCandidates(req(w.door.actor, { studentId: 's1' }))).rejects.toMatchObject({ statusCode: 403 });
  });
});
