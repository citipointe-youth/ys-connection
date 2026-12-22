import { describe, it, expect } from 'vitest';
import { busFixture } from './helpers/bus-fixtures';

// Past history (spec 2026-10-09-bus-past-history): "not riding" soft-remove, leaderSnap, wasGuest,
// GET /bus/history and the oversight/admin past-night edit.
const WK1 = '2026-10-09T19:00', WK2 = '2026-10-16T19:00', WK3 = '2026-10-23T19:00';

async function fixture() {
  const f = await busFixture();
  const at = (role: string, localNow: string, as: string | null = null) => ({ ...f.ctx(role, as), localNow });
  const add = (localNow: string, studentId: string) =>
    f.svc.addRider(at('admin', localNow), { studentId, newAddress: { label: 'Home', address: `${studentId} Test St, Testville`, placeId: `fake:${studentId}` } });
  return { ...f, at, add };
}

describe('not riding (soft remove)', () => {
  it('is hidden from every tonight read but kept for history; Generate ignores it', async () => {
    const f = await fixture();
    const rv = await f.car('Bus', 8, ['L1']);
    const a = await f.rider('s1'), b = await f.rider('s2');
    await f.svc.removeRider(f.admin, a.id);
    const v = await f.svc.getRun(f.admin);
    expect(v.riders.map((r) => r.id)).toEqual([b.id]);
    expect(v.pastRiders.map((p) => p.studentId)).toContain('s1'); // not on tonight → offered again
    const row = (await f.bus.getRunRider(a.id))!;
    expect(row).toMatchObject({ notRiding: true, runVehicleId: null, stopOrder: null, pinned: false });
    const g = await f.svc.generate(f.admin, { mode: 'all' });
    expect(g.placed).toBe(1);
    expect((await f.bus.getRunRider(a.id))!.runVehicleId).toBeNull();
    await expect(f.svc.moveRider(f.admin, a.id, { runVehicleId: rv })).rejects.toMatchObject({ statusCode: 404 });
    await expect(f.svc.removeRider(f.admin, a.id)).rejects.toMatchObject({ statusCode: 404 });
    // history (viewed a week later) still shows them, flagged
    const h = await f.svc.history(f.at('admin', WK2));
    expect(h.nights[0]).toMatchObject({ riders: 1, notRiding: 1 });
    expect(h.rides.find((r) => r.studentId === 's1')).toMatchObject({ notRiding: true, car: null });
  });

  it('removing from My car keeps the row as not riding', async () => {
    const f = await fixture();
    const rv = await f.car('Bus', 8, ['L1']);
    const a = await f.rider('s1');
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: rv });
    await f.svc.saveMyCarStops(f.ctx('admin', 'L1'), { riderIds: [], removeIds: [a.id] });
    expect((await f.svc.getRun(f.admin)).riders).toHaveLength(0);
    expect((await f.bus.getRunRider(a.id))!.notRiding).toBe(true);
  });

  it('re-adding someone revives their row with the new address (no second row)', async () => {
    const f = await fixture();
    const a = await f.rider('s1');
    await f.svc.removeRider(f.admin, a.id);
    const again = await f.svc.addRider(f.admin, { studentId: 's1', newAddress: { label: 'Dad', address: '9 New St, Newtown', placeId: 'fake:new' } });
    expect(again.id).toBe(a.id);
    const rows = (await f.bus.listRunRiders((await f.svc.getRun(f.admin)).run.id)).filter((r) => r.studentId === 's1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ notRiding: false, snapAddress: '9 New St, Newtown', runVehicleId: null });
    expect((await f.svc.getRun(f.admin)).riders.map((r) => r.id)).toEqual([a.id]);
  });

  it('Y5: an unlinked guest with no other run rows is kept too, off the list and out of the pending new people', async () => {
    const f = await fixture();
    const g = await f.svc.createGuest(f.admin, { firstName: 'Harper', lastName: 'Ng', grade: 8, gender: 'female', phone: null });
    const r = await f.svc.addRider(f.admin, { guestId: g.id, newAddress: { address: '3 C St, Wynnum', placeId: 'fake:3-c-st' } });
    await f.svc.removeRider(f.admin, r.id);
    expect(await f.bus.getGuest(g.id)).not.toBeNull();
    expect(await f.bus.getRunRider(r.id)).toMatchObject({ guestId: g.id, notRiding: true });
    expect((await f.svc.getRun(f.admin)).riders).toEqual([]);
    expect(await f.svc.pendingGuests(f.admin)).toEqual([]);
  });
  it('a guest who rode another night is only soft-removed', async () => {
    const f = await fixture();
    const g = await f.svc.createGuest(f.admin, { firstName: 'Harper', lastName: 'Ng', grade: 8, gender: 'female', phone: null });
    await f.svc.addRider(f.at('admin', WK1), { guestId: g.id, newAddress: { address: '3 C St, Wynnum', placeId: 'fake:3-c-st' } });
    const wk2 = await f.svc.addRider(f.at('admin', WK2), { guestId: g.id, addressId: (await f.bus.listAddresses({ guestId: g.id }))[0]!.id });
    await f.svc.removeRider(f.at('admin', WK2), wk2.id);
    expect(await f.bus.getGuest(g.id)).not.toBeNull();
    expect((await f.bus.getRunRider(wk2.id))!.notRiding).toBe(true);
  });
});

