# January round, lane ys-p1: part 2, one way to write grades and genders (Y33)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** Every screen and push says "Gr 8" (or "Yr 8") and "Guys".

**Architecture:** One small helper used at each place; readers of Elvanto names stay.

**Tech Stack:** TypeScript (strict), Express, Zod, vitest; SPA = one inline script in `public/index.html`

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\ys-p1`, branch `jan/ys-p1`. **Builder:** Sonnet, medium. **Reviewer:** Haiku, light. **Runs beside:** any console lane. Starts when YS part 1 is live.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read `docs/areas/spa-rules.md` before the first edit. You are the only builder in `public/index.html`. Run `node scripts/check-spa-syntax.js` after every edit of it.
- No contractions inside single-quoted JS strings; `esc()` every piece of data; no bigger buttons; do not bump `ysc-vN` (the part 2 close step does).
- Add `_gr` to the end of `PIN_FNS` in `src/tests/helpers/extract-fn.ts`, so every test that loads a function which calls it gets it.
- Approved pictures: `C:\dev\review-2026-12-22\proto\ys`. Prototype code, for looks and words only: `git -C C:\Users\ThomasPC\wt\ys-proto diff 199e07ea -- public/index.html`.

## Review Focus

- A location whose grade word is "Year" (Task 1).
- A student with no grade: no "Gr null", no empty chip change (Task 1).
- Code that reads "Boys" from an Elvanto group name must not change (Task 1).
- The single words "Boy" and "Girl" on a person must not change (Task 1).
- Wider text in the Drop Home chips at 390 px: nothing wraps or is cut (Task 1).

---

### Task 1: Y33

**Files:** Modify `public/index.html` (lines near 3379, 4362, 5653, 11228, 12105, 15211, 18755, 18764, 18886, 19120, 19171, 19418), `src/services/dnc-alert.ts:28`, `src/container.ts` (399). Tests: create `src/tests/jan-grade-words.spa.test.ts`; `dnc-alert.test.ts` (44, 46, 77, 82, 125 pin `(Yr 9)` with the default grade word: they become `(Gr 9)`).

**Interfaces – Produces:** global `_gr(grade): string` → `Gr 8`, or `Yr 8` when `_gradeWord() === 'Year'`. The summary line at 3379 uses the same word through it.

- [ ] **Step 1: failing tests**: `_gr(8)` in both locations; `_busGradeChip(8, 'female')` contains `>Gr 8<` and keeps `c-girl`; `_gsfx('male')` is ` Guys`; the source has none of the old forms: `expect(HTML).not.toMatch(/♂ Boys|'Boys'|>Y\$\{|\(Y\$\{|`Y\$\{|'Y' \+ g/)`; the push label reads `Zara (Gr 8)`, and `Zara (Yr 8)` with `gradeLabel: 'Year'`.
- [ ] **Step 2:** fails. **Step 3: build.** Replace each place. `dncText(names, word = 'Gr')`; the alert kind passes `Yr` when `ctx.structure.gradeLabel` is `Year`, and `makeDncFeedJob`, the other caller, has no settings today: give its deps `settings` (from `container.ts`) and read the same field. Leave the readers near 14520 and in `src/core/types/enums.ts`.
- [ ] **Step 4:** `npx vitest run src/tests/jan-grade-words.spa.test.ts` and every test file that pinned the old text (`grep -rln "Y8\|Y9\|Y10\|Boys" src/tests` and check each hit) pass; tests about Elvanto group names are untouched. `grep -n "Boys" public/index.html src -r` shows only readers and comments.
- [ ] **Step 5:** pictures at 390 of Board, Drop Home search, Flows, Home numbers, Connect: into `C:/dev/review-2026-12-22/shots/ys-p1`; layout check 0. **Step 6:** commit: `feat(words): Gr 8 and Guys everywhere (Y33)`.

### Lane done

`npx tsc --noEmit`, `node scripts/check-spa-syntax.js`, `npx vitest run src/tests/spa-xss-guard.test.ts` and the files above.
