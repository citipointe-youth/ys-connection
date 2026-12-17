// Quad leader PIN: migration 0076 (quad_pins + the move from the old quad leader accounts). Text checks always run; the
// real-DB block runs where LINK_TEST_DATABASE_URL is set (a throwaway Postgres, never prod), in its own schema, dropped after.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';

const read = (f: string) => readFileSync(join(__dirname, '..', '..', 'supabase', 'migrations', f), 'utf8');
const SQL = read('0076_quad_pins.sql');

describe('0076 text', () => {
  it('a table of its own, keyed by the account, RLS on', () => {
    expect(SQL).toContain('create table if not exists quad_pins');
    expect(SQL).toMatch(/user_id\s+uuid primary key references users\(id\) on delete cascade/);
    expect(SQL).toMatch(/pin_hash\s+text not null/);
    expect(SQL).toContain('alter table quad_pins enable row level security');
  });
  it('is additive and never touches an account', () => {
    expect(SQL).not.toMatch(/concurrently|drop |truncate|delete from|update users|insert into users|alter table users/i);
  });
});

const URL = process.env['LINK_TEST_DATABASE_URL'];
const PROD_REF = 'ltcblcudlzlzfcyzlhpc';
describe.skipIf(!URL || URL.includes(PROD_REF))('0076 on a real Postgres', () => {
  async function inSchema(run: (tx: postgres.TransactionSql) => Promise<void>) {
    const sql = postgres(URL!, { max: 1, onnotice: () => {} });
    const schema = `qp0076_${randomBytes(4).toString('hex')}`;
    try {
      await sql.unsafe(`create schema ${schema}`);
      await sql.begin(async (tx) => {
        await tx.unsafe(`set local search_path to ${schema}, public`);
        await tx.unsafe(`create table users (id uuid primary key, display_name text not null default '', role text not null, quad text, status text not null default 'active')`);
        await tx.unsafe('create table leaders (id uuid primary key)');
        await tx.unsafe(read('0053_id_checks.sql'));
        await run(tx);
      });
    } finally {
      await sql.unsafe(`drop schema if exists ${schema} cascade`);
      await sql.end();
    }
  }
  it('does nothing on a database with no such accounts', () => inSchema(async (tx) => {
    await tx.unsafe(SQL);
    await tx.unsafe(SQL);
    expect((await tx`select 1 from quad_pins`).length + (await tx`select 1 from id_check_access`).length).toBe(0);
  }));
  it('moves ticks and authorship to the one shared login of the quad, once, and leaves every other account alone', () => inSchema(async (tx) => {
    const user = async (role: string, quad: string | null, status = 'active') => {
      const id = randomUUID();
      await tx`insert into users (id, role, quad, status) values (${id}, ${role}, ${quad}, ${status})`;
      return id;
    };
    const shared = await user('quad', 'b1012'), old = await user('oversight', 'b1012');
    await user('quad', 'b1012', 'inactive'); // a retired shared login does not count
    const gone = await user('oversight', 'b1012', 'inactive'); // a retired quad leader account: its ticks gave nothing, so they give nothing now
    const twinA = await user('quad', 'g79'), twinB = await user('quad', 'g79'), oldTwin = await user('oversight', 'g79'); // two shared: no move
    const alone = await user('oversight', 'b79'); // no shared login: no move
    const all = await user('oversight', null), admin = await user('admin', null);
    const leaders = Array.from({ length: 10 }, () => randomUUID());
    for (const l of leaders) await tx`insert into leaders (id) values (${l})`;
    const tick = (l: string, u: string) => tx`insert into id_check_access (leader_id, user_id) values (${l}, ${u})`;
    for (const l of leaders) await tick(l, old);
    const dropped = randomUUID(); await tx`insert into leaders (id) values (${dropped})`; await tick(dropped, gone);
    await tick(leaders[0]!, shared); // already ticked: the copy must not fail on it
    for (const u of [oldTwin, alone, all, admin]) await tick(leaders[1]!, u);
    const entry = async (author: string) => {
      const id = randomUUID();
      await tx`insert into id_check_entries (id, leader_id, kind, held_on, author_id, author_name, content, updated_at)
        values (${id}, ${leaders[0]!}, 'note', '2026-12-01', ${author}, 'Sample Codeman', ${'c-' + id}, '2026-12-01T00:00:00Z')`;
      return id;
    };
    const moved = [await entry(old), await entry(old), await entry(old)];
    const kept = new Map<string, string>();
    for (const u of [oldTwin, alone, all, admin]) kept.set(await entry(u), u);
    await tx.unsafe(SQL);
    const state = async () => ({
      ticks: (await tx`select user_id, count(*)::int as n from id_check_access group by user_id order by user_id`).map((r) => [r['user_id'], r['n']]),
      entries: (await tx`select id, author_id, author_name, content, updated_at from id_check_entries order by id`).map((r) => ({ ...r })),
    });
    const first = await state();
    const n = new Map(first.ticks as [string, number][]);
    expect(n.get(shared)).toBe(10);
    expect(n.get(old)).toBe(10); // copied, not taken away
    expect([twinA, twinB].map((u) => n.get(u))).toEqual([undefined, undefined]);
    for (const e of first.entries) {
      expect(e['author_id']).toBe(moved.includes(e['id']) ? shared : kept.get(e['id']));
      expect(e['author_name']).toBe('Sample Codeman');
      expect(e['content']).toBe('c-' + e['id']);
      expect((e['updated_at'] as Date).toISOString()).toBe('2026-12-01T00:00:00.000Z');
    }
    expect((await tx`select 1 from users`).length).toBe(10);
    await tx.unsafe(SQL);
    expect(await state()).toEqual(first);
  }));
});
