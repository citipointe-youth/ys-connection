# Quad leader PIN round: STATUS

Worktree `C:\Users\ThomasPC\wt\ys-quadpin`, branch `feat/quad-pin` from origin/master 76c746ff (ysc-v221, 0075). The branch tracks origin/master: never a plain `git push`; ship only with `bash scripts/ship.sh feat/quad-pin`.
Design: `docs/superpowers/specs/2026-12-17-quad-pin-design.md`. Plan: `docs/superpowers/plans/2026-12-17-quad-pin.md`.
node_modules is a junction to the main checkout: never delete it recursively.
Prototype sources: `C:\Users\ThomasPC\AppData\Local\Temp\claude\s\618858139007\scratchpad\proto` (throwaway).

## Steps
- [x] Design, plan, prototype (reviewer 1, approved by Thomas 17 Dec: build and ship live without asking again)
- [x] Server half (0076, PIN service, session, gate), CI green on real Postgres
- [x] Screens (ysc-v222), docs, screenshots: `node scripts/screenshot-run.js <out> --login=quad --widths=390,820,1280`
- [x] Reviewers 2 (deep Opus) and 3 (thermo-nuclear, Opus), one fix pass. Left as they are: typing during Exit (reported as lost), the PIN sheet not reopening inside a 180 ms close, blocked localStorage, zod for the PIN body, `token` optional in the request type
- [x] Ponytail, Impeccable, PII scan, verification; ids-only record of the rows 0076 changes: `C:\dev\ys-quadpin-record-2026-12-17\before-0076.json`
- [ ] Ship, live checks
