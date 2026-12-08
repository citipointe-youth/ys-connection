// r19 lane Y3: the junior "My car only" leader must not reach other riders' addresses/phones
// through Car setup (SY-03) or My car (SY-04), and a finished bus night is not rewritable
// through ?date= by bus:use logins (SY-05 = CY-C2).
import { describe, it, expect } from 'vitest';
import { busFixture, FRI_7PM } from './helpers/bus-fixtures';
import { riderKey } from '../services/bus-logic';
import type { BusCtx } from '../services/bus.service';
import type { Actor } from '../core/entities/user';

const T = '2026-01-01T00:00:00.000Z';
const WED = '2026-10-14T19:00'; // last bus night = Fri 2026-10-09
const jr = (localNow = FRI_7PM, tripDate: string | null = null, leaderId = 'L3'): BusCtx => ({
  actor: { id: 'u-jr', role: 'leader', displayName: 'JR', grade: null, quad: null, leaderId } as unknown as Actor,
  asLeaderId: null, localNow, tripDate });
const car = { name: "Amy's car", seats: 5, endsAt: 'church' as const };

async function world() {
  const f = await busFixture();
  const rv = await f.car('Big Bus', 8, ['L1']);
  const a = await f.rider('s1'); // Unassigned, NOT L3's student
  const b = await f.rider('s2'); // L3's connected student
  await f.connections.save({ id: 'c1', studentId: 's2', leaderId: 'L3', assignedByRole: 'admin', createdAt: T });
  const ownCarOf = async (leaderId: string) => (await f.svc.getRun(f.admin)).vehicles.find((v) => v.ownerLeaderId === leaderId);
  return { ...f, rv, a, b, ownCarOf };
}
const coordinators = async (w: Awaited<ReturnType<typeof world>>, ids: string[]) => {
  const cur = (await w.settings.getSettings()).ministryConfig;
  await w.settings.updateSettings({ ministryConfig: { ...cur, busMinistry: { ...cur.busMinistry, coordinatorLeaderIds: ids } } });
};

describe('SY-03: a junior leader cannot put itself on a fleet car', () => {
  it('leaderIds change is 403 and the car is unchanged; other Car setup patches still work', async () => {
    const w = await world();
    await expect(w.svc.updateRunVehicle(jr(), w.rv, { leaderIds: ['L1', 'L3'] })).rejects.toMatchObject({ statusCode: 403 });
    expect((await w.svc.getRun(w.admin)).vehicles.find((v) => v.id === w.rv)!.leaderIds).toEqual(['L1']);
    expect((await w.svc.myCar(jr())).vehicle).toBeNull();
    await expect(w.svc.updateRunVehicle(jr(), w.rv, { running: true })).resolves.toBeTruthy();
  });
  it('grade login and a junior coordinator still set leaders', async () => {
    const w = await world();
    expect((await w.svc.updateRunVehicle(w.ctx('quad'), w.rv, { leaderIds: ['L1', 'L2'] })).leaderIds).toEqual(['L1', 'L2']);
    await coordinators(w, ['L3']);
    expect((await w.svc.updateRunVehicle(jr(), w.rv, { leaderIds: ['L3'] })).leaderIds).toEqual(['L3']);
  });
});

