# Plan review (Sonnet): Leaders Discipleship plan

Reviewed: `2026-12-08-leaders-discipleship-plan.md` against the spec (§1-§10) and STATUS D1-D5, with the named files and lines checked in the worktree (branch feat/leaders-disc, origin/master 0dfb8a32, `ysc-v205`, `LATEST_MIGRATION` 0070).

Result: 0 blockers, 11 should, 9 nit. Spec coverage is complete apart from S9 and S4 below. Every named file and function exists, except the intended new ones; all new `_ic*` names are unused (grep count 0).

## Spec and test coverage

Every spec requirement §3-§6, §9 and every §10 test (a to g) maps to a task. Gaps:
- Count-only visitor query (spec §6.2 "Visitor feasibility") has no owning step (S9).
- Editor never renders the question `hint` (S4).
- inScope vs leaderQuads agreement test (spec §3.4) is named in the Interfaces text but not in the 0.1 test list (N1).

## Findings

### Should

**S1. Task 0.3 Step 4, A7 Step 5, A8 Step 5, B6 Step 5: wrong `--only` syntax, runs zero shots.**
Problem: `scripts/screenshot-run.js` parses `--only=screen[,screen]:width` with `only.split(':')`, so `--only=ld-ic:390,ld-gifts:390,ld-lg:390` gives screens `ld-ic` and width `390,ld-gifts`, which matches no width. The run is silent and produces no screenshots. A7's `ld-editor-gifts:390,ld-editor-gifts:430` has the same fault.
Fix text: write `--only=ld-ic,ld-gifts,ld-lg:390` (one width per run; run twice for 430), or omit `:width` to get both widths.

**S2. Task 0.3 Step 4 (script changes): lanes cannot run screenshots in parallel.**
Problem: the script hard-codes `PORT = 4296` (header: only 4296-4298 allowed). Lane A, lane B and the main worktree would collide if two of them run at once, and the first "layout fix" run would hit a live server of the other lane.
Fix text: in Task 0.3 add `--port=` to the script (default 4296, `const PORT = Number((args.find(a => a.startsWith('--port=')) || '').slice(7)) || 4296`) and state "lane A uses 4297, lane B 4298, main 4296". Do the same for `--login=` so both are Task 0 additions.

