# Spec review (Sonnet): leaders-discipleship-spec.md, all but 4.1-4.3 and 5.7

Read against: import.service.ts (importGroupCsv, writeGroupImport), attendance.ts, lifegroup-stats.service.ts, terms.ts, access-control.ts, with-transaction.ts, container.ts, migrations/CLAUDE.md, import-atomicity.test.ts, parseGroupCSV in public/index.html. Rulings and D1-D4 not argued.

Checked and fine: migration is additive (new table, no change to shipped tables, old code ignores it, old `truncate lifegroups cascade` empties it); rebuild runs inside the same `sql.begin` as the lifegroup clear, after `leaders.saveMany` and `lifegroups.saveMany` so both FKs hold; leader matching reuses the import's own `leadersToWrite`/`existingLeaderByName` (same id); the term recipe equals lifegroup-stats (`computeTerms` + `inRange`); 6.4 and 6.5 pseudo-code have no off-by-one (4 misses = 4, attend ends the streak, ISO sort); the 6.4 example and test (d) agree (A 1/1, B 0/2, overall 1/2); no `OPEN` entry or regex edit is needed for the three GETs (`Cache.del('/id-checks')` already matches `/id-checks/...` and `?` forms).

Counts: 1 blocker, 9 should, 7 nit.

## Blocker

**B1. §6.2 "null = not on the roll" cannot be settled by the planned check.**
Problem: the spec says the builder re-confirms with a *fictional fixture* and one local import, and that "only a sample can answer" whether a null sits inside a leader's active run. A fictional fixture contains whatever its author types, so it answers nothing about real data. D2 only proves cells are Y/N/'-' ('-' 10859 vs Y+N 1386, i.e. '-' is ~89% of leader cells), not that '-' never means "not marked while on the roll". `parseGroupCSV` maps blank and '-' to the same `null`. If leaders who miss are left '-', 6.5 under-flags and the Overall ratios are inflated; this is the headline feature.
Fix text (replace the last two sentences of the "Format check" bullet): "One question the fixture cannot answer: does a null inside a leader's active run mean 'not on the roll' (assumed; nulls skipped) or 'not marked'? Before planning, run ONE count-only query on `connection_audit_sources` (source `group`, 2026), no names read: for each leader row (name contains the leader tag) take the cell array, find the first and last non-'-' index, and count '-' cells strictly between them; report (leader rows with at least one inside-run '-', total inside-run '-' cells, total Y+N cells). If inside-run '-' cells are more than 10% of Y+N, switch the rule to 'a null after the leader's first mark = false' (and test it); otherwise keep the skip rule. Record the numbers in STATUS.md as D5." Keep the fictional fixture only for the code test.

## Should

**S1. §6.2 / §9 import service wiring is missing; 37 call sites.**
Problem: the spec adds `leaderAttendance` to `writeGroupImport`'s repos, but never says how `makeImportService` receives the new repo. It is positional (`container.ts:330`) and has 37 call sites (mostly tests). A required param breaks them all; an optional one silently skips the write when forgotten. `import-atomicity.test.ts` mocks `bindImportRepos` and snapshots repos; the new repo must be in both. `with-transaction.ts` comment says "8 repos".
Fix text (add to the `writeGroupImport` bullet): "`makeImportService` gains ONE trailing optional param `leaderAttendanceRepo?: ILifegroupLeaderAttendanceRepository` (after `groupIds`), so the 37 existing callers compile; `container.ts` always passes it, and the service writes leader rows only `if (leaderAttendanceRepo)`. `ImportRepoSet` and `bindImportRepos` gain `lifegroupLeaderAttendance` (update the '8 repos' comment). Update `import-atomicity.test.ts`: its `bindImportRepos` mock returns the new in-memory repo and its snapshot/restore covers it."

**S2. §6.3 "group ran" differs from the youth rule in one case.**
Problem: youth `lifegroup_attendance`/`ensureWeek` rows exist only when at least one youth has `attendedWeeks.size > 0` (the `continue` at import.service.ts ~735). `weeksRan` (the set the spec reuses) is built from *any* non-null youth mark, so a group whose youth are all marked N all report (or whose youth all attended 0 weeks) has `weeksRan` non-empty but no youth week rows. Leaders would show met/attended for a group the youth stats say never ran.
Fix text (6.2 pseudo-code, before the leader loop): "`groupRan = youthMembers.some(m => m.attendance.some(a => a === true))`; if `!groupRan`, write no leader rows for this group (same condition under which the youth path writes week rows). Add to test (g): 'a group where no youth attended any week writes no leader rows'." Also update the 6.3 "Group ran" bullet to say this.

