// Remembered phones (0080): sign in, renew, sign out in the service. Fake clock, fictional data.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { makeAuthService, PREVIEW_TOKEN_TTL_MS, type AuthService } from '../services/auth.service';
import { makeAccountService, type AccountService } from '../services/account.service';
import { makeSettingsService } from '../services/settings.service';
import { InMemoryAuditRepository, InMemoryRememberedPhoneRepository, InMemorySettingsRepository, InMemoryUserRepository } from '../repositories/in-memory';
import { PHONE_IDLE_MS } from '../core/entities/remembered-phone';
import { hashPassword } from '../utils/crypto';
import type { Actor, User } from '../core/entities/user';

const T = '2026-01-01T00:00:00.000Z', PW = 'correcthorse1', DAY = 86_400_000, CACHE = 60_001;
const ADMIN = { id: 'boss', role: 'admin', displayName: 'Boss', grade: null, quad: null } as Actor;
const OWN = { ...ADMIN, id: 'oversight', role: 'oversight' } as Actor;
const NO = { statusCode: 401 };
let HASH = '';
let clock: number, users: InMemoryUserRepository, phones: InMemoryRememberedPhoneRepository, settings: InMemorySettingsRepository;
let auth: AuthService, account: AccountService;

const service = () => makeAuthService(users, { now: () => clock, settings, phones });
const signIn = async (email = 'quad', old?: string, says = {}) => {
  const r = await auth.login({ email, password: PW, ...says }, old);
  return { ...r, cookie: r.phone?.value ?? '' };
};
const count = async () => (await phones.findAll()).length;
const patch = async (id: string, p: Partial<User>) => { await users.save({ ...(await users.findById(id))!, ...p }); };
const down = async () => { throw new Error('db down'); };
const payload = (t: string) => JSON.parse(Buffer.from(t.split('.')[0]!, 'base64url').toString());

beforeAll(async () => { HASH = await hashPassword(PW); });
beforeEach(async () => {
  clock = Date.parse('2026-10-09T08:00:00Z'); // Friday 6 pm in Brisbane: the door login is open
  users = new InMemoryUserRepository(); phones = new InMemoryRememberedPhoneRepository(); settings = new InMemorySettingsRepository();
  await Promise.all([users.init(), settings.init()]);
  for (const role of ['quad', 'leader', 'oversight', 'admin', 'checkin'] as const) {
    await users.save({ id: role, displayName: 'Sample', email: role, role, grade: null, quad: role === 'quad' ? 'g79' : null, status: 'active',
      passwordHash: HASH, mustChangePassword: false, createdAt: T, updatedAt: T } as User);
  }
  auth = service();
  account = makeAccountService(users, settings, undefined, undefined, undefined, undefined, phones);
});

