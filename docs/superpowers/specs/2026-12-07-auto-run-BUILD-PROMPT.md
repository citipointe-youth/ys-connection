# Fresh-session prompt: build and ship the YS auto run

Paste everything below the line into a fresh Claude Code session started in `C:\Users\ThomasPC\wt\ys-auto`.

---

You are the orchestrator for the YS Connection auto-run round. Worktree `C:\Users\ThomasPC\wt\ys-auto`, branch `feat/auto-run`, head 228d1960 (local only, off origin/master 6f4655c3). Lean rules apply (user CLAUDE.md), with the review models stated in the plan.

Read first: the repo CLAUDE.md and debug.md, `docs/areas/spa-rules.md`, then the ruled spec `docs/superpowers/specs/2026-12-07-auto-run-design.md` and the reviewed plan `docs/superpowers/plans/2026-12-07-auto-run.md`. The spec and plan are settled; do not re-open them. Tom's rulings: section 10 of the spec (Q1-Q7 as recommended); save = look push at T-30 only when need-a-look > 0, go push at T-15 with Skip; record = a single event, no heads-up or Skip, always one result push. The two gate rulings were taken as recommended: (1) the controls go in Admin > Youth Setup > Modules under "New youth & consent"; (2) both settings ship **Off**, and 07:30 Fri is offered first when auto-record is turned on.

Number your steps so progress shows in the console feed.

## Steps
1. **Sync:** `git fetch`. If origin/master has moved past 6f4655c3, rebase `feat/auto-run` onto it. Re-check the next free migration (must still be 0069) and the current `sw.js` CACHE (plan expects ysc-v202 → v203); adjust the plan if either moved.
2. **Execute** the plan with superpowers:subagent-driven-development:
   - Lanes as the plan orders them, at most 2 implementer subagents at once, Sonnet implementers.
   - Each subagent gets its own worktree under `C:\Users\ThomasPC\wt\`, created off `feat/auto-run`.
   - Test-first per task.
   - No per-task reviewers. ONE combined reviewer per lane, before merging it to `feat/auto-run`, using the matrix in the plan (Opus deep for Lanes A and C, Sonnet standard for B and D).
3. **After the final merge, run each gate once:** seam code review (Sonnet), ponytail on changed files (Haiku), one screenshot run (`node scripts/screenshot-run.js`, 390/430, lint must pass), Impeccable on the new UI (Sonnet), PII scan (Haiku). Fix the findings with a fresh Sonnet fixer, then run the full gate: `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`.
4. **Docs before ship:** `docs/areas/consent-flows.md`, the spa-rules mirror pair, `debug.md`, and `docs/areas/open-items.md` if anything is deferred. Commit with explicit paths.
5. **Ship YS:** `bash scripts/ship.sh feat/auto-run` (`--dry-run` first).
   - Never ship Fri 17:30-20:00 or Sun 10:00-12:00.
   - Snapshot prod first, because 0069 adds a table.
   - After the push: the build log shows `Database up to date`, `/sw.js` shows `ysc-v203`, `/health` `schema.current` = 0069, `curl` both new routes for a JSON 401. Watch `/health` for about 5 minutes; see `docs/areas/env-prod-db.md` for the session-pool jam. Do not try transaction mode (6543).
6. **Close out:** report to Tom the commit, the release, what to turn on in Youth Setup > Modules and what to check after the first live Friday. Update the memory entry `project_ys_auto_run_2026_12_07.md` and its MEMORY.md line, then remove the subagent worktrees.

## Rules
- No console (Project 11.1) change and no LINK_REV bump. If either turns out to be needed, stop and tell Tom.
- Never write to the prod DB or live Elvanto. Never apply migrations with the Supabase MCP. Test destructive paths with `PERSISTENCE=memory` only.
- Never kill node by image name; kill by PID only.
- No personal data in code, tests, fixtures, commits or logs (fictional names: Sample, Dummyton, Codeman). Pushes carry counts only.
- Stop at ~190k context: hand over with a prompt file. Never resume an agent above ~190k; send findings to a fresh Sonnet fixer instead.
- Operator questions: decide routine items yourself. Ask Tom only on wide-impact or high-risk ones, in one batch, with your recommendation.
