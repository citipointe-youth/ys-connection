# DEPLOY.md per-ship notes, rel19 to round/2026-10-30 (archived 2026-12-07)

Rollout/rollback notes for ships that are long live. Current notes: DEPLOY.md.

Viewport gap nudge (24 Nov, `ysc-v187`): a 1px scroll on open when the phone reports the stale safe-area state; rollback = Instant Rollback to `91061d8`. Viewport gap follow-up (24 Nov, `ysc-v186`): the viewport toggle runs on every installed-app open, plus an Admin > System "Screen:" readout. No migration, no link change; rollback = Instant Rollback to `d0811be` (the Fable round). Fable round: `LINK_REV` 26, no migration, SW `ysc-v185`. Ship before console R2 (R2 needs this app at rev 24 or newer). Rollback = Instant Rollback to `64f272a` (rev 25); nothing to undo.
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
_The rel19/svc notes below predate auto-promote (2026-10-20): read "before the owner promotes" as "after the build"._
**rel19/ys (BUS-1 Trip logging + BUS-2 Charter bus, SW `ysc-v130`) carries migration `0038_bus_charter.sql`** (additive: `kind` on `bus_vehicles` + `bus_run_vehicles`, `vehicle_id` on `bus_addresses`). Apply it the repo's way at ship: the Vercel build's `scripts/migrate.ts` applies it; read `Database up to date — … (1 new)` in the build log and `/health` `schema.current` = `0038` before the owner promotes (never via the Supabase MCP).
**svc/ys (Service Visits, SW `ysc-v134`, `LINK_REV` 13) carries migration `0039_link_flow_service_visits.sql`** (additive: `service_visits int` on `link_flow_people`). The Vercel build applies it; read `Database up to date — … (1 new)` and `/health` `schema.current` = `0039` before the owner promotes (never via the Supabase MCP). Ship YS before the console's `feat/svc-visits`; a rev-13 console against an unpromoted rev-12 app is refused capabilities.
**Rollback of rel19/ys (to a pre-0038 build, e.g. `ec467c5` / `ysc-v128`) is safe but degrades.** Promote the previous deployment as usual; 0038 stays (additive, nothing to undo) and nothing crashes (`setup.service` checks `schema >=`, inserts get `kind` from its default, old upserts never touch `kind`/`vehicle_id`). But while the old build serves:
- bus drop-off rows (`bus_addresses.vehicle_id` set) show as ordinary saved addresses ("Bus drop off");
- a fleet bus is copied into a new night as a car (it routes to its drop-off as a normal car);
- old `ensureRun` takes the newest earlier run as `prev`, so a bare midweek trip run can wipe the carry-over (running cars, leaders, pool) for the next bus night. Re-check Car setup before that night, or roll forward again before it.
Roll forward = promote the rel19 build again. The new build reads `kind`/`vehicle_id` again, but a night created by the old build has its bus copied as a car: open Car setup and save the bus (Charter bus ticked) to re-kind tonight's copy.
**mod17/ys (`LINK_REV` 17, claim reply `modules`, no migration, no `public/` change)** ships before the console's module-alignment branch. `/health` `schema.current` is unchanged (0043).

**Shipping bc18 (0044 is not additive):** the Vercel build applies 0044 (it drops `bus_consents`) while the old build is still live, so the old build's Bus screens fail until the new build is live (about 1-3 min). Ship only when nobody is on Bus (not Friday afternoon or evening; the blockouts alone are not enough). If the build fails after the build log shows the migration applied, run the recreate SQL above at once.
