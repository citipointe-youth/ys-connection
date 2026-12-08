# Bus simplify + check-in account Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Collapse YS Connection Bus to a Board and a My car view (carry-over on add, Fill empty seats, Suggest moves, Log a lift, charter switch, privacy by server redaction for every login), collapse Accounts > Retired, and add the `checkin` door login, all behind one SW bump to `ysc-v205`.

**Architecture:** Lane 0 builds the shared pieces once (S1-S5). Lane A (Bus SPA and server) and Lane B (check-in account) then build in separate worktrees off the Lane 0 commit and merge in order A then B. Old routes stay (round 1); no migration, no console change.

**Tech Stack:** TypeScript/Express, zod, vitest (`src/tests/`), one inline-script SPA (`public/index.html`), in-memory repos plus `busFixture` (`src/tests/helpers/bus-fixtures.ts`) for tests.

**Spec:** `docs/superpowers/specs/2026-12-08-bus-simplify-spec.md` (final; every ruling in it is not to be re-opened). Task text cites its ids (S1, AL-4, PM-4, CI-1, D7 ...) instead of copying it: **read the cited sections before starting a task, copy strings verbatim from them.** Code anchors in the spec are line numbers from `ysc-v204`: grep for the function name if a line has moved.

## Global Constraints

- Round 1 only: no server route is removed or renamed; round 2 deletes (spec section 0 "Out") are NOT tasks. No migration (`LATEST_MIGRATION` stays `'0070'`), no `LINK_REV` change, no console change, no `vercel.json` / `API_RE` edit (new routes are under `/bus/*`, already registered).
- `public/sw.js` is edited only in task F-1 (`const CACHE = 'ysc-v204'` becomes `'ysc-v205'`). No lane touches it.
- Every `public/index.html` task ends with `node scripts/check-spa-syntax.js`. SPA rules: `docs/areas/spa-rules.md` (no contraction inside a single-quoted string, `esc()` every user-data interpolation, pass ids not names through `onclick`, no emoji in the BUS MODULE block, no dark mode, helpers the link block calls are global, `/*BUS-HOOK*/` lines stay one line). New Bus code lives inside the `/* ── BUS MODULE ── */` parts.
- Words in new screens and in the server error strings reachable from them: "student" and "leader" only (never kid, rider, person, adult); PM-8.
- Every new non-GET `auth: true` route in `router.ts` needs `scope: ruling('...')` (copy the Bus one) or `applyWriteGuard` throws at startup.
- Fictional names only in tests and fixtures (Sample, Dummyton, Codeman, Zara K, Jess T, and the spec's own example strings Sam L, Eli W, Zoe H, Sam K, Frogs Van, YA Van). No personal data in logs, commits or error strings.
- Where a **Verify** line names several test files, run each as its own `npx vitest run src/tests/<file>.test.ts` (one file per command). Never `require()` or run a console/runner script to check syntax: `node --check` or `node scripts/check-spa-syntax.js` only.
- Bulk paths cap at 50. Status/quad colours are not configurable.
- Run tests one file at a time: `npx vitest run src/tests/<file>.test.ts`; type check `npx tsc --noEmit`. Never run `deploy.ps1`, `ship.sh` or push. Never kill processes by image name.
- Commits: explicit paths, never `git add -A`; end every commit message with the two attribution lines the session supplies (`Co-Authored-By: ...` and `Claude-Session: ...`). Do not commit this plan file in a lane branch.
- Task skeleton (every task): **Red** (write the listed tests, run the command, see them fail for the stated reason) -> **Green** (implement the listed signatures) -> **Verify** (the command again, plus `npx tsc --noEmit` when `.ts` changed, plus `node scripts/check-spa-syntax.js` when `public/index.html` changed) -> **Commit**.

## Review Focus

Inputs the spec implies but its tests do not name; each is pinned in the task shown.

1. A student with null gender and/or null grade (new or walk-in): chip order, Fill order and the guard never throw; null grade sorts last; null gender is never restricted by the girl rule (A-15, A-5, L0-2).
2. History edge cases for carry-over and S1: the last fleet car was deleted or is no longer a run vehicle; the student's only rides are own-car or logged-lift rides; a student with no home address at all (S1 goes straight to the place pick, no empty radio) (L0-3, L0-5, L0-6).
3. Names with an apostrophe or 60+ characters ("O'Brien-Dummyton ...") in S1 title, chips, move tray, Suggest sentence and toasts: escaped, no syntax break, no ids-as-names in `onclick` (L0-6, A-17, A-20).
4. Door name edge cases: non-ASCII ("Zoe with diaeresis"), exactly 60 vs 61 characters, a bad percent-escape; and the midnight token expiry on a DST-changing day in a configured `structure.timeZone` (B-3, B-5).
5. Fill, Suggest and the summary line on degenerate runs: zero running cars, cars with no leader, only the charter bus (charter off), zero students: no throw, `placed: 0`, "No students yet." / "Everyone has a car." (A-5, A-6, A-12, A-16).

## Lanes, worktrees, parallelism

| Lane | Scope | Worktree / branch | Base | Tasks |
|---|---|---|---|---|
| 0 (shared, first) | S1-S5: `bus:lift` + `checkin` role, guard, carry-over, `/bus/lift` POST and GET, address-confirm sheet | `C:\Users\ThomasPC\wt\ys-bus`, `feat/bus-simplify` (the integration branch) | current tip (spec commit `9dd495de`; this plan travels with it) | L0-1 to L0-6 |
| A | Bus SPA + server (design 5-7) + Retired collapse (design 10) | `C:\Users\ThomasPC\wt\ys-bus-a`, `bus/lane-a` | Lane 0 commit | A-1 to A-26 |
| B | check-in account (design 11) | `C:\Users\ThomasPC\wt\ys-bus-b`, `bus/lane-b` | Lane 0 commit | B-1 to B-15 |
| Final | SW bump, docs, gates | integration worktree | after A then B merged | F-1, F-2 |

Create A and B with `git -C C:\Users\ThomasPC\wt\ys-bus worktree add C:\Users\ThomasPC\wt\ys-bus-a -b bus/lane-a feat/bus-simplify` (same for b) then `npm ci` in each.

**Parallelism choice: A and B build in parallel (two builders, the lean cap), in separate worktrees off the Lane 0 commit, and merge in order A then B with B rebased onto the merged result.** Why: B depends on Lane 0 only, the two lanes touch different functions in the shared files, and a rebase of the smaller lane (B) over the larger (A) is the cheapest place to resolve any overlap; sequential building would cost wall time and buy only a conflict-free rebase of work that is already disjoint. Conflict control:
- Lane 0 owns `bus:lift` and the `checkin` entry in `access-control.ts`, `enums.ts`, the `account.service.ts` Zod enum, and the `lift`/`liftAddress` code in `bus.service.ts`. Lane A edits only the four existing role lines in `ROLE_PERMISSIONS` (task A-3); Lane B never edits `access-control.ts`.
- Hot spots, resolve on rebase and say so in the commit: (1) `public/index.html` Accounts region: A-26 (Retired group, `index.html:~8164`) vs B-11 (`_accRowHtml`, `roleOrder` ~8135, `_accRoleOptions`); (2) `src/api/http/router.ts`: A adds three route lines after `/bus/lift` (~247), B adds `allowCheckin: true` to existing lines; (3) `bus.service.ts`: B touches only `selfLeaderId`/`allowed()` (~335-339) and the two places gates, A everything else; (4) `public/index.html` `renderBus` region vs B's `render()` bounce (~4132), `hdr()` (~1361): different functions.
- Test files are per lane: A extends `spa-bus.test.ts` and `bus.*.test.ts`; B uses new files `checkin.*.test.ts` only (plus `link.*` additions it names).
- Merge procedure: after Lane A's reviews (A1 and A2) are clean: in the integration worktree `git merge --no-ff bus/lane-a`, run the full gate. Then in `ys-bus-b`: `git rebase feat/bus-simplify`, run the full gate **and re-run `checkin.allowlist.test.ts`** (A adds `auth: true` routes that the allowlist loop must see as 403 for `checkin`), then review, then `git merge --no-ff bus/lane-b`.
- If the B rebase conflicts outside the four hot spots, stop and report: fall back to building the rest of B after A is merged.

---

## Lane 0 (shared, built first, one deep Opus reviewer)

### Task L0-1: `bus:lift` action and the `checkin` role (S4, D10, CI-R1 server half)

**Files:** Modify `src/services/access-control.ts` (Action union ~24-27, `ROLE_PERMISSIONS` ~36), `src/core/types/enums.ts:84`, `src/services/account.service.ts:30`; Test `src/tests/access-control.test.ts` (add), `src/tests/checkin.role.test.ts` (create).
**Interfaces:** Produces `Action` gains `'bus:lift'`; `USER_ROLES` gains `'checkin'`; `can(actor('checkin'), a)` true for exactly `link:use`, `intake:write`, `bus:lift`. Put each role on its own line in `ROLE_PERMISSIONS` so Lane A's PM-1 edit touches only existing lines.

- [ ] **Red** `access-control.test.ts`: `bus:lift` true for leader, quad, oversight, admin, checkin. For `checkin`: true for `link:use`, `intake:write`, `bus:lift`; false for `student:read`, `bus:use`, `bus:roster`, `bus:coordinate`, `bus:analysis`, `leader:write`, `connection:write`, `admin:manage`. `checkin.role.test.ts`: admin creates an account with role `checkin` through the account service (fails today: Zod enum); a non-admin cannot.
- [ ] **Green** Add the action, the role string, the fifth `ROLE_PERMISSIONS` entry, the Zod enum value. Run `npx tsc --noEmit` and give every exhaustive role switch the minimal `checkin` case (no behaviour).
- [ ] **Verify** `npx vitest run src/tests/access-control.test.ts` and `src/tests/checkin.role.test.ts`.
- [ ] **Commit** `feat(bus): bus:lift action and checkin role (S4)`.

### Task L0-2: placement guard (S5, pure)

**Files:** Modify `src/services/bus-plan.ts`; Test `src/tests/bus-plan.test.ts`.
**Interfaces:** Produces
```ts
export interface GuardCar { running: boolean; vehicleId: string | null; kind: string; ownerLeaderId: string | null; locked: boolean;
  capacity: number; female: boolean; leaderIds: string[] }   // leaderIds = KNOWN leaders only
export function isFillTarget(car: GuardCar): boolean            // running, vehicleId != null, kind !== 'bus', no ownerLeaderId, not locked
export function canTake(car: GuardCar, gender: BusGender, riderCount: number): boolean  // riderCount = students now, before adding
export function aloneAfter(car: GuardCar, riderCount: number): boolean // riderCount = students AFTER the change; true iff exactly 1 leader and exactly 1 student
export function guardCarOf(v: BusRunVehicleView): GuardCar     // built from vehicleViews output, never raw leaderIds
```
- [ ] **Red** Matrix in `bus-plan.test.ts`: girl with female leader true / without false; leaderless false; full false; null gender never restricted (but still needs a leader and a seat); own car (`ownerLeaderId`) and `locked` and `kind:'bus'` and `vehicleId:null` and not running all fail `isFillTarget`; `aloneAfter` true for (1 leader, 1 student), false for (2 leaders, 1) and (1, 2). `guardCarOf` drops a leader id no longer on the roster (build a view fixture with a stale id).
- [ ] **Green** Implement as above. Fails first with "not a function".
- [ ] **Verify** `npx vitest run src/tests/bus-plan.test.ts`.
- [ ] **Commit** `feat(bus): placement guard canTake / aloneAfter / isFillTarget (S5)`.

### Task L0-3: carry-over helper and `addRider` (S5, AL-4, AL-5)

**Files:** Modify `src/services/bus.service.ts` (`addRider` ~1076, `placeRider` callers, new `carryOverCar`; `recentRides` ~638), `src/services/bus-logic.ts` (`latestRides` ~132); Test `src/tests/bus.lift.test.ts` (reuse its `world()`/`pastRide`), `src/tests/bus-logic.test.ts`.
**Anchor warning:** `latestRides` keeps only each student's single newest ride and sets `fleetVehicleId: null` when that ride was an own-car or logged lift, so `carryOverCar` cannot use `recentRides` as it is. Add an optional parameter (or a sibling `latestFleetRides`) that keeps the newest ride whose `fleetVehicleId` is not null; the default behaviour must not change (the old Re-generate `preferOf` ~877 and the lift candidates still use it). Unit-test both in `bus-logic.test.ts` (a newer lift ride after an older fleet ride returns the fleet car).
**Interfaces:** Consumes L0-2. Produces
`carryOverCar(ctx: BusCtx, run: BusRun, who: { studentId: string | null; guestId: string | null; wasGuest: boolean }): Promise<{ runVehicleId: string | null; stopOrder: number | null; carName?: string }>` (unpinned, `stopOrder = max + 1`, no `reorderCar`). It takes the newest ride whose `fleetVehicleId` is not null, and returns `{ runVehicleId: null, stopOrder: null }` for walk-ins, first-timers, and anything failing the guard.
- [ ] **Red** AL-4 matrix: fits -> placed in that car; car off -> Needs a car; full -> Needs a car; girl + no female leader -> Needs a car; zero known leaders -> Needs a car; own/locked car never a target; walk-in guest -> Needs a car; first-time -> Needs a car; consent missing -> still placed; student already riding in Car X re-added -> untouched; row revived from `notRiding` -> carried over; a later logged lift (`vehicleId` null) does not change the carry-over car; last fleet car deleted -> Needs a car, no throw (Review Focus 2); `busPatch` already seated them on a bus -> carry-over skipped. Via `svc.addRider` (no `lift`).
- [ ] **Green** Implement `carryOverCar`; call it from `addRider` only for a new or revived row (`placeRider` revive path ~682-684).
- [ ] **Verify** `npx vitest run src/tests/bus.lift.test.ts`, `npx vitest run src/tests/bus-logic.test.ts`, and `src/tests/bus.service.test.ts` stays green.
- [ ] **Commit** `feat(bus): carry-over placement on add (AL-4, AL-5)`.

### Task L0-4: `POST /bus/lift` changes (S2, 12.1, AL-1/2/6, CI-5, CI-10)

**Files:** Modify `src/services/bus.service.ts` (`LiftIn` ~177, `lift` ~1611, `liftNight` ~646), `src/api/controllers/` Bus controller if it parses the body; Test `src/tests/bus.lift.test.ts`.
**Interfaces:** Consumes `carryOverCar`. Produces body `{ personId, lift?: true, claim?, addressId?, newAddress?: {label,address,placeId}, undo?: true }`; response `{ ok: true, placed?: 'car' | 'needs', carName?: string }`. Gate becomes `bus:lift`. `lift` stays `z.literal(true).optional()`.
- [ ] **Red** Old body `{personId, lift:true}` returns `{ok:true}` and applies carry-over; `addressId` owned by the student places via that address; `addressId` of another student is refused; `newAddress` with a non-real place id is refused (`assertRealPlaceId`), a real one is saved as the student's address and read back next week; a student checked in tonight who never rode is accepted (`effectiveCheckState`), a student neither checked in nor a recent rider -> 400 "Check them in first"; `placed:'car'` + `carName` when carry-over fits, `'needs'` otherwise; `undo:true`: a car-placed lift by the same `whoLabel(ctx)` and not pinned is removed and the ask cleared; after a hand move (pinned) -> 400; added by a different `whoLabel` -> 403; not tonight -> 400. A `leader`, `quad`, `checkin` actor may call it (gate `bus:lift`).
- [ ] **Green** Extend `LiftIn` (optional fields only), `lift`, response; swap the gate; undo branch per CI-10.
- [ ] **Verify** `npx vitest run src/tests/bus.lift.test.ts`.
- [ ] **Commit** `feat(bus): lift with address, carry-over, undo (S2)`.

### Task L0-5: `GET /bus/lift?personId= | studentId= | guestId=` (S3, 12.2, CI-6)

**Files:** Modify `src/services/bus.service.ts` (`liftCandidates` neighbour, `BusServiceExt.link` ~103 to read today's check-ins), Bus controller; Test `src/tests/bus.lift.test.ts`.
**Interfaces:** Produces service `liftAddress(ctx, q: {personId?: string; studentId?: string; guestId?: string})` returning `{ name, grade, gender, address: { id, label, address, placeId } | null, checkedIn: boolean }`; with no id the old `{ personIds }`. No view logging.
- [ ] **Red** `personId` resolves to its student; newest **home** address wins over a later address with `vehicleId` set (the bus drop-off is never offered); guest with no address -> `address: null`; student with no address -> `null` (Review Focus 2); `checkin` actor: checked in tonight (including a `pending` check-in, documents the accepted risk) -> address, not checked in -> 403, `studentId`/`guestId` forms -> 403; `leader` actor with `studentId` -> address (PM-3); no id for a `checkin` actor -> `{ personIds }`.
- [ ] **Green** Implement; the route in `router.ts` keeps its path (flag `allowCheckin` is added by B-1).
- [ ] **Verify** `npx vitest run src/tests/bus.lift.test.ts`.
- [ ] **Commit** `feat(bus): GET /bus/lift address read for the confirm sheet (S3)`.

### Task L0-6: address-confirm sheet `_busAddrConfirm` and the lift prompt (S1, AL-1, AL-2)

**Files:** Modify `public/index.html` (`_busLiftAsk` ~11205, `_busLiftSheet` ~19025 replaced, hook ~12985 unchanged); Test `src/tests/spa-bus.test.ts` (add a `describe('S1 address confirm')`).
**Interfaces:** Produces global `_busAddrConfirm(who: { studentId?: string; guestId?: string; personId?: string }, name: string, onSaved: (r: { placed?: 'car' | 'needs'; carName?: string }) => void): Promise<void>` and the test constant `S1_CALLERS` (array of caller function names; A-18 and B-15 append theirs). Words: "Confirm Zara K's address" (escaped), "Change address", "Confirm", toast "Zara added · Needs a car" (or the car name).
- [ ] **Red** In `spa-bus.test.ts`: `_busLiftSheet` no longer exists; `_busAddrConfirm` exists and is called by every name in `S1_CALLERS` (initially `_busLiftAsk`); no function in the BUS MODULE calls `API.post('/bus/lift'` or `'/bus/riders'` except through `_busAddrConfirm` (static scan of the module text, comments excluded); `_busLiftAsk` text no longer contains the "8 weeks" line and asks "Lift home tonight?" with Yes / No; "No" sends nothing; a name with an apostrophe in the S1 title is passed through `esc()`; with `address: null` the sheet opens the place pick directly (Review Focus 2, 3).
- [ ] **Green** Implement `_busAddrConfirm` in the BUS MODULE: read through `GET /bus/lift?...`, pre-pick the returned address as a radio, Confirm posts `{personId, lift:true, addressId}` (or `POST /bus/riders` for studentId/guestId with `addressId`/`newAddress`), Change address reuses the existing Google place-pick control used by Fix address and posts `newAddress`. `_busLiftAsk` Yes calls it.
- [ ] **Verify** `npx vitest run src/tests/spa-bus.test.ts`, `src/tests/spa-xss-guard.test.ts`, `src/tests/link.spa.test.ts` (the link-block globals rule), then `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(bus): address-confirm sheet and lift prompt (S1)`.

**Lane 0 exit:** `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js` green; reviews below; commit is the base for both lane worktrees.

---

## Lane A: Bus SPA and server (two review batches, each one deep Sonnet combined reviewer)

Server tasks first (A-1 to A-14), then SPA (A-15 to A-26). **Review batch A1** = A-1 to A-14 (server): reviewed once A-14 is committed, before A-15 starts (the SPA tasks build on a reviewed server; fixes go to a fresh Sonnet fixer). **Review batch A2** = A-15 to A-26 (SPA, incl. Retired), reviewed once A-26 is committed. Test fixtures: `busFixture` (`f.ctx(role, leaderId)`, `f.car(name, seats, leaderIds)`, `f.rider(studentId)`, `f.admin`).

### Task A-1: board redaction for every login (PM-4)

**Files:** Modify `src/services/bus.service.ts` (`isRedactedLeader` 315 stays for legacy own-car sites; sites 328, 449-451, 556, 1055, 1084, 1101, 1395-1426, 1463, 1515, 1535); Test `src/tests/bus.junior-privacy.test.ts` (rewrite for the board).
**Interfaces:** Produces `boardRedacted(ctx): boolean` (always true); `search` hits `{ studentId?|guestId?, name, grade, gender, suburb, rodeWeeks? }` with no `addresses`; write responses return `redactRider(riderView(...))`.
- [ ] **Red** For `admin` and `quad` (leader joins in A-3): the JSON of `/bus/run`, `/bus/search`, `/bus/run/cars`, `POST /bus/riders`, `PATCH /bus/riders/:id`, `POST /bus/riders/:id/move` contains none of the seeded street, mobile, parent phone; `search` hit has no `addresses`; `consentPrefill` returns basics only for a non-`bus:analysis` role; `redactRider` nulls `studentId`, `guestId`, `addressId`, `placeId` (COMP-2); `search` ranks a student who rode 3 weeks ago before a never-rode student, `rodeWeeks` is whole weeks with a minimum of 1, and a never-rode student has no `rodeWeeks` (BB-3, goes in `bus.service.test.ts`).
- [ ] **Green** Add `boardRedacted`, replace `isRedactedLeader` at the board sites, redact write responses, `search` `full:false`, add `rodeWeeks` (whole weeks since last ride, minimum 1) and `suburb` to hits.
- [ ] **Verify** `npx vitest run src/tests/bus.junior-privacy.test.ts` plus `bus.service.test.ts`, `bus.consent-view.test.ts` (fix expectations that assumed streets on the board).
- [ ] **Commit** `feat(bus): server-enforced board privacy for every login (PM-4)`.

### Task A-2: gates (PM-2 unlogged writes, PM-5 c, PM-6)

**Files:** Modify `bus.service.ts` (`personAddresses`, `riderAddresses`, `deletePastRider` ~1025, `deleteRiderAddress` ~1012, `pastRidersList` ~740, `history` ~1667 (the spec's 1710 has drifted), `consentForms`, `consentPrefill` full branch, `analysisMap` ~2070); Test `src/tests/bus.junior-privacy.test.ts`, `src/tests/bus.analysis.test.ts`.
- [ ] **Red** `leader` and `quad` tokens: 403 on `GET /bus/addresses`, `GET /bus/riders/:id/addresses`, `DELETE /bus/past-riders`, `DELETE /bus/riders/:id/addresses/:addressId`, `GET /bus/history`, `GET /bus/consent/forms`; `/bus/run` carries no `pastRiders` for them; `GET /bus/analysis/map` works for `bus:use` and marker labels are name + suburb only; `GET /bus/analysis` keeps its old gate. Test names the `?as=` My car read as "allowed, accepted risk" (PM-5 a).
- [ ] **Green** Gate each on `bus:analysis`; move `analysisMap` to `bus:use` with suburb-only labels.
- [ ] **Verify** the two files above.
- [ ] **Commit** `feat(bus): gate address, history and past-rider routes; map for everyone (PM-2, PM-5, PM-6)`.

### Task A-3: every login gets Bus operational permissions (PM-1, PM-2)

**Files:** Modify `src/services/access-control.ts` (the four existing role lines; `canWithConfig` quad exception ~179), `bus.service.ts` (`allowed()` ~339 drops `coordinatorLeaderIds`, `?owner=` gate on removing a car); Test `src/tests/access-control.test.ts`, `src/tests/bus.junior-privacy.test.ts`, `src/tests/bus.cars.test.ts`.
- [ ] **Red** Matrix: `leader`, `quad`, `oversight`, `admin` each have `bus:use`, `bus:roster`, `bus:coordinate`, `bus:lift`; only `oversight` and `admin` have `bus:analysis`; `canWithConfig` no longer special-cases `quad` for `bus:coordinate`. Junior-privacy test for all four roles (PM-4 list): none of seeded street/mobile/parent phone in any `/bus/*` response, GET or write. A `leader` token can add a student, move a student, patch a car.
- [ ] **Green** Edit the four role lines only (checkin line is Lane 0's); delete the quad exception and the coordinator-id use in `allowed()`; the config key stays in the Zod schema.
- [ ] **Verify** the three files; fix any old test that asserted junior refusals.
- [ ] **Commit** `feat(bus): every login has Bus operational permissions (PM-1)`.

### Task A-4: config keys and charter switch, server side (CB-1, CB-3, 12.8)

**Files:** Modify `src/core/ministry-config.ts` (`ModulesSchema` ~64 `busCharter: z.enum(['off','on']).default('off')` outside `MODULE_TREE`; `busMinistry.suggestMinSaveMin` int 1-60 default 5, `suggestMax` int 1-10 default 3), `public/index.html` (`MINISTRY_CONFIG_DEFAULTS_CLIENT` mirror ~8839 only), `bus.service.ts` (`vehicleViews`, `getRun`, `saveVehicle`); Test `src/tests/ministry-config.test.ts`, `src/tests/bus.charter.test.ts`, `src/tests/module-tree.test.ts` (unchanged, must stay green).
- [ ] **Red** Defaults `'off'`, 5, 3; charter off: `kind:'bus'` vehicles absent from `getRun` and their riders return `runVehicleId: null` (Needs a car); on: restored; `saveVehicle` with `kind:'bus'` while off -> 400 "Charter bus is off"; `getRun` carries `busCharter` flag; Fill/Suggest/carry-over ignore a hidden bus (assert via `isFillTarget`).
- [ ] **Green** Implement; mirror the three defaults in the client constant.
- [ ] **Verify** the three test files, then `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(bus): charter module switch and Suggest config keys (CB-1, CB-3)`.

### Task A-5: `fillSeats` (FL-3, pure)

**Files:** Modify `src/services/bus-plan.ts`; Test `src/tests/bus-plan.test.ts`.
**Interfaces:** Consumes L0-2. Produces
```ts
export interface FillStudent { id: string; gender: BusGender; grade: number | null; name: string }
export function fillSeats(cars: (GuardCar & { id: string; sort: number; riderGenders: BusGender[] })[],
  students: FillStudent[], cap?: number): { studentId: string; carId: string }[]   // cap defaults 50
```
- [ ] **Red** girl never placed with no female leader; order girls first, guys, youngest grade first, then name, null grade last (Review Focus 1); avoids "1 leader alone with 1 student" when another car works; prefers the car whose students share the gender, then most free seats, then `sort`; no candidate -> not in result; cap 50; already-placed students are not inputs (cannot move); zero cars or zero students -> `[]` (Review Focus 5).
- [ ] **Green** Greedy per FL-3, applying each placement virtually before the next.
- [ ] **Verify** `npx vitest run src/tests/bus-plan.test.ts`.
- [ ] **Commit** `feat(bus): fillSeats greedy placement (FL-3)`.

### Task A-6: `POST /bus/run/fill`, `fillable`, undo (FL-1, FL-2, FL-4, 12.6)

**Files:** Modify `bus.service.ts` (`fillEmptySeats`, `getRun` adds `fillable`), `src/api/controllers/` Bus controller, `src/api/http/router.ts` (new route after `/bus/run/unassign-all`, `scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)')`, gate `bus:coordinate`); Test `src/tests/bus.fill.test.ts` (create), `src/tests/bus.routes.test.ts` (route present).
**Interfaces:** `POST /bus/run/fill {} -> { placed: number, undoUntil: string }`; `BusRunView.fillable: number`.
- [ ] **Red** never moves a placed student; girl rule; grouping; `fillable` equals `placed` for the same state and is 0 with no candidates (button disabled); a student hand-moved to Needs a car is still filled; undo (`POST /bus/run/undo`) after a fill of 3 puts exactly those 3 back and nothing else changes; a hand move afterwards clears the snapshot; refused with the lock conflict when `lockActive(run)`; at write time a student no longer in Needs a car is skipped; the run's `lastChangeBy` is set to the caller (PM-7); placements are unpinned with `stopOrder = max + 1` and no `reorderCar` (spy on the routing provider: zero `solve` calls); 50 cap.
- [ ] **Green** Snapshot with the existing `undoSnapshot` before writing; reuse `fillSeats` for both dry run and write.
- [ ] **Verify** `npx vitest run src/tests/bus.fill.test.ts` and `src/tests/route-registration.test.ts`.
- [ ] **Commit** `feat(bus): Fill empty seats route, fillable count, undo (FL-1 to FL-4)`.

### Task A-7: `getRun` extras (BB-2, BB-12, BB-16, D7, 12.3)

**Files:** Modify `bus.service.ts` (`getRun`, `vehicleViews`, `history`), `src/core/entities/bus.ts` (`BusRunView`, `BusRunVehicleView`, history car row); Test `src/tests/bus.service.test.ts`, `src/tests/bus.history.test.ts`.
**Interfaces:** Produces `BusRunView.summary: { students: number; needCar: number; seatsLeft: number }` (builder choice: computed server side from the same view-level lists as `fillable`; seats left excludes the charter bus and floors each car at 0), `driving: { carName: string; students: number } | null` (for `selfLeaderId` in a car's `leaderIds` or `ownerLeaderId`), `BusRunVehicleView.noLog: boolean`, history car row `logged: boolean`.
- [ ] **Red** summary matches fixtures, zero students and "everyone has a car" cases (Review Focus 5); `?as=` of a driving leader returns `driving`, others `null`; `noLog` (D7) true at 22:00 and at 01:00 the next morning, false at 21:59, false once logged, false for a car with no students; a run whose `serviceDate` is before the local day is over (true if unlogged with students); history rows carry `logged`.
- [ ] **Green** Implement per D7.
- [ ] **Verify** the two files.
- [ ] **Commit** `feat(bus): summary, driving, noLog on the run view (BB-2, BB-12, BB-16)`.

### Task A-8: car on/off pull-back, hand move to Needs a car (BB-14, D11)

**Files:** Modify `bus.service.ts` (`updateRunVehicle`, `moveRider` ~1375-1426 sets `pinned:true` with `runVehicleId:null`); Test `src/tests/bus.service.test.ts`, `src/tests/bus.cars.test.ts`.
- [ ] **Red** off -> on pulls back only students whose last fleet car it was, one by one through `carryOverCar`, stops at capacity, `stopOrder = max + 1`, no `reorderCar`; a student hand-moved to Needs a car tonight is not pulled back; a PATCH with `running:true` on an already-running car pulls back nobody; a leaderless car pulls back nobody and the response says "Add a leader first"; off sends its students to Needs a car (`runVehicleId:null`, `stopOrder:null`, `pinned:false`); a hand move to Needs a car is pinned.
- [ ] **Green** Detect the off -> on transition by reading the stored value before the write.
- [ ] **Verify** the two files; `bus.generate.test.ts` stays green (old Re-generate respects pins).
- [ ] **Commit** `feat(bus): car on/off pull-back and hand-move marker (BB-14, D11)`.

### Task A-9: consent check for any Bus login, unmatched admin-only (CN-2, CN-3, CN-4)

**Files:** Modify `bus.service.ts` (`consentCheck` ~1439, `consentStatus`); Test `src/tests/bus-consent.test.ts`, `src/tests/bus.consent-wiring.test.ts`.
- [ ] **Red** a `leader` login queues exactly one check; a second call inside 10 min (`CHECK_STALE_MS`) queues none; `consentStatus.unmatched` is null for non-`bus:analysis`, present for admin; `carWarnings` kind `consent` text is exactly "No bus consent 2026: Eli W".
- [ ] **Green** Relax the gate to `bus:use`; null `unmatched` unless `bus:analysis`; update warning text.
- [ ] **Verify** the two files.
- [ ] **Commit** `feat(bus): any login can queue a consent check; unmatched forms admin-only (CN-2, CN-3)`.

### Task A-10: `POST /bus/lift-log` (LL-2, 12.4)

**Files:** Modify `bus.service.ts` (`logLift`, date-param variant of `tripRunForWrite`), Bus controller, `router.ts` (new route, `scope: ruling(...)`, gate `bus:use`); Test `src/tests/bus.carlog.test.ts`.
**Interfaces:** `{ date: 'YYYY-MM-DD', studentIds: string[] (1..15), driverLeaderId?: string, note?: string (<=500) } -> { ok: true, runVehicleId }`.
- [ ] **Red** shows in `history()` as a car log named "Lift"; a second log by the same driver on a date merges into that car; students already in another car that date are skipped and named back, never moved; 16 students -> 400; date outside today-14..today -> 400; date equal to the current bus night -> 400 "Use the Board for tonight"; trips already in the DB still read in Past; the run's `lastChangeBy` is set to the caller (PM-7).
- [ ] **Green** Implement; no address, no stops.
- [ ] **Verify** `npx vitest run src/tests/bus.carlog.test.ts`.
- [ ] **Commit** `feat(bus): log a lift on another day (LL-2)`.

### Task A-11: extract the skip-matrix helper (SG-3, no behaviour change)

**Files:** Modify `bus.service.ts` (`analysis()` ~1932-1945, `secsByRoute`, `analysisSolve` ~925); Test `src/tests/bus.analysis.test.ts` (existing, must stay green), `src/tests/routing.google-requests.test.ts` (unchanged, green).
**Interfaces:** Produces one shared helper `carSkipSecs(...)` returning per-car skip matrices that `analysis()` and Suggest both call.
- [ ] **Red** add a characterisation test that pins today's `analysis()` detours output for a fixture (passes before and after).
- [ ] **Green** Extract; `analysis()` calls the helper.
- [ ] **Verify** `npx vitest run src/tests/bus.analysis.test.ts` and `src/tests/routing.google-requests.test.ts`.
- [ ] **Commit** `refactor(bus): share the skip-matrix helper (SG-3)`.

### Task A-12: `GET /bus/run/suggest` (SG-1 to SG-4, SG-6, 12.5)

**Files:** Modify `bus.service.ts` (`suggestMoves`), Bus controller, `router.ts` (GET, gate `bus:use`), `src/core/entities/bus.ts`; Test `src/tests/bus.suggest.test.ts` (create).
**Interfaces:** `-> { moves: { riderId, name, grade, fromCarId, toCarId, toCarName, savedMin, nearName, nearMin }[], version: number, unavailable?: true, reason?: string }`.
- [ ] **Red** (Fake routing provider via `recordingRouting`) at most `suggestMax` (3) moves; threshold: 4 min saving excluded, 5 included, measured on the **longest** drive; picks applied virtually so two rows never take the last seat of one car nor leave the same car twice; none breaks the girl rule or leaves a target leaderless (S5 guard); a move creating "1 leader alone with 1 student" on source or target is dropped when another qualifies; pinned students excluded; charter bus and own cars excluded; nothing qualifies -> `moves: []`; no church -> `{moves:[], unavailable:true, reason}`; routing failure -> `unavailable`; sum of `origins x destinations` per 25-pair chunk in `recordingRouting().calls.matrixCalls` is <= 250; a repeat call at the same run `version` makes no new matrix call (cached in `analysisCache`); degenerate runs (Review Focus 5) return `[]`.
- [ ] **Green** Per D3/SG-3: top 5 detour students, two pair lists ordered whole-row, insertion cost incl. first and last positions, one `routingDeadline()`.
- [ ] **Verify** `npx vitest run src/tests/bus.suggest.test.ts` and `src/tests/routing.google-requests.test.ts`.
- [ ] **Commit** `feat(bus): Suggest moves (SG-1 to SG-6)`.

### Task A-13: server wording (PM-8 server half)

**Files:** Modify `bus.service.ts`, `src/services/bus-logic.ts`, Bus controller (strings only); Test the `bus.*.test.ts` files that assert the old text.
- [ ] **Red** assert the new strings: "Student not found" (was "Rider not found" and "Person not found"), "Choose a student or add a new student", `GENERATE_FAILED` "move students by hand", the coordinator-only refusals reworded with "leader"; no remaining message string reachable from the new screens contains kid/rider/person/adult (regex over thrown messages in the Board, My car, lift and Fill/Suggest paths).
- [ ] **Green** Change strings; update tests that matched the old text.
- [ ] **Verify** `npx vitest run src/tests/bus.service.test.ts` and each `bus.*.test.ts` you touched.
- [ ] **Commit** `feat(bus): student and leader wording in server messages (PM-8)`.

### Task A-14: cached-phone compatibility (COMP-1, COMP-2)

**Files:** Test only: `src/tests/bus.compat.test.ts` (create).
- [ ] **Red/Verify** (should pass; if not, fix the regression it finds) with a coordinator login: `POST /bus/run/generate`, `POST /bus/run/unassign-all`, `POST /bus/lift {personId, lift:true}`, `POST /bus/riders/:id/move` return 2xx; `GET /bus/run` parses with the old SPA's expected fields (fixture of v204 field names) apart from the nulled ids.
- [ ] **Commit** `test(bus): cached v203/v204 phone requests still work (COMP-1)`.

### Task A-15: `chipOrder` and client mirror (BB-5)

**Files:** Modify `src/services/bus-logic.ts`, `public/index.html` (BUS MODULE `_busChipOrder`); Test `src/tests/bus-logic.test.ts`, `src/tests/spa-bus.test.ts`.
**Interfaces:** `chipOrder<T extends { gender: BusGender; grade: number | null; name: string }>(riders: T[]): T[]`: girls first then guys then null gender; within each youngest grade first, null grade last, then name.
- [ ] **Red** mixed grades/genders/names; null gender and null grade (Review Focus 1); the SPA `_busChipOrder` (via `loadFns`) returns the same order as `chipOrder` for a shared fixture.
- [ ] **Green** Implement both.
- [ ] **Verify** both files then `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(bus): chip order (BB-5)`.

### Task A-16: Board shell, two views, landing, "I am" (BB-1, BB-2, BB-12, BB-13)

**Files:** Modify `public/index.html` (`renderBus` ~17502, tabs array, `_busHomeTile` 17424, Bus identity code ~18892); Test `src/tests/spa-bus.test.ts`.
- [ ] **Red** no tab labelled Students / Car setup / Assign remains; title "Bus · Fri 11 Dec" (weekday from `structure.serviceDayOfWeek`) and a two-part switch "Board · My car"; second part reads "I'm driving tonight" when `driving` is null and opens "Which car are you driving?"; summary line "**12** students · **3** need a car · **3** seats left" from `summary` with singular "1 student", "No students yet.", "Everyone has a car."; a driver lands on My car, others on Board, no login on Car setup; Home tile "You're driving Frogs Van · 5 students" / "12 students · 2 cars" / "1 student · 1 car" and `onclick` sets `BUS.tab='mycar'`; Bus uses `getMyLeaderId()` and opens `_lkIamPick` once if unset; Bus's own "Who are you / Not you" and `_busIdentityChanged` callers are gone.
- [ ] **Green** Implement; keep old tab code unreachable until A-25 removes it.
- [ ] **Verify** `npx vitest run src/tests/spa-bus.test.ts`, `src/tests/spa-oct-prayers-bus.test.ts`, then `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(bus): Board and My car shell (BB-1, BB-2, BB-12, BB-13)`.

### Task A-17: Board blocks, chips, suburbs, move tray, warning chips (BB-4, BB-6, BB-7, BB-16 display)

**Files:** Modify `public/index.html` (`_busCarsHtml` ~18415, `_busWarnText` ~18996 and the other warning sites, chip ~11249, `_busRosterHtml`); Test `src/tests/spa-bus.test.ts`.
- [ ] **Red** Needs a car block first then cars in `sort`; block shows colour dot, name, `n/seats`, leaders, on/off switch, pencil, chips; warning wording exact: "1 leader alone with 1 student", "Girl needs a female leader", "No bus consent 2026: Eli W", "No log"; the old strings ("One leader alone with one rider", "No female adult in the car", "No consent 2026" and the old "no bus consent 2026" suffix form) are absent from the BUS MODULE; chips "Sam L Y9" ordered by `_busChipOrder`, pink outline girl and blue outline guy; Suburbs toggle persisted in `localStorage` `yap_bus_suburbs` inside try/catch, default off; chip tap opens "Move Sam L (Mansfield) to:" with a button per running car ("Frogs Van 3 left", "Needs a car", cancel), a full car greyed "Full"; a name with an apostrophe renders escaped and the tray passes ids, not names (Review Focus 3). Server (add to `bus.service.test.ts`): move into a full car refused, a girl into a car without a female leader succeeds and the car shows the warning.
- [ ] **Green** Implement; charter block only when `busCharter` is on ("Over by N" only when N > 0).
- [ ] **Verify** both test files, `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(bus): Board blocks, chips and move tray (BB-4 to BB-7)`.

### Task A-18: search and add (BB-3, AL-3, AL-5)

**Files:** Modify `public/index.html` (Board search box, "+ New student"); Test `src/tests/spa-bus.test.ts`.
- [ ] **Red** search box "Search a student to add a lift"; results show name, grade, gender, suburb; recent riders first with "Rode 3 Fridays ago" and "Rode 1 Friday ago" (weekday from config); last row "+ New student" (name, gender, grade, address); tapping a hit calls `_busAddrConfirm` (add `_busSearchAdd` to `S1_CALLERS`); no `POST /bus/riders` without `addressId` or `newAddress`; walk-in guest goes straight to the place pick; toast "Zara added · Needs a car"; empty and 1-character queries make no call.
- [ ] **Green** Implement.
- [ ] **Verify** `npx vitest run src/tests/spa-bus.test.ts`, `src/tests/spa-xss-guard.test.ts`, `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(bus): search and add through the confirm sheet (BB-3)`.

### Task A-19: bottom bar, Fill and Map (BB-8, FL-1, FL-2, FL-4, FL-5, PM-6)

**Files:** Modify `public/index.html` (sticky bottom bar, remove Routes header button and analysis screen, Re-generate, Unassign all, Pin/Lock, Try +N cars); Test `src/tests/spa-bus.test.ts`.
- [ ] **Red** bar has "Fill empty seats (N)" (N = `fillable`, button disabled at 0), "Suggest moves", "Map", "Suburbs"; Fill posts `/bus/run/fill` and shows "3 placed · Undo", Undo posts `/bus/run/undo`; Map opens `/bus/analysis/map` for any login; removed strings absent (Re-generate, Unassign all, Pin, Lock, "Try +", Routes).
- [ ] **Green** Implement.
- [ ] **Verify** `npx vitest run src/tests/spa-bus.test.ts`, `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(bus): bottom bar with Fill and Map (BB-8, FL-5)`.

### Task A-20: Suggest sheet (SG-1, SG-2, SG-5)

**Files:** Modify `public/index.html`; Test `src/tests/spa-bus.test.ts`.
- [ ] **Red** tapping Suggest calls `GET /bus/run/suggest` once; sheet "Suggest moves", footer "Nothing moves until you tap Move."; row "Move **Eli W** to YA Van: saves ~9 min. He lives 3 min from Zoe H." (She/He by gender, escaped); Move calls `POST /bus/riders/:id/move` then re-fetches and disables the other rows (response `version`); X hides locally; empty -> "Looks good, no big savings."; `unavailable` shows the routing-failed text or the Bus-settings hint, not "Looks good".
- [ ] **Green** Implement.
- [ ] **Verify** same as A-19.
- [ ] **Commit** `feat(bus): Suggest moves sheet (SG-5)`.

### Task A-21: "+ car", edit sheet, More menu, Cars tonight (BB-9, BB-10, BB-14 UI, BB-15)

**Files:** Modify `public/index.html` (`busSettings` ~18165 untouched here); Test `src/tests/spa-bus.test.ts`, `src/tests/bus.cars.test.ts` (retry behaviour is SPA-level: spy `API`).
- [ ] **Red** "+ car" sheet "Add a car": Name, Seats for students, Last stop (optional), Leader with gender; calls `POST /bus/vehicles` then `PATCH /bus/run/vehicles/:id {leaderIds}`; second call failing leaves one car and shows Retry on the leader only; the pencil sheet holds seats, Ends at, leader chips (D4); removed from Board render: Leader pool, Own cars, seat-totals header, "Needs 1 more leader", charter tick (unless `busCharter` on); More menu: admin/oversight (`bus:analysis`) see Past, Forms, Bus settings (header buttons gone), everyone sees Cars tonight and Log a lift on another day; Cars tonight switches call `PATCH /bus/run/vehicles/:id {running}` and show "Add a leader first" when the server says so.
- [ ] **Green** Implement.
- [ ] **Verify** both files, `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(bus): add a car, More menu, Cars tonight (BB-9, BB-10, BB-14, BB-15)`.

### Task A-22: My car (MC-1 to MC-8)

**Files:** Modify `public/index.html` (`_busMyCarHtml` ~18873, `_busMapsLinks` ~18205-18240, `_busAllCarsSection`, `_busTripDate`, `BUS.tripDate`); Test `src/tests/spa-bus.test.ts`.
- [ ] **Red** header with car name, leaders and warning line; "Log & navigate" is one handler: opens Google Maps synchronously in the tap (before any await) and calls `POST /bus/my-car/log` alongside; failure shows the error and the button stays; success reads "Log saved 9:31"; re-tap saves and navigates; more than 9 stops show chunk buttons after save; stops list with Call (`tel:`, hidden when mobile null), drop tick, "All home ✓" ticks sequentially via `/bus/riders/:id/dropped` and stops at the first error; "Add a note" folded; "Edit stops" sheet with up/down and "Optimise" / "Done"; More row has "Log a lift on another day" and "My past car logs", no "All cars"; day picker, trips on other days, Dropped elsewhere, edit drop time, Remove trip and "Who are you / Not you" absent; `?date=` is no longer sent; not driving -> "You're not driving tonight." with "I'm driving tonight". Server `saveCarLog` tests unchanged and green.
- [ ] **Green** Implement.
- [ ] **Verify** `npx vitest run src/tests/spa-bus.test.ts`, `src/tests/bus.carlog.test.ts`, `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(bus): My car view (MC-1 to MC-8)`.

### Task A-23: Log a lift sheet (LL-1)

**Files:** Modify `public/index.html`; Test `src/tests/spa-bus.test.ts`.
- [ ] **Red** sheet "Log a lift": `<input type="date">` min = today - 14 days, max = today; student search with chips; "Who drove" defaults to "I am"; Note; Save posts `/bus/lift-log`; "Add at least one student." when empty; toast "Lift logged · Tue 1 Dec · 2 students".
- [ ] **Green** Implement.
- [ ] **Verify** same as A-19.
- [ ] **Commit** `feat(bus): Log a lift sheet (LL-1)`.

### Task A-24: Setup and consent UI, coordinator picker out (CB-2, CB-4, CN-1, CN-2 D6, CN-3, PM-2 UI, 12.8)

**Files:** Modify `public/index.html` (`_setupSw` next to `newPersonEarly` ~9278, `delete md.busCharter` ~9542, `_SETUP_NEEDS` ~9263, `busSettings` ~18165, Bus consent banner/buttons, Admin page card); Test `src/tests/l6-youth-setup.spa.test.ts` (update its pinned map ~109), `src/tests/spa-bus.test.ts`, `src/tests/spa-bus-consent.test.ts`.
- [ ] **Red** "Charter bus" switch ("One bus to a single drop-off") shown only when Bus is on, `busCharter: ['busMinistry']` in `_SETUP_NEEDS`; Bus settings has the two Suggest number fields with the live label "Only suggest moves that save at least {N} min" and no coordinator picker, and its save patch (`index.html` ~18194) no longer sends `coordinatorLeaderIds` (the Zod key stays); with charter off no "Charter bus" copy anywhere in the Bus module; consent banner, "Check for new consent forms" and "Forms we couldn't match" are gone from Board; Forms stays under More; on Board load the SPA calls `POST /bus/consent/check` only when `modules.busConsentForm` is on, today is a service day and `GET /bus/consent/status` `lastChecked` is older than 15 min (a non-bus-night load makes no call); the Admin page has a small unmatched-forms card for admin only.
- [ ] **Green** Implement.
- [ ] **Verify** the three files, `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(bus): charter and Suggest settings, consent moves off the Board (CB-2, CN-1 to CN-3)`.

### Task A-25: delete dead SPA code, words guard (PM-8 SPA half, FL-5, PM-2)

**Files:** Modify `public/index.html` (old Students / Car setup / Assign tab code, junior "My car only" mode `canRoster`, `_busLiftSheet` remnants); Test `src/tests/spa-bus.test.ts`.
- [ ] **Red** regex over the new-screen functions (Board, My car, sheets; identifiers and comments excluded) finds none of kid, rider, person, adult; removed-strings list (all from A-16 to A-24) absent from the BUS MODULE; no emoji; every `/bus/*` call in the module uses an existing route.
- [ ] **Green** Remove unreachable old code and fix any remaining wording in the new screens. Kept screens (Past, Forms, Bus settings) are not swept (follow-up).
- [ ] **Verify** `npx vitest run src/tests/spa-bus.test.ts`, `src/tests/spa-xss-guard.test.ts`, `src/tests/link.spa.test.ts`, `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `refactor(bus): remove old Bus tabs and add the words guard (PM-8)`.

### Task A-26: Accounts Retired collapsed (AR-1)

**Files:** Modify `public/index.html` (`retired.length` role group ~8164); Test `src/tests/l6-accounts.spa.test.ts`.
- [ ] **Red** the Retired group renders as `<details>` with summary "Retired (N)" and no `open` attribute; rows unchanged inside; no JS state.
- [ ] **Green** Implement (native `<details>`).
- [ ] **Verify** `npx vitest run src/tests/l6-accounts.spa.test.ts`, `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(accounts): Retired group collapsed (AR-1)`.

**Lane A exit:** full gate green; both combined reviews (A1 server, A2 SPA) clean and the lane ponytail review (matrix below); fix, then merge.

---

## Lane B: check-in account (one deep Opus reviewer)

Branch `bus/lane-b` off the Lane 0 commit. Test files are new `src/tests/checkin.*.test.ts` unless named.

### Task B-1: route allowlist through the real adapter (CI-1)

**Files:** Modify `src/api/http/types.ts:31` (`allowCheckin?: true` beside `allowMustChangePassword`), `src/api/http/express-adapter.ts` (check beside the `mustChangePassword` line ~176), `src/api/http/router.ts` (flags); Test `src/tests/checkin.allowlist.test.ts` (create, pattern: `express-adapter.sync.test.ts`).
**Interfaces:** adapter throws `ForbiddenError` for a `checkin` actor on an `auth: true` route without `allowCheckin`. Flag **only**: `GET /auth/me`, `POST /auth/logout`, `GET /link/checkin`, `GET /link/status`, `POST /link/batch`, `GET /link/actions`, `POST /intake/new-youth`, `POST /intake/new-people`, `GET /intake/new-people`, `DELETE /intake/new-people/:id`, `GET /bus/lift`, `POST /bus/lift`, `GET /bus/places/autocomplete`, `GET /bus/places/details`.
- [ ] **Red** Build the app with `createApp(buildRoutes(buildContainer(...)...), authService)` where `authService.resolveToken` returns a `checkin` actor, **every route handler replaced by a spy** (keep `path`, `method`, `auth`, flags). For each `auth: true` route without `allowCheckin` (params filled with `x`, body `{}`): status 403 **and** the spy was never called. For each flagged route: the spy **was** called. `sync`/`cron` routes excluded by flag; the `auth: false` routes (`/auth/login`, `/setup/*`, `/settings`, `/manifest.json`) listed explicitly as out of the loop with an assertion that the explicit list matches the `auth: false` routes in `buildRoutes`. Fails today because no 403 happens.
- [ ] **Green** Add the flag, the check, the flags on the lines above.
- [ ] **Verify** `npx vitest run src/tests/checkin.allowlist.test.ts` and `src/tests/route-registration.test.ts`. **This test must pass before the lane merges and again after the rebase onto Lane A.**
- [ ] **Commit** `feat(checkin): route allowlist at the adapter (CI-1)`.

### Task B-2: Bus gates for the role (CI-3, CI-4)

**Files:** Modify `bus.service.ts` (`selfLeaderId` ~335, `allowed()` ~339, `autocomplete` and `placeDetails` gates to `bus:lift`); Test `src/tests/checkin.bus.test.ts`.
- [ ] **Red** `selfLeaderId` is null for `checkin`; `allowed()` ignores `coordinatorLeaderIds` for it (unit); `GET /bus/run?as=<coordinator id>` with a `checkin` actor -> 403; `checkin` can call lift and both places routes, gets 403 on `GET /bus/run`.
- [ ] **Green** Implement (these are the only `bus.service.ts` hunks in Lane B).
- [ ] **Verify** `npx vitest run src/tests/checkin.bus.test.ts`.
- [ ] **Commit** `feat(checkin): no ?as=, places under bus:lift (CI-3, CI-4)`.

### Task B-3: sign-in window and midnight expiry (CI-A1, CI-A2)

**Files:** Modify `src/services/auth.service.ts` (`login` ~159, token signing ~192); Test `src/tests/checkin.login.test.ts`.
**Interfaces:** `login(...)` for role `checkin`: `expiresAt` = next local midnight in `structure.timeZone`; refuses with `AppError('CHECKIN_CLOSED', 'Check-in opens on youth nights from 4 pm.', 403)` unless local day is a service day and local time is 16:00-23:59 (server clock, never `localNow`), checked only after the password verifies.
- [ ] **Red** right password outside the window -> `CHECKIN_CLOSED`; wrong password outside the window -> the same uniform error as any wrong password; inside the window -> token; login at 18:00 yields a token that resolves at 23:59 and not after 24:00 local; a DST-change day in a DST zone (e.g. `Australia/Sydney`) still ends at local midnight (Review Focus 4); a non-checkin role is unchanged. Inject the clock the way `auth.service.test.ts` does.
- [ ] **Green** Implement; login card text comes from the error message (SPA task B-13 shows it).
- [ ] **Verify** `npx vitest run src/tests/checkin.login.test.ts src/tests/auth.service.test.ts`.
- [ ] **Commit** `feat(checkin): youth-night window and midnight token expiry (CI-A1, CI-A2)`.

### Task B-4: no self password change (CI-A3)

**Files:** Modify `src/services/account.service.ts` (`changeOwnPassword` ~229-230); Test `src/tests/checkin.login.test.ts`.
- [ ] **Red** service-level `changeOwnPassword` for a `checkin` actor, with and without `mustChangePassword`, throws the existing `SHARED_PASSWORD` error.
- [ ] **Green** Branch `role === 'checkin' || (role === 'quad' && !mustChangePassword)`.
- [ ] **Verify** `npx vitest run src/tests/checkin.login.test.ts src/tests/qa-u.accounts.test.ts`.
- [ ] **Commit** `feat(checkin): the door login cannot change its own password (CI-A3)`.

### Task B-5: door name header (CI-W1)

**Files:** Modify `src/api/http/express-adapter.ts` (where `ctx` is built); Test `src/tests/checkin.doorname.test.ts`.
**Interfaces:** for role `checkin` the adapter reads `X-Door-Name` (URI-encoded), validates 1-60 chars with the `NewNamesSchema.displayName` rules, sets `ctx.displayName = "<name> (check-in login)"`; other roles ignore the header; missing, undecodable (catch `URIError`) or invalid -> 400 "Enter your name" (never 500, no error-log row).
- [ ] **Red** header `Jess%20T` -> door check-in logs "Jess T (check-in login)" in the link log and bus `lastChangeBy`; a `leader` token with the header keeps its own name; `%E0%A4%A` -> 400; missing -> 400; 60 characters accepted, 61 rejected; non-ASCII name works (Review Focus 4).
- [ ] **Green** Implement.
- [ ] **Verify** `npx vitest run src/tests/checkin.doorname.test.ts src/tests/checkin.allowlist.test.ts`.
- [ ] **Commit** `feat(checkin): who-did-it name header (CI-W1)`.

### Task B-6: cancel and undo log rows keep the door name (CI-W2)

**Files:** Modify `src/services/link.service.ts` (cancel ~1050, undo ~1076: fall back to `displayName`); Test `src/tests/checkin.doorname.test.ts`.
- [ ] **Red** undo and cancel by `checkin` log the door name, not null; other roles unchanged.
- [ ] **Green** Implement.
- [ ] **Verify** `npx vitest run src/tests/checkin.doorname.test.ts src/tests/link.service.test.ts`.
- [ ] **Commit** `feat(checkin): undo and cancel rows carry the door name (CI-W2)`.

### Task B-7: `/link/batch` fence (CI-2)

**Files:** Modify `link.service.ts` (batch item handling ~80-92, `refused` ~384, `phoneOnly` gate ~1191); Test `src/tests/checkin.batch.test.ts`.
- [ ] **Red** loop over every `ACTION_TYPES` value and every item kind: for `checkin`, allowed = `action` types `checkIn`, `checkOut`, `firstTimerCheckIn`, `doorSearch`, plus `cancel` and `undo`; every other combination (including `identity` and `phoneEdit` alone in a batch) -> `outcome: 'refused'`, `code: 'FORBIDDEN'` and **no outbox row written**; the reply is 200 with per-item refusals.
- [ ] **Green** Implement.
- [ ] **Verify** `npx vitest run src/tests/checkin.batch.test.ts`.
- [ ] **Commit** `feat(checkin): fence /link/batch items for the door login (CI-2)`.

### Task B-8: strip `/link/checkin` and `/link/actions`, today only (CI-7)

**Files:** Modify `link.service.ts` (`checkin` ~1107-1110, `pickList` in `link-rules.ts` ~75-80, `/link/actions`); Test `src/tests/checkin.pii.test.ts`.
- [ ] **Red** seed sensitive values (phone, parent, notes, groups, health, consent, history, a leader row, last week's check-in). For `checkin`: `/link/checkin` has no `leaders[]`, no people with `leader: true`, students only name, grade, gender, checked-in status; `services` filtered to `ymd === today` and a request for another `serviceTimeId` -> 403 (last week's seeded check-in never appears); `/link/actions` carries no `leaderName`, no `login`, nothing from other nights; the door search returns through `/link/checkin` so the same assertions cover it.
- [ ] **Green** Implement per actor role.
- [ ] **Verify** `npx vitest run src/tests/checkin.pii.test.ts src/tests/link.service.test.ts`.
- [ ] **Commit** `feat(checkin): door responses carry no sensitive data and only tonight (CI-7)`.

### Task B-9: leaders refused, `ActionView.at` (CI-9, CI-R5 server)

**Files:** Modify `link.service.ts` (`ActionView` ~97, outbox `createdAt`, leader checks); Test `src/tests/checkin.pii.test.ts`.
- [ ] **Red** `checkIn`, `firstTimerCheckIn` and `checkOut` for a roster leader id by `checkin` -> 403/404; `ActionView.at` present for new door check-ins, absent rows sort last with no time.
- [ ] **Green** Implement.
- [ ] **Verify** `npx vitest run src/tests/checkin.pii.test.ts`.
- [ ] **Commit** `feat(checkin): no leader check-ins; actions carry a time (CI-9, CI-R5)`.

### Task B-10: new person host stamped by the server (CI-R7 server half)

**Files:** Modify `src/services/new-youth.service.ts` (`host`, ~224 area); Test `src/tests/checkin.newperson.test.ts`.
Only the Send path (`run`, `Schema.host` line ~85) reads `host`; the early record (`POST /intake/new-people`) carries none, so nothing to stamp there.
- [ ] **Red** body `host: "Real Leader"` from a `checkin` actor is stored as "Jess T (check-in login)"; a `leader` actor's `host` is unchanged; `newPersonEarly` on/off behaviour is a SPA matter (B-14).
- [ ] **Green** Implement.
- [ ] **Verify** `npx vitest run src/tests/checkin.newperson.test.ts`.
- [ ] **Commit** `feat(checkin): server stamps the new-person host (CI-R7)`.

### Task B-11: Accounts screen offers the role (CI-R1 SPA, D9)

**Files:** Modify `public/index.html` (`_accRowHtml` ~8084, `roleOrder` ~8135, `_accRoleOptions` ~9681, role labels/tips); Test `src/tests/l6-accounts.spa.test.ts` (add) or `checkin.spa.test.ts`.
- [ ] **Red** a `checkin` row appears in the live list under "Check-in", not in Retired; `_accRoleOptions` offers "Check-in".
- [ ] **Green** Implement.
- [ ] **Verify** the test file and `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(checkin): Accounts offers the Check-in role (D9)`.

### Task B-12: locked to Check-in, header line (CI-R2, CI-R3)

**Files:** Modify `public/index.html` (`render()` bounce ~4132, `_navItemsBase`, `renderLinkCheckin` ~12795, `_lkPaintDoor` ~12823); Test `src/tests/checkin.spa.test.ts` (create).
- [ ] **Red** for role `checkin`, `go('home')` and `go('bus')` land on `link-checkin`; no bottom bar or menu button; header line "Checking in as Jess T · Change · Sign out"; "Check in leaders" and the service Change button hidden for this role only.
- [ ] **Green** Implement.
- [ ] **Verify** `npx vitest run src/tests/checkin.spa.test.ts`, `src/tests/link.spa.test.ts`, `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(checkin): door login is locked to Check-in (CI-R2, CI-R3)`.

### Task B-13: "Your name" step, header, queued taps (CI-R4, CI-W1 client, CI-W3, login text)

**Files:** Modify `public/index.html` (`renderDoorName()` beside `renderMustChangePassword` ~4513, `hdr()` ~1361, outbox queue and flush, login error display); Test `src/tests/checkin.spa.test.ts`.
- [ ] **Red** after the password, `role==='checkin' && !doorName` -> a card whose heading is exactly "Your name" with required First name and Last name, Continue blocked when either is empty; name kept in `sessionStorage` `yap_door_name` (try/catch); "Change" asks again; `hdr()` adds `X-Door-Name` (URI-encoded) for this role only; queued taps store `doorName` at tap time and the flush sends one `/link/batch` per distinct `doorName` (two taps stamped "Jess T" and "Sam K" log under their own names); the login card shows "Check-in opens on youth nights from 4 pm." for `CHECKIN_CLOSED`.
- [ ] **Green** Implement.
- [ ] **Verify** `npx vitest run src/tests/checkin.spa.test.ts`, `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(checkin): name step and per-name batches (CI-R4, CI-W3)`.

### Task B-14: signed-in list, student row, new person host (CI-R5 SPA, CI-R7 SPA, CI-R8)

**Files:** Modify `public/index.html` (door list, `_nyHost()` ~11441, `_nyEarlyOn` ~11763); Test `src/tests/checkin.spa.test.ts`.
- [ ] **Red** student row shows name, grade, gender and checked-in status; "Signed in tonight (N)" lists name, grade, time (`at`), newest first, rows without `at` last with no time, no "who checked in"; `_nyHost()` returns the door name for `checkin` with no "I am" picker; with `newPersonEarly:'on'` the form opens grade and gender first, with `'off'` it does not.
- [ ] **Green** Implement.
- [ ] **Verify** as B-13.
- [ ] **Commit** `feat(checkin): signed-in list and new person for the door login (CI-R5, CI-R7)`.

### Task B-15: Request drop home and undo (CI-R6, CI-10 client, CI-5)

**Files:** Modify `public/index.html` (button under "+ First time here", door search sheet via `_lkSearchHtml` ~12841, toast with Undo); Test `src/tests/checkin.spa.test.ts`.
- [ ] **Red** "Request drop home" shows for every login on Check-in when Bus is on; the per-row Lift string is absent; picking a student opens `_busAddrConfirm` (add `_lkDropHome` to `S1_CALLERS`); not checked in -> "Check Zara K in too?" Yes does a check-in then S1, No continues and shows the server's "Check them in first" message; the confirm toast offers Undo which posts `{personId, undo:true}`; a `checkin` check-in of a recent rider leads to `POST /bus/lift {personId, claim}` returning `ask: true` (service level, in `checkin.bus.test.ts`).
- [ ] **Green** Implement.
- [ ] **Verify** `npx vitest run src/tests/checkin.spa.test.ts src/tests/checkin.bus.test.ts src/tests/spa-bus.test.ts`, `node scripts/check-spa-syntax.js`.
- [ ] **Commit** `feat(checkin): Request drop home (CI-R6, CI-10)`.

**Lane B exit:** after rebase onto the merged Lane A: full gate and `checkin.allowlist.test.ts` green.

---

## Final (integration worktree, after A then B merged)

### Task F-1: service worker bump (COMP-3)

**Files:** Modify `public/sw.js:1` (no new test; `ship.sh` and CI enforce the bump).
- [ ] **Red** `grep -rn "ysc-v204" public CLAUDE.md docs/areas src/tests` shows every place to update (fix any test that pins the old value). **Green** `const CACHE = 'ysc-v205'`. **Verify** `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`, and confirm nothing outside scope moved: `git diff --stat <spec commit 9dd495de>..HEAD -- supabase src/core/schema-version.ts src/core/link-contract.ts vercel.json` prints nothing (no migration, `LATEST_MIGRATION` still `'0070'`, no `LINK_REV`, no `vercel.json`), and `grep -n "ysc-v20" public/sw.js` shows only `ysc-v205`. **Commit** `chore(sw): ysc-v205`.

### Task F-2: docs, committed before ship (COMP-5)

**Files:** Modify `docs/areas/bus.md` (rewrite for Board / My car, Fill, Suggest, Log a lift, charter, carry-over, privacy table), `docs/areas/roles-terms.md` and `src/services/CLAUDE.md` (`checkin` role row: exactly `link:use`, `intake:write`, `bus:lift`; Bus permissions for every login), `docs/areas/security.md` (the four accepted risks of COMP-5 verbatim in substance: (1) check-in address read, no view logging; (2) Board add reads any student's street through `GET /bus/lift?studentId=|guestId=`, unlogged; (3) `?as=` My car read, ruled 8 Dec; (4) check in, read address, undo, ruled 8 Dec), `docs/areas/open-items.md` (the follow-ups below), `CLAUDE.md` (`ysc-v205`, role list gains `checkin`).
- [ ] Write each; run `npx vitest run` for any docs-reading test; **Commit** `docs(bus): Board, check-in role, accepted risks, follow-ups`.

---

## Review matrix (max mode)

| Stage | Reviewer | Depth / model |
|---|---|---|
| Lane 0 | 1 combined (code + robustness) | deep, Opus (auth/PII: lift, address read, role) |
| Lane 0 | 1 ponytail-review on the lane diff | haiku or sonnet |
| Lane A, batch A1 (A-1 to A-14, server) | 1 combined (code + robustness) | deep, Sonnet (it changes redaction and gates for every role) |
| Lane A, batch A2 (A-15 to A-26, SPA) | 1 combined (code + robustness) | deep, Sonnet (whole-app UI, ~300+ changed lines) |
| Lane A | 1 ponytail-review on the lane diff | sonnet |
| Lane B | 1 combined (code + robustness) | deep, Opus (auth/PII) |
| Lane B | 1 ponytail-review on the lane diff | sonnet |
| After final merge, once each | seam `/code-review high`; thermonuclear pass; ponytail on changed files; Impeccable (UI changed); PII scan | 5 reviewers |
| After final merge, runs not reviewers | `node scripts/screenshot-run.js` once (390/430; look at phone, iPad and PC widths, including the check-in login on a phone and the Name card); verification-before-completion (`npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`, `spa-xss-guard`, `route-registration`) | 0 |

**Total reviewers: 12 for 49 tasks** (about 1 per 4, under the aim of 1 per 2-3): Lane 0 two, Lane A three (A1, A2, ponytail), Lane B two, final five. Justified: the user rules set one combined reviewer plus one ponytail per lane and no per-task reviewers; Lane A (26 tasks, server then whole-app UI) is split into two combined batches because its server half changes redaction for every role and its SPA half is the whole Bus UI. Review fixes go to a fresh Sonnet fixer with the findings and diff range, never back to a context above ~190k.

## Follow-ups (not tasks; write into `docs/areas/open-items.md` at F-2)

1. **Round 2 deletes** (design 7.2), after the SW bump plus one Friday: remove the server routes and code nothing then calls: `POST /bus/run/generate`, `/bus/run/unassign-all`, `/bus/analysis*`, Pin/Lock (`PATCH /bus/runs/:id/riders/:riderId`, `locked`), Try +N cars, `PATCH /bus/run/pool`, `/bus/leader-prefs/:leaderId`, trips-on-other-days writes (`?date=` on own-car/stops/optimise/dropped), the `coordinatorLeaderIds` config key, the own-car routes. Never drop columns; logged trips stay readable in Past.
2. **Wording sweep** (PM-8 follow-up): about 85 occurrences of "riders", "People", "Avg riders", "Past riders" on the kept screens (Past, Forms, Bus settings, pending new people, consent hub; `index.html:17424-19420`) are not tested this round.

## Self-review notes

- Spec coverage: S1-S5 -> L0-1..6; BB-1..16 -> A-4, A-7, A-8, A-15..A-21; MC -> A-22; AL -> L0-3, L0-4, L0-6, A-18; FL -> A-5, A-6, A-19; SG -> A-11, A-12, A-20; LL -> A-10, A-23; CB -> A-4, A-24; CN -> A-9, A-24; PM-1..8 -> A-1, A-2, A-3, A-13, A-25; COMP -> A-14, F-1, F-2; AR-1 -> A-26; CI-R1..R8 -> L0-1, B-9..B-15; CI-A1..3 -> B-3, B-4; CI-W1..4 -> B-5, B-6, B-13; CI-1..12 -> B-1, B-2, B-7, B-8, B-9, L0-4, L0-5, B-15.
- Builder choice recorded: `BusRunView.summary` is computed server-side (A-7) so BB-2 counts are testable on `getRun`; the spec only requires the counts to match the view-level lists.

## Plan review (8 Dec)

Checked against the spec and the worktree code (anchors, test files, routes). Changes:

1. Global Constraints: fictional-name list widened to the spec's own example strings; added "one test file per vitest command" and "never `require()` a runner, `node --check` only".
2. L0-3: `latestRides` keeps only the newest ride and nulls `fleetVehicleId` for own-car/lift rides, so `carryOverCar` could not use `recentRides` as written; the task now adds a fleet-ride variant in `bus-logic.ts` (default unchanged) with a `bus-logic.test.ts` unit test.
3. `src/tests/link-globals.test.ts` does not exist (L0-6, A-25, B-12): replaced by the real `src/tests/link.spa.test.ts`.
4. Anchor fixes: `history` is ~1667 (not 1710), `consentCheck` ~1439, `pastRidersList` ~740.
5. A-1: added the BB-3 search tests (recent rider ranks first, `rodeWeeks` minimum 1) that no task pinned.
6. A-6 and A-10: PM-7 (`lastChangeBy` set) added to the Red lists.
7. A-24: Bus settings save patch (`index.html` ~18194) must stop sending `coordinatorLeaderIds` (key stays in Zod).
8. B-10: only the Send path reads `host`; the early record has none (no extra work).
9. F-1: added a no-drift check (no diff in `supabase`, `schema-version.ts`, `link-contract.ts`, `vercel.json`; `sw.js` only `ysc-v205`).
10. Review matrix: Lane A split into batch A1 (A-1 to A-14, server) and A2 (A-15 to A-26, SPA), each one deep Sonnet combined reviewer; A1 runs before A-15 starts; merge step and Lane A exit updated; total reviewers 11 -> 12.

Checked and left as is: every spec id maps to a task (BB-11 and CI-11 are "nothing to build"); no round-2 delete is a task (A-25 removes SPA code only); Lane 0 before A/B, CI-1 allowlist test before B merges and re-run after the rebase, A then B merge order, one SW bump in F-1, no migration; no `taskkill`, deploy, ship or prod touch in any task. Not fixable here: the spec's section 16 Gate row still says "Lane A one combined" (the spec is final; the plan's matrix now governs).
