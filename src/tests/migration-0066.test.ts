// L7 T1: migration 0066 (car log columns, dropped elsewhere, lift asks). Text checks always run; the real-DB block runs
// where LINK_TEST_DATABASE_URL is set (CI's throwaway Postgres, never prod), in its own schema, dropped after.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { LATEST_MIGRATION } from '../core/schema-version';
import { SupabaseBusRepository } from '../repositories/supabase/supabase.bus';

const SQL = readFileSync(join(__dirname, '..', '..', 'supabase', 'migrations', '0066_bus_car_log.sql'), 'utf8');
const count = (needle: string) => SQL.split(needle).length - 1;

describe('0066 text', () => {
  it('adds three columns to bus_run_vehicles and one to bus_run_riders', () => {
    const rv = SQL.slice(SQL.indexOf('alter table bus_run_vehicles'), SQL.indexOf('alter table bus_run_riders'));
    const rr = SQL.slice(SQL.indexOf('alter table bus_run_riders'), SQL.indexOf('create table'));
    expect(rv.split('add column if not exists').length - 1).toBe(3);
    expect(rr.split('add column if not exists').length - 1).toBe(1);
    expect(count('add column if not exists')).toBe(4);
  });
  it('creates bus_lift_asks with its key, cascade and RLS', () => {
    expect(SQL).toContain('create table if not exists bus_lift_asks');
    expect(SQL).toContain('primary key (run_id, student_id)');
    expect(SQL).toContain('references bus_runs(id) on delete cascade');
    expect(SQL).toContain('alter table bus_lift_asks enable row level security');
    expect(SQL).toMatch(/^\s+claim text,/m); // L7 T14: random per-tab id, no PII
  });
  it('is additive and the latest or older', () => {
    expect(SQL).not.toMatch(/concurrently|drop table|drop column/i);
    expect(Number(LATEST_MIGRATION)).toBeGreaterThanOrEqual(66);
  });
  it('review-L7-T1 #1: the saveRunVehicle upsert never writes the car log columns (a Generate must not wipe a saved log)', () => {
    const repo = readFileSync(join(__dirname, '..', 'repositories', 'supabase', 'supabase.bus.ts'), 'utf8');
    const save = repo.slice(repo.indexOf('async saveRunVehicle('), repo.indexOf('async deleteRunVehicle('));
    expect(save).toContain('insert into bus_run_vehicles');
    expect(save).not.toMatch(/logged_at|logged_by|car_log/);
  });
});

const URL = process.env['LINK_TEST_DATABASE_URL'];
const PROD_REF = 'ltcblcudlzlzfcyzlhpc';
describe.skipIf(!URL || URL.includes(PROD_REF))('0066 on a real Postgres', () => {
  it('applies twice; lift asks cascade from bus_runs', async () => {
    const sql = postgres(URL!, { max: 1, onnotice: () => {} });
    const schema = `bl0066_${randomBytes(4).toString('hex')}`;
    try {
      await sql.unsafe(`create schema ${schema}`);
      await sql.begin(async (tx) => {
        await tx.unsafe(`set local search_path to ${schema}, public`);
        // Minimal stubs in the scratch schema, so the ALTERs never reach public's bus tables.
        await tx.unsafe('create table bus_runs (id uuid primary key)');
        await tx.unsafe('create table bus_run_vehicles (id uuid primary key, run_id uuid not null references bus_runs(id) on delete cascade)');
        await tx.unsafe('create table bus_run_riders (id uuid primary key, run_id uuid not null references bus_runs(id) on delete cascade)');
        await tx.unsafe(SQL);
        await tx.unsafe(SQL);
        const cols = await tx`select table_name, column_name from information_schema.columns
          where table_schema = ${schema} and column_name in ('logged_at', 'logged_by', 'car_log', 'dropped_elsewhere')`;
        expect(cols.map((c) => `${c['table_name']}.${c['column_name']}`).sort()).toEqual([
          'bus_run_riders.dropped_elsewhere', 'bus_run_vehicles.car_log', 'bus_run_vehicles.logged_at', 'bus_run_vehicles.logged_by']);
        const [run, student] = [randomUUID(), randomUUID()];
        await tx`insert into bus_runs (id) values (${run})`;
        await tx`insert into bus_lift_asks (run_id, student_id) values (${run}, ${student})`;
        expect((await tx`insert into bus_lift_asks (run_id, student_id) values (${run}, ${student}) on conflict do nothing`).count).toBe(0);
        // review-L7-T1 #2: the repo's own SQL: one claim wins, and a yes sets needs_lift with or without an ask row.
        const repo = new SupabaseBusRepository(tx as never), s2 = randomUUID();
        expect([await repo.insertLiftAskIfAbsent(run, s2), await repo.insertLiftAskIfAbsent(run, s2)]).toEqual([true, false]);
        const s3 = randomUUID(); // L7 T14 (fable #5a): the same claim again is true, another is false
        expect([await repo.insertLiftAskIfAbsent(run, s3, 'tabA'), await repo.insertLiftAskIfAbsent(run, s3, 'tabA'),
          await repo.insertLiftAskIfAbsent(run, s3, 'tabB')]).toEqual([true, true, false]);
        await repo.setLiftNeeded(run, s2); await repo.setLiftNeeded(run, randomUUID());
        expect((await tx`select needs_lift from bus_lift_asks where run_id = ${run} and student_id <> ${student} and student_id <> ${s3}`).map((r) => r['needs_lift'])).toEqual([true, true]);
        await tx`delete from bus_runs where id = ${run}`;
        expect((await tx`select 1 from bus_lift_asks`).length).toBe(0);
      });
    } finally {
      await sql.unsafe(`drop schema if exists ${schema} cascade`);
      await sql.end();
    }
  });
});
