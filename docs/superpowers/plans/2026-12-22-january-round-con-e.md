# January round, lane con-e: prove each day that alert email works (C3 server), small Health words (C3, C23)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** A refused email password is found within a day, without sending a mail.

**Architecture:** `verifyLogin` records its result; a second function decides once a minute whether a login is due. `state.mail` is the only memory.

**Tech Stack:** Node (no build step, no new packages), plain `spike/verify-*.js` test scripts

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\con-e`, branch `jan/con-e`. **Builder:** Sonnet, high. **Reviewer:** Sonnet, standard. **Runs beside:** con-d, con-f. **Starts after con-a, con-b and con-c are merged**, from `feat/jan-round` (it shares `gui/server.js`, `verify-server.js` and `verify-health.js` with con-a).

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read the repo's `CLAUDE.md` and the nested `CLAUDE.md` of each folder you edit. Files are LF only. No personal data in a log, an email or a fixture.
- Run tests with `npm test -- <part of the file name>`; every script here sets a temporary `LOCALAPPDATA` before its first require. Finish with `npm test -- verify-syntax`.
- No test may open a real connection: use the stub transport and the `notify.liveSmtp = () => true` seam already in `spike/verify-notify.js` sections 5 and 6 (stub modes `535`, `553`, `ok`, `other`).
- You own `src/notify/email.js`, `gui/public/health.js` and the `server.listen` callback of `gui/server.js` (near 1540). `statusPayload` in the same file is con-a's, already merged; leave it. No block comments in that callback: `verify-server` strips them.

## Review Focus

- Two minute ticks while a slow login is still open: one login, not two (Task 1).
- A real send during the hour between two automatic tries (Task 1).
- A stored `sender` failure followed by a blip: it must not turn into `other` and then clear itself (Task 1).
- A PC that is not live, or has no email password: no login ever (Task 1).
- The clock moved back, so `state.mail.at` is in the future: no login storm (Task 1).

---

### Task 1: record the login, and log in once a day (C3)

**Spec:** section 5, C3, first two bullets and "Done when". **Files:** Modify `src/notify/email.js` (`verifyLogin` 228, exports 233), `gui/server.js` (`fyiRoundUp` lines near 1540), `docs/areas/interact.md` or the area doc that describes `state.mail` (`grep -ln "state.mail" docs/areas/*.md`). Test: `spike/verify-notify.js`.

**Interfaces – Produces:** `verifyLogin()` returns what it returns today and records. `email.dailyLogin(now = Date.now()) -> Promise<void>`: call every minute.

- [ ] **Step 1: failing tests** (temporary data folder, stub counters `sends` and `verifies`):
  - Verify: `535` stores `{ ok: false, code: 'auth' }`; then `ok` clears it. Stored `sender`, then `ok`: still `ok: false, code: 'sender'`, `since` equal, `at` newer. Stored `sender`, then `other`: still `sender`. Stored `sender`, then `535`: `auth`. `skipped` records nothing.
  - daily, with a stepped clock: `at` missing: one login. `at` 23 h old: none; 24 h 1 min: one. Two calls together: one. Stored good, then `other`: nothing recorded and no second try within the hour; one hour later `other` again: recorded with `since`; one hour later `other`: tried again; then `ok`: cleared. `535` is recorded the first time. Email not set up, or `liveSmtp` false: no login. No stored password (`auth.read` throws): nothing recorded, so Home never says "can't reach Gmail" on a PC that has no password. `at` one day ahead of the clock: no login. `sends` is 0 throughout.
- [ ] **Step 2:** `npm test -- verify-notify` fails. **Step 3: build.** One private `login()` with today's body; one private `record(r)`: null records good unless the stored failure is `sender`, which is recorded again as `sender` (that keeps `since` and moves `at`); `other` over a stored `sender` does the same; everything else records its code. `verifyLogin` = `login` then `record`. `dailyLogin` returns at once unless `isConfigured()` and `module.exports.liveSmtp()`. `login()` also says when the password could not be read (`auth.read` threw): then nothing is recorded, the next automatic try is an hour later, and `verifyLogin` still returns `other` as today. Module variables `retryAt` and `busy`; due when `retryAt ? now >= retryAt : !at || now - at > 24 h || (stored code is 'other' && now - at >= 1 h)`; an `other` while nothing bad is stored and `retryAt` is unset sets `retryAt = now + 1 h` and records nothing; any other result clears `retryAt` and records.
  In the server, beside `fyiRoundUp`: `const mailLogin = () => { if (!machine.liveElsewhere()) require('../src/notify/email').dailyLogin().catch(() => {}); };` and call it in the same one-minute timer.
- [ ] **Step 4:** `npm test -- verify-notify`, `verify-credentials`, `verify-server` pass. **Step 5:** commit: `feat(console): a daily login proves alert email works (C3)`.

### Task 2: Health's installer rows, and the script path (C3, C23)

**Files:** Modify `gui/public/health.js` (`drawNet`, the `preflight` rows near 127), `src/notify/email.js` (`_describeError`). Tests: `spike/drive-setup-move.js` (HPU1, near 2066), `spike/verify-notify.js`.

- [ ] **Step 1: failing tests:** the Gmail and GitHub rows have the detail `Checked when this PC was set up.`; the email text for a missing password contains `scripts\set-credential.ps1` with its backslash (today it reads `scriptsset-credential.ps1`).
- [ ] **Step 2:** build: the detail as the fourth argument of `row` in the `preflight` loop: every row there is an installer check, so all of them get it; escape the backslash. **Step 3:** passes. **Step 4:** commit: `fix(console): installer checks say when they ran; the script path reads right (C3, C23)`.

### Lane done

The scripts above and `verify-syntax`. Report commits and results.