describe('SY-04: own-car save by a junior leader takes only its own riders', () => {
  it('an Unassigned rider who is not its student is refused; nothing is saved', async () => {
    const w = await world();
    await expect(w.svc.saveOwnCar(jr(), { car, riderIds: [w.a.id] })).rejects.toMatchObject({ statusCode: 403 });
    expect(await w.ownCarOf('L3')).toBeUndefined();
    expect((await w.bus.getRunRider(w.a.id))!.runVehicleId).toBeNull();
  });
  it('newRiders.studentId outside its connected students is refused before anything is created', async () => {
    const w = await world();
    for (const studentId of ['s1', 's4']) {
      await expect(w.svc.saveOwnCar(jr(), { car, riderIds: [], newRiders: [{ studentId }] })).rejects.toMatchObject({ statusCode: 403 });
    }
    const run = (await w.svc.getRun(w.admin)).run;
    expect((await w.bus.listRunRiders(run.id)).some((r) => r.studentId === 's4')).toBe(false);
    expect(await w.ownCarOf('L3')).toBeUndefined();
  });
  it('its own students (riderIds or newRiders) and riders already in its car are accepted', async () => {
    const w = await world();
    const own = await w.svc.saveOwnCar(jr(), { car, riderIds: [w.b.id] });
    // a coordinator puts s1 into the junior's car; the junior can re-save its car with them in it
    await w.svc.moveRider(w.admin, w.a.id, { runVehicleId: own.id });
    await expect(w.svc.saveOwnCar(jr(), { car, riderIds: [w.b.id, w.a.id] })).resolves.toBeTruthy();
    // newRiders with its own student also works (fresh login, s2 not yet on the run)
    const w2 = await world();
    await w2.svc.removeRider(w2.admin, w2.b.id);
    await expect(w2.svc.saveOwnCar(jr(), { car, riderIds: [], newRiders: [{ studentId: 's2' }] })).resolves.toBeTruthy();
  });
  it('grade/quad logins are unchanged: any rider, any student', async () => {
    const w = await world();
    const own = await w.svc.saveOwnCar(w.ctx('quad', 'L2'), { car, riderIds: [w.a.id], newRiders: [{ studentId: 's4' }] });
    expect((await w.svc.myCar(w.ctx('quad', 'L2'))).stops.map((s) => s.studentId).sort()).toEqual(['s1', 's4']);
    expect(own.ownerLeaderId).toBe('L2');
  });
  it('the own-car draft never pre-ticks a rider the junior could not save', async () => {
    const w = await world();
    const run = (await w.svc.getRun(w.admin)).run;
    const riders = await w.bus.listRunRiders(run.id);
    await w.bus.saveLeaderPrefs({ id: 'L3', inPool: false, ownCar: null, prefGrades: [], lastOwnRiderKeys: riders.map(riderKey) });
    expect((await w.svc.myCar(jr())).ownCarDraft!.riderIds).toEqual([w.b.id]);
    await w.bus.saveLeaderPrefs({ id: 'L2', inPool: false, ownCar: null, prefGrades: [], lastOwnRiderKeys: riders.map(riderKey) });
    expect((await w.svc.myCar(w.ctx('quad', 'L2'))).ownCarDraft!.riderIds.sort()).toEqual([w.a.id, w.b.id].sort());
  });
});


// Y3-1: the write routes reply with the same redaction getRun applies.
describe('Y3-1: a junior login gets no address from the drop-off and vehicle write routes', () => {
  const ADDR = '12 Driver St, Testville QLD';
  async function fleetWorld() {
    const w = await world();
    const fleet = await w.svc.saveVehicle(w.admin, { name: 'Tom car', seats: 5, endsAt: 'address', endsAddress: ADDR, endsPlaceId: 'fake:drv' });
    const rv = (await w.svc.getRun(w.admin)).vehicles.find((x) => x.vehicleId === fleet.id)!;
    await w.svc.updateRunVehicle(w.admin, rv.id, { leaderIds: ['L1'] });
    await w.svc.moveRider(w.admin, w.a.id, { runVehicleId: rv.id });
    return { ...w, fleet, rvId: rv.id };
  }
  const suburbOnlyShape = (r: { address: string; placeId: string | null; studentId: string | null; guestId: string | null; addressId: string | null }) => {
    expect(r.address).not.toContain('Test St');
    expect([r.placeId, r.studentId, r.guestId, r.addressId]).toEqual([null, null, null, null]);
  };

  it('setDropped on a rider in another car is suburb-only; the call still resolves', async () => {
    const w = await fleetWorld();
    suburbOnlyShape(await w.svc.setDropped(jr(), w.a.id, { dropped: true }));
  });
  it('updateRunVehicle hides the end address on a car the junior is not on, keeps it on its own', async () => {
    const w = await fleetWorld();
    const other = await w.svc.updateRunVehicle(jr(), w.rvId, {});
    expect([other.endsAddress, other.endsPlaceId]).toEqual([null, null]);
    await w.svc.updateRunVehicle(w.admin, w.rvId, { leaderIds: ['L1', 'L3'] });
    const own = await w.svc.updateRunVehicle(jr(), w.rvId, {});
    expect([own.endsAddress, own.endsPlaceId]).toEqual([ADDR, 'fake:drv']);
  });
  it('saveVehicle replies (resend and real save) carry no end address for a junior', async () => {
    const w = await fleetWorld();
    const resend = await w.svc.saveVehicle(jr(), { requestId: w.fleet.id, name: w.fleet.name, seats: 5, endsAt: 'church' });
    expect([resend.endsAddress, resend.endsPlaceId]).toEqual([null, null]);
    const saved = await w.svc.saveVehicle(jr(), { name: 'New car', seats: 4, endsAt: 'address', endsAddress: '5 Sample Rd, Dummyton QLD', endsPlaceId: 'fake:new' });
    expect([saved.endsAddress, saved.endsPlaceId]).toEqual([null, null]);
  });
  it('PM-4: a quad login and admin get the same suburb-only replies from all three', async () => {
    const w = await fleetWorld();
    for (const g of [w.ctx('quad', 'L2'), w.admin]) {
      suburbOnlyShape(await w.svc.setDropped(g, w.a.id, { dropped: true }));
      expect((await w.svc.updateRunVehicle(g, w.rvId, {})).endsAddress).toBeNull();
      expect((await w.svc.saveVehicle(g, { requestId: w.fleet.id, name: w.fleet.name, seats: 5, endsAt: 'church' })).endsAddress).toBeNull();
    }
  });
  it('a junior who is a coordinator is still redacted', async () => {
    const w = await fleetWorld();
    await coordinators(w, ['L3']);
    suburbOnlyShape(await w.svc.setDropped(jr(), w.a.id, { dropped: true }));
    expect((await w.svc.updateRunVehicle(jr(), w.rvId, {})).endsAddress).toBeNull();
    expect((await w.svc.saveVehicle(jr(), { requestId: w.fleet.id, name: w.fleet.name, seats: 5, endsAt: 'church' })).endsAddress).toBeNull();
  });
  it("a junior's own-car rider is suburb-only on setDropped", async () => {
    const w2 = await world();
    const own = await w2.svc.saveOwnCar(jr(), { car, riderIds: [w2.b.id] });
    expect(own.id).toBeTruthy();
    suburbOnlyShape(await w2.svc.setDropped(jr(), w2.b.id, { dropped: true }));
  });
});

