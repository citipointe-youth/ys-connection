# Consent hub round Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development, one builder per lane (not per task), superpowers:test-driven-development inside each lane.

**Goal:** the consent hub and its admin screens can be finished without leaving the app: every card has a next step or a reason, the bulk buttons pick the right people, and fixes made in Elvanto show in YS.

**Architecture:** one contract step (LINK_REV 36) and one migration (0078) committed first; then seven lanes in their own worktrees, merged into `feat/hub-round` in both repos. YS ships first and works with a rev 35 console.

**Tech Stack:** YS: TypeScript, Express, Supabase, single-file SPA, vitest. Console: Node CommonJS, `spike/verify-*.js`.

**Spec:** `docs/superpowers/specs/2026-12-25-hub-matching-design.md`, `2026-12-25-hub-audit-text-design.md`, `2026-12-25-hub-no-contact-design.md` (YS repo; they cover both repos).

## Global Constraints
- Live Elvanto and the production database are read only for Claude; tests never touch live state; test names are Sample, Dummyton and Codeman only.
- Every Elvanto save: check, read first, one request, confirm by reading back, sent-log. Unclear is a failure.
- Do not contact always wins: nothing lifts the flag, shows a hidden phone, or texts that parent. No parent is texted twice.
- The refusal is proved on the profile before a student leaves step 0. Only New People moves to Visitors.
- Ship live, no practice mode or locks. Compact one-line rows, no enlarged buttons, no filler text.
- YS ships by `scripts/ship.sh`, cache `ysc-v237`; the console by `ship.sh` then `release.sh`. Not Fri 17:30-20:00 or Sun 10:00-12:00.

## Review Focus
1. A filter left on in Elvanto shortens a list: nothing is wiped, cleared or marked "not received" because of an absence.
2. Two taps, two phones, or a button and the auto-run together: one text per parent.
3. The console stops halfway through [refusal, Visitors, remove]: the person is still listed, and a second run finishes without repeating.
4. An older console (rev 35): new buttons hidden, nothing refused in a loop.
5. A refresh that finds a new do-not-contact flag, or an unreadable one: the first lands with its date, the second changes nothing.

## Lanes
| Lane | Worktree | Builds | Design | Builder | Review |
|---|---|---|---|---|---|
| base | hub-ys | rev 36 contract, migration 0078 | matching, no contact | coordinator | with ys-m |
| ys-m | hub-ys-m | items 1-4: refresh one or all, Needs you line, grade and gender, drop home links; fixtures | matching | Sonnet | 1 Opus (profile saves, do not contact), both m lanes |
| con-m | hub-con-m | `rosterRefresh`, `profileSet`, `rosterRows`, gender writer | matching | Opus | same reviewer |
| ys-t | hub-ys-t | item 5 one picker rule, text do-not-contact checks, B4 parents list | audit-text | Opus | 1 Opus (texting) |
| con-n | hub-con-n | item 6 plan order, list guard, flows cut, flag lift, sibling text hold | no contact, audit-text (finding 7) | Opus | 1 Opus (no contact), both n lanes |
| ys-n | hub-ys-n | item 7: empty push refused, daily re-heal, card fallback, Take off New People | no contact | Opus | same reviewer |
| con-a | hub-con-a | B1 rename, B2 "Other", B3 name search | audit-text | Sonnet | 1 Opus (offers parents for the consent flow) |

Each design lists its files, signatures and tests; a lane is done when every listed test exists and passes. Lane reviewers: 4. Prototype: 1 light reviewer, 1 Opus judge. After the final merge, once each: seam code review, over-engineering pass, one screenshot run, Impeccable, personal data scan, both full suites.

## Order
- [ ] Base commit, lanes branch from it
- [ ] Lanes build in parallel; one combined review each; fixes
- [ ] Merge into `feat/hub-round` (YS: m, t, n; console: m, n, a); full suites
- [ ] Final gates once; fixes
- [ ] Docs in both repos (areas docs, debug.md causes, DEPLOY.md rollback, CLAUDE.md numbers, tip sheet 5)
- [ ] YS ship, live checks; then console ship, dry release, release
- [ ] New Server stops the audit window, installs, checks; the emptied consent weeks refill (needs YS live by 1 Jan 2027)
