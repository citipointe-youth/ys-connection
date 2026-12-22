// L7 (round 2026-12): the car log (T-5, G2-1/3/11), dropped elsewhere (G2-12) and the closed deletes (G2-9).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { busFixture, FRI_7PM } from './helpers/bus-fixtures';
import type { BusCtx } from '../services/bus.service';
import type { Actor } from '../core/entities/user';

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

describe('Y19: a car that has driven stays on', () => {
  it('Y19: a logged car, and a car with one student home, are not turned off', async () => {
    const w = await world();
    await w.svc.saveCarLog(w.me, { note: 'Van log' }); // Van: logged, nobody home
    await w.svc.setDropped(w.admin, w.b.id, { dropped: true }); // Ute: no log, one home
    const runId = (await w.svc.getRun(w.admin)).run.id;
    const state = async () => [await w.bus.listRunVehicles(runId), await w.bus.listRunRiders(runId), (await w.bus.getRun(runId))!.version];
    const before = await state();
    for (const id of [w.van, w.ute]) await expect(w.svc.updateRunVehicle(w.admin, id, { running: false }))
      .rejects.toMatchObject({ statusCode: 400, message: 'This car has already driven tonight' });
    expect(await state()).toEqual(before);
    expect(await w.svc.updateRunVehicle(w.admin, w.van, { leaderIds: ['L1', 'L3'] })).toMatchObject({ leaderIds: ['L1', 'L3'], running: true }); // any other edit still saves
    const fleet = (await w.svc.getRun(w.admin)).fleet.find((v) => v.name === 'Van')!;
    await w.svc.saveVehicle(w.admin, { ...fleet, name: 'Van 2' }); // a rename goes through the fleet car
    expect((await w.svc.getRun(w.admin)).vehicles.find((v) => v.id === w.van)).toMatchObject({ name: 'Van 2', running: true });
  });
  it('Y19: archiving a car with one student home keeps it, and them, on tonight', async () => {
    const w = await world();
    await w.svc.setDropped(w.admin, w.b.id, { dropped: true });
    const fleet = (await w.svc.getRun(w.admin)).fleet.find((v) => v.name === 'Ute')!;
    await w.svc.saveVehicle(w.admin, { ...fleet, archived: true });
    expect((await w.svc.getRun(w.admin)).vehicles.some((v) => v.id === w.ute)).toBe(true);
    expect((await w.bus.getRunRider(w.b.id))!.runVehicleId).toBe(w.ute);
  });
  it('a car with no log and nobody home turns off as today', async () => {
    const w = await world();
    await w.svc.setDropped(w.admin, w.a.id, { dropped: true }); // home in the other car does not count
    expect((await w.svc.updateRunVehicle(w.admin, w.ute, { running: false })).running).toBe(false);
    expect((await w.bus.getRunRider(w.b.id))!.runVehicleId).toBeNull();
  });
});

