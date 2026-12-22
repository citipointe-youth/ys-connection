# January round, lane con-d: Home tells the truth, on screen (C1 client, C3 lines, C5 words)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** Home, the Sync page and Needs you show one Friday answer, checks as checks, and an email account that cannot send.

**Architecture:** The page draws `s.friday`, `s.fridays` and `s.mail` from `/api/status` and stops working the answer out from `jobHistory`.

**Tech Stack:** Node (no build step, no new packages), plain `spike/verify-*.js` test scripts; browser tests in `spike/drive-console.js` and `spike/phone-checks/`

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\con-d`, branch `jan/con-d`. **Builder:** Sonnet, high. **Reviewer:** Sonnet, deep (the screen everyone reads). **Runs beside:** con-a, con-b, con-c. Merges last; only its pictures wait for con-a.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read the repo's `CLAUDE.md` and the nested `CLAUDE.md` of each folder you edit. Files are LF only. No personal data in a log, an email or a fixture.
- Run tests with `npm test -- <part of the file name>`; every script here sets a temporary `LOCALAPPDATA` before its first require. Finish with `npm test -- verify-syntax`.
- You are the only builder in `gui/public/phone-sync.js`, `gui/public/copy.js`, `gui/public/render.js`, `gui/public/console.js`, `gui/public/console.css`, `spike/drive-console.js` and `spike/phone-checks/`. Lane con-e owns `gui/public/health.js`.
- Lane con-a builds the server half beside you. Work to this contract and feed it from canned statuses; do not wait and do not edit `gui/server.js`:
```js
friday: { at: ISO, outcome: 'done' | 'issues' | 'failed', old: boolean, noResult?: true } | null
fridays: [{ at: ISO, outcome: 'done' | 'issues' | 'failed' | 'check' }]   // newest first, at most 4
mail: { ok: boolean, at: ISO, code: 'auth' | 'sender' | 'other' | null, since: ISO | null } | null
```
- Every word on screen comes from `copy.js`. Pictures to match: `C:\dev\review-2026-12-22\proto\console\c1*`, `c3-*`, `c5-*`.
- Copy, exact:

| Where | Words |
|---|---|
| verdict, failed | `No. Last Friday's sync didn't go through.` (today's) |
| verdict, issues | `It ran, with problems.` (amber) |
| verdict, no recent Friday | `No Friday sync since Fri 27 Nov.` |
| history, check | `Check only` |
| card line | `Last Friday: failed Fri, 18 Dec, 9:14 pm.` |
| mail `auth` | `Alert emails failing since Sun 20 Dec: Gmail refused the email password.` [Set] |
| mail `sender` | `Alert emails failing since Sun 20 Dec: Gmail won't send from the “Alerts sent from” address.` [Open] |
| mail `other` | `Alert emails failing since Sun 20 Dec: this PC can't reach Gmail.` [Open] |

## Review Focus

- Status with no `friday` (a PC that has never run): "never on this PC", no crash, no "No Friday sync since Invalid Date".
- A check running right now, and one just finished, over a failed Friday (Task 1).
- An old Friday that also failed: failed wins (Task 1).
- `mail.since` null, or a code the page does not know (Task 2).
- 390 px: the longest mail line wraps inside the row and the button stays on the right (Task 2).

---

### Task 1: the verdict, the pill, the card line and the rows (C1)

**Spec:** section 5, C1. **Files:** Modify `gui/public/phone-sync.js` (`verdict` 154, `side` 165, `render` 228-310), `gui/public/copy.js` (`screen.verdict` 39, `sync.historyPill` 114, `laterNoResult` 117 goes), `gui/public/render.js` (`renderHistory` 322), `gui/public/console.js` (`renderHistory` 725), `gui/public/console.css` (one `.st-warn` line beside 1427). Tests: `spike/drive-console.js`, `spike/phone-checks/sync.js`, `verify-render.js`, `verify-copy.js`, `verify-console.js`, `spike/drive-job-switch.js`.

- [ ] **Step 1: give the canned statuses the new keys.** These feed raw `jobHistory` / `exitCode` and expect Home to work the answer out; each now carries the `friday` / `fridays` that lane con-a's function would give: `drive-console.js` near 2560-2620 (verdict, Last 4 Fridays, SC-Q1, SC-Q2) and 2895-2960 (the pill table, H1, L2, B-7); `phone-checks/sync.js` near 80 and 495-525 (S8, S8b, S8c, S8d). `drive-job-switch.js` 48 has an empty history and should pass as it is. Keep `jobHistory` in them: the Sync page still draws from it. Two expectations change on purpose: S8b's "A later run has no result" is gone (the no-result run **is** the Friday answer: `Last Friday: failed …`, and the run line `No result: check the run log` stays), and a "nothing to do" run reads as done.
- [ ] **Step 2: failing tests** in `drive-console.js`, one table, at 390 and 1280:

