# January round, lane ys-p3: part 2, remove Drop Home code nobody can reach (Y43)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** The parts of Drop Home that no screen uses are gone, and nothing on screen changes.

**Architecture:** Deletion only: prove each name is unreachable, move the tests that still matter, delete, run everything.

**Tech Stack:** TypeScript (strict), Express, Zod, vitest; SPA = one inline script in `public/index.html`

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\ys-p3`, branch `jan/ys-p3`. **Builder:** Opus, medium. **Reviewer:** Sonnet, deep (over 300 lines, live-night code). **Runs beside:** any console lane. Starts after ys-p2 is merged; nothing else touches the YS repo meanwhile.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- `bus.service.ts` alone is about 55k tokens: read by function (`grep -n`, then a line range), never a whole file. Each task ends in a commit, so a fresh builder can take over between tasks.
- No new behaviour, no renames, no refactor. If something on the remove list turns out to be reachable, keep it and report it.
- Read the spec's Y43 for the full remove and keep lists. They are the scope.

## Review Focus

- A route used by the console, a script or `/link/*`, not by a screen (Task 1).
- `writableRun` and the past-night rules, which sit beside the lock checks (Task 2).
- Undo after Fill, which shares the snapshot code with `generate` (Task 2).
- An old phone copy that still polls a removed route: a plain 404, no loop (Task 3).
- `DELETE /bus/past-riders`: kept, and still forgets every saved address (Task 1).

---

### Task 1: the proof

- [ ] **Step 1:** for each service function on the list, find its route in `src/api/http/router.ts` (242-292) and search the path and the method name in `public/`, `scripts/`, `src/` (not tests), `api/`, `vercel.json`, and in the console repo `C:\Users\ThomasPC\wt\con-jan\src` and `gui`. Put a table (name, route, callers found) in the first commit's body. Any caller outside its own chain means it stays.
- [ ] **Step 2:** move the tests worth keeping before anything is deleted: the Undo, move re-order and last-car cases go to `src/tests/bus.reoptimise.test.ts` (undo and move) and `src/tests/bus.cars.test.ts` (last car), set up with `fill` or `moveRider` in place of `generate`. Run both files: pass with the old code still there. Commit: `test(bus): keep undo, re-order and last-car cases (Y43)`.

### Task 2: the server

**Files:** Modify `src/services/bus.service.ts`, `src/services/bus-plan.ts`, `src/api/controllers/bus.controller.ts`, `src/api/http/router.ts`, their Zod inputs, the bus repositories only where a method loses its last caller. Tests: delete `it` blocks and files of removed parts only; the lists in `route-floor.test.ts`, `bus.routes.test.ts` and `bus.compat.test.ts`, and `src/tests/fixtures/baseline-nav.json` (`BL2`, the whole route table).

- [ ] **Step 1:** remove routes and controller methods; run `npx vitest run src/tests/bus.routes.test.ts src/tests/bus.compat.test.ts src/tests/route-floor.test.ts src/tests/route-registration.test.ts`; update the lists to the live routes. `bus.compat.test.ts` says no v204 route may go, for phones with an old copy: Y43 changes that on purpose. Its list becomes the routes the part 1 screens (`ysc-v228`) can still reach, checked against that version's `public/index.html`; its Generate and Unassign all calls go, Lift and Move stay. Then `UPDATE_BASELINE=1 npx vitest run src/tests/baseline-modules.spa.test.ts`: the diff is only removed routes.
- [ ] **Step 2:** remove the service functions, then the lock (`tryLock`, `releaseLock`, `lockToken`, `LOCK_MS`, each "someone is generating" check). Columns `lock_by` and `lock_until` stay in the database. Before and after, `grep -n "writableRun\|readOnly" src/services/bus.service.ts` must give the same call sites apart from those inside deleted functions: paste both counts in the commit body.
- [ ] **Step 3:** remove `autoFillPool`, `riderCost`, `buildFleetProblem`, `placementsFrom` and their tests; `pastRiders` leaves the Board view.
- [ ] **Step 4:** `npx tsc --noEmit` and `npx vitest run src/tests/bus` pass. Commit: `refactor(bus): remove server code no screen reaches (Y43)`.

### Task 3: the screen

**Files:** Modify `public/index.html`, `docs/areas/bus.md`.

- [ ] **Step 1:** remove `routeMin` and `_busClearRouteMin`, `_busBulkT`, `_busNpGender`, `BUS.analysis`, `BUS.extra`, `BUS.trying`, and the `bus:` and `consent:` branches of `_busReadAddress` (19260). Move the `/bus/consent/status` read out of `busRefresh` (12167) into the Forms screen's loader; test: `busRefresh asks for two things only; opening Forms loads the consent status` (`spa-bus.test.ts` near 79 pins three calls).
- [ ] **Step 2:** `node scripts/check-spa-syntax.js`; `npx vitest run src/tests/spa-bus.test.ts src/tests/spa-bus-consent.test.ts src/tests/bus-forms.spa.test.ts` pass.
- [ ] **Step 3:** screenshot run at 390 and 820 before (branch point) and after, into `C:/dev/review-2026-12-22/shots/ys-p3-before` and `ys-p3-after`; every `bus-*` picture is the same. Correct `docs/areas/bus.md` where it describes removed parts. Commit: `refactor(bus): remove screen code nobody reaches; docs (Y43)`.

### Task 4: part 2 close

- [ ] Raise `ysc-vN` in `public/sw.js` and the number in `CLAUDE.md` once, in the merge worktree, after the gates. Commit: `chore: ysc bump for January part 2`.

### Lane done

`npx tsc --noEmit`, `npx vitest run src/tests/bus src/tests/baseline-modules.spa.test.ts`, the SPA files above. Then the acceptance file (all 190 green; a removed route cannot fail it, a changed one can):

```bash
WT=/c/Users/ThomasPC/wt/ys-p3; T=src/tests/zz-accept-access.test.ts; cp /c/dev/review-2026-12-22/accept/access.test.ts "$WT/$T" && (cd "$WT" && npx vitest run "$T"; rm -f "$T")
```

 The main session runs the full suite. Report lines removed, what was kept and why.
