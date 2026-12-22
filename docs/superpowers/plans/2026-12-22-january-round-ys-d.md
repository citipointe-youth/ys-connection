# January round, lane ys-d: sign-in, access and names (Y15, Y22, Y7, Y8 server, Y28)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** Sessions last to midnight on youth night, birth dates stay inside a login's group, a returned student comes back, and search folds names.

**Architecture:** Each change sits in the one function every caller already uses. No new route.

**Tech Stack:** TypeScript (strict), Express, Zod, vitest; SPA = one inline script in `public/index.html`

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\ys-d`, branch `jan/ys-d`. **Builder:** Opus, medium. **Reviewer:** Opus, deep (sign-in, access, personal data). **Runs beside:** ys-a, ys-b, ys-c, ys-e and any console lane.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Do not touch `public/`. `src/services/bus-logic.ts` belongs to lane ys-e.
- `C:\dev\review-2026-12-22\accept\access.test.ts` must pass before review (Lane done). Do not edit it. If it disagrees with the spec, stop and report the case.

## Review Focus

- Sign-in at 00:10 on the service day (24 h session, the longest allowed) (Task 1).
- A daylight-saving zone on the changeover day (Task 1).
- Settings unreadable: sign-in still works, 12 h (Task 1).
- A roster push that is partial or a glitch never brings anyone back (Task 3).
- Two students with the same name, one graduated (Task 3).

---

### Task 1: Y15 signed in until midnight on youth night

**Files:** Modify `src/services/auth.service.ts` (`login`, `issueTokenFor`), `docs/areas/security.md`. Tests: `auth.service.test.ts`, `checkin.login.test.ts`.

**Interfaces – Produces:** private `sessionEnd(): Promise<number>` inside `makeAuthService`; no public change.

- [ ] **Step 1: failing tests** in `checkin.login.test.ts`, using `world()`, `w.at(iso)` and the seeded `quadlogin`. Assert the end by moving the clock: the token resolves one second before the expected end and is null one second after.

```ts
describe('Y15 the normal session', () => {
  const ends = async (signIn: string, end: string, structure = {}) => {
    const w = await world(structure); w.at(signIn);
    const { token } = await w.auth.login({ email: 'quadlogin', password: PW });
    w.at(new Date(Date.parse(end) - 1000).toISOString()); expect(await w.auth.resolveToken(token)).not.toBeNull();
    w.at(new Date(Date.parse(end) + 1000).toISOString()); expect(await w.auth.resolveToken(token)).toBeNull();
  };
  it('Friday 9 am: midnight', () => ends('2026-10-08T23:00:00Z', '2026-10-09T14:00:00Z'));
  it('Friday 3 pm: 12 h, so 3 am', () => ends('2026-10-09T05:00:00Z', '2026-10-09T17:00:00Z'));
  it('Friday 12:10 am: midnight, the longest session', () => ends('2026-10-08T14:10:00Z', '2026-10-09T14:00:00Z'));
  it('Tuesday: 12 h', () => ends('2026-10-05T23:00:00Z', '2026-10-06T11:00:00Z'));
  it('another zone and service day', () => ends('2026-10-09T20:00:00Z', '2026-10-10T11:00:00Z', { timeZone: 'Pacific/Auckland', serviceDayOfWeek: 6 }));
});
```

  Work out the Auckland case from the zone's real offset on that date before trusting the numbers (NZDT is UTC+13: 9 am Saturday to midnight is `2026-10-10T11:00:00Z`). Also: `issueTokenFor without ttlMs follows the same rule`; `a 60 s preview token on a Friday still ends after 60 s`; `settings.getSettings throwing gives 12 h and the sign-in succeeds`; `the door login is unchanged` (existing cases stay as they are).
- [ ] **Step 2:** `npx vitest run src/tests/auth.service.test.ts src/tests/checkin.login.test.ts` fails.
- [ ] **Step 3: build.**

```ts
// Y15: a normal session lasts 12 h, or to the next local midnight on the service day if that is later. Unreadable settings = 12 h.
const sessionEnd = async (): Promise<number> => {
  const plain = now() + TOKEN_TTL_MS;
  try {
    const s = (await opts.settings?.getSettings())?.ministryConfig.structure;
    if (!s) return plain;
    const day = brisbaneToday(new Date(now()), s.timeZone);
    return weekdayOf(day) === s.serviceDayOfWeek ? Math.max(plain, instantOf(addDays(day, 1), '00:00', s.timeZone)) : plain;
  } catch { return plain; }
};
```

  Copy the exact helper calls and argument order from `checkinWindow` in the same file; if both then share three lines, leave them. `login`: `let expiresAt = isDoor(fresh) ? 0 : await sessionEnd()`, with the door branch as it is. `issueTokenFor`: `ttlMs !== undefined || isDoor(user) ? now() + (ttlMs ?? TOKEN_TTL_MS) : await sessionEnd()`.
- [ ] **Step 4:** tests pass, with `src/tests/quad-pin.auth.test.ts` (the PIN token copies the end). **Step 5:** `docs/areas/security.md`: the rule, the 24 h maximum, and line 61's "a sign-in lasts 12 h" corrected. **Step 6:** commit: `feat(auth): stay signed in until midnight on youth night (Y15)`.

### Task 2: Y22 birth dates kept to a login's own group; Y8 the server name filter

**Files:** Modify `src/services/student.service.ts` (`list`). Tests: `visibility-matrix.test.ts`, `student.service.test.ts`, `phone-scope-sweep.test.ts` (run only).

- [ ] **Step 1: failing tests**
  - visibility-matrix: give the seeded students a `dateOfBirth` and an `atRiskStatus`, then `Y22: crossGrade rows outside the login's group carry no birth date and no at-risk mark`: for `juniorGirls` with `{ crossGrade: true }` the grade 10 girl has both `null` and keeps `firstName`, `grade`, `gender`, `id`; the grade 8 girl has both real values; admin and an all-quad oversight see the grade 10 values; a one-group oversight gets the nulls, as the group login does.
  - student.service: `Y8: the name filter folds accents, apostrophes and spaces`: `obrien`, `o brien`, `zoe`, `mary jane` find `O'Brien`, `Zoë`, `Mary Jane`.
