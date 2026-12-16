import { describe, it, expect, vi } from 'vitest';
import { makeAuthService, recordDevice } from '../services/auth.service';
import { InMemoryUserRepository } from '../repositories/in-memory';
import { hashPassword } from '../utils/crypto';
import type { User, LoginDevice } from '../core/entities/user';
import { MAX_LOGIN_HISTORY, MAX_LOGIN_DEVICES } from '../core/entities/user';

async function seedUser(mustChangePassword: boolean) {
  const users = new InMemoryUserRepository();
  await users.init();
  const now = new Date().toISOString();
  await users.save({
    id: 'u-1', displayName: 'Oversight', email: 'oversight', role: 'oversight',
    grade: null, quad: null, status: 'active', passwordHash: await hashPassword('correcthorse1'),
    mustChangePassword, createdAt: now, updatedAt: now,
  });
  return { users, auth: makeAuthService(users, { userTtlMs: 0 }) };
}

describe('Auth Service — mustChangePassword in the session', () => {
  it('embeds mustChangePassword: true in the token for a flagged account', async () => {
    const { auth } = await seedUser(true);
    const { token } = await auth.login({ email: 'oversight', password: 'correcthorse1' });
    const actor = await auth.resolveToken(token);
    expect(actor?.mustChangePassword).toBe(true);
  });

  it('embeds mustChangePassword: false for a normal account', async () => {
    const { auth } = await seedUser(false);
    const { token } = await auth.login({ email: 'oversight', password: 'correcthorse1' });
    const actor = await auth.resolveToken(token);
    expect(actor?.mustChangePassword).toBe(false);
  });

  it('resolveToken re-reads the account: a cleared mustChangePassword is seen without a new token; issueTokenFor still mints a fresh one', async () => {
    const { users, auth } = await seedUser(true);
    const { token: staleToken } = await auth.login({ email: 'oversight', password: 'correcthorse1' });
    expect((await auth.resolveToken(staleToken))?.mustChangePassword).toBe(true);
    const existing = await users.findById('u-1');
    await users.save({ ...existing!, mustChangePassword: false });
    expect((await auth.resolveToken(staleToken))?.mustChangePassword).toBe(false); // F5: DB wins
    const freshToken = await auth.issueTokenFor('u-1');
    expect((await auth.resolveToken(freshToken!))?.mustChangePassword).toBe(false);
  });

  it('issueTokenFor returns null for a missing or inactive user', async () => {
    const { users, auth } = await seedUser(false);
    expect(await auth.issueTokenFor('no-such-id')).toBeNull();

    const existing = await users.findById('u-1');
    await users.save({ ...existing!, status: 'inactive' });
    expect(await auth.issueTokenFor('u-1')).toBeNull();
  });

  it('issueTokenFor applies actorOverrides on top of the DB state', async () => {
    const { users, auth } = await seedUser(true); // mustChangePassword: true in the DB
    const token = await auth.issueTokenFor('u-1', { mustChangePassword: false });
    expect(token).not.toBeNull();
    const actor = await auth.resolveToken(token!);
    expect(actor?.mustChangePassword).toBe(false);
    // The override is token-only — it must not have touched the DB record.
    const stored = await users.findById('u-1');
    expect(stored?.mustChangePassword).toBe(true);
  });

  it('issueTokenFor honours a custom ttlMs instead of the default 12h (used by account preview for a short-lived token)', async () => {
    const { auth } = await seedUser(false);
    // A token minted with an already-elapsed TTL must resolve as expired
    // immediately — proving ttlMs actually governs expiry, not the default.
    const shortLived = await auth.issueTokenFor('u-1', undefined, -1);
    expect(shortLived).not.toBeNull();
    expect(await auth.resolveToken(shortLived!)).toBeNull();

    const longLived = await auth.issueTokenFor('u-1', undefined, 60_000);
    expect(await auth.resolveToken(longLived!)).not.toBeNull();
  });
});