| `friday` | extra | verdict, tone | pill |
|---|---|---|---|
| failed | `fridays` = check Sat, failed Fri | failed text, bad | `Last run failed` |
| failed + old | | failed text | `Last run failed` |
| issues | needs 2 | `It ran, with problems.`, warn | `Last run had warnings` |
| done + old | | `No Friday sync since Fri 27 Nov.`, bad | `Ready`; with the schedule off, today's Off word |
| done | needs 2 | today's "needs you" words | `Ready` |
| done | | today's words | `Ready` |
| null | | today's "none" words | as today |
| failed | `running: true` | running | running |

  Rows for the first line: `Sat, 19 Dec, 10:05 am` / `Check only` (neutral) above `Fri, 18 Dec, 9:14 pm` / `Failed`. `verify-render.js`: `renderHistory([{ code: 0, check: true, … }])` gives `text: 'Check only'`, `tone: 'neutral'`, `check: true`; a check that failed says `Check only` too, with its exit words in the note line. Sync page: that row's pill reads `Check only`.
- [ ] **Step 3: build.** In `render`: drop `hist`, `last`, `fresh`, `later`, `own`, `latest`. Use `var F = s.friday || null, failed = !!F && F.outcome === 'failed', old = !failed && !!F && F.old, warned = !failed && !old && !!F && F.outcome === 'issues', noResult = !!(F && F.noResult);`. Pill order: running, needs setup, failed, warnings, off, ready. `verdict` takes one key in this order: running, needs setup, failed, old, issues, needs you, done, none. `side` draws `s.fridays`, its `outcome` turned into the pill words of `sync.historyPill`, which gains `check: 'Check only'`. `renderHistory` returns a `note` for a check (the exit words when its code is not 0): `console.js` 725-745 draws the note line only for a noop or a tone that is not neutral, so it must also draw it for `e.check` with a note. `ui.dry` is hidden when not set up, failed or no result; `ui.log` shows when failed or warned. The day words (`Fri 27 Nov`) come from one small function in this file, in the same time zone as `C.formatWhen`, commas removed; Task 2 uses it too. Delete `laterNoResult` and its key in `verify-copy.js` 110.
- [ ] **Step 4:** `npm test -- drive-console`, `verify-render`, `verify-copy`, `verify-console`, `drive-job-switch` pass. **Step 5:** commit: `feat(console): Home shows one Friday answer, and checks as checks (C1)`.

### Task 2: alert email that cannot send (C3 lines)

**Spec:** section 5, C3, third bullet. **Files:** Modify `gui/public/phone-sync.js` (`attentionLines` 100, `TARGETS` 192), `gui/public/copy.js` (`location.attention`). Tests: `spike/drive-console.js`, `verify-copy.js`.

- [ ] **Step 1: failing tests:** for each code the exact line, severity word `Fix now`, and its button; tapping lands: `auth` and `other` on Setup with the row `data-check-id="cred-smtp"` focused, `sender` on Sync settings with `#cfg-notifyFrom` focused, at 390 and 1280. `ok: true`, `null`, and an unknown code: no line. `since: null`: the day comes from `at`. The verdict then counts it as one thing that needs you.
- [ ] **Step 2:** fails. **Step 3:** one `put(…, 'now', …)` before the `checks` loop, words in `COPY.location.attention.mail = { auth, sender, other }` (each a function of the day). Targets: `{ section: 'setup', check: 'cred-smtp' }`, `{ section: 'config', focus: 'cfg-notifyFrom' }`. **Step 4:** passes. **Step 5:** commit: `feat(console): Home says when alert emails are failing (C3)`.

### Task 3: lifegroup settings say what they are (C5), pictures, docs

**Spec:** section 5, C5 console half. **Files:** Modify `gui/public/render.js` (`CONFIG_FIELDS` 428-431), `docs/areas/config-site.md`. Test: `verify-config-ui.js` (130-164).

- [ ] **Step 1: failing test:** the two fields' `label` and `help` equal, keys unchanged:
  `groupCategories`: `Youth and location filters`; `The demographic and location ticked on the groups report, one per line, such as Youth and Brisbane. ` + `EXACT`.
  `lifegroups`: `Lifegroup categories`; `The Elvanto categories your lifegroups are in, one per line, not group names. ` + `EXACT`.
- [ ] **Step 2:** fails; build; passes. `grep -rn "One group per line\|one group per line" gui docs SETUP.md` finds nothing in `gui`.
- [ ] **Step 3: pictures.** `spike/shoot-console.js` runs the real server on a made-up `state.json`, so it needs con-a's half and no change of its own (every state you need is there). Once con-a is in `feat/jan-round`, merge that branch into yours; if it is not there yet, commit, report, and take the pictures when told. Its clock is Tue 9 Feb 2027, so the dates differ from the spec's. Run `node spike/shoot-console.js C:/dev/review-2026-12-22/shots/con-d` and look at each against its approved picture.
- [ ] **Step 4:** commit: `feat(console): lifegroup settings say what they are (C5)`.

### Lane done

The scripts named above and `verify-syntax`. Report commits, results, the picture folder, and any place the page needed something the contract does not give.
