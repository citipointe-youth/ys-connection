import { describe, it, expect, vi } from 'vitest';
import { busFixture } from './helpers/bus-fixtures';
import { makeBusService, type BusCtx } from '../services/bus.service';
import { InMemoryBusRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemorySettingsRepository, InMemoryConnectionRepository } from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS, mergeMinistryConfig } from '../core/ministry-config';
import type { Actor } from '../core/entities/user';
import type { Student } from '../core/entities/student';
import type { Leader } from '../core/entities/leader';
import type { BusRunRider, BusGuest } from '../core/entities/bus';
import { actor, student, leader, FRI_7PM, setup, rawRiders } from './helpers/bus-setup';
import type { RoutingProvider } from '../services/routing/routing-provider';

describe('gate', () => {
  it('module off → MODULE_DISABLED for everyone', async () => {
    const { svc, ctx } = await setup({ moduleOn: false });
    await expect(svc.getRun(ctx('admin'))).rejects.toMatchObject({ code: 'MODULE_DISABLED' });
  });
});

describe('run lifecycle', () => {
  it('Saturday 00:40 still opens Friday', async () => {
    const { svc, ctx } = await setup();
    const v = await svc.getRun(ctx('admin', null, '2026-10-10T00:40'));
    expect(v.run.serviceDate).toBe('2026-10-09');
    expect(v.run.readOnly).toBe(false);
  });
  it('a new run copies last run vehicles (running + leaders), not tonight-only Ends at', async () => {
    const { svc, bus, ctx } = await setup();
    const now = '2026-10-01T00:00:00.000Z';
    await bus.saveVehicle({ id: 'v1', name: 'Big Bus', plate: null, seats: 12, prefGrades: [], endsAt: 'church', endsAddress: null, endsPlaceId: null, sort: 0, archived: false, createdAt: now, updatedAt: now });
    const first = await svc.getRun(ctx('admin', null, '2026-10-02T19:00'));
    const rv = first.vehicles[0]!;
    await bus.saveRunVehicle({ ...rv, leaderIds: ['L1'], endsAt: 'last_drop' });
    const next = await svc.getRun(ctx('admin', null, FRI_7PM));
    expect(next.vehicles[0]!.leaderIds).toEqual(['L1']);
    expect(next.vehicles[0]!.endsAt).toBe('church');
  });
});

describe('roster', () => {
  it('every login can add (PM-1)', async () => {
    const { svc, ctx } = await setup();
    const r = await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: 'Home', address: '24 Wynnum Rd, Carina QLD 4152, Australia' , placeId: 'fake:24-wynnum-rd-carina-qld-' } });
    expect(r.name).toBe('Jess Tranfake');
    await expect(svc.addRider(ctx('quad'), { studentId: 's2', newAddress: { address: '1 A St, Bulimba' , placeId: 'fake:1-a-st-bulimba' } })).resolves.toBeTruthy();
  });
  it('adding the same student twice updates instead of duplicating', async () => {
    const t = await setup(); const { svc, ctx } = t;
    await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: 'Home', address: '1 A St, Carina' , placeId: 'fake:1-a-st-carina' } });
    await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: "Dad's", address: '9 B St, Cannon Hill' , placeId: 'fake:9-b-st-cannon-hill' } });
    const v = await svc.getRun(ctx('admin'));
    expect(v.riders).toHaveLength(1);
    expect(v.riders[0]!.address).toBe(''); // PM-4: suburb only on the Board
    expect((await rawRiders(t))[0]!.address).toBe('9 B St, Cannon Hill');
  });
  it('search returns minimal fields and saved address labels, newest first', async () => {
    const { svc, ctx } = await setup();
    await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: 'Home', address: '1 A St, Carina QLD' , placeId: 'fake:1-a-st-carina' } }); // Y36: no state = a blank
    const hits = await svc.search(ctx('quad'), 'tran');
    expect(hits[0]).toMatchObject({ kind: 'student', id: 's1', name: 'Jess Tranfake', grade: 9, gender: 'female' });
    expect(hits[0]).toMatchObject({ suburb: 'Carina' });
    expect(Object.keys(hits[0]!)).not.toContain('addresses'); // PM-4
    expect(Object.keys(hits[0]!)).not.toContain('mobile');
  });
  it('every write bumps the version and records who', async () => {
    const { svc, ctx } = await setup();
    const before = (await svc.getVersion(ctx('admin'))).version;
    await svc.addRider(ctx('quad', 'L2'), { studentId: 's2', newAddress: { address: '1 A St, Bulimba' , placeId: 'fake:1-a-st-bulimba' } });
    const v = await svc.getRun(ctx('admin'));
    expect(v.run.version).toBe(before + 1);
    expect(v.run.lastChangeBy).toBe('Sarah');
  });
  it('riders from a finished night cannot be changed', async () => {
    const { svc, ctx } = await setup();
    const r = await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { address: '1 A St, Carina' , placeId: 'fake:1-a-st-carina' } });
    await expect(svc.removeRider(ctx('quad', null, '2026-10-12T10:00'), r.id)).rejects.toMatchObject({ statusCode: 404 });
  });
  it('two leaders adding the same student at once: the loser merges onto the winning row instead of a raw DB error', async () => {
    // Simulates the DB's unique (run_id, student_id)/(run_id, guest_id) index (migration 0011)
    // rejecting a NEW rider's insert with a Postgres unique-violation (code 23505) because
    // another request already inserted a row for the same student a moment earlier.
    class RacyBusRepository extends InMemoryBusRepository {
      private raced = false;
      override async saveRunRider(r: BusRunRider): Promise<BusRunRider> {
        if (!this.raced && r.studentId === 's1') {
          this.raced = true;
          // The "other leader"'s concurrent insert silently lands first.
          await super.saveRunRider({ ...r, id: 'r-other', snapAddress: 'First St, Carina' });
          throw Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' });
        }
        return super.saveRunRider(r);
      }
    }
    const bus = new RacyBusRepository();
    const students = new InMemoryStudentRepository();
    const leaders = new InMemoryLeaderRepository();
    const settings = new InMemorySettingsRepository();
    await Promise.all([bus.init(), students.init(), leaders.init(), settings.init()]);
    await settings.updateSettings({ ministryConfig: mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS,
      { modules: { busMinistry: true } }) });
    await students.save(student('s1', 'Jess', 'Tranfake', 9, 'female'));
    const svc = makeBusService(bus, students, leaders, settings);
    const asGrade: BusCtx = { actor: actor('quad'), asLeaderId: null, localNow: FRI_7PM };
    const asAdmin: BusCtx = { actor: actor('admin'), asLeaderId: null, localNow: FRI_7PM };

    const r = await svc.addRider(asGrade, { studentId: 's1', newAddress: { address: 'Second St, Bulimba' , placeId: 'fake:second-st-bulimba' } });
    expect(r.address).toBe(''); // PM-4: suburb only

    const v = await svc.getRun(asAdmin);
    expect(v.riders).toHaveLength(1);
    const mine = (await bus.listRunRiders(v.run.id)).filter((x) => x.studentId === 's1');
    expect(mine).toHaveLength(1);
    expect(mine[0]!.snapAddress).toBe('Second St, Bulimba');
  });
});

describe('walk-ins', () => {
  it('I10: a new person typed in lower or upper case is saved tidied', async () => {
    const { svc, ctx } = await setup();
    expect(await svc.createGuest(ctx('quad'), { firstName: 'harper', lastName: 'NG', grade: 8, gender: 'female', phone: null }))
      .toMatchObject({ name: 'Harper Ng' });
  });
  it('create guest → searchable → add as rider; purge after 28 days unused', async () => {
    const { svc, bus, ctx } = await setup();
    const g = await svc.createGuest(ctx('quad'), { firstName: 'Harper', lastName: 'Ng', grade: 8, gender: 'female', phone: '0400 111 222' });
    expect((await svc.search(ctx('quad'), 'harp'))[0]!.kind).toBe('guest');
    const stored = (await bus.getGuest(g.id))!;
    await bus.saveGuest({ ...stored, createdAt: '2026-08-01T00:00:00.000Z', lastRiddenAt: null });
    await svc.getRun(ctx('admin')); // triggers lazy purge
    expect(await bus.getGuest(g.id)).toBeNull();
  });
});

async function withFleet() {
  const t = await setup();
  const big = await t.svc.saveVehicle(t.ctx('admin'), { name: 'Big Bus', seats: 3, endsAt: 'church' });
  const v = await t.svc.getRun(t.ctx('admin'));
  const rvId = v.vehicles.find((x) => x.vehicleId === big.id)!.id;
  await t.svc.updateRunVehicle(t.ctx('admin'), rvId, { leaderIds: ['L1'] });
  const a = await t.svc.addRider(t.ctx('quad'), { studentId: 's1', newAddress: { address: '1 A St, Carina' , placeId: 'fake:1-a-st-carina' } });
  const b = await t.svc.addRider(t.ctx('quad'), { studentId: 's2', newAddress: { address: '2 B St, Bulimba' , placeId: 'fake:2-b-st-bulimba' } });
  const c = await t.svc.addRider(t.ctx('quad'), { studentId: 's3', newAddress: { address: '3 C St, Wynnum' , placeId: 'fake:3-c-st-wynnum' } });
  return { ...t, rvId, a, b, c };
}

describe('vehicles + move', () => {
  it('a vehicle created after tonight\'s run exists is added to tonight', async () => {
    const t = await withFleet();
    const v = await t.svc.getRun(t.ctx('admin'));
    expect(v.vehicles[0]).toMatchObject({ name: 'Big Bus', capacity: 2, leaderNames: ['Tom'], eligibility: { male: true, female: false, unknown: false } });
  });
  it('move pins and appends; full car rejected with a readable message', async () => {
    const t = await withFleet();
    const m1 = await t.svc.moveRider(t.ctx('quad'), t.a.id, { runVehicleId: t.rvId });
    expect([m1.pinned, m1.stopOrder]).toEqual([true, 1]);
    const m2 = await t.svc.moveRider(t.ctx('quad'), t.b.id, { runVehicleId: t.rvId });
    expect(m2.stopOrder).toBe(2);
    await expect(t.svc.moveRider(t.ctx('quad'), t.c.id, { runVehicleId: t.rvId })).rejects.toThrow('Big Bus is full');
  });
  it('every login can move a rider (PM-1)', async () => {
    const t = await withFleet();
    await expect(t.svc.moveRider(t.ctx('quad'), t.a.id, { runVehicleId: t.rvId })).resolves.toBeTruthy();
    await expect(t.svc.moveRider(t.ctx('quad', 'L2'), t.a.id, { runVehicleId: null })).resolves.toBeTruthy();
  });
});

