// Remembered phones (0080) through the real routes and adapter: the cookie, and when it is set and cleared. Fictional data.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { buildContainer, type Container } from '../container';
import { buildRoutes } from '../api/http/router';
import { createApp } from '../api/http/express-adapter';
import { InMemoryRememberedPhoneRepository } from '../repositories/in-memory';
import { hashPassword } from '../utils/crypto';
import type { User } from '../core/entities/user';

// Only the late test shortens the 20 s limit; every other request keeps it.
const limit = vi.hoisted(() => ({ ms: 0 }));
vi.mock('../utils/timeout', async (orig) => {
  const m = await orig<typeof import('../utils/timeout')>();
  return { ...m, withTimeout: <T>(p: Promise<T>, ms: number) => m.withTimeout(p, limit.ms || ms) };
});

const T = '2026-01-01T00:00:00.000Z', PW = 'correcthorse1';
const VALUE = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\\.[\\w-]{43}';
const CLEAR = 'ys_phone=; Path=/auth; HttpOnly; SameSite=Strict; Max-Age=0';
let c: Container, server: Server, base = '';

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-10-09T08:00:00Z') }); // Friday 6 pm: the door login is open
  c = await buildContainer();
  const passwordHash = await hashPassword(PW);
  for (const role of ['quad', 'oversight', 'checkin'] as const) {
    await c.repos.users.save({ id: `u-${role}`, displayName: 'Sample', email: role, role, grade: null, quad: role === 'quad' ? 'g79' : null,
      status: 'active', passwordHash, mustChangePassword: false, createdAt: T, updatedAt: T } as User);
  }
  server = createApp(buildRoutes(c.services), c.services.auth).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server?.close(); vi.useRealTimers(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const post = async (path: string, o: { body?: unknown; cookie?: string; token?: string; form?: boolean } = {}) => {
  const r = await fetch(base + path, { method: 'POST',
    headers: { 'content-type': o.form ? 'application/x-www-form-urlencoded' : 'application/json',
      ...(o.cookie !== undefined ? { cookie: `other=1; ys_phone=${o.cookie}` } : {}), ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) },
    body: o.form ? new URLSearchParams(o.body as Record<string, string>).toString() : JSON.stringify(o.body ?? {}) });
  return { status: r.status, set: r.headers.getSetCookie(), text: await r.text() };
};
const signIn = async (email = 'quad', cookie?: string) => {
  const r = await post('/auth/login', { body: { email, password: PW }, cookie });
  expect(r.status).toBe(200);
  return { ...r, body: JSON.parse(r.text), cookie: r.set[0]!.split(';')[0]!.split('=')[1]! };
};

describe('/auth/login', () => {
  it('sets the cookie with every attribute; the body has the token and the user only', async () => {
    const r = await signIn();
    expect(r.set).toHaveLength(1);
    expect(r.set[0]).toMatch(new RegExp(`^ys_phone=${VALUE}; Path=/auth; HttpOnly; SameSite=Strict; Max-Age=2592000$`));
    expect(Object.keys(r.body).sort()).toEqual(['token', 'user']);
    expect(r.text).not.toContain(r.cookie.split('.')[1]);
  });
  it('in production: the __Secure- name and Secure, on the clearing cookie too', async () => {
    vi.stubEnv('SESSION_SECRET', 'x'.repeat(40)); vi.stubEnv('VERCEL', '1');
    const r = await post('/auth/login', { body: { email: 'quad', password: PW } });
    expect(r.set[0]).toMatch(new RegExp(`^__Secure-ys_phone=${VALUE}; Path=/auth; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000$`));
    expect((await post('/auth/logout')).set).toEqual(['__Secure-ys_phone=; Path=/auth; HttpOnly; Secure; SameSite=Strict; Max-Age=0']);
    expect((await post('/auth/renew', { cookie: r.set[0]!.split(';')[0]!.split('=')[1] })).status).toBe(401); // the plain name is not read
  });
  it('Review Focus 1: a door sign-in clears the cookie and ends the phone', async () => {
    const a = await signIn();
    const door = await post('/auth/login', { body: { email: 'checkin', password: PW }, cookie: a.cookie });
    expect([door.status, door.set]).toEqual([200, [CLEAR]]);
    expect((await post('/auth/renew', { cookie: a.cookie })).status).toBe(401);
  });
  it('a form-encoded sign-in (another site can post one) sets and reads no cookie', async () => {
    const a = await signIn();
    const form = await post('/auth/login', { body: { email: 'quad', password: PW }, form: true, cookie: a.cookie });
    expect(form.set).toEqual([]);
    for (const path of ['/auth/renew', '/auth/logout']) expect((await post(path, { body: {}, form: true, cookie: a.cookie })).set, path).toEqual([]);
    expect((await post('/auth/renew', { cookie: a.cookie })).status).toBe(200);
  });
  it('a wrong password leaves the cookie alone', async () => {
    const r = await post('/auth/login', { body: { email: 'quad', password: 'wrong-one' } });
    expect([r.status, r.set]).toEqual([401, []]);
  });
});

