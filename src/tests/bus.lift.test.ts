// L7 (round 2026-12) G2-5 / G2-10: the door's "Lift home tonight?" — candidates, the once-per-night claim, the yes.
import { describe, it, expect } from 'vitest';
import { busFixture, FRI_7PM } from './helpers/bus-fixtures';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { addDays } from '../services/bus-logic';
import { generateId } from '../utils/id';
import type { BusCtx } from '../services/bus.service';
import type { BusRunRider } from '../core/entities/bus';
import type { Actor } from '../core/entities/user';

const TONIGHT = '2026-10-09', WED = '2026-10-14T19:00';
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
    expect(await w.svc.lift(w.me, { personId: 'p1', lift: true })).toEqual({ ok: true });
    const [row, ...more] = await w.tonightRows('s1');
    expect(more).toEqual([]);
    expect(row).toMatchObject({ runVehicleId: null, addressId: 'a-new', notRiding: false });
    const run = (await w.svc.getRun(w.admin)).run;
    expect(await w.bus.listLiftAsks(run.id)).toEqual([{ studentId: 's1', needsLift: true }]); // no ask row first: still set (N2)
  });
  it('no saved address: placed bare', async () => {
    const w = await world();
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.svc.lift(w.me, { personId: 'p1' });
    await w.svc.lift(w.me, { personId: 'p1', lift: true });
    expect(await w.tonightRows('s1')).toMatchObject([{ runVehicleId: null, addressId: null, snapAddress: '' }]);
  });
  it('a "Bus drop off" newest address lands them on the running bus', async () => {
    const w = await world();
    const v = await w.svc.saveVehicle(w.admin, { name: 'Charter', seats: 10, kind: 'bus', endsAt: 'address', endsAddress: '9 Hall St, Testville', endsPlaceId: 'fake:hall' });
    const busRv = (await w.svc.getRun(w.admin)).vehicles.find((x) => x.vehicleId === v.id)!;
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.bus.saveAddress({ id: 'a-bus', studentId: 's1', guestId: null, label: 'Bus drop off', address: '9 Hall St, Testville', placeId: 'fake:hall',
      lastUsedAt: '2026-10-05T00:00:00.000Z', createdAt: '2026-10-05T00:00:00.000Z', vehicleId: v.id });
    await w.svc.lift(w.me, { personId: 'p1', lift: true });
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
    expect(await w.svc.lift(w.me, { personId: 'p1', lift: true })).toEqual({ ok: true });
    expect(await w.tonightRows('s1')).toMatchObject([{ runVehicleId: null, addressId: null, snapAddress: '' }]);
  });
  it('review-L7-T5 #2: a revived rider whose newest address is a running bus lands on the bus', async () => {
    const w = await world();
    const v = await w.svc.saveVehicle(w.admin, { name: 'Charter', seats: 10, kind: 'bus', endsAt: 'address', endsAddress: '9 Hall St, Testville', endsPlaceId: 'fake:hall' });
    const busRv = (await w.svc.getRun(w.admin)).vehicles.find((x) => x.vehicleId === v.id)!;
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    const r = await w.rider('s1');
    await w.svc.removeRider(w.admin, r.id);
    await w.bus.saveAddress({ id: 'a-bus', studentId: 's1', guestId: null, label: 'Bus drop off', address: '9 Hall St, Testville', placeId: 'fake:hall',
      lastUsedAt: '2099-01-01T00:00:00.000Z', createdAt: '2026-10-08T00:00:00.000Z', vehicleId: v.id }); // newer than the rider's home
    await w.svc.lift(w.me, { personId: 'p1', lift: true });
    expect(await w.tonightRows('s1')).toMatchObject([{ id: r.id, notRiding: false, runVehicleId: busRv.id }]);
  });
  it('not a candidate: 400; lock held: 409; a junior leader login may say yes', async () => {
    const w = await world();
    await expect(w.svc.lift(w.me, { personId: 'p3', lift: true })).rejects.toMatchObject({ statusCode: 400, message: 'Not on the lift list' });
    await expect(w.svc.lift({ ...w.me, localNow: WED }, { personId: 'p1', lift: true })).rejects.toMatchObject({ statusCode: 400 });
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's1' });
    await w.pastRide(addDays(TONIGHT, -7), { studentId: 's2', id: generateId() });
    const run = (await w.svc.getRun(w.admin)).run;
    await w.bus.tryLock(run.id, 'Someone#x', new Date().toISOString(), new Date(Date.now() + 60_000).toISOString());
    await expect(w.svc.lift(w.me, { personId: 'p1', lift: true })).rejects.toMatchObject({ statusCode: 409 });
    await w.bus.releaseLock(run.id, 'Someone#x');
    const jr: BusCtx = { actor: { id: 'u-jr', role: 'leader', displayName: 'JR', grade: null, quad: null, leaderId: 'L3' } as unknown as Actor,
      asLeaderId: null, localNow: FRI_7PM };
    expect(await w.svc.lift(jr, { personId: 'p2', lift: true })).toEqual({ ok: true });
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
    expect(await w.svc.lift(w.me, { personId: 'p1', lift: true })).toEqual({ ok: true });
    expect(await w.tonightRows('s1')).toMatchObject([{ id: row!.id, runVehicleId: van, addressId: 'a1', snapAddress: row!.snapAddress }]);
  });
  it('no response names a student', async () => {
    const w = await world();
    for (const s of ['s1', 's2', 's3', 's4']) await w.pastRide(addDays(TONIGHT, -7), { studentId: s, id: generateId() });
    const out = [await w.svc.liftCandidates(w.me), await w.svc.lift(w.me, { personId: 'p1' }), await w.svc.lift(w.me, { personId: 'p2', lift: true })];
    for (const n of NAMES) expect(JSON.stringify(out)).not.toContain(n);
  });
});
