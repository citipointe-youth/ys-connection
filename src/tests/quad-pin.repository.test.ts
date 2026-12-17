// Quad leader PIN store: the try counter is the guessing limit, so it must hold under parallel tries.
// In memory always; on Postgres (0076 applied by CI's migrate step) when LINK_TEST_DATABASE_URL is set, never prod.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { InMemoryQuadPinRepository } from '../repositories/in-memory';
import { SupabaseQuadPinRepository } from '../repositories/supabase/supabase.quad-pins';
import { PIN_MAX_TRIES } from '../core/entities/quad-pin';
import type { IQuadPinRepository } from '../repositories/interfaces/entity-repositories';

function suite(make: () => Promise<{ repo: IQuadPinRepository; user: string }>) {
  let repo: IQuadPinRepository, user: string;
  beforeEach(async () => { ({ repo, user } = await make()); });

  it('no row until a PIN is set; set replaces it, clear removes it', async () => {
    expect(await repo.find(user)).toBeNull();
    expect(await repo.countTry(user)).toBeNull();
    await repo.set(user, 'h1', null);
    expect(await repo.find(user)).toMatchObject({ userId: user, pinHash: 'h1', failed: 0 });
    expect((await repo.findAll()).some((p) => p.userId === user)).toBe(true);
    await repo.clear(user);
    expect(await repo.find(user)).toBeNull();
  });
  it('20 tries at once: exactly five get through', async () => {
    await repo.set(user, 'h1', null);
    const got = await Promise.all(Array.from({ length: 20 }, () => repo.countTry(user)));
    expect(got.filter(Boolean).map((p) => p!.failed).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(PIN_MAX_TRIES).toBe(5);
    expect(await repo.countTry(user)).toBeNull();
    await repo.set(user, 'h2', null); // a new PIN unlocks
    expect((await repo.countTry(user))!.failed).toBe(1);
  });
  it('clearTries only for the hash that was checked', async () => {
    await repo.set(user, 'h1', null);
    await repo.countTry(user);
    await repo.clearTries(user, 'older');
    expect((await repo.find(user))!.failed).toBe(1);
    await repo.clearTries(user, 'h1');
    expect((await repo.find(user))!.failed).toBe(0);
  });
  it('the leader name: set with the PIN, kept by a PIN change, changed on its own without touching the PIN', async () => {
    expect(await repo.setName(user, 'Quinn Sample')).toBe(false); // no PIN, nothing to name
    expect(await repo.find(user)).toBeNull();
    await repo.set(user, 'h1', 'Quinn Sample');
    await repo.countTry(user);
    expect(await repo.setName(user, 'Remy Dummyton')).toBe(true);
    expect(await repo.find(user)).toEqual({ userId: user, pinHash: 'h1', failed: 1, leaderName: 'Remy Dummyton' });
    await repo.change(user, 'h1', 'h2');
    expect(await repo.find(user)).toEqual({ userId: user, pinHash: 'h2', failed: 0, leaderName: 'Remy Dummyton' });
    await repo.set(user, 'h3', null);
    expect((await repo.find(user))!.leaderName).toBeNull();
  });
  it('change is a compare and swap: a PIN reset in between wins', async () => {
    await repo.set(user, 'h1', null);
    await repo.countTry(user);
    expect(await repo.change(user, 'older', 'h3')).toBe(false);
    expect((await repo.find(user))!.pinHash).toBe('h1');
    expect(await repo.change(user, 'h1', 'h3')).toBe(true);
    expect(await repo.find(user)).toMatchObject({ pinHash: 'h3', failed: 0 });
  });
}

describe('quad pins in memory', () => suite(async () => {
  const repo = new InMemoryQuadPinRepository();
  return { repo, user: randomUUID() };
}));

const URL = process.env['LINK_TEST_DATABASE_URL'];
describe.skipIf(!URL || URL.includes('ltcblcudlzlzfcyzlhpc'))('quad pins on Postgres', () => {
  const sql = URL ? postgres(URL, { max: 8, onnotice: () => {} }) : null!;
  const made: string[] = [];
  afterAll(async () => { if (!sql) return; await sql`delete from users where id = any(${made}::uuid[])`; await sql.end(); });
  suite(async () => {
    const id = randomUUID();
    made.push(id);
    await sql`insert into users (id, display_name, email, role, quad) values (${id}, 'Sample', ${'qp-' + id}, 'quad', 'g79')`;
    return { repo: new SupabaseQuadPinRepository(sql as never), user: id };
  });
});