**S3. §6.3 step 3 reads `lifegroupWeekRepo` but step 4 never uses it; fallback differs from the youth stats.**
Problem: lifegroup-stats falls back to `weekStartById.values()` (all lifegroup weeks) when there are no valid sessions. The spec falls back to "the rows' `weekStart`s" (leader rows only), which can give different term boundaries from every other tab (a gap week that only youth had). The weeks repo is then read for nothing.
Fix text (step 4): "falling back to `lifegroupWeeks.map(w => w.weekStart)` (exactly lifegroup-stats), not the leader rows". Also say `svcDow = settings.ministryConfig.structure.serviceDayOfWeek` (undefined in the spec today).

**S4. §6.3 / §6.10 which leader set and which grades.**
Problem: (a) step 3 reads `leaders.findActive()` but 6.10 says "own = in-scope leaders" without the §4.1 `withGrades` union. A leader only on groups named "Junior Girls - X" gets no grade from the import (`gGrade` null), so `leaderQuads` is `[]` and they are never "own" for any filter. (b) The visitor pool must be ALL active leaders, not `inScope`-filtered: for quad oversight every visitor is by definition out of scope, so applying `inScope` to the pool (a natural reading of step 3) returns zero visitors and fails test (b)/(f). (c) a leader with `leaderQuads = []` who attended a Q group would be flagged `visitor: true` with an empty badge.
Fix text (6.10, under "Algorithm"): "`pool` = every active leader with rows in the window, each given `withGrades` (the same helper as 4.1/5.7; one shared `scopedLeaders` function for all three routes). `own` = pool where `leaderQuads(l)` includes Q. `visitors` = pool minus own with an attended row in a groupCol; the pool is NOT filtered by `inScope` (for quad oversight `own` already equals `inScope`). A visitor whose `leaderQuads` is `[]` keeps `visitor: true`, `groups: []`; the SPA draws a '?' badge. Test it."

