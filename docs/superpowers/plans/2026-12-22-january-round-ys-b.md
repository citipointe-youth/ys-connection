# January round, lane ys-b: lifegroup reports and the Friday file (C9, C5, C4 YS halves)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** The report check stops naming leaders, says which lifegroup was left out of the Friday file, and a file with nobody ticked is refused.

**Architecture:** One more read (`link.groups()`) feeds the existing pure check; the import gets the guard the service import already has.

**Tech Stack:** TypeScript (strict), Express, Zod, vitest; SPA = one inline script in `public/index.html`

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\ys-b`, branch `jan/ys-b`. **Builder:** Sonnet, high. **Reviewer:** Sonnet, standard. **Runs beside:** ys-a, ys-c, ys-d, ys-e and any console lane.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Do not touch `docs/areas/error-log-reconcile.md` (lane ys-a edits it; ys-s2 writes your lines), `public/`, `error-log-text.ts` (lane ys-a adds the words) or `src/core/link-contract.ts`.

## Review Focus

- The same person is leader in group A and member in group B (Task 1).
- Reconcile runs stored before this release have no `absent` (Task 1).
- A group renamed with different case or spaces, in both lists (Task 1).
- Only a leader is ticked in the file (Task 2).
- An empty database, first import (Task 2).

---

### Task 1: C9 leaders skipped, C5 absent groups

**Files:** Modify `src/services/reconcile-rules.ts` (`checkLifegroups`), `src/services/reconcile.service.ts` (the `one('lifegroups')` block, `WhoLatest`, its empty object), `src/repositories/interfaces/reconcile-run.repository.ts` (`ReconcileItems`). Tests: `reconcile-rules.test.ts`, `reconcile.service.test.ts`.

**Interfaces – Produces (lane ys-s2 reads this):** `WhoLatest.absent: string[]` (group names, sorted); live error-log code `recon-lifegroup-absent`; `ReconcileItems.absent?: string[]` (Elvanto group ids). `checkLifegroups` input gains `groups: Pick<LinkGroupRow, 'groupId' | 'name' | 'members'>[]` and its result gains `absent: string[]`.

- [ ] **Step 1: failing tests** in `reconcile-rules.test.ts`, with the file's helpers (`P`, `ros`, `G1`, `G2`):
  - `C9: a leader of group A ticked in A is not missing; the same person ticked in B, where they are a member, is` (roster kind is a youth kind; `groups` has `leader: true` for them in A only).
  - `C5: a sent report for a group not in the last import gives absent = [groupId], once, however many reports`.
  - `C5: "did not meet" never counts; a group whose name (trimmed, any case) is a noId lifegroup is not in absent`.
  In `reconcile.service.test.ts`: `records recon-lifegroup-absent with count 1 and names the group; the entry clears after an import that has it`; `a stored run without absent reads as []`; `the console's reconcile reply carries no absent key` (`CheckState` is `.strict()`).
- [ ] **Step 2:** `npx vitest run src/tests/reconcile-rules.test.ts src/tests/reconcile.service.test.ts` fails.
- [ ] **Step 3: build.** In `checkLifegroups`: skip a ticked person whose member row in that group has `leader: true`; at `if (!lgId) continue;` first add the group id to a `Set` unless the report is did-not-meet or the group's folded name (`trim().toLowerCase()`) equals the `fullName` of a lifegroup in `noId` (`LgRef` has no `fullName` today: add it as optional). In the service: pass `await d.link.groups()`, store `items.absent`, `rec('recon-lifegroup-absent', r.absent.length)`, names for `WhoLatest` from the same groups list; an id no longer in that list reads `(group not in the last import)`, the words the file already uses. `return { count, noId }` stays as it is.
- [ ] **Step 4:** both files pass; the existing "check 3 lifegroup reports" cases gain `groups: []`, and the one that expects the whole result (`noId: ['lg2']`) also gains `absent`. `npx tsc --noEmit` is clean. **Step 5:** commit: `feat(reconcile): leaders are not missing, left-out lifegroups are named (C9, C5)`.

### Task 2: C4 (YS half) refuse a lifegroup file with nobody ticked

**Files:** Modify `src/services/import.service.ts` (`importGroupCsv`, after the `groups.length === 0` check and before `writeGroupImport`), `docs/areas/connection-audit-import.md`; Test `src/tests/qa-lane-s.test.ts` (beside "#18").

- [ ] **Step 1: failing test** `C4: a lifegroup file with nobody ticked is refused once attendance is saved, and changes nothing`: import groups with one ticked student; then import the same groups all unticked, and again with only a leader row ticked. Each rejects with:

`Nothing was changed. This file has nobody ticked in it, and importing it would erase the lifegroup attendance already saved. Export the lifegroup report again with its attendance.`

Stored lifegroup attendance is deep-equal before and after (`importer()` does not return that repository yet: add it). A second test: an all-unticked file on an empty database is accepted.
- [ ] **Step 2:** fails. **Step 3:** after the member loop, which already leaves leaders out, and before `writeGroupImport`: `if (rowCount === 0 && (await lifegroupAttendanceRepo.findAll()).some((a) => a.attended)) throw new BadRequestError(...)`. `rowCount` counts only members with a tick, and nothing is written before that point.
- [ ] **Step 4:** `npx vitest run src/tests/qa-lane-s.test.ts src/tests/import.service.test.ts src/tests/import.leader-marks.test.ts src/tests/import-atomicity.test.ts` passes. If a case in `import.service.test.ts` (near 347, 380, 538) re-imports an unticked file over ticks, change its data, not the guard, and say so in the commit.
- [ ] **Step 5:** one line in the docs. Commit: `feat(import): refuse a lifegroup file with nobody ticked (C4)`.

### Lane done

`npx tsc --noEmit` and the test files named above. Report interfaces, commits, anything left out.
