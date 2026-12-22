# January round, lane ys-s1: screens that need no server change (Y8, Y17, Y11, Y14, Y6, Y15, Y29)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** Search finds folded names, the search box keeps its caret, a failed load says so, and the start-of-year list is complete.

**Architecture:** One folding helper inside the existing match helper; the rest are small edits in the functions named.

**Tech Stack:** One inline script in `public/index.html`, tested with vitest through `src/tests/helpers/extract-fn.ts`

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\ys-s1`, branch `jan/ys-s1`. **Builder:** Sonnet, high. **Reviewer:** Sonnet, deep (whole-app search and Home). **Runs beside:** ys-b, ys-c, ys-d, ys-e and any console lane. Starts after y42-shots and ys-a are merged.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read `docs/areas/spa-rules.md` before the first edit. You are the only builder in `public/index.html`. Run `node scripts/check-spa-syntax.js` after every edit of it.
- No contractions inside single-quoted JS strings; `esc()` every piece of data; no bigger buttons, one line per row; do not bump `ysc-vN` (the close lane does).
- Test files pull functions by name (`loadFns(NAMES, …)`): when a function starts to call a new helper, add the helper's name to the end of `PIN_FNS` in `src/tests/helpers/extract-fn.ts` (callers first), and every test that loads the function gets it. You are the only lane in that file.
- `src/tests/baseline-modules.spa.test.ts` compares the shape of Home, Bus and Setup exactly. If it goes red, regenerate with `UPDATE_BASELINE=1 npx vitest run src/tests/baseline-modules.spa.test.ts` only when the diff is a change you meant.
- Approved pictures: `C:\dev\review-2026-12-22\proto\ys`. Prototype code, for looks and words only: `git -C C:\Users\ThomasPC\wt\ys-proto diff 199e07ea -- public/index.html`.

## Review Focus

- A name with a curly apostrophe (`O’Brien`), typed with a straight one or none (Task 1).
- A query of only spaces or punctuation shows everyone, as an empty query does (Task 1).
- The caret when the search box is **not** focused: a redraw must not grab focus (Task 2).
- A failed read while a saved copy is on screen: the copy stays (Task 3).
- A location without quad logins, or with ID checks off (Task 5).

---

### Task 1: Y8 every name search folds

**Files:** Modify `public/index.html`; Test: create `src/tests/jan-search.spa.test.ts`; `src/tests/helpers/extract-fn.ts` (`'_matchesQuery', '_foldName'` at the end of `PIN_FNS`).

**Interfaces – Produces:** global `_foldName(s): string`, the client copy of `matchFold` in `src/services/link-rules.ts`: NFKD, accents stripped, lower case, all `'`, `’`, spaces, dots and hyphens removed. `_matchesQuery(name, q)` keeps its signature.

- [ ] **Step 1: failing tests**

```ts
const { _foldName, _matchesQuery } = loadFns(['_foldName', '_matchesQuery'], '', '{ _foldName, _matchesQuery }');
it.each([["Sam O'Brien", 'obrien'], ['Sam O’Brien', "o'brien"], ["Sam O'Brien", 'o brien'], ['Zoë Sample', 'zoe'], ['Mary Jane Dummyton', 'mary jane'], ['Mary-Jane Dummyton', 'maryjane d']])('%s is found by %s', (n, q) => expect(_matchesQuery(n, q)).toBe(true));
it('blank or punctuation shows all; a wrong word hides', () => {
  expect(_matchesQuery('Zoë Sample', '  ')).toBe(true); expect(_matchesQuery('Zoë Sample', "'")).toBe(true); expect(_matchesQuery('Zoë Sample', 'zoe x')).toBe(false);
});
it('the client folds as the server does', () => { for (const s of ["O'Brien", 'O’Brien', 'Zoë', 'Mary-Jane', 'St. John']) expect(_foldName(s)).toBe(matchFold(s)); });
```

  Then one behaviour test for each search that has its own filter code, driving the real function: Check-in (`_lkFilter`), the "I am" list and `_lkYouthFilter`, Connect's leader rows (`_csLeaderShows`), Connect's "Add Students" (`filterPicker`), the prayer picker (`_prayerFilterStudents`), the leader search on a student (`sdLeaderSearch`), the car leader ticks (`_busFilterChecks`): `obrien` shows Sam O'Brien and hides Zoë Sample.
