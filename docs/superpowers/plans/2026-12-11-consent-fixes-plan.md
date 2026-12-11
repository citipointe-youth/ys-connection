# Consent hub fixes (lane B) Implementation Plan

> For agentic workers: use superpowers:executing-plans (inline) or subagent-driven-development. Steps use checkbox syntax. Read the round's house rules file (`fcm-RULES.md`, kept outside the repo) first (binding: memory mode only, explicit-path commits, no push/ship, LF, fictional names, no 44 px changes).

**Goal:** B1-B8 of `docs/superpowers/specs/2026-12-11-consent-fixes-design.md`. **Architecture:** YS cancels waiting saves and holds texts at the claim; console refuses declined rows and plans the sibling text around them; no contract bump, no migration. **Tech:** TypeScript + vitest (YS), plain Node verify scripts (console).

**Review matrix (total reviewers: 2):** one combined standard-sonnet reviewer after batch 3 (YS), one after batch 4 (console + whole lane). Gates once at the end per RULES.

**Batches, run in order (each ends with named tests green and a commit):**
1. YS: B1 cancel + B5 form overlay + B6 wording + B8 doc (+ SPA toast, SW bump)
2. YS: B2 YS side + B3 quiet-hours hold
3. YS: B7 Friday-chain test + YS docs
4. console (its lane-B worktree): B1 refuse declined + B2 two-year step 0 + B4 sibling text + console docs

YS gate (end of each YS batch): `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`. Console gate (end of batch 4): `npm test`, plus `node spike/e2e-ys-link.js` (offline stub YS, runs when link files change). Console test env: temp `LOCALAPPDATA`, `ELVANTO_SYNC_NO_SMTP=1`, `ELVANTO_SYNC_GUI_PORT=4297`; never require a runner. Probes are already deleted; do not recreate them (the regression checks below replace them).

---

## Batch 1 (YS): Decline cancels, form Decline kept, wording, doc

Files: `src/services/link-intake.service.ts`, `src/services/link.service.ts`, `public/index.html`, `public/sw.js`, `docs/areas/consent-flows.md`; tests `src/tests/link-intake.test.ts`, `link-consent-snapshot.test.ts`, `intake-decline.spa.test.ts`, `fx2-copy.spa.test.ts`.

### Task 1.1: `cancelWaiting` (B1, YS)
- [ ] Write failing tests in `link-intake.test.ts` (block "Decline cancels waiting work"; reuse its `h` harness: queue via `link.batch`, then Decline via `intakeMark`):
  - pending `intakeSave`, `intakeText` (mode intake) and `consentSave`, `consentChoice` (mode consent) of the declined (mode, date, row) end `cancelled`; result item has `cancelled: n, inFlight: 0`.
  - a CLAIMED save (`d.link.claim` first) stays `claimed`; result `inFlight: 1`; a later console `sent` result still applies.
  - another row's, another date's and the other mode's pending work is untouched.
  - replaying the same mark id returns counts 0 and changes nothing; after cancel, a new save on that row is refused `DECLINED_REFUSAL`; Undo then a new save queues (key freed).
  - an Undo mark cancels nothing.
- [ ] Run `npx vitest run src/tests/link-intake.test.ts -t "cancels waiting"`: FAIL.
- [ ] In `link-intake.service.ts` export `cancelWaiting(link, mode, date, row, by): Promise<{cancelled:number; inFlight:number}>`: `link.listActions({ types: ['intakeSave','consentSave','intakeText','consentChoice'], statuses: ['pending','claimed'] })`, keep those whose `modeOf(type)` equals mode (intakeSave/intakeText = intake, consentSave/consentChoice = consent) and payload `date`/`row` match; `pending` -> `await link.cancelPending(id, by)` (true = cancelled, false = it was just picked up = inFlight); `claimed` -> inFlight. Export `modeOf` or inline the 2-line map.
- [ ] In `link.service.ts`: `markDeclined(type, p, by)` calls `intake.setDeclined(...)` FIRST, then, for `mark === 'decline'` on mode intake/consent, `cancelWaiting(d.link, ..., by)` and returns the counts; both call sites (insert path ~980 with `it.id`; replay ~649 with `prev.id`) pass them. `ok()` adds `...(counts ? { cancelled, inFlight } : {})`; add the two optional fields to `ItemResult` (phone API only). Replay returns zeros.
- [ ] Run the same test: PASS. Run `npx vitest run src/tests/link-intake.test.ts src/tests/link-errors.test.ts`.
- [ ] Commit: `git add src/services/link-intake.service.ts src/services/link.service.ts src/tests/link-intake.test.ts` / `feat(consent): Decline cancels the person's waiting saves and parent texts (B1)`.