describe('Y5: take off tonight, and put back', () => {
  const row = async (f: Awaited<ReturnType<typeof fixture>>, id: string) => (await f.bus.getRunRider(id))!;
  async function walkIn(f: Awaited<ReturnType<typeof fixture>>) {
    const g = await f.svc.createGuest(f.admin, { firstName: 'Harper', lastName: 'Sample', grade: 8, gender: 'female', phone: null });
    return { g, r: await f.svc.addRider(f.admin, { guestId: g.id, newAddress: { address: '3 C St, Wynnum', placeId: 'fake:3-c-st' } }) };
  }
  /** One student in a charter bus, taken off again. */
  async function offTheBus(home: boolean) {
    const f = await fixture();
    const v = await f.svc.saveVehicle(f.admin, { name: 'Sample Bus', seats: 20, kind: 'bus', endsAt: 'address', endsAddress: '9 Depot Rd, Testville', endsPlaceId: 'fake:depot' });
    const rv = (await f.svc.getRun(f.admin)).vehicles.find((x) => x.vehicleId === v.id)!.id;
    const a = await f.rider('s1');
    if (!home) for (const x of await f.bus.listAddresses({ studentId: 's1' })) await f.bus.deleteAddress(x.id);
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: rv });
    const seated = await row(f, a.id);
    expect(seated).toMatchObject({ runVehicleId: rv, snapPlaceId: 'fake:depot' });
    await f.svc.removeRider(f.admin, a.id);
    return { f, rv, a, seated };
  }

  it('Y5: a first-time walk-in taken off is kept, and restore brings back the address and the car', async () => {
    const f = await fixture();
    const rv = await f.car('Van', 8, ['L2']);
    const { g, r } = await walkIn(f);
    await f.svc.moveRider(f.admin, r.id, { runVehicleId: rv });
    await f.svc.removeRider(f.admin, r.id);
    expect(await f.bus.getGuest(g.id)).not.toBeNull();
    expect(await row(f, r.id)).toMatchObject({ notRiding: true, runVehicleId: null });
    await f.svc.moveRider(f.admin, r.id, { runVehicleId: rv, restore: true });
    expect(await row(f, r.id)).toMatchObject({ notRiding: false, runVehicleId: rv, snapAddress: '3 C St, Wynnum', snapPlaceId: 'fake:3-c-st' });
  });
  it('restore to a full car, a car that is off, an unknown car, or null goes to Needs a car, unpinned, and succeeds', async () => {
    const f = await fixture();
    const full = await f.car('Full', 2, ['L1']), off = await f.car('Off', 8, ['L2']);
    const a = await f.rider('s1'), b = await f.rider('s2');
    await f.svc.moveRider(f.admin, b.id, { runVehicleId: full });
    await f.svc.updateRunVehicle(f.admin, off, { running: false });
    for (const to of [full, off, 'gone', null]) {
      await f.svc.removeRider(f.admin, a.id);
      const out = await f.svc.moveRider(f.admin, a.id, { runVehicleId: to, restore: true });
      expect(out).toMatchObject({ id: a.id, runVehicleId: null, reordered: true });
      expect(await row(f, a.id)).toMatchObject({ notRiding: false, runVehicleId: null, stopOrder: null, pinned: false, snapPlaceId: 'fake:s1' });
    }
  });
  it('pendingGuests reads only the nights an open walk-in can be on, never years of riders', async () => {
    const f = await fixture();
    await walkIn(f);
    const old = (await f.bus.listRuns())[0]!;
    await f.bus.insertRunIfAbsent({ ...old, id: 'old-run', serviceDate: '2024-02-02', createdAt: '2024-02-01T00:00:00.000Z' });
    const read: string[][] = [], real = f.bus.listRunRidersOf.bind(f.bus);
    f.bus.listRunRidersOf = async (ids) => { read.push(ids); return real(ids); };
    await f.svc.pendingGuests(f.admin);
    expect(read).toEqual([[old.id]]);
  });
  it('restore twice changes nothing the second time', async () => {
    const f = await fixture();
    const c1 = await f.car('Van A', 8, ['L1']), c2 = await f.car('Van B', 8, ['L2']);
    const a = await f.rider('s1'), b = await f.rider('s2');
    for (const r of [a, b]) await f.svc.moveRider(f.admin, r.id, { runVehicleId: c1 });
    await f.svc.removeRider(f.admin, a.id);
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: c1, restore: true });
    const run = (await f.svc.getRun(f.admin)).run, before = await f.bus.listRunRiders(run.id);
    for (const to of [c1, c2, null]) expect(await f.svc.moveRider(f.admin, a.id, { runVehicleId: to, restore: true })).toMatchObject({ id: a.id, runVehicleId: c1 });
    expect(await f.bus.listRunRiders(run.id)).toEqual(before);
    expect((await f.svc.getRun(f.admin)).run.version).toBe(run.version);
  });
  it('without restore a taken-off row is 404, unpin included', async () => {
    const f = await fixture();
    const rv = await f.car('Van', 8, ['L1']), a = await f.rider('s1');
    await f.svc.removeRider(f.admin, a.id);
    for (const body of [{ runVehicleId: rv }, { runVehicleId: null }, { unpin: true }, { runVehicleId: rv, restore: false }])
      await expect(f.svc.moveRider(f.admin, a.id, body)).rejects.toMatchObject({ statusCode: 404 });
    expect((await row(f, a.id)).notRiding).toBe(true);
  });
  it('a student already home is refused: Already marked home', async () => {
    const f = await fixture();
    const rv = await f.car('Van', 8, ['L1']), a = await f.rider('s1');
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: rv });
    await f.svc.setDropped(f.admin, a.id, { dropped: true });
    const before = await row(f, a.id);
    await expect(f.svc.removeRider(f.admin, a.id)).rejects.toMatchObject({ statusCode: 400, message: 'Already marked home' });
    expect(await row(f, a.id)).toEqual(before);
  });
  it('a walk-in whose only rows are not riding is not in pendingGuests; one with no row still is; restored, they are back', async () => {
    const f = await fixture();
    const { g, r } = await walkIn(f);
    const bare = await f.svc.createGuest(f.admin, { firstName: 'Casey', lastName: 'Dummyton', grade: 9, gender: 'male', phone: null });
    const ids = async () => (await f.svc.pendingGuests(f.admin)).map((p) => p.id).sort();
    expect(await ids()).toEqual([g.id, bare.id].sort());
    await f.svc.removeRider(f.admin, r.id);
    expect(await ids()).toEqual([bare.id]);
    expect((await f.svc.getRun(f.admin)).pendingNewPeople).toBe(1);
    await f.svc.moveRider(f.admin, r.id, { runVehicleId: null, restore: true });
    expect(await ids()).toEqual([g.id, bare.id].sort());
  });
  it('off the charter bus and back: the same bus and drop-off', async () => {
    const { f, rv, a, seated } = await offTheBus(true);
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: rv, restore: true });
    expect(await row(f, a.id)).toMatchObject({ notRiding: false, runVehicleId: rv, addressId: seated.addressId, snapAddress: seated.snapAddress, snapPlaceId: 'fake:depot' });
  });
  it('the charter bus is off by then: Needs a car at the home address, or no address when there is none', async () => {
    for (const home of [true, false]) {
      const { f, rv, a } = await offTheBus(home);
      await f.svc.updateRunVehicle(f.admin, rv, { running: false });
      await f.svc.moveRider(f.admin, a.id, { runVehicleId: rv, restore: true });
      expect(await row(f, a.id)).toMatchObject({ notRiding: false, runVehicleId: null, pinned: false,
        snapAddress: home ? 's1 Test St, Testville' : '', snapPlaceId: home ? 'fake:s1' : null });
    }
  });
});