describe('renew', () => {
  it('at day 29 and again at day 58, and each time the 30 days start again', async () => {
    const a = await signIn();
    expect(a.phone!.maxAgeSec).toBe(PHONE_IDLE_MS / 1000);
    for (let i = 0; i < 2; i++) {
      clock += 29 * DAY;
      const r = await auth.renew(a.cookie);
      expect(r.phone).toEqual({ value: a.cookie, maxAgeSec: PHONE_IDLE_MS / 1000 });
      expect(r.user.id).toBe('quad');
      expect((await auth.resolveToken(r.token))?.id).toBe('quad');
    }
  });
  it('refused at day 31 with no use, and the record goes', async () => {
    const { cookie } = await signIn();
    clock += 31 * DAY;
    await expect(auth.renew(cookie)).rejects.toMatchObject(NO);
    expect(await count()).toBe(0);
  });
  it('refused at day 91 even when used daily; the cookie never outlasts the phone', async () => {
    const { cookie } = await signIn();
    for (let d = 1; d < 90; d++) {
      clock += DAY;
      expect((await auth.renew(cookie)).phone!.maxAgeSec).toBe(Math.min(30, 90 - d) * 86_400);
    }
    clock += 2 * DAY;
    await expect(auth.renew(cookie)).rejects.toMatchObject(NO);
  });
  it('a wrong secret, a malformed cookie, an unknown id and none are refused; the real phone still renews', async () => {
    const { cookie } = await signIn();
    const [id, secret] = cookie.split('.') as [string, string];
    const wrong = (secret[0] === 'A' ? 'B' : 'A') + secret.slice(1);
    for (const bad of [`${id}.${wrong}`, `${id}.`, id, 'abc.def', `${cookie}x`, `b0000000-0000-4000-8000-000000000001.${secret}`, '', undefined]) {
      await expect(auth.renew(bad), String(bad)).rejects.toMatchObject(NO);
    }
    expect((await auth.renew(cookie)).token).toBeTruthy();
  });
  it('a malformed id never reaches the storage (Postgres throws on it)', async () => {
    phones.find = down;
    await expect(auth.renew(`abc.${'A'.repeat(43)}`)).rejects.toMatchObject(NO);
    await expect(auth.logout('abc.def', undefined)).resolves.toBeUndefined();
  });
  it('stores only the sha256 of the secret', async () => {
    const { cookie } = await signIn();
    const secret = cookie.split('.')[1]!;
    expect(secret).toMatch(/^[\w-]{43}$/);
    const [row] = await phones.findAll();
    expect(row!.secretHash).toBe(createHash('sha256').update(secret).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(secret);
  });
  it('a phone removed while it renews is refused, and never comes back', async () => {
    const { cookie } = await signIn();
    phones.touch = async (id) => { await phones.remove(id); return false; };
    await expect(auth.renew(cookie)).rejects.toMatchObject(NO);
    expect(await count()).toBe(0);
  });
  it('a login that became the door login is refused and its phone goes', async () => {
    const { cookie } = await signIn();
    await patch('quad', { role: 'checkin' });
    await expect(auth.renew(cookie)).rejects.toMatchObject(NO);
    expect(await count()).toBe(0);
  });
  it('updates lastUsedAt and what that device said, and leaves the rest of the account alone', async () => {
    const { cookie } = await signIn('quad', undefined, { deviceId: 'd1', deviceLabel: 'iPhone', iam: null, notif: 'default', home: false });
    const before = (await users.findById('quad'))!;
    clock += DAY;
    await auth.renew(cookie, { deviceId: 'd1', deviceLabel: 'iPhone', iam: 'L1', iamOf: 'quad', notif: 'granted', home: true });
    const at = new Date(clock).toISOString();
    expect((await phones.findAll())[0]!.lastUsedAt).toBe(at);
    const u = (await users.findById('quad'))!;
    expect(u.loginDevices).toEqual([{ id: 'd1', label: 'iPhone', first: new Date(clock - DAY).toISOString(), last: at, count: 2, iam: 'L1', notif: 'granted', home: true }]);
    expect(u.loginHistory![0]).toBe(at);
    expect({ ...u, loginDevices: 0, loginHistory: 0 }).toEqual({ ...before, loginDevices: 0, loginHistory: 0 });
  });
  it('a new device id in the browser still updates the device the phone signed in with', async () => {
    const { cookie } = await signIn('quad', undefined, { deviceId: 'd1' });
    clock += 3_600_000;
    await auth.renew(cookie, { deviceId: 'd2', iam: 'L1' });
    expect((await users.findById('quad'))!.loginDevices).toMatchObject([{ id: 'd1', iam: 'L1' }]);
  });
  it('reads the account last, so two phones of one login that renew together rarely cross', async () => {
    const { cookie } = await signIn();
    const read: string[] = [];
    const account = users.findById.bind(users), config = settings.getSettings.bind(settings);
    users.findById = async (id) => { read.push('account'); return account(id); };
    settings.getSettings = async () => { read.push('settings'); return config(); };
    await auth.renew(cookie);
    expect(read).toEqual(['settings', 'account']);
  });
  it('on the service day the token lasts to midnight, also after an own password change', async () => {
    clock = Date.parse('2026-10-08T22:00:00Z'); // Friday 8 am in Brisbane
    const midnight = Date.parse('2026-10-09T14:00:00Z');
    const { cookie, token } = await signIn('oversight');
    expect(payload((await auth.renew(cookie)).token).expiresAt).toBe(midnight);
    expect(payload((await auth.afterPasswordChange(token, HASH))!).expiresAt).toBe(midnight);
  });
  it('a bad `says`, or a failed activity write, still renews and keeps what the device said', async () => {
    const { cookie } = await signIn('quad', undefined, { deviceId: 'd1', iam: 'L1' });
    for (const says of [undefined, null, 'x', 7, [], { deviceId: 5 }, { deviceId: 'x'.repeat(65), iam: null }]) {
      expect((await auth.renew(cookie, says)).token).toBeTruthy();
    }
    expect((await users.findById('quad'))!.loginDevices).toMatchObject([{ id: 'd1', iam: 'L1' }]);
    users.recordSignIn = down;
    expect((await auth.renew(cookie)).token).toBeTruthy();
  });
  it('a password changed seconds ago is "try again" (503) and keeps the phone: its own change may still be on its way', async () => {
    const { cookie } = await signIn();
    await patch('quad', { passwordHash: 'changed', updatedAt: new Date(clock).toISOString() });
    clock += 2_000;
    await expect(auth.renew(cookie)).rejects.toMatchObject({ statusCode: 503 });
    expect(await count()).toBe(1);
    clock += 60_000;
    await expect(auth.renew(cookie)).rejects.toMatchObject(NO);
    expect(await count()).toBe(0);
  });
  it('renewals close together add one line to the sign-in history, not one each', async () => {
    const { cookie } = await signIn();
    const lines = async () => (await users.findById('quad'))!.loginHistory!.length;
    for (let i = 0; i < 5; i++) { clock += 60_000; await auth.renew(cookie); }
    expect(await lines()).toBe(1);
    clock += 11 * 60_000;
    await auth.renew(cookie);
    expect(await lines()).toBe(2);
  });
  it('a storage error is thrown, never a refusal, in renew and in resolveToken', async () => {
    const { cookie, token } = await signIn();
    phones.find = down;
    await expect(auth.renew(cookie)).rejects.toThrow('db down');
    await expect(auth.resolveToken(token)).rejects.toThrow('db down');
  });
});

describe('sign in', () => {
  it('every login but the door gets a phone, and its token names it', async () => {
    for (const role of ['quad', 'leader', 'oversight', 'admin']) {
      const r = await signIn(role);
      const id = r.cookie.split('.')[0];
      expect(payload(r.token).phone, role).toBe(id);
      expect((await auth.resolveToken(r.token))!.phoneId, role).toBe(id);
    }
    const door = await signIn('checkin');
    expect(door.phone).toBeNull();
    expect((await auth.resolveToken(door.token))!.phoneId).toBeUndefined();
    expect(await count()).toBe(4);
  });
  it('Review Focus 1: the door login ends the phone that was signed in on the tablet', async () => {
    const { cookie } = await signIn();
    expect((await signIn('checkin', cookie)).phone).toBeNull();
    expect(await count()).toBe(0);
    await expect(auth.renew(cookie)).rejects.toMatchObject(NO);
  });
  it('the door sign-in fails when the old phone cannot be removed', async () => {
    const { cookie } = await signIn();
    phones.remove = down;
    await expect(signIn('checkin', cookie)).rejects.toThrow('db down');
  });
  it('a door sign-in refused as closed leaves the old phone signed in', async () => {
    const { cookie } = await signIn();
    clock += DAY; // Saturday
    await expect(signIn('checkin', cookie)).rejects.toMatchObject({ code: 'CHECKIN_CLOSED' });
    expect((await auth.renew(cookie)).token).toBeTruthy();
  });
  it('again with an old cookie leaves one phone, with a new id', async () => {
    const a = await signIn();
    const b = await signIn('quad', a.cookie);
    expect((await phones.findAll()).map((p) => p.id)).toEqual([b.cookie.split('.')[0]]);
    expect(b.cookie.split('.')[0]).not.toBe(a.cookie.split('.')[0]);
  });
  it('an old cookie with a wrong secret removes nothing; a refused sign-in removes nothing', async () => {
    const { cookie } = await signIn();
    await signIn('quad', `${cookie.split('.')[0]}.${'A'.repeat(43)}`);
    await expect(auth.login({ email: 'quad', password: 'wrong-one' }, cookie)).rejects.toMatchObject(NO);
    expect((await auth.renew(cookie)).token).toBeTruthy();
  });
  it('clears this login\'s ended phones', async () => {
    await signIn();
    clock += 31 * DAY;
    await signIn();
    expect(await count()).toBe(1);
  });
  it('phones.add throwing still signs in, with no phone in the reply or the token', async () => {
    phones.add = down;
    const r = await signIn();
    expect(r.phone).toBeNull();
    expect(payload(r.token)).not.toHaveProperty('phone');
    expect((await auth.resolveToken(r.token))!.id).toBe('quad');
  });
  it('removeEnded, or removing the old phone, throwing still signs in', async () => {
    const { cookie } = await signIn();
    phones.removeEnded = down; phones.remove = down;
    expect((await signIn('quad', cookie)).phone).toBeTruthy();
  });
});

describe('the end of a phone', () => {
  const ends: [string, (c: string) => Promise<unknown>][] = [
    ['logout', (c) => auth.logout(c, undefined)],
    ['a password reset', () => account.setPassword(ADMIN, 'quad', 'another-pass1')],
    ['deactivation', () => account.toggleStatus(ADMIN, 'quad')],
    ['phones.remove', (c) => phones.remove(c.split('.')[0]!)],
  ];
  for (const [name, end] of ends) {
    it(`${name} ends the cookie and a live token within the cache time`, async () => {
      const { cookie, token } = await signIn();
      const other = await signIn();
      expect(await auth.resolveToken(token)).toBeTruthy();
      await end(cookie);
      clock += CACHE;
      expect(await auth.resolveToken(token)).toBeNull();
      await expect(auth.renew(cookie)).rejects.toMatchObject(NO);
      if (name === 'logout' || name === 'phones.remove') {
        expect((await auth.resolveToken(other.token))?.id).toBe('quad');
        expect((await auth.renew(other.cookie)).token).toBeTruthy();
      }
    });
  }
  it('logout by cookie needs the secret; by token the signature, and an ended token still works', async () => {
    const { cookie, token } = await signIn();
    const id = cookie.split('.')[0]!;
    await auth.logout(`${id}.${'A'.repeat(43)}`, undefined);
    await auth.logout(undefined, `${token}x`);
    await auth.logout(undefined, '');
    expect(await count()).toBe(1);
    clock += 3 * DAY;
    await auth.logout(undefined, token);
    expect(await count()).toBe(0);
  });
  it('logout with the cookie of one phone and the token of another ends the one of the cookie only', async () => {
    const a = await signIn(), b = await signIn();
    await auth.logout(a.cookie, b.token);
    expect((await phones.findAll()).map((p) => p.id)).toEqual([b.cookie.split('.')[0]]);
  });
  it('phones that cannot be removed never stop a deactivation: every login it covers ends inactive', async () => {
    const status = async (id: string) => (await users.findById(id))!.status;
    for (const id of ['quad-2', 'oversight-2']) await users.save({ ...(await users.findById(id.slice(0, -2)))!, id, email: id });
    phones.removeForUser = down;
    expect((await account.toggleStatus(ADMIN, 'leader')).status).toBe('inactive');
    await makeSettingsService(settings, new InMemoryAuditRepository(), users, undefined, phones)
      .update(ADMIN, { ministryConfig: { roles: { enabled: { oversight: false } } } });
    expect([await status('oversight'), await status('oversight-2')]).toEqual(['inactive', 'inactive']);
    expect((await account.applyCohortLayout(ADMIN, 'none')).deactivated).toHaveLength(2);
    expect([await status('quad'), await status('quad-2')]).toEqual(['inactive', 'inactive']);
    await account.remove(ADMIN, 'leader');
    expect(await users.findById('leader')).toBeNull();
  });
  it('deactivate then reactivate: a phone added in between is refused too', async () => {
    const { cookie } = await signIn();
    const [row] = await phones.findAll();
    await account.toggleStatus(ADMIN, 'quad');
    expect(await count()).toBe(0);
    await phones.add(row!);
    await account.toggleStatus(ADMIN, 'quad');
    await expect(auth.renew(cookie)).rejects.toMatchObject(NO);
  });
  it('a reactivation that cannot remove the phones does not reactivate', async () => {
    await patch('quad', { status: 'inactive' });
    phones.removeForUser = down;
    await expect(account.toggleStatus(ADMIN, 'quad')).rejects.toThrow('db down');
    expect((await users.findById('quad'))!.status).toBe('inactive');
  });
  it('deleting the account, the account layout and the logins switch remove its phones, and no others', async () => {
    const boss = await signIn('admin');
    await signIn('leader');
    await account.remove(ADMIN, 'leader');
    expect(await count()).toBe(1);
    await signIn('quad');
    await account.applyCohortLayout(ADMIN, 'none');
    expect((await users.findById('quad'))!.status).toBe('inactive');
    expect(await count()).toBe(1);
    await signIn('oversight');
    await makeSettingsService(settings, new InMemoryAuditRepository(), users, undefined, phones)
      .update(ADMIN, { ministryConfig: { roles: { enabled: { oversight: false } } } });
    expect((await users.findById('oversight'))!.status).toBe('inactive');
    expect((await phones.findAll()).map((p) => p.id)).toEqual([boss.cookie.split('.')[0]]);
  });
  it('a token with no phone (Preview, or from before this ship) works until its own end', async () => {
    const t = (await auth.issueTokenFor('quad', { mustChangePassword: false }, PREVIEW_TOKEN_TTL_MS))!;
    expect(payload(t)).not.toHaveProperty('phone');
    clock += PREVIEW_TOKEN_TTL_MS;
    expect((await auth.resolveToken(t))?.id).toBe('quad');
    clock += 1;
    expect(await auth.resolveToken(t)).toBeNull();
  });
  it('a Preview ends within the cache time when the admin phone that opened it is removed; one from a session with no phone does not', async () => {
    const { cookie } = await signIn('admin');
    const id = cookie.split('.')[0]!;
    const seen = (await auth.issueTokenFor('quad', { mustChangePassword: false }, PREVIEW_TOKEN_TTL_MS, id))!;
    const plain = (await auth.issueTokenFor('quad', { mustChangePassword: false }, PREVIEW_TOKEN_TTL_MS))!;
    const before = await auth.resolveToken(seen);
    expect(before?.id).toBe('quad');
    expect(before?.phoneId).toBeUndefined(); // not the previewed login's phone: PIN and alert rules for Preview stay
    await phones.remove(id);
    clock += CACHE;
    expect(await auth.resolveToken(seen)).toBeNull();
    expect((await auth.resolveToken(plain))?.id).toBe('quad');
  });
  it('the 30 and 90 days stop renewal only: a live token is not cut off', async () => {
    const { cookie } = await signIn();
    clock += 29 * DAY;
    const { token } = await auth.renew(cookie);
    const [row] = await phones.findAll();
    await phones.add({ ...row!, lastUsedAt: T, createdAt: T });
    expect(await auth.resolveToken(token)).toBeTruthy();
  });
});

describe('own password change', () => {
  it('this phone still renews, the login\'s other phones do not', async () => {
    const mine = await signIn('oversight'), other = await signIn('oversight');
    const saved = await account.changeOwnPassword(OWN, PW, 'another-pass1');
    const token = (await auth.afterPasswordChange(mine.token, saved))!;
    expect((await auth.resolveToken(token))!.phoneId).toBe(mine.cookie.split('.')[0]);
    expect((await auth.renew(mine.cookie)).token).toBeTruthy();
    await expect(auth.renew(other.cookie)).rejects.toMatchObject(NO);
    expect((await phones.findAll()).map((p) => p.id)).toEqual([mine.cookie.split('.')[0]]);
  });
  it('a failed phone write still gives a token; a token with no phone gets one with no phone', async () => {
    const { token } = await signIn('oversight');
    phones.setPw = down;
    expect(await auth.afterPasswordChange(token, HASH)).toBeTruthy();
    const plain = (await auth.afterPasswordChange((await auth.issueTokenFor('oversight'))!, HASH))!;
    expect(payload(plain)).not.toHaveProperty('phone');
    expect(await auth.afterPasswordChange('nope', HASH)).toBeNull();
  });
  it('B1: another server instance with the old password cached still renews the phone', async () => {
    const { cookie, token } = await signIn('oversight');
    const b = service();
    await b.resolveToken(token); // b now holds the old hash
    await auth.afterPasswordChange(token, await account.changeOwnPassword(OWN, PW, 'another-pass1'));
    const r = await b.renew(cookie);
    expect(await b.resolveToken(r.token)).toBeTruthy();
  });
  it('B1: a cached inactive copy does not refuse a login that is active again', async () => {
    const { cookie, token } = await signIn('oversight');
    const b = service();
    await patch('oversight', { status: 'inactive' });
    expect(await b.resolveToken(token)).toBeNull();
    await patch('oversight', { status: 'active' });
    const r = await b.renew(cookie);
    expect(await b.resolveToken(r.token)).toBeTruthy();
  });
});

describe('a password reset while something else is running', () => {
  it('the old password, checked just before the reset, is refused and leaves no phone', async () => {
    const real = users.findById.bind(users), reset = await hashPassword('resetpassword2');
    users.findById = async (id) => { const u = await real(id); return u && { ...u, passwordHash: reset }; }; // the reset lands between the two reads
    await expect(signIn()).rejects.toMatchObject({ ...NO, message: 'Wrong username or password. Ask your admin to reset it.' });
    expect(await count()).toBe(0);
  });
  it('an own password change that the admin resets before it is finished keeps nothing signed in', async () => {
    const { cookie, token } = await signIn('oversight');
    const plain = (await auth.issueTokenFor('oversight'))!; // names no phone
    const saved = await account.changeOwnPassword(OWN, PW, 'another-pass1');
    expect(await count()).toBe(1); // the change itself keeps the caller's phone
    await account.setPassword(ADMIN, 'oversight', 'resetpassword2');
    expect(await auth.afterPasswordChange(token, saved)).toBeNull();
    expect(await auth.afterPasswordChange(plain, saved)).toBeNull();
    await expect(auth.renew(cookie)).rejects.toMatchObject(NO);
  });
  it('a reset whose phones cannot be removed still saves the password, and they are refused all the same', async () => {
    const { cookie } = await signIn();
    phones.removeForUser = down;
    const before = (await users.findById('quad'))!.passwordHash;
    await account.setPassword(ADMIN, 'quad', 'resetpassword2');
    expect((await users.findById('quad'))!.passwordHash).not.toBe(before);
    await expect(auth.renew(cookie)).rejects.toMatchObject(NO);
  });
});