describe('Board move rules (BB-6, BB-16)', () => {
  it('a move into a full car is refused and nothing moves', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('quad'), t.a.id, { runVehicleId: t.rvId });
    await t.svc.moveRider(t.ctx('quad'), t.b.id, { runVehicleId: t.rvId });
    await expect(t.svc.moveRider(t.ctx('quad'), t.c.id, { runVehicleId: t.rvId })).rejects.toThrow('Big Bus is full');
    const v = await t.svc.getRun(t.ctx('admin'));
    expect(v.riders.find((r) => r.id === t.c.id)!.runVehicleId).toBeNull();
    expect(v.vehicles.find((x) => x.id === t.rvId)!.capacity).toBe(2);
  });
  it('a girl moved into a car with no female leader succeeds, and the car shows the warning flag', async () => {
    const t = await withFleet(); // Big Bus has one leader, Tom (male); s1 Jess is a girl
    const moved = await t.svc.moveRider(t.ctx('quad'), t.a.id, { runVehicleId: t.rvId });
    expect(moved.runVehicleId).toBe(t.rvId);
    const car = (await t.svc.getRun(t.ctx('admin'))).vehicles.find((x) => x.id === t.rvId)!;
    expect(car.needsFemaleLeader).toBe(true);
    expect(car.eligibility.female).toBe(false);
  });
  it('a car with a female leader shows no such warning, and a boy never raises it', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('quad'), t.b.id, { runVehicleId: t.rvId }); // Sam, a boy
    expect((await t.svc.getRun(t.ctx('admin'))).vehicles.find((x) => x.id === t.rvId)!.needsFemaleLeader).toBe(false);
    await t.svc.moveRider(t.ctx('quad'), t.b.id, { runVehicleId: null });
    await t.svc.updateRunVehicle(t.ctx('admin'), t.rvId, { leaderIds: ['L1', 'L2'] }); // 3 seats minus 2 leaders = 1 free
    await t.svc.moveRider(t.ctx('quad'), t.a.id, { runVehicleId: t.rvId });
    expect((await t.svc.getRun(t.ctx('admin'))).vehicles.find((x) => x.id === t.rvId)!.needsFemaleLeader).toBe(false);
  });
});

describe('my car', () => {
  it('shows only my car with student mobiles; a vanished student shows no phone', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('admin'), t.a.id, { runVehicleId: t.rvId });
    await t.svc.moveRider(t.ctx('admin'), t.b.id, { runVehicleId: t.rvId });
    await t.students.delete('s2');
    const mine = await t.svc.myCar(t.ctx('quad', 'L1'));
    expect(mine.stops.map((s) => [s.name, s.mobile])).toEqual([['Jess Tranfake', '0412345678'], ['Sam Odefake', null]]);
    const notMine = await t.svc.myCar(t.ctx('quad', 'L2'));
    expect(notMine.vehicle).toBeNull();
  });
  it('own car takes riders off the bus and pre-fills next week', async () => {
    const t = await withFleet();
    const own = await t.svc.saveOwnCar(t.ctx('quad', 'L2'), { car: { name: "Sarah's car", seats: 5, endsAt: 'address', endsAddress: '5 Home St, Manly', endsPlaceId: 'fake:5-home-st' }, riderIds: [t.c.id] });
    expect(own.ownerLeaderId).toBe('L2');
    const v = await t.svc.getRun(t.ctx('admin'));
    expect(v.riders.find((r) => r.id === t.c.id)!.runVehicleId).toBe(own.id);
    const nextWeek = await t.svc.myCar(t.ctx('quad', 'L2', '2026-10-16T18:00'));
    expect(nextWeek.ownCarDraft!.car!.name).toBe("Sarah's car");
  });
  // Task 6: confirmed this already works — self-identification via `as=` is spoofable by
  // design (spec §4), and a bus:coordinate login (quad/oversight/admin) already has `bus:use`
  // outright via ROLE_PERMISSIONS, so `removeOwnCar` resolves `me` to whatever `as=` names and
  // finds/deletes THAT leader's own car. Since 2026-10-15 the SPA sends `?owner=<ownerLeaderId>`
  // with its own as= instead (see "permission split" below); this soft-guard path still works.
  it('Task 6: a quad coordinator can remove another leader\'s own car via as=', async () => {
    const t = await withFleet();
    await t.svc.saveOwnCar(t.ctx('quad', 'L2'), { car: { name: "Sarah's car", seats: 5, endsAt: 'church' }, riderIds: [t.c.id] });
    expect((await t.svc.getRun(t.ctx('admin'))).vehicles.find((v) => v.ownerLeaderId === 'L2')).toBeTruthy();
    await t.svc.removeOwnCar(t.ctx('quad', 'L2')); // a different account, self-identifying AS Sarah
    const v = await t.svc.getRun(t.ctx('admin'));
    expect(v.vehicles.find((x) => x.ownerLeaderId === 'L2')).toBeUndefined();
    expect(v.riders.find((r) => r.id === t.c.id)!.runVehicleId).toBeNull(); // rider freed, not orphaned
  });
});

// "Your car" lets a login search and add someone new straight into its OWN car via saveOwnCar (newRiders).
// Student leader (operator 2026-12-17): the `leader` login has no Bus screen, so these run as a quad login acting as L1.
describe('own-car newRiders (a quad login acting as a leader, 2026-10-07)', () => {
  const juniorLeaderCtx = (): BusCtx => ({ actor: actor('quad'), asLeaderId: 'L1', localNow: FRI_7PM });
  it('a student leader login is refused (403) on search and own-car save', async () => {
    const { svc } = await setup();
    const sl: BusCtx = { actor: actor('leader', { leaderId: 'L1' }), asLeaderId: null, localNow: FRI_7PM };
    await expect(svc.search(sl, 'tran')).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.saveOwnCar(sl, { car: { name: 'X', seats: 4, endsAt: 'church' }, riderIds: [] })).rejects.toMatchObject({ statusCode: 403 });
  });
  it('search by a quad login: any student (PM-3), no addresses', async () => {
    const { bus, students, leaders, settings, ctx, svc: admin } = await setup();
    await admin.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: 'Home', address: '1 A St, Carina', placeId: 'fake:1-a-st-carina' } });
    const conns = new InMemoryConnectionRepository(); await conns.init();
    const svc = makeBusService(bus, students, leaders, settings);
    expect(await svc.search(juniorLeaderCtx(), 'tran')).toHaveLength(1); // PM-3: any login finds any student
    await conns.save({ id: 'c1', studentId: 's1', leaderId: 'L1', assignedByRole: 'admin', createdAt: '2026-01-01T00:00:00.000Z' });
    const hits = await svc.search(juniorLeaderCtx(), 'tran');
    expect(hits).toHaveLength(1);
    expect(hits[0]).not.toHaveProperty('addresses'); // PM-4: no address list for any login
  });
  it('saveOwnCar rejects an unknown leader id', async () => {
    const { svc, ctx } = await setup();
    await expect(svc.saveOwnCar(ctx('quad', 'nope'), { car: { name: 'X', seats: 4, endsAt: 'church' }, riderIds: [] }))
      .rejects.toMatchObject({ statusCode: 404 });
  });
  it('getRun still loads when guest cleanup throws', async () => {
    const { svc, bus, ctx } = await setup();
    await bus.saveGuest({ id: 'g-old', firstName: 'Old', lastName: 'Guest', grade: 8, gender: 'male', phone: null, linkedStudentId: null, dismissed: false, createdAt: '2020-01-01T00:00:00.000Z', lastRiddenAt: null });
    bus.deleteGuest = async () => { throw new Error('boom'); };
    await expect(svc.getRun(ctx('admin'))).resolves.toBeTruthy();
  });
  it('a student + new address adds the rider to tonight and places them in the leader\'s own car', async () => {
    const t = await setup(); const { svc } = t;
    const own = await svc.saveOwnCar(juniorLeaderCtx(), { car: { name: "Tom's car", seats: 4, endsAt: 'church' }, riderIds: [],
      newRiders: [{ studentId: 's1', newAddress: { label: 'Home', address: '1 A St, Carina', placeId: 'fake:1-a-st-carina' } }] });
    const r = (await rawRiders(t)).find((x) => x.studentId === 's1');
    expect(r).toBeTruthy();
    expect(r!.runVehicleId).toBe(own.id);
  });
  it('a newPerson entry creates a guest and places them in the car', async () => {
    const { svc, bus, ctx } = await setup();
    const own = await svc.saveOwnCar(juniorLeaderCtx(), { car: { name: "Tom's car", seats: 4, endsAt: 'church' }, riderIds: [],
      newRiders: [{ newPerson: { firstName: 'Casey', lastName: 'Walker', grade: 8, gender: 'male', phone: null },
        newAddress: { label: 'Home', address: '7 New St, Bulimba', placeId: 'fake:7-new-st-bulimba' } }] });
    const guests = await bus.listGuests();
    expect(guests.some((g) => g.firstName === 'Casey' && g.lastName === 'Walker')).toBe(true);
    const v = await svc.getRun(ctx('admin'));
    const r = v.riders.find((x) => x.name === 'Casey Walker');
    expect(r?.runVehicleId).toBe(own.id);
  });
  it('I10: an own-car newPerson typed in lower case is saved tidied', async () => {
    const { svc, ctx } = await setup();
    await svc.saveOwnCar(juniorLeaderCtx(), { car: { name: "Tom's car", seats: 4, endsAt: 'church' }, riderIds: [],
      newRiders: [{ newPerson: { firstName: 'casey', lastName: 'mcwalker', grade: 8, gender: 'male', phone: null },
        newAddress: { label: 'Home', address: '7 New St, Bulimba', placeId: 'fake:7-new-st-bulimba' } }] });
    expect((await svc.getRun(ctx('admin'))).riders.some((x) => x.name === 'Casey McWalker')).toBe(true);
  });
  it('someone already on tonight is not duplicated, just placed in the car', async () => {
    const { svc, ctx } = await setup();
    await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: 'Home', address: '1 A St, Carina', placeId: 'fake:1-a-st-carina' } });
    const before = await svc.getRun(ctx('admin'));
    expect(before.riders).toHaveLength(1);
    const originalAddress = before.riders[0]!.address;
    const own = await svc.saveOwnCar(juniorLeaderCtx(), { car: { name: "Tom's car", seats: 4, endsAt: 'church' }, riderIds: [],
      // a bogus address — proves the already-on-tonight path never touches placeRider/resolveAddress
      newRiders: [{ studentId: 's1', newAddress: { label: 'Wrong', address: '99 Wrong St, Nowhere', placeId: 'fake:99-wrong-st' } }] });
    const after = await svc.getRun(ctx('admin'));
    expect(after.riders).toHaveLength(1); // not duplicated
    expect(after.riders[0]!.runVehicleId).toBe(own.id);
    expect(after.riders[0]!.address).toBe(originalAddress); // untouched by the skipped add
  });
});

