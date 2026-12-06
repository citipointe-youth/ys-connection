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
    expect(out.log).toMatchObject({ loggedAt: '2026-10-09T09:00:00.000Z', loggedBy: 'Tom', savedAt: '2026-10-09T09:00:00.000Z', note: 'Quiet night', stale: false });
    vi.setSystemTime(new Date('2026-10-09T09:05:00.000Z'));
    await w.svc.updateRunVehicle(w.admin, w.van, { leaderIds: ['L1', 'L4'] });
    await w.svc.saveCarLog(w.ctx('quad', 'L4'), { note: 'Second' });
    const raw = await rawOf(w, w.van);
    expect([raw.loggedAt, raw.loggedBy, raw.carLog!.savedAt, raw.carLog!.note])
      .toEqual(['2026-10-09T09:00:00.000Z', 'Tom', '2026-10-09T09:05:00.000Z', 'Second']);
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
