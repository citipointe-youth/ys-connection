# January round, lane con-a: the truth about Friday, on the server (C1 server, C4, C2 to YS)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** A check never reads as a sync, a half-empty file is never uploaded by the schedule, and YS hears when updates are stuck.

**Architecture:** Two pure functions beside the ones that exist: `fridays` next to `healthRun` in `src/ys-link.js`, and `halfEmpty` next to `recordSuccess` in `src/state.js`. The runners and the server only call them.

**Tech Stack:** Node (no build step, no new packages), plain `spike/verify-*.js` test scripts

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\con-a`, branch `jan/con-a`. **Builder:** Opus, medium. **Reviewer:** Opus, deep (the weekly write path). **Runs beside:** con-b, con-c, con-d.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read the repo's `CLAUDE.md` and the nested `CLAUDE.md` of each folder you edit. Files are LF only. No personal data in a log, an email or a fixture.
- Run tests with `npm test -- <part of the file name>`; every script here sets a temporary `LOCALAPPDATA` before its first require. Finish with `npm test -- verify-syntax`.
- `src/run.js` and `src/run-digest.js` are never required or run by you. Tests read their source text or run them as a child under `spike/mock-preload.js`, the way `verify-orchestration.js`, `verify-narrow-gate.js` and `verify-parallel-orchestration.js` already do. Extend those; do not invent a second way.
- You own `src/run.js`, `src/run-digest.js`, `src/state.js`, `src/elvanto.js`, `src/ys-link.js`, `src/health.js`, `gui/run-supervisor.js` and `statusPayload` in `gui/server.js`. Lane con-e starts after you are merged and edits the `server.listen` callback of `gui/server.js`; leave that alone. Do not touch `gui/public/`.

## Review Focus

- The counter now sees one record where a quoted answer spans lines, so stored counts from old runs do not exist: a missing count must never refuse (Task 1).
- A custom run after a normal one keeps the old baseline (Task 1).
- A check that crashes, is stopped or hits the watchdog is still a check (Task 2).
- The server's own finished run and its history row for the same run must not both be counted (Task 3).
- An off PC switched on after a week does not tell YS that updates failed (Task 4).

---

### Task 1: refuse half-empty files (C4)

**Spec:** section 5, C4. **Files:** Modify `src/elvanto.js` (`assertValidCsvAndCountRows`, 147, and the comment above it), `src/state.js` (`recordSuccess`, 281; exports 655), `src/run.js` (`onReportDone` 656, the 0-row block 741-746, `recordSuccess` call 938), `src/run-digest.js` (`onReportDone` 187, `refuseEmpty` 233, its call at 256), `docs/areas/jobs-digest.md`. Tests: `verify-elvanto.js`, `verify-state-history.js`, `verify-orchestration.js`, `verify-narrow-gate.js`, `verify-parallel-orchestration.js`.

**Interfaces – Produces:**
- `state.recordSuccess(state, key, { weekKey, counts, issueCount, rowCount })`: `rowCount` is stored when it is a finite number, else the old entry's `rowCount` is kept.
- `state.halfEmpty(state, key, rowCount) -> number | null`: the stored count when `rowCount * 2 < stored`, else null. No stored count: null.

- [ ] **Step 1: failing tests**
  - elvanto: `a quoted answer over two lines counts once`: header, one row with `"line one\nline two"`, one plain row, one blank row: 2.
  - state: `halfEmpty({ files: { groups: { rowCount: 300 } } }, 'groups', 149) === 300`; `150` gives null; no stored count gives null; `recordSuccess` without a `rowCount` keeps 300; the number survives `save` then `load`.
  - orchestration (child run with mocks, stored groups count 300): scheduled with 149 rows exits 1, never logs in to YS, and the log has `groups export has 149 rows, last good was 300 - not uploaded`; the next scheduled try exports groups again (not reused); 150 uploads; `ELVANTO_SYNC_TRIGGER=manual` with 149 uploads and stores 149; a custom manual run uploads and leaves 300.
  - digest, by the pattern those scripts already use for `refuseEmpty`: the scheduled groups upload is refused at 149, the from-disk button is not.
- [ ] **Step 2:** `npm test -- verify-elvanto`, `verify-state-history`, `verify-orchestration` fail on these checks only.
- [ ] **Step 3: build.**
  - Count: keep the empty-file and header checks, then `parseCsv(raw)` from `./flows` (it requires only `./terms`), rows with any non-blank cell, less the header.
  - `run.js`: after the 0-row block, when `TRIGGER` is the scheduled one: `const short = pending.map((f) => { const rows = exports_.find((e) => e.key === f.key)?.rowCount, last = state.halfEmpty(s, f.key, rows); return last && { key: f.key, rows, last }; }).filter(Boolean);`. If any, throw the same `SyncError(CATEGORY.EXPORT_INVALID, …)` with `context: { step: 'half-empty', keys }` and, joined by ` and ` for two files, `` `${key} export has ${rows} rows, last good was ${last} - not uploaded` ``.
  - `onReportDone` in both runners: also return (not resumable) when `state.halfEmpty(state.load(), key, result.rowCount)`.
  - `refuseEmpty(files, { half = false } = {})` in `run-digest.js`: with `half`, the same message and step from the same `state.halfEmpty`. `uploadGroups` passes `half: TRIGGER === 'scheduled'`; `uploadFromDisk` passes nothing.
  - Call at 938: `rowCount: CUSTOM_TAG ? undefined : <this file's rowCount from exports_>`.
