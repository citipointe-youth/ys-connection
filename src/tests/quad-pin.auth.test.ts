// Quad leader PIN: the proof beside the session. Open 96 h from when the PIN was typed, on the phone it was typed on. Fictional data.
import { createHmac } from 'node:crypto';
import { describe, it, expect, beforeEach } from 'vitest';
import { makeAuthService, passwordFingerprint, PREVIEW_TOKEN_TTL_MS, toActor, type AuthService } from '../services/auth.service';
import { InMemoryQuadPinRepository, InMemoryRememberedPhoneRepository, InMemoryUserRepository } from '../repositories/in-memory';
import { hashPassword } from '../utils/crypto';
import type { User } from '../core/entities/user';

const T = '2026-12-01T00:00:00.000Z', MIN = 60_000, H = 60 * MIN;
let clock: number, users: InMemoryUserRepository, pins: InMemoryQuadPinRepository, phones: InMemoryRememberedPhoneRepository, auth: AuthService;
let jg: User, plain: string, cookie: string;
const payload = (t: string) => JSON.parse(Buffer.from(t.split('.')[0]!, 'base64url').toString());
const hmac = (s: string) => createHmac('sha256', process.env['SESSION_SECRET'] ?? 'cms-dev-secret-change-in-production').update(s).digest('base64url');
/** As the build before this one signed every token. */
const oldSign = (o: object) => { const p = Buffer.from(JSON.stringify(o)).toString('base64url'); return `${p}.${hmac(p)}`; };
const signIn = async (old?: string) => { const r = await auth.login({ email: 'jg', password: 'password1' }, old); return { token: r.token, cookie: r.phone!.value }; };

beforeEach(async () => {
  clock = 1_800_000_000_000;
  users = new InMemoryUserRepository(); pins = new InMemoryQuadPinRepository(); phones = new InMemoryRememberedPhoneRepository();
  await users.init();
  jg = { id: 'jg', displayName: 'Sample Juniors', email: 'jg', role: 'quad', grade: null, quad: 'g79', status: 'active',
    passwordHash: await hashPassword('password1'), createdAt: T, updatedAt: T } as unknown as User;
  await users.save(jg);
  auth = makeAuthService(users, { now: () => clock, pins, phones });
  await pins.set('jg', 'hash-one', null);
  ({ token: plain, cookie } = await signIn());
});
/** null = no session at all; false = the shared session with the PIN closed. */
const open = (session: string, proof?: string) => auth.resolveToken(session, proof).then((a) => a && !!a.pinOpen);