describe('guest linking', () => {
  it('exactly one name match links and moves addresses; ambiguous ones become suggestions', async () => {
    const t = await setup();
    const g = await t.svc.createGuest(t.ctx('quad'), { firstName: 'Riley', lastName: 'Kimfake', grade: 10, gender: 'male', phone: '0400000000' });
    await t.svc.addRider(t.ctx('quad'), { guestId: g.id, newAddress: { label: 'Home', address: '3 C St, Wynnum' , placeId: 'fake:3-c-st-wynnum' } });
    const g2 = await t.svc.createGuest(t.ctx('quad'), { firstName: 'Jessi', lastName: 'Tranfake', grade: 9, gender: 'female', phone: '0400000001' });
    await t.students.save(student('s4', 'Jessica', 'Tranfake', 9, 'female'));
    expect((await t.svc.linkGuestsAfterImport()).linked).toBe(1);   // Riley Kimfake ↔ s3
    expect((await t.bus.listAddresses({ studentId: 's3' }))[0]!.label).toBe('Home');
    const pending = await t.svc.pendingGuests(t.ctx('oversight'));
    expect(pending.map((p) => p.id)).toEqual([g2.id]);
    expect(pending[0]!.suggestions.map((s) => s.studentId).sort()).toEqual(['s1', 's4']);
  });

  // Task 2 (owner): "New people from Bus Ministry" must also suggest a student whose OWN mobile
  // or parent phone matches the guest's phone — not just a last-name/first-name-prefix match.
  it('Task 2: matches by phone (mobile), even with no name overlap at all', async () => {
    const t = await setup(); // s1 'Jess Tranfake' seeded with mobile '0412345678'
    const g = await t.svc.createGuest(t.ctx('quad'), { firstName: 'Random', lastName: 'Walker', grade: 9, gender: 'female', phone: '+61 412 345 678' });
    const pending = await t.svc.pendingGuests(t.ctx('oversight'));
    expect(pending.find((p) => p.id === g.id)!.suggestions).toEqual([{ studentId: 's1', name: 'Jess Tranfake', grade: 9, byPhone: true }]);
  });
  it('Task 2: matches by parent phone too, leading 0/61 normalised the same way', async () => {
    const t = await setup();
    await t.students.save({ ...(await t.students.findById('s2'))!, parentPhone: '0433222111' });
    const g = await t.svc.createGuest(t.ctx('quad'), { firstName: 'Random', lastName: 'Other', grade: 8, gender: 'male', phone: '61433222111' });
    const pending = await t.svc.pendingGuests(t.ctx('oversight'));
    expect(pending.find((p) => p.id === g.id)!.suggestions).toEqual([{ studentId: 's2', name: 'Sam Odefake', grade: 8, byPhone: true }]);
  });
  it('Task 2: a student matching both by phone and by name is listed once, flagged byPhone', async () => {
    const t = await setup();
    const g = await t.svc.createGuest(t.ctx('quad'), { firstName: 'Jess', lastName: 'Tranfake', grade: 9, gender: 'female', phone: '0412345678' });
    const pending = await t.svc.pendingGuests(t.ctx('oversight'));
    expect(pending.find((p) => p.id === g.id)!.suggestions).toEqual([{ studentId: 's1', name: 'Jess Tranfake', grade: 9, byPhone: true }]);
  });
});

describe('drop-off record', () => {
  it('car leaders tick with a time, can edit and clear it; any Bus login can too (2026-10-15)', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('admin'), t.a.id, { runVehicleId: t.rvId });
    const d = await t.svc.setDropped(t.ctx('quad', 'L1'), t.a.id, { dropped: true });
    expect(d.droppedAt).not.toBeNull();
    expect(d.droppedBy).toBe('Tom');
    const e = await t.svc.setDropped(t.ctx('quad', 'L1'), t.a.id, { dropped: true, at: '2026-10-09T11:42:00.000Z' });
    expect(e.droppedAt).toBe('2026-10-09T11:42:00.000Z');
    expect((await t.svc.setDropped(t.ctx('quad', 'L2'), t.a.id, { dropped: true })).droppedBy).toBe('Sarah'); // not on this car
    expect((await t.svc.setDropped(t.ctx('quad'), t.a.id, { dropped: false })).droppedAt).toBeNull();
  });
});

describe('Zod refine messages reach the user (M1)', () => {
  it('addRider surfaces the refine message, not generic "Validation failed"', async () => {
    const { svc, ctx } = await setup();
    await expect(svc.addRider(ctx('quad'), {})).rejects.toMatchObject({ message: 'Choose a student or add a new student' });
  });
});

describe('createGuest input validation (C2)', () => {
  it('rejects a name containing a quote/angle-bracket and a malformed phone', async () => {
    const { svc, ctx } = await setup();
    await expect(svc.createGuest(ctx('quad'), { firstName: 'a"onmouseover="x', lastName: 'Ng', grade: 8, gender: 'female', phone: '0400 111 222' }))
      .rejects.toMatchObject({ statusCode: 400 });
    await expect(svc.createGuest(ctx('quad'), { firstName: 'Harper', lastName: 'Ng', grade: 8, gender: 'female', phone: 'call-me!' }))
      .rejects.toMatchObject({ statusCode: 400 });
  });
  // Task 5 (owner): phone is now optional — blank/omitted stores as null; a given value still
  // needs >=8 digits once separators are stripped, or it's rejected.
  it('Task 5: blank or omitted phone stores as null; a too-short phone is rejected; a valid one is kept', async () => {
    const { svc, bus, ctx } = await setup();
    const g1 = await svc.createGuest(ctx('quad'), { firstName: 'Noor', lastName: 'Ali', grade: 8, gender: 'female', phone: '' });
    expect((await bus.getGuest(g1.id))!.phone).toBeNull();
    const g2 = await svc.createGuest(ctx('quad'), { firstName: 'Sam', lastName: 'Leefake', grade: 8, gender: 'male' });
    expect((await bus.getGuest(g2.id))!.phone).toBeNull();
    await expect(svc.createGuest(ctx('quad'), { firstName: 'Joy', lastName: 'Park', grade: 8, gender: 'female', phone: '12345' }))
      .rejects.toMatchObject({ statusCode: 400, message: 'Check the phone number' });
    const g3 = await svc.createGuest(ctx('quad'), { firstName: 'Leefake', lastName: 'Park', grade: 8, gender: 'male', phone: '+61 412 345 678' });
    expect((await bus.getGuest(g3.id))!.phone).toBe('+61 412 345 678');
  });
});

describe('student leader has no run view (I1, 2026-12-17)', () => {
  it('a leader login is refused (403) on the shared run view', async () => {
    const t = await withFleet();
    const leaderCtx: BusCtx = { actor: actor('leader', { leaderId: 'L1' }), asLeaderId: null, localNow: FRI_7PM };
    await expect(t.svc.getRun(leaderCtx)).rejects.toMatchObject({ statusCode: 403 });
  });
  it("F4/PM-4: no login gets drivers' end addresses (fleet + tonight's cars), except a car it is on", async () => {
    const t = await withFleet(); // Big Bus has L1 on it
    const van = await t.svc.saveVehicle(t.ctx('admin'), { name: 'Van', seats: 8, endsAt: 'address', endsAddress: '5 Driver St, Manly', endsPlaceId: 'fake:5-driver-st' });
    const junior: BusCtx = { actor: actor('quad'), asLeaderId: 'L1', localNow: FRI_7PM };
    const v = await t.svc.getRun(junior);
    expect(v.fleet.find((f) => f.id === van.id)).toMatchObject({ endsAt: 'address', endsAddress: null, endsPlaceId: null });
    expect(v.vehicles.find((x) => x.vehicleId === van.id)).toMatchObject({ endsAddress: null, endsPlaceId: null });
    expect(v.vehicles.find((x) => x.id === t.rvId)!.leaderIds).toContain('L1'); // own car untouched (church end anyway)
    const g = await t.svc.getRun(t.ctx('quad')); // PM-4: every login is redacted on the Board
    expect(g.fleet.find((f) => f.id === van.id)!.endsAddress).toBeNull();
    expect(g.vehicles.find((x) => x.vehicleId === van.id)!.endsAddress).toBeNull();
  });
});

describe('/bus/search returns labels + suburb only, never the full street address (I2)', () => {
  it('search hits never carry the saved street address', async () => {
    const { svc, ctx } = await setup();
    await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: 'Home', address: '24 Wynnum Rd, Carina QLD 4152, Australia' , placeId: 'fake:24-wynnum-rd-carina-qld-' } });
    const hits = await svc.search(ctx('quad'), 'tran');
    expect(hits[0]).toMatchObject({ suburb: 'Carina' }); // PM-4: the suburb only; the street comes through GET /bus/lift (S3)
    expect(JSON.stringify(hits)).not.toContain('Wynnum Rd');
  });
  it('Y36: a unit address gives the suburb, an address with no state gives a blank, never a street', async () => {
    const { svc, ctx } = await setup();
    await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: 'Home', address: 'Unit 3, 24 Sample Rd, Carina QLD', placeId: 'fake:unit' } });
    await svc.addRider(ctx('quad'), { studentId: 's2', newAddress: { label: 'Home', address: '24 Sample Rd, Carina', placeId: 'fake:nostate' } });
    expect((await svc.search(ctx('quad'), 'Tran'))[0]!.suburb).toBe('Carina');
    expect((await svc.search(ctx('quad'), 'Ode'))[0]!.suburb).toBe('');
  });
});

describe('own car write-ordering (I6)', () => {
  it('rejects unknown riders / over-capacity before writing the car, leaving no orphaned vehicle', async () => {
    const t = await setup();
    await expect(t.svc.saveOwnCar(t.ctx('quad', 'L1'), { car: { name: "Tom's car", seats: 2, endsAt: 'church' }, riderIds: ['missing-id'] }))
      .rejects.toMatchObject({ statusCode: 404 });
    let v = await t.svc.getRun(t.ctx('admin'));
    expect(v.vehicles.find((x) => x.ownerLeaderId === 'L1')).toBeUndefined();

    const a = await t.svc.addRider(t.ctx('quad'), { studentId: 's1', newAddress: { address: '1 A St, Carina' , placeId: 'fake:1-a-st-carina' } });
    const b = await t.svc.addRider(t.ctx('quad'), { studentId: 's2', newAddress: { address: '2 B St, Bulimba' , placeId: 'fake:2-b-st-bulimba' } });
    await expect(t.svc.saveOwnCar(t.ctx('quad', 'L1'), { car: { name: "Tom's car", seats: 2, endsAt: 'church' }, riderIds: [a.id, b.id] }))
      .rejects.toThrow('only has 1 seats');
    v = await t.svc.getRun(t.ctx('admin'));
    expect(v.vehicles.find((x) => x.ownerLeaderId === 'L1')).toBeUndefined();
  });
});

// M5: history ("Past nights") must only ever return nights strictly before tonight's run.
describe('history excludes tonight and any future run (M5)', () => {
  it("excludes tonight's own run, not just a future one", async () => {
    const t = await withFleet(); // creates the run for FRI_7PM (2026-10-09)
    expect((await t.svc.history(t.ctx('oversight'))).nights).toHaveLength(0);
    const nextWeek = await t.svc.history(t.ctx('oversight', null, '2026-10-16T19:00'));
    expect(nextWeek.nights).toHaveLength(1); // last Friday's run is now in the past
  });
});