describe('setElsewhere', () => {
  it('saves and clears the note; writes no address; leaves snapAddress and droppedAt', async () => {
    const w = await world();
    const before = { addrs: (await w.bus.listAddresses({ studentId: 's1' })).length, r: (await w.bus.getRunRider(w.a.id))! };
    const v = await w.svc.setElsewhere(w.me, w.a.id, { note: 'At the park on Sample St' });
    expect(v.droppedElsewhere).toBeNull(); // PM-4: the Board reply is redacted for every login; the note is stored
    const after = (await w.bus.getRunRider(w.a.id))!;
    expect([after.droppedElsewhere, after.snapAddress, after.droppedAt]).toEqual(['At the park on Sample St', before.r.snapAddress, before.r.droppedAt]);
    expect((await w.bus.listAddresses({ studentId: 's1' })).length).toBe(before.addrs);
    expect((await w.svc.setElsewhere(w.me, w.a.id, { note: null })).droppedElsewhere).toBeNull();
    expect((await w.bus.getRunRider(w.a.id))!.droppedElsewhere).toBeNull();
  });
  it('any Bus login, any car; the note is stored', async () => {
    const w = await world();
    await w.svc.setElsewhere(w.me, w.b.id, { note: 'Corner shop' }); // b is on L2's car
    expect((await w.bus.getRunRider(w.b.id))!.droppedElsewhere).toBe('Corner shop'); // PM-4: the Board view no longer carries the free text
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
  it('step-6: saveCarLog and myCar read the run vehicles once each for the view and the raw row', async () => {
    const w = await world();
    const spy = vi.spyOn(w.bus, 'listRunVehicles');
    await w.svc.myCar(w.me);
    const mine = spy.mock.calls.length;
    spy.mockClear();
    await w.svc.saveCarLog(w.me, { note: 'n' });
    expect(spy).toHaveBeenCalledTimes(mine + 1); // mine + 3 before the view and the raw row shared one read (PM-4: one fewer redaction lookup)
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
    await expect(w.svc.saveCarLog(late, { note: 'Later' })).rejects.toMatchObject({ statusCode: 400, message: 'That drop home night is finished' });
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
  it('Y5: a mistaken guest is kept as not riding, on a logged car and on an unlogged one', async () => {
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
    const off = await add();
    await w.svc.moveRider(w.admin, off.r.id, { runVehicleId: w.ute });
    await w.svc.removeRider(w.admin, off.r.id);
    expect((await w.bus.getRunRider(off.r.id))!.notRiding).toBe(true);
    expect(await w.bus.getGuest(off.g.id)).not.toBeNull();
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

// L7 fixer (review-L7-fable, review-L7-T3): integrity of the drop-off note and the car log.
describe('L7 fixer: dropped elsewhere and car log integrity', () => {
  // Student leader (operator 2026-12-17) has no Bus screen: `jr` is a quad login acting as that leader; `sl` is the refused login.
  const jr = (leaderId: string, over: Partial<BusCtx> = {}): BusCtx => ({
    actor: { id: 'u-jr', role: 'quad', displayName: 'JR', grade: null, quad: null, leaderId: null } as unknown as Actor,
    asLeaderId: leaderId, localNow: FRI_7PM, ...over });
  const sl = (leaderId: string): BusCtx => ({
    actor: { id: 'u-sl', role: 'leader', displayName: 'SL', grade: null, quad: null, leaderId } as unknown as Actor,
    asLeaderId: null, localNow: FRI_7PM });
  const rawOf = async (w: Awaited<ReturnType<typeof world>>, id: string) =>
    (await w.bus.listRunVehiclesOf((await w.bus.listRuns()).map((r) => r.id))).find((v) => v.id === id)!;

  it('fable #1: a finished bus night refuses a dropped elsewhere change; the note stays', async () => {
    const w = await world();
    await w.svc.setElsewhere(w.me, w.a.id, { note: 'Park' });
    const late = { ...w.me, localNow: WED, tripDate: '2026-10-09' };
    await expect(w.svc.setElsewhere(late, w.a.id, { note: null })).rejects.toMatchObject({ statusCode: 400, message: 'That drop home night is finished' });
    expect((await w.bus.getRunRider(w.a.id))!.droppedElsewhere).toBe('Park');
  });
  it('fable #2: each dropped-elsewhere write leaves an edit row naming who', async () => {
    const w = await world();
    await expect(w.svc.setElsewhere(jr('L1'), w.b.id, { note: null })).resolves.toBeTruthy(); // PM-1: b is on L2's car, any login may mark it
    await w.svc.setElsewhere(jr('L1'), w.a.id, { note: 'Corner shop' });
    const run = (await w.svc.getRun(w.admin)).run;
    const edits = await w.bus.listRunEdits([run.id]);
    expect(edits.map((e) => [e.by, e.detail]).sort()).toEqual([['Tom', 'Jess Tranfake: dropped elsewhere set'], ['Tom', 'Sam Odefake: dropped elsewhere cleared']]); // PM-1: the first write on L2's car is allowed and logged too
    expect(JSON.stringify(edits)).not.toContain('Corner shop');
  });
  it('fable #3: a save made from an older log is refused (409) and the newer log stays', async () => {
    const w = await world();
    await w.svc.updateRunVehicle(w.admin, w.van, { leaderIds: ['L1', 'L4'] });
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-09T09:00:00.000Z'));
    const first = (await w.svc.saveCarLog(w.me, { note: 'A', base: null })).log!;
    vi.setSystemTime(new Date('2026-10-09T09:05:00.000Z'));
    await w.svc.saveCarLog(w.ctx('quad', 'L4'), { note: 'B', base: first.savedAt });
    await expect(w.svc.saveCarLog(w.me, { note: 'A again', base: first.savedAt })).rejects.toMatchObject({ statusCode: 409, message: 'Changed by Ben. Check and save again.' });
    expect((await rawOf(w, w.van)).carLog!.note).toBe('B');
    await expect(w.svc.saveCarLog(w.me, { note: 'first', base: null })).rejects.toMatchObject({ statusCode: 409 }); // a log exists now
    expect((await w.svc.saveCarLog(w.me, { note: 'No base' })).log!.note).toBe('No base'); // an older phone sends none: saved as before
  });
  it('review T3 #2: a student leader login is refused (403) on the car log routes and cannot reach a log through as', async () => {
    const w = await world();
    await w.svc.saveCarLog(w.me, { note: 'L1 log' });
    const spoof = { ...sl('L3'), asLeaderId: 'L1' };
    await expect(w.svc.saveCarLog(spoof, { note: 'x' })).rejects.toMatchObject({ statusCode: 403 });
    await expect(w.svc.myCar(spoof)).rejects.toMatchObject({ statusCode: 403 });
    await expect(w.svc.myLogs(spoof)).rejects.toMatchObject({ statusCode: 403 });
    expect((await rawOf(w, w.van)).carLog!.note).toBe('L1 log');
  });
  it('review T3 #4: car log limits give 400 and leave the stored log alone', async () => {
    const w = await world();
    await w.svc.saveCarLog(w.me, { note: 'Kept' });
    for (const bad of [{ note: 'x'.repeat(501) }, { warnings: Array.from({ length: 31 }, () => ({ kind: 'alone', note: '' })) },
      { warnings: [{ kind: 'alone', note: 'x'.repeat(301) }] }, { warnings: [{ kind: 'x', note: '' }] }])
      await expect(w.svc.saveCarLog(w.me, bad)).rejects.toMatchObject({ statusCode: 400 });
    expect((await rawOf(w, w.van)).carLog!.note).toBe('Kept');
  });
  it('review T3 #5: My car still shows the dropped elsewhere note', async () => {
    const w = await world();
    await w.svc.setElsewhere(w.me, w.a.id, { note: 'Park' });
    expect((await w.svc.myCar(jr('L1'))).stops.find((s) => s.id === w.a.id)!.droppedElsewhere).toBe('Park');
  });
  it('fable #8: a guest in a saved log, later moved to Unassigned, is not hard-deleted', async () => {
    const w = await world();
    const g = await w.svc.createGuest(w.admin, { firstName: 'Casey', lastName: 'Dummyton', grade: 9, gender: 'male', phone: null });
    const r = await w.svc.addRider(w.admin, { guestId: g.id, newAddress: { label: 'Home', address: '5 Sample St, Testville', placeId: 'fake:g5' } });
    await w.svc.moveRider(w.admin, r.id, { runVehicleId: w.van });
    await w.svc.saveCarLog(w.me, {});
    await w.svc.moveRider(w.admin, r.id, { runVehicleId: null });
    await w.svc.removeRider(w.admin, r.id);
    expect((await w.bus.getRunRider(r.id))!.notRiding).toBe(true);
    expect(await w.bus.getGuest(g.id)).not.toBeNull();
  });
  it('fable #8: linkGuest keeps the guest row that is in a saved log when both rows are on cars', async () => {
    const w = await world();
    const g = await w.svc.createGuest(w.admin, { firstName: 'Casey', lastName: 'Codeman', grade: 10, gender: 'male', phone: null });
    const gr = await w.svc.addRider(w.admin, { guestId: g.id, newAddress: { label: 'Home', address: '6 Sample St, Testville', placeId: 'fake:g6' } });
    await w.svc.moveRider(w.admin, gr.id, { runVehicleId: w.van });
    await w.svc.saveCarLog(w.me, {});
    const sr = await w.rider('s3');
    await w.svc.moveRider(w.admin, sr.id, { runVehicleId: w.ute });
    await w.svc.linkGuest(w.admin, g.id, { studentId: 's3' });
    expect(await w.bus.getRunRider(sr.id)).toBeNull();
    expect(await w.bus.getRunRider(gr.id)).toMatchObject({ studentId: 's3', guestId: null });
  });
});

describe('LL-2 log a lift on another day', () => {
  const WED = '2026-10-07'; // two days before tonight's bus night (Fri 2026-10-09)
  const hist = (f: Awaited<ReturnType<typeof busFixture>>) => f.svc.history({ ...f.admin, localNow: '2026-10-16T19:00' });
  it('shows in history as a car log named Lift, with no stops or address; lastChangeBy is the caller', async () => {
    const f = await busFixture();
    const out = await f.svc.logLift(f.ctx('quad', 'L1'), { date: WED, studentIds: ['s1', 's2'], note: 'Home from the movies' });
    expect(out).toMatchObject({ ok: true, skipped: [] });
    const log = (await hist(f)).logs.find((l) => l.date === WED)!;
    expect(log).toMatchObject({ car: 'Lift', leaders: ['Tom'], loggedAt: expect.any(String), note: 'Home from the movies' });
    expect(log.riderIds).toHaveLength(2);
    const run = (await f.bus.getRunByDate(WED))!;
    expect(run.lastChangeBy).toBe('Tom');
    expect((await f.bus.listRunRiders(run.id)).every((r) => r.stopOrder === null && r.snapAddress === '')).toBe(true);
  });
  it('a second log by the same driver on the date merges into that car; a different driver gets their own', async () => {
    const f = await busFixture();
    const a = await f.svc.logLift(f.ctx('quad', 'L1'), { date: WED, studentIds: ['s1'] });
    const b = await f.svc.logLift(f.ctx('quad', 'L1'), { date: WED, studentIds: ['s2', 's1'], note: 'Second' });
    expect(b.runVehicleId).toBe(a.runVehicleId);
    const c = await f.svc.logLift(f.ctx('quad', 'L2'), { date: WED, studentIds: ['s3'] });
    expect(c.runVehicleId).not.toBe(a.runVehicleId);
    const logs = (await hist(f)).logs.filter((l) => l.date === WED);
    expect(logs).toHaveLength(2);
    expect(logs.find((l) => l.runVehicleId === a.runVehicleId)).toMatchObject({ note: 'Second' });
    expect(logs.find((l) => l.runVehicleId === a.runVehicleId)!.riderIds).toHaveLength(2);
  });
  it('I4: a second log into a car with co-leaders keeps them and sizes the seats from all of them', async () => {
    const f = await busFixture();
    const me = f.ctx('quad', 'L1');
    const a = await f.svc.logLift(me, { date: WED, studentIds: ['s1'] });
    const run = (await f.bus.getRunByDate(WED))!;
    const raw = (await f.bus.listRunVehicles(run.id)).find((x) => x.id === a.runVehicleId)!;
    await f.bus.saveRunVehicle({ ...raw, leaderIds: ['L1', 'L2'], seats: 4 }); // capacity 2
    await f.svc.logLift(me, { date: WED, studentIds: ['s1'] });
    expect((await f.bus.listRunVehicles(run.id)).find((x) => x.id === a.runVehicleId)!.leaderIds).toEqual(['L1', 'L2']);
    await expect(f.svc.logLift(me, { date: WED, studentIds: ['s2', 's3'] })).rejects.toMatchObject({ statusCode: 400, message: 'That car is full' });
  });
  it('M3: a calendar-invalid date is a 400; a merge that overflows the car creates no rider rows', async () => {
    const f = await busFixture();
    const me = f.ctx('quad', 'L1');
    const march = { ...me, localNow: '2026-03-05T19:00' };
    await expect(f.svc.logLift(march, { date: '2026-02-30', studentIds: ['s1'] })).rejects.toMatchObject({ statusCode: 400, message: 'Bad date' });
    const proto = (await f.students.findById('s1'))!;
    const ids = Array.from({ length: 15 }, (_, i) => 'x' + i);
    for (const id of [...ids, 'late']) await f.students.save({ ...proto, id });
    await f.svc.logLift(me, { date: WED, studentIds: ids });
    await expect(f.svc.logLift(me, { date: WED, studentIds: ['late'] })).rejects.toMatchObject({ statusCode: 400, message: 'That car is full' });
    const run = (await f.bus.getRunByDate(WED))!;
    expect((await f.bus.listRunRiders(run.id)).some((r) => r.studentId === 'late')).toBe(false);
  });
  it('a student already in another car that date is skipped and named back, never moved', async () => {
    const f = await busFixture();
    const l1 = await f.svc.logLift(f.ctx('quad', 'L1'), { date: WED, studentIds: ['s1'] });
    const out = await f.svc.logLift(f.ctx('quad', 'L2'), { date: WED, studentIds: ['s1', 's2'] });
    expect(out.skipped).toEqual([{ name: 'Jess Tranfake', car: 'Lift' }]);
    const run = (await f.bus.getRunByDate(WED))!;
    const rows = await f.bus.listRunRiders(run.id);
    expect(rows.find((r) => r.studentId === 's1')!.runVehicleId).toBe(l1.runVehicleId);
    expect(rows.find((r) => r.studentId === 's2')!.runVehicleId).toBe(out.runVehicleId);
    await expect(f.svc.logLift(f.ctx('quad', 'L3'), { date: WED, studentIds: ['s1'] })).rejects.toMatchObject({ statusCode: 400 }); // nobody left, nothing saved
  });
  it('validation: 16 students, no students, bad dates, tonight, nobody named as driver', async () => {
    const f = await busFixture();
    const me = f.ctx('quad', 'L1');
    await expect(f.svc.logLift(me, { date: WED, studentIds: Array.from({ length: 16 }, (_, i) => 's' + i) })).rejects.toMatchObject({ statusCode: 400 });
    await expect(f.svc.logLift(me, { date: WED, studentIds: [] })).rejects.toMatchObject({ statusCode: 400 });
    await expect(f.svc.logLift(me, { date: '2026-09-20', studentIds: ['s1'] })).rejects.toMatchObject({ statusCode: 400 });
    await expect(f.svc.logLift(me, { date: '2026-10-10', studentIds: ['s1'] })).rejects.toMatchObject({ statusCode: 400 });
    await expect(f.svc.logLift(me, { date: '2026-10-09', studentIds: ['s1'] })).rejects.toMatchObject({ statusCode: 400, message: 'Use the Board for tonight' });
    await expect(f.svc.logLift(f.admin, { date: WED, studentIds: ['s1'] })).rejects.toMatchObject({ statusCode: 400 }); // no "I am"
    await expect(f.svc.logLift(me, { date: WED, studentIds: ['nope'] })).rejects.toMatchObject({ statusCode: 404 });
    expect(await f.bus.getRunByDate(WED)).toBeNull(); // nothing created by a refused call
    await expect(f.svc.logLift(f.admin, { date: WED, studentIds: ['s1'], driverLeaderId: 'L2' })).resolves.toMatchObject({ ok: true }); // a named driver
  });
  it('a lift never touches tonight\'s Board', async () => {
    const f = await busFixture();
    await f.svc.logLift(f.ctx('quad', 'L1'), { date: WED, studentIds: ['s1'] });
    const v = await f.svc.getRun(f.admin);
    expect(v.vehicles.some((x) => x.name === 'Lift')).toBe(false);
    expect(v.riders).toHaveLength(0);
  });
});
