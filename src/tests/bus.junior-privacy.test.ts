// r19 lane Y3: the junior "My car only" leader must not reach other riders' addresses/phones
// through Car setup (SY-03) or My car (SY-04), and a finished bus night is not rewritable
// through ?date= by bus:use logins (SY-05 = CY-C2).
import { describe, it, expect } from 'vitest';
import { busFixture, recordingRouting, FRI_7PM } from './helpers/bus-fixtures';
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

// PM-1 reverses SY-03 and SY-04: every login coordinates, so a leader login sets a car's leaders and fills its own car from any student.
describe('PM-1 (was SY-03): a leader login sets the leaders of a fleet car', () => {
  it('leaderIds change works for a leader login; the quad login too', async () => {
    const w = await world();
    expect((await w.svc.updateRunVehicle(jr(), w.rv, { leaderIds: ['L1', 'L3'] })).leaderIds).toEqual(['L1', 'L3']);
    expect((await w.svc.myCar(jr())).vehicle).not.toBeNull();
    expect((await w.svc.updateRunVehicle(w.ctx('quad'), w.rv, { leaderIds: ['L1', 'L2'] })).leaderIds).toEqual(['L1', 'L2']);
  });
});

describe('PM-1 (was SY-04): own-car save by a leader login takes any rider and any student', () => {
  it('an Unassigned rider who is not its student is accepted', async () => {
    const w = await world();
    const own = await w.svc.saveOwnCar(jr(), { car, riderIds: [w.a.id] });
    expect((await w.bus.getRunRider(w.a.id))!.runVehicleId).toBe(own.id);
  });
  it('newRiders.studentId outside its connected students is accepted', async () => {
    const w = await world();
    await w.svc.saveOwnCar(jr(), { car, riderIds: [], newRiders: [{ studentId: 's4' }] });
    const run = (await w.svc.getRun(w.admin)).run;
    expect((await w.bus.listRunRiders(run.id)).some((r) => r.studentId === 's4')).toBe(true);
  });
  it('the own-car draft pre-ticks every rider the leader drove last time', async () => {
    const w = await world();
    const run = (await w.svc.getRun(w.admin)).run;
    const riders = await w.bus.listRunRiders(run.id);
    await w.bus.saveLeaderPrefs({ id: 'L3', inPool: false, ownCar: null, prefGrades: [], lastOwnRiderKeys: riders.map(riderKey) });
    expect((await w.svc.myCar(jr())).ownCarDraft!.riderIds.sort()).toEqual([w.a.id, w.b.id].sort());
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

  it('(A) echoing its redacted fleet row saves without touching the stored address (A2 review I1: a rename must work)', async () => {
    const w = await setup();
    await w.svc.saveVehicle(jr(), row(w.echo as never));
    await w.stillThere();
  });
  it('(B) the same with archived archives the car and keeps the stored address', async () => {
    const w = await setup();
    await w.svc.saveVehicle(jr(), row(w.echo as never, true));
    const f = (await w.bus.listVehicles()).find((x) => x.id === w.fleet.id)!;
    expect([f.archived, f.endsAddress, f.endsPlaceId]).toEqual([true, ADDR, 'fake:drv']);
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
    await expect(w.svc.setElsewhere(jr(), w.a.id, { note: null })).resolves.toBeTruthy(); // PM-1: any login, any car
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
  for (const role of ['admin', 'oversight', 'quad', 'leader']) {
    it(`${role}: run, search, cars and the rider write replies hold no street, mobile or parent phone`, async () => {
      const t = await seeded();
      const c = role === 'leader' ? { ...t.ctx(role, 'L1'), actor: setupActor(role, { leaderId: 'L1' }) } : t.ctx(role);
      const out: unknown[] = [];
      const r = await t.svc.addRider(c, { studentId: 's1', newAddress: { label: 'Home', address: `${STREET}, Carina QLD 4152, Australia`, placeId: 'fake:w' } });
      out.push(r, await t.svc.updateRider(c, r.id, { addressId: (await rawRiders(t))[0]!.addressId! }),
        await t.svc.moveRider(c, r.id, { runVehicleId: t.rvId }), await t.svc.getRun(c), await t.svc.search(c, 'Jess'), await t.svc.carsView(c));
      // I4: the round's new writers and the Suggest read; a login that is refused (403) has nothing to leak, so only a 403 is skipped, so a setup error fails the test instead of silently skipping the check.
      const tryIt = async (fn: () => Promise<unknown>) => { try { return await fn(); } catch (e) { if ((e as { statusCode?: number }).statusCode === 403) return null; throw e; } };
      out.push(await tryIt(() => t.svc.fillEmptySeats(c)), await tryIt(() => t.svc.updateRunVehicle(c, t.rvId, { leaderIds: ['L2'] })),
        await tryIt(() => t.svc.logLift(c, { date: '2026-10-07', studentIds: ['s2'], driverLeaderId: 'L2' })), await tryIt(() => t.svc.suggest(c)));
      const json = JSON.stringify(out);
      for (const secret of [STREET, MOBILE, PARENT, 'Alex Tranfake', 'Example High', '9 Hidden St']) expect(json).not.toContain(secret);
      expect([r.studentId, r.guestId, r.addressId, r.placeId]).toEqual([null, null, null, null]); // redactRider
      expect(JSON.stringify((await t.svc.getRun(c)).riders)).toContain('Carina'); // the suburb is what stays
      await t.svc.removeRider(t.ctx('admin'), r.id); // the student is now a Past rider: that list and the run must be clean too
      const after = JSON.stringify([await t.svc.getRun(c), await t.svc.getRun(t.ctx('admin'))]);
      for (const secret of [STREET, MOBILE, PARENT, 'Alex Tranfake', 'Example High', '9 Hidden St']) expect(after).not.toContain(secret);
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
  it('PM-6: the pins a leader login gets carry a colour, a one-character label and lat/lng, no street text', async () => {
    const rec = recordingRouting();
    const f = await busFixture({ routing: rec.provider });
    await f.car('Van', 8, ['L1', 'L2']);
    await f.rider('s2'); await f.rider('s3');
    await f.svc.generate(f.admin, { mode: 'all' });
    await f.svc.analysisMap(jr());
    const { markers } = rec.calls.map[0]!;
    expect(markers.length).toBeGreaterThan(0);
    expect(markers.every((m) => Object.keys(m).sort().join() === 'colour,label,lat,lng' && m.label.length === 1)).toBe(true);
    expect(JSON.stringify(markers)).not.toMatch(/ St|Test St|Carina/);
  });
  it('PM-6: the map is open to a leader login (past the gate), the analysis view is not', async () => {
    const t = await setup();
    await expect(t.svc.analysisMap(jr())).rejects.toMatchObject({ statusCode: 400 }); // "Set the church address": past the gate
    await expect(t.svc.analysis(jr())).rejects.toMatchObject({ statusCode: 403 });
  });
});

// A2 review I1: the lists hide another driver's end address, so the SPA sends it back blank on a rename or Archive; that must not wipe it.
describe('a blank end sent back for a car that already ends at an address keeps the stored address', () => {
  it('rename and Archive leave endsAt, endsAddress and endsPlaceId alone; a real change still needs a picked address', async () => {
    const f = await busFixture();
    const v = await f.svc.saveVehicle(f.admin, { name: 'Tom car', seats: 5, endsAt: 'address', endsAddress: '12 Driver St, Testville QLD', endsPlaceId: 'fake:drv' });
    await f.svc.saveVehicle(f.admin, { id: v.id, name: 'Tom car 2', seats: 6, endsAt: 'address', endsAddress: '', endsPlaceId: null });
    expect(await f.bus.getVehicle(v.id)).toMatchObject({ name: 'Tom car 2', seats: 6, endsAt: 'address', endsAddress: '12 Driver St, Testville QLD', endsPlaceId: 'fake:drv' });
    await f.svc.saveVehicle(f.admin, { id: v.id, name: 'Tom car 2', seats: 6, endsAt: 'address', endsAddress: null, endsPlaceId: null, archived: true });
    expect(await f.bus.getVehicle(v.id)).toMatchObject({ archived: true, endsAt: 'address', endsPlaceId: 'fake:drv' });
    const w = await f.svc.saveVehicle(f.admin, { name: 'New', seats: 4, endsAt: 'church' });
    await expect(f.svc.saveVehicle(f.admin, { id: w.id, name: 'New', seats: 4, endsAt: 'address', endsAddress: null, endsPlaceId: null })).rejects.toMatchObject({ statusCode: 400 });
  });
});