- [ ] **Step 2:** fails. **Step 3: build.** In the final `map`, when `cohortScoped(actor)` and `!canAccessStudent(actor, s.grade, s.gender, structure)`, spread `{ dateOfBirth: null, atRiskStatus: null }` last. The `query` filter: every whitespace token of the query, through `matchFold`, is inside `matchFold(first + last)`. Import `matchFold` from `link-rules`.
- [ ] **Step 4:** `npx vitest run src/tests/visibility-matrix.test.ts src/tests/student.service.test.ts src/tests/phone-scope-sweep.test.ts src/tests/dnc-strip.test.ts` passes. **Step 5:** commit: `fix(privacy): no birth dates outside a login's group; folded name filter (Y22, Y8)`.

### Task 3: Y7 a graduated student who is back in a grade comes back

**Files:** Modify `src/services/link-rules.ts` (beside `graduations`), `src/services/sync.service.ts` (after `rematchRoster`, before the birthday block near 447). Tests: `link-rules.test.ts` (beside "graduations"), the sync test that covers graduations (`grep -ln graduat src/tests/*.ts`).

**Interfaces – Produces:** `returns<S extends MatchStudent>(roster: LinkRosterRow[], incoming: GradeIn[], students: S[]): S[]`.

- [ ] **Step 1: failing tests**, pure function: a graduated student matched to an active `student` row with incoming grade 11 is returned; grade blank, missing, 5, 13 or 8.5 is not; archived (`active: false`) is not; a leader kind is not; two students the row could match (`match: 'ambiguous'`, no `studentId`) is not; a glitch push (`gradeGlitch`) gives `[]`; a student with `graduatedAt: null` is not returned. Sync: `a graduated student pushed back in grade 11 has graduatedAt null after the push, and a second push changes nothing`; `a roster push refused as shrunk or older clears nobody`.
- [ ] **Step 2:** fails. **Step 3: build.** The function reuses `matchedStudent(r, byId, now)` as `graduations` does, reading the grade from `incoming`, not from the stored row. In the service, inside the same `k === 'roster'` path and after `rematchRoster`: `for (const s of returns(await d.link.roster(), inRows, await d.students.findAllWithGraduated())) await d.students.setGraduated(s.id, null);` (`returns` itself gives `[]` on a glitch push). The early returns above already stop a refused push from getting here. If `rematchRoster` does not match graduated students, use their stored roster `studentId`; if there is none, no change (say so in a comment, do not widen matching).
- [ ] **Step 4:** `npx vitest run src/tests/link-rules.test.ts src/tests/sync.service.test.ts src/tests/sync.guard.test.ts src/tests/off-roster.test.ts` passes. **Step 5:** one line in `docs/areas/elvanto-link.md`. Commit: `feat(link): a student back in a grade is no longer graduated (Y7)`.

### Task 4: Y28 prayers off keeps the rows (test only)

**Files:** Test `src/tests/prayer.service.test.ts` (the switch describe near 313).

- [ ] **Step 1:** add `Y28: rows are still there after the switch is turned on again`: create one prayer with it on; turn `modules.prayers` off, `list` rejects with `MODULE_DISABLED`; turn it on, `list` returns the same id and text. `withModule` makes a new repository each call: build one repository and one settings store and switch the setting between reads. It must pass with no source change; if it does not, stop and report. **Step 2:** commit: `test(prayers): rows survive the switch (Y28)`.

### Lane done

`npx tsc --noEmit`; the test files named above; then the acceptance file (190 checks, about 160 s), with its own command, which copies it in and takes it out again (never commit it, never edit it):

```bash
WT=/c/Users/ThomasPC/wt/ys-d; T=src/tests/zz-accept-access.test.ts; cp /c/dev/review-2026-12-22/accept/access.test.ts "$WT/$T" && (cd "$WT" && npx vitest run "$T"; rm -f "$T")
```

Every `[NOW]` check stays green and your own `[AFTER Y15]` and `[AFTER Y22]` checks are green; the other `[AFTER …]` checks belong to other lanes and stay red here. If you added a route, or a detail a login did not see before, its table goes red: say so in the report. Report interfaces, commits, results.
