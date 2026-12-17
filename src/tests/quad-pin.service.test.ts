// Quad leader PIN: the guessing limit, who may open, change, set and clear it, and what never leaks. Fictional data.
import { describe, it, expect, beforeEach } from 'vitest';
import { makeQuadPinService, type QuadPinService } from '../services/quad-pin.service';
import { InMemoryQuadPinRepository, InMemoryUserRepository, InMemorySettingsRepository } from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS, mergeMinistryConfig } from '../core/ministry-config';
import { toActor } from '../services/auth.service';
import type { Actor, User } from '../core/entities/user';
import type { UserRole } from '../core/types/enums';

const T = '2026-12-01T00:00:00.000Z';
const user = (id: string, role: UserRole, quad: string | null, status = 'active'): User =>
  ({ id, displayName: 'Sample ' + id, email: id, role, grade: null, quad, status, passwordHash: 'x', createdAt: T, updatedAt: T } as unknown as User);

let svc: QuadPinService, pins: InMemoryQuadPinRepository, users: InMemoryUserRepository, settings: InMemorySettingsRepository;
let jg: Actor, admin: Actor;
const mode = async (idChecks: 'on' | 'off') =>
  settings.updateSettings({ ministryConfig: mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, { modules: { idChecks } }) });
const failed = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as { code: string; statusCode: number; message: string; extra?: unknown }; } throw new Error('expected a refusal'); };

beforeEach(async () => {
  pins = new InMemoryQuadPinRepository(); users = new InMemoryUserRepository(); settings = new InMemorySettingsRepository();
  await Promise.all([users.init(), settings.init()]);
  await mode('on');
  const rows = [user('jg', 'quad', 'g79'), user('sg', 'quad', 'g1012'), user('ad', 'admin', null), user('ov', 'oversight', null), user('off', 'quad', 'b79', 'inactive')];
  for (const u of rows) await users.save(u);
  [jg, admin] = [toActor(rows[0]!), toActor(rows[2]!)];
  svc = makeQuadPinService({ pins, users, settings });
});

describe('opening', () => {
  beforeEach(() => svc.adminSet(admin, 'jg', { pin: '2580' }));
  it('the right PIN opens and clears the count', async () => {
    for (let left = 4; left >= 1; left--) {
      const e = await failed(svc.open(jg, { pin: '1999' }));
      expect(e).toMatchObject({ code: 'PIN_WRONG', statusCode: 400, extra: { triesLeft: left } });
      expect(e.message).toBe(`Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left.`);
    }
    expect(await svc.open(jg, { pin: '2580' })).toBe((await pins.find('jg'))!.pinHash);
    expect((await pins.find('jg'))!.failed).toBe(0);
  });
  it('the fifth wrong try locks it, and the right PIN is then refused until the admin sets a new one', async () => {
    for (let i = 0; i < 4; i++) await failed(svc.open(jg, { pin: '1999' }));
    expect(await failed(svc.open(jg, { pin: '1999' }))).toMatchObject({ code: 'PIN_LOCKED', statusCode: 400 });
    expect(await failed(svc.open(jg, { pin: '2580' }))).toMatchObject({ code: 'PIN_LOCKED' });
    expect(await failed(svc.change(jg, { current: '2580', next: '3691' }))).toMatchObject({ code: 'PIN_LOCKED' });
    await svc.adminSet(admin, 'jg', { pin: '3691' });
    await svc.open(jg, { pin: '3691' });
  });
  it('a burst of guesses gets five compares, not more: the right PIN behind them is refused', async () => {
    const out = await Promise.allSettled([...Array.from({ length: 5 }, () => svc.open(jg, { pin: '1999' })), svc.open(jg, { pin: '2580' })]);
    expect(out.every((r) => r.status === 'rejected')).toBe(true);
  });
  it('a malformed PIN is a 400 and uses no try', async () => {
    for (const pin of ['', '258', '25800', 'abcd', '25 0', '٢٥٨٠', 2580, null, undefined, ['2580']]) {
      expect(await failed(svc.open(jg, { pin }))).toMatchObject({ code: 'BAD_REQUEST', message: 'Enter the 4-digit PIN.' });
    }
    expect(await failed(svc.open(jg, null))).toMatchObject({ code: 'BAD_REQUEST' });
    expect((await pins.find('jg'))!.failed).toBe(0);
  });
  it('one login never opens with the PIN of another, and no PIN set says so', async () => {
    expect(await failed(svc.open(toActor((await users.findById('sg'))!), { pin: '2580' }))).toMatchObject({ code: 'PIN_NOT_SET', statusCode: 400 });
  });
  it('only the shared Junior/Senior login has a PIN', async () => {
    for (const role of ['admin', 'oversight', 'leader', 'checkin'] as const) {
      const a = { ...jg, role };
      for (const p of [svc.status(a), svc.open(a, { pin: '2580' }), svc.change(a, { current: '2580', next: '3691' })]) expect(await failed(p)).toMatchObject({ statusCode: 403 });
    }
  });
  it('status says only whether a PIN is set', async () => {
    expect(await svc.status(jg)).toEqual({ set: true });
    await svc.adminClear(admin, 'jg');
    expect(await svc.status(jg)).toEqual({ set: false });
  });
  it('module off: 404 like every other Leaders Discipleship route', async () => {
    await mode('off');
    for (const p of [svc.status(jg), svc.open(jg, { pin: '2580' }), svc.change(jg, { current: '2580', next: '3691' })]) expect(await failed(p)).toMatchObject({ statusCode: 404 });
  });
});

