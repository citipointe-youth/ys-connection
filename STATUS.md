# Leaders Discipleship round: STATUS

Worktree `C:\Users\ThomasPC\wt\ys-disc`, branch `feat/leaders-disc` from origin/master 0dfb8a32 (bus simplify already shipped).
Brief: `C:\dev\leaders-disc\PROMPT-build.md`. Design: `docs/superpowers/specs/2026-12-08-leaders-discipleship-design.md`.

## Step 1: data check (DONE 8 Dec)
- Count-only prod query on `connection_audit_sources` (source `group`, 2026, the raw pushed Elvanto group report):
  leader rows 79, 71 with >=1 Y, 79 with >=1 N; Y cells 809, N cells 611 (youth: 364 rows, 2443 Y, 3828 N).
  Leaders carry per-week Y/N marks like youth. No names read.
- Import payload `group.members[].attendance` (boolean|null per meeting) is the same for leader rows; import drops it at `import.service.ts:702`.

## Decisions log
- (none yet)

## Next
- Step 2 spec.