- [ ] **Step 4:** `npm test -- <name>` for `verify-elvanto`, `verify-state-history`, `verify-orchestration`, `verify-narrow-gate`, `verify-parallel-orchestration` and `verify-flows` passes. **Step 5:** in `docs/areas/jobs-digest.md`: the half rule, that a run by hand goes past it and sets the new count. **Step 6:** commit: `feat(sync): the schedule refuses a half-empty file (C4)`.

### Task 2: a check is recorded as a check (C1)

**Spec:** section 5, C1, first bullet. **Files:** Modify `src/run.js` (constant beside `CUSTOM_TAG` 108; `recordRun` 153), `src/state.js` (`recordRunResult` 454), `gui/run-supervisor.js` (`run` 32, `startRun` 108, `snapshot` 366). Tests: `verify-state-history.js`, `verify-run-supervisor.js`, `verify-orchestration.js`.

**Interfaces – Produces:** history entries may have `check: true`; `runSupervisor.snapshot().check` is `true` for a tracked run that does not upload, else `false`.

- [ ] **Step 1: failing tests:** `recordRunResult(s, { code: 0, check: true })` stores `check: true`, and without it the key is absent; a dry child run writes `check: true`, a dry child run that throws in export does too, an uploading one does not; `snapshot().check` is true after `startRun({ upload: false })` and false after `startRun({})` and after another job starts.
- [ ] **Step 2:** fail. **Step 3:** `const CHECK_ONLY = (() => { try { return !runSettings.willUpload(runSettings.load()); } catch { return false; } })();` passed once, inside `recordRun`, so the watchdog, signal and crash paths carry it. Supervisor: set `run.check` where `run.job` is set, in `startRun` and in the other jobs' start (227: `false`). **Step 4:** pass. **Step 5:** commit: `feat(sync): a check is recorded as a check (C1)`.

### Task 3: one Friday answer for Home, Health and YS (C1)

**Spec:** section 5, C1. **Files:** Modify `src/ys-link.js` (`healthRun` 753, exports near 2455), `src/health.js` (`words` and `jobs` 145-160), `gui/server.js` (`statusPayload`, near 544), `docs/areas/ys-link.md`. Tests: `verify-ys-link-health.js`, `verify-health.js`, `verify-server.js`.

**Interfaces – Produces (lane con-d builds on exactly this):** `/api/status` gains
```js
friday: { at: ISO, outcome: 'done' | 'issues' | 'failed', old: boolean, noResult?: true } | null
fridays: [{ at: ISO, outcome: 'done' | 'issues' | 'failed' | 'check' }]   // newest first, at most 4
mail: { ok, at, code, since } | null                                      // state.json mail as stored
```
from `ysLinkModule.fridays({ runs, tracked, tz, now })`, where `tracked` is `runSupervisor.snapshot()`.

