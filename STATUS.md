# Leaders Discipleship round: STATUS

Worktree `C:\Users\ThomasPC\wt\ys-disc`, branch `feat/leaders-disc` from origin/master 0dfb8a32 (bus simplify already shipped).
Brief: `C:\dev\leaders-disc\PROMPT-build.md`. Design: `docs/superpowers/specs/2026-12-08-leaders-discipleship-design.md`.

## Step 1: data check (DONE 8 Dec)
- Count-only prod query on `connection_audit_sources` (source `group`, 2026, the raw pushed Elvanto group report):
  leader rows 79, 71 with >=1 Y, 79 with >=1 N; Y cells 809, N cells 611 (youth: 364 rows, 2443 Y, 3828 N).
  Leaders carry per-week Y/N marks like youth. No names read.
- Import payload `group.members[].attendance` (boolean|null per meeting) is the same for leader rows; import drops it at `import.service.ts:702`.

## Decisions log
- D1 Missed-in-a-row (§6.5) counts within the selected term only, same window as every other count on the tab.
- D2 Leader cell values in real reports are only Y / N / '-' (count-only query: '-' 10859, Y 797, N 589; no blanks). '-' arrives as null = not on the roll that week, so skipped (not a miss). Spec's choice confirmed by data.
- D3 New routes use the strict quad rule (design §3.4); the IA-78 exception (quad oversight reads ticked out-of-quad leaders) stays only on the old tick-gated /id-checks routes.
- D5 (spec review B1) Count-only query per report section, 2026: in weeks the leader's own group met (a youth Y/N that week), leader cells are Y 783 / N 588 / '-' 256; 0 of the 256 '-' fall between a leader's first and last mark (all are before joining or after leaving). Skip rule kept: null = not on the roll.
- D4 New table keys on week_start (lifegroup_weeks rows exist only where a youth attended).

## Next
- Step 2 DONE: spec + 2 reviews (Opus 0B/6S/4N, Sonnet 1B/9S/7N) applied. Conflicts: visitor pool not scope-filtered (Sonnet S4 over Opus S1); cells trimmed to returned columns, overall/flag/footers from all rows.
- Step 3 DONE: plan (Task 0 x3, A x8, B x6, M, D; 7 reviewers) + Sonnet review (0B/11S/9N) applied; S8/N7 rejected (thermo gate + iPad/PC widths required by brief).
- Step 4 GATE PASSED 8 Dec: Thomas's list in spec §5.8 + plan A1 (5 LOVE, 5 WORD, 9 POWER, 1 OTHER = 20; Shepherding moved to LOVE by Thomas). Gate rulings: 'Other' = one chip in its own OTHER group, detail in the tick-only note; gift headers = full names rotated/wrapped, small text OK; NO red 0 anywhere in the Held row. Spelling normalised: Evangelism, Prophecy (the gift).
- Step 5 NEXT: build in a fresh /max session from C:\dev\leaders-disc\PROMPT-build-2.md.
