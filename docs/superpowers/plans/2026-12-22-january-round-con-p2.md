# January round, lane con-p2: a damaged settings file, a full disk, and form answers left on the PC (C10 server, C14)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** The console and its jobs survive a damaged settings file, and the audit's downloaded form answers are gone however a run ends.

**Architecture:** One fallback inside `readConfig`, so the console and every scheduled run get it. One synchronous delete function in its own small file, called from every way a run can end.

**Tech Stack:** Node (no build step, no new packages), plain `spike/verify-*.js` test scripts

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\con-p2`, branch `jan/con-p2`. **Builder:** Opus, medium. **Reviewer:** Opus, deep (personal data). **Runs beside:** con-p1, con-p3.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read the repo's `CLAUDE.md` and the nested `CLAUDE.md` of each folder you edit. Files are LF only. No personal data in a log, an email or a fixture.
- Run tests with `npm test -- <part of the file name>`; every script here sets a temporary `LOCALAPPDATA` before its first require. Finish with `npm test -- verify-syntax`.
- You own `src/config-store.js`, `src/run.js`, `gui/run-supervisor.js`, `gui/server.js`, `spike/verify-server.js` and `spike/mock-preload.js`. That includes one line for lane con-p3 (Task 1, `PASSIVE_INTERACT`).
- `src/run.js` is never required. Its wiring is tested by reading its source, or in a child with `spike/mock-preload.js`, as `spike/verify-orchestration.js` does.

## Review Focus

- The main file is damaged and the copy is damaged too: today's error, never placeholders passed off as settings (Task 1).
- The main file parses but holds an unknown key: still refused, the copy is not used (Task 1).
- The copy cannot be written (disk full): the save still says it worked (Task 1).
- A file of an earlier run, or an end-of-year file, in the same folder: kept (Task 2).
- The run dies before the download folder is known: no delete, no throw (Task 2).

---

### Task 1: the last good copy of the settings (C10 server half)

**Spec:** section 7, C10. **Files:** Modify `src/config-store.js` (`readConfig` 218-303, `save` 329-372, exports), `gui/server.js` (`--log` stream 34-42, `server.listen` callback near 1518, `statusPayload` near 499, `PASSIVE_INTERACT` line 118), `src/handover.js` (`NOT_CARRIED` 29), `docs/areas/config-site.md`. Tests: `spike/verify-config-store.js`, `spike/verify-server.js`.

**Interfaces – Produces:** `load()` may carry `fromBackup: true` beside `exists: true, ok: true`; `keepCopy(): void`, exported, never throws; `/api/status` has `settingsFromBackup: boolean` (**lane con-p3 reads exactly this name**).

- [ ] **Step 1: failing tests** in `verify-config-store.js` (temporary folder):
  - `save(good)` leaves `config.json.bak` with the same text as `config.json`.
  - With a good copy, a main file that is empty, `{"ysUrl": "ht`, `null` or `[]`: `load()` gives `exists: true, ok: true, errors: [], fromBackup: true` and the copy's values. The next `save` then writes both, and `load()` has no `fromBackup`.
  - No copy, or a copy that is damaged or fails validation: today's error for each of the four, word for word.
  - Main file with an unknown key, good copy: `ok: false`, the same error as today. Main file missing, good copy: `exists: false`, `errors: ['no config file']`.
  - `config.json.bak` is a folder (so the copy cannot be written): `save` gives `{ ok: true, errors: [] }` and the main file is new.
  - `keepCopy()`: main good and no copy: makes one; a copy there already: not touched; main damaged or refused: makes nothing.
  In `verify-server.js`: `/api/status` has `settingsFromBackup: false`; `GET /api/interact/sent-log` does not change `lastInteractUse` (Home will read it while it is open, lane con-p3); a source check that the `--log` stream has an `error` listener.
- [ ] **Step 2:** both fail. **Step 3: build.** The damaged branches (not JSON, which includes blank, and not an object) return `fromCopy() || <today's result>`. `fromCopy()` reads the copy, parses, takes it through the same migrate, validate and `pick` steps the main file gets, and returns null unless there are no errors: move those steps into one function used by both, do not repeat them. The unreadable-file branch (locked) stays as it is. In `save`, after the rename, a second `try` writes the same text to `${CONFIG_PATH}.bak.tmp`, renames it, and swallows a failure. `keepCopy()` is called once in the `server.listen` callback. The stream: `out.on('error', () => {})`. `PASSIVE_INTERACT = new Set(['session', 'sent-log'])`. `NOT_CARRIED` gains `'config.json.bak'`: a copy of `config.json`, stays behind for the same reason.
- [ ] **Step 4:** `npm test -- verify-config`, `verify-server`, `verify-backup`, `verify-handover`, `verify-setup-move` pass; a test that lists the files of the data folder gains the copy. **Step 5:** `config-site.md`: the copy, when it is used, and that a missing file still means "not set up". **Step 6:** commit: `feat(console): the last good settings are used when the file is damaged (C10)`.

### Task 2: the audit's files are deleted however the run ends (C14)

**Spec:** section 7, C14. **Files:** Create `src/audit-files.js`. Modify `src/run.js` (`main`'s `finally` near 370, the delete after the push near 780-790, the watchdog near 1226-1265, the crash handler near 1286), `gui/run-supervisor.js` (`startRun`'s `close` handler), `CLAUDE.md` (the "Downloads go to" rule, 68-70), `docs/areas/ys-link.md`. Tests: create `spike/verify-audit-files.js`; `spike/verify-orchestration.js` with `spike/mock-preload.js`; `spike/verify-run-supervisor.js`.

**Interfaces – Produces:** `deleteAuditFiles(dir: string | null, sinceMs: number) -> { deleted: number, failed: number }`, synchronous, never throws.

- [ ] **Step 1: failing tests** in the new script (temporary folder, `utimesSync` to set ages): one file for each prefix in `config.js`'s `auditExports`, changed after `sinceMs`: all gone, `deleted` 5. An `Audit-EOY-` file, a Friday export, a sub-folder and an `Audit-Connect-` file changed before `sinceMs`: all kept. `dir` null or missing: `{ deleted: 0, failed: 0 }`. A stubbed `unlinkSync` that throws once: `failed` 1, the rest gone.
  Source check on `run.js`: the function is called in `main`'s `finally`, in the watchdog before `process.exit`, and in the crash handler before `process.exit`.
  In `verify-orchestration.js`, extend its failure cases: a failure in export, in the YS login and in the upload each leave no file with the five prefixes in the run's folder. The mock needs two new scenarios: the YS login fails, and an export fails after an audit file is on disk; `partial` with `configExtra: LINK, appRev: 16` covers the upload.
  In `verify-run-supervisor.js`: a weekly run ended by the Stop button leaves none of the five; one that ends by itself is not touched from here (a refused second run must not delete the first one's files).
- [ ] **Step 2:** fails. **Step 3: build.** Prefixes come from `auditExports`; a file counts when its name starts with one of them and `mtimeMs >= sinceMs`. In `run.js` add `const startedMs = Date.now()` beside `runDownloadDir` (line 43) and one helper that calls the function and, only when `failed > 0`, logs `audit files: ${failed} could not be deleted`. Call it in `main`'s `finally` and the crash handler next to `state.releaseLock()`; in the watchdog call it twice, next to `state.releaseLock()` and again after `killTrackedBrowsers()`, because until then a browser may still be writing one. The per-path delete near 788 goes: the same files are in the run's folder and the `finally` covers it. If a test pins that line, move the pin to the new call and say so.
  The Stop button ends the child with `taskkill /T /F`, so no code of `run.js` runs. In `startRun`'s `close` handler, before `finishRun` (it clears `run.stopping`): when `run.stopping`, call `deleteAuditFiles(config.archiveDir('ys-connection'), Date.parse(run.startedAt))`.
- [ ] **Step 4:** `npm test -- verify-audit-files`, `verify-orchestration`, `verify-run-supervisor`, `verify-narrow-gate`, `verify-parallel-orchestration` pass. **Step 5:** `CLAUDE.md`: name the exception beside the weekly clean-up and the uninstall: "the Connection Audit's own files, deleted when the run ends, however it ends (`src/audit-files.js`)"; one line in `ys-link.md`. **Step 6:** commit: `fix(privacy): form answers never stay on the PC after a run (C14)`.

### Lane done

The scripts above and `npm test -- verify-syntax`. Report commits and results.
