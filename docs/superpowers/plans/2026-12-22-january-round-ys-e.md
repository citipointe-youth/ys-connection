# January round, lane ys-e: Drop Home on the server (Y5, Y19, Y21, Y36, Y8 bus)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** A student can come off tonight and back on, a re-order never undoes a change, a car that has driven stays on, and search shows suburbs only.

**Architecture:** One narrow repository write replaces whole-row saves in the re-order. Removal keeps rows. The rest are guards in `bus.service.ts`.

**Tech Stack:** TypeScript (strict), Express, Zod, vitest; SPA = one inline script in `public/index.html`

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\ys-e`, branch `jan/ys-e`. **Builder:** Opus, medium. **Reviewer:** Opus, deep (lost writes, home addresses). **Runs beside:** ys-a, ys-b, ys-c, ys-d and any console lane.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- `bus.service.ts` alone is about 55k tokens and the bus tests as much again: read by function (`grep -n`, then a line range), never a whole file.
- You are the only builder in `src/services/bus.service.ts`. Do not touch `public/`: lane ys-s3 builds the screens on your interfaces.
- `C:\dev\review-2026-12-22\accept\access.test.ts` must pass before review (Lane done). Do not edit it.

## Review Focus

- The removed student is re-added by another phone during the solve and is now in another car (Task 1).
- Undo when the old car is now full, off, or was a charter bus (Task 2).
- Undo tapped twice, or after another phone already put them back (Task 2).
- A car turned off with one student already home and no log (Task 3).
- A door login never learns more than it does today from `kept` (Task 4).

---

### Task 1: a re-order writes only the stop order (Y5.1)

**Files:** Modify `src/repositories/interfaces/entity-repositories.ts` (near 216), `src/repositories/in-memory/in-memory.bus.ts` (near 84), `src/repositories/supabase/supabase.bus.ts` (near 209), `src/services/bus.service.ts` (`reorderCar`, line 978). Tests: `bus.reoptimise.test.ts`, `bus.repo.test.ts` (`setStopOrder` does nothing for a row in another car or not riding). No test runs the Supabase SQL here: read it twice.

**Interfaces – Produces:** `setStopOrder(riderId: string, runVehicleId: string, stopOrder: number): Promise<void>`: writes only while the row still has that id, is still in that car and is not `notRiding`.

- [ ] **Step 1: failing test** `Y5: a removal, a move and a home tick made during the solve all survive the re-order`. With `busFixture({ routing: stubRouting({ solve }) })`, two cars and riders a, b, c, d; `solve` reverses the order and, on the call made by the last `moveRider` into car 1, first runs `removeRider(a)`, `moveRider(b, car 2)` and `setDropped(c, { dropped: true })` (guard against re-entry with a flag, since the inner move also solves). After: a is `notRiding` with no car, b is in car 2, c has `droppedAt`, d has a stop number.
- [ ] **Step 2:** `npx vitest run src/tests/bus.reoptimise.test.ts` fails. **Step 3: build.** Supabase: `update bus_run_riders set stop_order = ${n} where id = ${id} and run_vehicle_id = ${rv} and not_riding = false`. `reorderCar` calls `bus.setStopOrder(x.id, rv.id, i + 1)` instead of `saveRunRider`. No other caller changes.
- [ ] **Step 4:** passes with `src/tests/bus.generate.test.ts src/tests/bus.service.test.ts`. **Step 5:** commit: `fix(bus): a re-order never undoes a change made meanwhile (Y5)`.

### Task 2: take off tonight, and put back (Y5.3, Y5.4)

**Files:** Modify `src/services/bus.service.ts` (`removeRider` 1223, `MoveIn` 184, `moveRider` 1501, `pendingGuestList` 806). Tests: `bus.history.test.ts`, `bus.carlog.test.ts`, `bus.service.test.ts`.

**Interfaces – Produces (lane ys-s3):** `DELETE /bus/riders/:id` → `{ ok: true }`; 400 `Already marked home` when `droppedAt` is set. `POST /bus/riders/:id/move` body `{ runVehicleId: string | null, restore: true }` → the rider, 200.

- [ ] **Step 1: failing tests** in `bus.history.test.ts`:
  - `Y5: a first-time walk-in taken off is kept, and restore brings back the address and the car`: `getGuest` not null, row `notRiding: true`; after `moveRider(id, { runVehicleId: rv, restore: true })` the row is riding in `rv` with the same `snapAddress`.
  - `restore to a full car, a car that is off, or null goes to Needs a car, unpinned, and succeeds`.
  - `restore twice changes nothing the second time` (deep-equal rows). `Without restore a taken-off row is 404`.
  - `a student already home is refused: Already marked home`, rows unchanged.
  - `a walk-in whose only rows are not riding is not in pendingGuests; one with no row still is; restored, they are back`.
- [ ] **Step 2: tests that change on purpose** (they pin the hard delete, and are the only ones that go red): `bus.history.test.ts` "keeps the exception…", `bus.carlog.test.ts` near 178 (second half), and `bus.service.test.ts` "Task 5" first case (near 630): guest, address and row are kept, and the guest is not in `pendingGuests`. Reword their titles.
- [ ] **Step 3: build.**
  - `removeRider`: drop the `mistaken` branch; `if (r.droppedAt) throw new BadRequestError('Already marked home')`; the rest stays (`OFF_CAR`, `notRiding: true`, `setUndo(null)`, `touch`, lift stamp untouched).
  - `MoveIn`: add `restore: z.boolean().optional()`.
  - `moveRider`: `if (!r || r.runId !== run.id || (r.notRiding && !v.restore)) 404`. Then, for `restore`: a row already riding returns `{ ...riderOut, reordered: true }` with no write. Otherwise work on `r = { ...r, notRiding: false }`; when the target is null, missing, off or full (check this before the normal path, which throws), save `{ ...r, ...OFF_CAR }`, `setUndo`, `touch`, return `reordered: true`; else fall through to the normal path, so capacity, bus seating and the re-order are the same code. A row whose address is a bus drop-off and whose bus is off gets its latest home address or `NO_SEAT`, as the off-a-bus branch does today.
  - `pendingGuestList`: read the guests' rows once (`listRunRidersOf` over `listRuns`, the calls `removeRider` used) and skip a guest with at least one row and all of them `notRiding`. Skip the read when there is no unlinked guest.
- [ ] **Step 4:** `npx vitest run src/tests/bus.history.test.ts src/tests/bus.carlog.test.ts src/tests/bus.service.test.ts src/tests/bus.lift.test.ts src/tests/bus.past-riders.test.ts src/tests/bus.junior-privacy.test.ts` passes. **Step 5:** commit: `feat(bus): take a student off tonight and undo it (Y5 server)`.

### Task 3: Y19 a car that has driven cannot be turned off

**Files:** Modify `src/services/bus.service.ts` (`updateRunVehicle` 1302); Tests `bus.carlog.test.ts`, `bus.history.test.ts` (378).

- [ ] **Step 1: failing test** `Y19: a logged car, and a car with one student home, are not turned off`: both reject with status 400 `This car has already driven tonight`; the car is still running and every rider row is deep-equal; renaming the logged car still works; a car with neither turns off as today. `bus.history.test.ts` "a logged car turned off later keeps its log…" turns such a car off through the service: old nights can hold one, so keep the case and turn the car off through the repository (`f.bus.saveRunVehicle({ …, running: false })`).
- [ ] **Step 2:** fails. **Step 3:** after `rv` is found and before any write: `if (v.running === false && rv.running && (rv.loggedAt || (await bus.listRunRiders(run.id)).some((r) => r.runVehicleId === id && r.droppedAt))) throw new BadRequestError('This car has already driven tonight');`. **Step 4:** passes with `src/tests/bus.history.test.ts src/tests/bus.cars.test.ts src/tests/bus.charter.test.ts`. **Step 5:** commit: `fix(bus): a car that has driven stays on (Y19)`.

### Task 4: Y21 `kept`, the routing words; Y36 suburb; Y8 names

**Files:** Modify `src/services/bus.service.ts` (`lift` 1799 and its return type, `routingFailedFor` 250, `search` 1184), `src/services/bus-logic.ts` (`nameMatches` 54), `docs/areas/bus.md`. Tests: `bus.lift.test.ts`, `bus.generate.test.ts` (223, 236, 245), `bus-logic.test.ts`, the search describe in `bus.service.test.ts`.

**Interfaces – Produces (lane ys-s3):** `POST /bus/lift` answer gains `kept?: true`.

- [ ] **Step 1: failing tests**
  - lift: `Y21: already riding with a different address answers kept and leaves the row alone` (row deep-equal, the address is saved for the student); the same address again (same id, same `placeId`, or same text) and a first add have no `kept`.
  - generate: the three messages become `Google can't locate Jess Tranfake's address. Pick it again from the suggestions.`, `Google can't locate Van end address. Pick it again from the suggestions.`, `Google can't locate the church address. Pick it again from the suggestions.`
  - search: `Y36`: an address `Unit 3, 24 Sample Rd, Carina QLD` gives suburb `Carina`; `24 Sample Rd, Carina` (no state) gives `''`.
  - bus-logic: `nameMatches('obrien', 'Sam', "O'Brien")`, `('zoe', 'Zoë', 'Sample')`, `('mary jane s', 'Mary Jane', 'Sample')`, `('o brien', 'Sam', "O'Brien")` are true; `('jane', 'Mary Jane', 'Sample')` stays false. The existing cases near 78 pass unchanged.
- [ ] **Step 2:** fails. **Step 3: build.** `kept`: the sent address (`v.addressId`, or the row `resolveAddress` returned) differs from the riding row when its id is not `riding.addressId`, and its `placeId` is not `riding.snapPlaceId`, and its text is not `riding.snapAddress`. `search` uses `suburbOnly`. `nameMatches`: fold with `matchFold` from `link-rules`; true when `matchFold(first + last)` or `matchFold(last)` starts with the whole folded query, or when every token starts the folded first or last name. That covers `o brien` and `mary jane s`. Keep `normName` as it is.
- [ ] **Step 4:** `npx vitest run src/tests/bus.lift.test.ts src/tests/bus.generate.test.ts src/tests/bus-logic.test.ts src/tests/bus.service.test.ts src/tests/bus.junior-privacy.test.ts` passes. `grep -rn "Fix address" src/services` finds nothing (reword the comment in `lift` too). **Step 5:** `docs/areas/bus.md`: removal and restore, the driven-car rule, `kept`, stop-order-only re-order, 28-day purge now clears walk-ins. **Step 6:** commit: `feat(bus): address kept tonight is said, suburbs only, folded names (Y21, Y36, Y8)`.

### Lane done

`npx tsc --noEmit`; the bus test files; then the acceptance file (190 checks, about 160 s), with its own command, which copies it in and takes it out again (never commit it, never edit it):

```bash
WT=/c/Users/ThomasPC/wt/ys-e; T=src/tests/zz-accept-access.test.ts; cp /c/dev/review-2026-12-22/accept/access.test.ts "$WT/$T" && (cd "$WT" && npx vitest run "$T"; rm -f "$T")
```

Every `[NOW]` check stays green and your own `[AFTER Y5]`, `[AFTER Y19]`, `[AFTER Y21]` and `[AFTER Y36]` checks are green; the other `[AFTER …]` checks belong to other lanes and stay red here. If you added a route, or a detail a login did not see before, its table goes red: say so in the report. Report interfaces, commits, results.
