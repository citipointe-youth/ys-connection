# January round, lane con-c: the updater says when it is stuck, and the pop-up check stops locking Home (C2, C13)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** Updater emails go out, the Updates row tells the truth, and a broken pop-up never blocks Run now.

**Architecture:** Small edits in the updater, its row and the missed-run alert. One new field in the update journal, `lastGoodCheck`.

**Tech Stack:** Node (no build step, no new packages), plain `spike/verify-*.js` test scripts

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\con-c`, branch `jan/con-c`. **Builder:** Sonnet, high. **Reviewer:** Sonnet, standard. **Runs beside:** con-a, con-b, con-d.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read the repo's `CLAUDE.md` and the nested `CLAUDE.md` of each folder you edit. Files are LF only. No personal data in a log, an email or a fixture.
- Run tests with `npm test -- <part of the file name>`; every script here sets a temporary `LOCALAPPDATA` before its first require. Finish with `npm test -- verify-syntax`.
- You own `scripts/update.js`, `src/readiness.js` and `src/missed-run.js`. `src/ys-link.js` (what YS is told) is lane con-a's; `docs/update-runbook.md` is lane con-f's after you are merged; you change only the journal line named in Task 1.
- Never run `scripts/update.js` or `scripts/release.sh`. The tests drive the updater through `fakeWorld` in `spike/verify-update.js`.
- The church PC runs the old updater until the release after this one. Say so in the commit body of Task 1.

## Review Focus

- The email child still sends nothing under `ELVANTO_SYNC_NO_SMTP=1` or a temporary data folder (Task 1).
- A journal written by the old updater (no `lastGoodCheck`) on the first pass after this update (Tasks 1 and 2).
- `lastGoodCheck` must not move during one fault, or YS sends a new alert each pass (Task 1).
- A pop-up worked and email failed: the slot is tried again, and the retry does not throw away other slots (Task 3).

---

### Task 1: updater emails, and `lastGoodCheck` (C2)

**Spec:** section 5, C2, "Email", "Journal", "Timing". **Files:** Modify `scripts/update.js` (`EMPTY` 95, `realIo` `notify` 157, `pass` 461-487), `docs/update-runbook.md` (the journal fields, one line). Test: `spike/verify-update.js`.

**Interfaces – Produces (lane con-a reads it):** `update-state.json` `lastGoodCheck`: ISO time or absent/null.

- [ ] **Step 1: failing tests** (`fakeWorld`, `stamps()` near 651):
  - a pass ending in a target, `up-to-date` or `soak` sets `lastGoodCheck` to now.
  - `fetch`, `node-upgrade-needed`, `not-on-master` leave it; two such passes an hour apart leave it equal.
  - a bad pass on a journal with none seeds it from the `lastCheck` that was there **before** this pass; with no `lastCheck` either it stays null.
  - the `node -e` text, run with `ELVANTO_SYNC_NO_SMTP=1` and a temporary `LOCALAPPDATA`, exits without a connection; the text contains the `liveSmtp` line before `send` (read it from the source, as the script does elsewhere for spawned text).
- [ ] **Step 2:** `npm test -- verify-update` fails. **Step 3: build.** `EMPTY` gains `lastGoodCheck: null`. Before `j.lastCheck = iso()` keep `const prev = j.lastCheck`. After it: good = `c.target` or reason `up-to-date`/`soak` → `j.lastGoodCheck = iso()`; else `j.lastGoodCheck = j.lastGoodCheck || prev || null`. Email text, in front of the existing `require('./src/notify').send(…)`: `const e=require('./src/notify/email'),live=e.liveSmtp(process.env,require('path').join(process.cwd(),'gui','server.js'));e.liveSmtp=()=>live;` (the way `spike/verify-credentials.js:10` names the console entry).
- [ ] **Step 4:** passes. **Step 5:** commit: `fix(update): updater emails are sent; the journal keeps the last good check (C2)`.

### Task 2: the Updates row (C2)

**Spec:** section 5, C2, "Row". **Files:** Modify `src/readiness.js` (`updateRow` 1014). Test: `spike/verify-readiness.js` (UR-1 to UR-10, near 1556).

- [ ] **Step 1: failing tests**, times in site time, version `v2027.1.5.1`:
  - reason `fetch`, `lastGoodCheck` 24 h 1 min old: warn, `Console version v2027.1.5.1 · can't reach GitHub, no update check since 2026-12-20 9:07 pm`; exactly 24 h: not this row.
  - reason `node-upgrade-needed`, tag `v2027.1.12.1`, over 24 h: warn, `Update v2027.1.12.1 not installed (node-upgrade-needed)`; the same for `not-on-master`; under 24 h: today's row.
  - pending 72 h 1 min: today's waiting line (`Update … approved, waiting for a quiet time since …`) with state `warn`; at 72 h: `ok`.
  - no `lastGoodCheck`: every row as today. `broken`, `rolled-back` and a hold still come first.
- [ ] **Step 2:** fails. **Step 3:** after the hold line and before the pending line: `const stale = j.lastGoodCheck && now - Date.parse(j.lastGoodCheck) > 24 * 3600e3;` and the two rows; the date text is the one the "no update check since" row builds, lifted into a small local function used by both. **Step 4:** passes. **Step 5:** commit: `feat(console): the Updates row says when it cannot update (C2)`.

### Task 3: the missed-run alert, and the pop-up check (C2, C13)

**Spec:** section 5, C2 last bullet, and C13. **Files:** Modify `src/missed-run.js` (`start` 74), `src/readiness.js` (`checkToastChannel` 230-305, the catch fallback near 1082). Tests: `spike/verify-missed-run.js`, `spike/verify-readiness.js`.

- [ ] **Step 1: change the tests that pin the old behaviour:** `verify-missed-run.js` M4 and M5: their `send` returns nothing; make it return `{ delivered: ['email'], failed: [] }`. `verify-readiness.js` 703, "a machine with a broken toast channel is NOT ready", becomes `a machine with a broken toast channel is still ready (C13)` with `isReady` true.
- [ ] **Step 2: failing tests:** `send` resolves `{ delivered: ['toast'], failed: ['email'] }` with email set up: the slot is not in the memo and the next tick sends again; the same with email **not** set up: told; `{ delivered: ['email'] }`: told. Each return of the toast row (ok, no app id, timed out, no shortcut, fallback) and the fallback for a throw has `gates: false`; its state and words are unchanged.
- [ ] **Step 3: build.** `start({ …, emailOn = () => require('./notify/email').isConfigured() })`; mark told when `!emailOn() || (r && r.delivered || []).includes('email')`, else log `[missed-run] email not sent, trying again`. The toast row: `gates: false` on each return. **Step 4:** `npm test -- verify-missed-run` and `verify-readiness` pass. **Step 5:** commit: `fix(console): a missed run stays untold until its email goes; the pop-up check never locks Home (C2, C13)`.

### Lane done

`verify-update`, `verify-readiness`, `verify-missed-run`, `verify-syntax`. Report the commits, `lastGoodCheck` as built, results.