describe('linking a walk-in deletes the guest row (I3)', () => {
  it('linkGuestsAfterImport removes the linked guest so its phone number does not linger', async () => {
    const t = await setup();
    const g = await t.svc.createGuest(t.ctx('quad'), { firstName: 'Riley', lastName: 'Kimfake', grade: 10, gender: 'male', phone: '0400000000' });
    await t.svc.addRider(t.ctx('quad'), { guestId: g.id, newAddress: { address: '3 C St, Wynnum' , placeId: 'fake:3-c-st-wynnum' } });
    expect((await t.svc.linkGuestsAfterImport()).linked).toBe(1); // Riley Kimfake <-> s3
    expect(await t.bus.getGuest(g.id)).toBeNull();
  });
});

describe('linking into a run where the student already has a rider (I4)', () => {
  it('drops the duplicate walk-in row instead of a raw unique-constraint error', async () => {
    const t = await setup();
    const real = await t.svc.addRider(t.ctx('quad'), { studentId: 's3', newAddress: { address: '3 C St, Wynnum' , placeId: 'fake:3-c-st-wynnum' } });
    const g = await t.svc.createGuest(t.ctx('quad'), { firstName: 'Riley', lastName: 'Kimfake', grade: 10, gender: 'male', phone: '0400000000' });
    await t.svc.addRider(t.ctx('quad'), { guestId: g.id, newAddress: { label: 'Home', address: '9 D St, Wynnum' , placeId: 'fake:9-d-st-wynnum' } });
    expect((await t.svc.getRun(t.ctx('admin'))).riders).toHaveLength(2);
    expect((await t.svc.linkGuestsAfterImport()).linked).toBe(1);
    const v = await t.svc.getRun(t.ctx('admin'));
    expect(v.riders).toHaveLength(1);
    expect(v.riders[0]!.id).toBe(real.id);
    expect(await t.bus.getGuest(g.id)).toBeNull();
  });

  it('linkGuestsAfterImport continues past a guest whose link fails', async () => {
    class FlakyBusRepository extends InMemoryBusRepository {
      override async reassignGuestConsentForms(guestId: string, studentId: string): Promise<void> {
        if (guestId === 'bad') throw new Error('boom');
        return super.reassignGuestConsentForms(guestId, studentId);
      }
    }
    const bus = new FlakyBusRepository();
    const students = new InMemoryStudentRepository();
    const leaders = new InMemoryLeaderRepository();
    const settings = new InMemorySettingsRepository();
    await Promise.all([bus.init(), students.init(), leaders.init(), settings.init()]);
    await settings.updateSettings({ ministryConfig: mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS,
      { modules: { busMinistry: true } }) });
    await students.save(student('s1', 'Jess', 'Tranfake', 9, 'female'));
    await students.save(student('s2', 'Sam', 'Odefake', 8, 'male'));
    const svc = makeBusService(bus, students, leaders, settings);
    const now = '2026-01-01T00:00:00.000Z';
    const mkGuest = (id: string, first: string, last: string, grade: number, gender: 'male' | 'female', phone: string): BusGuest =>
      ({ id, firstName: first, lastName: last, grade, gender, phone, linkedStudentId: null, dismissed: false, createdAt: now, lastRiddenAt: null });
    await bus.saveGuest(mkGuest('bad', 'Jess', 'Tranfake', 9, 'female', '0400000000'));
    await bus.saveGuest(mkGuest('good', 'Sam', 'Odefake', 8, 'male', '0400000001'));
    const result = await svc.linkGuestsAfterImport();
    expect(result.linked).toBe(1); // 'good' linked despite 'bad' failing
    expect(await bus.getGuest('good')).toBeNull();
    expect(await bus.getGuest('bad')).not.toBeNull();
  });
});

describe('ensureRun drops inactive/deleted leaders when copying forward (I7)', () => {
  it('a leader deactivated before next run is dropped from the carry-over; a leader deleted mid-run is dropped from the view', async () => {
    const t = await setup();
    const big = await t.svc.saveVehicle(t.ctx('admin'), { name: 'Big Bus', seats: 5, endsAt: 'church' });
    const v = await t.svc.getRun(t.ctx('admin'));
    const rvId = v.vehicles.find((x) => x.vehicleId === big.id)!.id;
    await t.svc.updateRunVehicle(t.ctx('admin'), rvId, { leaderIds: ['L1', 'L2'] });

    const l1 = (await t.leaders.findById('L1'))!;
    await t.leaders.save({ ...l1, active: false });

    const next = await t.svc.getRun(t.ctx('admin', null, '2026-10-16T19:00'));
    const rv = next.vehicles.find((x) => x.vehicleId === big.id)!;
    expect(rv.leaderIds).toEqual(['L2']);
    expect(rv.capacity).toBe(4);
    expect(rv.leaderNames).toEqual(['Sarah']);

    await t.leaders.delete('L2');
    const after = await t.svc.getRun(t.ctx('admin', null, '2026-10-16T19:00'));
    const rv2 = after.vehicles.find((x) => x.vehicleId === big.id)!;
    expect(rv2.leaderIds).toEqual([]);
    expect(rv2.capacity).toBe(5);
    expect(rv2.eligibility).toEqual({ female: false, male: false, unknown: true });
  });
});

describe('archiving a vehicle unassigns its riders (M2)', () => {
  it('clears runVehicleId/stopOrder/pinned instead of relying on a DB cascade', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('admin'), t.a.id, { runVehicleId: t.rvId });
    const fleetId = (await t.svc.getRun(t.ctx('admin'))).fleet[0]!.id;
    await t.svc.saveVehicle(t.ctx('admin'), { id: fleetId, name: 'Big Bus', seats: 3, endsAt: 'church', archived: true });
    const v = await t.svc.getRun(t.ctx('admin'));
    const rider = v.riders.find((r) => r.id === t.a.id)!;
    expect(rider.runVehicleId).toBeNull();
    expect(rider.stopOrder).toBeNull();
    expect(rider.pinned).toBe(false);
  });
});

// I4 (controller ruling): once the real Google provider is live, a "fake:" place ID — only
// ever produced by the dev/test fallback provider — must be rejected wherever it's saved, or
// every future Generate 400s against Google with no clue why.
describe('I4: a "fake:" place ID is rejected once the Google provider is live', () => {
  const googleStub: RoutingProvider = {
    name: 'google',
    solve: async () => ({ routes: [], skipped: [] }),
    autocomplete: async () => [],
    matrix: async () => [],
    staticMap: async () => ({ contentType: 'image/png', bytes: new Uint8Array() }),
    route: async () => ({ polyline: '', stops: [] }),
    addressDetails: async () => ({ line1: '', line2: '', city: '', postcode: '', state: '' }),
  };
  it('rejects a new rider address with a fake: place ID — but the same input is fine against the dev/test fake provider', async () => {
    const live = await setup({ routing: googleStub });
    await expect(live.svc.addRider(live.ctx('quad'), { studentId: 's1', newAddress: { address: '1 A St, Carina', placeId: 'fake:1-a-st:1' } }))
      .rejects.toMatchObject({ statusCode: 400 });
    const dev = await setup();
    await expect(dev.svc.addRider(dev.ctx('quad'), { studentId: 's1', newAddress: { address: '1 A St, Carina', placeId: 'fake:1-a-st:1' } }))
      .resolves.toBeTruthy();
  });
  it('rejects a fleet vehicle end-address with a fake: place ID', async () => {
    const t = await setup({ routing: googleStub });
    await expect(t.svc.saveVehicle(t.ctx('admin'), { name: 'Van', seats: 8, endsAt: 'address', endsAddress: 'X', endsPlaceId: 'fake:x' }))
      .rejects.toMatchObject({ statusCode: 400 });
  });
  it('rejects an own car end-address with a fake: place ID', async () => {
    const t = await setup({ routing: googleStub });
    await expect(t.svc.saveOwnCar(t.ctx('quad', 'L1'),
      { car: { name: 'My car', seats: 4, plate: null, endsAt: 'address', endsAddress: 'X', endsPlaceId: 'fake:x' }, riderIds: [] }))
      .rejects.toMatchObject({ statusCode: 400 });
  });
});

// Task 2 (owner): a brand-new address must come from a real suggestion — a null/missing placeId
// is rejected with a clear message, for every "new address" path. An existing saved address
// (by addressId) is untouched by this check.
describe('Task 2: new-address paths reject a missing placeId', () => {
  it('a new rider address with no placeId is rejected; the same address with a placeId works', async () => {
    const { svc, ctx } = await setup();
    await expect(svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { address: '1 A St, Carina', placeId: null } }))
      .rejects.toMatchObject({ statusCode: 400, message: 'Pick the address from the suggestions list' });
    await expect(svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { address: '1 A St, Carina', placeId: 'fake:1-a-st' } }))
      .resolves.toBeTruthy();
  });
  it('an existing saved address (by addressId) still works with no re-pick required', async () => {
    const { svc, ctx } = await setup();
    const r = await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { address: '1 A St, Carina', placeId: 'fake:1-a-st' } });
    const [saved] = await svc.riderAddresses(ctx('admin'), r.id);
    await expect(svc.updateRider(ctx('quad'), r.id, { addressId: saved!.id })).resolves.toBeTruthy();
  });
  it('a fleet vehicle set to end at an address with no placeId is rejected; other end modes need none', async () => {
    const { svc, ctx } = await setup();
    await expect(svc.saveVehicle(ctx('admin'), { name: 'Van', seats: 8, endsAt: 'address', endsAddress: 'X', endsPlaceId: null }))
      .rejects.toMatchObject({ statusCode: 400, message: 'Pick the address from the suggestions list' });
    await expect(svc.saveVehicle(ctx('admin'), { name: 'Van', seats: 8, endsAt: 'church' })).resolves.toBeTruthy();
  });
  it('an own car set to end at an address with no placeId ends at the last drop (BUS-1: address optional)', async () => {
    const { svc, ctx } = await setup();
    const own = await svc.saveOwnCar(ctx('quad', 'L1'),
      { car: { name: 'My car', seats: 4, plate: null, endsAt: 'address', endsAddress: 'X', endsPlaceId: null }, riderIds: [] });
    expect([own.endsAt, own.endsAddress]).toEqual(['last_drop', null]);
  });
  it('PERSISTENCE=memory / fake-provider suggestions still carry a real placeId, so a normal add keeps working', async () => {
    const { svc, ctx } = await setup();
    const suggestions = await svc.autocomplete(ctx('admin'), '24 Wynnum Rd', 'sess-12345678');
    expect(suggestions[0]!.placeId).toBeTruthy();
    await expect(svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { address: suggestions[0]!.text, placeId: suggestions[0]!.placeId } }))
      .resolves.toBeTruthy();
  });
});

