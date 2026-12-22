# January round, lane con-p3: settle an unclear save on Home; the damaged-settings line (C12, C10 Home line)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** An unclear save can be answered where it is shown, on Home and in New youth while that is read-only.

**Architecture:** Home reads the log only while the count is over 0 and draws it with `IxLogic.unclearRows`; the buttons post to the route Interact already uses.

**Tech Stack:** Node (no build step, no new packages), plain page scripts, plain `spike/verify-*.js` and `drive-*.js` test scripts

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\con-p3`, branch `jan/con-p3`. **Builder:** Sonnet, high. **Reviewer:** Sonnet, standard. **Runs beside:** con-p1, con-p2.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read the repo's `CLAUDE.md` and the nested `CLAUDE.md` of each folder you edit. Files are LF only. No personal data in a log, an email or a fixture.
- Run tests with `npm test -- <part of the file name>`; every script here sets a temporary `LOCALAPPDATA` before its first require. Finish with `npm test -- verify-syntax`.
- You own `gui/public/phone-sync.js`, `copy.js`, `interact.js`, `spike/drive-console.js`, and **line 118 only** of `gui/server.js`.
- Rows show no name: the log holds ids only. Never add one.
- The approved picture `C:\dev\review-2026-12-22\proto\console\c12-after.png` is right for the layout. Its button words are not: each save uses its own two answers.

## Review Focus

- A parent text: the "no" answer lets the text go out again, so both "after" lines are on the row (Task 1).
- The status poll redraws Home while a button is being pressed: the row does not jump back or post twice (Task 1).
- The answer fails (429, 500, no network): the row stays, the words say why, the buttons work again (Task 1).
- Every save button in New youth stays hidden while it is read-only (Task 2).
- An older server without `settingsFromBackup`: no line (Task 2).

---

### Task 1: the rows on Home (C12)

**Spec:** section 7, C12. **Files:** Modify `gui/public/phone-sync.js` (`attention` 136-153), `gui/public/copy.js` (339, 341), `gui/server.js:118`, `gui/public/console.css` (only if the row needs it). Tests: `spike/drive-console.js` (12d, near 2452 and 2617), `spike/verify-server.js`.

**Interfaces – Consumes:** `GET /api/interact/sent-log -> { entries, location, corrupt }`; `IxLogic.unclearRows(entries, [], { location, today })`; `POST /api/interact/sent-log/resolve { key, note: 'landed' | 'not-landed' }`.

- [ ] **Step 1: words.** `copy.js`: "1 save may not have reached Elvanto. Check that person in Elvanto." / "3 saves may not have reached Elvanto. Check those people in Elvanto.", and the per-screen line the same way. The three checks in `drive-console.js` that pin ", then tap Done." change on purpose.
- [ ] **Step 2: failing tests.** In `drive-console.js`, canned status and canned log:
  - `unclear: 0`: the log is never requested. `unclear: 1` with one student approve: a row "Approve the student form onto the student's profile · 18 Dec, 7:42pm", a link "Open in Elvanto" with the entry's `link`, two buttons "Form approved" and "Form still pending".
  - Press "Form approved": the post has the entry's `key` and `note: 'landed'`; the row goes at once and the status is read again. "Form still pending" posts `not-landed`.
  - A `complete` entry with role `parent`: the buttons are "Step 1 complete, text sent" and "Step 1 not complete, no text sent", and the row has both `label: after` lines.
  - The post answers 500: the row stays with the error text and the buttons are enabled.
  - Two status polls with the same count: one log read, and a row half way through an answer is not redrawn. The count changes: a new read.
  - The log read fails: the count line alone, as today.
  In `verify-server.js`: `GET /api/interact/sent-log` does not change `lastInteractUse` (a source check on `PASSIVE_INTERACT` if the value cannot be read).
- [ ] **Step 3:** `npm test -- drive-console` and `verify-server` fail. **Step 4: build.** `PASSIVE_INTERACT = new Set(['session', 'sent-log'])`. In `attention(s)`, after the count lines: a holder `div` that this function does not empty on every poll; read the log when the count is over 0 and differs from the count last read, or after an answer; empty the holder at 0. Each row: `el('div', 'ix-unclear-row')`, the text ``what + ' · ' + when``, the link, and two `btn btn-tint` buttons. The parent-text test uses the raw entry's `role` and `action` (a drawn row holds the display word). The rows sit together after the last count line, whichever screens the counts name. After a good answer remove the row and call `C.refresh()`.
- [ ] **Step 5:** `npm test -- drive-console` (it runs `spike/phone-checks` too) and `verify-server` pass. **Step 6:** commit: `feat(console): settle an unclear save on Home (C12)`.

### Task 2: both answers while read-only; the damaged-settings line (C12, C10)

**Files:** Modify `gui/public/interact.js` (2113 and 2186 only), `gui/public/phone-sync.js` (`attentionLines`), `gui/public/copy.js`, `docs/areas/interact.md`, `docs/areas/youth-intake.md` (only a line that says the buttons are hidden while read-only). Tests: `spike/drive-console.js`, `spike/phone-checks/intake.js`.

- [ ] **Step 1: failing tests:** with the "save" switch off, an unclear save in New youth shows both answers, in the family's box and in the panel, and the page has no button that saves to Elvanto (the check the file already uses for read-only). With the switch on, nothing changes. `settingsFromBackup: true` in the status gives a line of severity `later` with "The settings file was damaged. The last good copy is in use." and the action "Open", which opens Sync settings; `false` or missing gives none.
- [ ] **Step 2:** fails. **Step 3: build.** Remove the two `.filter(function () { return advSave; })` / `return !youthTool || advSave;` filters. Leave every other `advSave`. In `attentionLines`, `put(A.settingsDamaged, { section: 'config' }, 'later', 'Open')` when the field is true; `Is it working?` counts it as it counts the other lines.
- [ ] **Step 4:** `npm test -- drive-console`, `verify-ix`, `verify-phone-edit` pass. **Step 5:** commit: `feat(console): both answers while New youth is read-only; say when the settings copy is in use (C12, C10)`.
- [ ] **Step 6: pictures.** Add to `spike/shoot-console.js` only the states it lacks: the parent-text row on Home, and Home after an answer. Run it for `home` at 390 and 1280 into `C:/dev/review-2026-12-22/shots/con-p3`, open every picture, and compare with `c12-after.png` and `shots/console-before`. Commit the script: `test(shots): unclear saves on Home`.

### Lane done

The scripts above and `npm test -- verify-syntax`. Report commits, results, picture folder.