describe('leaderSnap + wasGuest', () => {
  it('who drove survives the leader being deleted', async () => {
    const f = await fixture();
    await f.car('Bus', 8, ['L1', 'L2']);
    await f.rider('s1');
    const rvs = await f.bus.listRunVehicles((await f.svc.getRun(f.admin)).run.id);
    expect(rvs[0]!.leaderSnap.map((l) => l.name).sort()).toEqual(['Sarah', 'Tom']);
    await f.leaders.delete('L1');
    const h = await f.svc.history(f.at('admin', WK2));
    expect(h.nights[0]!.leaders.sort()).toEqual(['Sarah', 'Tom']);
    expect(h.rides[0]!.leaders).toBeDefined();
  });

  it('a guest linked to a student shows as that student on their past rides', async () => {
    const f = await fixture();
    const g = await f.svc.createGuest(f.admin, { firstName: 'Riley', lastName: 'Kimfake', grade: 10, gender: 'male', phone: null });
    await f.svc.addRider(f.admin, { guestId: g.id, newAddress: { address: '3 C St, Wynnum', placeId: 'fake:3-c-st' } });
    await f.svc.linkGuest(f.admin, g.id, { studentId: 's3' });
    const h = await f.svc.history(f.at('admin', WK2));
    expect(h.rides[0]).toMatchObject({ studentId: 's3', guestId: null, kind: 'student' });
  });
});

