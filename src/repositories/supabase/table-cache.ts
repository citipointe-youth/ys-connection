import type { SqlClient } from './client';
import { requestContext } from '../../utils/request-context';

// Egress (Dec 2026): a whole-table read asks "has anything changed?" first and downloads the table only when the answer
// differs from the copy this instance already holds. The fingerprint covers every row version (ctid + xmin), so ANY writer
// (another instance, the console, an import, the SQL editor) changes it, and the result is as fresh as a plain read.
// Rows are cached as they came from the database: encrypted columns stay encrypted in memory.

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Entry = { v: string; rows: readonly Row[] };
type Store = { held: Map<string, Entry>; loading: Map<string, Promise<readonly Row[]>> };
const stores = new WeakMap<object, Store>(); // one per client

/** A caller may change what it gets: json and array values are copied, scalars and Dates are never mutated by the mappers. */
function own(r: Row): Row {
  const o: Row = { ...r };
  for (const k in o) if (o[k] !== null && typeof o[k] === 'object' && !(o[k] instanceof Date)) o[k] = structuredClone(o[k]);
  return o;
}

/**
 * All rows of `table`. One order per table: `order` is the `order by ...` fragment, always the same for that table.
 * `load` fetches the same rows in a smaller shape (attendance, grouped) and must give exactly what `select *` would, every column.
 * The fingerprint is read BEFORE the rows, so a write landing in between only causes one more download next time, never a stale hit.
 */
export async function cachedTable(sql: SqlClient, table: string, order = sql``, load?: () => Promise<Row[]>): Promise<Row[]> {
  let s = stores.get(sql);
  if (!s) stores.set(sql, (s = { held: new Map(), loading: new Map() }));
  const [f] = await sql`
    select count(*)::text || ':' || coalesce(sum(hashtidextended(ctid, xmin::text::bigint)), 0)::text as v from ${sql(table)}`;
  const v = f!['v'] as string;
  const hit = s.held.get(table);
  if (hit && hit.v === v) return hit.rows.map(own);
  const key = `${table}|${v}`; // callers that saw the same state share one download
  let p = s.loading.get(key);
  if (!p) {
    const { held, loading } = s;
    p = (async () => {
      try {
        // Outside the request's context: a request that times out cancels its own queries, and others may be waiting on this one.
        const rows = await requestContext.exit(async () => (load ? load() : [...(await sql`select * from ${sql(table)} ${order}`)] as Row[]));
        if (String(v).startsWith(`${rows.length}:`)) held.set(table, { v, rows }); // keep only a download that matches its own count
        return rows;
      } finally { loading.delete(key); }
    })();
    s.loading.set(key, p);
  }
  return (await p).map(own);
}