// Y3-1b: nothing a junior can send blanks a stored end address.
describe("a junior's save cannot blank a stored end address", () => {
  const ADDR = '12 Driver St, Testville QLD';
  async function setup() {
    const w = await world();
    const fleet = await w.svc.saveVehicle(w.admin, { name: 'Tom car', seats: 5, endsAt: 'address', endsAddress: ADDR, endsPlaceId: 'fake:drv' });
    const rv = (await w.svc.getRun(w.admin)).vehicles.find((x) => x.vehicleId === fleet.id)!;
    const echo = (await w.svc.getRun(jr())).fleet.find((x) => x.id === fleet.id)!; // the redacted row the SPA would send back
    const stillThere = async () => {
      // PM-4: the view hides the address from every login, so read the stored rows
      const f = (await w.bus.listVehicles()).find((x) => x.id === fleet.id)!;
      const r = (await w.bus.listRunVehicles((await w.svc.getRun(w.admin)).run.id)).find((x) => x.id === rv.id)!;
      expect([f.endsAddress, f.endsPlaceId, r.endsAddress, r.endsPlaceId]).toEqual([ADDR, 'fake:drv', ADDR, 'fake:drv']);
    };
    return { ...w, fleet, rv, echo, stillThere };
  }
  const row = (e: { id: string; name: string; seats: number; endsAt: 'address' }, archived = false) =>
    ({ id: e.id, name: e.name, seats: e.seats, endsAt: e.endsAt, endsAddress: null, endsPlaceId: null, archived });

  it('(A) echoing its redacted fleet row is refused and nothing changes', async () => {
    const w = await setup();
    await expect(w.svc.saveVehicle(jr(), row(w.echo as never))).rejects.toMatchObject({ statusCode: 400 });
    await w.stillThere();
  });
  it('(B) the same with archived is refused and nothing changes', async () => {
    const w = await setup();
    await expect(w.svc.saveVehicle(jr(), row(w.echo as never, true))).rejects.toMatchObject({ statusCode: 400 });
    await w.stillThere();
  });
  it('(C) a run-car patch that nulls the address of a car ending at an address is refused', async () => {
    const w = await setup();
    await expect(w.svc.updateRunVehicle(jr(), w.rv.id, { endsAddress: null, endsPlaceId: null })).rejects.toMatchObject({ statusCode: 400 });
    await expect(w.svc.updateRunVehicle(w.admin, w.rv.id, { endsPlaceId: null })).rejects.toMatchObject({ statusCode: 400 });
    await w.stillThere();
  });
  it('(D) pin: a patch with no address keys still works on a car whose stored address is already blank', async () => {
    const w = await setup();
    await w.bus.saveRunVehicle({ ...(await w.bus.listRunVehicles((await w.svc.getRun(w.admin)).run.id)).find((x) => x.id === w.rv.id)!, endsAddress: null, endsPlaceId: null });
    await expect(w.svc.updateRunVehicle(jr(), w.rv.id, { running: false })).resolves.toBeTruthy();
  });
});

