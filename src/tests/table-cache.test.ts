// Egress round (Dec 2026): whole-table reads ask "has anything changed?" first. The real-DB block runs where
// LINK_TEST_DATABASE_URL is set (CI's throwaway Postgres), on its own scratch table.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import postgres from 'postgres';
import { PG_ARRAY_TYPES, parsePgArray, toPgArray } from '../repositories/supabase/pg-arrays';
import { cachedTable } from '../repositories/supabase/table-cache';
import { requestContext } from '../utils/request-context';

describe('pg arrays', () => {
  it('round-trips the awkward values', () => {
    const xs = ['plain', 'a,b', 'say "hi"', 'back\\slash', '{curly}', '', 'NULL', 'two\nlines', null];
    expect(parsePgArray(toPgArray(xs) as string)).toEqual(xs);
    expect(parsePgArray('{}')).toEqual([]);
    expect(toPgArray([])).toBe('{}');
    expect(parsePgArray('{7,8,NULL}')).toEqual(['7', '8', null]);
  });
  it('undefined is refused, as postgres.js does', () => { expect(() => toPgArray([undefined])).toThrow('UNDEFINED_VALUE'); });
});

describe('cachedTable with a stand-in client', () => {
  const fake = (v: string, rows: object[]) => {
    const inRequest: boolean[] = []; let downloads = 0;
    const sql = ((s: TemplateStringsArray | string) => {
      if (typeof s === 'string') return s;
      if (/as v from/.test(s.join(''))) return Promise.resolve([{ v }]);
      if (/select \*/.test(s.join(''))) { downloads++; inRequest.push(requestContext.getStore() !== undefined); return Promise.resolve(rows); }
      return '';
    }) as never;
    return { sql, inRequest, downloads: () => downloads };
  };
  it('the shared download is not one of the request\'s own queries, so that request timing out cannot cancel it for others', async () => {
    const f = fake('1:5', [{ id: 1 }]);
    await requestContext.run({ pendingQueries: new Set() } as never, () => cachedTable(f.sql, 'sample'));
    expect(f.inRequest).toEqual([false]);
  });
  it('a download whose row count does not match the check is never kept', async () => {
    const f = fake('2:5', [{ id: 1 }]);
    await cachedTable(f.sql, 'sample'); await cachedTable(f.sql, 'sample');
    expect(f.downloads()).toBe(2);
  });
});

const url = process.env.LINK_TEST_DATABASE_URL;
describe.skipIf(!url)('real Postgres', () => {
  const sent: string[] = [];
  const open = (debug = false) => postgres(url!, { max: 2, prepare: false, fetch_types: false, types: PG_ARRAY_TYPES, onnotice: () => {},
    ...(debug ? { debug: (_c: number, q: string) => { sent.push(q); } } : {}) }) as unknown as ReturnType<typeof postgres>;
  let sql: ReturnType<typeof postgres>, other: ReturnType<typeof postgres>;
  const T = 'table_cache_test';
  const read = () => cachedTable(sql, T, sql`order by id`);
  const downloads = () => sent.filter((q) => /select \* from/.test(q)).length;
  beforeAll(async () => {
    sql = open(true); other = open();
    await other`drop table if exists table_cache_test`;
    await other`create table table_cache_test (id int primary key, name text, doc jsonb, at timestamptz default now())`;
    await other`insert into table_cache_test (id, name, doc) select g, 'Sample ' || g, '{"a":[1]}' from generate_series(1, 50) g`;
  });
  afterAll(async () => { await other`drop table if exists table_cache_test`; await Promise.all([sql.end(), other.end()]); });

  it('unchanged: downloaded once; every kind of write by ANOTHER connection shows on the very next read', async () => {
    expect(await read()).toHaveLength(50);
    await read();
    expect(downloads()).toBe(1);
    await other`update table_cache_test set name = 'Sample changed' where id = 7`;
    expect((await read())[6]!.name).toBe('Sample changed');
    await other`delete from table_cache_test where id = 50`;
    expect(await read()).toHaveLength(49);
    await other`insert into table_cache_test (id, name) values (50, 'Sample back')`;
    expect((await read())[49]!.name).toBe('Sample back');
    await other.begin(async (tx) => { // delete and re-add in one transaction, same count
      await tx`delete from table_cache_test where id = 1`; await tx`insert into table_cache_test (id, name) values (1, 'Sample swapped')`; });
    expect((await read())[0]!.name).toBe('Sample swapped');
    await other`truncate table_cache_test`;
    expect(await read()).toEqual([]);
    const before = downloads();
    await read();
    expect(downloads()).toBe(before);
  });
  it('an uncommitted write does not show, its commit does', async () => {
    await other`insert into table_cache_test (id, name) values (1, 'Sample one')`;
    await read();
    await other.begin(async (tx) => {
      await tx`update table_cache_test set name = 'Sample pending'`;
      expect((await read())[0]!.name).toBe('Sample one');
    });
    expect((await read())[0]!.name).toBe('Sample pending');
  });
  it('concurrent callers share one download, and changing a result never changes the next one', async () => {
    await other`update table_cache_test set doc = '{"a":[1]}'`;
    const before = downloads();
    const [x, y] = await Promise.all([read(), read()]);
    expect(downloads() - before).toBeLessThanOrEqual(2); // 2 only when the first finished before the second asked
    x![0]!.doc.a.push(9); x![0]!.name = 'mutated'; x!.pop();
    expect(y![0]!.doc).toEqual({ a: [1] });
    expect((await read())[0]).toMatchObject({ name: 'Sample pending', doc: { a: [1] } });
  });
  it('a failed check is an error, never the old rows', async () => {
    await read();
    await other`alter table table_cache_test rename to table_cache_test_gone`;
    await expect(read()).rejects.toThrow(/does not exist/);
    await other`alter table table_cache_test_gone rename to table_cache_test`;
  });

  it('every array column in the schema has a registered type, and array parameters work', async () => {
    const cols = await other<{ typ: number }[]>`
      select distinct a.atttypid::int as typ from pg_attribute a join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace join pg_type t on t.oid = a.atttypid
      where n.nspname = 'public' and c.relkind = 'r' and t.typcategory = 'A' and not a.attisdropped`;
    const known = Object.values(PG_ARRAY_TYPES).map((t) => t.to);
    expect(cols.filter((c) => !known.includes(c.typ))).toEqual([]);
    const id = '00000000-0000-4000-8000-000000000001';
    const [r] = await other`select ${[id]}::uuid[] as u, ${['a,b', 'say "x"']}::text[] as t, ${[7, 8]}::int4[] as i, ${[]}::text[] as e,
      ${id}::uuid = any(${[id]}::uuid[]) as hit, 'b' = any(${['a', 'b']}) as plain`;
    expect(r).toEqual({ u: [id], t: ['a,b', 'say "x"'], i: [7, 8], e: [], hit: true, plain: true });
  });
});