- [ ] **Step 1: failing tests** in `verify-ys-link-health.js` (its `H` and `run` helpers), all on site time:
  - failed Friday 9:14 pm then a passing check on Saturday: `friday.outcome === 'failed'`, `fridays` is `[check Sat, failed Fri]`.
  - failed 9:10 then done 9:20 the same week: `done`, one row. Exit 2: `issues`. Exit 3 is never the answer.
  - `old`: a run exactly 7 days 4 h ago is false; one minute more is true.
  - two checks in one week: only the newest is a row. Six weeks of runs: four rows, newest first.
  - tracked: a finished weekly run newer than the newest weekly row, exit code null: `failed` with `noResult: true` and `at` = its `finishedAt`; the same with `check: true` changes nothing; the same with `job: 'digest'` changes nothing; when history already has a weekly row (code not 3) at or after its `startedAt` the tracked run is ignored (the run writes its row a moment **before** `finishedAt`, so `finishedAt` never matches). A manual run on a Saturday that finished with its own row: one row in `fridays`, not two.
  - `healthRun` skips `check` rows (this also corrects what YS is told). No runs: `friday: null`, `fridays: []`.
  - health: the weekly row of `jobs()` after a failed Friday and a check says `failed`; exit 2 still says `failed` (never `finished`), a noop alone still says `did nothing (not needed)`. `finished` and `did nothing (not needed)` stay for the cases that have them today.
  - server: `/api/status` has the three keys. No history: `null`, `[]`, `null`.
- [ ] **Step 2:** fail. **Step 3: build.** `healthRun`: add `&& h.check !== true` to its filter. `fridays`: put the tracked run in front of `runs` as `{ at: finishedAt, code: exitCode, job: 'weekly', weekKey: state.syncWeekKey(new Date(finishedAt)) }` under the rules above, take `healthRun(runs, 'weekly', tz, true)` for `friday`, and group by `weekKey` (a row without one uses the site day of `at`) for `fridays`, each group answered by `healthRun` over that group. `src/health.js jobs()`: `healthRun` only **picks** the run for each job; find that history entry by its `at` and pass it to `words`, which does not change (`healthRun`'s own `done` for exit 2 must not reach this row: exit 2 is never shown as success); the site's time zone comes from the merged settings, as `healthNow`'s caller passes `site.timeZone`.
- [ ] **Step 4:** `npm test -- verify-ys-link-health`, `verify-health`, `verify-server` pass. **Step 5:** `docs/areas/ys-link.md`: checks are skipped. **Step 6:** commit: `feat(console): one Friday answer for Home, Health and YS (C1)`.

### Task 4: YS hears when updates are stuck (C2, "To YS" and Health)

**Spec:** section 5, C2, "To YS" and "Health". **Files:** Modify `src/ys-link.js` (`healthNow`, `update:` near 780). Tests: `verify-ys-link-health.js`, `verify-health.js`.

**Consumes:** `lastGoodCheck` (ISO) in `update-state.json`, written by lane con-c.

- [ ] **Step 1: failing tests** (journal helper `J`): `lastGoodCheck` 24 h 1 min old gives `{ ok: false, at: lastGoodCheck, code: null }`; the same on a second call 1 h later gives an equal `at`; exactly 24 h is ok; `target` with `pendingSince` 72 h 1 min old gives `at: pendingSince`; `failedAt` still wins over both; no `lastGoodCheck` judges nothing from it; both ignored while uptime is under 2 h. In `verify-health.js`: `FIX.Updates` is `Tell whoever looks after the console. Updates start again once the hold or fault is cleared.` (already the text; this pins it).
- [ ] **Step 2:** fail. **Step 3:** `healthNow({ state, root, tz, now = Date.now(), uptime = process.uptime() } = {})`; after the `failedAt` rule and when `uptime >= 7200`: `lastGoodCheck` first, then `target && pendingSince`. **Step 4:** pass. **Step 5:** commit: `feat(link): tell YS when updates are stuck (C2)`.

### Lane done

`npm test -- verify-syntax`, then each script named above once more, one at a time. Report: the commits, the status contract as built, results, and anything the next lane must know.
