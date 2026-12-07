# Admin handover build Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the admin-handover round: the console reports its health to YS, Admin > Is it working? shows a status panel, the console automates away the manual consent and retry chores, and the YS copy and UI clusters C4-C13 land, with docs, and the build stops before ship.

**Architecture:** Two repos on one integration branch each (`feat/admin-handover`). Four lanes on disjoint files, merged in a fixed order. YS ships first and accepts old and new claims (rev 31 and rev 32), so the console can ship later. All spec rulings are final.

**Tech Stack:** YS: TypeScript/Express, zod, vitest, one inline-script SPA (`public/index.html`), Supabase migration. Console (11.1): Node CommonJS, offline suite `spike/verify-*.js` run by `scripts/test.js`.

**Spec:** `C:\Users\ThomasPC\wt\ys-handover\docs\superpowers\specs\2026-12-08-admin-handover-build.md` (commit acded8e4). Thomas's rulings: `C:\dev\e2e-review\admin-handover\BUILD-DESIGN.md`. Section numbers below ("spec 2.3") point into the spec; copy strings verbatim from it. Where the spec and this plan disagree on a name, this plan's "Shared interfaces" wins.

## Global Constraints

- Live data is read-only. Memory mode (`PERSISTENCE=memory`) for every screenshot and e2e run. Nothing touches HOMESERVER, live YS, live Elvanto or SMTP, with one exception: the single read-only OT-1 ask in task L2-6, routed through the orchestrator to the "home server" session (counts and dates only; open the page, press nothing). Stop servers by PID (the server process, then its tree with `taskkill /T /PID`), never by image name.
- Console: never `require` or run `run.js`-type runners by hand; syntax is `node --check <file>`; tests are `npm test -- <substring>` (offline suite) plus `spike/e2e-ys-link.js` against the stub or a local memory-mode YS only, with the test-only token values set in the step (never a live URL or real token). `release.sh` has no `--help`: read it or use `RELEASE_DRY=1`.
- YS: `npx vitest run <file>`; `node scripts/check-spa-syntax.js` after every `public/index.html` edit; full gate `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`. `esc()` every interpolation in the SPA.
- No PII in payloads, codes, status lines, tests or fixtures: counts, outcomes, codes, fictional names only (Sample Dummyton). No who-to-call text anywhere in the status panel.
- Commits: explicit paths, never `git add -A`; end every commit message with the attribution lines the session supplies. Lane branches never edit `public/sw.js` (bumped once, task I-1).
- `LINK_REV` 31 -> 32 on both sides; `MIN_CONSOLE_REV` stays 12. Next migration is `0070`; bump `LATEST_MIGRATION`.
- Copy rules (spec 2.3, 3.1, 4): use the exact strings in the spec; "Intentional Discipleship" appears once (C13); no new consent button.
- The build stops before ship (section "Ship order").

## Review Focus

Not exercised by the spec's own tests; each is pinned in the task named.

1. A console clock ahead of YS: a future `at` (each member) or `mail.since` must not read as "Ran in 3 days" or hold a row green for ever. A value more than `FUTURE_SKEW_MS` (24 h) after `now` makes that member "not reported" (row `off`, "Not reported yet."; no code, no push). A future `since` alone makes `mail` not reported (a clock that wrong is itself the fault). Server uses its `now`, the panel the browser's. Boundary test: exactly 24 h is allowed, 24 h and 1 ms is not (Y1-5, Y1-7).
2. `POST /sync/texts` with a malformed key (`complete:parent:` with no row), a null `resultAt` or a non-`intakeText` action: those rows are skipped, the reply is still 200 (Y1-4).
3. A console rolled back to rev 31 after a rev-32 report, or two consoles (old one stale): the newest by `lastSeenAt` wins, and `linkRev < 32` means health is null everywhere and all five codes are 0 (Y1-3, Y1-5).
4. Zero admins when the health push runs, or no claim yet: no items, so `claimOnce` burns no key (Y1-6).
5. A truncated or bad `ys-site.json` (half-written when read): ignored, the cut-off is '09:00' or config.json's, never a crash (L2-4).

## Lanes, worktrees, merge order

Integration worktrees (exist): YS `C:\Users\ThomasPC\wt\ys-handover` (`feat/admin-handover`, base 28ff3d99; tip = the commit that adds this plan); console `C:\Users\ThomasPC\wt\console-handover` (`feat/admin-handover`, base local master `c6cb1ce6`).