describe('history', () => {
  it('returns nights (strictly before tonight) with counts, firstTime over ALL history, and rides', async () => {
    const f = await fixture();
    const rv = await f.car('Bus', 8, ['L1']);
    const a = await f.rider('s1'), b = await f.rider('s2'), c = await f.rider('s3');
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: rv });
    await f.svc.moveRider(f.admin, b.id, { runVehicleId: rv });
    await f.svc.setDropped(f.admin, a.id, { dropped: true });
    await f.svc.removeRider(f.admin, c.id);
    await f.add(WK2, 's1'); await f.add(WK2, 's4'); // week 2: s1 returns, s4 is new

    const h = await f.svc.history(f.at('admin', WK3), '2026-10-12'); // window starts after week 1
    expect(h.canEdit).toBe(true);
    expect(h.nights.map((n) => n.date)).toEqual(['2026-10-16']); // wk1 is before `from`
    expect(h.nights[0]).toMatchObject({ riders: 2, placed: 0, unassigned: 2, firstTime: 1, notRiding: 0, guests: 0, edits: [] });

    const all = await f.svc.history(f.at('admin', WK3));
    expect(all.nights.map((n) => n.date)).toEqual(['2026-10-16', '2026-10-09']); // newest first
    const w1 = all.nights[1]!;
    expect(w1).toMatchObject({ riders: 2, placed: 2, unassigned: 0, dropped: 1, notRiding: 1, noShow: 0, cars: 1, seats: 8, leaders: ['Tom'], firstTime: 2 });
    const ride = all.rides.find((r) => r.runId === w1.id && r.studentId === 's1')!;
    expect(ride).toMatchObject({ kind: 'student', name: 'Jess Tranfake', car: 'Bus', leaders: ['Tom'], stop: 1,
      address: 's1 Test St, Testville', suburb: 'Testville', notRiding: false, noShow: false, note: null });
    expect(ride.droppedAt).not.toBeNull();
    expect(all.rides.filter((r) => r.runId === w1.id)).toHaveLength(3); // incl. the not-riding row
  });

  // Y3-4: Past nights are oversight and admin only on the server too (the SPA already hid them from coordinators).
  async function pastNightWorld() {
    const f = await fixture();
    const rv = await f.car('Bus', 8, ['L1']);
    await f.svc.moveRider(f.admin, (await f.rider('s1')).id, { runVehicleId: rv });
    const cur = (await f.settings.getSettings()).ministryConfig;
    await f.settings.updateSettings({ ministryConfig: { ...cur, busMinistry: { ...cur.busMinistry, coordinatorLeaderIds: ['L2'] } } });
    const runId = (await f.svc.history(f.at('admin', WK2))).nights[0]!.id;
    return { f, runId };
  }
  it('is for oversight and admin only: quad, grade and a self-identified coordinator get 403', async () => {
    const { f } = await pastNightWorld();
    await expect(f.svc.history(f.at('quad', WK2))).rejects.toMatchObject({ statusCode: 403 });
    await expect(f.svc.history(f.at('quad', WK2))).rejects.toMatchObject({ statusCode: 403 });
    await expect(f.svc.history(f.at('quad', WK2, 'L2'))).rejects.toMatchObject({ statusCode: 403 });
    expect((await f.svc.history(f.at('oversight', WK2))).canEdit).toBe(true);
    const adm = await f.svc.history(f.at('admin', WK2));
    expect(adm.nights[0]!.edits).toBeDefined();
    await expect(f.svc.history(f.at('admin', WK2), 'yesterday')).rejects.toMatchObject({ statusCode: 400 });
  });
  it('pastRunMap: the same four', async () => {
    const { f, runId } = await pastNightWorld();
    await expect(f.svc.pastRunMap(f.at('quad', WK2), runId)).rejects.toMatchObject({ statusCode: 403 });
    await expect(f.svc.pastRunMap(f.at('quad', WK2, 'L2'), runId)).rejects.toMatchObject({ statusCode: 403 });
    await expect(f.svc.pastRunMap(f.at('oversight', WK2), runId)).resolves.toBeTruthy();
    await expect(f.svc.pastRunMap(f.at('admin', WK2), runId)).resolves.toBeTruthy();
  });
});

