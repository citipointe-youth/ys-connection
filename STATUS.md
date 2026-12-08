# Bus simplify round: STATUS

Brief: `C:\dev\bus-simplify\PROMPT-build.md`. Design: `docs/superpowers/specs/2026-12-08-bus-simplify-design.md`.
Worktree `C:\Users\ThomasPC\wt\ys-bus`, branch `feat/bus-simplify`, base origin/master 5dbad179 (rollback point).

## Steps
- [x] 1 Spec → commit 9dd495de (no migration; SW → ysc-v205)
- [ ] 2 Plan (writing-plans; Sonnet reviewer) → commit
- [ ] 3 Build lanes (A Bus, B check-in; §10 folded) with per-lane reviews
- [ ] 4 Gates after final merge
- [ ] 5 Docs, SHIP-READY.md, STOP

Baseline (5dbad179): tsc 0 · vitest 376 files / 6346 pass, 17 skip · SPA syntax ok.

## Decisions log (routine, decided by orchestrator)

- Spec writer deviations accepted: universal boardRedacted; consent hub + address routes on bus:analysis; lift undo = "not hand-moved + added by this login"; checked-in-tonight fence only for checkin role; Suggest = two rectangular matrix calls; ActionView gains `at`.
- Opus spec review (review-spec-s11-opus.md): accept #1,2,5-13,15 as written. #14: server overwrites New-person host for checkin with "<door name> (check-in login)" (traceable).
- #4 interim (until Thomas rules): fence = any check-in state incl pending (option a breaks the door flow: the lift prompt fires while the check-in is still pending).

- Sonnet spec review: all 32 applied; #19 pull-back only on off→on, skips hand-moved; #28 singular + weekday from config.

- Plan: 49 tasks (L0 6, A 26 incl. §10 as A-26, B 15, F-1 SW, F-2 docs). A ∥ B in worktrees ys-bus-a / ys-bus-b off the L0 commit; merge A then B (B rebased, re-runs allowlist test). Reviewers 12: Lane A split into server + SPA batches (one reviewer for 26 tasks too thin; per-task reviewers not warranted). BusRunView.summary on server (testable) accepted.

## Questions for Thomas (batched) — RULED 8 Dec: Q1 accept+log, Q2 accept+log
- Q1 (Opus #3): `?as=` lets a shared quad/oversight/admin login read My car street+phone for any running car. Rec: accept under the existing "Bus as= soft guard" risk, log it in security.md.
- Q2 (Opus #4): check-in login can check in → read address → undo, i.e. read any active student's address, though every step is logged under the door name. Rec: accept and log it; the stricter fence breaks the normal door flow.