describe('changing', () => {
  beforeEach(() => svc.adminSet(admin, 'jg', { pin: '2580' }));
  it('needs the current PIN and shares the one counter with opening', async () => {
    await failed(svc.open(jg, { pin: '1999' }));
    expect(await failed(svc.change(jg, { current: '1999', next: '3691' }))).toMatchObject({ code: 'PIN_WRONG', extra: { triesLeft: 3 } });
    const hash = await svc.change(jg, { current: '2580', next: '3691' });
    expect(hash).toBe((await pins.find('jg'))!.pinHash);
    expect(await failed(svc.open(jg, { pin: '2580' }))).toMatchObject({ code: 'PIN_WRONG' });
    await svc.open(jg, { pin: '3691' });
  });
  it('a weak or malformed new PIN is refused before a try is counted', async () => {
    for (const next of ['1111', '0000', '1234', '0123', '6789', '4321', '9876', '3210']) {
      expect(await failed(svc.change(jg, { current: '2580', next }))).toMatchObject({ code: 'BAD_REQUEST', message: 'Choose a PIN that is harder to guess.' });
      expect(await failed(svc.adminSet(admin, 'jg', { pin: next }))).toMatchObject({ message: 'Choose a PIN that is harder to guess.' });
    }
    expect(await failed(svc.change(jg, { current: '2580', next: '36' }))).toMatchObject({ code: 'BAD_REQUEST' });
    expect((await pins.find('jg'))!.failed).toBe(0);
    for (const next of ['1235', '1122', '7890', '1357']) await svc.adminSet(admin, 'jg', { pin: next }); // not a run: allowed
  });
  it('an admin reset that lands in between wins', async () => {
    const real = pins.countTry.bind(pins);
    pins.countTry = async (id) => { const r = await real(id); await pins.set('jg', 'newer', null); return r; };
    expect(await failed(svc.change(jg, { current: '2580', next: '3691' }))).toMatchObject({ code: 'CONFLICT' });
    expect((await pins.find('jg'))!.pinHash).toBe('newer');
  });
});

