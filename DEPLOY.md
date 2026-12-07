# DEPLOY — YS Connection

Ship with `bash scripts/ship.sh <branch>` (or `/ship`). It gates (SPA inline-script syntax, `npm run typecheck`, and a `public/sw.js` `CACHE` bump whenever anything else under `public/` changed), tests, rewrites the live block below, fast-forwards `master`, pushes, and reports the Vercel build. `--dry-run` runs the gates and prints the rest. The same gates + tests run on GitHub Actions (`.github/workflows/ci.yml`) on every push.
Pushing `master` builds on Vercel and the build applies migrations (`vercel-build` = `scripts/migrate.ts`). **Vercel auto-promotes every `master` build to production** (since 2026-10-20), so a push to `master` is a release: there is no manual promote step and no chance to read `/health` first. Check the clock before you push (no ships Fri 17:30-20:00 or Sun 10:00-12:00). After the build, read `Database up to date — …` in the build log and `/health` `schema.current`.
**Ship A (W0, round/w0): migration `0062` (additive: `link_outbox.claimed_at`), no `LINK_REV` change, SW `ysc-v194` (the shipper bumps it). Ship YS before the console. After the push: `/health` `schema.current` = `0062`; if it is null, read `schema.why` (`timeout`, `empty`, or a SQLSTATE) and note it in open-items (R-3). `/health` is now 503 when the db is down. Rollback = Instant Rollback (the column stays, nothing to undo); a phone still on the v194 page polls `/link/hub`, which v193 lacks, so its Consents hub shows an error until the page reloads onto the v193 SW. The link purges run from `/sync/alerts` only (one trigger today, the console POST; the cron once `CRON_SECRET` is set), so a final intake note goes at the next POST, not the next claim.**
**Grade logins (L1, Ship B): the Grade role is deleted; a stored `role = 'grade'` row can no longer sign in and its tokens stop resolving.** Before Ship B, Thomas retires the grade logins on `ysc-v194` (Youth Setup > the Junior/Senior logins switch) and pastes the retired ids into the ship notes. To restore them after a rollback below Ship B, the operator (never Claude) runs in the Supabase SQL editor: `update users set status = 'active' where id in (<ids>);`. After an L1 settings save, `ministryConfig.logins.retiredGradeIds`/`gradeRoleWasOn` and `roles.enabled.grade` are gone, so on v194 `roles.enabled.grade` defaults to `true` and Simple-off restores nothing; that SQL is the restore.
**Ship B module modes (L6), operator only, before the push:** a stored module mode `admin` (Admin only) now reads as On for every role. In Youth Setup on `ysc-v194` note which modules are Admin only today and turn off any that should not open to everyone. Also set `CRON_SECRET` (32+ chars) in Vercel so the daily `/sync/alerts` cron in `vercel.json` can run; ship notes list the SW bump to `ysc-v195` (the shipper's step).
**Ship B pre-check (L1, review X1), operator only, before the push:** `select count(*) from users where role = 'oversight' and quad is not null;` (counts only). From Ship B such a row is quad oversight (one quad, no import). If the count is above 0, clear those quads first (`update users set quad = null where role = 'oversight' and quad is not null and id in (<ids>);`) unless Thomas rules that login should be quad oversight.
**Rollback below Ship B (L1, review M1), operator only:** `ysc-v194` has no quad oversight, so an `oversight` row with a `quad` becomes all-quad oversight there (every quad's students, DNC phones, flows, import; with Notices on, every feed row). BEFORE the Instant Rollback run `select id from users where role = 'oversight' and quad is not null and status = 'active';` (note the ids), then `update users set status = 'inactive' where role = 'oversight' and quad is not null and status = 'active';`. After the roll-forward: `update users set status = 'active' where id in (<ids>);`. With Notices on, v194 admin/oversight also list the system feed rows until they age out (30 days).
**Rev 30 (consent buckets, migration `0067`, additive: `link_roster.category`): rollout and rollback, operator only.** Ship YS first, then the console. Rollback: roll the console back first (a rev-29 console sends no `category` key, so stored values stay), then Vercel Instant Rollback for YS; the column stays, nothing to undo.
**L2 (Ship B: `LINK_REV` 29, migration `0064`, additive): rollout and rollback (design 3.5), operator only.** Ship YS first, then the console in the same session.
1. Before rolling YS back: check the console is running and its log shows `push intakePlan` / `push consentPlan` lines after the last Decline, and that YS Problems shows no `intakeMark` in `pending-24h`. A Decline the console never took is lost by the rollback (rev 28 shows the row again) until the console takes it.
2. Roll back with Vercel Instant Rollback to the `ysc-v194` build. 0064 is additive; leave it. **A rollback to rev 28 is safe only while the console sends `declined: true`** (the rev-29 console does; rev 28 mirrors the pushed flag).
3. `phoneEdit` rows (IA-86), **after** the Instant Rollback (rev 28's batch schema rejects a new `phoneEdit`, so none can appear behind it; run before, it would miss edits accepted in the gap). A rev-28 claim skips the type and its 30-day wipe leaves `unclear` notes, so in the Supabase SQL editor run: `update link_outbox set note = null, status = case when status in ('pending','claimed','unclear') then 'cancelled' else status end, updated_at = now() where type = 'phoneEdit' and (note is not null or status in ('pending','claimed','unclear'));` then `select count(*) from link_outbox where type = 'phoneEdit' and note is not null;` must return 0. Cancelling an `unclear` row strands its console sent-log key: harmless (the key is per row, `...:<rowId>`); do not "fix" it.
4. Leave the console on rev 29; it talks to a rev-28 YS. Do not roll the console back below the release that sends `declined: true`.
5. Rolling the console back (YS stays 29) is safe: YS refuses phone edits with "The church PC needs an update" and declines keep working through the rev-28 path.
6. Carried from R-4 M8: a YS rollback to rev 27 after rev-28 marks exist drops the Leave-inactive restore step (stops `not-confirmed`); accepted, finish those rows in Elvanto.
7. Between Ship B's two parts (YS 29 live, console still 28): decline and undo in the YS app only. An Undo decline on the old console tab does not reach YS. Ship the console in the same session as YS.
8. (L2 review X2-6) Two things a rollback to `ysc-v194` loses. (a) v194's housekeeping deletes inactive unmatched DNC roster rows over 90 days old (IA-65 is not there), so those namesake students stop being DNC by name. **Before** the rollback run (counts only) `select count(*) from link_roster where active = false and match in ('none','ignored') and consent in ('contact','all') and updated_at < now() - interval '75 days';` and, if above 0, `update link_roster set updated_at = now() where active = false and match in ('none','ignored') and consent in ('contact','all') and updated_at < now() - interval '75 days';`. (b) v194's settings schema does not know `hideUnmarkedPhones`: any settings save there drops it. After the roll-forward re-check the "Hide phones with no consent mark" switch. Accepted: a flag that changes while rolled back gets no `dnc_since` stamp, so no `dnc` / `dnc_lift` notice is sent for it (the phone gate still follows the flag).
**L7 Bus (migration `0066`, additive; applied last in the round):** three columns on `bus_run_vehicles` (`logged_at`, `logged_by`, `car_log`), one on `bus_run_riders` (`dropped_elsewhere`), table `bus_lift_asks` (ids only, RLS on). No `LINK_REV` change. Rollback = Instant Rollback; the columns and table stay, unused. The `busRetention` housekeeping job deletes runs (and their car logs) over 3 years old; first deletions about Oct 2029.
Viewport gap nudge (24 Nov, `ysc-v187`): a 1px scroll on open when the phone reports the stale safe-area state; rollback = Instant Rollback to `91061d8`. Viewport gap follow-up (24 Nov, `ysc-v186`): the viewport toggle runs on every installed-app open, plus an Admin > System "Screen:" readout. No migration, no link change; rollback = Instant Rollback to `d0811be` (the Fable round). Fable round: `LINK_REV` 26, no migration, SW `ysc-v185`. Ship before console R2 (R2 needs this app at rev 24 or newer). Rollback = Instant Rollback to `64f272a` (rev 25); nothing to undo.
Rollback = Vercel dashboard > Deployments > the previous good build > Instant Rollback (migrations are additive, nothing to undo). While rolled back, Vercel stops auto-promoting; promote the fixed build by hand to turn it back on.

**Rollback below 0052 (the `director` -> `oversight` rename): run before Instant Rollback**, else oversight logins get 403 on an older build. In the Supabase SQL editor:

```sql
update users set role = 'director' where role = 'oversight';
update prayer_requests set created_by_role = 'director' where created_by_role = 'oversight';
update connections set assigned_by_role = 'director' where assigned_by_role = 'oversight';
update error_log set last_role = 'director' where last_role = 'oversight';
update app_settings set ministry_config = jsonb_set(ministry_config #- '{roles,enabled,oversight}', '{roles,enabled,director}', ministry_config->'roles'->'enabled'->'oversight')
 where id = 'global' and jsonb_typeof(ministry_config) = 'object' and jsonb_typeof(ministry_config->'roles'->'enabled') = 'object' and ministry_config->'roles'->'enabled' ? 'oversight';
```

**Rollback below bc18 (0044 dropped `bus_consents`)**: an older build reads that table. Before an Instant Rollback, the owner runs in the Supabase SQL editor: `create table if not exists bus_consents (id uuid primary key, student_id uuid unique references students(id) on delete cascade, guest_id uuid unique references bus_guests(id) on delete cascade, given boolean not null default false, note text, recorded_by text not null default '', recorded_at timestamptz not null default now(), check (student_id is not null or guest_id is not null)); alter table bus_consents enable row level security;` (empty: every rider reads Consent: not yet).

**Rollback below bus/remove-fixed-leaders (43e253b; 0026 is also not additive, it dropped `bus_leader_prefs.fixed_vehicle_id`)**: before an Instant Rollback to a build older than 0026, the owner also runs in the Supabase SQL editor: `alter table bus_leader_prefs add column if not exists fixed_vehicle_id uuid;` (any such target is also below 0044, so run the bc18 SQL above too).

**Shipping bc18 (0044 is not additive):** the Vercel build applies 0044 (it drops `bus_consents`) while the old build is still live, so the old build's Bus screens fail until the new build is live (about 1-3 min). Ship only when nobody is on Bus (not Friday afternoon or evening; the blockouts alone are not enough). If the build fails after the build log shows the migration applied, run the recreate SQL above at once.

**consent-hub/ys carries 0045 + 0046 (additive) and LINK_REV 19 (SW `ysc-v147`); ship before the console's consent-hub/console; rollback = Instant Rollback (tables stay, nothing to undo); the console at rev 19 against a rolled-back rev 18 app sends no snapshot (it checks appRev) and the old screens work as before.**

**fix24/ys (flows reassign + consent hub "Saving X of N" + `fix-no-field`, SW `ysc-v149`): no migration (`/health` `schema.current` stays `0046`), `LINK_REV` stays 19, ship order vs the console does not matter; rollback = Instant Rollback to 20c0632 (`ysc-v148`), nothing to undo.**

**round/2026-10-30: LINK_REV 21, no migration (`schema.current` stays 0051), SW ysc-v160; ship before the console; rollback = Instant Rollback to f800e08, nothing to undo.**

**Part 2: ID Checks (0053, additive, SW `ysc-v162`).** Ship after Part 1 (0052) has been live. Checklist:
1. Snapshot the prod DB first (0053 adds two tables); `FIELD_ENCRYPTION_KEY` is already set (required).
2. Ship outside Fri 17:30-20:00 and Sun 10:00-12:00. After the build: log shows `0053` applied and `Database up to date`; `/health` `schema.current` = `0053`.
3. `curl -s https://ys-connection.vercel.app/id-checks` must return a JSON 401 (not 500, not HTML).
4. The module stays Off until the admin turns it on (Youth Setup > Modules), sets the cycle start and ticks leaders in the Assign leaders grid.
5. Merge the console docs branch `feature/oversight-wording` (`wt24-console`) with Part 2. No console code, no `LINK_REV` change.
6. Rollback below Part 2 needs nothing: 0053 is additive and the tables stay unused. Rollback below Part 1 uses the SQL above, run before the Instant Rollback.

<!-- live -->
- master sha: 9a16754 (feat/consent-buckets)
- last ship: 2026-12-07 14:23 EAST
- migration: 0067
- SW version: ysc-v198
- promote: auto (Vercel promotes every master build); check /health after the build
- pending branches: chore/ship docs/nov-debug feat/bday-b1 feat/bday-b2 round-2026-12 ux17/bus 
<!-- /live -->

_The rel19/svc notes below predate auto-promote (2026-10-20): read "before the owner promotes" as "after the build"._

**rel19/ys (BUS-1 Trip logging + BUS-2 Charter bus, SW `ysc-v130`) carries migration `0038_bus_charter.sql`** (additive: `kind` on `bus_vehicles` + `bus_run_vehicles`, `vehicle_id` on `bus_addresses`). Apply it the repo's way at ship: the Vercel build's `scripts/migrate.ts` applies it; read `Database up to date — … (1 new)` in the build log and `/health` `schema.current` = `0038` before the owner promotes (never via the Supabase MCP).

**svc/ys (Service Visits, SW `ysc-v134`, `LINK_REV` 13) carries migration `0039_link_flow_service_visits.sql`** (additive: `service_visits int` on `link_flow_people`). The Vercel build applies it; read `Database up to date — … (1 new)` and `/health` `schema.current` = `0039` before the owner promotes (never via the Supabase MCP). Ship YS before the console's `feat/svc-visits`; a rev-13 console against an unpromoted rev-12 app is refused capabilities.

**Rollback of rel19/ys (to a pre-0038 build, e.g. `ec467c5` / `ysc-v128`) is safe but degrades.** Promote the previous deployment as usual; 0038 stays (additive, nothing to undo) and nothing crashes (`setup.service` checks `schema >=`, inserts get `kind` from its default, old upserts never touch `kind`/`vehicle_id`). But while the old build serves:
- bus drop-off rows (`bus_addresses.vehicle_id` set) show as ordinary saved addresses ("Bus drop off");
- a fleet bus is copied into a new night as a car (it routes to its drop-off as a normal car);
- old `ensureRun` takes the newest earlier run as `prev`, so a bare midweek trip run can wipe the carry-over (running cars, leaders, pool) for the next bus night. Re-check Car setup before that night, or roll forward again before it.
Roll forward = promote the rel19 build again. The new build reads `kind`/`vehicle_id` again, but a night created by the old build has its bus copied as a car: open Car setup and save the bus (Charter bus ticked) to re-kind tonight's copy.

**Dashboard birthdays reader (0051, ys/dashboard-birthdays):** the migration creates `dashboard.upcoming_birthdays` and the role `dashboard_reader` with NOLOGIN. To let the Personal Dashboard log in, the owner runs once in the Supabase SQL editor (never commit the password; keep it in the dashboard's secrets): `alter role dashboard_reader login password '<STRONG-PASSWORD>';`. The dashboard connects through the Session pooler as user `dashboard_reader.<ref>` (same host and port as `DATABASE_URL`) and runs `select * from dashboard.upcoming_birthdays order by days_away, first_name`. Revoke: `alter role dashboard_reader nologin;`.

Link contract changes (`src/core/link-*`, link/sync services+controllers, `src/tests/fixtures/elvanto-link/`): ship YS before the 11.1 console; console e2e = `spike/e2e-ys-link.js` in 11.1.

**mod17/ys (`LINK_REV` 17, claim reply `modules`, no migration, no `public/` change)** ships before the console's module-alignment branch. `/health` `schema.current` is unchanged (0043).