// Y3-2: a blank label is stored blank (the street used to be copied into it, unencrypted, beside the
// student id); the address view still carries the street, which the SPA shows for a blank label.
describe('Y3-2: a blank address label stays blank', () => {
  it('a new address saved with a blank label is stored with label "" and still shows its street', async () => {
    const { svc, ctx } = await setup();
    const r = await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { address: '24 Wynnum Rd, Carina QLD 4152, Australia', placeId: 'fake:1' } });
    const hit = (await svc.riderAddresses(ctx('admin'), r.id))[0]!;
    expect(hit.label).toBe('');
    expect(hit.street).toBe('24 Wynnum Rd');
  });
  it('an explicit label is kept as-is, not overridden by the street default', async () => {
    const { svc, ctx } = await setup();
    const r = await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: 'Mum\'s place', address: '24 Wynnum Rd, Carina QLD 4152, Australia', placeId: 'fake:1' } });
    expect((await svc.riderAddresses(ctx('admin'), r.id))[0]!.label).toBe("Mum's place");
  });
});

// Y5 (22 Dec 2026): taking a "New Person" (a guest) off tonight keeps the row, the guest and the
// saved addresses, so Undo can put them back; the 28-day guest purge clears them later.
describe('Y5: removing a rider keeps an unlinked guest', () => {
  it('a guest with no other run rows is kept with their address, and leaves the pending new people', async () => {
    const { svc, bus, ctx } = await setup();
    const g = await svc.createGuest(ctx('quad'), { firstName: 'Harper', lastName: 'Ng', grade: 8, gender: 'female', phone: '0400 111 222' });
    const r = await svc.addRider(ctx('quad'), { guestId: g.id, newAddress: { address: '3 C St, Wynnum', placeId: 'fake:3-c-st' } });
    expect(await bus.listAddresses({ guestId: g.id })).toHaveLength(1);
    await svc.removeRider(ctx('quad'), r.id);
    expect(await bus.getGuest(g.id)).not.toBeNull();
    expect(await bus.getRunRider(r.id)).toMatchObject({ guestId: g.id, notRiding: true });
    expect(await bus.listAddresses({ guestId: g.id })).toHaveLength(1);
    const pending = await svc.pendingGuests(ctx('oversight'));
    expect(pending.map((p) => p.id)).not.toContain(g.id); // pending-new-people count drops too
  });
  it('a guest still riding on a past run is NOT deleted when removed from tonight', async () => {
    const { svc, bus, ctx } = await setup();
    const g = await svc.createGuest(ctx('quad'), { firstName: 'Harper', lastName: 'Ng', grade: 8, gender: 'female', phone: '0400 111 222' });
    await svc.addRider(ctx('quad', null, '2026-10-09T19:00'), { guestId: g.id, newAddress: { address: '3 C St, Wynnum', placeId: 'fake:3-c-st' } });
    const r2 = await svc.addRider(ctx('quad', null, '2026-10-16T19:00'), { guestId: g.id, addressId: (await bus.listAddresses({ guestId: g.id }))[0]!.id });
    await svc.removeRider(ctx('quad', null, '2026-10-16T19:00'), r2.id); // only removes this week's row
    expect(await bus.getGuest(g.id)).not.toBeNull(); // last week's row still references them
  });
  it('a linked guest (now a real student rider) is never deleted by removeRider', async () => {
    const t = await setup(); const { svc, bus, ctx } = t;
    const g = await svc.createGuest(ctx('quad'), { firstName: 'Riley', lastName: 'Kimfake', grade: 10, gender: 'male', phone: '0400000000' });
    const r = await svc.addRider(ctx('quad'), { guestId: g.id, newAddress: { address: '3 C St, Wynnum', placeId: 'fake:3-c-st' } });
    await svc.linkGuestsAfterImport(); // links g -> s3, deletes the guest row via the existing linking path (I3)
    expect(await bus.getGuest(g.id)).toBeNull(); // already gone from linking, not from removeRider
    const linkedRider = (await rawRiders(t)).find((x) => x.studentId === 's3')!;
    await svc.removeRider(ctx('quad'), linkedRider.id); // removing the now-student rider must not throw on a missing guest
    expect((await rawRiders(t)).find((x) => x.studentId === 's3')).toBeUndefined();
    void r;
  });
});

// Task 10 (owner): the "who are you" self-identifier must offer every leader on a car THIS
// week — any running run-vehicle's leaderIds plus an own-car's ownerLeaderId — even one outside
// the login's own grade/quad scope. Names + ids only.
describe('Task 10: onCarLeaders', () => {
  it('lists leaders on a running car (fleet + own car), sorted by name, excluding leaders not on a car', async () => {
    const t = await withFleet(); // Big Bus, leaders: ['L1'] (Tom)
    await t.svc.saveOwnCar(t.ctx('quad', 'L2'), { car: { name: "Sarah's car", seats: 5, endsAt: 'last_drop' }, riderIds: [] });
    const v = await t.svc.getRun(t.ctx('admin'));
    expect(v.onCarLeaders).toEqual([{ id: 'L2', name: 'Sarah' }, { id: 'L1', name: 'Tom' }]); // sorted by name
  });
  it('myCar() exposes the same onCarLeaders list', async () => {
    const t = await withFleet();
    const mine = await t.svc.myCar(t.ctx('admin'));
    expect(mine.onCarLeaders).toEqual([{ id: 'L1', name: 'Tom' }]);
  });
});

describe('riderAddresses — the edit sheet loads by rider, not by name search', () => {
  it('returns the rider\'s saved addresses with the current one first', async () => {
    const { svc, ctx } = await setup();
    await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: 'Mum', address: '24 Wynnum Rd, Carina QLD 4152, Australia', placeId: 'fake:24-wynnum-rd-carina-qld-' } });
    const r = await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: '', address: '3 Lindsay Ct, Cornubia QLD 4130, Australia', placeId: 'fake:3-lindsay-ct-cornubia-qld-' } });
    const addrs = await svc.riderAddresses(ctx('admin'), r.id);
    expect(addrs.map((a) => a.street)).toEqual(['3 Lindsay Ct', '24 Wynnum Rd']);
    expect(addrs[0]!.label).toBe(''); // Y3-2: stays blank; `street` carries the line
  });
});