### Task 1.2: Unmatched-form Decline overlay (B5)
- [ ] Failing test in `link-consent-snapshot.test.ts`: snapshot with an `unlinked` row (subId S, no `declined`); queue `intakeMark {mode:'form', date, row:S, mark:'decline'}` -> `consentSnapshot` row `declined: true`; a console push of the same row without the flag keeps it; then `undo` -> false even if the push says true; a `refused` mark and a `cancelled` mark are ignored (use `d.link.applyResults` refused); a per-block mark `S:1` does not change the form row. Same expectation through `consentLookup` kind `unlinked`.
- [ ] Run: FAIL. Implement a small helper in `link-intake.service.ts` `formDeclines(link): Promise<Map<subId, boolean>>` (`listActions({types:['intakeMark']})` newest first, mode 'form', whole-form row, status not refused/cancelled, first per row wins) and apply it in `link.service.ts` `consentSnapshot` (kind `unlinked`) and where a `consentLookup` of kind `unlinked` is returned (~1401). Rows lacking the flag key get it only when a mark exists (the SPA shows the button only when the key is there).
- [ ] Run `npx vitest run src/tests/link-consent-snapshot.test.ts src/tests/consent-hub.spa.test.ts`: PASS. Commit with explicit paths: `feat(consent): an unmatched form's Decline is kept by the app (B5)`.