describe('editPastRider', () => {
  it('moves a rider, logs one edit row, bumps the run', async () => {
    const f = await fixture();
    const rv = await f.car('Bus', 8, ['L1']);
    const a = await f.rider('s1');
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: rv });
    const runId = (await f.svc.getRun(f.admin)).run.id;
    const v0 = (await f.bus.getRun(runId))!.version;
    const dropped = '2026-10-09T11:41:00.000Z'; // 9:41 pm Brisbane
    await f.svc.editPastRider(f.at('admin', WK2), runId, a.id, { runVehicleId: null, droppedAt: dropped, noShow: true, note: 'Mum collected', reason: 'logged late' });
    expect(await f.bus.getRunRider(a.id)).toMatchObject({ runVehicleId: null, stopOrder: null, droppedAt: dropped, noShow: true, note: 'Mum collected' });
    expect((await f.bus.getRun(runId))!.version).toBeGreaterThan(v0);
    const night = (await f.svc.history(f.at('admin', WK2))).nights[0]!;
    expect(night.edits).toHaveLength(1);
    expect(night.edits![0]!.detail).toBe('Jess Tranfake: car Bus → Unassigned; dropped none → 9:41 pm; no-show: no → yes; note edited (logged late)');
    expect(night.edits![0]!.by).toBe('ADMIN');
    // an unchanged resubmit logs nothing
    await f.svc.editPastRider(f.at('admin', WK2), runId, a.id, { noShow: true });
    expect((await f.svc.history(f.at('admin', WK2))).nights[0]!.edits).toHaveLength(1);
  });

  it('is oversight/admin only, past nights only, and the car must belong to that night', async () => {
    const f = await fixture();
    const rv = await f.car('Bus', 8, ['L1']);
    const a = await f.rider('s1');
    const runId = (await f.svc.getRun(f.admin)).run.id;
    const past = f.at('admin', WK2);
    await expect(f.svc.editPastRider(f.at('quad', WK2), runId, a.id, { noShow: true })).rejects.toMatchObject({ statusCode: 403 });
    await expect(f.svc.editPastRider(f.at('admin', WK1), runId, a.id, { noShow: true })).rejects.toMatchObject({ statusCode: 400 }); // tonight
    const next = (await f.svc.getRun(past)).run.id; // week-2 run, viewed from week 1 = a future night
    const nextRider = await f.svc.addRider(past, { studentId: 's2', newAddress: { address: '2 Test St, Testville', placeId: 'fake:s2' } });
    await expect(f.svc.editPastRider(f.at('admin', WK1), next, nextRider.id, { noShow: true })).rejects.toMatchObject({ statusCode: 400 });
    await expect(f.svc.editPastRider(past, runId, a.id, { runVehicleId: 'nope' })).rejects.toMatchObject({ statusCode: 404 });
    await expect(f.svc.editPastRider(past, runId, a.id, { note: 'x'.repeat(301) })).rejects.toMatchObject({ statusCode: 400 });
    await expect(f.svc.editPastRider(past, runId, 'missing', { noShow: true })).rejects.toMatchObject({ statusCode: 404 });
    await f.svc.editPastRider(past, runId, a.id, { runVehicleId: rv }); // valid car of that night
    expect((await f.bus.getRunRider(a.id))!.runVehicleId).toBe(rv);
  });

  it('can mark someone not riding on a past night (leaves their car)', async () => {
    const f = await fixture();
    const rv = await f.car('Bus', 8, ['L1']);
    const a = await f.rider('s1');
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: rv });
    const runId = (await f.svc.getRun(f.admin)).run.id;
    await f.svc.editPastRider(f.at('admin', WK2), runId, a.id, { notRiding: true });
    expect(await f.bus.getRunRider(a.id)).toMatchObject({ notRiding: true, runVehicleId: null });
    expect((await f.svc.history(f.at('admin', WK2))).nights[0]).toMatchObject({ riders: 0, notRiding: 1 });
  });
});

