// Remembered phones: migration 0080 (remembered_phones + phone_id on alert subscriptions). Text checks always run; the
// real-DB block runs where LINK_TEST_DATABASE_URL is set (a throwaway Postgres, never prod), in its own schema, dropped after.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';

const read = (f: string) => readFileSync(join(__dirname, '..', '..', 'supabase', 'migrations', f), 'utf8');

describe('0080 text', () => {
  it('a table of its own, keyed by the phone, gone with the account, RLS on', () => {
    const sql = read('0080_remembered_phones.sql');
    expect(sql).toContain('create table if not exists remembered_phones');
    expect(sql).toMatch(/\bid\s+uuid primary key/);
    expect(sql).toMatch(/user_id\s+uuid not null references users\(id\) on delete cascade/);
    expect(sql).toMatch(/secret_hash\s+text not null/);
    expect(sql).toMatch(/\bpw\s+text not null/);
    expect(sql).toMatch(/device_id\s+text,/);
    expect(sql).toMatch(/label\s+text not null default ''/);
    expect(sql).toMatch(/created_at\s+timestamptz not null default now\(\)/);
    expect(sql).toMatch(/last_used_at\s+timestamptz not null default now\(\)/);
    expect(sql).toContain('alter table remembered_phones enable row level security');
    expect(sql).toMatch(/create index if not exists \w+ on remembered_phones\s*\(user_id\)/);
  });
  it('an alert subscription knows its phone, and outlives it', () => {
    expect(read('0080_remembered_phones.sql')).toMatch(
      /alter table notice_push_subscriptions\s+add column if not exists phone_id uuid references remembered_phones\(id\) on delete set null/);
  });
  it('is additive and never touches an account', () => {
    expect(read('0080_remembered_phones.sql')).not.toMatch(/concurrently|drop |truncate|delete from|update users|insert into|alter table users/i);
  });
});

const URL = process.env['LINK_TEST_DATABASE_URL'];
const PROD_REF = 'ltcblcudlzlzfcyzlhpc';
describe.skipIf(!URL || URL.includes(PROD_REF))('0080 on a real Postgres', () => {
  it('runs twice; a removed phone empties phone_id, a removed account takes its phones', async () => {
    const sql = postgres(URL!, { max: 1, onnotice: () => {} });
    const schema = `rp0080_${randomBytes(4).toString('hex')}`;
    try {
      await sql.unsafe(`create schema ${schema}`);
      await sql.begin(async (tx) => {
        await tx.unsafe(`set local search_path to ${schema}, public`);
        await tx.unsafe('create table users (id uuid primary key)');
        await tx.unsafe(read('0029_notice_push.sql'));
        await tx.unsafe(read('0080_remembered_phones.sql'));
        await tx.unsafe(read('0080_remembered_phones.sql'));
        const user = randomUUID(), a = randomUUID(), b = randomUUID();
        await tx`insert into users (id) values (${user})`;
        for (const id of [a, b]) await tx`insert into remembered_phones (id, user_id, secret_hash, pw) values (${id}, ${user}, 'h', 'p')`;
        await tx`insert into notice_push_subscriptions (id, user_id, endpoint, p256dh, auth, phone_id) values ('s', ${user}, 'e', 'k', 'a', ${a})`;
        await tx`delete from remembered_phones where id = ${a}`;
        expect((await tx`select phone_id from notice_push_subscriptions`).map((r) => r['phone_id'])).toEqual([null]);
        await tx`delete from users where id = ${user}`;
        expect((await tx`select 1 from remembered_phones`).length).toBe(0);
      });
    } finally {
      await sql.unsafe(`drop schema if exists ${schema} cascade`);
      await sql.end();
    }
  });
});
