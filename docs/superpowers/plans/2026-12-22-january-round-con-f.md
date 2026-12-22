# January round, lane con-f: the guides name the right PC, and a dead script goes (C23, C5 guides)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** Every guide says the church PC, and nothing points at a deleted script.

**Architecture:** Documents, one deletion, one test file list.

**Tech Stack:** Markdown, PowerShell comments, one Node test

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\con-f`, branch `jan/con-f`. **Builder:** Sonnet, medium. **Reviewer:** Haiku, light. **Runs beside:** con-d, con-e. **Starts after con-a, con-b and con-c are merged**, from `feat/jan-round` (it shares `docs/update-runbook.md` with con-c and `docs/admin-guide.md` with con-b).

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read the repo's `CLAUDE.md` and the nested `CLAUDE.md` of each folder you edit. Files are LF only. No personal data in a log, an email or a fixture.
- Run tests with `npm test -- <part of the file name>`; every script here sets a temporary `LOCALAPPDATA` before its first require. Finish with `npm test -- verify-syntax`.
- Say "the church PC". Put no computer name, address or person's name in the repo.
- `docs/archive/` stays as it is. `scripts/*.ps1` is ASCII only. Never run a `.ps1` or `scripts/release.sh`.
- Do not touch `src/` or `gui/`.

## Review Focus

- A rollback step that still tells the reader to work on HOMESERVER.
- The soak hours in `docs/update-runbook.md`: they must match how the church PC is set.
- `scripts/install-console.ps1` after the comment edits still parses and stays ASCII.

---

### Task 1: the church PC in the guides, and the two setting names

**Spec:** section 5, C23 first bullet, C5 last sentence. **Files:** Modify `CLAUDE.md` (81, 84), `DEPLOY.md` (3, 20 and the rollback steps), `docs/update-runbook.md` (7, 12, 19, 25, 51, 59-63, 70), `docs/admin-guide.md` (18), `SETUP.md` (108-109, 115).

- [ ] **Step 1:** `grep -n "HOMESERVER" CLAUDE.md DEPLOY.md docs/update-runbook.md SETUP.md docs/admin-guide.md`. Each line about the **live** console becomes the church PC. A dated history line stays.
- [ ] **Step 2: soak hours.** The runbook's table gives HOMESERVER 0 and the other PC 24. The church PC soaks 24 hours: that is the default in `scripts/install-console.ps1` line 10, and 0 was HOMESERVER's only. Write 24.
- [ ] **Step 3:** in `docs/admin-guide.md` and `SETUP.md`: "Group categories" becomes "Youth and location filters", "Lifegroups" (the setting) becomes "Lifegroup categories", with the same one-line meaning as in the spec. `SETUP.md` 109 says "Your group names", which is the mistake C5 is about; the note at 115 that speaks of long group names becomes category names.
- [ ] **Step 4:** `grep -n "Your group names\|Group categories\|one group per line" docs/admin-guide.md SETUP.md` finds nothing. Commit: `docs: the live console is the church PC; the lifegroup settings say what they are (C23, C5)`.

### Task 2: delete `register-autostart`

**Files:** Delete `scripts/register-autostart.ps1`, `spike/verify-register-autostart.js`. Modify `scripts/install-console.ps1` (13, 221), `SETUP.md` (201), `scripts/CLAUDE.md` (38), `.claude/skills/windows-tasks/SKILL.md` (3, 14), `docs/update-runbook.md` (25), `spike/verify-uninstall-ps1.js` (276, 279).

- [ ] **Step 1:** read what `register-autostart.ps1` registers and confirm `install-console.ps1` registers each of those tasks. One missing: stop and report, delete nothing.
- [ ] **Step 2:** delete both files (`git rm`), point each mention at `scripts/install-console.ps1`, take the file out of the list in `verify-uninstall-ps1.js`.
- [ ] **Step 3:** `grep -rn "register-autostart" . --include=*.md --include=*.js --include=*.ps1 --exclude-dir=node_modules --exclude-dir=.git` finds only `docs/archive/` and history comments. `npm test -- verify-uninstall-ps1`, `npm test -- verify-install-console-ps1`, `npm test -- verify-syntax` pass.
- [ ] **Step 4:** commit: `chore: drop register-autostart, install-console does the same (C23)`.

### Lane done

Report the commits and results.
