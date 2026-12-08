# Leaders Discipleship Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename the YS "ID Checks" module to Leaders Discipleship and give it three tabs (ID Checks with an all-leaders overview, Leaders Gifts matrix, Lifegroups attendance matrix) with Jnr/Snr group filters and oversight initials.

**Architecture:** One shared base (Task 0: labels, tab shell, group buttons, initials, the scoped overview route, all three routes registered, all new CSS, reserved code blocks) then two parallel lanes in separate worktrees that touch disjoint files and disjoint blocks of `public/index.html`. Lane A = ID Checks + Gifts (auth/PII seam). Lane B = Lifegroups (new table, import change, stats, tab). Merge, bump migration/SW numbers once, docs, gates. No ship step.

**Tech Stack:** TypeScript/Express, vitest, Zod, postgres.js, single-file SPA `public/index.html` (tested through `extractFn`/`loadFns`), `node scripts/check-spa-syntax.js`, `scripts/screenshot-run.js`.

**Spec:** `docs/superpowers/specs/2026-12-08-leaders-discipleship-spec.md` (source of truth; `§n` below = its sections). Decisions D1-D5 in `STATUS.md`. Executors read the spec, root `CLAUDE.md`, `src/services/CLAUDE.md`, `supabase/migrations/CLAUDE.md`, `docs/areas/spa-rules.md` first. `public/index.html` is 19k lines: `grep -n` for the markers, read only the block you edit, never the whole file.

## Global Constraints

- Commit with explicit paths, never `git add -A`. Fictional names only (Sample, Dummyton, Codeman); fake secrets only. No personal data in logs, fixtures, commits.
- Commit trailer on every commit: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_01347hDYNMG8E29g6GBG1Chb`.
- Per task gate: the task's vitest file(s), `npx tsc --noEmit`; after ANY `public/index.html` edit `node scripts/check-spa-syntax.js` (it is `node --check`-style; never `require` a runner, never run console runners to check syntax).
- SPA: `esc()` every interpolation (names, initials, gift names, toast text); no contraction inside a single-quoted JS literal; new helpers named `_ic*` (no reuse of an existing name: grep first); do not convert module-scope consts to functions; no dark mode; breakpoints 600/1024/1366 only; `spa-xss-guard.test.ts` stays green. Cancel-type buttons `type="button"`.
- Module key `modules.idChecks`, page keys `idchecks`/`idcheck-*`, routes under `/id-checks`, entry keys all unchanged. Only labels change. `PAGE_MODULE` and the `idcheck*` guard are NOT edited.
- Tick-only rule stays for `GET /id-checks/leaders/:id`, `PUT/DELETE /id-checks/entries/:id`, access and archived routes. No edit to `seenLeader`, `tickedFor`, `activeLeader`. The only non-ticked reader of entry content is `giftPicks` (§5.7).
- New routes are GET, `auth: true`, no write `scope`, call `assertOn()` then `assertCan(a, 'idcheck:use')` first; no new `Action`, no `route-floor` `OPEN` entry, no regex edit in `vercel.json`/`sw.js` (prefix `id-checks` already registered).
- Quad ids everywhere: `g79` Jnr Girls, `b79` Jnr Guys, `g1012` Snr Girls, `b1012` Snr Guys. Short labels `JG/JB/SG/SB`, buttons `All · Jnr Girls · Jnr Guys · Snr Girls · Snr Guys` on one line at 390 px.
- Numbers at merge only: migration number (provisional `0071`), `LATEST_MIGRATION`, `public/sw.js` `CACHE` (`ysc-v205` now). Lanes never touch `sw.js`.
- Gift list is a PLACEHOLDER (spec §5.8). Tests derive gift keys from `GIFTS`, never hard-code a name, so the swap changes one file plus one test constant.
- Never run `deploy`/`ship`, never apply migrations with the Supabase MCP, never touch prod. No ship step in this plan.

## Review Focus

Inputs the spec implies and the tests below pin (the owning task is in brackets):

1. A leader with no gender or no grades (also a leader with neither connected students nor `Leader.grades`): shown only under All and to admin/all-quad oversight, never to a quad oversight login, never a crash in `leaderQuads` [T0.1, B4].
2. A group report whose `attendance` array is shorter than `meetings`, is all `null`, or belongs to a group where no youth attended: no throw, no leader rows, no NaN [B3, B4].
3. Empty states: no previous term, no service data (falls back to `lifegroupWeeks`), no leaders, no picks, zero holders: every tab draws a plain message or empty matrix, never `NaN`/`undefined` text and no sideways page scroll [B5, B6, A8, T0.3].
4. A stored gift key that is retired or unknown, and a draft saved before `picks` existed: still decodes, prints the raw key, never throws; `giftPicksOf` drops unknown keys only when reading for the matrix [A1, A4, A7].
5. A leader or login name containing markup or a very long unbroken word (`<b>Sample</b>`, 60 chars) in rows, chips, `title`, toast: escaped, ellipsised, no layout break at 390 px [T0.3, A6, A8, B6].

## File structure

Task 0 creates the seams; the lanes only fill them.

| Area | Task 0 (shared) | Lane A | Lane B |
|---|---|---|---|
| `src/services/access-control.ts` | `leaderQuads` | none | `lifegroupQuads` (own section at file end) |
| `src/services/id-check.service.ts` | `initialsOf`, `inScope`, `withGrades`, `scopedActive`, `overview`, stub methods `gifts`/`lifegroups` in slots `// ── IC-GIFTS (lane A) ──` and `// ── IC-LG (lane B) ──`, interface lines in matching slots | `gifts`, `UpsertSchema`, `list().gifts` | `lifegroups` (thin; logic in `leader-lifegroups.ts`), the four new `deps` |
| `src/api/controllers/id-check.controller.ts`, `src/api/http/router.ts` | all three methods and all three rows | none | none |
| `src/core/` | none | `spiritual-gifts.ts`, `id-check-questions.ts`, `entities/id-check.ts` | `entities/attendance.ts` |
| Repos | none | `supabase.id-checks.ts`, `in-memory/id-checks.repository.ts`, interface `giftPicks` | `supabase.attendance.ts`, `in-memory.repositories.ts`, `entity-repositories.ts`, `with-transaction.ts`, `index.ts` x2, `container.ts` |
| Import / admin | none | none | `import.service.ts`, `admin.service.ts` |
| `supabase/migrations`, `schema-version.ts` | none | none | the one migration (provisional `0071`) |
| `public/index.html` | the `_IC` state, tab shell, group bar, chips, label edits, **empty reserved blocks** `/*IC-GIFTS*/ ... /*IC-GIFTS-END*/` and `/*IC-LG*/ ... /*IC-LG-END*/` (after `/*IC-EXPORT*/`, before `/* ── END ID CHECKS ── */`), and the one `shared:` CSS commit (all new classes) | blocks `/*IC-LIST*/` (`_icListHtml`, `_icOpenLeader`), `/*IC-EDIT*/`, `/*IC-EXPORT*/` and the `IC-GIFTS` block only | the `IC-LG` block only |
| `scripts/screenshot-run.js` | seed turning the module on + leaders + a quad oversight login, `--login=admin|qo`, the three tab screens, marker comments `// IC-DISC-A SCREENS`, `// IC-DISC-B SCREENS`, `// IC-DISC-A SEED`, `// IC-DISC-B SEED` | adds only between its markers | adds only between its markers |
| Tests | `id-check.scope.test.ts`, `id-check.overview.test.ts`, SPA shell test | `spiritual-gifts.test.ts`, `id-check.gifts.test.ts`, edits to the five old id-check tests | `migration-0071.test.ts`, `lifegroup-leader-attendance.repository.test.ts`, `import.leader-marks.test.ts`, `leader-lifegroups.test.ts`, `id-check.lifegroups.test.ts`, `import-atomicity.test.ts` edit |

Merge plan (real, not "never adjacent"): the lanes share `id-check.service.ts`, `entity-repositories.ts`, `id-check.privacy.test.ts`, `public/index.html` and `scripts/screenshot-run.js`. Text conflicts are expected at the merge and are resolved by keeping both sides; they are kept small by construction:
- Task 0 puts at least three untouched lines (blank, a `// ──` comment, blank) between every pair of adjacent slots and markers: the two service stub slots, the interface lines, `/*IC-GIFTS-END*/` and `/*IC-LG*/` in `index.html`, the two CSS sub-blocks, and the `IC-DISC-A/B` markers in the script.
- In `index.html`, lane A edits only `_icListHtml`/`_icOpenLeader`/`_icRenderTabIc`, the editor and export helpers and the `IC-GIFTS` block; lane B edits only the `IC-LG` block. The `_IC` object, tab shell, group bar, chips, CSS and labels are Task 0's: a lane that needs one more field or class reports it instead of editing the shared lines.
- `id-check.service.ts`: A's imports (`spiritual-gifts`), `Answer`/`UpsertSchema` and gifts slot; B's imports, deps and lifegroups slot (B keeps `LgQuery` in `leader-lifegroups.ts`, so no schema line near the top). The import block is the one place both lanes edit adjacent lines: expect one conflict there.
- `entity-repositories.ts`: A adds `giftPicks` inside `IIdCheckRepository`; B appends a new interface at the end of the file. `id-check.privacy.test.ts`: A edits the never-log list; B edits `OWN` only if its test fails, on its own line.
- Neither lane edits `sw.js`, root `CLAUDE.md`, the docs, or the other lane's test files. B writes the migration as `0071` and bumps `LATEST_MIGRATION`; the merge task re-checks both.
- After every merge step run `node scripts/check-spa-syntax.js` and the SPA tests before anything else, because a text-clean merge of one inline script can still be a syntax error.

