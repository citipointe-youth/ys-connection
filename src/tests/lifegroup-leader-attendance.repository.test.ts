import { describe, it, expect } from 'vitest';
import { InMemoryLifegroupLeaderAttendanceRepository } from '../repositories/in-memory';
import { SupabaseLifegroupLeaderAttendanceRepository } from '../repositories/supabase';
import { bindImportRepos } from '../repositories/supabase/with-transaction';
import type { LifegroupLeaderAttendance } from '../core/entities/attendance';

const row = (o: Partial<LifegroupLeaderAttendance> = {}): LifegroupLeaderAttendance =>
  ({ leaderId: 'l1', lifegroupId: 'g1', weekStart: '2026-03-07', attended: true, ...o });

describe('InMemoryLifegroupLeaderAttendanceRepository', () => {
  it('round-trips saved rows', async () => {
    const r = new InMemoryLifegroupLeaderAttendanceRepository();
    await r.saveMany([row(), row({ leaderId: 'l2', attended: false })]);
    expect((await r.findAll()).length).toBe(2);
  });
  it('the same key twice keeps one row with the latest attended', async () => {
    const r = new InMemoryLifegroupLeaderAttendanceRepository();
    await r.saveMany([row({ attended: false })]);
    await r.saveMany([row({ attended: true })]);
    expect(await r.findAll()).toEqual([row({ attended: true })]);
  });
  it('deleteAll empties', async () => {
    const r = new InMemoryLifegroupLeaderAttendanceRepository();
    await r.saveMany([row()]);
    await r.deleteAll();
    expect(await r.findAll()).toEqual([]);
  });
  it('findAll returns clones', async () => {
    const r = new InMemoryLifegroupLeaderAttendanceRepository();
    await r.saveMany([row()]);
    (await r.findAll())[0]!.attended = false;
    expect((await r.findAll())[0]!.attended).toBe(true);
  });
});

describe('SupabaseLifegroupLeaderAttendanceRepository (SQL text through a fake tag)', () => {
  function fakeSql() {
    const calls: string[] = [];
    const sql: any = (strings: TemplateStringsArray, ...vals: unknown[]) => {
      calls.push(strings.join('?'));
      void vals;
      return Promise.resolve([]);
    };
    // sql(rows) used as a helper inside the template: return a marker, not a promise
    const tag: any = (a: any, ...b: unknown[]) => (Array.isArray(a) && 'raw' in a ? sql(a, ...b) : { helper: a });
    return { tag, calls };
  }
  it('upserts with one on-conflict statement per chunk', async () => {
    const { tag, calls } = fakeSql();
    await new SupabaseLifegroupLeaderAttendanceRepository(tag).saveMany([row(), row({ leaderId: 'l2' })]);
    expect(calls.length).toBe(1);
    expect(calls[0]).toContain('on conflict (leader_id, lifegroup_id, week_start) do update set attended = excluded.attended');
  });
  it('saveMany of nothing issues nothing; deleteAll truncates', async () => {
    const { tag, calls } = fakeSql();
    const repo = new SupabaseLifegroupLeaderAttendanceRepository(tag);
    await repo.saveMany([]);
    expect(calls.length).toBe(0);
    await repo.deleteAll();
    expect(calls[0]).toContain('truncate table lifegroup_leader_attendance');
  });
  it('findAll maps week_start to a date-only string', async () => {
    const tag: any = (a: any) => Promise.resolve([{ leader_id: 'l1', lifegroup_id: 'g1', week_start: new Date('2026-03-07T00:00:00Z'), attended: true }]);
    expect(await new SupabaseLifegroupLeaderAttendanceRepository(tag).findAll()).toEqual([row()]);
  });
  it('bindImportRepos includes lifegroupLeaderAttendance', () => {
    expect(bindImportRepos((() => Promise.resolve([])) as any).lifegroupLeaderAttendance).toBeInstanceOf(SupabaseLifegroupLeaderAttendanceRepository);
  });
});
