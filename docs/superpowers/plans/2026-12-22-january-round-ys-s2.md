# January round, lane ys-s2: alert, count and hidden-student screens (Y4, C5, Y13b, Y3, Y25)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** Is it working? shows old lists and students with no grade, dismissed lines return, and Connect counts active leaders only.

**Architecture:** Reads the fields lanes ys-a, ys-b and ys-c added. One new row, one new sheet, one new section in an existing map.

**Tech Stack:** One inline script in `public/index.html`, tested with vitest through `src/tests/helpers/extract-fn.ts`

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\ys-s2`, branch `jan/ys-s2`. **Builder:** Sonnet, high. **Reviewer:** Sonnet, standard. **Runs beside:** any console lane. Starts after ys-a, ys-b, ys-c and ys-s1 are merged.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read `docs/areas/spa-rules.md` before the first edit. You are the only builder in `public/index.html`. Run `node scripts/check-spa-syntax.js` after every edit of it.
- No contractions inside single-quoted JS strings; `esc()` every piece of data; no bigger buttons, one line per row; do not bump `ysc-vN` (the close lane does).
- Test files pull functions by name (`loadFns(NAMES, …)`): when a function starts to call a new helper, add the helper's name to the end of `PIN_FNS` in `src/tests/helpers/extract-fn.ts` (callers first), and every test that loads the function gets it.
- `src/tests/baseline-modules.spa.test.ts` compares the shape of Home, Bus and Setup exactly. If it goes red, regenerate with `UPDATE_BASELINE=1 npx vitest run src/tests/baseline-modules.spa.test.ts` only when the diff is a change you meant.
- Approved pictures: `C:\dev\review-2026-12-22\proto\ys`. Prototype code, for looks and words only: `git -C C:\Users\ThomasPC\wt\ys-proto diff 199e07ea -- public/index.html`.

**Consumes:** `LINK.status.staleLists?: { kind: 'roster'|'groups'|'services'|'flows'; takenAt: string }[]` and `mirrors` (ys-a); `/admin/reconcile/latest` → `absent: string[]` (ys-b); `leaderActive: boolean` on `/connections` rows (ys-c).

## Review Focus

- An older server reply with no `staleLists` or no `absent` (Tasks 1, 2).
- The church PC offline and the lists old: the row greys like its neighbours (Task 1).
- A dismissed line whose read failed must stay dismissed (Task 3).
- A leader's own list on Connect still shows students of an inactive leader (Task 4).
- A student with neither grade nor gender: one row, both chips (Task 5).

---

### Task 1: Y4 the "Elvanto lists" row

**Files:** Modify `public/index.html` (`_ahRows` 13118); Test `src/tests/admin-status.spa.test.ts`. Pictures `y4-before.png`, `y4-a.png`, `y4-a2.png`.

- [ ] **Step 1: failing tests** on `_ahRows(st, now)`, second row, after Church PC: `staleLists: []` → `{ s: 'ok', label: 'Elvanto lists', short: 'Up to date' }`; groups 2 days 3 h old → `s: 'bad'`, short `Lifegroups 2 days old`, text `Lifegroups not updated since <_lkSeen(takenAt)>.`; groups 13 h old → short `Lifegroups not updating`; roster 3 days and flows 13 h → short `People 3 days old, Flows not updating`, text one sentence per kind; `staleLists` missing → `s: 'off'`, short `Not reported`. `_awHtml`: a bad row's click is `_awOpen('log','Elvanto lists')`. The existing "six Health rows" case becomes seven and its fixtures gain `staleLists: []`.
- [ ] **Step 2:** fails. **Step 3: build.** Days = `Math.floor((now - Date.parse(takenAt)) / 864e5)`; 2 or more says "N days old". Names `{ roster: 'People', services: 'Services', groups: 'Lifegroups', flows: 'Flows' }`. Pass `rep = 1` so the offline greying applies.
- [ ] **Step 4:** `npx vitest run src/tests/admin-status.spa.test.ts` passes. **Step 5:** commit: `feat(admin): Is it working? shows old Elvanto lists (Y4)`.

### Task 2: C5 who was left out

**Files:** Modify `public/index.html` (`elWho`, the `sec` map 9142); Test `src/tests/reconcile.spa.test.ts`.

- [ ] **Step 1: failing test**: `elWho('recon-lifegroup-absent')` with `absent: ['Grade 9 Boys <b>']` opens a sheet titled `Lifegroups not in the Friday file` with that name escaped; `absent` missing → `Nobody now.` as for the other sheets. **Step 2:** fails. **Step 3:** one line in the map: `(d.absent || []).map((g) => li(esc(g)))`. **Step 4:** passes. **Step 5:** commit: `feat(admin): name the lifegroups left out of the Friday file (C5)`.

### Task 3: Y13b a dismissed line comes back when its problem does

**Files:** Modify `public/index.html` (`_attnLoad` 5448); Test `src/tests/needs-attention.spa.test.ts` (its ATTN names list).

**Interfaces – Produces:** `_attnForget(a, src)`: `a` = the fresh counts, `src` = `{ errors, unsent, unclear, waiting, offline, dnc, fix, needsYou }`, each true when the reply that line is counted from was read successfully.

- [ ] **Step 1: failing tests**: offline dismissed (stored `{ offline: 1 }`), a good status reply with the console online → the key is gone, and offline again shows the line; the same with the status reply `null` → the key stays; `errors: 3` stored and `/admin/errors` answers `[]` → deleted; the line still present → kept; a role that never reads a source (null) → kept.
- [ ] **Step 2:** fails. **Step 3: build.** In `_attnLoad`, after `_attn` is set and before `_attnPaint()`: `_attnForget(_attn, { errors: errs, unsent, unclear, waiting: acts, offline: st, dnc: st, fix: setup, needsYou: ik })`. Check in `_attnCounts` which reply each count really comes from and use that. The helper takes the keys of `_attnLines(a)`, deletes each stored key whose source is not null and whose line is absent, and writes storage only when something changed, inside the same `try` as `_attnDismiss`.
- [ ] **Step 4:** passes. **Step 5:** commit: `fix(home): a dismissed line returns when the problem does (Y13)`.

### Task 4: Y3 counts on Connect and Home

**Files:** Modify `public/index.html` (`loadConnectData` 6168, `connectedStudentIds` 6227, `_connSet` 5589); Tests: the files that cover the Connect and Home counts (`grep -ln "_connSet\|connectedStudentIds\|renderConnectView" src/tests/*.ts`).

- [ ] **Step 1: failing tests**: a student whose only row has `leaderActive: false` is in "Students not Connected" and not in the connected count; with a second row `leaderActive: true` they are connected; a row with no `leaderActive` (older cached copy) counts as connected; `_aS.allocs` still holds every row, so the leader's own list is unchanged; the admin Home count agrees.
- [ ] **Step 2:** fails. **Step 3: build.** In `loadConnectData` also set `_aS.offLeaders = new Set(connectsRaw.filter((a) => a.leaderActive === false).map((a) => a.leaderId))`. `connectedStudentIds` keeps an id when one of its `_aS.allocs[id]` leaders is not in `(_aS.offLeaders || new Set())`. `allocs` is already changed in place when a connection is added or removed, so nothing else needs an update. `_connSet` skips rows with `leaderActive === false`.
- [ ] **Step 4:** passes. **Step 5:** commit: `feat(connect): connected means an active leader (Y3)`.

**Added after the ys-c review (22 Dec), same commit as this task:**
- [ ] The lifegroup line of the Follow Up card (`grpTitle` list, near index.html:5773) says "Everyone was seen" when its list is empty. Since Y10 a group that sent no report lists nobody, so that can be false: change the words to "Nobody marked away". The Friday line keeps its words.
- [ ] Edit leader (near index.html:6061): add `'/connections'` to its `Cache.del('/leaders', '/overview')`, so Connect and Home count a leader turned off at once.

### Task 5: Y25 hidden students are findable

**Files:** Modify `public/index.html` (`_stuSearchable` 7349, `_awModel` 13162, `_awHtml` 13171, `_awOpen` 13222, the Is it working? loaders near 8878); Tests `l4-students.spa.test.ts`, `admin-status.spa.test.ts`. Pictures `y25-before.png`, `y25-a.png`, `y25-a2.png`.

- [ ] **Step 1: failing tests**: `_stuSearchable` keeps a grade 9 student called the same as an active leader, drops that name with `grade: null`, still drops `(Leader)` names; `_awHtml` with `ng` of 1 → `1 student has no grade or gender`, of 3 → `3 students have no grade or gender`, amber, `_awOpen('ng')`; of 0 or null → no line; the sheet: title `No grade or gender`, one row per student by name, chips `No grade` and/or `No gender`; graduated students are left out.
- [ ] **Step 2:** fails. **Step 3: build.** Put the name rule in one small function that takes a student and the leader names; `_stuSearchable` and the new count both use it. Rule: not a role suffix, and (`s.grade != null` or the name is not a leader's). `_aw.ng` = `/students` rows with no grade or no gender and no `graduatedAt` that pass it. `_sS.leaderNames` is only filled on the Students page, so load `/students` and `/leaders` together with the page's other loaders (`API.get`), repainted with `_awPaint()`; a failed read leaves `null`. Sheet row: `<div class="li"><div class="li-body">NAME</div><span class="chip c-neutral">No grade</span></div>`.
- [ ] **Step 4:** passes. **Step 5:** commit: `feat(admin): students with no grade or gender are listed (Y25)`.

### Task 6: pictures and docs

- [ ] Screenshot steps for screens that have none: `admin-working-stale` (status reply with groups 2 days old), `admin-working-stale-sheet`, `admin-nograde-sheet`. Run them at 390 into `C:/dev/review-2026-12-22/shots/ys-s2`, open them, layout check 0. Docs: `docs/areas/spa-ui.md` (new row, new sheet; for lane ys-c: connected means an active leader, and "Not at a lifegroup" lists only students marked away); `docs/areas/error-log-reconcile.md` (dismissed lines; for lane ys-b: a group's own leaders are not "missing", and `recon-lifegroup-absent`). Commit: `test(shots): old lists and no grade; docs`.

### Lane done

`npx tsc --noEmit`, `node scripts/check-spa-syntax.js`, `npx vitest run src/tests/spa-xss-guard.test.ts` and every file named above. Report commits, anything left out.