---

## Task 0: shared base (on `feat/leaders-disc`, before any lane)

- [ ] **Step 0: dependencies.** `C:\Users\ThomasPC\wt\ys-disc` has no `node_modules` (the sibling `wt\ys-*` worktrees each hold a real install). Run `npm ci` in it, and again in each lane worktree when created (0.3 Step 7). Verify with `npx vitest run src/tests/id-check.service.test.ts` (expect PASS) before any other step. The screenshot script spawns `node_modules/tsx/dist/cli.mjs` from its own worktree, so it needs this too.

### Task 0.1: scoped overview route, `leaderQuads`, `initialsOf`, route and stub slots

**Files:**
- Modify: `src/services/access-control.ts` (add `leaderQuads` after `leaderInScope`)
- Modify: `src/services/id-check.service.ts`, `src/api/controllers/id-check.controller.ts`, `src/api/http/router.ts` (~156-164, keep the table order overview, gifts, lifegroups after `/id-checks`)
- Test: `src/tests/id-check.scope.test.ts` (new), `src/tests/id-check.overview.test.ts` (new)

**Interfaces:**
- Produces (access-control): `leaderQuads(leader: { gender: string | null; grades: readonly number[] }, structure?: StructureScope): Quad[]` exactly as spec §3.4 (`QUADS.filter(q => quadGenderOf(q) === normGender(leader.gender) && quadGradesOf(q, structure).some(g => leader.grades.includes(g)))`; no gender or no grades gives `[]`).
- Produces (service, exported): `initialsOf(displayName: string): string` (first letter of first and last whitespace-separated word, upper-cased; one letter for one word; `'?'` for empty).
- Produces (service closure, shared by all three routes): `inScope(a, leader, structure)` = `leaderInScope` with NO `extra`; `withGrades(l, g)` = `{ id, gender, grades: union(g.get(l.id) ?? [], l.grades) }`; `scopedActive(a, cfg): Promise<{ l: Leader; w: { id; gender; grades } }[]>`. For quad oversight `inScope` must equal `leaderQuads(w).includes(a.quad)`.
- Produces (service): `overview(a): Promise<{ leaders: OverviewRow[]; rhythm: {cycleStart; intervalMonths}; today: string; viewerQuad: Quad | null }>`, `OverviewRow = { id; name; gender; grades: number[]; groups: Quad[]; ticked: boolean; lastCheckOn: string | null; dueOn: string; status: IdCheckStatus; inProgress: boolean; oversight: { userId: string; initials: string; name: string }[] }`, sorted by `sortRows`.
- Produces (stubs): `gifts(a: Actor): Promise<unknown>` and `lifegroups(a: Actor, q: unknown): Promise<unknown>`, each `throw new NotFoundError('Not built yet')` after `assertOn()`; controller `overview`, `gifts`, `lifegroups` (`lifegroups: (req) => s.lifegroups(req.ctx, req.query)`), three router rows. Interface lines and method bodies for the two stubs sit in comment-delimited slots with at least three untouched lines between them (blank, `// ──` comment, blank), so each lane edits its own slot.