- [ ] **Step 2:** `npx vitest run src/tests/jan-search.spa.test.ts` fails.
- [ ] **Step 3: build.** `_matchesQuery` folds the name once and each whitespace token of `q`; empty folded tokens are dropped. Every search below calls `_matchesQuery` on the text it matches today (`filterPicker` includes the grade: keep it) instead of its own `includes`: `_lkFilter` (14030), the "I am" list (14419), `_lkYouthFilter` (15007-15013), `_prayerFilterStudents` (7070), `filterPicker` (6490), `sdLeaderSearch` (7491), `_csLeaderShows` (6349), `_csLeaderQ` (6356 and 6367) and the first draw and toast that use the same query (5915), `_busFilterChecks` (19547). Rows that carry the name in `data-name` (`cs-un-row` 6254, `connect-stud-row` 6304, `connect-leader` 6319, `cbx-row` 19495) keep the plain `esc()`d name there; the filter folds it. Request drop home and the Consents list use `_lkFilter` and `_lkYouthFilter`, so they follow. `_busFormHits` (19819) strips accents already: call `_matchesQuery` there instead. Flows has its own compare in `_lkFqHit` (15160): the same change. The Consents hub (`_hubSearch`, 17327) folds with `_hubFold`: call `_matchesQuery` in its `hit`. Then `grep -n "toLowerCase().includes\|toLowerCase().indexOf" public/index.html`: list in the commit body any person search you left and why.
- [ ] **Step 4:** passes, with every file from `grep -ln "_matchesQuery\|_lkFilter\|_lkYouthFilter\|_lkIamListHtml\|_csLeaderShows\|_csLeaderQ\|filterPicker\|sdLeaderSearch\|_busFilterChecks\|_busFormHits\|_lkFqHit\|_hubSearch" src/tests/*.ts`. **Step 5:** commit: `feat(search): names are found without accents or apostrophes (Y8 screens)`.

### Task 2: Y17 the Students search keeps the caret; Y29 and Y15 client lines

**Files:** Modify `public/index.html` (`renderStudentView` 7435, `_lkHomeLgLoad` 15469, `_reauthGo` 20089); Tests: `l4-students.spa.test.ts` (or `jan-search.spa.test.ts`), the file that loads `_reauthGo` (`grep -ln _reauthGo src/tests/*.ts`).

- [ ] **Step 1: failing tests**
  - `Y17: a redraw keeps text, focus and caret`: with `#stu-search` the active element, value `Zoe`, selection 1-2, `renderStudentView()` focuses the new box and calls `setSelectionRange(1, 2)`; when another element is active, nothing is focused.
  - `Y29: a Student leader's Home asks for no lifegroups`: role `leader`: `_lkLoadGroups` not called and `LINK.hlgAt` unchanged; role `quad`: called.
  - `Y15: signing in again sends the waiting taps`: after a good `/auth/login`, `_lkFlush` is called once; after a refused one, never; with `mustChangePassword`, not called.
- [ ] **Step 2:** fails. **Step 3: build.** Y17 follows the pattern at line 12900 (`const a = document.activeElement, keep = …`), read before `setApp`, restored after; the box's text already comes from `_sS.search`. Y29: `if (S.user && S.user.role === 'leader') return;` first. Y15: in the `else` branch of the `mustChangePassword` check, beside the toast.
- [ ] **Step 4:** passes. **Step 5:** commit: `feat(app): search keeps its caret, taps send after sign-in, one read fewer (Y17, Y15, Y29)`.

### Task 3: Y11 a failed load says so

**Files:** Modify `public/index.html` (`renderHomeFollowup` 5726, `renderConnect` 6149, `loadConnectData` 6168); Test: `src/tests/jan-load.spa.test.ts` (new). Pictures `y11-before.png`, `y11-a.png`.

**Interfaces – Produces:** `loadConnectData(G)` rejects when a read fails; both callers handle it.