describe('/auth/renew', () => {
  it('answers { token, user } and sets the same cookie again', async () => {
    const a = await signIn();
    const r = await post('/auth/renew', { cookie: a.cookie });
    expect(r.status).toBe(200);
    expect(Object.keys(JSON.parse(r.text)).sort()).toEqual(['token', 'user']);
    expect(r.set).toEqual([a.set[0]]);
  });
  it('refused = 401 and the cookie is cleared, also for a malformed one', async () => {
    for (const cookie of [undefined, 'abc.def', `b0000000-0000-4000-8000-000000000001.${'A'.repeat(43)}`]) {
      const r = await post('/auth/renew', { cookie });
      expect([cookie, r.status, r.set]).toEqual([cookie, 401, [CLEAR]]);
    }
  });
  it('a server error is a 500 and does not clear the cookie', async () => {
    const a = await signIn();
    vi.spyOn(InMemoryRememberedPhoneRepository.prototype, 'find').mockRejectedValue(new Error('db down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await post('/auth/renew', { cookie: a.cookie });
    expect([r.status, r.set]).toEqual([500, []]);
  });
});

describe('/auth/logout', () => {
  it('clears the cookie with a dead token or none', async () => {
    for (const token of [undefined, 'dead.token']) {
      const r = await post('/auth/logout', { token });
      expect([r.status, r.set]).toEqual([200, [CLEAR]]);
    }
  });
  it('ends the phone by cookie, and by bearer token when there is no cookie', async () => {
    const a = await signIn(), b = await signIn();
    await post('/auth/logout', { cookie: a.cookie });
    await post('/auth/logout', { token: b.body.token });
    for (const x of [a, b]) expect((await post('/auth/renew', { cookie: x.cookie })).status).toBe(401);
  });
  it('a login that must change its password can renew and sign out', async () => {
    const u = (await c.repos.users.findByEmail('oversight'))!;
    await c.repos.users.save({ ...u, mustChangePassword: true });
    const a = await signIn('oversight');
    expect((await post('/auth/renew', { cookie: a.cookie, token: a.body.token })).status).toBe(200);
    expect((await post('/auth/logout', { token: a.body.token })).status).toBe(200);
    expect((await post('/auth/renew', { cookie: a.cookie })).status).toBe(401);
    await c.repos.users.save(u);
  });
});

it('changing your own password keeps this phone signed in', async () => {
  const a = await signIn('oversight');
  const r = await post('/accounts/me/password', { token: a.body.token, body: { currentPassword: PW, newPassword: 'another-pass1' } });
  expect([r.status, r.set]).toEqual([200, []]);
  expect(JSON.parse(r.text).token).toBeTruthy();
  expect((await post('/auth/renew', { cookie: a.cookie })).status).toBe(200);
});

it('a request that timed out sets no cookie, also while its Error log row is being written', async () => {
  limit.ms = 20;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  let recording = () => {}, late = () => {};
  const isRecording = new Promise<void>((r) => { recording = r; }), wasLate = new Promise<void>((r) => { late = r; });
  const slow = createApp([{ method: 'POST', path: '/auth/late', auth: false, scope: 'public' as never, handler: async (r) => {
    await isRecording;
    r.phone!.set({ value: 'late', maxAgeSec: 60 });
    late();
  } }], c.services.auth, undefined, { record: async () => { recording(); await wasLate; } }).listen(0);
  try {
    const r = await fetch(`http://127.0.0.1:${(slow.address() as AddressInfo).port}/auth/late`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect([r.status, r.headers.getSetCookie()]).toEqual([503, []]);
  } finally { limit.ms = 0; slow.close(); }
});

describe('the real app hands the phones to the services that end a login', () => {
  const patch = async (path: string, body?: unknown) => {
    const r = await fetch(base + path, { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${await c.services.auth.issueTokenFor('u-admin')}` },
      body: JSON.stringify(body ?? {}) });
    expect([path, r.status]).toEqual([path, 200]);
  };
  const user = (id: string, role: string) => c.repos.users.findByEmail('quad').then((u) => c.repos.users.save({ ...u!, id, email: id, role, quad: null } as User));
  const phonesOf = async (id: string) => (await c.repos.phones.findAll()).filter((p) => p.userId === id).length;
  beforeAll(async () => { await user('u-admin', 'admin'); await user('u-over', 'oversight'); });

  it('deactivate, then reactivate: the phone needs the password again', async () => {
    const a = await signIn('u-over');
    await patch('/accounts/users/u-over/status');
    await patch('/accounts/users/u-over/status');
    expect((await c.repos.users.findById('u-over'))!.status).toBe('active');
    expect((await post('/auth/renew', { cookie: a.cookie })).status).toBe(401);
  });
  it('a role switched off in Setup ends the phones of its logins', async () => {
    await signIn('u-over');
    expect(await phonesOf('u-over')).toBe(1);
    await patch('/settings', { ministryConfig: { roles: { enabled: { oversight: false } } } });
    expect((await c.repos.users.findById('u-over'))!.status).toBe('inactive');
    expect(await phonesOf('u-over')).toBe(0);
  });
});