describe('trip logging (BUS-1)', () => {
  it('history nights carry a trip flag (weekday is not the service day)', async () => {
    const f = await fixture();
    await f.add(WK1, 's1'); // Fri 09 bus night
    await f.svc.saveOwnCar({ ...f.at('admin', '2026-10-14T19:00', 'L1'), tripDate: '2026-10-14' },
      { car: { name: "Tom's car", seats: 5, endsAt: 'last_drop' }, riderIds: [], newRiders: [{ studentId: 's2' }] });
    const h = await f.svc.history(f.at('admin', '2026-10-17T19:00'));
    const flags = h.nights.map((n) => [n.date, n.trip]);
    expect(flags).toContainEqual(['2026-10-14', true]);
    expect(flags).toContainEqual(['2026-10-09', false]);
  });
  it('review (known minor 2): removing a midweek trip also drops its "not riding" rows, so Past has no empty date', async () => {
    const f = await fixture();
    const wed = { ...f.at('admin', '2026-10-14T19:00', 'L1'), tripDate: '2026-10-14' };
    await f.svc.saveOwnCar(wed, { car: { name: "Tom's car", seats: 5, endsAt: 'last_drop' }, riderIds: [], newRiders: [{ studentId: 's1' }, { studentId: 's2' }] });
    const stops = (await f.svc.myCar(wed)).stops, s1 = stops.find((x) => x.name === 'Jess Tranfake')!;
    await f.svc.saveMyCarStops(wed, { riderIds: stops.filter((x) => x.id !== s1.id).map((x) => x.id), removeIds: [s1.id] });
    expect((await f.svc.history(f.at('admin', '2026-10-17T19:00'))).nights.find((n) => n.date === '2026-10-14')).toMatchObject({ notRiding: 1 });
    await f.svc.removeOwnCar(wed);
    expect((await f.svc.history(f.at('admin', '2026-10-17T19:00'))).nights.map((n) => n.date)).not.toContain('2026-10-14');
  });
  it('review B: a trip on a past bus night never takes a rider out of the car they rode in (named back, not moved)', async () => {
    const f = await fixture();
    const van = await f.car('Van', 5, ['L1']);
    const a = await f.rider('s1');
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: van });
    const own = await f.svc.saveOwnCar({ ...f.at('admin', '2026-10-14T19:00', 'L2'), tripDate: '2026-10-09' },
      { car: { name: "Sarah's car", seats: 5, endsAt: 'last_drop' }, riderIds: [], newRiders: [{ studentId: 's1' }, { studentId: 's2' }] });
    expect(own.skipped).toEqual([{ name: 'Jess Tranfake', car: 'Van' }]);
    expect((await f.bus.getRunRider(a.id))!.runVehicleId).toBe(van);
    const riders = await f.bus.listRunRiders((await f.bus.getRunRider(a.id))!.runId);
    expect(riders.find((r) => r.studentId === 's2')!.runVehicleId).toBe(own.id);
  });
  it('review B: the draft never pre-ticks a rider already in another car, and saving them anyway skips them', async () => {
    const f = await fixture();
    const van = await f.car('Van', 5, ['L1']);
    const a = await f.rider('s1'), b = await f.rider('s2');
    const me = f.ctx('admin', 'L2');
    await f.svc.saveOwnCar(me, { car: { name: "Sarah's car", seats: 5, endsAt: 'last_drop' }, riderIds: [a.id, b.id] });
    await f.svc.removeOwnCar(me);
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: van });
    expect((await f.svc.myCar(me)).ownCarDraft!.riderIds).toEqual([b.id]);
    const own = await f.svc.saveOwnCar(me, { car: { name: "Sarah's car", seats: 5, endsAt: 'last_drop' }, riderIds: [a.id, b.id] });
    expect(own.skipped).toEqual([{ name: 'Jess Tranfake', car: 'Van' }]);
    expect((await f.bus.getRunRider(a.id))!.runVehicleId).toBe(van);
    expect((await f.bus.getRunRider(b.id))!.runVehicleId).toBe(own.id);
    // re-saving keeps the car's own riders (they are not "in another car")
    expect((await f.svc.saveOwnCar(me, { car: { name: "Sarah's car", seats: 5, endsAt: 'last_drop' }, riderIds: [b.id] })).skipped).toEqual([]);
  });
  it('review leftover: a new trip whose riders are ALL elsewhere saves no empty car, just names them', async () => {
    const f = await fixture();
    const van = await f.car('Van', 5, ['L1']);
    const a = await f.rider('s1');
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: van });
    const me = f.ctx('admin', 'L2');
    const before = (await f.bus.listRunVehicles((await f.bus.getRunRider(a.id))!.runId)).length;
    await expect(f.svc.saveOwnCar(me, { car: { name: "Sarah's car", seats: 5, endsAt: 'last_drop' }, riderIds: [a.id] }))
      .rejects.toThrow('Not saved. Jess Tranfake: already in Van — move them in Assign');
    expect((await f.bus.listRunVehicles((await f.bus.getRunRider(a.id))!.runId)).length).toBe(before);
    expect((await f.bus.getRunRider(a.id))!.runVehicleId).toBe(van);
  });
  it('review leftover: an existing trip still saves car details when every picked rider is elsewhere', async () => {
    const f = await fixture();
    const van = await f.car('Van', 5, ['L1']);
    const a = await f.rider('s1');
    const me = f.ctx('admin', 'L2');
    const first = await f.svc.saveOwnCar(me, { car: { name: "Sarah's car", seats: 5, endsAt: 'last_drop' }, riderIds: [] });
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: van });
    const own = await f.svc.saveOwnCar(me, { car: { name: "Sarah's van", seats: 7, endsAt: 'last_drop' }, riderIds: [a.id] });
    expect(own.id).toBe(first.id);
    expect(own).toMatchObject({ name: "Sarah's van", seats: 7 });
    expect(own.skipped).toEqual([{ name: 'Jess Tranfake', car: 'Van' }]);
  });
});

