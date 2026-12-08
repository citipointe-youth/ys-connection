# Bus simplify round: STATUS

Brief: `C:\dev\bus-simplify\PROMPT-build.md`. Design: `docs/superpowers/specs/2026-12-08-bus-simplify-design.md`.
Worktree `C:\Users\ThomasPC\wt\ys-bus`, branch `feat/bus-simplify`, base origin/master 5dbad179 (rollback point).

## Steps
- [x] 1 Spec → commit 9dd495de (no migration; SW → ysc-v205)
- [x] 2 Plan → commit 5ea8b234 (12 reviewers)
- [ ] 3 Build. Ledger (rulings + every commit range): `.superpowers/sdd/2026-12-08-bus-simplify-plan/progress.md`; reports/reviews in the same folder.
  - L0 DONE on feat/bus-simplify 5ea8b234..28d7a6dd (Opus clean).
  - B DONE on bus/lane-b (wt\ys-bus-b) 28d7a6dd..f738e572 (Opus clean + re-review clean).
  - A1+A2 on bus/lane-a (wt\ys-bus-a) 28d7a6dd..113921e8, both reviewed; A2 FIX WAVE RUNNING (A2 implementer agent; brief = its SendMessage, findings laneA2-review.md/laneA2-ponytail.md). When it reports: scoped re-check of the fix commit (resume the A2 Sonnet reviewer or a fresh one on the fix diff only).
- [ ] 3b Merge: in wt\ys-bus `git merge --no-ff bus/lane-a`; then `git merge --no-ff bus/lane-b` (trial merge: conflicts only src/api/http/router.ts + src/tests/spa-bus.test.ts; resolve inline). Then `npx vitest run src/tests/checkin.allowlist.test.ts` + full gate; one Opus check of the conflict resolution (security-sensitive router.ts).
- [ ] F-1: public/sw.js ysc-v204 → ysc-v205.
- [ ] 4 Gates once: /code-review high (seam), thermonuclear (Sonnet; skill at ~/.claude/skills/thermo-nuclear-code-quality-review/SKILL.md), ponytail on changed files, screenshot run (phone/iPad/PC + check-in login on phone; `node scripts/screenshot-run.js`), Impeccable, PII scan, verification-before-completion.
- [x] 5 F-2 docs committed 4701a771 + open-items/SHIP-READY with the ship commit; prod count check done (1 empty bus). Was: F-2 docs (bus.md, roles-terms.md checkin, security.md accepted risks Q1/Q2/COMP-5/A1-M10, open-items.md round-2 deletes + wording sweep + consent server routes + charter-off hidden-bus analysis) → SHIP-READY.md (rollback 5dbad179; busCharter default off: count-only prod check no bus vehicle; first-Friday checks) → SHIP: Thomas ruled 8 Dec "Run ship.sh after the gates" (Tue, no blockout). Order: gates clean + MUST fixes → docs committed → SHIP-READY.md → ship.sh → verify live (curl new routes 401, SW v205).
- [x] 3/3b/F-1 DONE: merges 29930dfa + 8543cd58, SW+BUILD ysc-v205 f9c15095; full gate tsc 0 · 6450 pass/13 skip · SPA ok. A2 re-review clean.
- [x] 4 Gates DONE (all findings fixed or LATER in open-items; fix wave f9c15095..12b61b2a Opus clean; F1 + Impeccable M1/M2 e059cbcf, b4661050, after-shots lint clean). Was: Gates RUNNING (launched together): /code-review high, thermo (gate-thermo.md), ponytail (gate-ponytail.md), PII (gate-pii.md), shots (gate-shots.md); F-2 docs agent writing docs/ (uncommitted). Impeccable after shots.
- [ ] 6 Close-out: memory entry project_bus_simplify (replace the "Bus simplify 8 Dec" pointer in MEMORY.md), worktrees ys-bus-a/-b removable after merge.

Baseline (5dbad179): tsc 0 · vitest 376 files / 6346 pass, 17 skip · SPA syntax ok.

## Decisions log (routine, decided by orchestrator)

- Spec writer deviations accepted: universal boardRedacted; consent hub + address routes on bus:analysis; lift undo = "not hand-moved + added by this login"; checked-in-tonight fence only for checkin role; Suggest = two rectangular matrix calls; ActionView gains `at`.
- Opus spec review (review-spec-s11-opus.md): accept #1,2,5-13,15 as written. #14: server overwrites New-person host for checkin with "<door name> (check-in login)" (traceable).
- #4 interim (until Thomas rules): fence = any check-in state incl pending (option a breaks the door flow: the lift prompt fires while the check-in is still pending).

- Sonnet spec review: all 32 applied; #19 pull-back only on off→on, skips hand-moved; #28 singular + weekday from config.

- Plan: 49 tasks (L0 6, A 26 incl. §10 as A-26, B 15, F-1 SW, F-2 docs). A ∥ B in worktrees ys-bus-a / ys-bus-b off the L0 commit; merge A then B (B rebased, re-runs allowlist test). Reviewers 12: Lane A split into server + SPA batches (one reviewer for 26 tasks too thin; per-task reviewers not warranted). BusRunView.summary on server (testable) accepted.

## Questions for Thomas (batched) — RULED 8 Dec: Q1 accept+log, Q2 accept+log, Q3 drop consent filing
- Q1 (Opus #3): `?as=` lets a shared quad/oversight/admin login read My car street+phone for any running car. Rec: accept under the existing "Bus as= soft guard" risk, log it in security.md.
- Q2 (Opus #4): check-in login can check in → read address → undo, i.e. read any active student's address, though every step is logged under the door name. Rec: accept and log it; the stricter fence breaks the normal door flow.
- Q3 (A2 review I2): leader filing a bus consent form for a parent lost its entry points. Ruled DROP; SPA code deleted, server routes to round 2.
