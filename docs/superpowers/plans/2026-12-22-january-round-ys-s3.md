# January round, lane ys-s3: Drop Home screens (Y5, Y18, Y9, Y21, Y39)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** Leaders take a student off tonight, undo it, and swap cars with buttons.

**Architecture:** Screens on the server work of lane ys-e. All edits are inside the bus block of `public/index.html`.

**Tech Stack:** One inline script in `public/index.html`, tested with vitest through `src/tests/helpers/extract-fn.ts`

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\ys-s3`, branch `jan/ys-s3`. **Builder:** Sonnet, high. **Reviewer:** Sonnet, deep (two-step save on a live night). **Runs beside:** any console lane. Starts after ys-e and ys-s2 are merged.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read `docs/areas/spa-rules.md` before the first edit. You are the only builder in `public/index.html`. Run `node scripts/check-spa-syntax.js` after every edit of it.
- No contractions inside single-quoted JS strings; `esc()` every piece of data; no bigger buttons, one line per row; do not bump `ysc-vN` (the close lane does).
- Test files pull functions by name (`loadFns(NAMES, …)`): when a function starts to call a new helper, add the helper's name to the end of `PIN_FNS` in `src/tests/helpers/extract-fn.ts` (callers first), and every test that loads the function gets it.
- `src/tests/spa-bus.test.ts` is about 45k tokens: read the parts you need by `grep -n`, never the whole file.
- Approved pictures: `C:\dev\review-2026-12-22\proto\ys`. Prototype code, for looks and words only: `git -C C:\Users\ThomasPC\wt\ys-proto diff 199e07ea -- public/index.html`.
- Keep every `/*BUS-HOOK*/` mark.

**Consumes (ys-e):** `DELETE /bus/riders/:id`; `POST /bus/riders/:id/move` with `{ runVehicleId, restore: true }`; `POST /bus/lift` answer `kept?: true`; 400 `This car has already driven tonight`.

## Review Focus

- Undo fails (offline, or the night is now read-only): an error shows, nothing is silently lost (Task 1).
- Two cars already list me before the tap (Task 2).
- My car changes on another phone while the pills are on screen (Task 2).
- A typed, unsaved note when the car changes (Task 2).
- A first name with an apostrophe in the `kept` message (Task 3).

---

### Task 1: Y5 "Not coming tonight"

**Files:** Modify `public/index.html` (`busChipTap` 18911, new `busNotComing` beside `busMove`); Test `src/tests/spa-bus.test.ts`. Pictures `y5-before.png`, `y5-a.png`, `y5-a2.png`.

**Interfaces – Produces:** `busNotComing(riderId): Promise<void>`.

- [ ] **Step 1: failing tests**: the tray's last row above Cancel is `Not coming tonight` (after `Needs a car`); absent when the rider has `droppedAt`; the tray does not open on a read-only night (as today). `busNotComing('r1')` sends `DELETE /bus/riders/r1`, closes the sheet, and calls `showUndoToast` with `Sophia C is not coming tonight`; running the undo function sends `POST /bus/riders/r1/move` with `{ runVehicleId: 'rv1', restore: true }` (the car it had before; `null` when it had none); a refused DELETE shows the server's words, refreshes the Board and offers no Undo; a refused undo shows the server's words.
- [ ] **Step 2:** `npx vitest run src/tests/spa-bus.test.ts -t "Y5"` fails. **Step 3: build.** Row markup as the "Needs a car" row. `_busSend` already refreshes on success; on an error call `busRefresh()` yourself. Read name and car **before** the DELETE. The undo function is `() => _busSend('POST', …).catch((e) => { toastErr(e.message); busRefresh(); })`.
- [ ] **Step 4:** passes. **Step 5:** commit: `feat(bus): Not coming tonight, with Undo (Y5)`.

### Task 2: Y18 change car with buttons; Y39 the navigate button

**Files:** Modify `public/index.html` (`_busMyCarHtml` 19585, new `busSwapCar` beside `busDriveCar` 19070); Test `src/tests/spa-bus.test.ts` (My car fixtures from 1765). Pictures `y18-before.png`, **`y18-b.png`** (the approved one; `y18-a` was not chosen), `y39-before.png`, `y39-a.png`.

**Interfaces – Produces:** `busSwapCar(runVehicleId): Promise<void>`; `BUS.swapping: boolean`.

- [ ] **Step 1: failing tests**
  - Markup: a `gs-seg` with `role="group"` and `aria-label="Car"`; one button per running non-bus car, `aria-pressed="true"` on mine only; one running car gives one pressed pill; the car-name title is gone, the leaders line is under the pills; a bus and a car that is off are never pills; every pill is `disabled` when `mc.log.savedAt` is set or `BUS.swapping`.
  - Swap: with me and Sam in car 1 and Kim in car 2, `busSwapCar('rv2')` sends, in order, `PATCH rv2 { leaderIds: ['kim','me'] }`, then `PATCH rv1 { leaderIds: ['sam'] }`; the second list is read from the view as refreshed after the first call (let the stub add a leader to car 1 in between: they stay). With me also in car 3, a third PATCH removes me there.
  - Failure: first call fails → no second call, toast, pills back on; second call fails → toast with the server's words, refresh, pills back on; the read between the two fails → no second call, pills back on. Tapping the pressed pill sends nothing unless I am also on another car, then only the removals.
  - Y39: with a saved log the button reads `Navigate · log saved 9:31`; without one `Log & navigate` (change the pinned text near 1851).
- [ ] **Step 2:** fails. **Step 3: build.**

```js
async function busSwapCar(id) {
  const me = getMyLeaderId(), mine = (x) => (x.leaderIds || []).includes(me), car = (k) => BUS.view.vehicles.find((x) => x.id === k);
  if (!me || !car(id) || BUS.swapping) return;
  BUS.swapping = true; renderBus();
  try {
    // New car first: a failure between the two saves leaves the leader on both, never on none.
    if (!mine(car(id))) await _busSend('PATCH', '/bus/run/vehicles/' + id, { leaderIds: [...car(id).leaderIds, me] });
    await busRefresh(); // _busSend may have shared a poll that began before the save; this one is new
    if (BUS.failed) return; // busRefresh never throws: without a fresh Board, do not write another leader list
    for (const x of BUS.view.vehicles.filter((y) => y.running && y.id !== id && mine(y)))
      await _busSend('PATCH', '/bus/run/vehicles/' + x.id, { leaderIds: car(x.id).leaderIds.filter((l) => l !== me) });
  } catch (e) { toastErr(e.message); }
  finally { BUS.swapping = false; await busRefresh(); }
}
```

  This order was tried against a stub server (stale poll, each failure, three cars) and holds. `busRefresh()` reloads `BUS.myCar` and redraws only on the Bus page. The pressed pill is the car in `mc.vehicle`. The note draft (`BUS.logDraft`) belongs to the leader, not the car: do not touch it. `busDrivingSheet` and `busDriveCar` stay as they are.
- [ ] **Step 4:** `npx vitest run src/tests/spa-bus.test.ts` passes. **Step 5:** commit: `feat(bus): change car with buttons on My car (Y18, Y39)`.

### Task 3: Y21 the address was kept; Y9 seats

**Files:** Modify `public/index.html` (`_busAddrConfirm` near 19669, line 19024 and its comment 19017, line 19499); Test `src/tests/spa-bus.test.ts` (1650 pins the seats label). Pictures `y9-before.png`, `y9-a.png`, `y21-before.png`, `y21-a.png`.

- [ ] **Step 1: failing tests**: `kept: true` for a `quad`, `oversight` or `admin` login toasts `Already on tonight's list. To change tonight's stop, search Zara on the Board.` for 9000 ms; for `checkin` and `leader` it toasts `Already on tonight's list. Tell a Drop Home leader to change tonight's stop.`; the sheet closes and the "added" toast with Undo does not show; without `kept` nothing changes. Add a car: label `Total seats, leaders included`, value 5; Edit car: the same label, the stored number.
- [ ] **Step 2:** fails. **Step 3: build.** In the sheet's `go`: when `res && res.kept`, close, toast, return before `onSaved`. `onSaved` in `_lkDropHome` refreshes nothing else, so there is nothing more to call. Only the `personId` path posts `/bus/lift`. `grep -n "Seats for students" public/index.html` finds nothing.
- [ ] **Step 4:** passes, with `src/tests/checkin.spa.test.ts`. **Step 5:** commit: `feat(bus): say when tonight's stop did not change; total seats (Y21, Y9)`.

