# January round, lane con-p1: the digest leaves out graduated students (C16)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** Students with no grade no longer count in the Tuesday digest.

**Architecture:** The drop happens once, in `buildAndSend`, after the exports are parsed and checked. The parsers stay count-only; `parseGroupCsv` gains a set of names to skip.

**Tech Stack:** Node (no build step, no new packages), plain `spike/verify-*.js` test scripts

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\con-p1`, branch `jan/con-p1`. **Builder:** Sonnet, high. **Reviewer:** Sonnet, standard. **Runs beside:** con-p2, con-p3.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read the repo's `CLAUDE.md` and the nested `CLAUDE.md` of each folder you edit. Files are LF only. No personal data in a log, an email or a fixture.
- Run tests with `npm test -- <part of the file name>`; every script here sets a temporary `LOCALAPPDATA` before its first require. Finish with `npm test -- verify-syntax`.
- `src/run-digest.js` is never required or run. Its wiring is tested by reading its source, as `spike/verify-digest-audience.js` (near 374) already does.
- Must be live before the first digest of 2027.

## Review Focus

- The School Grade column is missing: nobody is dropped and the log says so (Task 1).
- A graduate and a current student share a name: the lifegroup row is counted (Task 1).
- A group made up only of graduates still reads as "reported" (Task 1).
- Names that differ only in case or spacing between the two files (Task 1).
- The log line: a count, never a name (Task 1).

---

### Task 1: drop people with no grade (C16)

**Spec:** section 7, C16. **Files:** Modify `src/attendance.js` (`parseGroupCsv` 453-524, one new export), `src/run-digest.js` (`buildAndSend` 280-370), `docs/areas/jobs-digest.md`. Tests: `spike/verify-attendance.js`, `spike/verify-digest-audience.js`.

**Interfaces – Produces:** `parseGroupCsv(text, skipNames = null)`, `skipNames` a `Set` of `nameKey` values; `dropUngraded(service) -> { service, skipNames: Set<string>, dropped: number }`; private `nameKey(last, first)`.

- [ ] **Step 1: failing tests** in `verify-attendance.js`, all people invented:
  - `dropUngraded` on four people (grades 8, null, 11, null) and one session attended by all four: `people` has two, the session's `attendees` is a `Set` equal to `{0, 1}`, `dropped` is 2, `errors` and `undatedAttendance` are carried over, the input is not changed.
  - Nobody has a grade: the same people and sessions come back, `dropped` 0, `skipNames` empty.
  - A null-grade `Sam Sample` and a grade 9 `Sam Sample`: the first leaves the service list, `skipNames` does not hold the name.
  - `parseGroupCsv` with `Dummyton, Alex` skipped (take the set from `dropUngraded`, so the two name formats are tested together): `members` and `attendedCount` one lower, `metaCount` unchanged; a leader row of the same name changes nothing; a group of only skipped members with marks has `metaCount > 0`, `attendedCount` 0, `members` 0. `DUMMYTON,  alex` in the file matches too.
  - `parseGroupCsv(text)` deep-equals `parseGroupCsv(text, new Set())` on the file's own fixture.
- [ ] **Step 2: failing source check** in `verify-digest-audience.js`, beside the ordering contract: inside `buildAndSend`, `dropUngraded(` comes after the "unreadable" throw and before `computeDigestModel(`, and the groups are parsed again with the skip set between them.
- [ ] **Step 3:** `npm test -- verify-attendance` and `npm test -- verify-digest` fail.
- [ ] **Step 4: build.** `nameKey` joins last and first with a comma, lower case, inner spaces collapsed, trimmed; the group side splits the member cell at its first comma. `dropUngraded` builds an old-to-new index map and re-points each session's `Set`. In `parseGroupCsv` a skipped member row does not raise `members`; per week it raises `metaCount` only.
  In `buildAndSend`, straight after the "unreadable" checks and before the "row(s) skipped" loop (make `service` and `groups` `let`): when `service.people.length` and nobody has a grade, ``log('WARN nobody in the service file has a grade - graduated students are still counted this time')``; else call `dropUngraded`, parse the groups again with `skipNames`, and ``log(`left out ${dropped} people with no grade`)``. `studentTeam` and `flows` are not touched.
- [ ] **Step 5:** `npm test -- verify-attendance`, `npm test -- verify-digest`, `npm test -- verify-friday-check-digest`, `npm test -- verify-orchestration` pass (the last one runs the digest on attendance fixtures; lane con-p2 owns that file, so if an expectation there must change, report it and do not edit it).
- [ ] **Step 6:** `jobs-digest.md`: people with no grade are left out of service and lifegroup numbers, last year's weeks included, so they read lower than the emails of 2026; Student Team and flows are not changed. **Step 7:** commit: `feat(digest): graduated students are left out (C16)`.

### Lane done

The scripts of Step 5 and `npm test -- verify-syntax`. Report the commit and results.