**S5. §6.3 reply: `cells` leak out-of-view groups for quad oversight; test (f) conflicts.**
Problem: "cells: only groups the leader has rows in" includes groups that are not in `columns` (a visitor's own Snr groups where they never attended another listed group, or any on-roll-but-missed group). For quad oversight that sends ids and counts of lifegroups whose names the login is not meant to see, and 6.9's "a leader shows only their groups" would then draw columns the page has no name for. Test (f) says cells are identical filter on/off, which contradicts trimming.
Fix text: "`cells` holds only entries whose `lifegroupId` is in `lifegroups[]` (the returned columns); `overall`, `missedInARow`, `flagged` are still computed from ALL rows and never trimmed. Test (f): compare cells by `lifegroupId` on the intersection, and assert `overall`/flag are identical on/off." Also say 6.8 footers are not trimmed (the ruling already exposes the visited group by name).

**S6. §6 has no SPA design: scroll box, sticky column, CSS commit, function names.**
Problem: only §5.1 says "horizontally scrolling wrapper, sticky first column". §6 never says the Lifegroups matrix scrolls inside its box (the page is `.pg` 680 px with `overflow-x: clip`, so an unwrapped wide table is cut off, not scrolled), names no render function, no state/CSS, where Overall/flag/sort/term/footers sit, nor that the cell colours and grey-italic class are new CSS (frozen style block = a `shared:` commit, spa-rules).
Fix text (new 6.12): "SPA: `renderIdCheckLifegroups()` fetches `_icGet('/id-checks/lifegroups?term=' + _IC.lgTerm + '&group=' + g)` and `_IC.ov` in parallel. The table sits in `<div class="ic-mx">` (`overflow-x:auto; -webkit-overflow-scrolling:touch; max-width:100%`), `table{min-width:max-content}`; first column sticky at 132 px with opaque background and holds name, initials chips, and below them the 'missed last N' pill and the group badge; Overall is the second column (not sticky); one column per lifegroup, header text wraps to at most 2 lines; footer row `onRoll / avg`. The page itself must not scroll sideways (check at 390 and 430; layout-lint (a)/(b) allow-list reviewed, not hidden). Cell colour classes `ic-lg-g/a/r` and `.ic-lg-visit{font-style:italic;color:var(--muted)}` plus `.ic-mx` are one `shared:` commit with the gifts matrix CSS. The same `.ic-mx` wrapper is used for 5.1." Add to `scripts/screenshot-run.js` a Lifegroups screen with 12+ lifegroups so the scroll box is exercised.

**S7. §6.8 `onRoll` counts leaders the table never lists.**
Problem: "all leaders with rows" includes inactive leaders (rows are kept, 6.2 last bullet), so the footer can exceed the visible rows.
Fix text: "`onRoll` and `avgAtMeeting` count active leaders only (drop rows of an inactive or deleted leader before aggregating)." Applies to 6.4/6.5 too (they are per listed leader, so no change).

**S8. §10 (d)-(f): the pure function has no signature, and one assertion cannot be unit-tested.**
Problem: `buildLeaderLifegroups(...)` is never defined, so (d)-(f) cannot be written from the spec. (e)'s last clause ("streak never reads outside the selected term") needs the window filter, which is in the service (step 4), not the pure function. (g)'s "a failed import leaves the old rows (transaction)" cannot run on a plain memory repo (no transaction).
Fix text: "`buildLeaderLifegroups(input: { rows: LifegroupLeaderAttendance[] /* already inside the term window */; lifegroups: { id; name }[]; leaders: { id; name; gender; grades: number[] }[] /* withGrades, active only */; q: Quad | null; structure?: StructureScope }): { lifegroups; leaders }`. Test (e)'s term clause is a service test: seed sessions that make two terms and rows in both, call `lifegroups(a, { term: 'current' })`, assert a miss streak stops at the term start. Test (g)'s failed-import case reuses `import-atomicity.test.ts` (mocked `bindImportRepos`, `saveMany` spy rejecting once): after the throw the old leader rows are still there." Add (h): `?term=` or `?group=` invalid = 400; `term=previous` with no previous term = empty reply, no error.

**S9. §6.10 feasibility of Jnr/Snr visits is not checked against the data.**
Problem: a visit only exists in the data if the visitor is on the other bracket's roll WITH the "(leader)" tag. An untagged visitor is imported as a youth student (gender `other`, grade null) and pollutes youth stats; the leader table never sees them. The count-only data check covers none of this.
Fix text (add to the 6.2 Format check): "Same count-only query: number of distinct leader names that appear as tagged leader rows in groups of BOTH brackets (Junior-named or Grades 7-9 vs Senior-named or Grades 10-12); if 0, 6.10 will show no visitors in practice, say so in `open-items.md` and still build it as ruled."

## Nit

**N1. §6.2 migration.** Cut `lifegroup_leader_attendance_week_idx`: the only read is `findAll` over about 1,400 rows a year; nothing uses a `week_start` index (ponytail). The comment line contains the word "truncate"; the repo's migration tests (e.g. `dashboard-birthdays.migration.test.ts`) regex the body for `truncate|delete|drop|update|insert`, so reword the comment ("emptied with the lifegroups by cascade") and add `migration-<N>.test.ts` in that style (additive-only, RLS enabled, FK to `leaders` and `lifegroups`). Use `dateOnly(row['week_start'])` as `supabase.attendance.ts` does, not `week_start::text`.

**N2. §6.3 reply, over-built.** Cut `term` (the SPA reads `terms[_IC.lgTerm]`), `group` (the SPA knows what it asked for; `viewerQuad` stays) and `lifegroups[].quads` (nothing in the spec draws it). Send `avgAtMeeting` unrounded or as `{ onRoll, weeksMet, attendedSum }`; the SPA already does `toFixed(1)`, so rounding twice is pointless.

**N3. §6.2 pseudo-code.** `leaderMembers` is a run-wide array filtered by `lifegroupId` in a loop: make it a per-group local array reset at the top of the group loop (same result, no O(groups x leaders) filter, no `lifegroupId` field).

**N4. §3.2.** "`Cache.del` each new path too" is redundant: `Cache.del('/id-checks')` already removes `/id-checks/...` and `/id-checks?...` keys (index.html ~1553). Delete the clause.

**N5. 50-row bulk cap: not applicable, do not add one.** The cap is for API bulk routes (`/batch`); the import writes server-side through `chunk()` (1,000 rows per statement, `bulk.ts`). All three new routes are GET. State this in one line under 6.2 so a builder does not add a cap and silently drop rows.

**N6. §6.2 in-memory twin.** Key the store by a `Map` on `leaderId|lifegroupId|weekStart` rather than the existing twin's `findIndex` scan (about 1,400 rows, quadratic per save).

**N7. §6.5 / 6.7 docs.** Say in `connection-audit-import.md`: (a) the lifegroup report is a full replace, so "Last term" is empty if the uploaded report starts this term; (b) the current term ends at the last valid service Saturday (`computeTerms` on sessions), so a group week newer than the latest service import falls outside the window and the newest week can be missing from the streak; same as the youth stats, accepted.

## Checked, no finding
- Migration number: "next free at merge" and `LATEST_MIGRATION` bump are stated; rollback leaves an unused table (fine, no data written by old code).
- `leaders.deleteAll` is a row delete (id-check.repository.test.ts pins no truncate), so FK `on delete cascade` handles the full-reset path in Postgres; the spec's memory-mode `deleteAll` beside `lifegroups.deleteAll()` (admin.service.ts `wipeData` and `clearServiceGroupData`) is right.
- `dedupeReads(..., ['findAll'])` is in-flight coalescing only, so no stale cache after an import.
- 6.6 sort, the red/amber/green thresholds, and the pill text are unambiguous.