describe('deleteRiderAddress — edit sheet forgets a saved address', () => {
  it('deletes a non-current address; an unknown one 404s', async () => {
    const { svc, ctx } = await setup();
    await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: 'Mum', address: '24 Wynnum Rd, Carina QLD 4152, Australia', placeId: 'fake:24-wynnum-rd-carina-qld-' } });
    const r = await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: '', address: '3 Lindsay Ct, Cornubia QLD 4130, Australia', placeId: 'fake:3-lindsay-ct-cornubia-qld-' } });
    const [current, old] = await svc.riderAddresses(ctx('admin'), r.id);
    await expect(svc.deleteRiderAddress(ctx('admin'), r.id, 'nope')).rejects.toMatchObject({ statusCode: 404 });
    await svc.deleteRiderAddress(ctx('admin'), r.id, old!.id);
    expect((await svc.riderAddresses(ctx('admin'), r.id)).map((a) => a.id)).toEqual([current!.id]);
  });
  // Task D (owner, 2026-10-08): deleting the CURRENT address is now allowed — the rider stays on
  // tonight's run but with no place at all, and is taken out of any car. A later Generate must
  // leave them unassigned (never auto-placed with no map pin) — see bus.generate.test.ts.
  it('deleting the current address clears the rider\'s place and car, leaving them on the run', async () => {
    const t = await withFleet();
    const moved = await t.svc.moveRider(t.ctx('quad'), t.a.id, { runVehicleId: t.rvId });
    expect(moved.runVehicleId).toBe(t.rvId);
    const current = (await t.svc.riderAddresses(t.ctx('admin'), t.a.id))[0]!;
    await t.svc.deleteRiderAddress(t.ctx('admin'), t.a.id, current.id);
    const v = await t.svc.getRun(t.ctx('admin'));
    const after = v.riders.find((r) => r.id === t.a.id)!;
    expect(after).toMatchObject({ addressId: null, placeId: null, address: '', runVehicleId: null, stopOrder: null, pinned: false });
    expect(await t.bus.getAddress(current.id)).toBeNull();
  });
  it('is blocked by an active lock, like other rider writes', async () => {
    const { svc, bus, ctx } = await setup();
    const r = await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { address: '1 A St, Carina', placeId: 'fake:1-a-st-carina' } });
    const addr = (await svc.riderAddresses(ctx('admin'), r.id))[0]!;
    const runId = (await svc.getRun(ctx('admin'))).run.id;
    await bus.tryLock(runId, 'someone#tok', new Date().toISOString(), new Date(Date.now() + 60_000).toISOString());
    await expect(svc.deleteRiderAddress(ctx('admin'), r.id, addr.id)).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('Task A: saveMyCarStops — "Edit my car" reorder/remove', () => {
  // withFleet's "Big Bus" has 1 leader and 3 seats = 2 youth seats — the ctx() helper's asLeaderId
  // is ignored for role 'leader' (selfLeaderId reads actor.leaderId instead, by design: a junior
  // leader login is locked to its own record), so these use the same actor('leader', { leaderId })
  // pattern the existing "My car only" test (line ~444) already uses.
  const leaderCtx = (id: string): BusCtx => ({ actor: actor('quad'), asLeaderId: id, localNow: FRI_7PM }); // a Student leader has no My car: a quad login acting as the leader
  it('reorders a fleet car\'s stops in exactly the order given', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('quad'), t.a.id, { runVehicleId: t.rvId });
    await t.svc.moveRider(t.ctx('quad'), t.b.id, { runVehicleId: t.rvId });
    const rv = await t.svc.saveMyCarStops(leaderCtx('L1'), { riderIds: [t.b.id, t.a.id], removeIds: [] });
    expect(rv.id).toBe(t.rvId);
    const v = await t.svc.getRun(t.ctx('admin'));
    expect(v.riders.find((r) => r.id === t.b.id)).toMatchObject({ stopOrder: 1, pinned: true, runVehicleId: t.rvId });
    expect(v.riders.find((r) => r.id === t.a.id)).toMatchObject({ stopOrder: 2, pinned: true, runVehicleId: t.rvId });
  });
  it('optimiseMyCar re-solves the acting leader car; 404 for a leader not on a car', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('quad'), t.a.id, { runVehicleId: t.rvId });
    await t.svc.moveRider(t.ctx('quad'), t.b.id, { runVehicleId: t.rvId });
    const opt = await t.svc.optimiseMyCar(leaderCtx('L1'));
    expect(opt.id).toBe(t.rvId);
    expect(typeof opt.optimised).toBe('boolean');
    const orders = (await t.svc.getRun(t.ctx('admin'))).riders.filter((r) => r.runVehicleId === t.rvId).map((r) => r.stopOrder).sort();
    expect(orders).toEqual([1, 2]);
    await expect(t.svc.optimiseMyCar(leaderCtx('nobody'))).rejects.toMatchObject({ statusCode: 404 });
  });
  it('optimiseMyCar keeps dropped-off riders first and does not re-sequence them', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('quad'), t.a.id, { runVehicleId: t.rvId });
    await t.svc.moveRider(t.ctx('quad'), t.b.id, { runVehicleId: t.rvId });
    await t.svc.saveMyCarStops(leaderCtx('L1'), { riderIds: [t.b.id, t.a.id], removeIds: [] });
    await t.svc.setDropped(t.ctx('quad'), t.b.id, { dropped: true });
    await t.svc.optimiseMyCar(leaderCtx('L1'));
    const riders = (await t.svc.getRun(t.ctx('admin'))).riders;
    expect(riders.find((r) => r.id === t.b.id)!.stopOrder).toBe(1);
    expect(riders.find((r) => r.id === t.a.id)!.stopOrder).toBe(2);
  });
  it('removes a rider from the car; an unlinked guest removed this way is not deleted and reappears in Past riders', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('quad'), t.a.id, { runVehicleId: t.rvId });
    const g = await t.svc.createGuest(t.ctx('quad'), { firstName: 'Harper', lastName: 'Ng', grade: 8, gender: 'female', phone: null });
    const gr = await t.svc.addRider(t.ctx('quad'), { guestId: g.id, newAddress: { address: '9 G St, Bulimba', placeId: 'fake:9-g-st' } });
    await t.svc.moveRider(t.ctx('quad'), gr.id, { runVehicleId: t.rvId });
    await t.svc.saveMyCarStops(leaderCtx('L1'), { riderIds: [t.a.id], removeIds: [gr.id] });
    const v = await t.svc.getRun(t.ctx('admin'));
    expect(v.riders.find((r) => r.id === gr.id)).toBeUndefined(); // off tonight's run
    expect(await t.bus.getGuest(g.id)).not.toBeNull(); // not hard-deleted, unlike removeRider's orphan path
    expect(v.pastRiders.map((p) => p.guestId)).toContain(g.id); // reappears in Students tab Past riders
  });
  it('also works for the leader\'s own (manually added) car', async () => {
    const t = await setup();
    const own = await t.svc.saveOwnCar(t.ctx('quad', 'L2'), { car: { name: "Sarah's car", seats: 5, endsAt: 'church' },
      riderIds: [], newRiders: [{ studentId: 's1', newAddress: { address: '1 A St, Carina', placeId: 'fake:1-a-st-carina' } },
        { studentId: 's2', newAddress: { address: '2 B St, Bulimba', placeId: 'fake:2-b-st-bulimba' } }] });
    const before = await rawRiders(t);
    const r1 = before.find((r) => r.studentId === 's1')!, r2 = before.find((r) => r.studentId === 's2')!;
    await t.svc.saveMyCarStops(t.ctx('quad', 'L2'), { riderIds: [r2.id, r1.id], removeIds: [] });
    const v = await t.svc.getRun(t.ctx('admin'));
    expect(v.riders.find((r) => r.id === r2.id)).toMatchObject({ stopOrder: 1, runVehicleId: own.id });
    expect(v.riders.find((r) => r.id === r1.id)).toMatchObject({ stopOrder: 2, runVehicleId: own.id });
  });
  it('404s for a leader not on any car', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('quad'), t.a.id, { runVehicleId: t.rvId });
    await expect(t.svc.saveMyCarStops(leaderCtx('L2'), { riderIds: [t.a.id], removeIds: [] })).rejects.toMatchObject({ statusCode: 404 });
  });
  it('a mismatched id set (car changed under them) is rejected with 409', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('quad'), t.a.id, { runVehicleId: t.rvId });
    await t.svc.moveRider(t.ctx('quad'), t.b.id, { runVehicleId: t.rvId });
    await expect(t.svc.saveMyCarStops(leaderCtx('L1'), { riderIds: [t.a.id], removeIds: [] })).rejects.toMatchObject({ statusCode: 409 });
  });
  it('is blocked by an active lock', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('quad'), t.a.id, { runVehicleId: t.rvId });
    const runId = (await t.svc.getRun(t.ctx('admin'))).run.id;
    await t.bus.tryLock(runId, 'someone#tok', new Date().toISOString(), new Date(Date.now() + 60_000).toISOString());
    await expect(t.svc.saveMyCarStops(leaderCtx('L1'), { riderIds: [t.a.id], removeIds: [] })).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('Task C: deletePastRider — trash a Past riders row', () => {
  it('deletes a student\'s saved addresses, dropping them out of Past riders', async () => {
    const { svc, bus, ctx } = await setup();
    const r = await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { address: '1 A St, Carina', placeId: 'fake:1-a-st-carina' } });
    await svc.removeRider(ctx('quad'), r.id);
    expect((await svc.getRun(ctx('admin'))).pastRiders.map((p) => p.studentId)).toEqual(['s1']);
    await svc.deletePastRider(ctx('admin'), { studentId: 's1' });
    expect((await svc.getRun(ctx('admin'))).pastRiders).toEqual([]);
    expect(await bus.listAddresses({ studentId: 's1' })).toHaveLength(0);
  });
  it('also deletes an unlinked guest no longer on tonight; a linked one is kept', async () => {
    const { svc, bus, ctx } = await setup();
    const g = await svc.createGuest(ctx('quad'), { firstName: 'Harper', lastName: 'Ng', grade: 8, gender: 'female', phone: null });
    const r = await svc.addRider(ctx('quad'), { guestId: g.id, newAddress: { address: '3 C St, Wynnum', placeId: 'fake:3-c-st' } });
    await svc.removeRider(ctx('quad'), r.id);
    await svc.deletePastRider(ctx('admin'), { guestId: g.id });
    expect(await bus.getGuest(g.id)).toBeNull();
  });
  it('refuses (400) when the person is on tonight\'s run', async () => {
    const { svc, ctx } = await setup();
    await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { address: '1 A St, Carina', placeId: 'fake:1-a-st-carina' } });
    await expect(svc.deletePastRider(ctx('admin'), { studentId: 's1' })).rejects.toMatchObject({ statusCode: 400 });
  });
  it('needs exactly one of studentId/guestId', async () => {
    const { svc, ctx } = await setup();
    await expect(svc.deletePastRider(ctx('admin'), {})).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('personAddresses — Past riders confirm sheet', () => {
  it('lists a student\'s saved addresses, most recently used first; needs exactly one id', async () => {
    const { svc, ctx } = await setup();
    await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: 'Mum', address: '24 Wynnum Rd, Carina QLD 4152, Australia', placeId: 'fake:24-wynnum-rd-carina-qld-' } });
    await svc.addRider(ctx('quad'), { studentId: 's1', newAddress: { label: 'Dad', address: '3 Lindsay Ct, Cornubia QLD 4130, Australia', placeId: 'fake:3-lindsay-ct-cornubia-qld-' } });
    const addrs = await svc.personAddresses(ctx('admin'), { studentId: 's1' });
    expect(addrs.map((a) => a.label).sort()).toEqual(['Dad', 'Mum']);
    await expect(svc.personAddresses(ctx('admin'), {})).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('PM-2: Simple logins no longer takes bus:coordinate from a quad', () => {
  async function simple(t: Awaited<ReturnType<typeof withFleet>>, on: boolean, coordinatorLeaderIds: string[] = []) {
    const cur = (await t.settings.getSettings()).ministryConfig;
    await t.settings.updateSettings({ ministryConfig: { ...cur, logins: { ...cur.logins, simple: on },
      busMinistry: { ...cur.busMinistry, coordinatorLeaderIds, churchAddress: '1 Church St, Testville', churchPlaceId: 'fake:church' } } });
  }
  it('Simple on, quad with no as=: coordinates, Generate works, drop-off on another car still ok', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('admin'), t.a.id, { runVehicleId: t.rvId });
    await simple(t, true);
    expect((await t.svc.getRun(t.ctx('quad'))).canCoordinate).toBe(true);
    await expect(t.svc.generate(t.ctx('quad'), { mode: 'all' })).resolves.toBeTruthy();
    await expect(t.svc.setDropped(t.ctx('quad'), t.a.id, { dropped: true })).resolves.toBeTruthy();
  });
  it('Simple on, quad as a leader with a coordinatorLeaderIds pick: coordinates (the pick changes nothing)', async () => {
    const t = await withFleet();
    await simple(t, true, ['L2']);
    expect((await t.svc.getRun(t.ctx('quad', 'L2'))).canCoordinate).toBe(true);
    await expect(t.svc.generate(t.ctx('quad', 'L2'), { mode: 'all' })).resolves.toBeTruthy();
  });
  it('Simple off, quad: unchanged (coordinates)', async () => {
    const t = await withFleet();
    await simple(t, false);
    expect((await t.svc.getRun(t.ctx('quad'))).canCoordinate).toBe(true);
    await expect(t.svc.generate(t.ctx('quad'), { mode: 'all' })).resolves.toBeTruthy();
  });
  it('admin and oversight coordinate in both modes', async () => {
    for (const on of [true, false]) {
      const t = await withFleet();
      await simple(t, on);
      for (const role of ['admin', 'oversight']) {
        expect((await t.svc.getRun(t.ctx(role))).canCoordinate).toBe(true);
        await expect(t.svc.generate(t.ctx(role), { mode: 'all' })).resolves.toBeTruthy();
      }
    }
  });
});

// 2026-10-15 (operator): every Bus login gets Car setup + a read-only Assign; coordinators keep
// Past nights and route edits; route analysis is for everyone except a junior "My car only" leader.
describe('permission split (2026-10-15)', () => {
  const junior = (leaderId = 'L1'): BusCtx => ({ actor: actor('quad'), asLeaderId: leaderId, localNow: FRI_7PM }); // was a junior leader login (no Bus now)
  const studentLeader = (leaderId = 'L1'): BusCtx => ({ actor: actor('leader', { leaderId }), asLeaderId: null, localNow: FRI_7PM });
  it('a leader login can do Car setup writes and route edits (PM-1)', async () => {
    const t = await withFleet();
    const j = junior();
    expect((await t.svc.getRun(j)).canCoordinate).toBe(true);
    const van = await t.svc.saveVehicle(j, { name: 'Van', seats: 8, endsAt: 'church' });
    expect(van.name).toBe('Van');
    await expect(t.svc.setPool(j, { availableLeaderIds: ['L2'] })).resolves.toBeUndefined();
    await expect(t.svc.setLeaderPrefs(j, 'L2', { inPool: true })).resolves.toBeUndefined();
    await expect(t.svc.moveRider(j, t.a.id, { runVehicleId: t.rvId })).resolves.toBeTruthy();
    await expect(t.svc.unassignAll(j)).resolves.toBeDefined();
    await expect(t.svc.undo(j)).rejects.toThrow('Nothing to undo'); // past the gate
  });
  it('any Bus login can mark a drop-off on a car it is not on', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('admin'), t.a.id, { runVehicleId: t.rvId }); // Tom's car
    const d = await t.svc.setDropped(junior('L2'), t.a.id, { dropped: true });
    expect(d.droppedBy).toBe('Sarah');
  });
  it('route analysis view: 403 for a leader login (kept until round 2), ok for a quad login; the pick no longer elevates', async () => {
    const t = await withFleet();
    const church = async (coordinatorLeaderIds: string[]) => {
      const cur = (await t.settings.getSettings()).ministryConfig;
      await t.settings.updateSettings({ ministryConfig: { ...cur, busMinistry: { ...cur.busMinistry, coordinatorLeaderIds, churchAddress: '1 Church St, Testville', churchPlaceId: 'fake:church' } } });
    };
    await church([]);
    await expect(t.svc.analysis(studentLeader())).rejects.toMatchObject({ statusCode: 403 });
    await expect(t.svc.extraCars(studentLeader(), { count: 1, seats: 6 })).rejects.toMatchObject({ statusCode: 403 });
    await expect(t.svc.analysis(t.ctx('quad'))).resolves.toBeTruthy();
    await church(['L1']);
    await expect(t.svc.analysis(studentLeader('L1'))).rejects.toMatchObject({ statusCode: 403 });
  });
  it("removing another leader's own car (?owner=) is open to every Bus login (PM-2)", async () => {
    const t = await withFleet();
    await t.svc.saveOwnCar(t.ctx('quad', 'L2'), { car: { name: "Sarah's car", seats: 5, endsAt: 'church' }, riderIds: [t.c.id] });
    const sarahs = async () => (await t.svc.getRun(t.ctx('admin'))).vehicles.find((x) => x.ownerLeaderId === 'L2');
    await t.svc.removeOwnCar(junior('L1'), 'L2');
    expect(await sarahs()).toBeUndefined();
    await t.svc.saveOwnCar(t.ctx('quad', 'L2'), { car: { name: "Sarah's car", seats: 5, endsAt: 'church' }, riderIds: [] });
    await t.svc.removeOwnCar(t.ctx('quad', 'L2'), 'L2'); // naming yourself is not "another"
    expect(await sarahs()).toBeUndefined();
  });
});

