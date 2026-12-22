# January round, lane ys-p2: part 2, ID check due dates, half-typed form, reminder pause (Y26, Y38, Y23)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** A new leader is not due on day one, a half-typed form is never lost, and reminders can be paused over the holidays.

**Architecture:** Three separate small changes; each has a pure part with its own test.

**Tech Stack:** TypeScript (strict), Express, Zod, vitest; SPA = one inline script in `public/index.html`

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\ys-p2`, branch `jan/ys-p2`. **Builder:** Sonnet, high. **Reviewer:** Sonnet, standard. **Runs beside:** any console lane. Starts after ys-p1 is merged.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read `docs/areas/spa-rules.md` before the first edit. You are the only builder in `public/index.html`. Run `node scripts/check-spa-syntax.js` after every edit of it.
- No contractions inside single-quoted JS strings; `esc()` every piece of data; no bigger buttons; do not bump `ysc-vN` (the part 2 close step does).
- Add any new helper to the end of `PIN_FNS` in `src/tests/helpers/extract-fn.ts`, so every test that loads a function which calls it gets it.
- Approved pictures: `C:\dev\review-2026-12-22\proto\ys`. Prototype code, for looks and words only: `git -C C:\Users\ThomasPC\wt\ys-proto diff 199e07ea -- public/index.html`.

## Review Focus

- `createdAt` is a UTC time; the day it stands for is the site's day (Task 1).
- A leader with an old check from before the cycle start, added long ago (Task 1).
- Phone back button while the question is open (Task 2).
- A stored config without the new key; a hand-typed bad date refused on save (Task 3).
- The pause date is today, at 8 am (Task 3).

---

### Task 1: Y26 not "Due now" on day one

**Files:** Modify `src/services/id-check-rhythm.ts` (`dueOn`), `src/services/id-check.service.ts` (`rhythmFor` 159, its two callers 180 and 198), `public/index.html:2921`, `docs/areas/id-checks.md`. Tests: `id-check-rhythm.test.ts`, `id-check.service.test.ts`, `id-checks-list.spa.test.ts`.

**Interfaces – Produces:** `dueOn(today, cycleStart, intervalMonths, last, added?: string | null)`; `rhythmFor(cfg).row(lastOn, createdAt)`.

- [ ] **Step 1: failing tests**

```ts
it('Y26: never checked counts from the later of the start and the day added', () => {
  expect(dueOn('2027-02-10', '2027-01-20', 6, null, '2026-05-01')).toBe('2027-03-20');
  expect(dueOn('2027-02-10', '2027-01-20', 6, null, '2027-02-03')).toBe('2027-04-03');
  expect(dueOn('2027-02-10', '2027-01-20', 6, '2026-12-01', '2027-02-03')).toBe('2027-03-20');
  expect(dueOn('2027-02-10', '', 6, null, '2027-02-03')).toBe('2027-02-10');
});
```

  Service: a leader created `2027-02-02T15:00:00Z` (3 Feb in Brisbane) is due `2027-04-03` in both `list` and `overview`. Screen: `lastCheckOn: null` with `dueOn` after `today` reads `Due 3 Apr` (through `fmtDay`); on or before today reads `Due now`. The grey `Never` pill stays.
- [ ] **Step 2:** fails. **Step 3: build.** In `dueOn`, only the `!last` case uses `added`: `addMonths(added && added > cycleStart ? added : cycleStart, CATCH_UP_MONTHS)`. The site day of `createdAt` uses the same `Intl.DateTimeFormat` line as `today`. The list already gets `today` in its data; use that, not the phone's clock.
- [ ] **Step 4:** the three files pass with `id-check.overview.test.ts`. **Step 5:** commit: `feat(idchecks): a new leader gets the catch-up months (Y26)`.

### Task 2: Y38 keep a half-typed form

**Files:** Modify `public/index.html` (`_lkNyFromDoor` 14095); Test: the file that loads `_lkNyFromDoor` (`grep -ln _lkNyFromDoor src/tests/*.ts`). Pictures `y38-before.png`, `y38-a.png`.

**Interfaces – Produces:** `_nyHalfTyped(): boolean`, `_nyDoorDiscard(): void`.

- [ ] **Step 1: failing tests**: `NY.keep = { firstName: 'Sam', lastName: 'Dummyton', school: 'Sample High' }`, search `zoe sample`: nothing is reset; a sheet shows title `Keep it or discard it?`, body `You have a half-finished form for Sam Dummyton.`, primary `Keep it`, secondary `Discard`. `Keep it`, X, back and a tap outside each leave `NY.keep` deep-equal, never call `nyReset`, and open `new-youth`. `Discard` calls `nyReset` once and leaves `NY.keep` as `{ firstName: 'zoe', lastName: 'sample' }`. Only `parentGender` or `address` filled: no question. No name typed but a school: `You have a half-finished form.` Any `NY.result`: today's path.
- [ ] **Step 2:** fails. **Step 3: build.** Half typed = no `NY.result` and one of `firstName, lastName, dobText, school, mobile, medicalNotes, parentFirst, parentLast, parentMobile` in `NY.keep` is not blank. Draw with `modal(html, onClose)`; not `_lkAsk`. `modal`'s `onClose` runs on X, back and outside: that is the keep path (`go('new-youth')`). A flag makes Discard skip it: set it before `closeModal()`. `Keep it` just calls `closeModal()`. The guard line above (send in flight, unseen outcome) stays first.
- [ ] **Step 4:** passes. **Step 5:** commit: `feat(newperson): ask before dropping a half-typed form (Y38)`.

### Task 3: Y23 pause lifegroup reminders until a date

**Files:** Modify `src/core/ministry-config.ts` (after `idChecks`), `src/services/alert-run.service.ts` (`AlertCtx` at 28, filled near 119), `src/services/lifegroup-reminder.ts`, `public/index.html` (defaults 9608, `_setupNoticesHtml` 9745 and its caller), `docs/areas/notices-prayers.md`. Tests: `ministry-config.test.ts`, `lifegroup-reminder.test.ts`, `l6-youth-setup.spa.test.ts`. Pictures `y23-before.png`, `y23-a.png`.

**Interfaces – Produces:** `ministryConfig.lifegroupReminders.pauseUntil: '' | YYYY-MM-DD`; `AlertCtx.lgPauseUntil?: string`.

- [ ] **Step 1: failing tests**: config without the key loads with `''`; `2027-13-01` is refused. With `lgPauseUntil: '2027-01-27'`: a meeting on Tue 26 gets neither the evening reminder nor the nudge at 8 am on Wed 27; a meeting on Wed 27 gets both; blank and an old date send as today. Setup: the box `Pause lifegroup reminders until` (`type="date"`) sits directly under the switch only while it is on, and changing it calls `_setupSet('lifegroupReminders.pauseUntil', …)`.
- [ ] **Step 2:** fails. **Step 3: build.** Schema: `lifegroupReminders: z.object({ pauseUntil: z.union([z.literal(''), ymd]).default('') }).default({})`; the same default in the client mirror. In `plan`, drop each `due` entry with `d < (ctx.lgPauseUntil || '')` before the empty check. Box markup as `setup-idchecks-start`, id `setup-lgrem-pause`; `_setupNoticesHtml` gets the value as a parameter.
- [ ] **Step 4:** the three files pass with `alert-kinds.test.ts`. **Step 5:** commit: `feat(reminders): pause lifegroup reminders until a date (Y23)`.

### Task 4: pictures

- [ ] Steps for screens that have none: `idchecks-due`, `newperson-keep`, `setup-lgrem-pause`. Run at 390 into `C:/dev/review-2026-12-22/shots/ys-p2`, open them, layout check 0. Commit: `test(shots): part 2 screens`.

### Lane done

`npx tsc --noEmit`, `node scripts/check-spa-syntax.js`, `npx vitest run src/tests/spa-xss-guard.test.ts src/tests/baseline-modules.spa.test.ts` and every file named above.