describe('L7 3.5: the car log never leaves through shared views', () => {
  it('getRun / carsView hold no carLog or loggedBy for any role (loggedAt stays); a redacted rider has no droppedElsewhere', async () => {
    const w = await world();
    await w.svc.moveRider(w.admin, w.a.id, { runVehicleId: w.rv });
    await w.bus.saveCarLog(w.rv, { loggedAt: '2026-10-09T09:00:00.000Z', loggedBy: 'Tom',
      carLog: { note: 'secret note', riderIds: [w.a.id], warnings: [], savedAt: '2026-10-09T09:00:00.000Z', savedBy: 'Tom' } });
    await w.svc.setElsewhere(w.ctx('quad', 'L1'), w.a.id, { note: 'secret place' });
    for (const c of [w.admin, w.ctx('quad', 'L1'), w.ctx('oversight'), jr()]) {
      const run = await w.svc.getRun(c);
      const v = run.vehicles.find((x) => x.id === w.rv)!;
      expect(Object.keys(v)).not.toContain('carLog');
      expect(Object.keys(v)).not.toContain('loggedBy');
      expect(v.loggedAt).toBe('2026-10-09T09:00:00.000Z');
      expect(JSON.stringify(await w.svc.carsView(c))).not.toContain('secret');
    }
    const redacted = (await w.svc.getRun(jr())).riders.find((r) => r.id === w.a.id)!;
    expect(redacted.droppedElsewhere).toBeNull();
    await expect(w.svc.setElsewhere(jr(), w.a.id, { note: 'x' })).rejects.toMatchObject({ statusCode: 403 }); // fable #2: not its car
    expect((await w.svc.setElsewhere(jr(FRI_7PM, null, 'L1'), w.a.id, { note: 'secret place' })).droppedElsewhere).toBeNull(); // its car: reply still redacted
    expect((await w.rows()).find((r) => r.id === w.a.id)!.droppedElsewhere).toBe('secret place'); // stored; the view hides it from everyone
  });
  it('needsFemaleLeader still flags a girl on a car with no female leader (now from carWarnings)', async () => {
    const w = await world();
    await w.svc.moveRider(w.admin, w.a.id, { runVehicleId: w.rv }); // s1 is female, leader L1 is male
    expect((await w.svc.getRun(w.admin)).vehicles.find((x) => x.id === w.rv)!.needsFemaleLeader).toBe(true);
  });
});

describe('L7 T7: a junior login reads only its own past car logs', () => {
  it('as=L1 is ignored for a junior; a quad login picking L1 sees the car of L1 (L7-4, provisional)', async () => {
    const w = await world();
    await w.svc.moveRider(w.admin, w.a.id, { runVehicleId: w.rv });
    await w.svc.saveCarLog(w.ctx('quad', 'L1'), { note: 'Quiet' });
    expect((await w.svc.myLogs({ ...jr(WED), asLeaderId: 'L1' })).logs).toEqual([]);
    expect((await w.svc.myLogs({ ...w.ctx('quad', 'L1'), localNow: WED })).logs.map((l) => l.note)).toEqual(['Quiet']);
    await w.svc.updateRunVehicle(w.admin, w.rv, { leaderIds: ['L1', 'L3'] });
    expect((await w.svc.myLogs({ ...jr(WED), asLeaderId: 'L1' })).logs.map((l) => l.note)).toEqual(['Quiet']); // now its own car too
  });
});