describe('the quad leader name', () => {
  const name = async () => (await pins.find('jg'))?.leaderName ?? null;
  it('is set with the PIN, and status carries it', async () => {
    await svc.adminSet(admin, 'jg', { pin: '2580', name: '  Quinn   Sample ' });
    expect(await name()).toBe('Quinn Sample');
    expect(await svc.status(jg)).toEqual({ set: true, name: 'Quinn Sample' });
  });
  it('alone: changes or empties the name, and leaves the PIN and its try count as they are', async () => {
    await svc.adminSet(admin, 'jg', { pin: '2580', name: 'Quinn Sample' });
    await failed(svc.open(jg, { pin: '1999' }));
    const before = (await pins.find('jg'))!;
    await svc.adminSet(admin, 'jg', { name: 'Remy Dummyton' });
    expect(await pins.find('jg')).toEqual({ ...before, leaderName: 'Remy Dummyton' });
    await svc.adminSet(admin, 'jg', { name: ' ' });
    expect(await pins.find('jg')).toEqual({ ...before, leaderName: null });
    expect(await svc.status(jg)).toEqual({ set: true });
  });
  it('a new PIN without a name keeps it; clearing the PIN drops it', async () => {
    await svc.adminSet(admin, 'jg', { pin: '2580', name: 'Quinn Sample' });
    await svc.adminSet(admin, 'jg', { pin: '3691' });
    expect(await name()).toBe('Quinn Sample');
    await svc.adminClear(admin, 'jg');
    await svc.adminSet(admin, 'jg', { pin: '2580' });
    expect(await name()).toBe(null);
  });
  it('needs a PIN, and refuses anything but up to 60 characters of text', async () => {
    expect(await failed(svc.adminSet(admin, 'jg', { name: 'Quinn Sample' }))).toMatchObject({ statusCode: 400, message: 'Set a PIN as well as the name.' });
    await svc.adminSet(admin, 'jg', { pin: '2580', name: 'Quinn Sample' });
    for (const bad of ['x'.repeat(61), 7, null, ['Quinn']]) expect(await failed(svc.adminSet(admin, 'jg', { pin: '3691', name: bad }))).toMatchObject({ statusCode: 400 });
    expect(await name()).toBe('Quinn Sample');
    await svc.open(jg, { pin: '2580' }); // a refused name changed no PIN either
  });
  it('the quad leader cannot change it: changing the PIN ignores a name and keeps the stored one', async () => {
    await svc.adminSet(admin, 'jg', { pin: '2580', name: 'Quinn Sample' });
    await svc.change(jg, { current: '2580', next: '3691', name: 'Someone Codeman' });
    expect(await name()).toBe('Quinn Sample');
    expect(await failed(svc.adminSet(jg, 'jg', { name: 'Someone Codeman' }))).toMatchObject({ statusCode: 403 });
  });
});

describe('the admin', () => {
  it('only the admin sets or clears, and only on a Junior/Senior login', async () => {
    const ov = toActor((await users.findById('ov'))!);
    for (const a of [ov, jg, { ...ov, quad: 'g79' } as Actor]) {
      expect(await failed(svc.adminSet(a, 'jg', { pin: '2580' }))).toMatchObject({ statusCode: 403 });
      expect(await failed(svc.adminClear(a, 'jg'))).toMatchObject({ statusCode: 403 });
    }
    expect(await failed(svc.adminSet(admin, 'ov', { pin: '2580' }))).toMatchObject({ statusCode: 400 });
    expect(await failed(svc.adminSet(admin, 'nobody', { pin: '2580' }))).toMatchObject({ statusCode: 404 });
    expect(await pins.findAll()).toEqual([]);
  });
  it('the PIN is stored hashed, and no refusal carries the digits or the hash', async () => {
    await svc.adminSet(admin, 'jg', { pin: '2580' });
    const hash = (await pins.find('jg'))!.pinHash;
    expect(hash).not.toContain('2580');
    const errs = [await failed(svc.open(jg, { pin: '7391' })), await failed(svc.open(jg, { pin: '7391x' })), await failed(svc.change(jg, { current: '7391', next: '2468' })),
      await failed(svc.adminSet(admin, 'jg', { pin: '4321' }))];
    for (const e of errs) expect(JSON.stringify([e.message, e.extra ?? null])).not.toMatch(/7391|2468|4321|\$2/);
    expect(JSON.stringify(errs)).not.toContain(hash);
  });
});