- [ ] **Step 1: failing tests.** Home, for a 429 and a 500 on `/connections/leader/:id/followup` and on `/leaders?pick=1`: the block has the heading `Follow Up`, `Could not load.` and a `Try again` button that calls `renderHomeFollowup()`; a 403 does what it does today, per role (the name picker, or an empty block for a Student leader); an empty leaders list with status 200 still empties the block. Connect, one case per path in `CONNECT_PATHS` failing with 429: title `Connect`, the same card, button `renderConnect()`, and the page has no `Everyone is allocated!`; with a stale copy of all paths and a failing refresh, the copy stays; empty lists with status 200 show today's words.
- [ ] **Step 2:** fails. **Step 3: build.** Card markup for both (no new component):
  `<div class="card"><p>Could not load.</p><button type="button" class="btn btn-secondary btn-sm" onclick="renderHomeFollowup()">Try again</button></div>`. Home puts `<div class="sh" style="font-size:var(--f-13)">Follow Up</div>` above it. Connect uses the page's own `ph` title. Remove the three `.catch(() => [])` in `loadConnectData`; the non-cached branch of `renderConnect` catches, checks `S.page !== _pg`, draws the card and returns.
- [ ] **Step 4:** passes, with every file from `grep -ln "renderHomeFollowup\|renderConnect\b\|loadConnectData" src/tests/*.ts`. **Step 5:** commit: `feat(app): a failed load says so and offers Try again (Y11)`.

### Task 4: Y14 tell the admin

**Files:** Modify `public/index.html` lines 12241, 12245, 12260, 12408, 12503; Tests: `navfix-n4.spa.test.ts` (166), `new-youth.spa.test.ts` (36, 63, 217, 219), which pin the old words.

- [ ] **Step 1:** change the pinned words first, and see them fail. Exact words:
  - 12241 `Drop home consent form was sent, but Elvanto didn't confirm it. Tell the admin before sending again.`
  - 12245 `was sent, but Elvanto didn't confirm it. Tell the admin before sending again.`
  - 12260 `We don't know if the forms went in. Tell the admin before sending again.`
  - 12408 `A send at <time> didn't finish on this phone. Tell the admin before sending again.`
  - 12503 toast `Tell the admin`
- [ ] **Step 2:** edit the five lines. `grep -n "Check the forms list in Elvanto\|Check Elvanto before sending" public/index.html` finds nothing. Line 16478 is a different message: leave it.
- [ ] **Step 3:** `npx vitest run src/tests/navfix-n4.spa.test.ts src/tests/new-youth.spa.test.ts` passes. **Step 4:** commit: `fix(words): after an unknown send, tell the admin (Y14)`.

### Task 5: Y6 start of year has the three missing jobs

**Files:** Modify `public/index.html` (`_soyRows` 9290, `_startYearHtml` 9305); Test `src/tests/l6-start-year.spa.test.ts`. Pictures `y6-before.png`, `y6-a.png`.

- [ ] **Step 1: failing tests**: with quad logins and ID checks on, the last three rows are `qpin`, `qtick`, `slead` with the labels, buttons and clicks in the spec's Y6 table, and the count reads `0 of 7 done`; ID checks off: neither `qpin` nor `qtick`; no quad logins: neither; `slead` always; a stored `["grades"]` reads `1 of 7 done`; the line `Keep last year's lifegroups active in Elvanto until Term 1 ends.` is there. The old "0 of 4 done" expectation changes to 7.
- [ ] **Step 2:** fails. **Step 3:** three rows in `_soyRows`, one `<p class="lk-sub">` in `_startYearHtml` after the ticks line. **Step 4:** passes. **Step 5:** commit: `feat(admin): start of year lists PINs, ticks and Student leaders (Y6)`.

### Task 6: pictures and docs

- [ ] Add screenshot steps to `scripts/screenshot-run.js` `SCREENS` only for screens that have none (see `C:\dev\review-2026-12-22\shots\ys-gaps.md`): `home-followup-failed`, `connect-failed` (route the read to a 500), `admin-startyear`. Run `node scripts/screenshot-run.js C:/dev/review-2026-12-22/shots/ys-s1 --only=home-followup-failed,connect-failed,admin-startyear:390`; open the three pictures; the layout check reports 0. `docs/areas/spa-ui.md`: one short paragraph for folded search, the failed-load card, the seven start-of-year rows, the kept caret and the taps sent after signing in again. Commit: `test(shots): failed loads and start of year; docs`.

### Lane done

`npx tsc --noEmit`, `node scripts/check-spa-syntax.js`, `npx vitest run src/tests/spa-xss-guard.test.ts` and every file named above. Report commits, anything left out.
