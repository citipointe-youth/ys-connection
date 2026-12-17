// Quad leader PIN: the second token. Same account, same end, plus a claim tied to the PIN hash. Fictional data.
import { describe, it, expect, beforeEach } from 'vitest';
import { makeAuthService, toActor, type AuthService } from '../services/auth.service';
import { InMemoryQuadPinRepository, InMemoryUserRepository } from '../repositories/in-memory';
import { hashPassword } from '../utils/crypto';
import type { User } from '../core/entities/user';

const T = '2026-12-01T00:00:00.000Z', H12 = 12 * 3600_000;
let clock: number, users: InMemoryUserRepository, pins: InMemoryQuadPinRepository, auth: AuthService, jg: User, plain: string;
const payload = (t: string) => JSON.parse(Buffer.from(t.split('.')[0]!, 'base64url').toString());

beforeEach(async () => {
  clock = 1_800_000_000_000;
  users = new InMemoryUserRepository(); pins = new InMemoryQuadPinRepository();
  await users.init(); await pins.init();
  jg = { id: 'jg', displayName: 'Sample Juniors', email: 'jg', role: 'quad', grade: null, quad: 'g79', status: 'active',
    passwordHash: await hashPassword('password1'), createdAt: T, updatedAt: T } as unknown as User;
  await users.save(jg);
  auth = makeAuthService(users, { now: () => clock, pins });
  await pins.set('jg', 'hash-one');
  plain = (await auth.login({ email: 'jg', password: 'password1' })).token;
});
const open = (t: string) => auth.resolveToken(t).then((a) => a && !!a.pinOpen);

describe('the PIN session', () => {
  it('opens only with the claim, and leaves the shared session as it was', async () => {
    const t = auth.pinToken(plain, 'hash-one')!;
    expect(await open(t)).toBe(true);
    expect(await open(plain)).toBe(false);
    expect(await auth.resolveToken(plain)).toEqual({ ...toActor(jg) });
  });
  it('ends when the shared session ends, however late it was opened', async () => {
    clock += H12 - 60_000;
    const t = auth.pinToken(plain, 'hash-one')!;
    expect(payload(t).expiresAt).toBe(payload(plain).expiresAt);
    clock += 60_001;
    expect(await auth.resolveToken(t)).toBeNull();
  });
  it('the token holds neither the PIN nor its hash', () => {
    expect(JSON.stringify(payload(auth.pinToken(plain, 'hash-one')!))).not.toContain('hash-one');
  });
  for (const [name, act] of [['changed', () => pins.set('jg', 'hash-two')], ['cleared', () => pins.clear('jg')]] as const) {
    it(`closes within 60 seconds once the PIN is ${name}; the login itself stays in`, async () => {
      const t = auth.pinToken(plain, 'hash-one')!;
      expect(await open(t)).toBe(true);
      await act();
      clock += 60_001;
      expect(await open(t)).toBe(false);
      expect(await open(plain)).toBe(false);
    });
  }
  it('the token of a new PIN works at once, while the old PIN is still in the cache', async () => {
    expect(await open(auth.pinToken(plain, 'hash-one')!)).toBe(true);
    await pins.set('jg', 'hash-two');
    expect(await open(auth.pinToken(plain, 'hash-two')!)).toBe(true);
  });
  it('a reset of the shared password ends it', async () => {
    const t = auth.pinToken(plain, 'hash-one')!;
    await users.save({ ...jg, passwordHash: await hashPassword('password2') });
    expect(await auth.resolveToken(t)).toBeNull();
  });
  it('gives nothing to an account that is no longer a Junior/Senior login', async () => {
    const t = auth.pinToken(plain, 'hash-one')!;
    await users.save({ ...jg, role: 'oversight' });
    expect(await open(t)).toBe(false);
  });
  it('a claim added by hand breaks the signature, and a bad token mints nothing', async () => {
    const [p, sig] = plain.split('.') as [string, string];
    const forged = Buffer.from(JSON.stringify({ ...payload(plain), pin: payload(auth.pinToken(plain, 'hash-one')!).pin })).toString('base64url');
    expect(await auth.resolveToken(`${forged}.${sig}`)).toBeNull();
    expect(auth.pinToken(`${p}.nope`, 'hash-one')).toBeNull();
  });
  it('a stale actor inside the token cannot claim it is open', async () => {
    expect(payload(plain).actor.pinOpen).toBeUndefined();
    expect((await auth.resolveToken((await auth.issueTokenFor('jg', { pinOpen: true }))!))!.pinOpen).toBeFalsy();
  });
});
