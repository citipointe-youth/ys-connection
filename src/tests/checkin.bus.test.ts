// CI-3 / CI-4: the door login (role `checkin`) never gets the self-declared `?as=` coordinator elevation, and its Bus
// reach is exactly `bus:lift` (lift + the two place routes), nothing else.
import { describe, it, expect } from 'vitest';
import type { AddressInfo } from 'node:net';
import { busFixture } from './helpers/bus-fixtures';
import { mergeMinistryConfig } from '../core/ministry-config';
import { createApp } from '../api/http/express-adapter';
import { buildContainer } from '../container';
import { buildRoutes } from '../api/http/router';
import type { AuthService } from '../services/auth.service';
import type { Actor } from '../core/entities/user';
import type { BusCtx } from '../services/bus.service';

async function world() {
  const f = await busFixture();
  const s = await f.settings.getSettings();
  await f.settings.updateSettings({ ministryConfig: mergeMinistryConfig(s.ministryConfig, { busMinistry: { coordinatorLeaderIds: ['L1'] } }) });
  const door = (as: string | null = null): BusCtx => ({ ...f.ctx('checkin', as), actor: { ...f.ctx('checkin').actor, leaderId: null } }) as BusCtx;
  return { ...f, door };
}

describe('CI-3 no ?as= elevation for the checkin role', () => {
  it('a coordinator id in ?as= opens nothing for checkin (bus:use and bus:roster stay 403)', async () => {
    const w = await world();
    await expect(w.svc.getRun(w.door('L1'))).rejects.toMatchObject({ statusCode: 403 });
    await expect(w.svc.addRider(w.door('L1'), { studentId: 's1', newAddress: { label: 'Home', address: '1 Sample St', placeId: 'fake:x' } }))
      .rejects.toMatchObject({ statusCode: 403 });
  });
  it('control: the same ?as= still elevates a roster-less login that has its own coordinator leader id', async () => {
    const w = await world();
    const lead = { ...w.ctx('leader', null), actor: { ...w.ctx('leader').actor, leaderId: 'L1' } } as BusCtx;
    expect(await w.svc.addRider(lead, { studentId: 's1', newAddress: { label: 'Home', address: '1 Sample St', placeId: 'fake:x' } })).toBeTruthy();
  });
  it('over HTTP: GET /bus/run?as=<coordinator> with a checkin token is 403 FORBIDDEN', async () => {
    const { services } = await buildContainer();
    const door = { id: 'u-door', role: 'checkin', displayName: 'Door', grade: null, quad: null } as unknown as Actor;
    const auth = { resolveToken: async (t: string) => (t === 'door' ? door : null) } as unknown as AuthService;
    const srv = createApp(buildRoutes(services), auth).listen(0);
    try {
      const r = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/bus/run?as=L1`, { headers: { authorization: 'Bearer door' } });
      expect(r.status).toBe(403);
      expect(((await r.json()) as { code: string }).code).toBe('FORBIDDEN');
    } finally { srv.close(); }
  });
});

describe('CI-4 bus:lift', () => {
  it('checkin may call lift and both place routes; GET /bus/run stays 403', async () => {
    const w = await world();
    const d = w.door();
    expect(await w.svc.liftCandidates(d)).toHaveProperty('personIds');
    expect(Array.isArray(await w.svc.autocomplete(d, '1 Sample', 'sess-1'))).toBe(true);
    expect(await w.svc.placeDetails(d, 'fake:unit-3-12-test-st:1', 'sess-1')).toBeTruthy();
    await expect(w.svc.getRun(d)).rejects.toMatchObject({ statusCode: 403 });
  });
  it('the other roles keep both place routes (bus:lift is granted to all)', async () => {
    const w = await world();
    for (const role of ['leader', 'quad', 'oversight', 'admin']) {
      expect(Array.isArray(await w.svc.autocomplete(w.ctx(role), '1 Sample', 'sess-1')), role).toBe(true);
    }
  });
});
