// L7 (round 2026-12): the car log (T-5, G2-1/3/11), dropped elsewhere (G2-12) and the closed deletes (G2-9).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { busFixture, FRI_7PM } from './helpers/bus-fixtures';

const WED = '2026-10-14T19:00'; // last bus night = Fri 2026-10-09
afterEach(() => { vi.useRealTimers(); });

async function world() {
  const f = await busFixture();
  const van = await f.car('Van', 8, ['L1']);
  const ute = await f.car('Ute', 4, ['L2']);
  const a = await f.rider('s1'), b = await f.rider('s2');
  await f.svc.moveRider(f.admin, a.id, { runVehicleId: van });
  await f.svc.moveRider(f.admin, b.id, { runVehicleId: ute });
  return { ...f, van, ute, a, b, me: f.ctx('quad', 'L1') };
}

describe('setElsewhere', () => {
  it('saves and clears the note; writes no address; leaves snapAddress and droppedAt', async () => {
    const w = await world();
    const before = { addrs: (await w.bus.listAddresses({ studentId: 's1' })).length, r: (await w.bus.getRunRider(w.a.id))! };
    const v = await w.svc.setElsewhere(w.me, w.a.id, { note: 'At the park on Sample St' });
    expect(v.droppedElsewhere).toBe('At the park on Sample St');
    const after = (await w.bus.getRunRider(w.a.id))!;
    expect([after.droppedElsewhere, after.snapAddress, after.droppedAt]).toEqual(['At the park on Sample St', before.r.snapAddress, before.r.droppedAt]);
    expect((await w.bus.listAddresses({ studentId: 's1' })).length).toBe(before.addrs);
    expect((await w.svc.setElsewhere(w.me, w.a.id, { note: null })).droppedElsewhere).toBeNull();
    expect((await w.bus.getRunRider(w.a.id))!.droppedElsewhere).toBeNull();
  });
  it('any Bus login, any car; getRun carries droppedElsewhere', async () => {
    const w = await world();
    await w.svc.setElsewhere(w.me, w.b.id, { note: 'Corner shop' }); // b is on L2's car
    expect((await w.svc.getRun(w.admin)).riders.find((r) => r.id === w.b.id)!.droppedElsewhere).toBe('Corner shop');
  });
  it('an unknown rider is 404; an over-long note is 400', async () => {
    const w = await world();
    await expect(w.svc.setElsewhere(w.me, 'nope', { note: 'x' })).rejects.toMatchObject({ statusCode: 404 });
    await expect(w.svc.setElsewhere(w.me, w.a.id, { note: 'x'.repeat(201) })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('saveCarLog', () => {
  const rawOf = async (w: Awaited<ReturnType<typeof world>>, id: string) =>
    (await w.bus.listRunVehiclesOf((await w.bus.listRuns()).map((r) => r.id))).find((v) => v.id === id)!;

  it('first save stamps loggedAt/loggedBy/savedAt; a second keeps the first two and moves savedAt', async () => {
    const w = await world();
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-09T09:00:00.000Z'));
    const out = await w.svc.saveCarLog(w.me, { note: 'Quiet night' });
    expect(out.log).toMatchObject({ loggedAt: '2026-10-09T09:00:00.000Z', loggedBy: 'Tom', savedAt: '2026-10-09T09:00:00.000Z', savedBy: 'Tom', note: 'Quiet night', stale: false });
    vi.setSystemTime(new Date('2026-10-09T09:05:00.000Z'));
    await w.svc.updateRunVehicle(w.admin, w.van, { leaderIds: ['L1', 'L4'] });
    await w.svc.saveCarLog(w.ctx('quad', 'L4'), { note: 'Second' });
    const raw = await rawOf(w, w.van);
    expect([raw.loggedAt, raw.loggedBy, raw.carLog!.savedAt, raw.carLog!.note])
      .toEqual(['2026-10-09T09:00:00.000Z', 'Tom', '2026-10-09T09:05:00.000Z', 'Second']);
    // Review T3 #1: the later save names who made it, not the first logger.
    expect(raw.carLog!.savedBy).toBe('Ben');
    expect((await w.svc.myCar(w.ctx('quad', 'L4'))).log).toMatchObject({ loggedBy: 'Tom', savedBy: 'Ben' });
    expect(raw.carLog!.riderIds).toEqual([w.a.id]);
  });
  it('snapshots the live warnings with their notes; a note for a warning that no longer applies is dropped', async () => {
    const w = await world(); // van: L1 (male) alone with s1 (female), no consent form
    await w.svc.saveCarLog(w.me, { warnings: [{ kind: 'alone', riderId: null, note: 'Mum followed' },
      { kind: 'consent', riderId: 'gone', note: 'stale' }, { kind: 'consent', riderId: w.a.id, note: 'Form coming' }] });
    expect((await rawOf(w, w.van)).carLog!.warnings).toEqual([
      { kind: 'alone', riderId: null, note: 'Mum followed' }, { kind: 'female', riderId: null, note: null },
      { kind: 'consent', riderId: w.a.id, note: 'Form coming' }]);
    expect((await w.svc.myCar(w.me)).warnings).toEqual((await rawOf(w, w.van)).carLog!.warnings);
  });
  it('myCar: stale once another rider is put on the car', async () => {
    const w = await world();
    await w.svc.saveCarLog(w.me, {});
    expect((await w.svc.myCar(w.me)).log!.stale).toBe(false);
    await w.svc.moveRider(w.admin, w.b.id, { runVehicleId: w.van });
    const mc = await w.svc.myCar(w.me);
    expect(mc.log!.stale).toBe(true);
    expect(mc.warnings.map((x) => x.kind)).toEqual(['female', 'consent', 'consent']); // two riders: no longer alone; still no female adult
  });
  it('not on any car: 404; no "I am": 400', async () => {
    const w = await world();
    await expect(w.svc.saveCarLog(w.ctx('quad', 'L3'), {})).rejects.toMatchObject({ statusCode: 404, message: 'No car to log' });
    await expect(w.svc.saveCarLog(w.ctx('quad'), {})).rejects.toMatchObject({ statusCode: 400, message: 'Choose who you are first' });
  });
  it('review S1: a finished bus night is refused and its log is unchanged', async () => {
    const w = await world();
    await w.svc.saveCarLog(w.me, { note: 'On the night' });
    const late = { ...w.ctx('quad', 'L1'), localNow: WED, tripDate: '2026-10-09' };
    await expect(w.svc.saveCarLog(late, { note: 'Later' })).rejects.toMatchObject({ statusCode: 400, message: 'That bus night is finished' });
    expect((await rawOf(w, w.van)).carLog!.note).toBe('On the night');
  });
  it('a dated trip 3 days back is accepted and the trip car is the one logged (Review Focus 3)', async () => {
    const w = await world();
    const trip = { ...w.ctx('quad', 'L2'), localNow: FRI_7PM, tripDate: '2026-10-06' };
    const own = await w.svc.saveOwnCar(trip, { car: { name: 'Sample car', seats: 5, endsAt: 'church' }, riderIds: [], newRiders: [{ studentId: 's3' }] });
    await w.svc.saveCarLog(trip, { note: 'Trip log' });
    expect((await rawOf(w, own.id)).carLog!.note).toBe('Trip log');
    expect((await rawOf(w, w.ute)).carLog).toBeNull(); // L2's car tonight
  });
  it('with busConsentForm off there is no consent warning', async () => {
    const w = await world();
    const cur = (await w.settings.getSettings()).ministryConfig;
    await w.settings.updateSettings({ ministryConfig: { ...cur, modules: { ...cur.modules, busConsentForm: false } } });
    expect((await w.svc.myCar(w.me)).warnings.map((x) => x.kind)).toEqual(['alone', 'female']);
  });
});

describe('G2-9 deletes: a logged car keeps its riders', () => {
  const KEEP = 'This trip has a saved car log, so it stays on record.';
  const ownCar = { name: 'Sample car', seats: 5, endsAt: 'church' as const };
  const runRows = async (w: Awaited<ReturnType<typeof world>>) => {
    const ids = (await w.bus.listRuns()).map((r) => r.id);
    return { rvs: await w.bus.listRunVehiclesOf(ids), riders: await w.bus.listRunRidersOf(ids) };
  };

  it('removeOwnCar on a logged dated trip: 400, car and riders stay; also for a coordinator', async () => {
    const w = await world();
    const trip = { ...w.ctx('quad', 'L3'), tripDate: '2026-10-06' };
    const own = await w.svc.saveOwnCar(trip, { car: ownCar, riderIds: [], newRiders: [{ studentId: 's3' }] });
    await w.svc.saveCarLog(trip, { note: 'Trip' });
    await expect(w.svc.removeOwnCar(trip)).rejects.toMatchObject({ statusCode: 400, message: KEEP });
    await expect(w.svc.removeOwnCar({ ...w.admin, tripDate: '2026-10-06' }, 'L3')).rejects.toMatchObject({ statusCode: 400, message: KEEP });
    const { rvs, riders } = await runRows(w);
    expect(rvs.find((v) => v.id === own.id)!.carLog!.note).toBe('Trip');
    expect(riders.filter((r) => r.runVehicleId === own.id).map((r) => r.studentId)).toEqual(['s3']);
  });
  it('review S3: the same on a bus night', async () => {
    const w = await world();
    const me = w.ctx('quad', 'L3');
    const c = await w.rider('s3');
    const own = await w.svc.saveOwnCar(me, { car: ownCar, riderIds: [c.id] });
    await w.svc.saveCarLog(me, {});
    await expect(w.svc.removeOwnCar(me)).rejects.toMatchObject({ statusCode: 400, message: KEEP });
    const { rvs, riders } = await runRows(w);
    expect(rvs.find((v) => v.id === own.id)!.carLog).not.toBeNull();
    expect(riders.find((r) => r.id === c.id)!.runVehicleId).toBe(own.id);
  });
  it('an unlogged own car is still removed as today', async () => {
    const w = await world();
    const me = w.ctx('quad', 'L3');
    const c = await w.rider('s3');
    const own = await w.svc.saveOwnCar(me, { car: ownCar, riderIds: [c.id] });
    await w.svc.removeOwnCar(me);
    const { rvs, riders } = await runRows(w);
    expect(rvs.some((v) => v.id === own.id)).toBe(false);
    expect(riders.find((r) => r.id === c.id)!.runVehicleId).toBeNull();
  });
  it('review S3: archiving a logged fleet car keeps tonight\'s run car, riders and log; next week has no car', async () => {
    const w = await world();
    await w.svc.saveCarLog(w.me, { note: 'Van log' });
    const fleet = (await w.svc.getRun(w.admin)).fleet.find((v) => v.name === 'Van')!;
    await w.svc.saveVehicle(w.admin, { ...fleet, archived: true });
    const { rvs, riders } = await runRows(w);
    expect(rvs.find((v) => v.id === w.van)!.carLog!.note).toBe('Van log');
    expect(riders.find((r) => r.id === w.a.id)!.runVehicleId).toBe(w.van);
    const next = await w.svc.getRun({ ...w.admin, localNow: '2026-10-16T19:00' });
    expect(next.vehicles.some((v) => v.vehicleId === fleet.id)).toBe(false);
  });
  it('archiving an unlogged fleet car unassigns and deletes as today', async () => {
    const w = await world();
    const fleet = (await w.svc.getRun(w.admin)).fleet.find((v) => v.name === 'Van')!;
    await w.svc.saveVehicle(w.admin, { ...fleet, archived: true });
    const { rvs, riders } = await runRows(w);
    expect(rvs.some((v) => v.id === w.van)).toBe(false);
    expect(riders.find((r) => r.id === w.a.id)!.runVehicleId).toBeNull();
  });
  it('a mistaken guest on a logged car is kept as not riding; on an unlogged car the hard delete stays', async () => {
    const w = await world();
    const add = async () => {
      const g = await w.svc.createGuest(w.admin, { firstName: 'Casey', lastName: 'Dummyton', grade: 9, gender: 'male', phone: null });
      return { g, r: await w.svc.addRider(w.admin, { guestId: g.id, newAddress: { label: 'Home', address: '1 Sample St, Testville', placeId: 'fake:g' } }) };
    };
    const kept = await add();
    await w.svc.moveRider(w.admin, kept.r.id, { runVehicleId: w.van });
    await w.svc.saveCarLog(w.me, {});
    await w.svc.removeRider(w.admin, kept.r.id);
    expect((await w.bus.getRunRider(kept.r.id))!.notRiding).toBe(true);
    expect(await w.bus.getGuest(kept.g.id)).not.toBeNull();
    const gone = await add();
    await w.svc.moveRider(w.admin, gone.r.id, { runVehicleId: w.ute });
    await w.svc.removeRider(w.admin, gone.r.id);
    expect(await w.bus.getRunRider(gone.r.id)).toBeNull();
    expect(await w.bus.getGuest(gone.g.id)).toBeNull();
  });
  it('linkGuest: the guest row on a car stays (repointed), the unassigned student row goes; the opposite is unchanged', async () => {
    const w = await world();
    const g = await w.svc.createGuest(w.admin, { firstName: 'Casey', lastName: 'Codeman', grade: 10, gender: 'male', phone: null });
    const gr = await w.svc.addRider(w.admin, { guestId: g.id, newAddress: { label: 'Home', address: '2 Sample St, Testville', placeId: 'fake:g2' } });
    await w.svc.moveRider(w.admin, gr.id, { runVehicleId: w.van });
    const sr = await w.rider('s3'); // unassigned
    await w.svc.linkGuest(w.admin, g.id, { studentId: 's3' });
    expect(await w.bus.getRunRider(sr.id)).toBeNull();
    expect(await w.bus.getRunRider(gr.id)).toMatchObject({ studentId: 's3', guestId: null, wasGuest: true, runVehicleId: w.van });

    const g2 = await w.svc.createGuest(w.admin, { firstName: 'Jo', lastName: 'Codeman', grade: 10, gender: 'female', phone: null });
    const gr2 = await w.svc.addRider(w.admin, { guestId: g2.id, newAddress: { label: 'Home', address: '3 Sample St, Testville', placeId: 'fake:g3' } });
    const sr2 = await w.rider('s4');
    await w.svc.moveRider(w.admin, sr2.id, { runVehicleId: w.ute });
    await w.svc.linkGuest(w.admin, g2.id, { studentId: 's4' });
    expect(await w.bus.getRunRider(gr2.id)).toBeNull();
    expect((await w.bus.getRunRider(sr2.id))!.runVehicleId).toBe(w.ute);
  });
  it('guest purge leaves the rider rows, their names and the car log readable', async () => {
    const w = await world();
    const g = await w.svc.createGuest(w.admin, { firstName: 'Casey', lastName: 'Sample', grade: 9, gender: 'male', phone: null });
    const gr = await w.svc.addRider(w.admin, { guestId: g.id, newAddress: { label: 'Home', address: '4 Sample St, Testville', placeId: 'fake:g4' } });
    await w.svc.moveRider(w.admin, gr.id, { runVehicleId: w.van });
    await w.svc.saveCarLog(w.me, { note: 'Kept' });
    const old = new Date(Date.now() - 29 * 86_400_000).toISOString();
    await w.bus.saveGuest({ ...(await w.bus.getGuest(g.id))!, createdAt: old, lastRiddenAt: old });
    await w.svc.getRun(w.admin); // runs purgeGuests
    expect(await w.bus.getGuest(g.id)).toBeNull();
    expect((await w.bus.getRunRider(gr.id))!.snapName).toBe('Casey Sample');
    const { rvs } = await runRows(w);
    expect(rvs.find((v) => v.id === w.van)!.carLog).toMatchObject({ note: 'Kept', riderIds: expect.arrayContaining([gr.id]) });
    // T7: Past still names the purged guest in the car log's consent warning.
    const h = await w.svc.history({ ...w.admin, localNow: WED });
    expect(h.logs.find((l) => l.runVehicleId === w.van)!.warnings).toContainEqual({ kind: 'consent', name: 'Casey Sample', note: null });
  });
});
