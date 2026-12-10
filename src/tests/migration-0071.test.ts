// Leaders Discipleship (Lane B): migration 0071 lifegroup_leader_attendance. Text checks always run; the real-DB block runs
// where LINK_TEST_DATABASE_URL is set (a throwaway Postgres, never prod), in its own schema, dropped after.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { LATEST_MIGRATION } from '../core/schema-version';

const DIR = join(__dirname, '..', '..', 'supabase', 'migrations');
const SQL = readFileSync(join(DIR, '0071_lifegroup_leader_attendance.sql'), 'utf8');

describe('0071 text', () => {
  it('creates the table with its key, both cascading FKs and RLS', () => {
    expect(SQL).toContain('create table if not exists lifegroup_leader_attendance');
    expect(SQL).toContain('primary key (leader_id, lifegroup_id, week_start)');
    expect(SQL).toMatch(/leader_id\s+uuid not null references leaders\(id\)\s+on delete cascade/);
    expect(SQL).toMatch(/lifegroup_id\s+uuid not null references lifegroups\(id\)\s+on delete cascade/);
    expect(SQL).toMatch(/week_start\s+date not null/);
    expect(SQL).toMatch(/attended\s+boolean not null/);
    expect(SQL).toContain('alter table lifegroup_leader_attendance enable row level security');
  });
  it('is additive, comment included (the body never names a destructive verb)', () => {
    expect(SQL).not.toMatch(/concurrently|drop table|drop column|truncate|delete from|update |insert into/i);
    const comments = SQL.split('\n').map((l) => l.split('--')[1] ?? '').join('\n');
    expect(comments).not.toMatch(/truncate|delete|drop|update|insert/i);
  });
  it('LATEST_MIGRATION equals the highest file number (0071 or later)', () => {
    const files = readdirSync(DIR).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
    expect(files[files.length - 1]!.slice(0, 4)).toBe(LATEST_MIGRATION);
    expect(Number(LATEST_MIGRATION)).toBeGreaterThanOrEqual(71);
  });
});

const URL = process.env['LINK_TEST_DATABASE_URL'];
const PROD_REF = 'ltcblcudlzlzfcyzlhpc';
describe.skipIf(!URL || URL.includes(PROD_REF))('0071 on a real Postgres', () => {
  it('applies twice; leader and lifegroup deletes cascade the rows away', async () => {
    const sql = postgres(URL!, { max: 1, onnotice: () => {} });
    const schema = `bl0071_${randomBytes(4).toString('hex')}`;
    try {
      await sql.unsafe(`create schema ${schema}`);
      await sql.begin(async (tx) => {
        await tx.unsafe(`set local search_path to ${schema}, public`);
        await tx.unsafe('create table leaders (id uuid primary key)');
        await tx.unsafe('create table lifegroups (id uuid primary key)');
        await tx.unsafe(SQL);
        await tx.unsafe(SQL);
        const [l1, l2, g] = [randomUUID(), randomUUID(), randomUUID()];
        await tx`insert into leaders (id) values (${l1}), (${l2})`;
        await tx`insert into lifegroups (id) values (${g})`;
        await tx`insert into lifegroup_leader_attendance (leader_id, lifegroup_id, week_start, attended)
          values (${l1}, ${g}, '2026-03-07', true), (${l2}, ${g}, '2026-03-07', false)`;
        await tx`delete from leaders where id = ${l1}`;
        expect((await tx`select 1 from lifegroup_leader_attendance`).length).toBe(1);
        await tx`delete from lifegroups where id = ${g}`;
        expect((await tx`select 1 from lifegroup_leader_attendance`).length).toBe(0);
      });
    } finally {
      await sql.unsafe(`drop schema if exists ${schema} cascade`);
      await sql.end();
    }
  });
});