| Lane | Scope | Worktree and branch (new, under `C:\Users\ThomasPC\wt\`) | Base |
|---|---|---|---|
| L1 | claim, health, /sync/texts, error codes, push, status panel | YS `ys-ah-l1` (`ah/l1`); console `console-ah-l1` (`ah/l1`) | integration tips |
| L2 | console automate-away | console `console-ah-l2` (`ah/l2`) | console integration tip; rebased on `ah/l1` before L2-4 (see ys-link.js) |
| L3 | YS copy and UI C3-hub-copy, C4-C10, C12, C13 | YS `ys-ah-l3` (`ah/l3`) | YS integration tip **after L1 merged** |
| L4 | docs | YS `ys-ah-l4` (`ah/l4`); console `console-ah-l4` (`ah/l4`) | integration tips **after L1, L2, L3 merged** |

Create each with `git -C <integration worktree> worktree add C:\Users\ThomasPC\wt\<name> -b ah/<lane> feat/admin-handover`, then `npm ci` in it. Concurrency (max 2 builders): wave A = L1 and L2; wave B = L3; wave C = L4. Merge order into `feat/admin-handover` in both repos: **L1, then L2 (console), then L3 (YS), then L4**. Merge with `git merge --no-ff ah/<lane>` after the lane review is clean; the next lane rebases on the new tip first.

**File ownership (disjoint by file; the three shared files are named):**
- YS `public/index.html`: L1 owns only (a) the new `_ahStatusHtml` + `_ahStatusConsts` block placed directly after `_lkSeen`, (b) the `<div id="ah-status">` line, (c) the draw call beside `#lk-status` painting, (d) `_attnCounts` returning `errorsConsole`. L3 owns every other edit. L3 starts after L1 is merged, so there is no parallel edit.
- YS `src/services/error-log-text.ts`: L1 owns the five `console-*` entries, `COUNT_CODES` additions and the exported `CONSOLE_HEALTH_CODES`. L3 owns text edits to existing codes, `SETUP_CODES` (which spreads `CONSOLE_HEALTH_CODES`) and `STUDENT_FORM_FAILED` / `PARENT_FORM_FAILED`.
- Console `src/ys-link.js`: **L1 owns it first; L2 follows.** L1 owns `LINK_REV` (the long rev-history line ~736), `claimBody`, `healthNow`. L2 owns every other edit (texts fetch, cut-off write beside `writeAppRev`, `SITE_FACTS`, `promptDue`, old-week re-plan). Sequencing, so the two never edit the file at once: L1 builds Y1-1, L1-X, C1-1, C1-2 first (in that order) and commits them on `ah/l1`; L2 builds L2-1, L2-2, L2-3 and sends the L2-6 ask meanwhile, then runs `git rebase ah/l1` and only then starts L2-4, L2-5, L2-7. If L1's review changes `ys-link.js` later, L2 rebases again.
- The LINK_REV 31 assertion sweep (L1-X) edits existing tests in YS `link-contract.test.ts`, `check-save-again.spa.test.ts`, `link-consent-snapshot.test.ts` and the console `spike/verify-ys-*.js` files that grep finds; those files belong to L1 for that one edit. L2 edits `verify-ys-link-*` files only after the rebase.
- Console `src/alert-text.js`: L2 only. YS `public/sw.js`: task I-1 only. Docs: L4 only.

## Shared interfaces (named once; every task uses these names)

```ts
// YS src/core/link-contract.ts (exports); console mirrors by fixture bytes, not code
export const ConsoleHealth: z.ZodType<{
  lastFriday?: { at: string; outcome: 'done'|'issues'|'failed'; code: string|null } | null;
  digest?:     { at: string; outcome: 'done'|'failed'; code: string|null } | null;
  mail?:       { ok: boolean; at: string; code: 'auth'|'sender'|'other'|null; since: string|null } | null;
  update?:     { ok: boolean; at: string; code: 'swap-failed'|'rolled-back'|'broken'|'stage-failed'|null } | null;
}>;                                     // spec 1.1 zod text is the implementation; each member and the block carry .catch(undefined)
export const TextsRequest, TextsResponse; // { contractVersion, consoleId } -> { texts: {row: string; ymd: string}[]; truncated: boolean }
export const LINK_REV = 32;
// YS src/core/link-types.ts: ConsoleRow += health?: ConsoleHealth | null
// YS src/services/link.service.ts: LinkStatus += health?: ConsoleHealth | null; consoleVersion?: string | null  (admin only)
// YS src/services/console-health.ts (new, L1): pure, shared by sweepStale (Y1-5) and the push kind (Y1-6)
export const FRIDAY_STALE_MS = (7 * 24 + 4) * 3600e3;
export const FUTURE_SKEW_MS = 24 * 3600e3;                 // an `at`/`since` later than now + this is "not reported"; mirrored in the SPA like FRIDAY_STALE_MS
export type ConsoleHealthCode = 'console-friday-failed'|'console-friday-missing'|'console-mail-failed'|'console-digest-failed'|'console-update-failed';
export function consoleHealthFlags(c: ConsoleRow | null, now: Date): {
  codes: Record<ConsoleHealthCode, boolean>;               // all false when c is null or c.linkRev < 32 or c.health is empty
  keys: { mail?: string; friday?: string; fridayMissing?: string }; // push once-keys: mail:${since}, friday:${at}, friday-missing:${at}
};
// YS error-log-text.ts: export const CONSOLE_HEALTH_CODES: readonly ConsoleHealthCode[]
// YS SPA: function _ahStatusHtml(st, attn, now): string   // '' unless S.user.role === 'admin'
```

Console (Node, `src/ys-link.js`): `healthNow(): {lastFriday, digest, mail, update}` returns the `health` block for `claimBody`; **always sent on rev 32, members may be null, the block is never omitted**. State key `mail` in `state.json`: `{ok, at, code, since}` written by `email.js send()`. Update journal (`update-state.json`) gains `failedAt`, `failedCode`. Cut-off: claim reply `site.consentCutoff` (`^\d{2}:\d{2}$`) is written to `ys-site.json` as `{ "consentCutoff": "HH:MM" }` at `config.paths.siteFile` (new, `src/config.js`, beside `paths.appRev`, so tests and `effective()` use the same temp-LOCALAPPDATA path) by `writeSiteCutoff(file, hhmm)` (`ys-link.js`); read by `readYsSiteCutoff(file): string|null` (`run-settings.js`) inside `effective(config)`. Exit code: new `src/issue-exit.js` exports `NOTE_CATEGORIES = ['SUCCEEDED_WITH_ISSUES','NAME_COLLISION']` and `exitCodeForIssues(issues): 0|2` (2 only for a non-note issue); `run.js` calls it, `friday-email.js` uses `NOTE_CATEGORIES`. Late texts: `parentsOf` members gain `ysSent: string[]` (ymd) only for rows with no confirmed sent-log entry.

---

# Lane L1: claim, health, status panel

Worktrees: YS `ys-ah-l1`, console `console-ah-l1`. Execution order: Y1-1, C1-1 Steps 1-3, L1-X (YS half, then console half), C1-1 Steps 4-5, C1-2 (so `ys-link.js` is free for L2 early), then Y1-2..Y1-7, C1-3, C1-4, C1-5. Lane reviewer: deep, Sonnet, briefed with the diff range per repo (YS and console reviewed as two reads).

### Task Y1-1: Claim contract rev 32 and fixtures

**Files:** Modify `src/core/link-contract.ts` (claim ~232, `LINK_REV` :72, rev history); Create `src/tests/fixtures/elvanto-link/claim-request-rev32.json`, `texts-request-rev32.json`, `texts-response-rev32.json`; Test `src/tests/link-contract.test.ts`.
**Interfaces:** Produces `ConsoleHealth`, `TextsRequest`, `TextsResponse`, `LINK_REV = 32` (see Shared interfaces).

- [ ] **Step 1: Failing tests** in `link-contract.test.ts`: `claim parses with no health and linkRev 31` (old console); `claim parses with full health` (equals fixture content); `malformed health block: claim parses, health undefined`; `one bad member: that member dropped, other three kept` (bad `update.at` dropped; `lastFriday.code 'SIGTERM'` valid; a code of 41 chars or with a space rejected); `the three rev-32 fixtures parse`; `LINK_REV === 32`; `texts reply has no name fields` (keys are exactly `row`, `ymd`).
- [ ] **Step 2:** `npx vitest run src/tests/link-contract.test.ts`. Expected: FAIL (health unknown, LINK_REV 31).
- [ ] **Step 3:** Implement per spec 1.1 and 1.2: `ConsoleHealth` with `opt()` wrappers, `health: ConsoleHealth.optional().catch(undefined)` in `ClaimRequest`, `TextsRequest`/`TextsResponse`, `LINK_REV = 32`, rev-32 comment line "rev 32 (8 Dec 2026): claim += health; POST /sync/texts". Fixtures: fictional ids only; the claim fixture carries a full `health` block.
- [ ] **Step 4:** `npx vitest run src/tests/link-contract.test.ts -t "rev 32|health|texts|fixtures"` (the new tests). Expected: PASS. The old `LINK_REV` 31 assertions fail until L1-X; do not commit a red full file: commit after L1-X.
- [ ] **Step 5: Commit** `feat(link): rev 32 claim health + texts contract` (together with L1-X's YS half).

### Task L1-X: Update every `LINK_REV` 31 assertion (YS and console)

**Files:** YS: Modify `src/tests/link-contract.test.ts` (about nine places, ~239, 568, 628, 673, 735, 756, 794, 859), `src/tests/check-save-again.spa.test.ts:84`, `src/tests/link-consent-snapshot.test.ts:50`. Console (`console-ah-l1`): Modify the `spike/verify-ys-*.js` files that grep finds, at least `verify-ys-intake.js:145`, `verify-ys-link-alerts.js:34`, `verify-ys-link-contract.js:216/259`, `verify-ys-link-door-search.js:58`, `verify-ys-link-poller.js:863` (also `c.body.linkRev === 31`), `verify-ys-link-reassign.js:47`, `verify-ys-link-snapshot.js:188` (the ruling counts YS 3 files, console 8).

- [ ] **Step 1:** `grep -rn "LINK_REV\|linkRev.*31\|=== 31" src/tests` in `ys-ah-l1` and `grep -rn "LINK_REV\|linkRev.*31\|=== 31" spike` in `console-ah-l1`. Expected: the list above (and any more; fix them all). Run the two suites first to see them fail once the bump (Y1-1, C1-1) is in.
- [ ] **Step 2:** Change each assertion to 32 (compare to the imported/`require`d `LINK_REV` where the file already imports it, else the literal 32). A rev-31 claim fixture used as "old console" stays 31.
- [ ] **Step 3:** `npx vitest run src/tests/link-contract.test.ts src/tests/check-save-again.spa.test.ts src/tests/link-consent-snapshot.test.ts` (YS) and `npm test -- ys-link ys-intake` (console). Expected: PASS, whole files.
- [ ] **Step 4: Commit** in each repo: `test: LINK_REV 32 assertions`.

### Task Y1-2: Migration 0070 and health storage

**Files:** Create `supabase/migrations/0070_console_health.sql` (text in spec 1.4, one `alter table` for the kind check, `drop constraint if exists` as 0063 did, so a clean DB or a rerun does not fail); Modify `src/core/schema-version.ts` (`LATEST_MIGRATION = '0070'`), `src/core/link-types.ts:47`, `src/services/sync.service.ts` (`claim()`), `src/repositories/supabase/supabase.link.ts` (`toConsole` 46-50, insert list 203-206, conflict 207), `src/repositories/in-memory/link.repository.ts:129`; Test `src/tests/link.repository.test.ts`, `link.repository.supabase.test.ts`, the existing schema-version test.

- [ ] **Step 1: Failing tests:** in-memory: `health is stored on claim`, `a later claim without health keeps the old health`, `a claim with health replaces it`; supabase (mocked sql as the file already does): insert list carries `health`, SQL contains `health = coalesce(excluded.health, link_console.health)`, `toConsole` reads it; schema-version test passes only with `0070`.
- [ ] **Step 2:** `npx vitest run src/tests/link.repository.test.ts src/tests/link.repository.supabase.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement per spec 1.4. `sync.service.claim()` passes `health` into `d.link.claim({console})` only when present; jsonb via `sql.json(value)`.
- [ ] **Step 4:** same command plus `npx vitest run src/tests/schema-version` (match the file name with `ls src/tests | grep schema`). Expected: PASS.
- [ ] **Step 5: Commit** `feat(link): store console health (migration 0070)`.

### Task Y1-3: `status()` returns health and consoleVersion to admins only

**Files:** Modify `src/services/link.service.ts` (`LinkStatus` ~108; `status()` ~1082/1095); Test `src/tests/link.service.test.ts`.
**Interfaces:** Consumes `ConsoleRow.health`. Produces `LinkStatus.health`, `LinkStatus.consoleVersion`.

- [ ] **Step 1: Failing tests:** `admin gets health and consoleVersion`; `oversight, quad and leader get neither`; `health is null while the newest console's linkRev < 32` (rolled-back console); `two consoles: the newest by lastSeenAt supplies both fields`; `no console: both null`.
- [ ] **Step 2:** `npx vitest run src/tests/link.service.test.ts -t "health"`. Expected: FAIL.
- [ ] **Step 3:** Implement in `status()` inside the admin-only branch, from the console `status()` already reports; `consoleVersion` from `console.consoleVersion` (`ConsoleRow.consoleVersion`, `link-types.ts:48`).
- [ ] **Step 4:** same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(link): status health + consoleVersion for admins`.

### Task Y1-4: `POST /sync/texts`

**Files:** Modify `src/api/http/router.ts`, `src/api/controllers/sync.controller.ts` (use the existing sync controller path: `ls src/api`), `src/services/sync.service.ts`; Test `src/tests/link.routes.test.ts`, `route-registration.test.ts` (existing check; `vercel.json` and `sw.js` `API_RE` already match `/sync/`, confirm and change nothing).
**Interfaces:** Produces `SyncService.texts(consoleId): { texts: {row, ymd}[]; truncated: boolean }`.

- [ ] **Step 1: Failing tests:** `401 without the sync token`; `returns only intakeText actions with status sent`; `row is the step-1 id parsed from key complete:parent:<row>`; `ymd is resultAt as a site-time-zone day (an event at 23:30 UTC lands on the next Brisbane day)`; `newest first, capped at 200, truncated true over the cap`; `reply keys are only row and ymd` (no names); `malformed key, null resultAt and non-intakeText rows are skipped, still 200` (Review Focus 2); `a row marked send again is not returned, an unclear row marked "It's in Elvanto" is`.
- [ ] **Step 2:** Put these tests in `describe('sync/texts', ...)`; `npx vitest run src/tests/link.routes.test.ts -t "sync/texts"`. Expected: FAIL (404).
- [ ] **Step 3:** Implement per spec 4 C3 (A-?3): same guard as claim, window = the outbox as it stands (14-day delete already enforced), zod `TextsRequest`/`TextsResponse`.
- [ ] **Step 4:** the command above plus `npx vitest run src/tests/route-registration.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(sync): POST /sync/texts`.

### Task Y1-5: Console health error codes in `sweepStale`

**Files:** Create `src/services/console-health.ts` (see Shared interfaces); Modify `src/services/error-log-text.ts` (five entries per spec 3.1 table, `COUNT_CODES`, `CONSOLE_HEALTH_CODES`), `src/services/error-log.service.ts` (`sweepStale`, with explicit `record(code, 0)` for each false code); Test `src/tests/error-log.test.ts`, `error-log-text.test.ts`, new cases in a new `src/tests/console-health.test.ts`.

- [ ] **Step 1: Failing tests:** `consoleHealthFlags` table: each code true/false; `friday-missing` needs `lastSeenAt` within 24 h and a present `lastFriday` older than `FRIDAY_STALE_MS` (null `lastFriday` never raises it); `digest-failed` only within 8 days; all five false when `linkRev < 32`, when `c` is null, when health is empty; a member's `at` later than `now + FUTURE_SKEW_MS` is treated as absent (exactly 24 h allowed, 24 h + 1 ms not), a future `mail.since` alone makes `mail` absent (Review Focus 1); two consoles: the newest by `lastSeenAt` supplies the flags, a stale rev-31 one never does (Review Focus 3); keys are `mail:${since}`, `friday:${at}`, `friday-missing:${at}`. `error-log.test.ts`: through `sweepStale` each code appears (category `link`, tiers now/now/now/later/later, fixed line1/line2 from spec 3.1), clears to count 0 when the problem goes, and a flood of claims does not add rows; rows are exempt from `REFUSAL_KEEP_DAYS`.
- [ ] **Step 2:** `npx vitest run src/tests/console-health.test.ts src/tests/error-log.test.ts src/tests/error-log-text.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `consoleHealthFlags` (pure) and call it once in `sweepStale` after the `pending-24h` / `claimed-1h` evaluation; newest console by `lastSeenAt` as `status()` does. line1/line2 are fixed text (no data).
- [ ] **Step 4:** same command, then `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(error-log): five console-* health codes`.

### Task Y1-6: Health push to admins

**Files:** Create `src/services/health-alert.ts` (`makeHealthKind`, modelled on `makeSilentKind` in `silent-console-alert.ts`); Modify `src/services/alert-run.service.ts` (`OnceKind` `'health'`, `AlertKindName`, `ALWAYS_RUN_KINDS`), `src/container.ts:352` (register); Test `src/tests/alert-kinds.test.ts`, `alert-run.test.ts`.
**Interfaces:** Consumes `consoleHealthFlags(...).keys` (Y1-5); payload copy from spec 3.2 table; `prompt_sends` kind `'health'` (allowed by 0070).

- [ ] **Step 1: Failing tests:** each of the three pushes asserts the exact title and body strings from spec 3.2 and `tag` equal to `health:${key}`; `two consoles: only the newest by lastSeenAt is read` (Review Focus 3); `pushes once per key to admins only`; `second run with the same key sends nothing`; `a new mail.since pushes again`; `no items and no claimOnce when ctx.admins is empty` (Review Focus 4); `no push for digest or update failures`; `no friday-missing with lastFriday null`; `nothing when the console's linkRev < 32`; `no push when no console row`.
- [ ] **Step 2:** `npx vitest run src/tests/alert-kinds.test.ts src/tests/alert-run.test.ts -t "health"`. Expected: FAIL.
- [ ] **Step 3:** Implement `makeHealthKind(deps): OnceKind` with the three titles/bodies from spec 3.2; runs on `POST /sync/alerts` and cron like the other always-run kinds.
- [ ] **Step 4:** same command. Expected: PASS; `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(alerts): health push kind`.

### Task Y1-7: Admin status panel

**Files:** Modify `public/index.html` (only the four L1 regions listed under File ownership); Create `src/tests/admin-status.spa.test.ts` (uses the repo's `extractFn` pattern).
**Interfaces:** Consumes `LinkStatus.health`, `consoleVersion`, `lastSeenAt`; `_attnMine()`; produces `_ahStatusHtml(st, attn, now): string`, `_attnCounts` result gains `errorsConsole`.

- [ ] **Step 1: Failing tests:** one per named state in spec 2.4 asserting header text, folded vs shown rows and exact row copy from spec 2.3: `all good` (header "All good", six rows folded, fold text "Nothing to fix. Show all checks"), `email failing` ("Not working (1 problem)", mail row "Failing since ... Alert emails are not arriving."), `friday failed`, `PC offline` (Church PC "The console is offline since ...", the four health rows dot `off` and " (last report)"), `needs you` ("2 things for you"); `not reported yet` (online, no health: header "Can't tell yet. Waiting for the PC's first report.", health rows `off` "Not reported yet."); `never seen` ("Can't tell. Waiting for the PC."); `health present, lastFriday null`: "No Friday run yet." and header "All good"; `friday older than 7 d 4 h`: "No Friday run since ..."; `digest row hidden when null or older than 8 days`; `console version row hidden when health present and update null`; `non-admin role returns ''`; `attn null omits Needs you`; `errorsConsole is excluded from the Needs you error line`; copy cases from spec 2.3 (one assertion each): Friday `issues` warn ("Ran {day} with problems. See the error log below."), mail ok ("Working. Last sent ..."), digest ok and failed ("Sent ..." / "Failed ..."), Console version ok ("{version}. Last update OK.") and warn ("Update didn't install. The console retries by itself."), Needs you warn ("{n} thing(s) waiting." followed by the `_attnLines` sentences minus the offline line); `a future at or mail.since (beyond FUTURE_SKEW_MS, boundary exactly 24 h allowed) shows Not reported yet` (Review Focus 1); `nothing renders on Home` (the Home render has no `ah-status`); no output matches `/Thomas|\bring\b|\bcall\b/i`; `SPA FRIDAY_STALE_MS and FUTURE_SKEW_MS equal the server's` (extract the constants and compare to the `console-health.ts` exports).
- [ ] **Step 2:** `npx vitest run src/tests/admin-status.spa.test.ts`. Expected: FAIL (function missing).
- [ ] **Step 3:** Implement `_ahStatusHtml` as one pure function (no fetch, no timer) per spec 2.1-2.3 (variant C; reuse the System check `<details>` fold pattern); `<div id="ah-status"></div>` before `<div id="lk-status">`; draw call where `#lk-status` is painted; `_attnCounts` returns `errorsConsole` (rows whose code starts `console-`), Home keeps `errors`. Mirror comment on `FRIDAY_STALE_MS`.
- [ ] **Step 4:** the test file, then `node scripts/check-spa-syntax.js`, `npx vitest run src/tests/spa-xss-guard.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): Is it working? status panel`.

### Task C1-1: Console LINK_REV 32 and byte-copied fixtures

Worktree `console-ah-l1`. **Files:** Modify `src/ys-link.js:736` (`LINK_REV`, rev-32 history line), `spike/fixtures/ys-link/manifest.json`; Create (byte copy from `ys-ah-l1`) `spike/fixtures/ys-link/claim-request-rev32.json`, `texts-request-rev32.json`, `texts-response-rev32.json`; Test `spike/verify-ys-link-contract.js`.

- [ ] **Step 1:** In `verify-ys-link-contract.js` add: three rev-32 files byte-identical to the YS worktree copies and listed in the manifest; `LINK_REV === 32`.
- [ ] **Step 2:** `npm test -- ys-link-contract`. Expected: FAIL.
- [ ] **Step 3:** Copy the files (`cp`), edit manifest, bump `LINK_REV`.
- [ ] **Step 4:** `npm test -- ys-link-contract` and `node --check src/ys-link.js`. Expected: PASS once L1-X's console half has updated the old `=== 31` assertions in the same files (do L1-X before this step).
- [ ] **Step 5: Commit** `feat(ys-link): rev 32 fixtures` (with L1-X's console half).

### Task C1-2: `healthNow()` and the claim body

**Files:** Modify `src/ys-link.js` (`claimBody` ~1305: `health: healthNow()`; new `healthNow` beside it); Create `spike/verify-ys-link-health.js`.
**Interfaces:** Consumes `state.recentRuns(state, 100)`, `state.json` key `mail`, `update-state.json`. Produces `healthNow()` matching `ConsoleHealth`.

- [ ] **Step 1: Failing tests** (fixture state; temp LOCALAPPDATA like sibling verify files): weekly exit 0/2/1 -> `done`/`issues`/`failed`; note `failed - watchdog` -> `HUNG`; `failed - SIGTERM` -> `INTERNAL`; `failed - AUTH_REJECTED` -> `AUTH_REJECTED`; lock exit 3 skipped; noop and custom entries count as ran; `issues` at 21:10 then a noop 21:20 -> still `issues` with the same `at`; `failed` then a same-day noop -> `failed`; a lone noop -> `done` with its own `at`; weekly entry found past 8 newer entries; digest exit 2 -> `done`; `update` null when journal missing or `lastResult` null; `failedAt` set -> `{ok:false, at, code}`; `checked` after a failure keeps `ok:false`; `mail` absent -> null; `a fresh console (no runs, no mail, no journal) still sends health with four null members`, and `claimBody().health` is never undefined; output validates against the fixture claim's `health` shape; no output contains a name.
- [ ] **Step 2:** `npm test -- ys-link-health`. Expected: FAIL (file/function missing).
- [ ] **Step 3:** Implement `healthNow()` per spec 1.3 (no new module). `claimBody` always adds `health: healthNow()`; null members are allowed, the block is never omitted (an all-null block must reach YS so the panel can say "No Friday run yet.").
- [ ] **Step 4:** `npm test -- ys-link-health` and `node --check src/ys-link.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ys-link): report health in the claim`.

### Task C1-3: Mail state write in `email.js`

**Files:** Modify `src/notify/email.js` (`send()`); Test `spike/verify-notify.js`.

- [ ] **Step 1: Failing tests:** success writes `{ok:true, at, code:null, since:null}` via `state.saveMerged`; failure writes `{ok:false, at, code, since}` with code from `_describeError` (`auth`/`sender`/`other`); two failures keep the first `since`; a success after failure clears `since`; a `saveMerged` that throws leaves `send()`'s return/throw unchanged.
- [ ] **Step 2:** `npm test -- verify-notify`. Expected: FAIL.
- [ ] **Step 3:** Implement the write in try/catch; nothing else in `send()` changes.
- [ ] **Step 4:** `npm test -- verify-notify` and `node --check src/notify/email.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(notify): record mail health`.

### Task C1-4: Sticky update failure stamps

**Files:** Modify `scripts/update.js` (paths at ~516 swap-failed, 425 rolled-back, 420 broken, 231 stage-failed set `failedAt`/`failedCode`; `commit()` ~390 and the `installed` path ~490 clear them); Test `spike/verify-update.js`.

- [ ] **Step 1: Failing tests:** each of the four kinds sets `failedAt` and `failedCode` equal to the kind; `checked` and `deferred` leave them; `applied` and `installed` clear them.
- [ ] **Step 2:** `npm test -- verify-update`. Expected: FAIL.
- [ ] **Step 3:** Implement. The existing `defer('swap-failed')` call order is kept; stamp first.
- [ ] **Step 4:** `npm test -- verify-update` and `node --check scripts/update.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(update): sticky failure stamps`.

### Task C1-5: Lane L1 console end-to-end

**Files:** none (verification). Run in `console-ah-l1`.

- [ ] **Step 1:** `npm test -- ys-link` (all `verify-ys-link-*`), then `node --check` on every changed `src/*.js`/`scripts/*.js`.
- [ ] **Step 2:** `node spike/e2e-ys-link.js` (stub YS). Expected: all steps pass.
- [ ] **Step 2b:** Confirm port 4300 is free (`netstat -ano | findstr :4300` returns nothing). Shell: Git Bash; run `taskkill` as `cmd //c "taskkill /T /PID <pid>"`.
- [ ] **Step 3:** Local memory YS only, with test-only values. In `ys-ah-l1`: `LINK_SYNC_TOKEN=e2e-ah-test-token-not-a-secret-0123456789 PERSISTENCE=memory PORT=4300 npm run dev > <scratchpad>\ys-4300.log` in the background; record the PID of the server process (the `tsx watch` tree has a wrapper: find the PID listening on 4300 with `netstat -ano | findstr :4300`). The memory-mode admin password is printed in that log at start (a demo-only value): read it from the log. From `console-ah-l1`: `YS_LINK_TOKEN=e2e-ah-test-token-not-a-secret-0123456789 YS_ADMIN_PASSWORD=<that value> node spike/e2e-ys-link.js --url http://localhost:4300`. Expected: pass.
- [ ] **Step 3b:** Health check: log in (`POST /auth/login`, email `admin`, the same password) and `curl -H "Authorization: Bearer <token>" http://localhost:4300/link/status`. Expected: JSON with `health` an object (four members, null where the e2e had no run) and `consoleVersion` a string. Never a live URL.
- [ ] **Step 3c:** Stop the server: `taskkill /T /PID <pid>` for the listening PID (kills the tree), then confirm port 4300 is free. Never by image name.
- [ ] **Step 4:** Lane L1 full YS gate in `ys-ah-l1`: `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`. Expected: all green.
- [ ] **Step 5:** Request the lane review (matrix below), fix, merge in both repos.

---

# Lane L2: console automate-away

Worktree `console-ah-l2`. Lane reviewer: deep, **Opus** (consent logic); it also reviews L2-7 (see L2-6). All verify files use temp LOCALAPPDATA, fictional names. Order: L2-1, L2-2, L2-3 (no `ys-link.js`), send the L2-6 ask at once, `git rebase ah/l1` once `ah/l1` has C1-2 committed, then L2-4, L2-5, L2-8; L2-7 when the ask allows.

### Task L2-1: C1 warnings (A-?2) and the Friday email

**Files:** Create `src/issue-exit.js` (`NOTE_CATEGORIES`, `exitCodeForIssues(issues): 0|2`, see Shared interfaces); Modify `src/run.js` (~768: `process.exitCode = exitCodeForIssues(issues) || process.exitCode`, nothing else), `src/friday-email.js` (`renderFriday`, uses `NOTE_CATEGORIES`), `src/alert-text.js` (tiers stay `later`); Test `spike/verify-friday-email.js` (the pure module is required there; `run.js` never is).

- [ ] **Step 1: Failing tests:** `exitCodeForIssues: SUCCEEDED_WITH_ISSUES and NAME_COLLISION alone give 0`; `IDEMPOTENCY_SUSPECT (and any other category) gives 2, also beside a note`; a source check that `run.js` text contains `require('./issue-exit')` and `exitCodeForIssues(` (read the file as text; never require it);  the email lists those two under "Notes (nothing to do)" after the real items, not counted in the subject; a notes-only run has subject "Friday sync done"; parity: each YS item's text equals the YS `line1` for its code (fixture of YS line1s).
- [ ] **Step 2:** `npm test -- friday-email`. Expected: FAIL.
- [ ] **Step 3:** Implement per spec 4 C1.
- [ ] **Step 4:** `npm test -- friday-email`, `node --check src/run.js src/friday-email.js src/issue-exit.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(friday): warnings become notes`.

### Task L2-2: C2 email copy

**Files:** Modify `src/alert-text.js` (`body()` ~105, `LINES`/`FIXED` pointers); Test `spike/verify-alert-text.js`.

- [ ] **Step 1: Failing tests:** body contains `Check YS Admin > Is it working? If it still shows a problem, send this email to ${contact(settings)}.`; every console page pointer is written "(Advanced settings › <card>)" and no bare card name remains; "Run it from the console and watch Details on the Sync page" is unchanged.
- [ ] **Step 2:** `npm test -- alert-text`. Expected: FAIL.
- [ ] **Step 3:** Implement; grep `gui/public` to confirm each card name (Missed last night email, digest, camp, Messenger) before editing; change only names that exist under Advanced settings.
- [ ] **Step 4:** `npm test -- alert-text`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(alert-text): app link first, Advanced settings pointers`.

### Task L2-3: A-?4 missed-last-night retry

**Files:** Modify `src/schedule.js` (`tasksFor` ~150: `missed` gets `cascade({day, time:'9:00am'})` plus 10:00am, 11:00am, 12:00pm; `cascade()` untouched), `src/run-missed.js` (`LAST_SLOT_MIN = 12 * 60`), `src/alert-text.js` (`missedHeld` line2 from spec 4 C3 A-?4); Test `spike/verify-run-missed.js`, `spike/verify-schedule.js`.

- [ ] **Step 1: Failing tests:** schedule: missed triggers are exactly 9:00, 9:10, 9:20, 10:00, 11:00, 12:00 on the day after youth night; weekly and digest still three triggers. run-missed (spawned runner with mock preload, as that file already does; do not add a hand-run): held at the first five slots, sent once at 12:00; a Send now between slots makes later slots no-op; `missedHeld` alert only at 12:00; `skip:no-service` final only at 12:00.
- [ ] **Step 2:** `npm test -- run-missed schedule`. Expected: FAIL.
- [ ] **Step 3:** Implement per spec 4 C3 A-?4.
- [ ] **Step 4:** same command, `node --check src/schedule.js src/run-missed.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(missed): hourly retry to 12:00`.

### Task L2-4: C11 cut-off from YS

**Files:** Modify `src/config.js` (`paths.siteFile`, beside `paths.appRev` :27), `src/ys-link.js` (`writeSiteCutoff(config.paths.siteFile, hhmm)` beside `writeAppRev` ~742, called when a claim reply carries a valid `site.consentCutoff` and it changed; remove `'consent cut-off'` from `SITE_FACTS` ~144 and the `cutoff-mismatch` skip in `promptDue`), `src/run-settings.js` (`readYsSiteCutoff(file)`, overlay inside `effective()` ~669; remove field-list entry :380 and validation :442; keep `PLACEHOLDER_CONFIG.site.consentCutoff: '09:00'` :338), `gui/public/site.js:24`, `src/alert-text.js` (delete `FIXED.consentPromptHeld`); Test `spike/verify-site-config.js`.

- [ ] **Step 1: Failing tests:** `ys-site.json` cut-off shows through `merge()` and through `DEFAULTS.site`; `missedEmail.sendGate` fed `DEFAULTS.site` sees the YS cut-off, not config.json's nor '09:00'; bad value ignored; truncated/bad JSON file ignored (Review Focus 5); no file -> '09:00'; `writeSiteCutoff` writes only when changed and only for `^\d{2}:\d{2}$`; the editable field and its validation are gone; an old config.json value is ignored. In `verify-alert-text.js`: `FIXED.consentPromptHeld` is gone (spec section 5).
- [ ] **Step 2:** `npm test -- site-config`. Expected: FAIL.
- [ ] **Step 3:** Implement per spec 4 C11; grep every `DEFAULTS.site` and `loadDefaults()` reader and confirm all go through `effective()` (`interact-api.js:237/1548`, `gui/server.js:1174`, `ys-link.js:817`, `ys-audit.js:106`, `ys-reconcile.js:14`).
- [ ] **Step 4:** `npm test -- site-config alert-text ys-link` and `node --check` on each changed file. Expected: PASS.
- [ ] **Step 5: Commit** `feat(site): consent cut-off follows YS`.

### Task L2-5: A-?3 YS late-text dates (gap-filler)

**Files:** Modify `src/ys-link.js` (fetch `POST /sync/texts` once per consent plan build; any non-2xx, network error or schema-failing JSON = `[]`), `src/youth-gather.js` `parentsOf` (528-548: `ysSent` per member for rows with no confirmed sent-log entry), `src/youth-plan.js` `textProof` (:780: `ysSent` counted only inside `[lo, hi]`), `spike/ys-link-fake.js` (stub route `/sync/texts` with an inline response); Test `spike/verify-late-text.js`.

- [ ] **Step 1: Failing tests:** `a YS date in [lo, hi] clears "No dated record"`; `a YS date before lo on a Complete row with no other dates still returns {}`; `a late note date plus an in-window YS date still holds "Parent texted late"`; `a YS date after hi never adds a hold`; `a sent-log date for the row means the YS date is not used`; `404, network error and bad JSON give the plan exactly as today`; `the console builds a request equal in shape to texts-request-rev32.json and its parser accepts texts-response-rev32.json byte for byte` (the fixtures byte-copied in C1-1; this proves the shape, not only the bytes).
- [ ] **Step 2:** `npm test -- late-text`. Expected: FAIL.
- [ ] **Step 3:** Implement per spec 4 C3 A-?3. No new consent button; assume-consent still needs a dated text.
- [ ] **Step 4:** `npm test -- late-text ys-link` and `node --check` the three src files. Expected: PASS.
- [ ] **Step 5: Commit** `feat(consent): YS text dates fill sent-log gaps`.

### Task L2-6: OT-1 pre-check (no code; read-only)

The dev PC cannot see the live held rows (they sit in the console on HOMESERVER and in the prod DB; neither is touched here). The check is one read-only ask, routed through the orchestrator to the "home server" session, in one line:

> Read-only, change nothing, press nothing, open the Consent page only: for each held week in the last 8 weeks, list rows whose only hold is "Parent texted late (d/m/y)? Check in Elvanto" as counts only, no names: the week date, that d/m/y, the date of the next consent check after that d/m/y, the date that week was last planned (say "not shown" if the page does not show it), and today's date.

- [ ] **Step 1:** Send the ask via the orchestrator at the start of the lane (it needs no code); carry on with L2-1..L2-5.
- [ ] **Step 2: Decision rule** on the ask's own data, matching the spec's "second, later date rather than a stale week". Per row: **pending** = the next check after the late date is after today (the check has not happened yet; neither stale nor a second date; ignore it, it never blocks). **Stale** = that check is on or before today and the week was last planned before it (or "not shown"): the console has not re-planned since, so the 22 Nov `until` rule would clear it. **Second later date** = that check is on or before today and the week was planned after it, yet the hold remains: only a later text date explains that. Build L2-7 unless at least one row is a second-later-date row; then do **not** build it, keep Option 1 (the YS hub copy is built in L3 either way) and report it to the orchestrator. If every answer is "not shown", build L2-7 and say the second-date test could not be run.
- [ ] **Step 3: Where L2-7 lands and who reviews it.** L2-7 is committed on `ah/l2`. If the answer arrives before the L2 review, it is part of the one Opus R-L2 pass. If it arrives later, L2 merges without L2-7, then L2-7 is merged as a second `ah/l2` merge (rebased on the integration tip) before L4 starts, and the same Opus R-L2 agent is continued (SendMessage) to review that diff only: no extra reviewer. The L4 `open-items.md` records the OT-1 outcome (built, or fell back, or waiting) whichever way it goes.

### Task L2-7: OT-1 Option 2 narrowed re-plan (only when the L2-6 rule says build)

**Files:** Modify `src/ys-link.js` (old-week refresh ~2106), `src/old-weeks.js` (`WEEKS = 8` bound reused, schedule/state/caps untouched), `src/youth-plan.js` (the one-row re-plan using `textProof` with the 22 Nov `until` rule :901-904); Test `spike/verify-late-text.js`.
**Interfaces:** consumes `textProof`; no new writer: the re-plan only changes the pushed plan.

- [ ] **Step 1: Failing tests** (spec 5 OT-1 tests 1-5): `sole "Parent texted late" hold with a dated text clears`; `a row with no dates is never assumed on this path`; `a row with another hold (alone or beside the late one) is untouched`; `a held week outside the 8-week window is untouched`; `the other rows of a re-planned week keep the plan as last pushed`.
- [ ] **Step 2:** `npm test -- late-text`. Expected: FAIL.
- [ ] **Step 3:** Implement the narrow filter per spec OT-1; `dueLate` (youth-plan.js:913) is not re-run on old weeks.
- [ ] **Step 4:** `npm test -- late-text old-weeks` and `node --check` the three files. Expected: PASS.
- [ ] **Step 5: Commit** `feat(consent): re-plan sole late holds in the 8-week window`.

### Task L2-8: Lane L2 whole-suite

- [ ] **Step 1:** `npm test` (whole offline suite). Expected: all green.
- [ ] **Step 2:** `node spike/e2e-ys-link.js` (stub). Expected: pass.
- [ ] **Step 3:** Request the lane review (Opus, covers L2-7 when built), fix, merge after L1.

---

# Lane L3: YS copy and UI

Worktree `ys-ah-l3`, created after L1 is merged. All edits in `public/index.html` run `node scripts/check-spa-syntax.js` and the file's SPA test; each ends with a commit. Lane reviewer: deep, Sonnet (nine regions of the one whole-app SPA file, with "Writes to Elvanto" copy). Strings come verbatim from spec section 4 (named per task).

### Task L3-1: Hub week filter, confirm copy, late-hold copy (C4, C5, C3 hub copy)

**Files:** Modify `public/index.html` (`_hubWk()` :16258, confirms :16343 / :16409 / :15524 / :15532 / :16167 / :16992 / `_hubChoiceAsk` :16111, hold copy :15076); Test `src/tests/consent-hub.spa.test.ts`.

- [ ] **Step 1: Failing tests:** `_hubWk() defaults to 'cur'; a stored 'all' is kept`; one test per confirm in spec 4 C5 asserting its `ik-line` text (`IK_UNDO = "Can't be undone from the app."`; `{n}` counts consent rows; `_hubChoiceAsk` gets a third line); the passed late hold reads "Check Elvanto. A late text can't be assumed from the app." with no "console" and no "clears"; the not-passed text is unchanged.
- [ ] **Step 2:** `npx vitest run src/tests/consent-hub.spa.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement per spec 4 C4, C5 and C3 hub copy.
- [ ] **Step 4:** same command and `node scripts/check-spa-syntax.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(hub): default current week, confirm copy`.

### Task L3-2: Holds (C6)

**Files:** Modify `public/index.html` (`_ikHead` ~15612, `_hubMoreHtml` ~16491, `_ikNext` ~15064); Test `src/tests/link-intake.spa.test.ts`.

- [ ] **Step 1: Failing tests:** profile-hold lines (`Parent mobile needs fixing`, `Saved before, not in Elvanto now`, `Profile archived`) show the matching `d.links` profile link; form holds ("Waiting for parent form", "Late consent form") show the form link; links come only from `d.links` (a missing link renders nothing); Set mobile also renders under "Parent mobile needs fixing" with "Press Set mobile below to use {number} from their form."; `_ikNext` adds "Fixes in Elvanto clear here at the next check (a few minutes)."
- [ ] **Step 2:** `npx vitest run src/tests/link-intake.spa.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement per spec 4 C6 (reuse `_extOpen`).
- [ ] **Step 4:** same command and syntax check. Expected: PASS.
- [ ] **Step 5: Commit** `feat(intake): hold links, Set mobile under the hold`.

### Task L3-3: Error log and wording (C7)

**Files:** Modify `public/index.html` (`_elBodyHtml` ~8330, `renderSystemCheck` ~4303, `_lkAdmStatusHtml` ~14615, unclear modal 14729-14746, `IK_HOLD`), `src/services/error-log-text.ts` (`UNCLEAR_FIX`, `locked`, `pending-24h`, `claimed-1h` text; new `SETUP_CODES` = `LINK_OFF`, `SETUP_INCOMPLETE`, `UNSENT_SAVE_FAILED`, `note-unreadable` (each names a Vercel env setting in its fix text; grep `error-log-text.ts` for `Vercel` and `SESSION_SECRET\|FIELD_ENCRYPTION_KEY\|LINK_SYNC_TOKEN` and add any other code whose fix is an env change; the test pins the final list), `...CONSOLE_HEALTH_CODES`); Test `src/tests/error-log.spa.test.ts`, `error-log-text.test.ts`, `r22-l5-b7-syscheck-fold.spa.test.ts`.

- [ ] **Step 1: Failing tests:** rows whose line2 starts "Nothing to do" are not drawn (server list unchanged); System check env rows render only when failing; words "It's in Elvanto" / "Not in Elvanto: send again", modal title "Is it in Elvanto?", toasts "Marked: in Elvanto" / "Marked: send again"; no code line mentions a console page name; rows in `SETUP_CODES` carry the grey "Setup issue" tag, others not; Tonight's "Not landed yet" (:8045) unchanged.
- [ ] **Step 2:** `npx vitest run src/tests/error-log.spa.test.ts src/tests/error-log-text.test.ts src/tests/r22-l5-b7-syscheck-fold.spa.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement per spec 4 C7; `SETUP_CODES` exported from `error-log-text.ts`, tag drawn from the row code in the SPA.
- [ ] **Step 4:** same command and syntax check. Expected: PASS.
- [ ] **Step 5: Commit** `feat(error-log): setup tag, Elvanto wording`.

### Task L3-4: Matching (C8)

**Files:** Modify `public/index.html` (`_lkAdmMatchHtml` ~14621; elvanto link as in `_ncMarkHtml` ~4337); Test `src/tests/link.spa.test.ts`.

- [ ] **Step 1: Failing tests:** several-possible candidates show one fact (day and month only when they differ by day and month, else grade) plus the Elvanto profile link; no year appears; "No gender in Elvanto. Set it there."; "Not a YS student yet. Safe to Create; they show once they attend."; Create all remains.
- [ ] **Step 2:** `npx vitest run src/tests/link.spa.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement per spec 4 C8.
- [ ] **Step 4:** same command and syntax check. Expected: PASS.
- [ ] **Step 5: Commit** `feat(match): telling fact and profile link per candidate`.

### Task L3-5: Intake (C9)

**Files:** Modify `public/index.html` (`_ikVerdictHtml` ~15725/15738, `_usRowHtml` ~8452, door "Use this service"), `src/services/elvanto-forms.ts` (`classifyPost` captures the first error text, 120 chars, tags stripped), the unsent payload writer (`new-youth.service.ts`/`new-person.service.ts`, find with grep for the unsent row), `src/services/error-log-text.ts` (`STUDENT_FORM_FAILED` / `PARENT_FORM_FAILED` line2 from spec 4 C9); Test `src/tests/elvanto-forms.test.ts`, `newperson-unsent.test.ts`, `r22-l5-a9-unsent.spa.test.ts`, `link-intake.spa.test.ts`.

- [ ] **Step 1: Failing tests:** `classifyPost` returns `detail` from a refused-form fixture (fictional text "Sample Dummyton ... already exists", HTML tags stripped, max 120); `detail` is in the encrypted unsent payload and absent from the error-log row, server logs and push; the card shows "Elvanto said: {detail}" through `esc()` (an injected `<b>` is escaped); no detail -> the reason word as today; help line "Check the parent in Elvanto, then Retry."; Same person? shows each candidate "{name} · Grade {g}" for admin logins only; "Use this service" enabled with the highlighted row pre-selected.
- [ ] **Step 2:** `npx vitest run src/tests/elvanto-forms.test.ts src/tests/newperson-unsent.test.ts src/tests/r22-l5-a9-unsent.spa.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement per spec 4 C9.
- [ ] **Step 4:** same command, `link-intake.spa.test.ts`, syntax check, `spa-xss-guard.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(intake): show Elvanto's reason, candidate lines`.

### Task L3-6: Auto-run confirm (C10)

**Files:** Modify `public/index.html` (`_setupRiskyDiff` ~9133, `confirmSaveMinistrySetup`); Test `src/tests/auto-run.spa.test.ts`, `l6-setup-save.spa.test.ts`.

- [ ] **Step 1: Failing tests:** `_setupRiskyDiff` includes `autoRun.save` when `.at` or `.text` changed and `autoRun.record` when `.at` changed; sheet lines: save on (red, ", also texts parents" when `text`), record on (red), time change (red, new time), off ("Auto-save turns off.", amber); strings from spec 4 C10.
- [ ] **Step 2:** `npx vitest run src/tests/auto-run.spa.test.ts src/tests/l6-setup-save.spa.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. No new control.
- [ ] **Step 4:** same command and syntax check. Expected: PASS.
- [ ] **Step 5: Commit** `feat(setup): auto-run confirm lines`.

### Task L3-7: People (C12)

**Files:** Modify `public/index.html` (`ph-title` :5574 -> "Connect", `_sharedPwWarn(role = S.user.role)` :4499, `showQuadPasswords` :9804, `showSetPassword` for a `quad` user); Test `src/tests/l6-shared.spa.test.ts`, `l6-connect.spa.test.ts`, `l6-quad-passwords.spa.test.ts`.

- [ ] **Step 1: Failing tests:** title "Connect"; the four Junior/Senior password change sheets and Reset password on a shared login show "Everyone using this login is signed out. They need the new password."; a non-shared login's reset does not; the self-service sheet still shows it once.
- [ ] **Step 2:** `npx vitest run src/tests/l6-shared.spa.test.ts src/tests/l6-connect.spa.test.ts src/tests/l6-quad-passwords.spa.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement; one helper, no second string.
- [ ] **Step 4:** same command and syntax check. Expected: PASS.
- [ ] **Step 5: Commit** `feat(people): shared-password warning everywhere`.

### Task L3-8: Counts (C13)

**Files:** Modify `public/index.html` (Start of year count :8178, `_icListHtml` ~2673, tick help line); Test `src/tests/l6-start-year.spa.test.ts`, `id-checks-list.spa.test.ts`.

- [ ] **Step 1: Failing tests:** the count equals the list's non-`onTrack` rows (`overdue` + `never` + `dueSoon`) for the same login, including a fixture where the old read gave 0; label "ID checks due this term (Intentional Discipleship): {n}" (the phrase appears once on the page); list footer "Showing leaders ticked for this login."; tick help "Ticks are kept on this phone."
- [ ] **Step 2:** `npx vitest run src/tests/l6-start-year.spa.test.ts src/tests/id-checks-list.spa.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement; find why live shows 0 (field read or ticked-for-login scope) and fix at the source, not by special-casing.
- [ ] **Step 4:** same command and syntax check. Expected: PASS.
- [ ] **Step 5: Commit** `feat(counts): ID checks due matches the list`.

### Task L3-9: Lane L3 gate

- [ ] **Step 1:** `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`. Expected: green.
- [ ] **Step 2:** Request the lane review (deep, Sonnet), fix, merge.

---

# Lane L4: docs

Worktrees `ys-ah-l4`, `console-ah-l4`, created after L1, L2 and L3 are merged, so docs describe what shipped to the branch. Lane reviewer: light, Sonnet. No code; a test is a grep.

### Task L4-1: YS docs

**Files:** Modify `docs/areas/link-contract-revs.md` (rev 32), `elvanto-link.md` (health, `/sync/texts`), `error-log-reconcile.md` (five codes, push, Setup issue tag), `spa-ui.md` (Admin status panel, six rows, header strings), `consent-flows.md` (cut-off from YS, late-text dates), `open-items.md` (CRON_SECRET, Advanced > Setup texts rename, the OT-1 outcome whichever way it went, and that the health push can fire on a 21:10 `failed` before a 21:20 retry succeeds, the panel and log clearing themselves), `CLAUDE.md` (LINK_REV 32, next free migration `0071`, `ysc-v204`), `supabase/migrations/CLAUDE.md` (0070). `elvanto-link.md` also notes that the future-`at` rule (`FUTURE_SKEW_MS`, 24 h) exists for a console clock fault. The two numbers `0071` and `ysc-v204` are re-checked in I-1.

- [ ] **Step 1:** `grep -rn "LINK_REV 31\|next free is .0070\|ysc-v203" CLAUDE.md docs/areas supabase/migrations/CLAUDE.md`. Expected: lists the stale lines.
- [ ] **Step 2:** Edit each file; state what each does in current-state words.
- [ ] **Step 3:** Re-run the grep. Expected: no stale hits; `npx vitest run` still green (docs-linked tests).
- [ ] **Step 4: Commit** `docs: admin handover (rev 32, status panel, error codes)`.

### Task L4-2: Console docs

**Files:** Modify `README.md`, `debug.md`, `CLAUDE.md` (LINK_REV rule line, rev 32) in `console-ah-l4`: health fields and where they come from, missed retry slots (6 triggers; the "Run times: select Register" step), cut-off now from YS (field gone), notes vs issues in the Friday email.

- [ ] **Step 1:** `grep -n "9:20\|consent cut-off\|LINK_REV" README.md debug.md CLAUDE.md`. Expected: stale mentions.
- [ ] **Step 2:** Edit; **Step 3:** re-grep; `npm test -- verify-docs` if such a file exists (`ls spike | grep -i doc`), else skip.
- [ ] **Step 4: Commit** `docs: admin handover (health, missed retry, cut-off)`.

---

# Integration and gates

### Task I-1: YS merge, SW bump, full gate

**Worktree:** `ys-handover`.
- [ ] **Step 1:** Merge L1, L3, L4 in that order (`git merge --no-ff ah/l1`, ...), resolving shared-file hunks per File ownership.
- [ ] **Step 2:** `git fetch origin`; `git show origin/master:public/sw.js | head -1` and `ls supabase/migrations | tail -1`. If master moved past `ysc-v203` or `0069`, use the next free numbers and patch `0070`, `ysc-v204`, `0071` in the migration, `schema-version.ts` and the L4 docs in the same commit. Bump `public/sw.js` line 1 to `const CACHE = 'ysc-v204'`; commit `chore: sw ysc-v204`.
- [ ] **Step 3:** `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`; `bash scripts/ship.sh feat/admin-handover --dry-run` for preflight only. Expected: green.

### Task I-2: Console merge, whole suite, e2e

**Worktree:** `console-handover`.
- [ ] **Step 1:** Merge `ah/l1`, `ah/l2`, `ah/l4` in that order; L2 has already rebased on L1.
- [ ] **Step 2:** `npm test` (whole offline suite), `node --check` on every changed file.
- [ ] **Step 3:** `node spike/e2e-ys-link.js` (stub). Then, exactly as C1-5 steps 3, 3b and 3c, against the merged YS in `ys-handover` (memory mode, `LINK_SYNC_TOKEN` / `YS_LINK_TOKEN` = `e2e-ah-test-token-not-a-secret-0123456789`, `YS_ADMIN_PASSWORD` read from the server log, the `/link/status` health check, stop by `taskkill /T /PID`). Expected: pass both, health present.
- [ ] **Step 4:** `RELEASE_DRY=1` read-through of `scripts/release.sh` only; no release.

### Task I-3: Post-merge gates (each once)

- [ ] **Step 1:** `/code-review high` on the seam (both integration diffs, base to tip): contract names across repos, fixtures byte-identical, `LINK_REV` order.
- [ ] **Step 2:** Thermonuclear review, once, split by diff: **Opus** over L2's files (`src/issue-exit.js`, `run.js`, `friday-email.js`, `alert-text.js`, `schedule.js`, `run-missed.js`, `run-settings.js`, `config.js`, `gui/public/site.js`, `youth-gather.js`, `youth-plan.js`, `old-weeks.js`, and L2's `ys-link.js` hunks); Sonnet/high over the rest (YS, L1 console, L3, L4). The Opus half here plus the R-L2 Opus lane review are both required by PROMPT-build.md (orchestrator ruling, review-2 N2); no further Opus pass.
- [ ] **Step 3:** `/ponytail-review` on changed files only.
- [ ] **Step 4:** One screenshot run, memory mode, with `C:\dev\e2e-review\admin-handover\scripts\ys\fc.js` extended to send `health` per `--mode good|mail|fri|need`: Admin landing panel in all five named states (state 4: stop fc by PID, wait 16 min) plus "Not reported yet"; phone 390, iPad, PC. Other clusters: phone only. `node scripts/screenshot-run.js` lint passes.
- [ ] **Step 5:** Impeccable on the changed UI (panel, C5-C10, C12-C13).
- [ ] **Step 6:** PII scan of the diffs, fixtures and screenshots (names, phones, emails, dates of birth): none.
- [ ] **Step 7:** `superpowers:verification-before-completion`: re-run the full gates in both repos and report evidence. Then stop.

---

## Review matrix (total: 7 reviewer agents)

| Reviewer | Scope | Depth, model |
|---|---|---|
| R-L1 | lane L1, runs `/ponytail-review` on the lane diff; briefed with one diff range per repo (YS, console) | deep, Sonnet |
| R-L2 | lane L2 including L2-7 (continued, same agent, if L2-7 lands later), runs `/ponytail-review` on the lane diff | deep, **Opus** (consent logic) |
| R-L3 | lane L3, runs `/ponytail-review` on the lane diff | deep, Sonnet (whole-app SPA) |
| R-L4 | lane L4, runs `/ponytail-review` on the lane diff | light, Sonnet |
| G-seam | `/code-review high` on both seams | Sonnet |
| G-thermo (one gate, split by diff) | thermonuclear on YS, L1 console, L3, L4 | Sonnet, high |
| G-thermo (same gate) | thermonuclear on L2's files only | Opus |

Skill passes, not agents: five `/ponytail-review` runs (four lane diffs, one changed-files gate), Impeccable once, PII scan once, screenshot run once, verification-before-completion once. 35 tasks, so 7 reviewers is within the one per 2-3 tasks rule. No per-task reviewers.

## LINK_REV order

1. YS rev 32 accepts old and new claims: `linkRev` 31 and no `health` parse (Y1-1 test), the panel shows "Not reported yet" (Y1-7), health codes stay off while `linkRev < 32` (Y1-5).
2. YS ships first. A rev-32 console talking to a rev-31 YS has `health` stripped by zod and gets 404 from `/sync/texts`, treated as no YS dates (L2-5 test).
3. Console rev 32 ships after YS is live. `MIN_CONSOLE_REV` stays 12.
4. Between the YS ship and the console release the Admin Elvanto link page shows "Console out of date (rev 31, app expects 32): update and restart the console" (`_lkRevLine`, index.html ~14575) and the status panel shows "Not reported yet". Both are expected; tell the operator so it does not alarm.

## Ship order (listed only; the build stops before ship)

1. Docs committed first (lane L4, merged).
2. YS ship: `bash scripts/ship.sh feat/admin-handover` (not Fri 17:30-20:00 or Sun 10:00-12:00); the build applies migration 0070. Check: build log "Database up to date", `/sw.js` line 1 `ysc-v204`, `/health` `schema.current` `0070`, `curl` `/sync/texts` gives a JSON 401.
3. Console release via `scripts/release.sh` (read it or `RELEASE_DRY=1` first; no `--help`).
4. HOMESERVER install: one message to the "home server" session: update to the new release, set "Looked after by" in Advanced settings, press Register on the Run times row (the missed task gains its triggers).
5. After ship: the one-pager "(soon: ...)" marks.

## Self-review

- Spec coverage: 1.1-1.4 Y1-1..Y1-3, C1-1..C1-4; 2.x Y1-7; 3.1 Y1-5; 3.2 Y1-6; C1 warnings L2-1; C2 L2-2; C3 A-?3 Y1-4 + L2-5 + L3-1 (copy); A-?4 L2-3; C4/C5 L3-1; C6 L3-2; C7 L3-3 (+ parity in L2-1); C8 L3-4; C9 L3-5; C10 L3-6; C11 L2-4; C12 L3-7; C13 L3-8; A-?8/9 no code; OT-1 L2-6/L2-7; docs L4; tests section 5 distributed as listed; e2e C1-5 and I-2; screenshots I-3.
- Names: `consoleHealthFlags`, `CONSOLE_HEALTH_CODES`, `SETUP_CODES`, `FRIDAY_STALE_MS`, `FUTURE_SKEW_MS`, `exitCodeForIssues`, `_ahStatusHtml`, `healthNow`, `writeSiteCutoff`, `readYsSiteCutoff`, `ysSent`, `makeHealthKind` are each defined once above and used identically in the tasks.
- Plan-level choices (not in the spec, flagged here): `/sync/texts` YS side lives in L1 because L1 owns `link-contract.ts` and the fixtures; the future-`at` rule in Review Focus 1 (`FUTURE_SKEW_MS`, 24 h; a future mail `since` alone hides mail); migration uses `drop constraint if exists` as 0063 did; the L1-X sweep task; `src/issue-exit.js`; `paths.siteFile`; health push `tag` = `health:${key}`; new files `src/services/console-health.ts`, `src/services/health-alert.ts`, `spike/verify-ys-link-health.js`, `src/tests/console-health.test.ts`, `src/tests/admin-status.spa.test.ts`.

## Orchestrator notes (plan review 2)
- `ah/l1` is append-only once L2 has rebased on it: L1 review fixes are new commits, never amend or rebase.
- I-2 also confirms port 4300 is free before step 3.
- If R-L2 is over ~190k context when L2-7 lands, brief a fresh Opus on the L2-7 diff only (counts as R-L2).
