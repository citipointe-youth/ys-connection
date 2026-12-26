# Environment variables and production database

```
PORT=4300
NODE_ENV=production      # LOCAL/other hosts only. Do NOT set NODE_ENV in Vercel: it makes Vercel skip devDependencies, so `tsx` is missing in the build.
PERSISTENCE=supabase     # production; use "memory" for local dev with seed data
DATABASE_URL=<supabase-connection-string>
CORS_ORIGINS=*
APP_ORIGIN=https://<your-deployment>.vercel.app   # CORS fallback when CORS_ORIGINS is unset
SESSION_SECRET=<random>  # REQUIRED in production, or session tokens can be forged
SETUP_CODE=<16+ chars>   # first-run admin creation (setup screen); ignored once an admin exists
GOOGLE_SA_JSON=<key file as one line>   # Bus; replaces the three GOOGLE_SA_* vars (they still work; JSON wins if both set)
GOOGLE_MAPS_API_KEY=<key>               # Bus; always required
LINK_SYNC_TOKEN=<32+ chars>             # Elvanto link console (/sync/*); unset or shorter = /sync answers 503 LINK_OFF
VAPID_PUBLIC_KEY=<base64url>            # Notice alerts (web push). Any of the three unset = alerts silently off
VAPID_PRIVATE_KEY=<base64url>           #   ("Alerts aren't set up yet"). Make a pair: npx web-push generate-vapid-keys
VAPID_SUBJECT=<mailto: or https: URL>   #   Contact sent to the push services, e.g. https://ys-connection.vercel.app
CRON_SECRET=<32+ chars>                 # Vercel cron catch-up GET /sync/alerts (Bearer). Unset or shorter = that GET answers 503 CRON_OFF, nothing runs.
                                        #   The `vercel.json` cron entry exists since round 2026-12 (daily 23:00 UTC = 09:00 Brisbane, L8 T23) but fires only once this is set (Vercel sends it as the Bearer).
                                        #   Until Thomas sets it in Vercel (before Ship B) the console's 15-min POST /sync/alerts is the only scheduler.

# Required whenever PERSISTENCE=supabase — read directly from process.env by
# src/utils/field-crypto.ts, NOT via src/config/env.ts. Encrypts students.mobile,
# students.parent_phone and the other data listed in the security.md runbook. See the "Phone field encryption at rest" section below.
FIELD_ENCRYPTION_KEY=<base64, 32 bytes>
FIELD_ENCRYPTION_KEY_ID=<id>
FIELD_ENCRYPTION_KEY_PREV=<base64>    # from a key rotation on; do not remove, see the runbook in security.md
FIELD_ENCRYPTION_KEY_PREV_ID=<id>     # same
```

⚠ **`FIELD_ENCRYPTION_KEY` is a hard runtime dependency of nearly every read endpoint** once any row is encrypted — a whole-table read maps every row through the decrypt, so one undecryptable value fails the entire query (Home / `/overview` / `/trends` / `/students` / `/connections` together). It must be set in prod env **before or with** any deploy that ships the encryption-aware code, never after. Losing it = permanently losing everything it encrypts, not only the phone columns (list: the key rotation runbook in `docs/areas/security.md`).

**GOTCHA — production `DATABASE_URL` must use the connection POOLER, not the direct connection.** On Vercel serverless, the direct connection (`db.<ref>.supabase.co:5432`) fails because Supabase now serves it over IPv6 only and Vercel functions are IPv4. Use the Supavisor pooler with the `postgres.<ref>` username: `postgresql://postgres.<ref>:<password>@aws-1-ap-southeast-2.pooler.supabase.com:5432/postgres`.

**Use SESSION mode (port `5432`), NOT transaction mode (`6543`).** The transaction-mode pooler intermittently handed back dead connections (queries dispatched, no response, 20 s timeout → 503) under this app's serverless + burst pattern — the root cause of the 2026-07 outage. Session mode fixed it; see "Production database" below and docs/archive/history/HISTORY.md "✅ RESOLVED — the actual root cause was the pooler CONNECTION MODE (2026-07-06)" for the full evidence.

The `0015` migration now carries the role `statement_timeout = '15s'` (wrapped so it can never fail a deploy); the manual `ALTER ROLE` step in the 2026-07-05 history is no longer needed for a new database.