**S3. Task 0.3 Step 7 and the lane worktrees: no `node_modules`.**
Problem: `C:\Users\ThomasPC\wt\ys-disc` has no `node_modules` (checked), so none of `vitest`, `tsc`, `tsx` (the screenshot server) can run, in Task 0 or in the two new lane worktrees.
Fix text: add to Task 0 as Step 0 and to Step 7: "link or install dependencies in each worktree (`npm ci`, or a junction to a built `node_modules` that is `.gitignore`d); verify with `npx vitest run src/tests/id-check.service.test.ts`." Name the method the repo uses for other `wt\` worktrees.

**S4. Task A7: the question `hint` is never rendered.**
Problem: spec §4.6 says `hint` reaches the editor with no new route, but `_icEditHtml` (public/index.html ~2855-3030) has no `hint` handling (0 matches). Nothing in A7's interfaces or tests draws the two hint lines, so the ruled hint text would never show.
Fix text: in A7 Interfaces add "`_icEditHtml` prints `q.hint` (esc()d) as a `lk-d` line under the question text when present"; add a Step 1 test: an editor render of a question with `hint` contains the escaped hint, one without has none.

**S5. Task B5 (and the container) vs lane A's tests: the four new required deps break lane A and Task 0 test construction.**
Problem: `makeIdCheckService({ repo, leaders, users, connections, students, settings, now })` is built in `id-check.service.test.ts:61` and will be built in Task 0's `id-check.overview.test.ts`, A's `id-check.gifts.test.ts` and `id-check.picks-*`. B5 adds `lifegroupLeaderAttendance, lifegroups, lifegroupWeeks, sessions` as required. After the merge `npx tsc --noEmit` fails on every one of those files (tsconfig includes `src/**/*`, tests too), and B editing `id-check.service.test.ts` collides with A2/A3 edits of that file.
Fix text: in B5 declare the four as optional in the `deps` type (`lifegroupLeaderAttendance?: ...`), and have `lifegroups()` throw `new Error('not wired')` only if one is missing (container always passes all four). Say "do not edit the other lane's test files".

**S6. Task M Step 1: the merge conflicts are expected, not "possible".**
Problem: both lanes edit the import block at the top of `id-check.service.ts` (A: `spiritual-gifts`; B: `leader-lifegroups`, `terms`, repo types), likely add schema lines near the top (A: `Answer`/`UpsertSchema`; B: `LgQuery`) and add adjacent interface lines/slots. The two reserved blocks in `index.html` (`/*IC-GIFTS-END*/` then `/*IC-LG*/`), the two CSS sub-blocks, the `IC-DISC-A/B SCREENS` and `SEED` markers in `screenshot-run.js` and the two stub slots in the service are each separated by one or two lines, which git treats as touching hunks. Spec/plan claim "never adjacent" is false for these.
Fix text: (a) Task 0 puts at least three untouched lines (a blank line, a comment line, a blank line) between every pair of adjacent slots and markers; (b) Task B5 puts `LgQuery` in `leader-lifegroups.ts` (exported) rather than in `id-check.service.ts`; (c) Task M Step 1 states "expected, resolve by keeping both sides: service imports, interface slots, screenshot markers".

**S7. Task M Step 2: never merges origin/master before choosing the numbers.**
Problem: step 2 does `git fetch origin master` and looks at the local file list. If master gained a migration or an SW bump meanwhile, the branch does not contain it, so `ls ... | tail -1` shows 0070 and `ysc-v205` and the choice collides at ship (the local `master` ref is also stale at `ysc-v118`, so `git show master:` is useless).
Fix text: Step 2 first `git merge origin/master` (resolve), then `ls supabase/migrations/*.sql | tail -1` and `head -1 public/sw.js`, then choose next free. Use `origin/master` everywhere, never local `master`: the matrix and Task 0.1 say `git diff master...feat/leaders-disc` and the lane-review text says `master`; change to `origin/master`.

**S8. Review matrix row 4 "Thermonuclear quality pass": not in the user's gate list.**
Problem: the repo rule is: seam code review, ponytail on changed files only, one screenshot run, Impeccable (only if UI changed), PII scan. Row 4 is a sixth gate on top of two lane reviewers that already combine code + robustness + ponytail, which makes 7 passes for 19 tasks.
Fix text: delete row 4 and state "Total reviewer passes: 6 (2 lane reviewers, 4 final gates: seam code review, ponytail, Impeccable, PII scan)". Keep the screenshot run and verification-before-completion as non-reviewer gates.

**S9. Spec §6.2 "Visitor feasibility": no step runs the count-only query.**
Problem: Task D Step 4 writes the result into `open-items.md`, but no task obtains it (the plan says no prod access for Claude; step 1 of STATUS ran count-only queries before). The note "if 0 say visitors will not show in practice" cannot be written.
Fix text: add to Task D (or before it) "Step 0: ask Thomas / the home-server session for one count-only query: distinct leader names tagged `(leader)` in groups of both brackets; paste the number into `open-items.md`; if the number is not available, write 'not measured' and keep it as an open item".

**S10. Task A3: `picks` `.max(20)` is a hidden coupling to the gift count.**
Problem: the placeholder list has exactly 20 gifts, and Thomas's replacement may have more. A list longer than 20 would make a valid selection of all gifts fail with the fixed `Invalid` (and `gifts03` can legitimately hold many).
Fix text: in A3 use `.max(GIFTS.length)` (import from `core/spiritual-gifts`), and add to the A1 gate step "check `GIFTS.length` against any hard-coded limit: `Answer.picks` cap, the A3 test".

**S11. Lane B / privacy test: `id-check.privacy.test.ts` is edited by lane A (A4) and may need an edit by lane B.**
Problem: B4/B5 add `services/leader-lifegroups.ts` and a new repo file. If that file matches the "no reader outside the module" regex (it names `IdCheckRepository`, `idChecks` or `makeIdCheckService`), B must add it to `OWN`, which is the same line lane A edits (`OWN` set, A4). B4's text does not mention it, so a failure would appear first at Task M.
Fix text: in B4 Step 4 add `npx vitest run src/tests/id-check.privacy.test.ts`; keep `leader-lifegroups.ts` from naming those identifiers (it takes plain arrays, so it should not match), and "if it fails, add the file to `OWN` on its own line away from A's lines".

### Nit

- **N1. Task 0.1 Step 1:** add the explicit test "for every quad oversight actor and a spread of (gender, grades) leaders, `inScope(a, w) === leaderQuads(w).includes(a.quad)`", as spec §3.4 requires; today it is stated in Interfaces only.
- **N2. Task B2/B3: naming.** `ImportRepoSet` key is `lifegroupLeaderAttendance`, `writeGroupImport` param is `leaderAttendance`/`repos.leaderAttendance`, `makeImportService` param is `leaderAttendanceRepo`. Pick one (`lifegroupLeaderAttendance`) and use it in all four places so call sites and the atomicity mock cannot drift.
- **N3. Task B3: optional param vs transaction branch.** The `sql.begin` branch always has `r.lifegroupLeaderAttendance`, the memory branch only has the repo if passed. State "the leader-marks write is guarded by the same `if (repo)` in both branches" so a memory test without the repo does not diverge from production.
- **N4. Task B3: `makeAdminService` is positional** (13 args, one test call site at `admin.service.test.ts:74`). Say "add the repo as a trailing optional parameter" so the test only needs a change if it asserts the clear.
- **N5. Task 0.3 Step 3: group bar width.** `.gs-seg` wraps (`flex-wrap:wrap`) and `.gs-seg button` has `padding:0 12px`; five buttons at 13px need about 388 px vs 358 px available at 390. Fix text: "use `.gs-seg` with `flex-wrap:nowrap`, `padding:0 8px`, `font-size:12px` for `.ic-bar`, and `min-width:0`; verify in the 0.3 screenshot".
- **N6. Task 0.3 Step 3: heading.** `_icListHtml` still starts with `<div class="sh">ID Checks</div>` and an intro paragraph, and `_icFrame` adds `Leaders Discipleship`. State in 0.3 "remove the `sh` line from the moved list body" so the heading does not show twice before A6; A6's tests should assert a single `class="sh"`.
- **N7. Final gate (iPad and PC widths):** spec §8 asks only for 390 and 430 ("one phone screenshot run"). Adding iPad and PC widths means changing `WIDTHS`, the `isMobile: true` context and every existing screen's lint. Cut it; delete "plus an iPad and a PC width (add the two widths to `WIDTHS` if absent)".
- **N8. Lane B review depth.** B5/B4 hold the quad-oversight visitor pool (names of out-of-scope leaders, deliberately not scope-filtered) and the lifegroups scope; that is the second scoping seam of the round. Keep Sonnet, but add to lane A's Opus brief "also read `buildLeaderLifegroups` visitor logic and the `lifegroups()` scope lines in `feat/leaders-disc-b` once" or say why not.
- **N9. Task B4 brief and B2 test text:** "follow the existing `supabase.attendance` repo test style if one exists, else assert the SQL text" is unresolved; pick the SQL-text assertion (no such Supabase unit test exists in `src/tests`, only `id-check.repository.test.ts` style memory tests) so the executor does not search.

## Lane independence (as checked)

- Shared files after Task 0: `id-check.service.ts` (A: Answer/UpsertSchema, gifts slot, `list().gifts`; B: lifegroups slot, deps), `public/index.html` (A: `_icListHtml`..`IC-EXPORT` and the GIFTS block; B: the LG block), `scripts/screenshot-run.js` (own markers), `id-check.privacy.test.ts` (A edits; B may), `entity-repositories.ts` (A: `giftPicks` on `IIdCheckRepository`; B: new interface, appended). With S5, S6 and S11 these are textual-only conflicts.
- Everything else is disjoint: `container.ts`, `with-transaction.ts`, `import.service.ts`, `admin.service.ts`, `supabase.attendance.ts`, `in-memory.repositories.ts`, `schema-version.ts`, migration (B); `spiritual-gifts.ts`, `id-check-questions.ts`, `entities/id-check.ts`, `supabase.id-checks.ts`, `in-memory/id-checks.repository.ts` (A). `sw.js` untouched by both.
- `with-transaction.ts` / `bindImportRepos`: two call sites (`import.service.ts:581` service import, `:859` group import) plus the `import-atomicity.test.ts` mock; adding a ninth repo to the set is harmless to the service-import branch. `lifegroups.deleteAll` is `truncate ... cascade` and `leaders.deleteAll` a plain `DELETE`, so both cascade to the new table through the FKs; no other `truncate` of `lifegroups`/`leaders` exists, so the FK cannot make an existing path fail.
- Merge order A then B, with numbers at merge, is sound once S6 and S7 are applied.

## TDD, commands, gift isolation

- Every task has a failing-test step with a runnable `npx vitest run <file>` and `npx tsc --noEmit`; SPA edits end with `node scripts/check-spa-syntax.js`; no `require` of runners. Files and functions named exist (`screenshot-run.js` flags aside, S1/S2).
- Gift list isolation holds: one file (`core/spiritual-gifts.ts`) plus `EXPECTED_COUNT` in one test; A2-A6 and all of lane B and Task 0 use no gift name (tests derive keys from `GIFTS`); A7/A8 and their seeds come after the gate. Remaining coupling is S10.

## Ponytail (over-built, cut)

- Review row 4 (S8), iPad/PC widths (N7).
- `GIFT_BY_KEY` and `retired` are in the spec; keep. `_icGiftBy`/`_icGiftClear` and `_icLgBy`/`_icLgClear` could be one `_icBy(tab, kind, id)`/`_icClear(tab)` pair; minor, skip unless trivial.
- Nothing else worth cutting: the plan follows the spec closely, and the extra stubs and shell in Task 0 are what makes the lanes independent.
