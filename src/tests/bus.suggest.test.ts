import { describe, it, expect } from 'vitest';
import { busFixture, recordingRouting, stubRouting } from './helpers/bus-fixtures';
import { mergeMinistryConfig } from '../core/ministry-config';

// Places on a plane, distances in minutes. A drives church -> Jess -> Sam -> Riley -> church (Riley is far out);
// B drives church -> Mia -> church, and Mia lives right next to Riley.
const XY: Record<string, [number, number]> = { 'fake:church': [0, 0], 'fake:s1': [10, 0], 'fake:s2': [20, 0], 'fake:s3': [20, 30], 'fake:s4': [22, 32] };
const sec = (a: string, b: string) => Math.round(Math.hypot(XY[a]![0] - XY[b]![0], XY[a]![1] - XY[b]![1]) * 60);
const plane = () => recordingRouting(stubRouting({
  matrix: async (pairs) => pairs.map((p) => sec(p.from.placeId, p.to.placeId)),
  solve: async (p) => ({ skipped: [], routes: p.vehicles.map((v, vi) => {
    const ids = p.stops.filter((s) => s.allowedVehicles?.[0] === vi).map((s) => s.point.placeId).sort();
    if (!ids.length) return null;
    const pts = ['fake:church', ...ids, ...(v.end ? [v.end.placeId] : [])];
    const legsSec = pts.slice(1).map((x, i) => sec(pts[i]!, x));
    return { vehicle: vi, stops: ids.map((id) => p.stops.findIndex((s) => s.point.placeId === id)), legsSec, totalSec: legsSec.reduce((a, b) => a + b, 0), polyline: null, legPolylines: [] };
  }).filter((r): r is NonNullable<typeof r> => !!r) }),
}));

async function world(o: { aLeaders?: string[]; bLeaders?: string[]; bSeats?: number; pinMover?: boolean; minSave?: number; max?: number; church?: string } = {}) {
  const rec = plane();
  const f = await busFixture({ routing: rec.provider });
  const cfg = (await f.settings.getSettings()).ministryConfig;
  await f.settings.updateSettings({ ministryConfig: mergeMinistryConfig(cfg, { busMinistry: { suggestMinSaveMin: o.minSave ?? 5, suggestMax: o.max ?? 3,
    ...(o.church === '' ? { churchPlaceId: '' } : {}) } }) });
  const a = await f.car('Van A', 8, o.aLeaders ?? ['L1', 'L2']);
  const b = await f.car('Van B', o.bSeats ?? 8, o.bLeaders ?? ['L3', 'L4']);
  const ids: Record<string, string> = {};
  for (const [s, car] of [['s1', a], ['s2', a], ['s3', a], ['s4', b]] as const) {
    const r = await f.rider(s); ids[s] = r.id;
    await f.svc.moveRider(f.admin, r.id, { runVehicleId: car });
    if (!(o.pinMover && s === 's3')) { // hand moves pin; these tests want the planned (unpinned) state
      const row = (await f.bus.listRunRiders((await f.svc.getRun(f.admin)).run.id)).find((x) => x.id === r.id)!;
      await f.bus.saveRunRider({ ...row, pinned: false });
    }
  }
  return { f, rec, a, b, ids };
}
const ask = (f: Awaited<ReturnType<typeof busFixture>>) => f.svc.suggest(f.ctx('leader', 'L1'));