describe('trip logging (BUS-1)', () => {
  it('ensureRun copies leaders from the last FLEET night, skipping a bare trip run', async () => {
    const t = await withFleet(); // Fri 2026-10-09 run, fleet car t.rvId
    await t.svc.updateRunVehicle(t.ctx('admin'), t.rvId, { leaderIds: ['L1'] });
    await t.bus.insertRunIfAbsent({ id: 'trip-wed', serviceDate: '2026-10-14', version: 0, availablePoolLeaderIds: [],
      lockBy: null, lockUntil: null, lastChangeBy: null, lastChangeAt: null, undoSnapshot: null, undoUntil: null, createdAt: '2026-10-14T09:00:00.000Z' });
    const next = await t.svc.getRun(t.ctx('admin', null, '2026-10-16T18:00'));
    expect(next.run.serviceDate).toBe('2026-10-16');
    expect(next.vehicles.find((v) => v.vehicleId)!.leaderIds).toEqual(['L1']);
  });
  const WED = '2026-10-14T19:00';
  const jr = (d: string | null): BusCtx => ({ actor: actor('quad'), asLeaderId: 'L1', localNow: WED, tripDate: d });
  const car = { name: "Tom's car", seats: 5, endsAt: 'last_drop' as const };
  it('a Wed trip is its own bare run: own car only, address-less rider', async () => {
    const { svc, bus, ctx } = await setup();
    const own = await svc.saveOwnCar(jr('2026-10-14'), { car, riderIds: [], newRiders: [{ studentId: 's1' }] });
    const wed = (await bus.getRunByDate('2026-10-14'))!;
    const rvs = await bus.listRunVehicles(wed.id);
    expect(rvs.map((v) => v.id)).toEqual([own.id]); // no fleet copied
    const [r] = await bus.listRunRiders(wed.id);
    expect([r!.addressId, r!.snapAddress, r!.snapPlaceId, r!.runVehicleId]).toEqual([null, '', null, own.id]);
    expect((await svc.getRun(ctx('admin', null, WED))).vehicles.some((v) => v.ownerLeaderId === 'L1')).toBe(false); // Friday untouched
  });
  it('R19-L3: version follows ?date= (the trip being viewed), never creating its run', async () => {
    const { svc, bus } = await setup();
    expect(await svc.getVersion(jr('2026-10-14'))).toEqual({ runId: null, version: 0 });
    expect(await bus.getRunByDate('2026-10-14')).toBeNull();
    await svc.saveOwnCar(jr('2026-10-14'), { car, riderIds: [] });
    const wed = (await bus.getRunByDate('2026-10-14'))!;
    const v1 = await svc.getVersion(jr('2026-10-14'));
    expect(v1.runId).toBe(wed.id);
    await svc.saveOwnCar(jr('2026-10-14'), { car: { ...car, seats: 6 }, riderIds: [] });
    expect((await svc.getVersion(jr('2026-10-14'))).version).toBeGreaterThan(v1.version);
    expect((await svc.getVersion(jr(null))).runId).not.toBe(wed.id); // no date = tonight
  });
  it('endsAt address without a pick is saved as last_drop', async () => {
    const { svc } = await setup();
    const own = await svc.saveOwnCar(jr('2026-10-14'), { car: { ...car, endsAt: 'address' }, riderIds: [] });
    expect(own.endsAt).toBe('last_drop');
  });
  it('window: 15 back / 8 ahead / a later bus night are refused', async () => {
    const { svc } = await setup();
    const msgs: string[] = [];
    for (const d of ['2026-09-29', '2026-10-22', '2026-10-23', '14-10-2026']) { // today Wed 14: -15, +8, +9; bad format
      const e = await svc.saveOwnCar(jr(d), { car, riderIds: [] }).catch((x) => x);
      expect(e).toMatchObject({ statusCode: 400 });
      msgs.push(e.message);
    }
    expect(msgs).toEqual(['Pick a date in the last 14 days or the next 7', 'Pick a date in the last 14 days or the next 7',
      'Pick a date in the last 14 days or the next 7', 'Bad date']);
    // Only reachable on the bus night itself: Fri 09 + 7 = next Friday, inside the window but a later bus night.
    const fri = { ...jr('2026-10-16'), localNow: FRI_7PM };
    await expect(svc.saveOwnCar(fri, { car, riderIds: [] })).rejects.toThrow("That's a later drop home night — log it on the night");
  });
  it('the current run date (or no date) is tonight, as before', async () => {
    const { svc, bus } = await setup();
    const own = await svc.saveOwnCar(jr('2026-10-16'), { car, riderIds: [] });
    expect(own.runId).toBe((await bus.getRunByDate('2026-10-16'))!.id);
    expect((await svc.myCar(jr(null))).vehicle!.id).toBe(own.id);
  });
  it('back-dating to last Friday adds the own car to that night', async () => {
    const t = await withFleet(); // Fri 09 run exists
    const own = await t.svc.saveOwnCar(jr('2026-10-09'), { car, riderIds: [] });
    expect(own.runId).toBe((await t.bus.getRunByDate('2026-10-09'))!.id);
  });
  it('myCar for a date with no run is empty and creates nothing', async () => {
    const { svc, bus } = await setup();
    const n = (await bus.listRuns()).length;
    const v = await svc.myCar(jr('2026-10-13'));
    expect(v).toMatchObject({ vehicle: null, stops: [], ownCarDraft: { car: null, riderIds: [] }, onCarLeaders: [] });
    expect((await bus.listRuns()).length).toBe(n);
  });
  it('dropped-off on a trip rider needs the trip date', async () => {
    const { svc, bus } = await setup();
    await svc.saveOwnCar(jr('2026-10-14'), { car, riderIds: [], newRiders: [{ studentId: 's1' }] });
    const [r] = await bus.listRunRiders((await bus.getRunByDate('2026-10-14'))!.id);
    await expect(svc.setDropped(jr(null), r!.id, { dropped: true })).rejects.toMatchObject({ statusCode: 404 });
    expect((await svc.setDropped(jr('2026-10-14'), r!.id, { dropped: true })).droppedAt).toBeTruthy();
  });
  it('re-adding a not-riding rider with no address keeps their saved address', async () => {
    const { svc, bus } = await setup();
    await svc.saveOwnCar(jr('2026-10-14'), { car, riderIds: [], newRiders: [{ studentId: 's1', newAddress: { label: 'Home', address: '1 A St, Carina', placeId: 'fake:1-a' } }] });
    const run = (await bus.getRunByDate('2026-10-14'))!;
    const [r] = await bus.listRunRiders(run.id);
    await svc.saveMyCarStops(jr('2026-10-14'), { riderIds: [], removeIds: [r!.id] });
    await svc.saveOwnCar(jr('2026-10-14'), { car, riderIds: [], newRiders: [{ studentId: 's1' }] });
    expect((await bus.getRunRider(r!.id))!.snapAddress).toBe('1 A St, Carina');
  });
  it('B6: re-logging an address-less rider still on the trip run takes the new address', async () => {
    const { svc, bus } = await setup();
    await svc.saveOwnCar(jr('2026-10-14'), { car, riderIds: [], newRiders: [{ studentId: 's1' }] });
    await svc.removeOwnCar(jr('2026-10-14'));
    await svc.saveOwnCar(jr('2026-10-14'), { car, riderIds: [], newRiders: [{ studentId: 's1', newAddress: { label: 'Home', address: '1 A St, Carina', placeId: 'fake:1-a' } }] });
    const rs = await bus.listRunRiders((await bus.getRunByDate('2026-10-14'))!.id);
    expect(rs).toHaveLength(1);
    expect(rs[0]!.snapAddress).toBe('1 A St, Carina');
    expect(rs[0]!.runVehicleId).toBeTruthy();
  });
  it('rel19: removing a midweek trip removes its riders too (no 0-car night left in Past)', async () => {
    const { svc, bus } = await setup();
    await svc.saveOwnCar(jr('2026-10-14'), { car, riderIds: [], newRiders: [{ studentId: 's1' }] });
    const run = (await bus.getRunByDate('2026-10-14'))!;
    await svc.removeOwnCar(jr('2026-10-14'));
    expect(await bus.listRunRiders(run.id)).toEqual([]);
    expect(await bus.listRunVehicles(run.id)).toEqual([]);
  });
  it('rel19: removing an own car on the bus night still leaves its riders Unassigned', async () => {
    const { svc, bus } = await setup();
    await svc.saveOwnCar(jr('2026-10-16'), { car, riderIds: [], newRiders: [{ studentId: 's1' }] });
    await svc.removeOwnCar(jr('2026-10-16'));
    const rs = await bus.listRunRiders((await bus.getRunByDate('2026-10-16'))!.id);
    expect(rs).toHaveLength(1);
    expect(rs[0]!.runVehicleId).toBeNull();
  });
  it('both addressId and newAddress is refused', async () => {
    const { svc } = await setup();
    await expect(svc.saveOwnCar(jr('2026-10-14'), { car, riderIds: [], newRiders: [{ studentId: 's1', addressId: 'a1',
      newAddress: { label: 'Home', address: '1 A St, Carina', placeId: 'fake:1-a' } }] })).rejects.toMatchObject({ statusCode: 400 });
  });
  it('Students-tab addRider still requires an address', async () => {
    const { svc, ctx } = await setup();
    await expect(svc.addRider(ctx('quad'), { studentId: 's1' })).rejects.toMatchObject({ statusCode: 400 });
  });
});

