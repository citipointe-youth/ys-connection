# January round, lane ys-9: close YS part 1 (N1, cache number, docs)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** The leaders' note and handout match what shipped, and the release number is raised once.

**Architecture:** Words, one constant, two doc lines.

**Tech Stack:** Markdown; `public/sw.js`

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\ys-jan`, branch `feat/jan-round`. **Builder:** Sonnet, medium. **Reviewer:** none of its own: the part gates cover it. **Runs beside:** any console lane. Starts after ys-s3 is merged and its gate fixes are in.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.

### Task 1: N1 the handout and the message

**Files:** Modify `docs/leader-handout.md`.

- [ ] **Step 1:** in the handout's own plain style, in the sections where each belongs: signed in until midnight on youth night; a new short section "Drop Home" with "Not coming tonight", Undo, and the car buttons on My car; "Connected" counts active leaders only; "Not at a lifegroup" lists only students marked away. Every quoted button name is copied from `public/index.html` and checked with `grep`.
- [ ] **Step 2:** `node scripts/check-guide-style.js docs/leader-handout.md` passes. It bans words such as "tap", "press", "just" and "should", except inside **bold** button names.
- [ ] **Step 3:** the message for Tom to send is in the spec, N1, and in the index file. Check its five button names the same way and that it is under 1000 characters. Do not send it.
- [ ] **Step 4:** commit `docs/leader-handout.md`: `docs(handout): January changes for leaders (N1)`.

### Task 2: the release number and CLAUDE.md

**Files:** Modify `public/sw.js` line 1 (`ysc-v227` → `ysc-v228`, or the next free number if master has moved), `CLAUDE.md` (the "now `ysc-v227`" mention, and one line each in the rules only where a rule changed: session end on the service day, removal keeps the row). Part 2 raises the number again, once.

- [ ] **Step 1:** edit; `npx vitest run src/tests/route-registration.test.ts` and `node scripts/check-spa-syntax.js` pass. **Step 2:** commit both files: `chore: ysc-v228, CLAUDE.md for the January round`.