describe('AuthService.login — login history tracking', () => {
  it('records a login timestamp on successful login', async () => {
    const { users, auth } = await seedUser(false);
    const before = Date.now();
    await auth.login({ email: 'oversight', password: 'correcthorse1' });
    const saved = await users.findById('u-1');
    expect(saved?.loginHistory).toHaveLength(1);
    const recordedMs = Date.parse(saved!.loginHistory![0]!);
    expect(recordedMs).toBeGreaterThanOrEqual(before);
    expect(recordedMs).toBeLessThanOrEqual(Date.now());
  });

  it('keeps login history newest-first and caps it at MAX_LOGIN_HISTORY', async () => {
    const { users, auth } = await seedUser(false);
    for (let i = 0; i < MAX_LOGIN_HISTORY + 3; i++) {
      await auth.login({ email: 'oversight', password: 'correcthorse1' });
    }
    const saved = await users.findById('u-1');
    expect(saved?.loginHistory).toHaveLength(MAX_LOGIN_HISTORY);
    const times = saved!.loginHistory!.map((iso) => Date.parse(iso));
    for (let i = 0; i < times.length - 1; i++) {
      expect(times[i]!).toBeGreaterThanOrEqual(times[i + 1]!);
    }
  }, 15000); // bcrypt verify × 18 logins is real work, not a hang — default 5s timeout is too tight

  it('does not record a login on a failed password attempt', async () => {
    const { users, auth } = await seedUser(false);
    await expect(auth.login({ email: 'oversight', password: 'wrong-password' })).rejects.toThrow();
    const saved = await users.findById('u-1');
    expect(saved?.loginHistory ?? []).toHaveLength(0);
  });

  it('still succeeds if recording the login history throws (fail-open)', async () => {
    const { users, auth } = await seedUser(false);
    const originalSave = users.save.bind(users);
    let saveCalls = 0;
    users.save = (async (_u: User) => {
      saveCalls++;
      throw new Error('simulated DB write failure');
    }) as typeof users.save;
    const result = await auth.login({ email: 'oversight', password: 'correcthorse1' });
    expect(result.token).toBeTruthy();
    expect(result.user.id).toBe('u-1');
    expect(saveCalls).toBe(1);
    users.save = originalSave;
  });
});

describe('AuthService.login — device tracking', () => {
  it('records a new device with count 1, then bumps count (not a duplicate) on the same device', async () => {
    const { users, auth } = await seedUser(false);
    await auth.login({ email: 'oversight', password: 'correcthorse1', deviceId: 'dev-A', deviceLabel: 'iPhone' });
    await auth.login({ email: 'oversight', password: 'correcthorse1', deviceId: 'dev-A', deviceLabel: 'iPhone' });
    const saved = await users.findById('u-1');
    expect(saved?.loginDevices).toHaveLength(1);
    expect(saved?.loginDevices?.[0]).toMatchObject({ id: 'dev-A', label: 'iPhone', count: 2 });
  });

  it('tracks a second device separately, most recently seen first', async () => {
    const { users, auth } = await seedUser(false);
    await auth.login({ email: 'oversight', password: 'correcthorse1', deviceId: 'dev-A', deviceLabel: 'iPhone' });
    await auth.login({ email: 'oversight', password: 'correcthorse1', deviceId: 'dev-B', deviceLabel: 'Android' });
    const saved = await users.findById('u-1');
    expect(saved?.loginDevices?.map((d) => d.id)).toEqual(['dev-B', 'dev-A']);
  });

  it('still logs in and records history when no device id is sent (old cached client)', async () => {
    const { users, auth } = await seedUser(false);
    await auth.login({ email: 'oversight', password: 'correcthorse1' });
    const saved = await users.findById('u-1');
    expect(saved?.loginHistory).toHaveLength(1);
    expect(saved?.loginDevices ?? []).toHaveLength(0);
  });

  it('keeps what the phone said; a pick made under another login is nobody; a bad value never blocks sign-in; none of it is sent back', async () => {
    const { users, auth } = await seedUser(false);
    const go = async (x: object) => { const r = await auth.login({ email: 'oversight', password: 'correcthorse1', deviceId: 'dev-A', deviceLabel: 'iPhone', ...x });
      expect(r.user).not.toHaveProperty('loginDevices'); return (await users.findById('u-1'))!.loginDevices![0]!; };
    expect(await go({ iam: 'L1', iamOf: 'u-1', notif: 'denied', home: true })).toMatchObject({ iam: 'L1', notif: 'denied', home: true });
    expect((await go({ iam: 'L1', iamOf: 'u-2' })).iam).toBeNull();
    expect(await go({ iam: 5, notif: 'maybe', home: 'x' })).not.toHaveProperty('notif');
  }, 15000);

  it('recordDevice caps the list at MAX_LOGIN_DEVICES, dropping the least recently seen', () => {
    let list: LoginDevice[] | undefined;
    for (let i = 0; i < MAX_LOGIN_DEVICES + 2; i++) list = recordDevice(list, `d${i}`, 'x', new Date(1000 * i).toISOString());
    expect(list).toHaveLength(MAX_LOGIN_DEVICES);
    expect(list![0]!.id).toBe(`d${MAX_LOGIN_DEVICES + 1}`);
    expect(list!.some((d) => d.id === 'd0')).toBe(false);
  });
});

describe('AuthService.login — a retire during the password check is not undone (R8 minor)', () => {
  it('the account was deactivated while bcrypt ran: login is refused and the save never writes active back', async () => {
    const { users, auth } = await seedUser(false);
    const stale = (await users.findById('u-1'))!;
    // The retire lands after login read the row (simulated: findByEmail hands back the stale active copy).
    await users.save({ ...stale, status: 'inactive', updatedAt: 'retired' });
    users.findByEmail = async () => stale;
    await expect(auth.login({ email: 'oversight', password: 'correcthorse1' })).rejects.toMatchObject({ statusCode: 401 });
    const now = (await users.findById('u-1'))!;
    expect(now.status).toBe('inactive');
    expect(now.updatedAt).toBe('retired');
  });
});