describe('the PIN proof', () => {
  it('opens only beside the session, and leaves the shared session as it was', async () => {
    const proof = auth.pinToken(plain, 'hash-one');
    expect(await open(plain, proof)).toBe(true);
    expect(await open(plain)).toBe(false);
    expect(await auth.resolveToken(plain)).toEqual({ ...toActor(jg), phoneId: payload(plain).phone });
  });
  it('stays open 96 h from when the PIN was typed, across renewals; use never extends it', async () => {
    const typed = clock, proof = auth.pinToken(plain, 'hash-one');
    let session = plain;
    const renewAt = async (ms: number) => { clock = typed + ms; session = (await auth.renew(cookie)).token; };
    for (let h = 11; h <= 95; h += 12) { await renewAt(h * H); expect(await open(session, proof), `${h} h`).toBe(true); }
    clock = typed + 96 * H - MIN;
    expect(await open(session, proof)).toBe(true);
    clock = typed + 96 * H + MIN;
    expect(await open(session, proof)).toBe(false); // the login itself is still signed in
  });
  it('does not keep the session alive', async () => {
    const proof = auth.pinToken(plain, 'hash-one');
    clock = payload(plain).expiresAt + 1;
    expect(await open(plain, proof)).toBeNull();
  });
  it('is no session: refused as a Bearer token', async () => {
    const proof = auth.pinToken(plain, 'hash-one');
    expect(await auth.resolveToken(proof)).toBeNull();
    expect(await auth.resolveToken(proof, proof)).toBeNull();
    expect(() => auth.pinToken(proof, 'hash-one')).toThrow(); // nor does it mint another
    expect(await auth.afterPasswordChange(proof, '')).toBeNull();
  });
  it('an older build refuses it too: the signature is not the one of its bare payload', async () => {
    const [p, sig] = auth.pinToken(plain, 'hash-one').split('.') as [string, string];
    expect(sig).not.toBe(hmac(p));
    expect(await auth.resolveToken(`${p}.${hmac(p)}`)).toBeTruthy(); // so only the signature stops it, not its shape
  });
  it('a PIN token of the older build, or a session, opens nothing', async () => {
    const old = oldSign({ ...payload(plain), pin: passwordFingerprint('hash-one') });
    expect(await open(old)).toBe(false);
    expect(await open(plain, old)).toBe(false);
    expect(await open(plain, plain)).toBe(false);
    for (const bad of ['', 'nope', 'a.b', '.']) expect(await open(plain, bad), bad).toBe(false);
  });
  it('works only on the phone it was typed on, and not after signing out and in again', async () => {
    const proof = auth.pinToken(plain, 'hash-one'), b = await signIn();
    expect(await open(b.token, proof)).toBe(false);
    expect(await open(plain, proof)).toBe(true);
    await auth.logout(cookie, plain);
    expect(await open((await signIn(cookie)).token, proof)).toBe(false);
  });
  it('with no phone (Preview) it ends with that session, and fits no other', async () => {
    const preview = async (id = 'jg') => (await auth.issueTokenFor(id, { mustChangePassword: false }, PREVIEW_TOKEN_TTL_MS))!;
    const a = await preview(), proof = auth.pinToken(a, 'hash-one');
    expect(payload(proof).expiresAt).toBe(payload(a).expiresAt);
    expect(await open(a, proof)).toBe(true);
    expect(await open(plain, proof)).toBe(false); // a session on a phone
    expect(await open(a, auth.pinToken(plain, 'hash-one'))).toBe(false); // and the other way
    await users.save({ ...jg, id: 'sg', email: 'sg' }); await pins.set('sg', 'hash-one', null);
    expect(await open(await preview('sg'), proof)).toBe(false); // another login, same end, same PIN hash
    clock += MIN;
    expect(await open(await preview(), proof)).toBe(false);
    clock = payload(a).expiresAt + 1;
    expect(await open(await preview(), proof)).toBe(false);
  });
  it('holds neither the PIN nor its hash, and nothing beyond its four fields', () => {
    const p = payload(auth.pinToken(plain, 'hash-one'));
    expect(p).toEqual({ userId: 'jg', phone: payload(plain).phone, pin: passwordFingerprint('hash-one'), expiresAt: clock + 96 * H });
    expect(JSON.stringify(p)).not.toContain('hash-one');
  });
  for (const [name, act] of [['changed or reset', () => pins.set('jg', 'hash-two', null)], ['cleared', () => pins.clear('jg')]] as const) {
    it(`closes at once when the PIN is ${name}; the login itself stays in`, async () => {
      const proof = auth.pinToken(plain, 'hash-one');
      expect(await open(plain, proof)).toBe(true);
      await act();
      expect(await open(plain, proof)).toBe(false);
    });
  }
  it('the proof of a new PIN works at once', async () => {
    expect(await open(plain, auth.pinToken(plain, 'hash-one'))).toBe(true);
    await pins.set('jg', 'hash-two', null);
    expect(await open(plain, auth.pinToken(plain, 'hash-two'))).toBe(true);
  });
  it('a reset of the shared password ends it', async () => {
    const proof = auth.pinToken(plain, 'hash-one');
    await users.save({ ...jg, passwordHash: await hashPassword('password2') });
    expect(await open(plain, proof)).toBeNull();
  });
  it('gives nothing to an account that is no longer a Junior/Senior login', async () => {
    const proof = auth.pinToken(plain, 'hash-one');
    await users.save({ ...jg, role: 'oversight' });
    expect(await open(plain, proof)).toBe(false);
  });
  it('a later end written by hand breaks the signature, and a bad token mints nothing', async () => {
    const proof = auth.pinToken(plain, 'hash-one'), sig = proof.split('.')[1];
    const forged = Buffer.from(JSON.stringify({ ...payload(proof), expiresAt: clock + 999 * H })).toString('base64url');
    expect(await open(plain, `${forged}.${sig}`)).toBe(false);
    expect(() => auth.pinToken(`${plain.split('.')[0]}.nope`, 'hash-one')).toThrow();
  });
  it('a stale actor inside the token cannot claim it is open', async () => {
    expect(payload(plain).actor.pinOpen).toBeUndefined();
    expect((await auth.resolveToken((await auth.issueTokenFor('jg', { pinOpen: true }))!))!.pinOpen).toBeFalsy();
  });
});