// L7 T7 (G2-9): who sees the car logs. Oversight/admin: every log in Past. A driver: their own cars in My past car logs.
describe('L7 T7: car logs in Past', () => {
  async function night() {
    const f = await fixture();
    const A = await f.car('Van A', 8, ['L1']), B = await f.car('Van B', 8, ['L2']);
    const a = await f.rider('s1'), b = await f.rider('s2');
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: A }); await f.svc.moveRider(f.admin, b.id, { runVehicleId: B });
    await f.svc.saveCarLog(f.at('quad', WK1, 'L1'), { note: 'Quiet', warnings: [{ kind: 'consent', riderId: a.id, note: 'Form coming' }] });
    await f.svc.setElsewhere(f.at('quad', WK1, 'L1'), a.id, { note: 'Corner shop' });
    return { ...f, A, B, a, b };
  }
  it('history().logs has the logged and the unlogged car; consent names from snapName; rides carry droppedElsewhere', async () => {
    const f = await night();
    const h = await f.svc.history(f.at('admin', WK2));
    const logA = h.logs.find((l) => l.runVehicleId === f.A)!, logB = h.logs.find((l) => l.runVehicleId === f.B)!;
    expect(logA).toMatchObject({ date: '2026-10-09', car: 'Van A', leaders: ['Tom'], loggedBy: 'Tom', savedBy: 'Tom', note: 'Quiet' });
    expect(logA.loggedAt).not.toBeNull();
    expect(logA.warnings).toContainEqual({ kind: 'consent', name: 'Jess Tranfake', note: 'Form coming' });
    expect(logA.warnings).toContainEqual({ kind: 'alone', name: null, note: null });
    expect(logB).toMatchObject({ car: 'Van B', loggedAt: null, loggedBy: null, savedAt: null, savedBy: null, note: '', warnings: [] });
    expect(h.rides.find((r) => r.riderId === f.a.id)!.droppedElsewhere).toBe('Corner shop');
    expect(h.rides.find((r) => r.riderId === f.b.id)!.droppedElsewhere).toBeNull();
  });
  it('a warning whose rider row is gone shows no name', async () => {
    const f = await night();
    await f.bus.saveCarLog(f.B, { loggedAt: '2026-10-09T09:00:00.000Z', loggedBy: 'Sarah', carLog: { note: '', riderIds: [],
      warnings: [{ kind: 'consent', riderId: 'gone', note: 'x' }], savedAt: '2026-10-09T09:00:00.000Z', savedBy: 'Sarah' } });
    const h = await f.svc.history(f.at('admin', WK2));
    expect(h.logs.find((l) => l.runVehicleId === f.B)!.warnings).toEqual([{ kind: 'consent', name: null, note: 'x' }]);
  });
  it('quad oversight gets every log (L7-3, provisional)', async () => {
    const f = await night();
    const base = f.at('oversight', WK2);
    const h = await f.svc.history({ ...base, actor: { ...base.actor, quad: 'g1012' } });
    expect(h.logs.map((l) => l.runVehicleId).sort()).toEqual([f.A, f.B].sort());
  });
});

describe('L7 T7: myLogs', () => {
  async function nights() {
    const f = await fixture();
    const A = await f.car('Van A', 8, ['L1', 'L2']);
    const a = await f.rider('s1'), b = await f.rider('s2'), c = await f.rider('s3');
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: A }); await f.svc.moveRider(f.admin, b.id, { runVehicleId: A });
    await f.svc.setDropped(f.at('quad', WK1, 'L1'), a.id, { dropped: true });
    await f.svc.setElsewhere(f.at('quad', WK1, 'L1'), b.id, { note: 'Corner shop' });
    await f.svc.saveCarLog(f.at('quad', WK1, 'L1'), { note: 'Wk1' });
    // Week 2 (built in the repo): L1's own car with a rider, and L4's car that names L1 only in leaderSnap (logged, no riders left).
    await f.svc.getRun(f.at('admin', WK2));
    const run2 = (await f.bus.listRuns()).find((r) => r.serviceDate === '2026-10-16')!;
    const base = { runId: run2.id, vehicleId: null, seats: 4, plate: null, running: true, endsAt: 'church' as const, endsAddress: null,
      endsPlaceId: null, colourIndex: 0, locked: false, kind: 'car' as const, loggedAt: null, loggedBy: null, carLog: null };
    await f.bus.saveRunVehicle({ ...base, id: 'rv-own', ownerLeaderId: 'L1', name: 'Own car', leaderIds: [], leaderSnap: [] });
    await f.bus.saveRunVehicle({ ...base, id: 'rv-snap', ownerLeaderId: 'L4', name: 'Snap car', leaderIds: [], leaderSnap: [{ id: 'L1', name: 'Tom', gender: 'male' }] });
    await f.bus.saveCarLog('rv-snap', { loggedAt: '2026-10-16T09:00:00.000Z', loggedBy: 'Ben', carLog: { note: '', riderIds: [], warnings: [],
      savedAt: '2026-10-16T09:00:00.000Z', savedBy: 'Ben' } });
    await f.bus.saveRunRider({ ...(await f.bus.getRunRider(c.id))!, runId: run2.id, runVehicleId: 'rv-own', stopOrder: 1 });
    return f;
  }
  it('owner, leaderIds member and leaderSnap-only all count; newest first; no address or mobile', async () => {
    const f = await nights();
    const out = await f.svc.myLogs(f.at('quad', WK3, 'L1'));
    expect(out.logs.map((l) => l.car).sort()).toEqual(['Own car', 'Snap car', 'Van A']);
    expect(out.logs.map((l) => l.date)).toEqual(['2026-10-16', '2026-10-16', '2026-10-09']);
    const wk1 = out.logs.find((l) => l.car === 'Van A')!;
    expect(wk1).toMatchObject({ trip: false, note: 'Wk1', loggedBy: 'Tom' });
    expect(wk1.riders.map((r) => [r.name, r.grade, !!r.droppedAt, r.droppedElsewhere]))
      .toEqual([['Jess Tranfake', 9, true, null], ['Sam Odefake', 8, false, 'Corner shop']]);
    for (const r of [...wk1.riders, ...out.logs.find((l) => l.car === 'Own car')!.riders])
      expect(Object.keys(r).sort()).toEqual(['droppedAt', 'droppedElsewhere', 'grade', 'name', 'since']);
  });
  it('tonight is not listed; another leader sees only their own; no "I am": nothing', async () => {
    const f = await nights();
    expect((await f.svc.myLogs(f.at('quad', WK2, 'L1'))).logs.map((l) => l.car)).toEqual(['Van A']); // 16 Oct is tonight
    expect((await f.svc.myLogs(f.at('quad', WK3, 'L2'))).logs.map((l) => l.car)).toEqual(['Van A']);
    expect((await f.svc.myLogs(f.at('quad', WK3, 'L4'))).logs.map((l) => l.car)).toEqual(['Snap car']); // owner
    expect((await f.svc.myLogs(f.at('quad', WK3, 'L3'))).logs).toEqual([]);
    expect((await f.svc.myLogs(f.at('quad', WK3))).logs).toEqual([]);
  });
});

