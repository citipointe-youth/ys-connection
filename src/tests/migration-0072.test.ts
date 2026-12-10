// T10 routing cost guard: migration 0072 routing_usage. Text checks always run; the real-DB block runs where
// LINK_TEST_DATABASE_URL is set (a throwaway Postgres, never prod), in its own schema, dropped after.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { LATEST_MIGRATION } from '../core/schema-version';

const DIR = join(__dirname, '..', '..', 'supabase', 'migrations');
const SQL = readFileSync(join(DIR, '0072_routing_usage.sql'), 'utf8');
const REPO_SRC = readFileSync(join(__dirname, '..', 'repositories', 'supabase', 'supabase.routing-usage.ts'), 'utf8');

describe('0072 text', () => {
  it('creates the month-keyed table with a non-negative count and RLS', () => {
    expect(SQL).toContain('create table if not exists routing_usage');
    expect(SQL).toMatch(/month\s+date primary key/);
    expect(SQL).toMatch(/shipments\s+integer not null default 0 check \(shipments >= 0\)/);
    expect(SQL).toContain('alter table routing_usage enable row level security');
  });
  it('is additive, comment included (the body never names a destructive verb)', () => {
    expect(SQL).not.toMatch(/concurrently|drop table|drop column|truncate|delete from|update |insert into/i);
    const comments = SQL.split('\n').map((l) => l.split('--')[1] ?? '').join('\n');
    expect(comments).not.toMatch(/truncate|delete|drop|update|insert/i);
  });
  it('the supabase add is one atomic upsert', () => {
    expect(REPO_SRC).toMatch(/on conflict \(month\) do update set shipments = routing_usage\.shipments \+ excluded\.shipments/);
  });
  it('LATEST_MIGRATION equals the highest file number', () => {
    const files = readdirSync(DIR).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
    expect(files[files.length - 1]!.slice(0, 4)).toBe(LATEST_MIGRATION);
  });
});

const URL = process.env['LINK_TEST_DATABASE_URL'];
const PROD_REF = 'ltcblcudlzlzfcyzlhpc';
describe.skipIf(!URL || URL.includes(PROD_REF))('0072 on a real Postgres', () => {
  it('applies twice; the upsert adds; a negative count is refused', async () => {
    const sql = postgres(URL!, { max: 1, onnotice: () => {} });
    const schema = `ru0072_${randomBytes(4).toString('hex')}`;
    try {
      await sql.unsafe(`create schema ${schema}`);
      await sql.begin(async (tx) => {
        await tx.unsafe(`set local search_path to ${schema}, public`);
        await tx.unsafe(SQL);
        await tx.unsafe(SQL);
        for (const n of [3, 4]) await tx`insert into routing_usage (month, shipments) values ('2026-12-01', ${n})
          on conflict (month) do update set shipments = routing_usage.shipments + excluded.shipments`;
        expect((await tx`select shipments from routing_usage where month = '2026-12-01'`)[0]!['shipments']).toBe(7);
        await expect(tx.savepoint((sp) => sp`insert into routing_usage (month, shipments) values ('2027-01-01', -1)`)).rejects.toThrow();
      });
    } finally {
      await sql.unsafe(`drop schema if exists ${schema} cascade`);
      await sql.end();
    }
  });
});