// L7 T8 (G2-9): runs and car logs are deleted after 3 years (housekeeping job busRetention).
describe('L7 T8: purgeOldRuns', () => {
  const T0 = '2026-01-01T00:00:00.000Z';
  async function seeded() {
    const s = await setup();
    async function night(date: string) {
      const { run } = await s.bus.insertRunIfAbsent({ id: `run-${date}`, serviceDate: date, version: 0, availablePoolLeaderIds: [], lockBy: null,
        lockUntil: null, lastChangeBy: null, lastChangeAt: null, undoSnapshot: null, undoUntil: null, createdAt: T0 });
      await s.bus.saveRunVehicle({ id: `rv-${date}`, runId: run.id, vehicleId: null, ownerLeaderId: 'L1', name: 'Car', seats: 4, plate: null, running: true,
        leaderIds: [], endsAt: 'church', endsAddress: null, endsPlaceId: null, colourIndex: 0, locked: false, leaderSnap: [], kind: 'car' });
      await s.bus.saveCarLog(`rv-${date}`, { loggedAt: T0, loggedBy: 'Tom', carLog: { note: 'n', riderIds: [], warnings: [], savedAt: T0, savedBy: 'Tom' } });
      await s.bus.saveRunRider({ id: `rr-${date}`, runId: run.id, studentId: 's1', guestId: null, addressId: null, runVehicleId: `rv-${date}`, stopOrder: 1,
        pinned: false, addedBy: 'x', addedAt: T0, snapName: 'Casey Sample', snapGrade: 9, snapGender: 'male', snapAddress: '', snapPlaceId: null,
        droppedAt: null, droppedBy: null, notRiding: false, noShow: false, note: null, wasGuest: false, droppedElsewhere: null });
      await s.bus.insertRunEdit({ id: `e-${date}`, runId: run.id, at: T0, by: 'x', detail: 'd' });
      await s.bus.insertLiftAskIfAbsent(run.id, 's1');
      return run.id;
    }
    return { ...s, night };
  }
  // 00:30 Brisbane on Tue 9 Oct 2029 is 14:30 UTC on 8 Oct: the cutoff must use Brisbane's date (Review Focus 4).
  const NOW = new Date('2029-10-08T14:30:00Z');

  it('a run 3 years and a day old goes with its cars, logs, riders, edits and lift asks; exactly 3 years stays; twice = 0', async () => {
    const s = await seeded();
    const old = await s.night('2026-10-08'), edge = await s.night('2026-10-09');
    expect(await s.svc.purgeOldRuns(NOW)).toBe(1);
    expect((await s.bus.listRuns()).map((r) => r.serviceDate)).toEqual(['2026-10-09']);
    expect((await s.bus.listRunVehiclesOf([old])).length + (await s.bus.listRunRidersOf([old])).length).toBe(0);
    expect((await s.bus.listRunEdits([old])).length + (await s.bus.listLiftAsks(old)).length).toBe(0);
    expect((await s.bus.listRunVehiclesOf([edge]))[0]!.carLog).toMatchObject({ note: 'n' });
    expect((await s.bus.listRunEdits([edge])).length).toBe(1);
    expect(await s.svc.purgeOldRuns(NOW)).toBe(0);
  });
});

// A-1 / BB-3: search is name + grade + gender + suburb; recent riders first with whole weeks since the last ride (min 1).
describe('search ranking and rodeWeeks (BB-3)', () => {
  it('a student who rode 3 weeks ago ranks before a never-rode student; never-rode has no rodeWeeks; a week ago reads 1', async () => {
    const t = await setup(); const { svc, ctx, students } = t;
    for (const [id, first] of [['t1', 'Amy'], ['t2', 'Bob'], ['t3', 'Cal']] as const) await students.save(student(id, first, 'Rankfake', 10, 'male'));
    const addr = (a: string) => ({ address: `${a}, Carina QLD 4152, Australia`, placeId: `fake:${a}` });
    await svc.addRider(ctx('quad', null, '2026-09-18T19:00'), { studentId: 't1', newAddress: addr('2 B St') }); // 3 weeks before 2026-10-09
    await svc.addRider(ctx('quad', null, '2026-10-02T19:00'), { studentId: 't2', newAddress: addr('3 C St') }); // 1 week before
    const hits = await svc.search(ctx('quad'), 'rankfake'); // Amy rode 3 weeks ago, Bob 1 week ago, Cal never
    expect(hits.map((h) => h.id)).toEqual(['t2', 't1', 't3']); // most recent first, never-rode last (not alphabetical)
    expect(hits.map((h) => h.rodeWeeks)).toEqual([1, 3, undefined]);
    expect(hits[0]).toMatchObject({ studentId: 't2', suburb: 'Carina', grade: 10, gender: 'male' });
    expect(hits[2]).not.toHaveProperty('rodeWeeks');
    expect(hits.every((h) => !('addresses' in h))).toBe(true);
  });
  it('a null grade and a null gender never throw; the run is not created by a search', async () => {
    const t = await setup(); const { svc, ctx, students, bus } = t;
    await students.save({ ...(await students.findById('s2'))!, grade: null as never, gender: null as never });
    const hits = await svc.search(ctx('quad'), 'Odefake');
    expect(hits).toHaveLength(1);
    expect(await bus.getRunByDate('2026-10-09')).toBeNull();
  });
});

describe('Board summary, driving and No log (BB-2, BB-12, BB-16, D7)', () => {
  const at = (t: Awaited<ReturnType<typeof withFleet>>, localNow: string, role = 'admin', as: string | null = null): BusCtx => ({ ...t.ctx(role, as), localNow });
  it('summary matches the lists; seats left floors each car at 0 and ignores the charter bus', async () => {
    const t = await withFleet(); // Big Bus: 3 seats, 1 leader = capacity 2; 3 students need a car
    expect((await t.svc.getRun(t.ctx('admin'))).summary).toEqual({ students: 3, needCar: 3, seatsLeft: 2 });
    await t.svc.moveRider(t.ctx('admin'), t.a.id, { runVehicleId: t.rvId });
    expect((await t.svc.getRun(t.ctx('admin'))).summary).toEqual({ students: 3, needCar: 2, seatsLeft: 1 });
    await t.svc.moveRider(t.ctx('admin'), t.b.id, { runVehicleId: t.rvId });
    await t.bus.saveRunRider({ ...(await t.bus.getRunRider(t.c.id))!, runVehicleId: t.rvId, stopOrder: 3 }); // over capacity (a leader left, say)
    expect((await t.svc.getRun(t.ctx('admin'))).summary).toEqual({ students: 3, needCar: 0, seatsLeft: 0 }); // floored, not -1
    const v = await t.svc.saveVehicle(t.ctx('admin'), { name: 'Charter', seats: 40, kind: 'bus', endsAt: 'address', endsAddress: '9 Hall St, Carina', endsPlaceId: 'fake:hall' });
    const bus = (await t.svc.getRun(t.ctx('admin'))).vehicles.find((x) => x.vehicleId === v.id)!;
    await t.svc.updateRunVehicle(t.ctx('admin'), bus.id, { leaderIds: ['L2'] });
    expect((await t.svc.getRun(t.ctx('admin'))).summary.seatsLeft).toBe(0);
  });
  it('zero students and "everyone has a car" read as 0 needCar', async () => {
    const t = await setup();
    expect((await t.svc.getRun(t.ctx('admin'))).summary).toEqual({ students: 0, needCar: 0, seatsLeft: 0 });
  });
  it('driving: the caller\'s own running car, else null', async () => {
    const t = await withFleet();
    await t.svc.moveRider(t.ctx('admin'), t.a.id, { runVehicleId: t.rvId });
    expect((await t.svc.getRun(t.ctx('quad', 'L1'))).driving).toEqual({ carName: 'Big Bus', students: 1 });
    expect((await t.svc.getRun(t.ctx('quad', 'L2'))).driving).toBeNull();
    expect((await t.svc.getRun(t.ctx('admin'))).driving).toBeNull();
  });
  it('noLog: false at 21:59, true at 22:00 and at 01:00 the next morning; false once logged or with no students', async () => {
    const t = await withFleet();
    const second = await t.svc.saveVehicle(t.ctx('admin'), { name: 'Empty', seats: 4, endsAt: 'church' });
    await t.svc.moveRider(t.ctx('admin'), t.a.id, { runVehicleId: t.rvId });
    const big = async (n: string) => (await t.svc.getRun(at(t, n))).vehicles.find((v) => v.id === t.rvId)!.noLog;
    expect(await big('2026-10-09T21:59')).toBe(false);
    expect(await big('2026-10-09T22:00')).toBe(true);
    expect(await big('2026-10-10T01:00')).toBe(true);
    expect((await t.svc.getRun(at(t, '2026-10-09T22:00'))).vehicles.find((v) => v.vehicleId === second.id)!.noLog).toBe(false);
    await t.svc.saveCarLog(t.ctx('quad', 'L1'), {});
    expect(await big('2026-10-09T22:00')).toBe(false);
  });
});

// PM-8: the Board, My car, lift and Fill/Suggest paths speak of "student" and "leader" only. Source scan of every message
// the bus service throws (new screens + reachable refusals); kept screens are a follow-up sweep, so this reads the thrown strings only.
describe('PM-8 server wording', () => {
  it('no thrown message or failure constant says kid, rider, person or adult', async () => {
    const src = (await import('node:fs')).readFileSync('src/services/bus.service.ts', 'utf8');
    const msgs = [...src.matchAll(/(?:BadRequest|NotFound|Forbidden|Conflict|App)Error\(\s*(['"`])((?:\.|(?!\1).)*)\1/g)].map((m) => m[2]!)
      .concat([...src.matchAll(/^const (?:GENERATE_FAILED|ANALYSIS_FAILED|NO_CHURCH|SEARCH_FAILED) = (['"`])((?:\.|(?!\1).)*)\1/gm)].map((m) => m[2]!));
    expect(msgs.length).toBeGreaterThan(30);
    expect(msgs.filter((m) => /\b(kids?|riders?|person|people|adults?)\b/i.test(m))).toEqual([]);
  });
  it('the renamed refusals read as designed', async () => {
    const f = await busFixture();
    await expect(f.svc.moveRider(f.admin, 'nope', { runVehicleId: null })).rejects.toMatchObject({ message: 'Student not found' });
    await expect(f.svc.addRider(f.admin, {})).rejects.toMatchObject({ message: 'Choose a student or add a new student' });
  });
});
