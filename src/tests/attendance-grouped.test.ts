// 26 Dec 2026: the attendance tables are fetched grouped by session. What comes out must be the rows a plain select gives. The real-DB
// block runs where LINK_TEST_DATABASE_URL is set (CI's throwaway Postgres), rolled back.
import { describe, it, expect, afterAll } from 'vitest';
import postgres from 'postgres';
import type { SqlClient } from '../repositories/supabase/client';
import { SupabaseLifegroupAttendanceRepository, SupabaseServiceAttendanceRepository } from '../repositories/supabase/supabase.attendance';

const URL = process.env['LINK_TEST_DATABASE_URL'];
const PROD_REF = 'ltcblcudlzlzfcyzlhpc';
const u = (k: string, n: number) => `${k}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sorted = (rows: object[]) => rows.map((r) => JSON.stringify(Object.entries(r).sort())).sort();
/** Every column of a plain select, named as the app names it: one the grouped read leaves out shows as a difference. */
const plain = (rows: readonly Record<string, unknown>[]) =>
  rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.replace(/_(\w)/g, (_, c: string) => c.toUpperCase()), v])));

describe('grouped attendance with a stand-in client', () => {
  const client = (v: string, groups: object[]) => ((s: TemplateStringsArray | string) =>
    (typeof s === 'string' ? s : Promise.resolve(/as v from/.test(s.join('')) ? [{ v }] : groups))) as never;
  it('spreads each group back to one row per student; an empty table is no rows', async () => {
    const repo = new SupabaseServiceAttendanceRepository(client('3:1', [{ session_id: 's1', attended: true, students: 'a,b' }, { session_id: 's1', attended: false, students: 'c' }]));
    expect(await repo.findAll()).toEqual([{ studentId: 'a', sessionId: 's1', attended: true }, { studentId: 'b', sessionId: 's1', attended: true }, { studentId: 'c', sessionId: 's1', attended: false }]);
    expect(await new SupabaseLifegroupAttendanceRepository(client('0:0', [])).findAll()).toEqual([]);
  });
});

class Rollback extends Error {}
describe.skipIf(!URL || URL.includes(PROD_REF))('grouped attendance equals a plain select (real DB, rolled back)', () => {
  const sql = URL && !URL.includes(PROD_REF) ? postgres(URL, { max: 1, prepare: false, fetch_types: false, onnotice: () => {} }) : null;
  afterAll(async () => { await sql?.end({ timeout: 5 }); });
  it('both tables: empty, filled, then after a change, a delete and an insert', async () => {
    await sql!.begin(async (t) => {
      const q = t as unknown as SqlClient;
      await q`truncate service_sessions, lifegroups, lifegroup_weeks, students cascade`;
      const svc = new SupabaseServiceAttendanceRepository(q), grp = new SupabaseLifegroupAttendanceRepository(q);
      const same = async (n: number) => {
        const a = plain(await q`select * from service_attendance`), b = plain(await q`select * from lifegroup_attendance`);
        expect([a.length, b.length]).toEqual([n, n]);
        expect(sorted(await svc.findAll())).toEqual(sorted(a));
        expect(sorted(await grp.findAll())).toEqual(sorted(b));
      };
      await same(0);
      const S = 40, W = 6;
      await q`insert into students (id, first_name, last_name, gender) select x::uuid, 'Sample', 'Dummyton', 'female' from unnest(string_to_array(${Array.from({ length: S }, (_, i) => u('a', i)).join(',')}, ',')) x`;
      for (let w = 0; w < W; w++) {
        await q`insert into service_sessions (id, session_date, session_name, sort_order) values (${u('5', w)}, ${`2026-10-0${w + 1}`}, 'Youth', ${w})`;
        await q`insert into lifegroup_weeks (id, week_num, week_key, week_start) values (${u('4', w)}, ${w}, ${'k' + w}, ${`2026-10-0${w + 1}`})`;
        await q`insert into lifegroups (id, full_name, short_name) values (${u('6', w)}, ${'Group ' + w}, 'G')`;
      }
      const pairs = Array.from({ length: S * W }, (_, i) => [i % S, Math.floor(i / S)] as const);
      await svc.saveMany(pairs.map(([s, w]) => ({ studentId: u('a', s), sessionId: u('5', w), attended: (s * w) % 3 > 0 })));
      await grp.saveMany(pairs.map(([s, w]) => ({ studentId: u('a', s), weekId: u('4', w), lifegroupId: u('6', s % W), groupMet: (s + w) % 4 > 0, attended: (s * w) % 3 > 0 })));
      await same(S * W);
      await q`update service_attendance set attended = not attended where student_id = ${u('a', 7)}`;
      await q`update lifegroup_attendance set group_met = not group_met where student_id = ${u('a', 7)}`;
      await same(S * W);
      await q`delete from students where id = ${u('a', 8)}`;
      await same((S - 1) * W);
      throw new Rollback();
    }).catch((e: unknown) => { if (!(e instanceof Rollback)) throw e; });
  });
});
