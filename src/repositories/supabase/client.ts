import postgres from 'postgres';
import { env } from '../../config/env';
import { PG_ARRAY_TYPES } from './pg-arrays';
import { dbSsl } from '../../utils/db-ssl';
import { requestContext, type CancellableQuery } from '../../utils/request-context';

export type SqlClient = ReturnType<typeof postgres>;

// Coerce a DB timestamp column to an ISO string without ever throwing. The porsager
// driver normally returns a Date for timestamptz, but a null/string/number (or a
// row mangled by a transient pooler hiccup) used to blow up `(x as Date).toISOString()`
// with a TypeError -> 500. For a real Date this is identical to the old cast.
export const isoOrNull = (v: unknown): string | null => (v == null ? null : toIso(v));
export function toIso(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return new Date(v).toISOString();
  return new Date().toISOString();
}

// 7 Dec 2026 pool outages: a frozen Vercel instance keeps its pooler sockets (its idle timers cannot run), and in SESSION
// mode every open socket holds one of pool_size 30; a deploy cold-starts ~15 instances x 2 = full. The runtime therefore
// talks to Supavisor TRANSACTION mode (6543), where idle client sockets hold no backend. DATABASE_URL itself stays the
// Session string: migrate.ts (session SET + pg_advisory_lock) and the setup check need 5432. Runtime-safe in transaction
// mode: prepare:false, only pg_advisory_xact_lock inside sql.begin, no LISTEN / session SET / reserve.
export function runtimeDbUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname.endsWith('.pooler.supabase.com') && u.port === '5432') { u.port = '6543'; return u.toString(); }
  } catch { /* not a URL: postgres() reports it */ }
  return url;
}

// The actual, swappable postgres.js connection. Only accessed through getRealClient()
// below so a stuck connection can be torn down and replaced without anyone needing
// to know it happened.
let _realClient: SqlClient | undefined;

function createRealClient(): SqlClient {
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required when PERSISTENCE=supabase');
  return postgres(env.DATABASE_URL, { // runtimeDbUrl() NOT used: on 6543 the 2nd of two parallel queries hung (7 Dec ysc-v202, health schema timeout); see env-prod-db.md
    // Pool size per serverless instance. Kept SMALL on purpose. The binding limit on
    // the free tier is Supavisor's CLIENT-connection cap (EMAXCONN, limit 200), and
    // under a concurrent burst Vercel spins up many serverless instances at once — so
    // total pooler connections = (instances) x (max). A load test (2026-07-05) at
    // ~10-30 simultaneous Home loads hit `(EMAXCONN) max client connections reached,
    // limit: 200` and failed fast; raising max from 2->5 made it hit the ceiling
    // sooner, not later. Every extra connection per instance is multiplied across
    // every warm instance, so this stays low. The real fix for the target concurrency
    // is architectural (fewer requests per page / fewer queries per request), not a
    // bigger pool — see the incident notes in CLAUDE.md.
    max: 2, // 7 Dec 2026: kept at 2 (not 1): a query on the outer client inside sql.begin would wait forever on max 1
    prepare: false,
    ssl: dbSsl(env.DATABASE_URL),
    fetch_types: false, // no pg_type download per connection; the array types are in pg-arrays.ts
    types: PG_ARRAY_TYPES,
    // idle_timeout 30 s (W0 / I-1 fix 2, 5 Dec 2026): an idle backend held for 120 s pinned a Supavisor session slot
    // through a whole burst (the consent hub's 5 s polls across instances), so the pool refused new connections.
    // Trade-off: a warm instance reconnects more often (a fresh TCP+TLS to the pooler after 30 s idle); session
    // mode reconnects are cheap and reliable. max_lifetime stays 300 s.
    idle_timeout: 30,
    max_lifetime: 300,
    connect_timeout: 10, // fail fast if the DB doesn't respond (cold starts can be slow)
    connection: {
      statement_timeout: 15000,  // kill any query running > 15s (prevents indefinite hangs)
    },
  });
}

function getRealClient(): SqlClient {
  if (!_realClient) _realClient = createRealClient();
  return _realClient;
}

// Registers every query this request SENDS with requestContext so a route that
// times out (withTimeout, utils/timeout.ts) can call .cancel() on whatever's still
// running instead of abandoning it on a pooled connection.
// postgres.js's Query is lazy: Query.then()/catch()/finally() call handle(), which
// sends it. So never call query.then() here: that sent every nested fragment
// (sql`and status in ...`) as its own query ("syntax error at or near "and"",
// 2026-10-14). Instead hook handle(), which runs only when the query is really
// executed, and watch it with the base Promise.prototype.then (does not send).
type LazyQuery = CancellableQuery & Promise<unknown> & { handle: (...a: unknown[]) => unknown };

export function trackForCancellation(query: unknown): void {
  const store = requestContext.getStore();
  const q = query as LazyQuery | null;
  if (!store || !q || typeof q.cancel !== 'function' || typeof q.handle !== 'function') return;
  const handle = q.handle;
  let tracked = false;
  q.handle = function (this: LazyQuery, ...args: unknown[]) {
    if (!tracked) {
      tracked = true;
      store.pendingQueries.add(q);
      const untrack = () => { store.pendingQueries.delete(q); };
      Promise.prototype.then.call(q, untrack, untrack);
    }
    return handle.apply(this, args);
  };
}

// getSqlClient() returns a stable proxy that container.ts (and every repository it
// builds) captures exactly once for the life of the warm serverless instance. The
// proxy registers every query it dispatches with the request context
// (trackForCancellation) so a route that hits its timeout can cancel its own
// still-running queries, without threading the request id through every repository.
let _stableClient: SqlClient | undefined;

export function getSqlClient(): SqlClient {
  if (!_stableClient) {
    _stableClient = new Proxy(function sqlClientProxyTarget() { /* replaced via apply trap */ } as unknown as SqlClient, {
      apply(_target, thisArg, args) {
        const real = getRealClient();
        const query: unknown = Reflect.apply(real as unknown as (...a: unknown[]) => unknown, thisArg, args);
        trackForCancellation(query);
        return query;
      },
      get(_target, prop, _receiver) {
        const real = getRealClient();
        const value = (real as unknown as Record<PropertyKey, unknown>)[prop];
        return typeof value === 'function' ? value.bind(real) : value;
      },
    }) as SqlClient;
  }
  return _stableClient;
}