// A-1 / PM-4: the Board is server-redacted for EVERY login, admin included.
import { setup, actor as setupActor, rawRiders } from './helpers/bus-setup';
describe('PM-4: no street, mobile or parent phone on any Board response, for every login', () => {
  const STREET = '24 Wynnum Rd', MOBILE = '0412345678', PARENT = '0400000077';
  async function seeded() {
    const t = await setup();
    await t.students.save({ ...(await t.students.findById('s1'))!, parentPhone: PARENT });
    await t.bus.upsertConsentForms([{ id: 'f1', submissionId: 'b5c10000-0000-4000-8000-000000000001', childIndex: 0, submittedAt: '2026-10-05T01:00:00.000Z', year: 2026,
      studentId: 's1', guestId: null, first: 'Jess', last: 'Tranfake', source: 'public', createdAt: '2026-10-05T01:05:00.000Z',
      data: { grade: 9, gender: 'female', mobile: MOBILE, school: 'Example High', address: { line1: STREET, line2: '-', postcode: '4152', city: 'Carina', state: 'QLD' },
        parentName: 'Alex Tranfake', parentPhone: PARENT, pickup: true, pickupBy: '', filedBy: null } }]);
    const rv = await t.svc.saveVehicle(t.ctx('admin'), { name: 'Van', seats: 6, endsAt: 'address', endsAddress: '9 Hidden St, Manly', endsPlaceId: 'fake:hid' });
    return { ...t, rvId: (await t.svc.getRun(t.ctx('admin'))).vehicles.find((x) => x.vehicleId === rv.id)!.id };
  }
  for (const role of ['admin', 'oversight', 'quad']) {
    it(`${role}: run, search, cars and the rider write replies hold no street, mobile or parent phone`, async () => {
      const t = await seeded();
      const c = t.ctx(role);
      const out: unknown[] = [];
      const r = await t.svc.addRider(c, { studentId: 's1', newAddress: { label: 'Home', address: `${STREET}, Carina QLD 4152, Australia`, placeId: 'fake:w' } });
      out.push(r, await t.svc.updateRider(c, r.id, { addressId: (await rawRiders(t))[0]!.addressId! }),
        await t.svc.moveRider(c, r.id, { runVehicleId: t.rvId }), await t.svc.getRun(c), await t.svc.search(c, 'Jess'), await t.svc.carsView(c));
      const json = JSON.stringify(out);
      for (const secret of [STREET, MOBILE, PARENT, 'Alex Tranfake', 'Example High', '9 Hidden St']) expect(json).not.toContain(secret);
      expect([r.studentId, r.guestId, r.addressId, r.placeId]).toEqual([null, null, null, null]); // redactRider
      expect(JSON.stringify((await t.svc.getRun(c)).riders)).toContain('Carina'); // the suburb is what stays
    });
  }
  it('consentPrefill is basics only below bus:analysis; oversight and admin keep the full form', async () => {
    const t = await seeded();
    expect(Object.keys(await t.svc.consentPrefill(t.ctx('quad'), { studentId: 's1' })).sort()).toEqual(['declaration', 'first', 'gender', 'grade', 'last']);
    expect(await t.svc.consentPrefill(t.ctx('admin'), { studentId: 's1' })).toMatchObject({ parentName: 'Alex Tranfake', parentPhone: PARENT });
  });
  void setupActor;
});

// A-2 / PM-2, PM-5(c), PM-6: addresses, history, past riders and forms are for oversight and admin only; the map is for everyone.
describe('PM-5(c): bus:analysis-only routes answer 403 below oversight', () => {
  for (const role of ['leader', 'quad']) {
    it(`${role}: address reads, past-rider and address deletes, forms and history are refused; the run carries no pastRiders`, async () => {
      const t = await setup();
      const c = t.ctx(role), admin = t.ctx('admin');
      const r = await t.svc.addRider(admin, { studentId: 's1', newAddress: { address: '24 Wynnum Rd, Carina QLD 4152, Australia', placeId: 'fake:w' } });
      const addr = (await t.svc.riderAddresses(admin, r.id))[0]!;
      await t.svc.removeRider(admin, r.id);
      expect((await t.svc.getRun(admin)).pastRiders.map((p) => p.studentId)).toContain('s1');
      const refused = { statusCode: 403 };
      await expect(t.svc.riderAddresses(c, r.id)).rejects.toMatchObject(refused);
      await expect(t.svc.personAddresses(c, { studentId: 's1' })).rejects.toMatchObject(refused);
      await expect(t.svc.deleteRiderAddress(c, r.id, addr.id)).rejects.toMatchObject(refused);
      await expect(t.svc.deletePastRider(c, { studentId: 's1' })).rejects.toMatchObject(refused);
      await expect(t.svc.consentForms(c)).rejects.toMatchObject(refused);
      await expect(t.svc.history(c)).rejects.toMatchObject(refused);
      expect((await t.svc.getRun(c)).pastRiders).toEqual([]);
      expect(await t.bus.getAddress(addr.id)).not.toBeNull(); // nothing was deleted
    });
  }
  it('oversight and admin keep them', async () => {
    const t = await setup();
    const c = t.ctx('oversight');
    await expect(t.svc.personAddresses(c, { studentId: 's1' })).resolves.toEqual([]);
    await expect(t.svc.consentForms(c)).resolves.toBeTruthy();
    await expect(t.svc.history(c)).resolves.toBeTruthy();
  });
  it('PM-6: the map is open to a leader login (past the gate), the analysis view is not', async () => {
    const t = await setup();
    await expect(t.svc.analysisMap(jr())).rejects.toMatchObject({ statusCode: 400 }); // "Set the church address": past the gate
    await expect(t.svc.analysis(jr())).rejects.toMatchObject({ statusCode: 403 });
  });
});