describe('Suggest moves (SG-1 to SG-6)', () => {
  it('suggests the far student into the nearby car, with the saving and the nearest student named', async () => {
    const { f, a, b, ids } = await world();
    const out = await ask(f);
    expect(out.unavailable).toBeUndefined();
    expect(out.moves).toHaveLength(1);
    const m = out.moves[0]!;
    expect(m).toMatchObject({ riderId: ids.s3, name: 'Riley Kimfake', grade: 10, fromCarId: a, toCarId: b, toCarName: 'Van B', nearName: 'Mia Leefake' });
    expect(m.savedMin).toBeGreaterThanOrEqual(5);
    expect(m.nearMin).toBeLessThanOrEqual(3);
    expect(out.version).toBe((await f.svc.getRun(f.admin)).run.version);
    // nothing moved
    expect((await f.rows()).find((r) => r.studentId === 's3')!.runVehicleId).toBe(a);
  });

  it('threshold: a saving under the minimum is left out, at the minimum it is in', async () => {
    const base = await world(); const saved = (await ask(base.f)).moves[0]!.savedMin;
    const hi = await world({ minSave: saved + 1 });
    expect((await ask(hi.f)).moves).toEqual([]);
    const eq = await world({ minSave: saved });
    expect((await ask(eq.f)).moves).toHaveLength(1);
  });

  it('never more than suggestMax, and a car is used by one row only', async () => {
    const w = await world({ max: 1 });
    expect((await ask(w.f)).moves.length).toBeLessThanOrEqual(1);
    const all = await world({ max: 10, minSave: 1 });
    const moves = (await ask(all.f)).moves;
    const cars = moves.flatMap((m) => [m.fromCarId, m.toCarId]);
    expect(new Set(cars).size).toBe(cars.length);
  });

  it('a girl never goes to a car with no female leader; a boy may; pinned students are never suggested', async () => {
    const boy = await world({ bLeaders: ['L1', 'L4'], aLeaders: ['L2', 'L3'] });
    expect((await ask(boy.f)).moves.map((m) => m.name)).toEqual(['Riley Kimfake']);
    const keep = { s1: XY['fake:s1']!, s3: XY['fake:s3']! };
    XY['fake:s1'] = [20, 30]; XY['fake:s3'] = [10, 0]; // now Jess (a girl) is the far one
    try {
      expect((await ask((await world({ bLeaders: ['L1', 'L4'] })).f)).moves).toEqual([]);
      expect((await ask((await world({ bLeaders: ['L3', 'L4'] })).f)).moves.map((m) => m.name)).toEqual(['Jess Tranfake']);
    } finally { XY['fake:s1'] = keep.s1; XY['fake:s3'] = keep.s3; }
    expect((await ask((await world({ pinMover: true })).f)).moves).toEqual([]);
  });

  it('no seat or no leader in the target car: no move', async () => {
    const full = await world({ bSeats: 3 }); // 3 seats - 2 leaders = 1 seat, Mia has it
    expect((await ask(full.f)).moves).toEqual([]);
    const leaderless = await world({ bLeaders: [] });
    expect((await ask(leaderless.f)).moves).toEqual([]);
  });

  it('nothing worth moving gives an empty list, not unavailable', async () => {
    const w = await world({ minSave: 60 });
    expect(await ask(w.f)).toMatchObject({ moves: [] });
    expect((await ask(w.f)).unavailable).toBeUndefined();
  });

  it('no church address: unavailable with the setup hint', async () => {
    const w = await world({ church: '' });
    const out = await ask(w.f);
    expect(out).toMatchObject({ moves: [], unavailable: true });
    expect(out.reason).toMatch(/church/i);
  });

  it('routing down: unavailable with the routing text, not an error', async () => {
    const f = await busFixture({ routing: stubRouting({ solve: async () => { throw new Error('boom'); } }) });
    const a = await f.car('Van A', 8, ['L1']);
    await f.svc.moveRider(f.admin, (await f.rider('s1')).id, { runVehicleId: a });
    const out = await f.svc.suggest(f.admin);
    expect(out).toMatchObject({ moves: [], unavailable: true });
    expect(out.reason).toBeTruthy();
  });

  it('Google work: solve once, one skip matrix per car, two pair lists, and at most 250 elements in all', async () => {
    const { f, rec } = await world();
    rec.calls.solve.length = 0; rec.calls.matrixCalls.length = 0; rec.calls.matrix = 0;
    await ask(f);
    expect(rec.calls.solve).toHaveLength(1);
    expect(rec.calls.matrixCalls).toHaveLength(2 + 2); // one skip matrix per car (A has 3 stops, B has 1), then the two lists
    const elements = (pairs: { from: { placeId: string }; to: { placeId: string } }[]) => {
      let n = 0;
      for (let i = 0; i < pairs.length; i += 25) { const ch = pairs.slice(i, i + 25); n += new Set(ch.map((p) => p.from.placeId)).size * new Set(ch.map((p) => p.to.placeId)).size; }
      return n;
    };
    const lists = rec.calls.matrixCalls.slice(2);
    for (const l of lists) expect(l.filter((p) => p.from.placeId === p.to.placeId)).toEqual([]); // M4: no self pairs
    expect(lists.reduce((s, l) => s + elements(l), 0)).toBeLessThanOrEqual(250);
    // a second tap on the same run version pays Google nothing more
    rec.calls.matrixCalls.length = 0; rec.calls.solve.length = 0;
    await ask(f);
    expect(rec.calls.matrixCalls).toHaveLength(0);
    expect(rec.calls.solve).toHaveLength(0);
  });

  it('a car with one student never gives one up; null grade and gender do not throw', async () => {
    const f = await busFixture({ routing: plane().provider });
    const a = await f.car('Van A', 8, ['L1']); const b = await f.car('Van B', 8, ['L3']);
    await f.svc.moveRider(f.admin, (await f.rider('s3')).id, { runVehicleId: a });
    await f.svc.moveRider(f.admin, (await f.rider('s4')).id, { runVehicleId: b });
    expect((await f.svc.suggest(f.admin)).moves).toEqual([]);
  });
  it('I1: a Google failure on the pair lists is unavailable, not an error', async () => {
    const { f, rec } = await world();
    const orig = rec.provider.matrix.bind(rec.provider);
    let n = 0;
    rec.provider.matrix = async (pairs, s) => { if (++n > 2) throw new Error('boom'); return orig(pairs, s); }; // the two skip matrices pass, the lists fail
    const out = await ask(f);
    expect(out).toMatchObject({ moves: [], unavailable: true });
    expect(out.reason).toBeTruthy();
  });

  it('M5: a night too big to check is unavailable with a reason, never an empty list', async () => {
    const f = await busFixture({ routing: stubRouting({
      matrix: async (pairs) => pairs.map((p) => (p.from.placeId === p.to.placeId ? 0 : 600)),
      solve: async (p) => ({ skipped: [], routes: p.vehicles.map((_v, vi) => {
        const idx = p.stops.map((s, i) => (s.allowedVehicles?.[0] === vi ? i : -1)).filter((i) => i >= 0);
        return idx.length ? { vehicle: vi, stops: idx, legsSec: idx.map(() => 900).concat(0), totalSec: idx.length * 900, polyline: null, legPolylines: [] } : null;
      }).filter((r): r is NonNullable<typeof r> => !!r) }),
    }) });
    const cars = [await f.car('Van A', 60, ['L1']), await f.car('Van B', 60, ['L2']), await f.car('Van C', 60, ['L3'])];
    const proto = (await f.students.findById('s1'))!;
    for (let i = 0; i < 130; i++) await f.students.save({ ...proto, id: 'b' + i });
    for (let i = 0; i < 130; i++) await f.svc.moveRider(f.admin, (await f.rider('b' + i)).id, { runVehicleId: cars[i % 3]! }); // 130 stops: over the 125-element list budget
    for (const r of await f.bus.listRunRiders((await f.svc.getRun(f.admin)).run.id)) await f.bus.saveRunRider({ ...r, pinned: false }); // hand moves pin; Suggest only looks at planned students
    const out = await f.svc.suggest(f.admin);
    expect(out).toMatchObject({ moves: [], unavailable: true });
    expect(out.reason).toMatch(/too many/i);
  });
});
