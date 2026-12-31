// Remembered phones store (0080), and the sign-in record that must not put an old password back.
// In memory always; on Postgres (0080 applied by CI's migrate step) when LINK_TEST_DATABASE_URL is set, never prod.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { InMemoryRememberedPhoneRepository, InMemoryUserRepository } from '../repositories/in-memory';
import { SupabaseRememberedPhoneRepository, SupabaseUserRepository } from '../repositories/supabase';
import { PHONE_IDLE_MS, PHONE_MAX_MS, phoneEndsAt, type RememberedPhone } from '../core/entities/remembered-phone';
import type { IRememberedPhoneRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import type { LoginDevice, User } from '../core/entities/user';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-31T00:00:00.000Z');
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
const phone = (userId: string, over: Partial<RememberedPhone> = {}): RememberedPhone => ({
  id: randomUUID(), userId, secretHash: 'h1', pw: 'p1', deviceId: 'dev-1', label: 'iPhone', createdAt: ago(0), lastUsedAt: ago(0), ...over,
});
const account = (id: string): User => ({
  id, displayName: 'Sample', email: 'rp-' + id, role: 'quad', quad: 'g79', status: 'active', passwordHash: 'old',
  loginHistory: [], loginDevices: [], createdAt: ago(9), updatedAt: ago(9),
});

describe('phoneEndsAt', () => {
  it('signed in today: 30 days from now', () => {
    expect(phoneEndsAt({ createdAt: ago(0), lastUsedAt: ago(0) })).toBe(NOW + 30 * DAY);
  });
  it('used today, signed in 80 days ago: 90 days after the sign-in', () => {
    expect(phoneEndsAt({ createdAt: ago(80), lastUsedAt: ago(0) })).toBe(NOW + 10 * DAY);
  });
  it('the limits', () => { expect([PHONE_IDLE_MS, PHONE_MAX_MS]).toEqual([30 * DAY, 90 * DAY]); });
});

function suite(make: () => Promise<{ repo: IRememberedPhoneRepository; users: IUserRepository; user: string; other: string }>) {
  let repo: IRememberedPhoneRepository, users: IUserRepository, user: string, other: string;
  beforeEach(async () => { ({ repo, users, user, other } = await make()); });

  it('add then find gives the same phone back, as a copy', async () => {
    const p = phone(user), bare = phone(user, { deviceId: null });
    expect(await repo.find(p.id)).toBeNull();
    await repo.add(p);
    await repo.add(bare);
    const got = (await repo.find(p.id))!;
    expect(got).toEqual(p);
    got.pw = 'changed by the caller';
    expect(await repo.find(p.id)).toEqual(p);
    expect(await repo.find(bare.id)).toEqual(bare);
    expect((await repo.findAll()).filter((x) => x.userId === user).map((x) => x.id).sort()).toEqual([p.id, bare.id].sort());
  });
  it('touch moves the last use only; setPw moves the password mark only', async () => {
    const p = phone(user, { createdAt: ago(5), lastUsedAt: ago(5) });
    await repo.add(p);
    expect(await repo.touch(p.id, ago(1))).toBe(true);
    expect(await repo.find(p.id)).toEqual({ ...p, lastUsedAt: ago(1) });
    await repo.setPw(p.id, 'p2');
    expect(await repo.find(p.id)).toEqual({ ...p, lastUsedAt: ago(1), pw: 'p2' });
  });
  it('a removed phone stays removed: touch is false and neither write brings it back', async () => {
    const p = phone(user);
    await repo.add(p);
    expect(await repo.remove(p.id)).toBe(true);
    expect(await repo.remove(p.id)).toBe(false);
    expect(await repo.touch(p.id, ago(0))).toBe(false);
    await repo.setPw(p.id, 'p2');
    expect(await repo.find(p.id)).toBeNull();
  });
  it("removeForUser leaves another login's phone", async () => {
    const mine = [phone(user), phone(user)], theirs = phone(other);
    for (const p of [...mine, theirs]) await repo.add(p);
    await repo.removeForUser(user);
    for (const p of mine) expect(await repo.find(p.id)).toBeNull();
    expect(await repo.find(theirs.id)).toEqual(theirs);
  });
  it('removeEnded takes this login\'s ended phones, at the exact end too, and no others', async () => {
    const idle = phone(user, { createdAt: ago(30), lastUsedAt: ago(30) });
    const old = phone(user, { createdAt: ago(90), lastUsedAt: ago(0) });
    const nearIdle = phone(user, { createdAt: ago(29), lastUsedAt: ago(29) });
    const nearOld = phone(user, { createdAt: ago(89), lastUsedAt: ago(0) });
    const theirs = phone(other, { createdAt: ago(100), lastUsedAt: ago(100) });
    for (const p of [idle, old, nearIdle, nearOld, theirs]) await repo.add(p);
    await repo.removeEnded(user, NOW);
    expect(await repo.find(idle.id)).toBeNull();
    expect(await repo.find(old.id)).toBeNull();
    for (const p of [nearIdle, nearOld, theirs]) expect(await repo.find(p.id)).toEqual(p);
  });
  it('recordSignIn from an older copy keeps a password changed in between', async () => {
    const older = (await users.findById(user))!;
    await users.save({ ...older, passwordHash: 'new', mustChangePassword: true });
    const devices: LoginDevice[] = [{ id: 'dev-1', label: 'iPhone', first: ago(1), last: ago(0), count: 2 }];
    await users.recordSignIn(older.id, [ago(0)], devices);
    expect(await users.findById(user)).toEqual({ ...older, passwordHash: 'new', mustChangePassword: true, loginHistory: [ago(0)], loginDevices: devices });
  });
  it('recordSignIn on a deleted account creates nothing', async () => {
    const id = randomUUID();
    await users.recordSignIn(id, [ago(0)], []);
    expect(await users.findById(id)).toBeNull();
  });
}

describe('remembered phones in memory', () => suite(async () => {
  const users = new InMemoryUserRepository(), user = randomUUID(), other = randomUUID();
  for (const id of [user, other]) await users.save(account(id));
  return { repo: new InMemoryRememberedPhoneRepository(), users, user, other };
}));

// The default gate has no Postgres: look at the statements themselves.
describe('the Postgres statements', () => {
  const said = async (run: (sql: never) => Promise<unknown>) => {
    const out: string[] = [];
    const sql = Object.assign(async (s: TemplateStringsArray) => { out.push(s.join('?').replace(/\s+/g, ' ').trim()); return []; }, { json: (x: unknown) => x });
    await run(sql as never);
    return out;
  };
  it('recordSignIn sets login_history and login_devices, nothing else', async () => {
    expect(await said((sql) => new SupabaseUserRepository(sql).recordSignIn('u', [], [])))
      .toEqual(['update users set login_history = ?, login_devices = ? where id = ?']);
  });
  it('touch and setPw are updates, so a removed phone cannot come back', async () => {
    const [touch, setPw, ...rest] = await said(async (sql) => {
      const repo = new SupabaseRememberedPhoneRepository(sql);
      expect(await repo.touch('p', ago(0))).toBe(false);
      await repo.setPw('p', 'p2');
    });
    expect(rest).toEqual([]);
    expect(touch).toMatch(/^update remembered_phones set last_used_at = \? where id = \?/);
    expect(setPw).toMatch(/^update remembered_phones set pw = \? where id = \?/);
    expect(`${touch} ${setPw}`).not.toMatch(/insert/i);
  });
});

const URL = process.env['LINK_TEST_DATABASE_URL'];
describe.skipIf(!URL || URL.includes('ltcblcudlzlzfcyzlhpc'))('remembered phones on Postgres', () => {
  const sql = URL ? postgres(URL, { max: 4, onnotice: () => {} }) : null!;
  const made: string[] = [];
  afterAll(async () => { if (!sql) return; await sql`delete from users where id = any(${made}::uuid[])`; await sql.end(); });
  suite(async () => {
    const users = new SupabaseUserRepository(sql as never), user = randomUUID(), other = randomUUID();
    made.push(user, other);
    for (const id of [user, other]) await users.save(account(id));
    return { repo: new SupabaseRememberedPhoneRepository(sql as never), users, user, other };
  });
});
