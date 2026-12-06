// L7 (round 2026-12): the car log (T-5, G2-1/3/11), dropped elsewhere (G2-12) and the closed deletes (G2-9).
import { describe, it, expect } from 'vitest';
import { busFixture } from './helpers/bus-fixtures';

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
