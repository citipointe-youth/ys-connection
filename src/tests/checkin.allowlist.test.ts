// CI-1: the door login (role `checkin`) reaches only the flagged routes. Runs through the REAL adapter with every
// handler replaced by a spy, so a 403 from a service gate alone could not pass this test.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { Route } from '../api/http/types';
import type { AuthService } from '../services/auth.service';
import type { Actor } from '../core/entities/user';
import { createApp } from '../api/http/express-adapter';
import { buildContainer } from '../container';
import { buildRoutes } from '../api/http/router';

const FLAGGED = [
  'GET /auth/me', 'GET /link/checkin', 'GET /link/status', 'POST /link/batch', 'GET /link/actions',
  'POST /intake/new-youth', 'POST /intake/new-people', 'GET /intake/new-people', 'DELETE /intake/new-people/:id',
  'GET /bus/lift', 'POST /bus/lift', 'GET /bus/places/autocomplete', 'GET /bus/places/details',
];
// auth: false routes: not in the loop (no session to fence).
const OPEN = ['POST /auth/login', 'POST /auth/renew', 'POST /auth/logout', 'GET /setup/status', 'POST /setup/admin', 'GET /settings', 'GET /manifest.json'];

const door = { id: 'u-door', role: 'checkin', displayName: 'Door', grade: null, quad: null } as unknown as Actor;
const spy = vi.fn(async () => ({ ok: true }));
const label = (r: Route) => `${r.method} ${r.path}`;

let server: Server;
let base = '';
let real: Route[] = [];
let spied: Route[] = [];

beforeAll(async () => {
  const { services } = await buildContainer();
  real = buildRoutes(services);
  spied = real.map((r) => ({ ...r, handler: spy }) as Route);
  const auth = { resolveToken: async (t: string) => (t === 'door' ? door : null) } as unknown as AuthService;
  server = createApp(spied, auth).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => spy.mockClear());

const call = (r: Route) => fetch(base + r.path.replace(/:\w+/g, 'x'),
  { method: r.method, headers: { authorization: 'Bearer door', 'x-door-name': 'Sample%20T', 'content-type': 'application/json' }, body: r.method === 'GET' ? undefined : '{}' });

describe('CI-1 checkin route allowlist (real adapter, spied handlers)', () => {
  it('the explicit auth:false list matches buildRoutes', () => {
    const open = real.filter((r) => !r.auth && !r.sync && !r.cron).map(label).sort();
    expect(open).toEqual([...OPEN].sort());
  });

  it('every unflagged auth route is 403 and its handler never runs', async () => {
    const blocked = real.filter((r) => r.auth && !r.allowCheckin);
    expect(blocked.length).toBeGreaterThan(100);
    for (const r of blocked) {
      spy.mockClear();
      const res = await call(r);
      expect([label(r), res.status]).toEqual([label(r), 403]);
      expect([label(r), spy.mock.calls.length]).toEqual([label(r), 0]);
    }
  });

  it('the auth:false routes are not fenced: a door token is not 403 and the handler runs (a reload still reads GET /settings)', async () => {
    for (const r of real.filter((x) => !x.auth && !x.sync && !x.cron)) {
      spy.mockClear();
      const res = await call(r);
      expect([label(r), res.status === 403]).toEqual([label(r), false]);
      expect([label(r), spy.mock.calls.length]).toEqual([label(r), 1]);
    }
  });

  it('exactly the listed routes are flagged, and each reaches its handler', async () => {
    const flagged = real.filter((r) => r.auth && r.allowCheckin);
    expect(flagged.map(label).sort()).toEqual([...FLAGGED].sort());
    for (const r of flagged) {
      spy.mockClear();
      await call(r);
      expect([label(r), spy.mock.calls.length]).toEqual([label(r), 1]);
    }
  });
});