- **Google (Bus):** The prod `GOOGLE_SA_PRIVATE_KEY` is stored as the bare base64 body (no BEGIN/END lines) — `normalisePrivateKey` rewraps it; don't "fix" that path away. **The Google key now also needs Routes API `computeRoutes`** (past-night route maps). The Vercel MCP can't write prod env vars (403) — the owner edits them in the dashboard, then redeploys.

### Production database

The 2026-07 production incident (every endpoint 503'ing together) had two causes: the transaction-mode Supavisor pooler handing back dead connections (fixed by session mode, above) and a login rate limiter keyed by raw IP behind the church's shared NAT (now IP + account). Full investigation: docs/archive/history/HISTORY.md "Production performance incident", "Incident continuation" and "✅ RESOLVED — the actual root cause was the pooler CONNECTION MODE (2026-07-06)". Levers and the remedy:

**Session-mode trade-off + mitigation levers (if the connection ceiling is ever hit).** Session mode holds a dedicated backend per app connection (transaction mode multiplexed them), so the ceiling is `max_connections = 60`. **Correction 2026-10-09:** the binding limit is the Supavisor session **Pool Size (15)** — `EMAXCONNSESSION … pool_size: 15` fired 52× since July (3× on 2026-10-09 right after a deploy). Raise Pool Size in the dashboard (≈30 is safe at max_connections 60). **2026-10-14:** it recurred after two deploys ~40 min apart (bus /trends /prayers 500s). `isTransientDbError` (`src/utils/transient-db.ts`) now maps `XX000` + `(EMAXCONN…)` to a 503 the SPA retries, and `trackForCancellation` (`client.ts`) no longer runs nested sql`` fragments as standalone queries (postgres.js `.then()` executes; ~571 syntax errors/h since 13 Oct). Pool Size raise still pending (operator). At current usage this is comfortable (~5–20 of 60), and it should still serve 30–40 leaders because connections are per *Vercel instance* (not per user — Fluid Compute packs many users onto few instances at `max: 2` each) and the `GET /batch` endpoint already cut requests-per-screen. **If a real Friday-night session ever approaches the limit** (symptom: new connections failing / queueing under peak load), the levers, in order of preference:
1. **Lower the app's `idle_timeout`** in `client.ts` (30 s since Ship A, W0 5 Dec 2026; was 120 s) so idle backends free their slot faster — more headroom without touching infra. (Reconnects are cheap + reliable in session mode, unlike the transaction-mode dead-connection issue we escaped.)
2. **Raise the Supavisor Pool Size** (Supabase Dashboard → Database → Connection Pooling), staying under `max_connections = 60`.
3. **Keep the app's `max` low** (currently 2) so total held backends = instances × max stays bounded. Do **not** stress-test production to find the limit — heavy load testing is what degraded the pooler during the incident. Watch the connection count during a real session instead.

   - **Operational remedy** if the pooler is ever saturated by orphans (symptom: even a single
     `/auth/login` takes 20s→503 while `/health` is fine): terminate them in the Supabase SQL
     editor —
     ```sql
     select pid, pg_terminate_backend(pid), now()-query_start
     from pg_stat_activity
     where state='active' and wait_event='ClientRead'
       and pid<>pg_backend_pid() and now()-query_start > interval '60 seconds';
     ```
     (Claude cannot run `pg_terminate_backend` — it's blocked as a destructive prod-infra action;
     the human must run it.)

**Fix (7 Dec 2026, ysc-v202):** root cause found from the Supavisor logs. A frozen Vercel instance keeps its 2 session-mode sockets (JS idle timers cannot run while frozen), and a promote plus every SPA reloading on the new service worker cold-starts ~12-15 instances, so 15 x 2 = pool_size 30. Not migrate.ts (1 socket, closed in 4 s). The runtime now uses Supavisor TRANSACTION mode: `runtimeDbUrl()` in `src/repositories/supabase/client.ts` swaps `*.pooler.supabase.com:5432` to `:6543`. DATABASE_URL stays the Session string, because migrate.ts and the setup check need 5432. `max` stays 2: on max 1 an outer-client query inside `sql.begin` would wait forever. **REVERTED the same evening:** on 6543 the second of two parallel queries on one instance hung (health's `Promise.all([probeDb, schemaVersion])` gave `schema.why: timeout` on every fresh compute, with nothing waiting in pg_stat_activity and no Supavisor error), so any page with parallel queries could hang. The runtime is back on 5432. `runtimeDbUrl()` stays, unused, for a future try that first proves parallel queries work on 6543 (perhaps postgres.js pipelining with Supavisor transaction mode). The post-deploy pool problem is OPEN again; next options: `@vercel/functions` attachDatabasePool, or pool_size 45.

**7 Dec 2026 18:30-18:38 outage (after the ysc-v200 push):** EMAXCONNSESSION pool_size 30 with all 30 backends `idle` (Supavisor, user postgres, no open xact) and not clearing after 6 min: frozen old Vercel instances keep their Supavisor client sockets, so the 30 s `idle_timeout` never fires. Remedy (operator-approved, read pg_stat_activity first): `select pg_terminate_backend(pid) from pg_stat_activity where backend_type='client backend' and usename='postgres' and application_name='Supavisor' and state='idle';` -> healthy within seconds. Recurs after deploys (9 Oct, 14 Oct, 7 Dec); check `/health` for ~5 min after every push.

**25 Dec 2026 ~05:59 to 06:00:50 Brisbane, 503s:** pooler logs show `EMAXCONNSESSION` (`pool_size: 30`), proven. 31 connections came from 22 Vercel addresses in seconds, with no deploy before it (the first time seen without one). Likely, not proven: suspended instances keeping connections, set off by an admin sign-in or page load fanning out. Why 22 instances: unknown. Over by 06:05. No fix applied; options: pool size 30 to 45 (operator's call, 30 kept on 4 Dec), or `idle_timeout` 30 to 5 with a `waitUntil` keep-awake, then sending the admin reads in turn.

**Ship A (W0, 5 Dec 2026).** `idle_timeout` 30 s (I-1 fix 2); the pool stays 30 (4 Dec ruling). The link purges (inactive roster rows, old notes, `link_log`, final intake rows) left `claim()` and run from `/sync/alerts` (`syncService.housekeep()`, before the alert run and before its body check, whatever VAPID or the notices module say). Today there is one trigger, the console's quarter-hour POST; the Vercel cron becomes the second once `CRON_SECRET` is set (until then `GET /sync/alerts` is 503 `CRON_OFF`). So a final intake note goes at the next POST (about 15 min, up to an hour after a failed POST), not at once. The note wipes run first, every statement runs even if one fails, and the whole run is capped at 10 s; a failure is one Error log row `housekeep-failed`. Migration `0062` adds `link_outbox.claimed_at` (SQL only: queue wait = `claimed_at - created_at`). `/health` answers 503 with `status: 'down'` when the db probe fails (HC-B6), keeps a down or null result 5 s (a good one 30 s), and `schema.why` says why `schema.current` is null: `timeout`, `empty` (the read saw no rows: role or RLS) or a SQLSTATE (R-3).

## Egress: whole-table reads check first (17 Dec 2026)

- **`cachedTable(sql, table, order?)`** (`src/repositories/supabase/table-cache.ts`) is how a repo reads a whole table. It asks for a fingerprint (about 100 bytes) and downloads the rows only when the table changed since this instance last read it. Any writer changes the fingerprint, so it is as fresh as `select *`. Use it for a new `findAll` on a table that is read often and changes seldom; keep plain SQL for filtered reads. One `order` per table. A column added by hand does not change the fingerprint; a normal release is safe, because the migration runs before the new code starts. `service_attendance` and `lifegroup_attendance` pass a `load` that fetches them grouped (one row per session and mark, with its student ids) and spreads them back into the same rows: a migration that adds a column to either must add it to that query (`attendance-grouped.test.ts` fails on CI otherwise).
- **Array columns:** the client runs with `fetch_types: false`, so postgres.js knows only the array types listed in `pg-arrays.ts` (text, uuid, int4). **A migration that adds an array column of another type must add a line there**; `table-cache.test.ts` compares the real schema with the list on CI.
- **Encrypted connections (17 Dec 2026):** `dbSsl()` (`src/utils/db-ssl.ts`) sets `ssl: 'require'` on every connection except to this machine, the build's migrate step included. It costs about 4 KB a connection. Every new `postgres()` client must pass it.
- Baseline, before and after: spec `docs/superpowers/specs/2026-12-17-egress-design.md`.