### Task 4: pictures and docs

- [ ] Screenshot steps for screens that have none: `bus-tray` (with the new row), `bus-undo` (the toast up), `mycar-pills`, `mycar-logged`, `bus-addcar`, `checkin-kept`. Run at 390 into `C:/dev/review-2026-12-22/shots/ys-s3`; open them; layout check 0. `docs/areas/bus.md`: the new row, the pills and their save order, the total seats words. Commit: `test(shots): drop home tray, undo, car buttons; docs`.

### Lane done

`npx tsc --noEmit`, `node scripts/check-spa-syntax.js`, `npx vitest run src/tests/spa-bus.test.ts src/tests/checkin.spa.test.ts src/tests/baseline-modules.spa.test.ts src/tests/spa-xss-guard.test.ts`; then the acceptance file (190 checks, about 160 s), with its own command, which copies it in and takes it out again (never commit it, never edit it):

```bash
WT=/c/Users/ThomasPC/wt/ys-s3; T=src/tests/zz-accept-access.test.ts; cp /c/dev/review-2026-12-22/accept/access.test.ts "$WT/$T" && (cd "$WT" && npx vitest run "$T"; rm -f "$T")
```

The server lanes are merged by now, so all 190 checks are green. If you added a route, or a detail a login did not see before, its table goes red: say so in the report. Report commits, anything left out.
