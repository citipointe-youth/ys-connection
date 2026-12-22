# January round, lane ys-c: counts and follow-up on the server (Y3, Y10 server, Y29 wait)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** A connection counts only with an active leader, the lifegroup follow-up lists only students marked away, and the app shell waits 1 s, not 3.

**Architecture:** Two filters in existing services, one new field on an existing row, one constant.

**Tech Stack:** TypeScript (strict), Express, Zod, vitest; SPA = one inline script in `public/index.html`

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\ys-c`, branch `jan/ys-c`. **Builder:** Sonnet, high. **Reviewer:** Sonnet, standard. **Runs beside:** ys-a, ys-b, ys-d, ys-e and any console lane.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- No docs step: lane ys-s2 writes your lines in `docs/areas/spa-ui.md`.
- In `public/` touch only `sw.js` line `SHELL_WAIT_MS`. Do not raise `CACHE`: that is done once, at the close lane.

## Review Focus

- A student with one active and one inactive leader stays connected (Task 1).
- A connection whose leader record no longer exists: not connected in `getStats`, `leaderActive: false` on the row (Task 1).
- The leader is made inactive and the 60 s cache still holds the old number (Task 1).
- A student in two groups, away in one and present in the other (Task 2).
- A student in a group that sent no report (Task 2).

---

### Task 1: Y3 server half

**Files:** Modify `src/services/overview.service.ts` (`getStats`, `connectedIds`), `src/services/connection.service.ts` (`ConnectionWithNames`, `listAll` near 167-192), `src/services/leader.service.ts` (`update`, near 140). Tests: `overview.service.test.ts`, `connection.service.test.ts`, `leader.service.test.ts`.

**Interfaces – Produces (lane ys-s2):** every row of `GET /connections` and of the `/batch` Connect section carries `leaderActive: boolean`.

- [ ] **Step 1: failing tests**
  - overview: `Y3: a student with only an inactive leader is not connected; adding an active one connects them` (save the leader with `active: false`, `invalidateOverviewCache()` between reads; assert the connected count for admin **and** for a `quad` actor).
  - connection: `Y3: listAll marks leaderActive false for an inactive or missing leader, true otherwise`.
  - leader: `Y3: turning a leader inactive refreshes the counts at once` (read stats, `leaderSvc.update(ADMIN, id, { active: false })`, read again: the number drops without a manual cache clear).
- [ ] **Step 2:** `npx vitest run src/tests/overview.service.test.ts src/tests/connection.service.test.ts src/tests/leader.service.test.ts` fails.
- [ ] **Step 3: build.** `const activeIds = new Set(allLeaders.map((l) => l.id))`; `connectedIds` from `allConns.filter((a) => activeIds.has(a.leaderId))`. In `listAll` use the leaders map it already loads. `leader.service.ts` imports and calls `invalidateOverviewCache()` after the save in `update`. `followAccount` stays as it is.
- [ ] **Step 4:** the command passes with `src/tests/visibility-matrix.test.ts src/tests/student-leader.matrix.test.ts` added. A test that lists the exact keys of a connection row gains `leaderActive`. **Step 5:** commit: `feat(counts): connected means an active leader (Y3 server)`.

### Task 2: Y10 "Not at a lifegroup" lists only students marked away

**Files:** Modify `src/services/followup.service.ts`; Test `src/tests/followup.service.test.ts`.

**Interfaces – Produces:** `buildFollowup(students, latestSvcAttendees: Set<string>, latestGrp: { attended: Set<string>; absent: Set<string> }, latestSvcDate, latestGrpDate, today)`.

- [ ] **Step 1:** change the five callers in the test to the new third argument (`{ attended: new Set(['s1']), absent: new Set(['s2']) }`, with `s2` = `eligibleMissed`), and add:

```ts
it('Y10: only a student marked away is listed; no record or present in any group is not', () => {
  const run = (attended: string[], absent: string[]) => buildFollowup([eligibleSeen, eligibleMissed], new Set(),
    { attended: new Set(attended), absent: new Set(absent) }, null, '2026-06-15', wed).notSeenGroup.map((s) => s.id);
  expect(run([], [])).toEqual([]);
  expect(run([], ['s2'])).toEqual(['s2']);
  expect(run(['s2'], ['s2'])).toEqual([]);
});
```

- [ ] **Step 2:** fails. **Step 3:** `notSeenGroup` = eligible, in `absent`, not in `attended`. `leaderFollowup` builds `absent` from the same `latestWeekIds` records with `attended: false`. **Step 4:** `npx vitest run src/tests/followup.service.test.ts` passes, `npx tsc --noEmit` is clean. **Step 5:** commit: `feat(followup): lifegroup list shows only students marked away (Y10)`.

### Task 3: Y29 the shell waits 1 second

**Files:** Modify `public/sw.js:2`; Test: the existing service-worker test file (`grep -l "sw.js" src/tests/*.ts`), or a new `it` in `route-registration.test.ts` if none reads the constants.

- [ ] **Step 1: failing test** `Y29: the shell waits 1 s for the network`: `expect(readFileSync('public/sw.js', 'utf8')).toMatch(/const SHELL_WAIT_MS = 1000;/)`. **Step 2:** fails. **Step 3:** change the number and its comment. **Step 4:** passes. **Step 5:** commit: `feat(pwa): open from the saved shell after 1 s (Y29)`.

### Lane done

`npx tsc --noEmit`; the test files named above; then the acceptance file (190 checks, about 160 s), with its own command, which copies it in and takes it out again (never commit it, never edit it):

```bash
WT=/c/Users/ThomasPC/wt/ys-c; T=src/tests/zz-accept-access.test.ts; cp /c/dev/review-2026-12-22/accept/access.test.ts "$WT/$T" && (cd "$WT" && npx vitest run "$T"; rm -f "$T")
```

Every `[NOW]` check stays green and your own `[AFTER Y3]` checks are green; the other `[AFTER …]` checks belong to other lanes and stay red here. If you added a route, or a detail a login did not see before, its table goes red: say so in the report. Report interfaces, commits, anything left out.