// L7 fixer: the past log reads as it was saved (fable #7), survives the car being turned off (review-L7 #1),
// and "My past car logs" lists only days before today (review-L7 #4).
describe('L7 fixer: past car logs', () => {
  async function logged() {
    const f = await fixture();
    const A = await f.car('Van A', 8, ['L1']), B = await f.car('Van B', 8, ['L2']);
    const a = await f.rider('s1'), b = await f.rider('s2'), c = await f.rider('s3');
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: A }); await f.svc.moveRider(f.admin, b.id, { runVehicleId: A });
    await f.svc.moveRider(f.admin, c.id, { runVehicleId: B });
    await f.svc.saveCarLog(f.at('quad', WK1, 'L1'), { note: 'Wk1' });
    const runId = (await f.svc.getRun(f.admin)).run.id;
    return { ...f, A, B, a, b, c, runId };
  }
  it('a logged car turned off later keeps its log in Past and My past car logs', async () => {
    const f = await logged();
    // Y19: the service refuses this now; old nights can still hold such a car.
    await f.bus.saveRunVehicle({ ...(await f.bus.listRunVehicles(f.runId)).find((v) => v.id === f.A)!, running: false });
    for (const r of await f.bus.listRunRiders(f.runId)) if (r.runVehicleId === f.A) await f.bus.saveRunRider({ ...r, runVehicleId: null, stopOrder: null, pinned: false });
    const h = await f.svc.history(f.at('admin', WK2));
    expect(h.logs.find((l) => l.runVehicleId === f.A)).toMatchObject({ note: 'Wk1' });
    const mine = (await f.svc.myLogs(f.at('quad', WK2, 'L1'))).logs;
    expect(mine.map((l) => [l.car, l.riders.map((r) => [r.name, r.since])])).toEqual([['Van A', [['Jess Tranfake', 'moved'], ['Sam Odefake', 'moved']]]]);
  });
  it('the rider list is the one saved; a rider moved off or put on since is marked; the log carries its ids and colour', async () => {
    const f = await logged();
    await f.svc.editPastRider(f.at('admin', WK2), f.runId, f.b.id, { runVehicleId: null });
    await f.svc.editPastRider(f.at('admin', WK2), f.runId, f.c.id, { runVehicleId: f.A });
    const log = (await f.svc.myLogs(f.at('quad', WK2, 'L1'))).logs[0]!;
    expect(log.riders.map((r) => [r.name, r.since])).toEqual([['Jess Tranfake', null], ['Sam Odefake', 'moved'], ['Riley Kimfake', 'added']]);
    const past = (await f.svc.history(f.at('admin', WK2))).logs.find((l) => l.runVehicleId === f.A)!;
    expect(past.riderIds.sort()).toEqual([f.a.id, f.b.id].sort());
    expect(typeof past.colour).toBe('number');
  });
  it('a trip logged today is not a past log until tomorrow', async () => {
    const f = await fixture();
    const TUE = '2026-10-13T19:00';
    const trip = { ...f.at('quad', TUE, 'L1'), tripDate: '2026-10-13' };
    await f.svc.saveOwnCar(trip, { car: { name: 'Sample car', seats: 5, endsAt: 'church' }, riderIds: [], newRiders: [{ studentId: 's3' }] });
    await f.svc.saveCarLog(trip, { note: 'Trip' });
    expect((await f.svc.myLogs(f.at('quad', TUE, 'L1'))).logs).toEqual([]);
    expect((await f.svc.myLogs(f.at('quad', '2026-10-14T19:00', 'L1'))).logs.map((l) => l.note)).toEqual(['Trip']);
  });
});

describe('BB-16 history car rows carry logged', () => {
  it('a car with students and no log reads logged:false; saving a log flips it', async () => {
    const f = await fixture();
    const rv = await f.car('Van', 8, ['L1']);
    const a = await f.rider('s1');
    await f.svc.moveRider(f.admin, a.id, { runVehicleId: rv });
    expect((await f.svc.history(f.at('admin', WK2))).logs.map((l) => !!l.loggedAt)).toEqual([false]);
    await f.svc.saveCarLog(f.ctx('quad', 'L1'), {});
    expect((await f.svc.history(f.at('admin', WK2))).logs.map((l) => !!l.loggedAt)).toEqual([true]);
  });
});