### Task 1.3: SPA toast and confirm wording (B1 text, B6)
- [ ] Failing tests: `intake-decline.spa.test.ts` (extractFn/loadFns pattern in that file): `_hubMarkRow` toast for `{cancelled:2,inFlight:0}` = "Declined. Cancelled 2 waiting saves and texts. Undo is under the Declined chip."; `{cancelled:0,inFlight:1}` says "1 is already being sent and cannot be stopped from here."; zero/zero keeps the old `DECLINED_SAY`; one toast per tap (`_hubDeclAll` sums over the person's rows). `fx2-copy.spa.test.ts`/the Decline modal test: the line is "Cancels this person's waiting saves and parent texts. Undo is under the Declined chip." and no "Writes to Elvanto" in the Decline modal.
- [ ] Implement in `public/index.html`: `_hubMarkRow` returns `{cancelled, inFlight}` from `_ikOutcome` result (and takes `quiet` so `_hubDeclAll` can sum and toast once); replace the `_hubDeclAsk` ik-line (~16922). Keep `esc()` on every string. Add the B3 line to the Text parents confirm (~17100): "Texts go out 7 am to 9:30 pm. Later ones wait until 7 am." (test in batch 2, task 2.3 pins it; add it here only if trivial, else there).
- [ ] Bump `public/sw.js` `CACHE` to the next free `ysc-vN` (v213 unless taken; the orchestrator renumbers at merge).
- [ ] `node scripts/check-spa-syntax.js`, `npx vitest run src/tests/intake-decline.spa.test.ts src/tests/fx2-copy.spa.test.ts src/tests/spa-xss-guard.test.ts`: PASS. Commit explicit paths.

### Task 1.4: Doc drift (B8)
- [ ] Edit `docs/areas/consent-flows.md` line 5: replace "no row finished for 3 min = "Still saving — check back later." and the 5 s poll stops (`stale`)" with "not every row done and the console not seen for 10 min = "Still saving — check back later." and the 5 s poll stops (`stale`)". Add under "Decline, Declined chip": B1 cancel rule (one paragraph, incl. claimed = said plainly, console refuses declined rows), B5 overlay and its 14-day limit, B6 wording; and fix the "Confirm lines" bullet in the 8 Dec round (Decline no longer carries "Writes to Elvanto.").
- [ ] Gate: `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js` all green. Commit docs.

---

## Batch 2 (YS): two-year step 0 and quiet hours

Files: `src/services/link-rules.ts`, `link.service.ts`, `dnc.ts`, `connection-audit.service.ts`, `sync.service.ts`, `src/core/link-types.ts`, `src/repositories/in-memory/link.repository.ts`, `src/repositories/supabase/supabase.link.ts`, `public/index.html`, `public/sw.js`, docs.

### Task 2.1: `peopleFlowNames` + `isConsentStep` (B2, YS)
- [ ] Failing tests in `link-rules.test.ts`: names `['Brisbane - Youth - New People 2026','Brisbane - Youth - New People 2027', 'Other 2026']`, prefix "Brisbane - Youth - New People": today `2027-01-12` -> `[2027 name, 2026 name]`; today `2026-12-11` -> `[2026 name]` (2027 is above today's year: current = 2026; nothing below); only a 2026 flow in January 2027 -> `[2026]` (current falls back, no last-year); blank prefix -> `[]`; same-year tie keeps the shortest name. `isConsentStep(r, [..two..])`: step 0 of either flow true, step 1 false, a third flow false; `isConsentStep(r, 'name')` and `null` still work.
- [ ] FAIL, then implement: `peopleFlowNames(names, today, prefix): string[]` built on the same regex (current = existing rule; last = highest year strictly below the current's year, shortest name); `isConsentStep(r, people: string | readonly string[] | null)`. Keep `peopleFlowName` (setup display).
- [ ] Failing service test (`link-tonight.test.ts` or the file that tests `CONSENT_CHECK_FIRST`; find with `grep -rn CONSENT_CHECK_FIRST src/tests`): fixed clock `2027-01-12`, flow rows for the 2027 flow and a 2026 step-0 row for a person with no consent: `completeStep` on the 2026 row is refused `CONSENT_CHECK_FIRST`; `GET /link/flows` row has `consentStep: true`; the same row with step 1 completes; with the 2026 step-0 list empty nothing changes. Then implement: `peopleFlowOf` returns `string[]` (rename note: callers `consentWait`, the `completeStep` check ~895, `flows()` ~1340-1364, `link.service` ~558, `dnc.ts` ~110, `connection-audit.service.ts` ~181-188 (its phone tie-break uses `people[0]`, the current flow)).
- [ ] Run `npx vitest run src/tests/link-rules.test.ts src/tests/link-tonight.test.ts src/tests/consent-roster.test.ts src/tests/consent-buckets.test.ts` + the CONSENT_CHECK_FIRST file. Commit explicit paths.

### Task 2.2: quiet hours at the claim (B3)
- [ ] Failing tests: `link-rules.test.ts` `inQuietHours(now, tz)` (21:29 Brisbane false, 21:30 true, 06:59 true, 07:00 false; `Australia/Perth`, a zone with DST). New `src/tests/sync-claim-hold.test.ts` (memory container, `vi.setSystemTime`, claim body from the fixtures like `link.routes.test.ts`): pending `intakeSave` + `intakeText` at 21:40 site time -> claim leases the save only; the stored console capabilities still list `intakeText` live, and a new `intakeText` batch item at 21:45 is accepted (not `LinkUnavailable`); claim at 07:00 leases the text; a text queued at 06:59 waits until 07:00; a `claimed` own-lease text is not re-handed during the hold and is after it; repo-level test for `hold` in `link-repo-suite.ts` so memory and supabase suites share it.
- [ ] Implement: `QUIET_FROM='21:30'`, `QUIET_TO='07:00'`, `inQuietHours(now, tz)` in `link-rules.ts` (use its `wall`); `ClaimArgs.hold?: ActionType[]`; in-memory `claim` filter `!(a.hold ?? []).includes(r.type)`; supabase `types` filtered the same way before `if (!types.length) return []`; `sync.service.claim` passes `hold: inQuietHours(now(), structure.timeZone) ? ['intakeText'] : []`.
- [ ] Run `npx vitest run src/tests/sync-claim-hold.test.ts src/tests/link-rules.test.ts src/tests/auto-run-sync.test.ts src/tests/link.routes.test.ts` (and the supabase repo suite if it runs offline). Commit.

### Task 2.3: Text parents line (B3 SPA) + docs
- [ ] Failing SPA test (`hub-bulk-skip.spa.test.ts` or `fx2-copy.spa.test.ts`): the Text parents confirm contains "Texts go out 7 am to 9:30 pm. Later ones wait until 7 am." Implement at `public/index.html` ~17100 (`esc()`), bump nothing new if batch 1 already bumped in this branch (one bump per branch is enough).
- [ ] Docs in `docs/areas/consent-flows.md` (B2 rule in the "Consent step" bullet; B3 hold: where, hours, no drop) and `docs/areas/elvanto-link.md` (claim `hold`). Gate green. Commit.

---

## Batch 3 (YS): Friday-chain test (B7) + YS docs

Files: new `src/tests/friday-chain.test.ts`, new `src/tests/helpers/stand-in-console.ts`; docs `docs/areas/dev-testing.md`, `docs/areas/link-contract-revs.md`, `docs/areas/open-items.md`, `CLAUDE.md` (SW number if bumped).

### Task 3.1: stand-in console helper
- [ ] `helpers/stand-in-console.ts`: built on `startMemoryServer` (`helpers/memory-server.ts`), `LINK_SYNC_TOKEN` as in `link.routes.test.ts`, shapes from `src/tests/fixtures/elvanto-link/` (claim request/response, push-intake, result request). API: `push(kind, rows)`, `claim({max, caps})`, `result(id, outcome)`, `texts()`; no network but the in-process server; no timers.

### Task 3.2: the scenario (spec "B7 scenario", 5 steps)
- [ ] Write the test first, all five steps in one sequential `describe`, `vi.useFakeTimers({ toFake: ['Date'] })` + `vi.setSystemTime`. It must FAIL on current master for steps 3 (text not held) and 4 (not cancelled), PASS after batches 1-2: run it once with the batch-1/2 code stashed by reverting nothing (a quick mutation check: temporarily comment the `cancelWaiting` call, see step 4 fail, restore).
- [ ] Phone side uses the real routes (`/link/batch`, `/link/hub`, `/link/hub/pick`, `/link/consents/snapshot`) with item shapes built from `link-contract` types; assert the result fields `cancelled` / `inFlight` the SPA reads.
- [ ] `npx vitest run src/tests/friday-chain.test.ts` PASS; full gate green. Commit.

### Task 3.3: YS docs
- [ ] `dev-testing.md`: one paragraph "Friday chain" (file, helper, runs in plain `npx vitest run`, fake Date). `link-contract-revs.md`: a dated entry "2026-12-11 consent fixes: no rev change; claim `hold` is server-internal; capabilities unchanged". `open-items.md`: durable form-decline table (open point), 14-day limit. `CLAUDE.md`: if the SW number moved, the "now `ysc-vN`" text. Commit.

---

## Batch 4 (console `fcm-con-b`): refuse declined, two-year step 0, sibling text

Read first: `CLAUDE.md`, `spike/CLAUDE.md`. Files: `src/ys-intake.js`, `src/youth-gather.js`, `src/youth-plan.js`, `src/interact-api.js`; tests `spike/verify-ys-intake.js`, `spike/verify-flow-year.js`, `spike/verify-youth-plan.js`, `spike/verify-intake-gather.js`; docs `docs/areas/youth-intake.md`, `docs/areas/ys-link.md`.

### Task 4.1: refuse a declined row (B1, console)
- [ ] Failing check in `verify-ys-intake.js` section 6 (use its `chainApi`; add `more: () => ({ declined: true })`): `intakeSave`, `intakeText` and `consentChoice` with the re-planned row declined -> `refused`, reason `plan-changed`, `acts(api).length === 0`, and the same row with `declined` absent still sends (guards the fix). Check name: "a declined row is refused before any act (B1)".
- [ ] Implement: in `chain()` after the first `replan`, `if (cur && cur.declined) return R.refused(row, 'plan-changed')`; same after `rowOf()` in `choice()`. No new reason, no contract change. Re-check inside the loop is not needed (a mark lands between rows, not mid-chain).
- [ ] `node spike/verify-ys-intake.js` (temp LOCALAPPDATA) PASS. Commit explicit paths.

### Task 4.2: two-year step 0 (B2, console)
- [ ] Failing checks in `verify-flow-year.js` (fixed `now`): list with "<prefix> 2026" and "<prefix> 2027": `FLOW.people` unchanged (one flow); `FLOW.peopleLast(list, site, new Date('2027-01-12'))` = the 2026 flow; `new Date('2026-12-11')` = `[]` (current is 2026, nothing below); only one flow = `[]`; a blank site name refuses as `FLOW.people` does. In `verify-intake-gather.js`: with a stub reader holding a 2026 step-0 row for a student, `consent()` in January 2027 finds the row (not "Not found in consent step"); with the 2026 flow missing its step 0 or missing entirely the gather still succeeds.
- [ ] Implement in `youth-gather.js`: `FLOW.peopleLast`; add it to `FLOW_NAME`; `stepRefs(reader, STEP.people0, site)` = `[current, ...last-year if it resolves]` (last-year `stepRef` failures swallowed with `soft`); `findRow(reader, refs, facts)` accepts an array and tries each in order (current first), `rowIn` already carries the row's own flow/step; `consent`, `consentFamily`, `warm` use the array; `otherList` lists both and tags nothing new. Step 1 callers (`STEP.people1`) are NOT changed.
- [ ] `node spike/verify-flow-year.js && node spike/verify-intake-gather.js` PASS; `npm test -- verify-syntax`. Commit.

### Task 4.3: sibling text (B4)
- [ ] Failing checks in `verify-youth-plan.js` after F3 stage 0 (reuse `child()`, `bo()`, `parent()`): `P.planIntake(data, { ..., declined: new Set([U(1)]) })` -> text (`complete` parent) on Bo's row only, Avery's row none; `declined: new Set()` -> back on Avery's; both declined -> neither row has it; a declined owner that is not first in order (Bo declined, Avery owner) changes nothing; a second parent with two kids behaves per parent.
- [ ] Implement `planIntake(..., declined)` (a `Set` of child form ids = row keys; `planConsent` already takes the same shape): in the sibling loop the `can` / owner pick skips declined indexes; a declined row never keeps the text step (it falls in the existing `steps.filter(!isText)` path). `interact-api.js` ~288 passes `declined: new Set(Object.keys(marks).filter((k) => marks[k] === 'decline'))`, the same expression its consent branch builds.
- [ ] Run `verify-youth-plan.js`, `verify-intake-gather.js`, `verify-ys-intake.js`, `verify-consent-hub-c1.js`. Commit.

### Task 4.4: docs + whole-suite gate
- [ ] `docs/areas/youth-intake.md` (declined rows are never written or texted; sibling text owner rule; two-year step 0) and `docs/areas/ys-link.md` (YS cancels pending work at Decline; quiet hours are YS-side, nothing to do here; no LINK_REV change). Note in `ys-link.md` the C:\ compatibility line: old console + new YS and the reverse are both safe.
- [ ] `npm test` (whole suite, exact totals in the report), `node spike/e2e-ys-link.js`. Commit docs.

---

## Self-review
Spec coverage: B1 (1.1, 1.3, 4.1), B2 (2.1, 4.2), B3 (2.2, 2.3), B4 (4.3), B5 (1.2), B6 (1.3), B7 (3.x), B8 (1.4). No contract bump, no migration, `0074` untouched. YS ships before the console (batches 1-3 before 4 merge/ship order). Open points are in the report, not here.