- [ ] **Step 1: Write failing tests.** `id-check.scope.test.ts`: `leaderQuads` for grades [9] female -> `['g79']`; grades [9,10] male -> `['b79','b1012']`; gender null -> `[]`; grades [] -> `[]`; `initialsOf('Sample Dummyton')` `'SD'`, `'Sample'` `'S'`, `'  '` `'?'`, `'Anna Bea Codeman'` `'AC'`; agreement (spec §3.4): for each of the four quad-oversight actors and a spread of (gender, grades) leaders (both genders, grades 7, 9, 10, 12, [9,10], [], gender null), `leaderInScope(actor, l)` without `extra` equals `leaderQuads(l).includes(actor.quad)`. `id-check.overview.test.ts` (memory repos, set-up copied from `id-check.service.test.ts`: `addUser/addLeader/connect/setModule/tick`): admin sees every active leader incl. unticked, `ticked` is the caller's own tick only (no admin short-cut); unticked row has `inProgress: false` even with another author's open check and the serialised row contains neither that author's name nor the entry id; `lastCheckOn` = newest finished check; a leader in scope only via `Leader.grades` (no students) and one only via a connected student both appear; inactive leader absent; a tick held by a demoted account gives no chip; chips sorted by display name; quad oversight `g79` gets only `g79` leaders, `?group` irrelevant, `viewerQuad === 'g79'`, a leader with no gender and a leader with no grades are absent for it but present for admin; quad oversight ticked (IA-78) for a Snr leader: absent from overview, present in `list()`, `leader()` returns 200; module off -> `ModuleDisabled`; `quad`/`leader`/`checkin` actors -> 403.
- [ ] **Step 2:** `npx vitest run src/tests/id-check.scope.test.ts src/tests/id-check.overview.test.ts` -> FAIL (missing exports).
- [ ] **Step 3:** Implement the interfaces above. `overview` follows spec §4.1 steps 1-6 (`list()`'s `today`/`cycleStart`/`intervalMonths`; `Promise.all([repo.lastFinished(ids), repo.inProgress(ids), repo.ticks(), deps.users.findAll()])`; `inProgress` boolean only when ticked). `oversight` = ticks on that leader whose user passes `isIdCheckTickTarget`. Add the three controller methods and router rows; the stub methods throw as above. `list()` is NOT changed here.
- [ ] **Step 4:** Re-run both files plus `npx vitest run src/tests/route-registration.test.ts src/tests/route-floor.test.ts src/tests/write-scope-walk.test.ts src/tests/id-check.privacy.test.ts` and `npx tsc --noEmit` -> PASS.
- [ ] **Step 5: Commit** `src/services/access-control.ts src/services/id-check.service.ts src/api/controllers/id-check.controller.ts src/api/http/router.ts src/tests/id-check.scope.test.ts src/tests/id-check.overview.test.ts` as `feat(disc): overview route, leaderQuads, scoped roster, route slots`.

### Task 0.2: `shared:` CSS and reserved blocks

**Files:**
- Modify: `public/index.html` (style block; the two empty blocks after `/*IC-EXPORT*/`)
- Test: `src/tests/id-checks-shell.spa.test.ts` (new; extended in 0.3)

**Interfaces:**
- Produces CSS (all new rules for the round, one commit, none inside `prefers-color-scheme`): tokens `--ic-love`, `--ic-word`, `--ic-power` (defined once on `:root`, reused by editor tags and matrix); `.ic-mx` (`overflow-x:auto;-webkit-overflow-scrolling:touch;max-width:100%`, `table{min-width:max-content}`, first column sticky `left:0;width:132px;min-width:132px;background:var(--surface)`), `.ic-lg-g/.ic-lg-a/.ic-lg-r` cell colours, `.ic-lg-visit{font-style:italic;color:var(--muted)}`, `.ic-chip` (initials chip, `.ic-chip.me` highlighted), `.ic-seg` tab bar if no existing segmented class fits (first grep Trends/Students chips and the `.fc`, `.tbbtn`, `.gs-seg` classes and reuse), `.ic-gp` gift tags/panel/toggle chip (min-height 32px, gap 8px), `.ic-gm` dot mark, `.ic-zero` (red, bold), `.ic-lock`. Lane-specific tweaks later go in marked sub-blocks `/* IC-GIFTS CSS */` and `/* IC-LG CSS */` created empty here.
- Produces reserved blocks `/*IC-GIFTS*/` + `function renderIdCheckGifts() {}` + `/*IC-GIFTS-END*/` and `/*IC-LG*/` + `function renderIdCheckLifegroups() {}` + `/*IC-LG-END*/`, in that order, between `/*IC-EXPORT*/` and `/* ── END ID CHECKS ── */`, with at least three untouched lines (blank, `// ──` comment, blank) between `/*IC-GIFTS-END*/` and `/*IC-LG*/`, between `/*IC-EXPORT*/` and `/*IC-GIFTS*/`, and between the two CSS sub-blocks.

- [ ] **Step 1: Failing test** in `id-checks-shell.spa.test.ts` (`loadIndexHtml()`): markers appear in the order `/*IC-LIST*/ < /*IC-EDIT*/ < /*IC-GRID*/ < /*IC-EXPORT*/ < /*IC-GIFTS*/ < /*IC-GIFTS-END*/ < /*IC-LG*/ < /*IC-LG-END*/ < END ID CHECKS`; HTML contains `--ic-love`, `--ic-word`, `--ic-power`, `.ic-mx`, `.ic-lg-visit`; no `prefers-color-scheme` rule mentions `ic-`.
- [ ] **Step 2:** `npx vitest run src/tests/id-checks-shell.spa.test.ts` -> FAIL.
- [ ] **Step 3:** Add the CSS and the empty blocks. The existing `id-checks-nav.spa.test.ts` marker-order test still passes.
- [ ] **Step 4:** `npx vitest run src/tests/id-checks-shell.spa.test.ts src/tests/id-checks-nav.spa.test.ts src/tests/spa-xss-guard.test.ts`; `node scripts/check-spa-syntax.js` -> PASS.
- [ ] **Step 5: Commit** `public/index.html src/tests/id-checks-shell.spa.test.ts` as `shared: leaders discipleship css and reserved blocks`.

### Task 0.3: labels, three-tab shell, group buttons, initials chips

**Files:**
- Modify: `public/index.html` (nav entry ~3997 `label` and `mbl`; the list heading `<div class="sh">`; `renderIdChecks`; `_IC`; Setup toggle title ~9130; keep "ID Checks" for the tab, `ID checks due this term`, `Open ID Checks`, `Archived leaders history`)
- Modify: `scripts/screenshot-run.js` (markers, seed, `--login`, three tab screens)
- Modify: `src/tests/id-checks-nav.spa.test.ts`, `id-checks-list.spa.test.ts` (label assertions only)
- Test: `src/tests/id-checks-shell.spa.test.ts`

**Interfaces:**
- Produces (SPA, in the module's first part): `const _IC_GROUPS = { g79: { label: 'Jnr Girls', short: 'JG' }, b79: { label: 'Jnr Guys', short: 'JB' }, g1012: { label: 'Snr Girls', short: 'SG' }, b1012: { label: 'Snr Guys', short: 'SB' } }`; `_IC` gains `tab: 'ic'`, `group: 'all'`, `ov: null`, `gf: { by: null }`, `lg: { by: null }`, `lgTerm: 'current'`, `lgSort: 'name'`; `_icMine()` resets all of them (and `ov`) on a login change.
- `_icTabsHtml(): string` (segmented control ID Checks | Leaders Gifts | Lifegroups, active from `_IC.tab`); `_icGroupBar(viewerQuad: string | null): string` (admin and all-quad oversight (`_seesAll()`) get the five buttons; quad oversight (`_isQO()`) gets `<p class="lk-d">Jnr Girls only (your group).</p>` from `_IC_GROUPS`, `S.user.quad` forced into `_IC.group`); `_icFrame(inner: string): string` = heading `Leaders Discipleship`, tabs, group bar, then `inner`; `_icChips(leaderId: string): string` (initials chips from `_IC.ov.leaders`, own chip `.me`, `esc()` initials, `title` = `esc(name)`); `async _icLoadOv(): Promise<object>` (fetch `/id-checks/overview` through `_icGet` only when `_IC.ov` is null, store, return); `_icSetTab(t)`, `_icSetGroup(code)` (set state, `_icRepaint()`); `_icRepaint()` dispatches on `_IC.tab` to `_icRenderTabIc()`, `renderIdCheckGifts()`, `renderIdCheckLifegroups()`.
- `renderIdChecks` keeps its role as the page entry and now only calls `_icMine(); _icLetGo();` then `_icRepaint()`. `_icRenderTabIc()` is the old body of `renderIdChecks` moved unchanged (Lane A rewrites its list HTML), except that the `<div class="sh">ID Checks</div>` line at the top of `_icListHtml` (and the two error/skeleton variants in the moved body) is removed, because `_icFrame` now draws the single `Leaders Discipleship` heading. Each tab renders through `setApp(shell(_icFrame(inner)))`.

- [ ] **Step 1: Failing tests** (`loadFns`/`extractFn`): (a) the nav entry has `label:'Leaders Discipleship'`; the Setup toggle title says Leaders Discipleship; the exact strings `ID checks due this term`, `Open ID Checks` still exist; (b) `_icTabsHtml` marks the active tab with `aria-pressed="true"` and has three buttons in order; (c) `_icGroupBar` for `_seesAll` has 5 buttons in order `All, Jnr Girls, Jnr Guys, Snr Girls, Snr Guys`; for quad oversight `g79` has none and prints `Jnr Girls only (your group).`; (d) `_icChips` highlights `userId === S.user.id`, escapes `<b>`, empty list -> `''`; (e) `_icMine` clears `tab/group/ov` on login change; (f) `_icSetGroup` for a QO login cannot leave `S.user.quad`; (g) update `id-checks-nav`/`-list` label assertions.
- [ ] **Step 2:** `npx vitest run src/tests/id-checks-shell.spa.test.ts src/tests/id-checks-nav.spa.test.ts src/tests/id-checks-list.spa.test.ts` -> FAIL.
- [ ] **Step 3:** Implement. Group buttons reuse `.gs-seg` (it is `flex-wrap:wrap`, `button{padding:0 12px}`, which wraps five buttons at 390 px): add `.ic-bar` in the 0.2 CSS as `.gs-seg.ic-bar{flex-wrap:nowrap}` with `button{padding:0 8px;font-size:12px;min-width:0;white-space:nowrap}`, `type="button"`, `aria-pressed`; verify one line in the 0.3 screenshot at 390. Nav `mbl` two-line pattern: check "Leaders Discipleship" fits `.ni-lbl`. Test: the page HTML of the moved list body contains exactly one `class="sh"` heading (A6 keeps the assertion).
- [ ] **Step 4: Screenshot script (Task 0 owns every script change).** Verified against the current script: `--only=screen[,screen]:width` is split on `:` into a screen list and ONE width; the port is the constant `PORT = 4296`; the sign-in is hard-coded `admin`; `WIDTHS = { 390: 844, 430: 932 }` with `isMobile: true`, touch emulation and a `(pointer:coarse)` assertion in every context. Make these changes:
  - `--port=N` (only 4296-4298 accepted, default 4296): `const PORT = Number((args.find((a) => a.startsWith('--port=')) || '').slice(7)) || 4296;` plus a guard that throws outside 4296-4298. Lane A uses 4297, lane B 4298, the main worktree 4296, so lanes can shoot in parallel.
  - `--login=admin|qo` (default `admin`): `qo` signs in as the seeded quad oversight demo login `oversightjuniorgirls` (group `g79`; same demo password as admin; no account creation needed). The seed already ticks `oversightjuniorguys` for an out-of-quad leader (IA-78).
  - `--widths=390,430,820,1280` (default `390,430`, so existing runs are unchanged): `WIDTHS` gains `820: 1180` (iPad, touch, `isMobile: true`) and `1280: 800` (PC: `isMobile: false`, `hasTouch: false`, skip the touch emulation and the `(pointer:coarse)` assertion for widths over 1024). The loop over widths uses `--widths` when given; `--only=...:width` still narrows to one width.
  - Seed: turns `modules.idChecks` on, creates 8 fictional leaders (two per group, one with a 60-character unbroken name, one with `<b>` in the name), ticks them for admin and for `oversightjuniorgirls`.
  - `SCREENS` gains `ld-ic`, `ld-gifts`, `ld-lg` (`go('idchecks')`, then `_icSetTab('gifts'|'lg')`) plus the four marker comments (`// IC-DISC-A SCREENS`, `// IC-DISC-B SCREENS`, `// IC-DISC-A SEED`, `// IC-DISC-B SEED`, each with three untouched lines around).
  - Run `node scripts/screenshot-run.js --only=ld-ic,ld-gifts,ld-lg:390 --port=4296` (one width per `--only`; run again with `:430`, or drop the `:width` to get both default widths) and look at the shots; `index.json` must list the three files, a run that lists none means the arg did not parse.
- [ ] **Step 5:** Run `npx vitest run src/tests/id-checks-shell.spa.test.ts src/tests/id-checks-nav.spa.test.ts src/tests/id-checks-list.spa.test.ts src/tests/spa-xss-guard.test.ts`, `node scripts/check-spa-syntax.js`, `npx tsc --noEmit` -> PASS.
- [ ] **Step 6: Commit** `public/index.html scripts/screenshot-run.js src/tests/id-checks-shell.spa.test.ts src/tests/id-checks-nav.spa.test.ts src/tests/id-checks-list.spa.test.ts` as `feat(disc): leaders discipleship shell, tabs, group bar, initials`.
- [ ] **Step 7: Branch the lanes.** `git worktree add C:\Users\ThomasPC\wt\ys-disc-a -b feat/leaders-disc-a feat/leaders-disc` and the same for `ys-disc-b` / `feat/leaders-disc-b`; run `npm ci` in each (no `node_modules` comes with a new worktree) and `npx vitest run src/tests/id-check.service.test.ts` to verify. Lane work happens only in those two worktrees; lane A screenshots use `--port=4297`, lane B `--port=4298`.

---

## Lane A: ID Checks + Gifts (worktree `C:\Users\ThomasPC\wt\ys-disc-a`, branch `feat/leaders-disc-a`)

SPA code lives in `_icListHtml`/`_icOpenLeader` (`/*IC-LIST*/` region), the editor/export/read helpers (above `/*IC-EDIT*/`, `/*IC-EXPORT*/`) and the `IC-GIFTS` block. Server code lives in `core/spiritual-gifts.ts`, `id-check-questions.ts`, the id-check entity, `supabase.id-checks.ts`, the in-memory twin and the `// ── IC-GIFTS (lane A) ──` slot.

### Task A1: gift module (GATE: Thomas's list)

**Files:** Create `src/core/spiritual-gifts.ts`; Test `src/tests/spiritual-gifts.test.ts`.

**Interfaces (produces, fixed by spec §5.8):** `type GiftGroup = 'love'|'word'|'power'`; `interface GiftDef { key: string; name: string; group: GiftGroup; retired?: true }`; `GIFTS: readonly GiftDef[]`; `GIFT_KEYS: ReadonlySet<string>`; `GIFT_BY_KEY: ReadonlyMap<string, GiftDef>`; `GIFT_QUESTION_ROLE = { gifts01: 'primary', gifts02: 'secondary', gifts03: 'seeking' } as const`; `type GiftPicks = { primary: string[]; secondary: string[]; seeking: string[] }`; `giftPicksOf(content: unknown): GiftPicks | null` (reads only `content.answers.gifts01|02|03.picks`, drops keys not in `GIFT_KEYS`, de-duplicates, removes from `secondary` anything in `primary`, `null` when all three are empty, never reads `note`, `asked`, `nextTime` or any other property).

- [ ] **Step 1: Failing tests.** Keys unique, match `/^[a-z]+$/`, groups valid, `GIFTS.length === EXPECTED_COUNT` (a constant at the top of the test, edited at the gate). `giftPicksOf`: ignores notes and unknown keys, de-dups, secondary loses primary overlap, returns `null` for empty/garbage (`null`, `'x'`, `{}`, `{answers: 5}`), and a content object whose `note` is a getter that throws never triggers it. A retired gift still decodes.
- [ ] **Step 2:** `npx vitest run src/tests/spiritual-gifts.test.ts` -> FAIL.
- [ ] **Step 3:** Implement with the draft list from spec §5.8 as PLACEHOLDER (20 gifts: 8 love, 6 word, 6 power; keys lower-case slugs). Put a top comment `PLACEHOLDER: Thomas replaces the list at the gate`.
- [ ] **Step 4:** Test -> PASS. `npx tsc --noEmit`.
- [ ] **Step 5: GATE: Thomas's list.** Replace the contents of `GIFTS` (and `EXPECTED_COUNT` in the test) with Thomas's list; keys are permanent once shipped. Nothing else changes: the picks cap is `GIFTS.length` (A3), so grep for any numeric literal `20` near `picks` to prove no hard-coded limit is left (`grep -n "max(20)" src`: expect none). This step must be done before A7 and A8 start; A2-A6 do not depend on the names. If the gate has not happened when A6 finishes, stop and report.
- [ ] **Step 6: Commit** `src/core/spiritual-gifts.ts src/tests/spiritual-gifts.test.ts` as `feat(disc): gift module`.

### Task A2: question bank (order, hints, gifts section) and old-test updates

**Files:** Modify `src/core/id-check-questions.ts`; Test `src/tests/id-check-questions.test.ts`, plus update `id-checks-edit.spa.test.ts`, `id-checks-export.spa.test.ts`, `id-check.service.test.ts` (any assertion on section order).

**Interfaces:** `IdCheckQuestion = { key; text; hint?: string; picks?: true; retired?: true }`; `IdCheckSection['key']` gains `'gifts'`; `ID_CHECK_SECTIONS` order `faith, form, fruit, gifts, finances, family, general`; gifts section (title `GIFTS`, subtitle `what God has given them`) built by hand with keys exactly `gifts01..gifts03`, texts and hints per spec §4.6 (hint 1 `What do you find easy? What frustrates you when it's done poorly?`, hint 2 `Weaker, still more, specific season.`), questions 1-3 `picks: true`. `ID_CHECK_KEYS` includes the three.

- [ ] **Step 1: Failing tests:** section key order; `gifts` questions keys exactly `['gifts01','gifts02','gifts03']`, all `picks: true`, first two have hints; all other keys unchanged from origin/master (snapshot the key list: `git show origin/master:src/core/id-check-questions.ts` keys must be a subset, in the same relative order within each section).
- [ ] **Step 2:** `npx vitest run src/tests/id-check-questions.test.ts` -> FAIL.
- [ ] **Step 3:** Implement; let `sec()` stay as is and add the gifts section literally. Fix the old tests that pin the previous order or label.
- [ ] **Step 4:** `npx vitest run src/tests/id-check-questions.test.ts src/tests/id-check.service.test.ts src/tests/id-checks-edit.spa.test.ts src/tests/id-checks-export.spa.test.ts`; `npx tsc --noEmit` -> PASS.
- [ ] **Step 5: Commit** the five files by path as `feat(disc): gifts section and section order`.

### Task A3: picks in the stored answer and the write schema

**Files:** Modify `src/core/entities/id-check.ts` (`IdCheckAnswer = { asked: boolean; note: string; picks?: string[] }`), `src/services/id-check.service.ts` (`Answer`, `UpsertSchema`); Test `src/tests/id-check.service.test.ts` (new describe) or `id-check.picks-schema.test.ts`.

- [ ] **Step 1: Failing tests** (service `upsert`, fixed `Invalid` message, no echoed value in the serialised error): picks accepted on `gifts01|02|03` only (`faith01` with picks refused); every pick must be in `GIFT_KEYS`; duplicate inside one list refused; a gift in both `gifts01.picks` and `gifts02.picks` refused with the fixed message and the gift key absent from the error body; `gifts03` may overlap either; a list of `GIFTS.length + 1` entries refused and a list of every gift in `GIFTS` accepted on `gifts03` (so the cap follows the gift module, never a literal); an answer without `picks` still passes; stored content round-trips `picks` (memory repo); a PUT with picks by a non-ticked login is 404 like before.
- [ ] **Step 2:** run -> FAIL.
- [ ] **Step 3:** Implement: `Answer` gains `picks: z.array(z.string()).max(GIFTS.length).optional()` (import `GIFTS` from `core/spiritual-gifts`; stays `.strict()`; no numeric literal, so the gate swap needs no edit here); a `superRefine` on `content.answers` for `kind: 'check'` as spec §4.8. Refusals go through `parse()`. No migration, `fromRow` unchanged.
- [ ] **Step 4:** run -> PASS; `npx tsc --noEmit`.
- [ ] **Step 5: Commit** by path as `feat(disc): gift picks in check answers`.

### Task A4: picks-only reader in both repos

**Files:** Modify `src/repositories/interfaces/entity-repositories.ts` (`IIdCheckRepository.giftPicks`), `src/repositories/supabase/supabase.id-checks.ts`, `src/repositories/in-memory/id-checks.repository.ts`, `src/tests/id-check.privacy.test.ts` (never-log list gains the two repo files and `core/spiritual-gifts.ts`; add to `OWN`, never weaken the regex); Test `src/tests/id-check.repository.test.ts` (extend) and `src/tests/id-check.picks-reader.test.ts` (new).

**Interfaces:** `giftPicks(leaderIds: string[]): Promise<Map<string, GiftPicks & { checkedOn: string }>>` (empty ids -> empty map, no query); exported pure `giftPicksFromRow(r: { id: string; content: string }): GiftPicks | null` in `supabase.id-checks.ts`: `try { return giftPicksOf(JSON.parse(maybeDecrypt(r.content, aad(r.id))!)); } catch { return null; }` (bare catch, never binds, never logs, never rethrows; reuse the existing AAD helper, do not copy the string). SQL (spec §5.7): `select id, leader_id, held_on, content from id_check_entries where leader_id = any(${ids}::uuid[]) and kind = 'check' order by leader_id, held_on desc, updated_at desc`; first non-null per leader wins; parsed content dropped at once. `ponytail:` comment on the full decrypt ceiling.

- [ ] **Step 1: Failing tests (memory + pure helper, no DB):** newest check with picks wins; a newer check with no picks does not hide an older one with picks; note-kind entries ignored; a leader with no picks is absent from the map; the returned object has exactly keys `primary, secondary, seeking, checkedOn` (no note even when the stored content has one, including a secret string in `note` and `nextTime`); `giftPicksFromRow` returns `null` with no throw for a row encrypted with a fake key, a plaintext `"{not json SECRETNOTE"` and a wrong-AAD row, and `console.error/warn` spies see no call; a retired/unknown key in storage is dropped by `giftPicksOf` (Review Focus 4).
- [ ] **Step 2:** `npx vitest run src/tests/id-check.picks-reader.test.ts src/tests/id-check.repository.test.ts src/tests/id-check.privacy.test.ts` -> FAIL.
- [ ] **Step 3:** Implement both repos.
- [ ] **Step 4:** same command -> PASS; `npx tsc --noEmit`.
- [ ] **Step 5: Commit** by path as `feat(disc): picks-only reader`.

### Task A5: `GET /id-checks/gifts` and the static `gifts` field on the list (the auth/PII seam)

**Files:** Modify `src/services/id-check.service.ts` (the `// ── IC-GIFTS (lane A) ──` slot and interface line; `list()` adds `gifts: GIFTS`); Test `src/tests/id-check.gifts.test.ts` (new; service-level as in `id-check.service.test.ts`, plus an HTTP block through `startMemoryServer({ idChecks: 'on' })` for the 403s and the 404s).

**Interfaces:** `gifts(a): Promise<{ gifts: readonly GiftDef[]; leaders: { leaderId: string; primary: string[]; secondary: string[]; seeking: string[]; checkedOn: string }[] }>`; steps: `assertOn`, `assertCan('idcheck:use')`, `ids` from `scopedActive(a, cfg)` (scope first, then decrypt), `repo.giftPicks(ids)`, omit leaders with no picks; never calls `tickedFor`/`seenLeader`; no other field. `list()` reply type gains `gifts: readonly GiftDef[]`.

- [ ] **Step 1: Failing tests (spec §10 a, b, c, and the (g) items for gifts):**
  - (a) oversight login NOT ticked for a leader whose latest check holds picks AND `SECRETNOTE-gift` in a gifts note, `SECRETNOTE-other` in another question's note and a `nextTime`: item keys are exactly `leaderId, primary, secondary, seeking, checkedOn`; `JSON.stringify(reply)` contains neither secret; top-level keys exactly `gifts, leaders`; the same viewer still gets 404 "Leader not found" from `leader()`; newer picks-free check does not hide older picks; a leader without picks omitted; module off -> 404; `quad`, `leader`, `checkin` -> 403; inactive leader absent; a spy on `repo.giftPicks` for a quad oversight login receives only in-scope ids.
  - (b) quad oversight `g79` sees only `g79` leaders on gifts (including the connected-student-only and `Leader.grades`-only leaders); a leader with no gender/grades absent; `group` param irrelevant.
  - (c) for an unticked leader that the overview listed: `GET /id-checks/leaders/:id` and `PUT /id-checks/entries/:id` answer 404 "Leader not found", `DELETE /id-checks/entries/:id` 404 "Entry not found", and for a missing and an inactive leader the three bodies are byte-identical to the unticked one, per route (HTTP block).
  - `list()` still returns only ticked leaders and carries `gifts`.
- [ ] **Step 2:** `npx vitest run src/tests/id-check.gifts.test.ts` -> FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npx vitest run src/tests/id-check.gifts.test.ts src/tests/id-check.service.test.ts src/tests/id-check.privacy.test.ts src/tests/route-floor.test.ts src/tests/route-registration.test.ts src/tests/write-scope-walk.test.ts`; `npx tsc --noEmit` -> PASS.
- [ ] **Step 5: Commit** by path as `feat(disc): gifts route, picks only`.

### Task A6: ID Checks tab (overview list, locked rows, IA-78 merge)

**Files:** Modify `public/index.html` (`_icListHtml`, `_icOpenLeader`, `_icRenderTabIc`, `_icDueText` untouched); Test `src/tests/id-checks-list.spa.test.ts` (rewrite the assertions it pins on row text).

**Interfaces:** `_icListHtml(data, isAdmin)` now draws `_IC.ov.leaders` filtered by `l.groups.includes(_IC.group)` (all when `'all'`); a row = name button (`aria-disabled="true"` plus 🔒 when `!ticked`), group pill (`_IC_GROUPS[g].short` or label), `_icChips(l.id)`, `_IC_PILL[status]`, `'Last check ' + fmtDay(l.lastCheckOn)` or `Never checked`; footer `Notes need a tick. Rows with a lock are not ticked for you.`; the "No start date" card and the admin `Assign leaders` button stay. `_icMergeIa78(ovLeaders, listLeaders): rows` (pure): any `list().leaders` row missing from the overview is appended with `ticked: true`, `groups` from its own gender/grades, shown on this tab only. `_icOpenLeader(id)` toasts `Notes need a tick for you. Ask the admin.` for a locked row and makes no API call. `_icRenderTabIc` fetches `/id-checks` and the overview in parallel (`_icLoadOv`) and keeps `_IC.data` as today (the leader page and `_icDueText` still read it).

- [ ] **Step 1: Failing tests (`loadFns`):** row HTML for ticked/unticked (disabled attr, lock, no `onclick` navigation for locked); `Never checked` vs `Last check 14 Nov` form; group filter keeps only matching rows; leader with `groups: []` shows only under All; `_icMergeIa78` appends exactly the missing one; `_icOpenLeader` locked row calls `toast` with the exact text and never `go`/`API`; markup in a name is escaped; empty overview shows the plain empty card; old "Showing leaders ticked for this login." gone; the list body holds no `class="sh"` heading of its own (the frame draws the one `Leaders Discipleship` heading).
- [ ] **Step 2:** `npx vitest run src/tests/id-checks-list.spa.test.ts` -> FAIL.
- [ ] **Step 3:** Implement. Do not touch `_icDueText`.
- [ ] **Step 4:** run it plus `id-checks-nav.spa.test.ts`, `spa-xss-guard.test.ts`; `node scripts/check-spa-syntax.js` -> PASS.
- [ ] **Step 5: Commit** `public/index.html src/tests/id-checks-list.spa.test.ts` as `feat(disc): id checks tab lists all leaders`.

### Task A7: editor gift dropdown, answered/last-time/export/read view (after the gate)

**Files:** Modify `public/index.html` (editor block above `/*IC-EDIT*/`, `_icAnswered`, `_icHasContent` path, `_icLastTime`, `_icEntryBody`, export block above `/*IC-EXPORT*/`: `_icExportAnswered`, `_icExportText`, `_icExportRows`); Test `src/tests/id-checks-edit.spa.test.ts`, `id-checks-export.spa.test.ts`.

**Interfaces:** `_icGiftName(key: string): string` (name from `_IC.data.gifts`, raw key when unknown); `_icPick(qKey: string, giftKey: string)` (toggle in `ed.content.answers[qKey].picks`; ticks Asked when the list becomes non-empty and `asked` is false, exactly like typing a note; unticking Asked never clears picks; goes through the same `_icSchedule`/draft path); `_icGiftOpen(qKey: string)` (one panel open); `_icAnswered(a)` = `!!a && (a.asked || !!(a.note || '').trim() || (a.picks || []).length > 0)` and the twin inside `_icExportAnswered` likewise (both, same-name-pair hazard); `_icLastTime` also matches picks-only answers and returns `{ on, note, asked, picks }`; the editor prints `Last time (14 Nov): Serving, Mercy`; gift `onclick` keys through `_icJs()`, names `esc()`d; closed field shows coloured tags (`--ic-*`) or `Pick gifts`; the gifts02 panel disables `gifts01` picks with `Already primary`, gifts01 disables `gifts02` picks with `Already secondary`, gifts03 never disables; retired gifts hidden from the panel unless picked. Export text and Excel rows print `Gifts: A, B` before the note; the read view shows picks as tags above the note and `Asked` only when neither picks nor note.

- [ ] **Step 1: Failing tests:** the editor render of a question with `hint` contains the escaped hint as a `lk-d` line under the question text, a question without `hint` has none (`_icEditHtml` prints `q.hint` today nowhere: add it); picking ticks Asked once; unticking Asked keeps picks; primary/secondary mutual disable labels; seeking overlap allowed; an older draft without `picks` reads as `[]`; both Answered helpers count picks-only; `_icLastTime` returns picks-only answers; export text line `Gifts: <names>` and an unknown/retired key prints its raw key; read view shows tags; a gift name with markup is escaped; keys inside `onclick` are `_icJs`-quoted.
- [ ] **Step 2:** `npx vitest run src/tests/id-checks-edit.spa.test.ts src/tests/id-checks-export.spa.test.ts` -> FAIL.
- [ ] **Step 3:** Implement. Add the `IC-GIFTS CSS` tweaks only inside that marker if needed.
- [ ] **Step 4:** run both plus `spa-xss-guard.test.ts`, `node scripts/check-spa-syntax.js` -> PASS.
- [ ] **Step 5:** Screenshot script, between `// IC-DISC-A SEED` / `// IC-DISC-A SCREENS`: seed a finished check with picks for 5 leaders; add screens `ld-editor-gifts` (editor with the dropdown open) and `ld-gifts-filtered`. Run `node scripts/screenshot-run.js --only=ld-editor-gifts,ld-gifts-filtered --port=4297` (no `:width` = both 390 and 430; `--only=a,b:390` would be one width); look at the shots, layout-lint clean.
- [ ] **Step 6: Commit** `public/index.html scripts/screenshot-run.js src/tests/id-checks-edit.spa.test.ts src/tests/id-checks-export.spa.test.ts` as `feat(disc): gift picks in the editor and export`.

### Task A8: Leaders Gifts tab (after the gate)

**Files:** Modify `public/index.html` (`IC-GIFTS` block only); Test `src/tests/id-checks-gifts.spa.test.ts` (new).

**Interfaces:** `_icGiftMark(p: {primary,secondary,seeking}, key: string): string` per spec §5.2 (inline SVG 12 px; filled dot, half dot, dashed circle, dashed ring when held and seeking; fixed `aria-label` set; coloured by the gift's group; primary wins on conflict); `_icGiftView(rows, gifts, by): { rows; cols }` (by `{kind:'leader'|'gift'|'group', id}`; leader: cols where that leader has any role; gift: leaders with that gift, ordered primary 0, secondary 1, seeking 2 then name; group: that group's cols); `_icGiftBy(kind, id)` and `_icGiftClear()`; `_icGiftHeld(rows, gifts): Record<string, number>` (primary + secondary holders in the shown rows); `renderIdCheckGifts()` fetches `_icGet('/id-checks/gifts')` and `_icLoadOv()` in parallel, rows = overview leaders filtered by `_IC.group`, answered leaders by name then greyed `no answers yet` leaders by name; sticky 132 px name column with `_icChips`; legend above; footer `Held (P+S)`, a 0 gets `.ic-zero` and `aria-label="0, missing"`; the table is inside `.ic-mx`.

- [ ] **Step 1: Failing tests (`loadFns`, gift keys from the live `GIFTS`):** every mark case and its aria-label; primary+seeking gives ring; `_icGiftView` for each `by` kind and ordering; held counts respect the group and tap filters and ignore the no-answers leaders; zero holders flagged; no-answer leaders sorted last with the label; empty roster and empty picks render plain text, no `NaN`/`undefined`; retired gift column hidden unless a shown leader holds it; names/initials escaped.
- [ ] **Step 2:** `npx vitest run src/tests/id-checks-gifts.spa.test.ts` -> FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** run it plus `spa-xss-guard.test.ts`, `node scripts/check-spa-syntax.js` -> PASS.
- [ ] **Step 5:** Screenshots: `node scripts/screenshot-run.js --only=ld-gifts --port=4297` (both default widths), then again with `--login=qo`, each to its own out dir; the matrix scrolls inside `.ic-mx`, page never scrolls sideways; layout-lint allow-list entries only with a reason.
- [ ] **Step 6: Commit** by path as `feat(disc): leaders gifts tab`.

### Lane A review (before merge)

ONE combined reviewer (code + robustness + ponytail) on `git diff feat/leaders-disc...feat/leaders-disc-a`, **deep, Opus** (auth/PII). Brief: spec §4, §5, §10 a-c, the tick-only rule, the non-ticked decrypt, no note leaves `supabase.id-checks.ts`, privacy test, XSS. Task 0 is reviewed here too (`git diff origin/master...feat/leaders-disc`; never the local `master`, which is stale). Findings go to a fresh Sonnet fixer with the diff range.

---

## Lane B: Lifegroups (worktree `C:\Users\ThomasPC\wt\ys-disc-b`, branch `feat/leaders-disc-b`)

SPA code lives only in the `IC-LG` block (`renderIdCheckLifegroups`, `_icLg*`, `_icLgView`, plus the `// IC-DISC-B` script markers). Server code lives in a new `src/services/leader-lifegroups.ts`, the `// ── IC-LG (lane B) ──` slot, the import, the repos, the migration.

### Task B1: migration

**Files:** Create `supabase/migrations/0071_lifegroup_leader_attendance.sql` (provisional number; the merge task re-checks), modify `src/core/schema-version.ts` (`LATEST_MIGRATION`); Test `src/tests/migration-0071.test.ts` (style of `migration-0066.test.ts`: text checks always, real-DB block only where `LINK_TEST_DATABASE_URL` is set).

**Interfaces:** table exactly as spec §6.2 (`leader_id uuid not null references leaders(id) on delete cascade`, `lifegroup_id uuid not null references lifegroups(id) on delete cascade`, `week_start date not null`, `attended boolean not null`, `primary key (leader_id, lifegroup_id, week_start)`, `alter table ... enable row level security`). The comment must not contain `truncate`, `delete`, `drop`, `update`, `insert`.

- [ ] **Step 1: Failing test:** file exists; contains `create table if not exists lifegroup_leader_attendance`, the primary key, both `on delete cascade` FKs, the RLS line; no `concurrently|drop table|drop column|truncate|delete from|update |insert into` in the body (comment included); `LATEST_MIGRATION` equals the highest file number; real-DB block (when env set): insert via a leader and lifegroup, cascade removes rows.
- [ ] **Step 2:** `npx vitest run src/tests/migration-0071.test.ts` -> FAIL.
- [ ] **Step 3:** Write the file and bump `LATEST_MIGRATION` to `'0071'`.
- [ ] **Step 4:** `npx vitest run src/tests/migration-0071.test.ts` and the existing `LATEST_MIGRATION` test (`grep -ln LATEST_MIGRATION src/tests`) -> PASS.
- [ ] **Step 5: Commit** by path as `feat(disc): lifegroup_leader_attendance table`.

### Task B2: entity, repositories, container wiring

**Files:** Modify `src/core/entities/attendance.ts`, `src/repositories/interfaces/entity-repositories.ts`, `src/repositories/supabase/supabase.attendance.ts`, `src/repositories/in-memory/in-memory.repositories.ts`, both `index.ts` exports, `src/repositories/supabase/with-transaction.ts` (`ImportRepoSet`, `bindImportRepos`, the "8 repos" comment), `src/container.ts` (`repos.lifegroupLeaderAttendance`, `init()`, `dedupeReads(..., ['findAll'])`); Test `src/tests/lifegroup-leader-attendance.repository.test.ts`.

**Interfaces:** `LifegroupLeaderAttendance { leaderId: string; lifegroupId: string; weekStart: string; attended: boolean }`; `ILifegroupLeaderAttendanceRepository { init(): Promise<void>; saveMany(rows: LifegroupLeaderAttendance[]): Promise<void>; deleteAll(): Promise<void>; findAll(): Promise<LifegroupLeaderAttendance[]> }`; Supabase: `chunk()` bulk insert with `on conflict (leader_id, lifegroup_id, week_start) do update set attended = excluded.attended`, `deleteAll` = `truncate table lifegroup_leader_attendance`, `findAll` maps `week_start` with `dateOnly`; in-memory: `Map` keyed `leaderId|lifegroupId|weekStart`, deep clones out.

- [ ] **Step 1: Failing tests:** in-memory `saveMany` then `findAll` round-trip; saving the same key twice keeps one row with the latest `attended`; `deleteAll` empties; `findAll` returns clones (mutating a result does not change the store); the Supabase class, given a fake `sql` tag that records the strings, issues one insert per chunk whose text contains `on conflict (leader_id, lifegroup_id, week_start) do update set attended = excluded.attended` (SQL-text assertion; no Supabase unit-test style exists in `src/tests` to copy); `bindImportRepos` result includes `lifegroupLeaderAttendance`.
- [ ] **Step 2:** `npx vitest run src/tests/lifegroup-leader-attendance.repository.test.ts` -> FAIL.
- [ ] **Step 3:** Implement, then `npx tsc --noEmit` (fix every `ImportRepoSet` constructor site, tests included).
- [ ] **Step 4:** the new test plus `import-atomicity.test.ts`, `import.service.test.ts` -> PASS.
- [ ] **Step 5: Commit** by path as `feat(disc): leader attendance repositories`.

### Task B3: import writes leader marks; admin clears

**Files:** Modify `src/services/import.service.ts` (`importGroupCsv` split loop ~690-707, `writeGroupImport` ~838, `makeImportService` ONE trailing optional param `lifegroupLeaderAttendance?: ILifegroupLeaderAttendanceRepository`; ONE name, `lifegroupLeaderAttendance`, is used for the `ImportRepoSet` key, the `writeGroupImport` `repos` field and this param, so call sites and the atomicity mock cannot drift), `src/services/admin.service.ts` (~88-89 reset and ~132-133 clear-service-group: also `lifegroupLeaderAttendance.deleteAll()`; `makeAdminService` is positional (13 args, one test call at `admin.service.test.ts:74`), so the repo is a trailing OPTIONAL parameter, `container.ts:335` passes it, and the test needs a change only where it asserts the clear), `src/container.ts` (pass the repo); Test `src/tests/import.leader-marks.test.ts` (new), `src/tests/import-atomicity.test.ts` (extend), the admin test file that covers reset/clear-service-group.

**Interfaces:** per spec §6.2 pseudo-code: `leaderMembers` collected beside the existing `continue; // leaders are not youth attendees`; after `weeksRan` and `groupRan = youthMembers.some(m => m.attendance.some(a => a === true))`; per leader, `null`/missing marks skipped, only weeks in `weeksRan`, two meetings in one week bucket OR together, the same leader tagged twice ORs; rows keyed `leaderId|lifegroupId|weekStart`; `writeGroupImport` clears with `repos.lifegroupLeaderAttendance.deleteAll()` in the existing first `Promise.all` and saves after `leaders.saveMany` and `lifegroups.saveMany` only `if (leaderMarkRows.size)`; both call sites (the `sql.begin` branch with `r.lifegroupLeaderAttendance`, the in-memory branch with the repo) pass it, and the leader-marks write is guarded by the same `if (repo)` in both branches, so a memory test without the repo behaves like production without it. Leaders stay out of youth stats, `rollRows`, `studentsAdded`, `rowCount`, `grpByStudent`. No cap. No logging of names.

- [ ] **Step 1: Failing tests (fictional fixture: Sample, Dummyton):** leader rows written only for weeks a youth made the group run; `null` skipped, `false` stored as a miss; double-tagged leader ORs; two meetings in one week OR; a second import replaces, never appends; a group where no youth attended any week writes no leader rows; `attendance` shorter than `meetings` and all-null attendance do not throw (Review Focus 2); a new leader (no existing record) and a name-matched leader both get the right id; youth stats identical to a run without the repo (pass no repo -> no leader rows, no error); atomicity: mocked `bindImportRepos`, a `saveMany` spy rejecting once, old leader rows still present after the throw; `POST /admin/reset` and `clear-service-group` empty the table in memory.
- [ ] **Step 2:** `npx vitest run src/tests/import.leader-marks.test.ts src/tests/import-atomicity.test.ts` -> FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** the two files plus `src/tests/import.service.test.ts`, the admin tests, `npx tsc --noEmit` -> PASS.
- [ ] **Step 5: Commit** by path as `feat(disc): lifegroup import keeps leader marks`.

### Task B4: `lifegroupQuads` and the pure builder

**Files:** Modify `src/services/access-control.ts` (append `lifegroupQuads`), Create `src/services/leader-lifegroups.ts`; Test `src/tests/leader-lifegroups.test.ts`.

**Interfaces:** `lifegroupQuads(name: string, structure?: StructureScope): Quad[]` per spec §6.10 (`groupScopeOf(name).quads` when non-empty; else quads whose gender is in `sc.genders` and whose grades intersect `sc.grades`; no grade and no Junior/Senior word falls to both bands, like `lifegroupNameVisible`). `buildLeaderLifegroups(input: { rows: LifegroupLeaderAttendance[]; lifegroups: { id: string; name: string }[]; leaders: { id: string; name: string; gender: string | null; grades: number[] }[]; own: ReadonlySet<string>; q: Quad | null; structure?: StructureScope }): { lifegroups: { id; name; visiting: boolean; onRoll: number; weeksMet: number; attendedSum: number }[]; leaders: { leaderId; name; groups: Quad[]; visitor: boolean; cells: { lifegroupId; met: number; attended: number }[]; overall: { met: number; attended: number }; missedInARow: number; flagged: boolean }[] }`. `rows` already windowed and active-only; `leaders` is the visitor pool (withGrades, active); `own` is the id set of `scopedActive`. Algorithm exactly as spec §6.3-6.5, §6.8, §6.10: all numbers computed from ALL rows first; `weekAtt` for overall (weeks once); streak newest-first until a true; `flagged = n >= 3`; `Q` null -> every leader with a row, every group with a row, visitor/visiting false; with `Q`: rows = own with rows plus visitors (not in own, a true row in a group of `groupCols`), columns = `groupCols` plus `visitedCols` (`visiting: true`), cells trimmed to returned columns, footers untrimmed; visitor with `leaderQuads` `[]` keeps `visitor: true`, `groups: []`; `ponytail:` comment on `weeksMet` ceiling.

- [ ] **Step 1: Failing tests (spec §10 d, e, f):** (d) groups A and B both meet week 1 (attended A only) and B alone in week 2 (missed): cells A 1/1, B 0/2, Overall 1 over 2; attending both the same week counts once. (e) newest first miss,miss,miss,attend gives 3 and flagged; miss,miss,attend gives 2 not flagged; attend in B while A missed the same week ends the streak; four misses gives 4; weeks with no row are not counted. (f) a Snr leader with an attended row in a Jnr group is a `visitor` under `g79` with own `groups`; on the roll but never attended is NOT a visitor; the visited group is a `visiting` column only when a listed leader attended it; `overall`/`flagged` identical with the filter on and off; cells equal on the intersection of columns; visitor with `[]` quads; footer `onRoll`, `weeksMet`, `attendedSum` from all rows whatever the filter; a leader spanning both brackets listed once. `lifegroupQuads`: `Junior Girls - Sample`, `Grade 9 Guys - Dummyton`, `Senior Mixed - Sample`, a name with neither (both bands). Empty `rows` returns empty arrays, no NaN.
- [ ] **Step 2:** `npx vitest run src/tests/leader-lifegroups.test.ts` -> FAIL.
- [ ] **Step 3:** Implement. `leader-lifegroups.ts` takes plain arrays and must not name `IdCheckRepository`, `idChecks` or `makeIdCheckService`; it exports `LgQuery` (the Zod schema, used by B5).
- [ ] **Step 4:** run it, `npx vitest run src/tests/id-check.privacy.test.ts` (if it fails on the new file, add the file to `OWN` on its own line, away from lane A's lines) and `npx tsc --noEmit` -> PASS.
- [ ] **Step 5: Commit** by path as `feat(disc): lifegroup builder and lifegroupQuads`.

### Task B5: `GET /id-checks/lifegroups` service

**Files:** Modify `src/services/id-check.service.ts` (the `// ── IC-LG (lane B) ──` slot, interface line, four new `deps` declared OPTIONAL in the type: `lifegroupLeaderAttendance?`, `lifegroups?`, `lifegroupWeeks?`, `sessions?`; `lifegroups()` throws `new Error('not wired')` only when one is missing, and the container always passes all four, so Task 0's and lane A's `makeIdCheckService({...})` test constructions keep compiling after the merge; B does not edit lane A's or Task 0's test files), `src/container.ts` (pass them); Test `src/tests/id-check.lifegroups.test.ts` (new; service-level plus an HTTP block through `startMemoryServer({ idChecks: 'on' })`).

**Interfaces:** `lifegroups(a, q: unknown)`; `LgQuery` (defined and exported in `leader-lifegroups.ts`, B4, so no schema line is added near the top of `id-check.service.ts`) `= z.object({ term: z.enum(['current','previous']).default('current'), group: z.enum(['all','g79','b79','g1012','b1012']).default('all') })` through the file's `parse()` (not `.strict()`; invalid -> 400, fixed message). Steps per spec §6.3: `assertOn`, `assertCan('idcheck:use')`; `Q` = `a.quad` for quad oversight (param ignored) else `q.group` (`all` = null); one `Promise.all` of attendance rows, lifegroups, `leaders.findActive()`, settings, sessions, lifegroup weeks, `scopedActive`; drop every row whose leader is not active before any count; terms exactly as `lifegroup-stats.service.ts` ~100-125 (`saturdayOf(sessionDate, serviceDayOfWeek)`, fallback to week rows when there is no service data, `computeTerms(dates, termGapDays)`, `inRange`); `previous` with no previous term gives an empty reply and no error; then `buildLeaderLifegroups`. Reply `{ terms: { current, previous }, viewerQuad, lifegroups, leaders }`. No ID-check entry, tick or initials in the reply.

- [ ] **Step 1: Failing tests (spec §10 b, e service, g):** quad oversight `g79` gets only own leaders plus visitors; `?group=b79` ignored; the connected-student-only and `Leader.grades`-only leaders both appear (shared `scopedActive`); leader with no gender/grades absent for it, present for admin under All; an inactive leader with attended rows in a Jnr group is absent from rows, visitors and `onRoll`, under `all` and `g79`; two terms seeded through sessions: `term: 'current'` streak stops at the term start (no row older than the term counted); `term=previous` with only one term returns empty `lifegroups`/`leaders` and 200; no service data falls back to week rows; invalid `term`/`group` = 400 with no echoed value; `quad`/`leader`/`checkin` 403; module off 404; the serialised reply has no `note`, no entry id, no initials key; cells trimmed to returned columns while `overall` is not.
- [ ] **Step 2:** `npx vitest run src/tests/id-check.lifegroups.test.ts` -> FAIL.
- [ ] **Step 3:** Implement (the method stays a thin orchestrator; no logic duplicated from `leader-lifegroups.ts`).
- [ ] **Step 4:** the new file plus `id-check.service.test.ts`, `id-check.overview.test.ts`, `route-floor.test.ts`, `route-registration.test.ts`, `write-scope-walk.test.ts`, `id-check.privacy.test.ts`; `npx tsc --noEmit` -> PASS.
- [ ] **Step 5: Commit** by path as `feat(disc): lifegroups route`.

### Task B6: Lifegroups tab (SPA)

**Files:** Modify `public/index.html` (`IC-LG` block only, plus `IC-LG CSS` sub-block if a tweak is needed), `scripts/screenshot-run.js` (only between the `IC-DISC-B` markers); Test `src/tests/id-checks-lifegroups.spa.test.ts` (new).

**Interfaces:** `renderIdCheckLifegroups()` fetches `_icGet('/id-checks/lifegroups?term=' + _IC.lgTerm + '&group=' + g)` (`g` = `_IC.group`) and `_icLoadOv()` in parallel; two buttons This term / Last term (`_icLgTerm(t)`, second disabled when `terms.previous` is null, window dates as `fmtDay(start) + ' to ' + fmtDay(end)`); sort buttons Name / Lowest first (`_icLgSort(rows, mode)` pure: `name` by `localeCompare`; `lowest` = flagged first, then ascending `overall.attended / overall.met` (met 0 last), ties by `missedInARow` descending, then name); `_icLgView(data, by)` pure (`by` `{kind:'leader'|'lifegroup', id}`; leader -> that leader's groups as columns; lifegroup -> leaders with a cell there); `_icLgBy(kind, id)`, `_icLgClear()`; cell `attended/met` text always printed, class `ic-lg-g` at >= 0.75, `ic-lg-a` at >= 0.5, else `ic-lg-r`, empty when `met = 0`; leader cell: sticky name column holding name, `_icChips`, the `pill bad` `missed last N` plus a `⚠` with `aria-label="Missed N in a row"`, and a group badge for visitors (`?` badge when `groups` is empty); Overall second column; `visiting` headers use `.ic-lg-visit`; footer `${onRoll} / ${(weeksMet ? attendedSum / weeksMet : 0).toFixed(1)}`; table in `.ic-mx`.

- [ ] **Step 1: Failing tests (`loadFns`):** colour thresholds at 0.75/0.5 and the empty cell; footer text including `weeksMet = 0`; `_icLgSort` both modes with ties and met 0; `_icLgView` both kinds; term disabled state; visitor badge for each case; flagged pill/aria; names and initials escaped; empty reply draws a plain message, no `NaN`/`undefined` (Review Focus 3); a 60-char unbroken name gets the ellipsis class, not a wider column.
- [ ] **Step 2:** `npx vitest run src/tests/id-checks-lifegroups.spa.test.ts` -> FAIL.
- [ ] **Step 3:** Implement. Server stays the source of every figure; the SPA only colours and formats.
- [ ] **Step 4:** run it plus `spa-xss-guard.test.ts`; `node scripts/check-spa-syntax.js` -> PASS.
- [ ] **Step 5:** Screenshots: seed (between `IC-DISC-B SEED`) a group import with 12 or more lifegroups, a flagged leader, a Snr visitor in a Jnr group (through `POST` of the import payload, fictional names); screens `ld-lg`, `ld-lg-visitor`, `ld-lg-filtered` via `node scripts/screenshot-run.js --only=ld-lg,ld-lg-visitor,ld-lg-filtered --port=4298` (both default widths), then again with `--login=qo`, each to its own out dir; the matrix scrolls inside `.ic-mx`, the page does not; lint clean or allow-listed with a reason.
- [ ] **Step 6: Commit** by path as `feat(disc): lifegroups tab`.

### Lane B review (before merge)

ONE combined reviewer (code + robustness + ponytail) on `git diff feat/leaders-disc...feat/leaders-disc-b`, **deep, Sonnet** (data migration). Brief: spec §6, §10 d-g, migration additivity and the provisional number, the import transaction and rollback, week de-dup, null rule (D2, D5), the visitor pool and quad oversight leakage (only names), no cap added. Findings go to a fresh Sonnet fixer.

---

## Task M: merge, renumber, one SW bump

Run in `C:\Users\ThomasPC\wt\ys-disc` (branch `feat/leaders-disc`).

- [ ] **Step 1:** `git merge feat/leaders-disc-a`, then `git merge feat/leaders-disc-b`. Text conflicts are EXPECTED (see "Merge plan" above): the `id-check.service.ts` import block, the interface slots, the screenshot-script markers, `entity-repositories.ts`, possibly `id-check.privacy.test.ts`. Resolve each by keeping both sides, then `node scripts/check-spa-syntax.js` and `npx vitest run src/tests/id-check` before going on.
- [ ] **Step 2:** `git fetch origin master && git merge origin/master` (resolve), THEN `ls supabase/migrations/*.sql | tail -1` and `head -1 public/sw.js` to pick the numbers (the local `master` ref is stale: never read it). If `0071` is taken, `git mv` the migration to the next free number and update `migration-<N>.test.ts` (file name and the path inside), `LATEST_MIGRATION`.
- [ ] **Step 3:** Bump `public/sw.js` line 1 `const CACHE` to the next free `ysc-vN` after `origin/master`'s (today `ysc-v206`; the highest number must be in the final commit).
- [ ] **Step 4:** Full gate: `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js` -> all green (this also runs `spa-xss-guard`, `route-registration`, `route-floor`, `write-scope-walk`, `id-check.privacy`, the `LATEST_MIGRATION` test).
- [ ] **Step 5: Commit** `public/sw.js supabase/migrations src/core/schema-version.ts` (plus any renamed test) as `chore(disc): next free migration and SW number`. Remove the two lane worktrees afterwards (`git worktree remove`).

## Task D: docs before ship, then SHIP-READY.md

**Files:** Modify `docs/areas/id-checks.md`, `docs/areas/security.md`, `docs/areas/connection-audit-import.md` (the lifegroup/import area doc), `src/api/CLAUDE.md`, `docs/areas/spa-ui.md`, `docs/areas/roles-terms.md`, `docs/areas/open-items.md`, root `CLAUDE.md`, `supabase/migrations/CLAUDE.md`; create `SHIP-READY.md` content (the file exists on master: append a Leaders Discipleship section, do not replace other rounds).

- [ ] **Step 0: visitor count.** Spec §6.2 needs one count-only query (no names) on `connection_audit_sources`: the number of distinct leader names tagged `(leader)` in groups of BOTH brackets. Claude has no prod access, so ask Thomas (through the coordinator, who routes it to the "home server" session) for that single number. Step 4 records it in `open-items.md`; if it is 0, say visitors will not show in practice; if it is not available, write "not measured" and keep it as an open item. Do not block the docs on it.
- [ ] **Step 1: `docs/areas/id-checks.md`:** rename and three tabs; the three routes; rewrite the "Tick-only rule" bullet that ends "so the API never confirms who has records" (still true for records; the overview lists every in-scope active leader with status, last finished-check date and oversight initials; dated ruling 8 Dec 2026, Thomas); `picks` in entry content; section order; the picks route and why it decrypts for a non-ticked viewer; the two `Answered` helpers pair.
- [ ] **Step 2: `docs/areas/security.md`:** the 8 Dec ruling (overview shows every in-scope leader and initials; picks readable by in-scope oversight whether or not ticked; notes tick-only; Jnr/Snr visitors by name for quad oversight; nothing else rides with them); `GET /id-checks/gifts` as the single deliberate non-ticked decrypt and the picks-only seam; the overview does not reveal an open check but the gifts reply's `checkedOn` may.
- [ ] **Step 3: `docs/areas/connection-audit-import.md`:** the import stores leader marks (table, rule, rebuild, null = not on the roll, D2/D5, group-ran rule); the report is a full replace so Last term is empty when the report starts this term; the current term ends at the last valid service Saturday so the newest group week can fall outside (accepted).
- [ ] **Step 4:** `src/api/CLAUDE.md` (ID Checks row gains the three routes), `docs/areas/spa-ui.md` (replace the line quoting "Showing leaders ticked for this login.", the Start-of-year count note, tabs, group filter), `docs/areas/roles-terms.md` (quad oversight sees its group on Leaders Discipleship, including Jnr/Snr visitors), `docs/areas/open-items.md` (gift list owner, leader-null-mark outcome, the count-only visitor query: distinct leader names tagged in groups of both brackets; if 0 say visitors will not show in practice), root `CLAUDE.md` (next free migration, SW number, ID Checks row -> Leaders Discipleship), `supabase/migrations/CLAUDE.md` (the new migration).
- [ ] **Step 5: `SHIP-READY.md`:** what changed, migration number and the "snapshot prod first (adds a table)" note, SW number, post-deploy checks (build log `Database up to date`, `/sw.js` line 1, `/health` `schema.current`, `curl` each of the three new paths for a JSON 401), rollback (Vercel Instant Rollback; the table is left unused), owed items (phone look). No ship step, no ship command.
- [ ] **Step 6:** `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js` -> green. **Commit** the docs by explicit path as `docs(disc): leaders discipleship before ship`.

## Review matrix and final gates

| # | Pass | Scope | Depth / model |
|---|---|---|---|
| 1 | Lane A combined reviewer (code + robustness + ponytail), Task 0 folded in | `feat/leaders-disc...feat/leaders-disc-a` (+ Task 0 diff) | deep, **Opus** (auth/PII) |
| 2 | Lane B combined reviewer (code + robustness + ponytail) | `feat/leaders-disc...feat/leaders-disc-b` | deep, **Sonnet** (data migration) |
| 3 | Seam `/code-review high` | the merged diff `origin/master...feat/leaders-disc`, run once after Task M | high |
| 4 | Thermonuclear quality pass | merged diff | Sonnet |
| 5 | Ponytail on changed files only | merged diff file list | Sonnet/Haiku |
| 6 | Impeccable (UI changed) | the three tabs, editor dropdown, group bar | once |
| 7 | PII scan | diff, fixtures, tests, screenshots, logs: no real names, ids only | once |

**Total reviewer passes: 7** (2 lane reviewers, 5 final gates run once each). No per-task reviewers. Also, not reviewers: one screenshot run and `superpowers:verification-before-completion`.

- [ ] **Gate: one screenshot run after the final merge**, `node scripts/screenshot-run.js <outDir> --widths=390,430,820,1280 --port=4296` (phone 390 and 430, iPad 820, PC 1280; the `--widths`, `--port` and `--login` flags are Task 0.3 additions, the run is invalid if `index.json` lacks a width), all three tabs as admin and again with `--login=qo` into a second out dir (quad oversight; no group buttons, `Jnr Girls only (your group).`), the editor with the dropdown open, a gift-filtered state, Lifegroups with a visitor column. Pass criteria: `layout-lint` clean or allow-listed with a reason; each matrix scrolls sideways inside its `.ic-mx` box and the page never scrolls sideways; group buttons on one line at 390; look at every shot.
- [ ] **Gate: verification-before-completion:** fresh `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`, outputs read before any "done" claim.
- [ ] Findings from gates 3-7 go to a fresh Sonnet fixer with the diff range; after fixes re-run only the affected test files and the full gate once.

## Self-review notes

- Spec coverage: §3 T0.1/T0.3; §4.1-4.4 T0.1, A5, A6; §4.5-4.9 A2, A3, A7; §5 A1, A4, A5, A8; §6.2 B1-B3; §6.3-6.10 B4, B5; §6.12 B6; §8 screenshot steps; §9 T0.1 (routes), M (numbers), D (docs); §10 a-c A5/T0.1, d-f B4, g spread over B3, B5, A3, A5 and the Task M full run.
- Out of scope respected (§7): no write route for leader attendance, no change to `idcheck:assign`, rhythm, `statusOf`, `dueOn`, no push or feed item.