describe('F5 (review 2026-10-16): session revocation', () => {
  it("a deactivated account's token stops resolving", async () => {
    const { users, auth } = await seedUser(false);
    const { token } = await auth.login({ email: 'oversight', password: 'correcthorse1' });
    expect(await auth.resolveToken(token)).not.toBeNull();
    await users.save({ ...(await users.findById('u-1'))!, status: 'inactive' });
    expect(await auth.resolveToken(token)).toBeNull();
  });
  it("a demoted account's token carries the new role and scope", async () => {
    const { users, auth } = await seedUser(false);
    const { token } = await auth.login({ email: 'oversight', password: 'correcthorse1' });
    await users.save({ ...(await users.findById('u-1'))!, role: 'leader', leaderId: 'L9' });
    expect(await auth.resolveToken(token)).toMatchObject({ role: 'leader', leaderId: 'L9' });
  });
  it('an admin password reset revokes outstanding tokens; a token minted after the reset works', async () => {
    const { users, auth } = await seedUser(false);
    const { token } = await auth.login({ email: 'oversight', password: 'correcthorse1' });
    await users.save({ ...(await users.findById('u-1'))!, passwordHash: await hashPassword('newpassword1') });
    expect(await auth.resolveToken(token)).toBeNull();
    const fresh = await auth.issueTokenFor('u-1');
    expect(await auth.resolveToken(fresh!)).toMatchObject({ id: 'u-1' });
  });
  it('the fresh token from a self password change resolves even while the user cache is warm', async () => {
    const users = new InMemoryUserRepository(); await users.init();
    const now = new Date().toISOString();
    await users.save({ id: 'u-1', displayName: 'D', email: 'oversight', role: 'oversight', grade: null, quad: null, status: 'active',
      passwordHash: await hashPassword('correcthorse1'), mustChangePassword: false, createdAt: now, updatedAt: now });
    const auth = makeAuthService(users, { userTtlMs: 60_000 });
    const { token } = await auth.login({ email: 'oversight', password: 'correcthorse1' });
    expect(await auth.resolveToken(token)).not.toBeNull(); // cache warm with the old hash
    await users.save({ ...(await users.findById('u-1'))!, passwordHash: await hashPassword('newpassword1') });
    const fresh = await auth.issueTokenFor('u-1');
    expect(await auth.resolveToken(fresh!)).toMatchObject({ id: 'u-1' }); // forced re-read on fingerprint mismatch
    expect(await auth.resolveToken(token)).toBeNull();
  });
  it('a sign-in after a reactivation works at once although the cache still held the inactive row', async () => {
    const { users } = await seedUser(false);
    const after = makeAuthService(users, { userTtlMs: 60_000 });
    const { token } = await after.login({ email: 'oversight', password: 'correcthorse1' });
    await users.save({ ...(await users.findById('u-1'))!, status: 'inactive' });
    expect(await after.resolveToken(token)).toBeNull(); // caches the inactive row
    await users.save({ ...(await users.findById('u-1'))!, status: 'active' });
    const { token: again } = await after.login({ email: 'oversight', password: 'correcthorse1' });
    expect(await after.resolveToken(again)).toMatchObject({ id: 'u-1' });
  });
  it('a preview token keeps mustChangePassword:false although the DB row says true', async () => {
    const { auth } = await seedUser(true);
    const preview = await auth.issueTokenFor('u-1', { mustChangePassword: false }, 60_000);
    expect((await auth.resolveToken(preview!))?.mustChangePassword).toBe(false);
  });
  it('the per-instance cache serves repeat resolves without hitting the repo (60 s)', async () => {
    const { users } = await seedUser(false);
    const auth = makeAuthService(users, { userTtlMs: 60_000 });
    const { token } = await auth.login({ email: 'oversight', password: 'correcthorse1' });
    const spy = vi.spyOn(users, 'findById');
    await auth.resolveToken(token); await auth.resolveToken(token); await auth.resolveToken(token);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});

describe('Y5: one login error for every cause, with the next step', () => {
  const MSG = 'Wrong username or password. Ask your admin to reset it.';
  async function rejectMessage(p: Promise<unknown>): Promise<string> {
    try { await p; } catch (e) { return (e as Error).message; }
    throw new Error('login did not reject');
  }

  it('a bad username, a bad password, an inactive or password-less account all give the same exact message', async () => {
    const { users, auth } = await seedUser(false);
    expect(await rejectMessage(auth.login({ email: 'nobody', password: 'correcthorse1' }))).toBe(MSG);
    expect(await rejectMessage(auth.login({ email: 'oversight', password: 'wronghorse1' }))).toBe(MSG);
    const existing = await users.findById('u-1');
    await users.save({ ...existing!, passwordHash: '' });
    expect(await rejectMessage(auth.login({ email: 'oversight', password: 'correcthorse1' }))).toBe(MSG);
    await users.save({ ...existing!, status: 'inactive' });
    expect(await rejectMessage(auth.login({ email: 'oversight', password: 'correcthorse1' }))).toBe(MSG);
  });
});
