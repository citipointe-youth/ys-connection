# Admin handover build round: build spec (8 Dec 2026)

Governs: `C:\dev\e2e-review\admin-handover\BUILD-DESIGN.md` (Thomas's rulings A-?1..A-?10, final, not re-opened). Detail and file:line evidence: `verdict.md`, `console-to-app.md`, `proto/index.html` in the same folder. Where verdict.md or console-to-app.md say "ring Thomas" or "Needs Thomas", BUILD-DESIGN overrides: **no who-to-call anywhere in the status panel.**

Repos and branches:
- YS: worktree `C:\Users\ThomasPC\wt\ys-handover`, branch `feat/admin-handover` from `28ff3d99`. Ships first.
- Console (11.1): worktree `C:\Users\ThomasPC\wt\console-handover`, branch `feat/admin-handover` from **local** `master` (`c6cb1ce6`). Ships second, via its release script (read it first or `RELEASE_DRY=1`; it has no `--help`). HOMESERVER install: one message to the "home server" session.

House rules for the build: live data read-only; demo/memory mode (`PERSISTENCE=memory`) for screenshots; console checks are the offline suite (`npm test -- <substring>`) plus `node --check`, as in section 5; never `require` or run a runner (`run.js`-type) by hand, and nothing that touches live; stop servers by PID, never by image name; no PII in payloads, codes, status lines, tests or fixtures (counts, outcomes and codes only); repo docs updated and committed before ship.

Every builder decision in this spec is a line that starts `Ruling:`.

---

## 1. Claim contract (C1 status, both repos)

### 1.1 Wire shape

`ClaimRequest` (`src/core/link-contract.ts`, line ~232) gains one optional object, `health`. All four members are optional and nullable. No names, no counts of people, no free text.

```ts
const IsoZ = z.string().datetime();               // the same ISO check the contract already uses
const Code = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const opt = <T extends z.ZodTypeAny>(s: T) => s.nullable().optional().catch(undefined); // one bad member never drops the others
export const ConsoleHealth = z.object({
  lastFriday: opt(z.object({ at: IsoZ, outcome: z.enum(['done', 'issues', 'failed']), code: Code.nullable() })),
  digest:     opt(z.object({ at: IsoZ, outcome: z.enum(['done', 'failed']),           code: Code.nullable() })),
  mail:       opt(z.object({ ok: z.boolean(), at: IsoZ, code: z.enum(['auth', 'sender', 'other']).nullable(), since: IsoZ.nullable() })),
  update:     opt(z.object({ ok: z.boolean(), at: IsoZ, code: z.enum(['swap-failed', 'rolled-back', 'broken', 'stage-failed']).nullable() })),
});
// in ClaimRequest:
health: ConsoleHealth.optional().catch(undefined),
```

Ruling: `.catch(undefined)` sits on each of the four members and on the block, so one malformed member is dropped alone (the other three are kept) and a malformed block never rejects the heartbeat. Test: "one bad field, the other three kept" (review #3).
Ruling: `lastFriday.outcome` is `done` (exit 0), `issues` (exit 2, real issues only after A-?2) or `failed` (exit 1, watchdog, signal). `code` is the console's error category (`AUTH_REJECTED`, `NETWORK`, ...), `HUNG` or `INTERNAL`, else null.
Ruling: `mail.since` is the time of the first failure in the current failing streak (null when `ok`); it is the push/once key, so one failing streak gives one push.
Ruling: `update` reports only the console's own update journal, through sticky failure stamps (1.3), so an hourly `checked` never hides a failure; `ok: false` means the last install attempt failed and no later install has succeeded.

### 1.2 LINK_REV

Ruling: `LINK_REV` goes 31 -> 32 on both sides (`link-contract.ts:72`, console `src/ys-link.js:736`), with a rev-32 comment line in both rev histories ("rev 32 (8 Dec 2026): claim += health; POST /sync/texts"). `MIN_CONSOLE_REV` stays 12.
Backward compatibility: YS rev 32 accepts claims with no `health` (old console) and `linkRev` 31. The status panel then shows "Not reported yet" for the four health rows (2.3). A rev-32 console talking to a rev-31 YS has its `health` stripped by zod and gets a 404 from `/sync/texts`, which it treats as "no YS dates" (C3 A-?3); nothing else changes. That is why YS ships first.

Fixtures (console CLAUDE.md, LINK_REV rule): YS adds `src/tests/fixtures/elvanto-link/claim-request-rev32.json` (a claim with a full `health` block, fictional ids) plus `texts-request-rev32.json` / `texts-response-rev32.json`; the console byte-copies all three into `spike/fixtures/ys-link/` and lists them in `spike/fixtures/ys-link/manifest.json`. YS `link-contract.test.ts` parses them; console `spike/verify-ys-link-contract.js` compares the bytes.
Ruling: three rev-32 fixtures (claim request, texts request, texts response), byte-identical in both repos.

### 1.3 Console side: where each field comes from

File `src/ys-link.js`, `claimBody` (line ~1305) adds `health: healthNow()`. New small function in the same file (no new module):

- `lastFriday`: newest `state.recentRuns(state, 100)` entry (as `health.js:150` does; the default n=8 can lose the weekly entry in a busy week) with `job === 'weekly'`, `code !== 3` (lock exit). A `noop` entry counts as "ran" (its notes are "no-op - the weekly sync already succeeded" and "skipped - a manual upload N min earlier", run.js:497/508: both mean the week's upload happened). A `custom` (manual) weekly run counts too: it is a real upload. Outcome, code and `at` come from the newest weekly entry that is **not** a noop, when one falls on the same site day as the newest entry (the 21:20 / 21:30 cascade slots record a noop with code 0 after a run that exited 2, because exit 2 still arms the success gate, run.js:768 and :816-818; a noop must not turn `issues` back into `done`). With no such non-noop entry (a skip week, or a manual upload that made the run a noop), the newest entry is the noop: outcome `done`, `at` = its own `at`. `code 0 -> done`, `2 -> issues`, else `failed`. Code parsing in this order: note starting `failed - watchdog` -> `HUNG`; a signal note (`failed - SIG...`) -> `INTERNAL`; then `/^failed - ([A-Z_]+)$/` -> that category; else null.
- `digest`: same rule with `job === 'digest'`; exit 2 maps to `done` (the digest has no issues tier).
- `mail`: read from `state.json` key `mail` (below); absent -> null.
- `update`: from the update journal (`update-state.json` in `config.paths.root`). Journal missing or `lastResult` null -> `update: null`. `failedAt` set -> `{ ok:false, at: failedAt, code: failedCode }`. Else `{ ok:true, at: lastResult.at, code:null }`.

Console writes (only these):
- `src/notify/email.js` `send()`: on success `state.saveMerged({ mail: { ok:true, at, code:null, since:null } })`; on failure `{ ok:false, at, code: auth|sender|other (from _describeError), since: previous.since || at }`. Wrapped in try/catch: a state write failure never changes what `send()` throws or returns.
- `scripts/update.js`: sticky failure stamps on the journal: the swap-failed path (line ~516, before `defer('swap-failed')`) sets `failedAt = now, failedCode = 'swap-failed'`; the `rolled-back` (425), `broken` (420) and `stage-failed` (231) paths set the same pair with their kind. Only a successful install clears them: `commit()` (~390, kind `applied`) and the `installed` path (490). `checked` and `deferred` leave them alone.

Ruling: runs are read with `recentRuns(state, 100)`; a noop or custom weekly entry counts as "ran" (so legitimate skip weeks never raise `console-friday-missing`); notes parse watchdog, then signal, then category (review #5, #23).
Ruling: the Friday outcome is taken from the newest run that isn't a no-op (same site day as the newest entry); a noop only shows that a run happened, so a later cascade noop never hides `issues` or `failed`, and `at` (the push key) does not move (review 2, should-fix 1).
Ruling: one sticky pair `failedAt` / `failedCode` on the update journal for all four failure kinds (review #4), not `swapFailedAt` alone; `checked`/`deferred` never clear it.

Ruling: no new console file; `healthNow()` lives in `ys-link.js` beside `claimBody`, and the mail record rides the existing `state.json` via `saveMerged`.

### 1.4 YS side: storage and read

- Migration `supabase/migrations/0070_console_health.sql`:
  ```sql
  alter table link_console add column if not exists health jsonb;
  alter table prompt_sends drop constraint prompt_sends_kind_check,
    add constraint prompt_sends_kind_check
    check (kind in ('consentText','consentRecord','silent','dnc_lift','newp','newp_nudge','health'));
  ```
  The kind list is 0063's exactly (no later migration changed it); drop and add are one `alter table` statement, as 0063 did, so there is no moment without the check. After deploy, `/health` `schema.current` must read `0070`.
- Bump `LATEST_MIGRATION` in `src/core/schema-version.ts` to `0070` (a test enforces it).
- `src/core/link-types.ts:47` `ConsoleRow` += `health?: ConsoleHealth | null`.
- `src/services/sync.service.ts` `claim()`: pass `health: b.health` into `d.link.claim({ console: {...} })` only when present.
- Supabase `src/repositories/supabase/supabase.link.ts`: `toConsole` (46-50) reads `health`; the insert column list (203-206) carries it; on conflict (207) `health = coalesce(excluded.health, link_console.health)`. In-memory `src/repositories/in-memory/link.repository.ts:129`: keep the old `health` when the new row has none.
- `src/services/link.service.ts` `LinkStatus` (~108) += `health?: ConsoleHealth | null` and `consoleVersion?: string | null`, both filled in `status()` (~1082, the console fill at ~1095) **only when `actor.role === 'admin'`**, from the newest console by `lastSeenAt` (the one `status()` already reports). `health` is reported as null when that console's `linkRev < 32` (a rolled-back console's old report must not stay live).
- Memory seed: the demo console row gets no `health` (fresh memory = "Not reported yet"); the review fake console sends it (tests, 5).

Ruling: health is stored on the existing `link_console` row (one jsonb column), not a new table; coalesce keeps the last report between claims, and every reader (status, sweepStale, push) ignores it while the console's `linkRev < 32` (review #12).
Ruling: migration 0070 does drop and add of the kind check in one `alter table` statement, as 0063 did (review #21).
Ruling: `consoleVersion` joins the admin-only part of `status()` for the Console version row (review #6); test in `link.service.test.ts`.
Ruling: oversight logins do not get `health` (BUILD-DESIGN: admin logins only), even though `status()` treats oversight as a boss elsewhere.

---

## 2. Status panel (C1, YS `public/index.html`)

### 2.1 Variant

Ruling: **Variant C** (traffic-light header + problem rows, green rows folded under "Show all checks (n ok)"), because it reuses System check's existing fold pattern (`_setupChecklistHtml`, line ~4214) and shows every problem without a tap.

### 2.2 Where and who

- Admin > **Is it working?** tab (the default Admin tab, `_adminTab = 'working'`), first thing in the tab body: `'<div id="ah-status"></div>'` before `<div id="lk-status">` (line ~8160). **Never on Home.**
- Rendered only when `S.user.role === 'admin'`; any other role gets an empty string.
- Painted from the same `/link/status` response that paints `#lk-status` (line ~12574): one new pure function `_ahStatusHtml(st, attn, now)` plus one draw call there. `attn` is `_attnMine()` (index.html:4757, Home's cache of the `_attnCounts` result); when it is null (Admin opened before Home), the Needs you row is omitted.
- The Needs you row leaves out the error-log line when the only `now` rows are `console-*` codes: `_attnCounts.errors` (4764) counts them, but they already have their own rows. Implementation: `_attnCounts` also returns `errorsConsole` (the `now` rows whose code starts `console-`); the panel uses `errors - errorsConsole`, Home keeps `errors`.

Ruling: `attn = _attnMine()`; null omits the Needs you row (review #8).
Ruling: `console-*` codes are not counted in Needs you's error line, so named states 2 and 3 show Needs you ok (review #8). Home's Needs-attention line still counts them (Home is unchanged).

Ruling: one pure function, `_ahStatusHtml(st, attn, now)`, returns the whole panel HTML; no new fetch, no new endpoint, no timer (it repaints on the existing status poll).

### 2.3 Rows, states and exact copy

Each row: dot (`ok` / `warn` / `bad` / `off`), label, one sentence. Times via `_lkSeen(iso)`; days via `_lkDay(ymd)`.

| Row | State | Copy |
|---|---|---|
| Church PC | ok: seen within 15 min | "Checked in at {_lkSeen(lastSeenAt)}." |
| | bad: `_lkOfflineSince` (15 min, line ~12121) | "The console is offline since {_lkSeen(lastSeenAt)}." (the exact Home sentence, `_attnLines` line ~4788) |
| | off: never seen | "Never checked in." |
| Friday run | ok: `done` within 7 d 4 h | "Ran {_lkDay(at)}. All done." |
| | warn: `issues` | "Ran {_lkDay(at)} with problems. See the error log below." |
| | bad: `failed` | "Failed {_lkDay(at)}. See the error log below." |
| | bad: newest run older than 7 d 4 h | "No Friday run since {_lkDay(at)}." |
| | off: no `health` at all | "Not reported yet." |
| | off: `health` present, `lastFriday` null (fresh install, no Friday yet) | "No Friday run yet." |
| Alert email | ok | "Working. Last sent {_lkSeen(at)}." |
| | bad | "Failing since {_lkSeen(since)}. Alert emails are not arriving." |
| | off | "Not reported yet." |
| Tuesday digest | ok / bad (`failed`) | "Sent {_lkDay(at)}." / "Failed {_lkDay(at)}." |
| | hidden | row omitted when `digest` is null or older than 8 days |
| Console version | ok | "{consoleVersion}. Last update OK." (version string only) |
| | warn: `update.ok === false` | "Update didn't install. The console retries by itself." |
| | off | "Not reported yet." (no `health` at all) |
| | hidden | `health` present but `update` null (no update journal: a dev PC or a PC that never self-updated) |
| Needs you | ok: no lines | "Nothing waiting." |
| | warn: n lines | "{n} thing(s) waiting." followed by the existing `_attnLines` sentences minus the offline line (it is the Church PC row) |

Header (one line, coloured by the worst row):
- any bad -> "Not working ({n} problem/problems)"
- else any warn -> "{n} thing/things for you"
- else Church PC never seen -> "Can't tell. Waiting for the PC."
- else PC online but no `health` at all (old console) -> "Can't tell yet. Waiting for the PC's first report."
- else -> "All good" (single `off` rows such as "No Friday run yet." show unfolded but do not change the header)

Problem rows (bad, warn, off) always show; ok rows fold under `<details><summary>Show all checks ({n} ok)</summary>`. With no problem rows the fold reads "Nothing to fix. Show all checks" (same words as System check).

Ruling: the Console version ok copy is "{version}. Last update OK.", not "Up to date", because the console does not know whether a newer tag exists (review #22).
Ruling: six rows (Church PC, Friday run, Alert email, Tuesday digest, Console version, Needs you). The verdict's consent backlog, unmatched and auto-run rows are left out: the first two are already lines in Needs you, auto-run is Off live and has its own Youth Setup state. Deletion wins ties.
Ruling: no "next run" text and no who-to-call text anywhere in the panel; the only pointer is "See the error log below", which is on the same tab.
Ruling: when Church PC is offline, the four health rows keep their last values but their dots turn `off` and they gain " (last report)"; stale data is never shown as green (verdict Black hat).
Ruling: `FRIDAY_STALE_MS = (7 * 24 + 4) * 3600e3`, measured from `lastFriday.at`; 4 h covers the 21:10 run plus retries.

### 2.4 The five named states (demo/memory, screenshot set)

1. **All good**: all rows ok.
2. **Email failing**: `mail.ok=false, code='auth'` -> header "Not working (1 problem)".
3. **Friday run failed**: `lastFriday.outcome='failed', code='NETWORK'`.
4. **PC offline**: fake console stopped by PID for 16 min -> Church PC bad, health rows `off` "(last report)", header "Not working (1 problem)".
5. **Needs you**: health all ok, two `_attnLines` items -> header "2 things for you".

Plus "Not reported yet" (old console, no `health`, PC online): the health rows show unfolded as `off` "Not reported yet."
Ruling: "Can't tell" has exactly two triggers: the PC never seen ("Can't tell. Waiting for the PC.") or the whole `health` block missing ("Can't tell yet. Waiting for the PC's first report."). A single null member never makes the header "Can't tell", so a dev or new PC does not read it for ever (review #9).
Ruling: header copy is the two strings above; section 2.3 and 2.4 now agree.

---

## 3. Error-log codes and push (C1)

### 3.1 Codes (YS `src/services/error-log-text.ts`, `error-log.service.ts`)

All category `link`, route console, written as `setCount` live-count rows on a fixed id (count 1 while true, 0 deletes), evaluated inside `sweepStale` (the same place `pending-24h` / `claimed-1h` are evaluated, before every admin error-log read) from the stored `link_console.health` and `lastSeenAt`. Added to `COUNT_CODES` (exempt from `REFUSAL_KEEP_DAYS`). The existing clear loop skips COUNT_CODES rows that are not UNCLEAR_CODES (error-log.service.ts:174-176), so the new step calls `record(code, 0)` explicitly for each `console-*` code that is false. The console read is the newest by `lastSeenAt` (as `status()`), and its health is ignored while its `linkRev < 32` (all five codes then go to 0). No PII: line1/line2 are fixed text.

| Code | Tier | True when | line1 | line2 | Push |
|---|---|---|---|---|---|
| `console-friday-failed` | now | `lastFriday.outcome === 'failed'` | "The Friday run failed" | "The console tries again next Friday. Check Admin > Is it working? after the next run." | yes |
| `console-friday-missing` | now | console seen in last 24 h and `lastFriday` present and `lastFriday.at` older than 7 d 4 h (a null `lastFriday` never raises it) | "No Friday run this week" | "The church PC is on but the Friday run didn't happen. Check Admin > Is it working? after the next run." | yes |
| `console-mail-failed` | now | `mail.ok === false` | "The console can't send alert emails" | "Alerts show here and in Admin > Is it working? until email works again." | yes |
| `console-digest-failed` | later | `digest.outcome === 'failed'` within 8 days | "The Tuesday digest failed" | "Leaders did not get this week's digest email." | no |
| `console-update-failed` | later | `update.ok === false` | "A console update didn't install" | "The console retries by itself every hour." | no |

Ruling: health codes are live-count rows evaluated in `sweepStale`, not written at claim time, so a claim every few seconds never churns the log and a fixed problem clears itself.
Ruling: `console-friday-missing` needs the PC seen in the last 24 h; an offline PC is already the silent-console alert's job and must not double up.
Ruling: each `console-*` code is cleared by an explicit `record(code, 0)` in the sweep, not by the existing clear loop (review #14).

### 3.2 Push to admins

`src/services/alert-run.service.ts`: new `OnceKind` `'health'` (add to `AlertKindName` and `ALWAYS_RUN_KINDS`; register in `container.ts:352`), modelled on `makeSilentKind` (`silent-console-alert.ts`): subs `ctx.admins`, payload `{ title, body, tag }`, one item per key, claimed once in `prompt_sends` (kind `'health'`). Like `makeSilentKind` (silent-console-alert.ts:26) it returns no items when `!ctx.admins.length`, so `claimOnce` never burns a key with nobody told. It reads the same newest console and the same `linkRev >= 32` gate as the sweep. `friday-missing` is never pushed when `lastFriday` is null.

| Key | Title | Body |
|---|---|---|
| `mail:${mail.since}` | "Console email is failing" | "Alert emails from the church PC are not arriving. Open Admin > Is it working?" |
| `friday:${lastFriday.at}` | "Friday run failed" | "This week's Friday run failed. Open Admin > Is it working?" |
| `friday-missing:${lastFriday.at}` | "No Friday run this week" | "The church PC is on but the Friday run didn't happen. Open Admin > Is it working?" |

Ruling: push only for the three `now` codes; digest and update failures are `later` and stay in the log.
Ruling: `prompt_sends` claims prune at 30 days, so a mail failure that lasts longer pushes again about monthly; that reminder is acceptable (review #11).
Ruling: the health kind runs on `POST /sync/alerts` (console every 15 min) and cron, like the other always-run kinds; no CRON_SECRET work (deferred, RB-?1).

---

## 4. Clusters

### C1 warnings (A-?2), console
- `src/run.js` (~768): `issues` of category `SUCCEEDED_WITH_ISSUES` or `NAME_COLLISION` no longer set `process.exitCode = 2`; only `IDEMPOTENCY_SUSPECT` (and any other real issue) does.
- `src/friday-email.js` `renderFriday`: those two categories move to a "Notes" section in the body (one line each, alert-text line1 as now), not counted in the subject. A run whose only items are notes has subject "Friday sync done".
- `src/alert-text.js`: tiers for those two stay `later` for the email list only.
Ruling: notes are listed under a heading "Notes (nothing to do)", after the real items.

### C2 emails, console `src/alert-text.js`
- `body()` (line ~105): "If you're stuck" becomes `Check YS Admin > Is it working? If it still shows a problem, send this email to ${contact(settings)}.`
- Every console pointer in `LINES` / `FIXED` names its place under Advanced settings: "the console's Missed last night email card" -> "the console (Advanced settings › Missed last night email)"; same for the digest, camp and Messenger cards. "Run it from the console and watch Details on the Sync page" stays (the Sync page is not under Advanced). Builder checks each card name against `gui/public` before changing it.
- `FIXED.consentPromptHeld` is deleted (C11).
- "Looked after by": a config value on HOMESERVER, set in the console (Advanced settings) by the HOMESERVER session at install; the value is not in this spec or the repo.
Ruling: the email may keep its contact line (the no-who-to-call ruling covers the app panel); the app link comes first.

### C3 consent (A-?3, A-?4)
**A-?3 late-text date, both repos.**

Evidence step (done read-only for this spec; repo code plus `live-usage.md`, `logs\`):
- What the console already has: every app-sent parent text is a YS `intakeText` action that the console itself executes as a `complete` intent with key `complete:parent:<step-1 row>`; on success the console's sent-log records it `confirmed`, and `parentsOf` (youth-gather.js:538-540) already reads those dates (sent-log kept 12 months, `sent-log.js` `trim`). So on the PC that sent the text, the YS date and the sent-log date are the same date.
- What the review data shows: `live-usage.md` 1c has one combined class, "parent texted late / no dated record, check in Elvanto" = 5 across 8 cuts. The review files do not split late from undated, and `logs\` holds only the review's fake-console and memory-mode logs (no live hold rows). So the 5 cannot be attributed further without reading live rows, which this round does not do.
- What the code shows for each hold (`textProof`, youth-plan.js:780-795):
  - "Parent texted late (d/m/y)? Check in Elvanto" is raised by any date after `hi` (791-793: "two parents with conflicting evidence: never assume"). Adding a date can never remove a later one, so **no YS date can clear the late hold.** This is the hold behind the hub copy at index.html:15076.
  - "Parent texted? No dated record. Check in Elvanto" is raised when every date is before `lo` (the student's form day, e.g. a sibling's earlier text). A YS date in `[lo, hi]` clears it.
  - "Parent not texted yet..." (row not Complete) and "Could not read the family" are not date holds; a YS date changes neither.
  - A Complete row with no dates at all returns `{}` (counts as texted, 3 Dec ruling).
- Conclusion: the merge clears exactly one hold text, "Parent texted? No dated record. Check in Elvanto", and only when this PC's sent-log is missing the app's own send for that row (another machine sent it, or the log was lost or moved) and that send is dated within `[lo, hi]`. It does not clear the late-text hold the ruling targets. That question is under "Open for Thomas".

Build (the ruled A-?3, gap-filler only):
- YS: new read-only endpoint `POST /sync/texts` (sync token auth, same guard as claim; `sync.controller.ts` + `sync.service.ts`). Body `{ contractVersion, consoleId }`. Reply `{ texts: [{ row, ymd }], truncated }`: one entry per `intakeText` action with status `sent` (the only success status in `STATUSES`, link-contract.ts:101; an unclear row the admin marked "It's in Elvanto" becomes `sent` and so counts; one marked "send again" does not). `row` = the step-1 row id from key `complete:parent:<row>`; `ymd` = `resultAt` as a site-time-zone day. Source window = the outbox as it stands: intake outbox rows are deleted after 14 days (supabase.link.ts:179-180; in-memory link.repository.ts:124), so the reply covers at most the last 14 days. Newest first, capped at 200 rows; over the cap `truncated: true` and the console uses the 200 it has. Zod `TextsRequest` / `TextsResponse` in `link-contract.ts`. No names. `/sync/` is already matched by `vercel.json` and `sw.js` `API_RE`; add the route in `router.ts` (`route-registration.test.ts` checks); after deploy, `curl` it for a JSON 401.
- Console `src/youth-gather.js` `parentsOf` (528-548): YS dates go on each member as a separate list `ysSent` (by step-1 row), only for rows with no confirmed sent-log entry. `src/ys-link.js` fetches `/sync/texts` once per consent plan build; any non-2xx (an old YS answers 404), a network error or JSON that fails the schema = empty list, and the plan builds exactly as today.
- Console `src/youth-plan.js` `textProof`: `ysSent` dates count only when they fall in `[lo, hi]`; a `ysSent` date outside the window is ignored (it never adds a late hold and never turns today's `{}` into a "No dated record" hold). The rule for sent-log and note dates is unchanged. **Assume-consent still needs a dated text; no new consent button.**
- YS hub copy (`index.html:15076`, the late hold after the next check has passed): replace "Check Elvanto, then press Assume consent anyway on the console PC." with "Check Elvanto. A late text can't be assumed from the app." It claims nothing the code does not do; the not-passed case ("Wait for the {day} check, or look in Elvanto.") is unchanged.

Ruling: YS dates are a separate `ysSent` list used only inside `[lo, hi]` (review #1 b, d): they can clear "No dated record" and can never create or keep a hold.
Ruling: source window is the 14-day intake outbox, not 8 weeks (review #1 e); reply capped at 200 rows, newest first, with `truncated`.
Ruling: `/sync/texts` returns `sent` rows only, dated by `resultAt` in the site time zone; the console treats any non-2xx or schema-failing JSON as an empty list (review #16).
Ruling: a small endpoint, not a claim-reply field, so the rows are not sent on every poll.
Ruling: the hub copy for the passed late hold says only "Check Elvanto. A late text can't be assumed from the app."; it no longer points at the console PC and promises no automatic clear.

**A-?4 missed-last-night retry, console.**
- `src/schedule.js` (`tasksFor` ~150): missed cascade becomes 9:00, 9:10, 9:20, 10:00, 11:00, 12:00 on the day after youth night.
- `src/run-missed.js`: `LAST_SLOT_MIN = 12 * 60`; `missedHeld` alert only at the last slot; ledger "never twice" unchanged.
- `src/alert-text.js` `missedHeld` line2: "Nothing was sent. The console tried until 12:00 and attendance was still not marked. Mark it in Elvanto; next week's email runs as normal."
- `cascade()` (schedule.js:137) is shared with weekly and digest and stays as is. `tasksFor` gives `missed` its own list: `cascade({day, time:'9:00am'})` plus 10:00am, 11:00am and 12:00pm on the same day.
- Raising `LAST_SLOT_MIN` also moves `skip:no-service` finalisation (run-missed.js:117) from 9:20 to 12:00. Intended: an attended-only export with no column yet gets the same three extra tries.
- Install: the missed task is one Task Scheduler task with several triggers, re-registered with `Register-ScheduledTask -Force`. After the console update, readiness.js "Run times" shows "The run time changed. Select Register." until the task is registered again (row at readiness.js:968, `Register-ScheduledTask -Force` at schedule.js:534); the one "home server" install message asks that session to press Register on that row. Until then the old 9:00/9:10/9:20 triggers run (no harm, just no retry).
Ruling: hourly after 9:20 (three extra triggers on the existing missed task), not every 10 min.
Ruling: the extra slots are a missed-only list in `tasksFor`; the shared `cascade()` is not changed (review #13).
Ruling: the 12:00 `skip:no-service` finalisation is intended (review #13).

### C4 hub week filter (A-?7), YS
- `index.html:16258` `_hubWk()`: with nothing stored, return `'cur'` (was `'all'`). A stored choice is kept.
Ruling: only the default changes; a phone that already chose All keeps it. No other hub change.

### C5 confirm copy, YS
One line, class `ik-line`, on each existing confirm, placed above the buttons:
- Save all consents (`index.html:16343`, `type === 'consentSave'`): "Writes to Elvanto. Records consent for {n}. Can't be undone from the app."
- Save all families / Approve forms: "Writes to Elvanto. Can't be undone from the app."
- Text parents (`intakeText`): already says "They can't be recalled."; add "Writes to Elvanto." in front.
- This week sheet Run (`_cwRun`, ~16409): "Writes to Elvanto. Records consent for {n}. Can't be undone from the app." where n = consent rows in the run.
- Single save sheet (`_ikSheetHtml` callers 15524, 15532): consent: "Writes to Elvanto. Records consent for 1. Can't be undone from the app."; family: "Writes to Elvanto. Can't be undone from the app."
- Decline (`_hubDeclAsk` 16167) and Approve/Decline in Elvanto (16992): "Writes to Elvanto. Can't be undone from the app."
- Inactive choices: the existing confirm in `_hubChoiceAsk` (index.html:16111, choices from `HUB_CHOICE` ~16075) gets "Writes to Elvanto. Can't be undone from the app." as a third `ik-line`.
Ruling: the Inactive choices confirm is `_hubChoiceAsk` (review #19).
Ruling: one shared constant `IK_UNDO = "Can't be undone from the app."`; no new controls.

### C6 holds, YS
- Hold links: under each hold line in `_ikHead` (~15612), when the hold is about a profile (`Parent mobile needs fixing`, `Saved before, not in Elvanto now`, and the archived hold `Profile archived` (IK_HOLD index.html:14987, `_ikHoldReason` 15075)) show the matching `d.links` profile link ("Student profile" / "Parent profile"); for form holds ("Waiting for parent form", "Late consent form"), the form link. Reuse the existing `d.links` filter and `_extOpen`.
- Set mobile: the `setField mobile` extra button (today in More, `_hubMoreHtml` ~16491) also renders directly under the "Parent mobile needs fixing" line; the hold text then says "Press Set mobile below to use {number} from their form." (unchanged wording otherwise).
- After "Fix in Elvanto, then Refresh:" (`_ikNext` ~15064) add: "Fixes in Elvanto clear here at the next check (a few minutes)."
Ruling: the archived-profile hold is the `Profile archived` text (review #19).
Ruling: links come only from `d.links` (already in the payload); no new URL building.

### C7 error log, YS (+ console email)
- Hide "Nothing to do" rows from the admin list: rows whose line2 starts "Nothing to do" are not drawn in `_elBodyHtml` (~8330). They still count for the Friday email.
- System check (`renderSystemCheck` ~4303): env rows (sessionSecret, encryptionKey, appOrigin, setupCode, link token) render only when failing; ok rows are not drawn even under "Show all checks".
- Words: Landed / Not landed (`_lkAdmStatusHtml` ~14615 and the unclear modal 14729-14746) -> "It's in Elvanto" / "Not in Elvanto: send again"; modal title "Is it in Elvanto?"; toasts "Marked: in Elvanto" / "Marked: send again".
- Drop console page names: `UNCLEAR_FIX` becomes "Check it in Elvanto, then tap It's in Elvanto or Not in Elvanto: send again in Admin > Elvanto link."; same edit for `locked`, `pending-24h`, `claimed-1h`; hub hold "mark it in the console's Unclear saves" (`IK_HOLD`) -> "mark it in Admin > Elvanto link".
- Tag: rows whose code is in a new `SETUP_CODES` set (`LINK_OFF`, `SETUP_INCOMPLETE`, token/env codes, and the five `console-*` codes) carry a neutral grey tag "Setup issue".
- Friday email items already use YS line1 (`friday-email.js` ysItems); add a parity test (5).
Ruling: the tag is "Setup issue", not "For Thomas": a name tag is a who-to-call by another route, and BUILD-DESIGN says neutral if in doubt.
Ruling: "Nothing to do" rows are hidden by their line2 text in the SPA only; the server and the email are unchanged.
Ruling: Tonight's "Not landed yet" (index.html:8045) is out of scope: it means "not confirmed yet", not an unclear-save mark, so it keeps its words (review #18).

### C8 matching, YS
- Several possible (`_lkAdmMatchHtml`, ~14621 tabs): each candidate line shows one telling fact: birth day and month when the candidates differ by day and month, else grade, plus the Elvanto profile link built as in `_ncMarkHtml` (line ~4337, `elv + '/admin/people/person/?id='`).
- No-gender row: "No gender in Elvanto. Set it there, or use Match." -> "No gender in Elvanto. Set it there."
- "Not a YS student yet." -> "Not a YS student yet. Safe to Create; they show once they attend."
- Keep Create all.
Ruling: the birth date shown is day and month only, used only when it tells the candidates apart (review #17) (`_lkDay`-style, no year) to keep a minor's date of birth off the admin screen beyond what tells the two apart. (Admin-only screen; candidates already carry `dob`.)

### C9 intake, YS
- Same person? (`_ikVerdictHtml` ~15725/15738): when options are same/new, render each candidate under the question as "{name} · Grade {g}" (name and grade only), admin login only.
- Unsent (`_usRowHtml` ~8452): show Elvanto's reason when the server has one: `elvanto-forms.ts` `classifyPost` captures the first error text from a refused form (`name="save"` page: the text of the form's error block, max 120 chars, tags stripped) into the unsent row as `detail`; the card shows "Elvanto said: {detail}". The help line becomes "Check the parent in Elvanto, then Retry."; `error-log-text.ts` `STUDENT_FORM_FAILED` / `PARENT_FORM_FAILED` line2 -> "Open Admin > Is it working? > Unsent new people. Check the parent in Elvanto, then Retry."
- Door "Use this service": pre-select the highlighted service row so the button is enabled.
Ruling: the Elvanto reason is stored in the existing encrypted unsent payload, not a new column; if no error text is found the card shows the reason word as today.
Ruling: `detail` can hold a name or email from the form, so it is shown only on the admin Unsent card, passed through `esc()`, and never written to the error log, server logs or a push; the test fixture uses fictional text (Sample Dummyton) (review #15).

### C10 auto-run confirm (A-?6), YS
- `_setupRiskyDiff` (~9133) adds `autoRun.save` when `autoRun.save.at` or `.text` differs, and `autoRun.record` when `autoRun.record.at` differs, between saved and draft.
- `confirmSaveMinistrySetup` adds the red risk line: save on: "Auto-save writes to Elvanto every Friday at {time} with nobody tapping. Can't be undone from the app." (+ " It also texts parents." when `text`); record on: "Auto-record records consent every Friday at {time} with nobody tapping. Can't be undone from the app."; a time change says the same with the new time; switching off: "Auto-save turns off." (amber).
Ruling: off is amber, on/time change red; no new control.

### C11 cut-off (A-?5), console
- Persist: when a claim reply carries `site.consentCutoff` matching `^\d{2}:\d{2}$`, `src/ys-link.js` writes it to `ys-site.json` in the state folder (beside the appRev file written by `writeAppRev`, ~742), only when it changed.
- Overlay in the one shared resolver: `run-settings.js` `effective(config)` (669; `loadDefaults()` at 663 is `effective()` over config.json, `DEFAULTS` is `loadDefaults()` read lazily, and `merge()` at 1259 builds on `loadDefaults()`) sets `site.consentCutoff` from `ys-site.json` when the file holds a valid value (read through a small helper, a missing or bad file = no overlay). Both paths go through `effective()`, so `merge()` callers (ys-link.js:817, ys-audit.js:106, ys-reconcile.js:14) and `DEFAULTS.site` readers all see YS's cut-off. The `DEFAULTS.site` readers that matter here: `interact-api.js:237` (`liveSite`, which feeds youth-plan) and `:1548`, and `gui/server.js:1174` (the missed-email send gate, `missedEmail.sendGate`). The GUI's consent planning reaches the same value through `liveSite`. The builder greps every `DEFAULTS.site` / `loadDefaults()` reader and confirms none bypasses `effective()`.
- Keep the code default: `PLACEHOLDER_CONFIG.site.consentCutoff: '09:00'` (run-settings.js:338) stays, so youth-plan.js:40 `SITE` and a PC that has never had a claim reply still get '09:00'.
- Delete the editable field: `'site.consentCutoff'` in the field list (run-settings.js:380) and its validation (442), its entry in the settings editor's field-type map (`gui/public/site.js:24`), `'consent cut-off'` in `SITE_FACTS` (ys-link.js:144), the `cutoff-mismatch` skip in `promptDue`, and `FIXED.consentPromptHeld` (alert-text.js). A value still saved in an old config.json is ignored (the overlay or the default wins).
- Readers unchanged: `youth-plan.js:46/828/900/904`, `gui/public/ix-logic.js:151`.
Ruling: the overlay lives in `effective()`, not `merge()` and not `tickInner`, so every reader gets YS's value: `merge()` callers, `DEFAULTS.site` readers (`liveSite` in interact-api.js, so the GUI's consent planning, and the missed-email gate in gui/server.js:1174) and every other process (review #10; review 2, should-fix 2).
Ruling: the '09:00' code default stays in `PLACEHOLDER_CONFIG`; only the editable field goes (review #10, #20).

### C12 people, YS
- Connect Setup page title (`index.html:5574` `ph-title`) -> "Connect" (help tip kept).
- `_sharedPwWarn` (4499): each shared-password sheet shows it: the self-service sheet already does (9835); the admin Change sheet for the four Junior/Senior passwords (`showQuadPasswords` 9804) and Reset password on a shared login (`showSetPassword` for a `quad` user) show "Everyone using this login is signed out. They need the new password." Make `_sharedPwWarn(role)` take the login's role (default `S.user.role`).
Ruling: one helper with a role argument, no second warning string.

### C13 counts, YS
- Start of year count (`index.html:8178`): use the same rule as the ID list, counting `overdue`, `never` and `dueSoon` from the server rows' `status` (computed by `id-check-rhythm.ts` `statusOf`); the builder confirms why live shows 0 (likely the field read or the ticked-for-login scope) and fixes it so the number equals the list's non-`onTrack` count for the same login.
- Label: "ID checks due this term (Intentional Discipleship): {n}".
- ID list footer (`_icListHtml` ~2673): "Showing leaders ticked for this login."
- Start of year tick labels (A-?10): the help line reads "Ticks are kept on this phone." Storage unchanged.
Ruling: "Intentional Discipleship" appears once, in the Start of year label, never near "Blue Card" or "check" words that suggest screening.

### A-?8, A-?9
- A-?8: no rename; the one wording addition is the C13 label.
- A-?9: coaching and one-pager only; no code.

---

## 5. Tests

YS (vitest, `npm test`; SPA functions through the existing `extractFn` pattern):
- `src/tests/link-contract.test.ts`: claim with no health, with full health, with a malformed block (claim parses, health undefined), with one bad member (that member dropped, the other three kept: an update with `at` undefined, a lastFriday code `SIGTERM` is valid but a bad `at` is not); the three rev-32 fixtures parse; `LINK_REV === 32`.
- `src/tests/link.service.test.ts` + `link.repository.test.ts` + `link.repository.supabase.test.ts`: health stored (insert list, `toConsole`), coalesced on a claim without it, returned with `consoleVersion` to admin only (oversight and leader get none), and null while the console's `linkRev < 32`.
- New `src/tests/admin-status.spa.test.ts`: `_ahStatusHtml` with the five named states + "Not reported yet"; asserts header text, which rows are folded, the exact offline sentence, and that no fixture output contains "Thomas", "ring" or "call".
- `src/tests/error-log.test.ts` + `error-log-text.test.ts`: each `console-*` code appears and clears (explicit `record(code, 0)`) through `sweepStale`; `console-friday-missing` not raised with `lastFriday` null or PC unseen 24 h; all five cleared when `linkRev < 32`; tiers; `SETUP_CODES` tag.
- `src/tests/alert-kinds.test.ts` / `alert-run.test.ts`: health kind pushes once per key, admins only, no items (no claim) with zero admins, not for digest/update, no friday-missing with `lastFriday` null.
- `src/tests/link.routes.test.ts`: `POST /sync/texts` auth, `sent` rows only, `resultAt` as a site day, 200-row cap with `truncated`, no names in the reply.
- `src/tests/consent-hub.spa.test.ts`: `_hubWk()` default `cur`; C5 lines (including `_hubChoiceAsk`); passed late-hold copy has no "console" and no "clears".
- `src/tests/error-log.spa.test.ts`: "Nothing to do" rows hidden; new mark words.
- `src/tests/link-intake.spa.test.ts`: C6 links and Set mobile under the hold; C9 candidate lines.
- `src/tests/r22-l5-a9-unsent.spa.test.ts` + `newperson-unsent.test.ts` + `elvanto-forms.test.ts`: Elvanto reason captured (fixture with a fictional error block), shown escaped on the card, absent from the error-log row.
- `src/tests/link.spa.test.ts` (matching): C8 words and fact line.
- `src/tests/auto-run.spa.test.ts` / `l6-setup-save.spa.test.ts`: `_setupRiskyDiff` auto-run keys and sheet lines.
- `src/tests/l6-start-year.spa.test.ts` + `id-checks-list.spa.test.ts`: count equals the list; footer; "on this phone".
- `src/tests/check-spa-syntax.test.ts` runs as usual; SW version bump.

Console: the offline suite counts as tests and the builder runs it: `npm test -- <substring>` (scripts/test.js runs `spike/verify-*.js`, each with a sentinel temp LOCALAPPDATA), plus `node --check` on every changed file. Still banned: `require`-ing or running `run.js`-type runners by hand, and anything that touches live (HOMESERVER, live YS, Elvanto, SMTP). Named console tests:
- `spike/verify-ys-link-contract.js`: the three rev-32 fixtures are byte-identical to YS's and listed in the manifest; `LINK_REV === 32`.
- New `spike/verify-ys-link-health.js` (the existing `verify-health.js` covers `health.js`, a different module): `healthNow()` from fixture state (weekly done/issues/failed, watchdog -> HUNG, `failed - SIGTERM` -> INTERNAL, category note -> category, noop and custom count as ran, issues at 21:10 then a noop at 21:20 still gives `issues` (same `at`), failed then a same-day noop still gives `failed`, a lone noop gives `done`, lock exit 3 skipped, weekly entry found past 8 newer entries), digest mapping, update journal null -> null, `failedAt` -> ok:false, `checked` after a failure keeps it.
- `spike/verify-notify.js` (extend): the mail state write in `send()`: success, failure keeps `since` across two failures, success clears it, a state write that throws leaves `send()`'s result unchanged.
- `spike/verify-update.js` (extend): `failedAt`/`failedCode` set on swap-failed, rolled-back, broken and stage-failed; kept across `checked`/`deferred`; cleared on `applied` and `installed`.
- `spike/verify-run-missed.js` (extend, spawned runner with mock preload and temp LOCALAPPDATA, as today): held at the first five slots, sent once at the sixth (12:00); a Send now between slots makes the later slots no-op; `missedHeld` only at 12:00; `skip:no-service` final only at 12:00. `spike/verify-schedule.js` (extend): missed triggers are the six slots; weekly and digest still three.
- `spike/verify-site-config.js` (extend): `ys-site.json`'s cut-off shows through both `merge()` and `DEFAULTS.site` (the path `liveSite` and the missed-email gate use); one reader is tested end to end: `missedEmail.sendGate` fed `DEFAULTS.site` sees the YS cut-off, not config.json's or '09:00'; a bad value is ignored; no file -> '09:00'; the editable field and its validation are gone.
- `spike/verify-late-text.js` (extend): (b) a late note date plus an in-window YS date still holds "Parent texted late"; (d) a Complete row with no other dates and a YS date before `lo` still returns `{}` (no new hold); a YS date in `[lo, hi]` clears "No dated record"; a sent-log date for the row means the YS date is not used. Also the four OT-1 re-plan cases (sole late hold with a dated text clears; a no-dates row is never assumed; a row with another hold is untouched; a week outside the 8-week window is untouched), listed under OT-1.
- `spike/verify-friday-email.js` (extend): notes section for SUCCEEDED_WITH_ISSUES / NAME_COLLISION, exit 0, subject "Friday sync done"; YS item text equals YS line1 (C7 parity).
- `spike/verify-alert-text.js` (extend): new "If you're stuck" line; no console page names left outside "Advanced settings ›"; `consentPromptHeld` gone.

`spike/e2e-ys-link.js` (console CLAUDE.md, LINK_REV rule): checked for this spec. With no flag it runs against the stub YS (`spike/ys-link-fake.js` on 127.0.0.1); with `--url` against a real YS, documented as a local memory-mode YS (`localhost:4300`, `PERSISTENCE=memory`). It sets its own temp LOCALAPPDATA and uses `fakeApi()` for Elvanto (no browser, no network). The builder runs it twice: stub, then `--url http://localhost:4300` against the rev-32 YS worktree in memory mode. Never with a live URL.

Screenshots: memory-mode YS + the review fake console `C:\dev\e2e-review\admin-handover\scripts\ys\fc.js`, extended to send `health` per mode (`--mode good|mail|fri|need`); state 4 = stop fc by PID, wait 16 min. Phone width and desktop for the panel; phone only for other clusters.

Ruling: one SPA test file for the panel and one console verify file (`verify-ys-link-health.js`); everything else extends existing test files.
Ruling: the console offline suite and `spike/e2e-ys-link.js` (stub, then `--url` a local memory-mode YS only) are run by the builder (orchestrator ruling on review blocker 2); the ban on running runners by hand and on touching live stays.

---

## 6. Left out (deferred, not this round)
- CRON_SECRET for the 6 h silent-PC push (RB-?1).
- The "rename Advanced › Setup texts" follow-up from 6 Dec.
- Status on Home; who-to-call in the panel; a new consent button; hub reshape (CH-X1, CH-Q1, CH-Q8); ID Checks rename; any permission change for A-?9.
- Panel rows for consent backlog, unmatched and auto-run (2.3 ruling).

Docs before ship: YS `docs/areas/*` (link contract rev 32, Admin status panel, error codes); console README/debug.md (health fields, missed retry slots, cut-off from YS); then the one-pager's "(soon: ...)" marks after ship.

## Open for Thomas

**OT-1. The late-text hold that A-?3 was meant to clear.** The evidence step (C3) shows that YS's text date cannot clear "Parent texted late (d/m/y)? Check in Elvanto". That hold comes from a date *after* the window, and adding dates never removes one. The YS date only clears "No dated record", and only when this PC's sent-log is missing the app's own send. The hub's "passed" case (index.html:15076, "the next check has passed, but the console still holds this row") is a row where the 22 Nov `until` rule (youth-plan.js:903-904) should already count the late text, but the console has not planned that week again. The review files do not show which of the 5 live holds were late and which were undated.
- Option 1: leave the passed late hold as a human check. The hub says "Check Elvanto. A late text can't be assumed from the app." (built this round either way), and it is cleared on the console as today.
- Option 2 (narrowed below): the console re-plans only sole-late-hold rows with a dated text, in held weeks inside the 8-week window, at each consent check, so the existing `until` rule clears a late text by itself once the next check's cut-off has passed. This follows the existing rule and adds no consent button. Cost: S-M, console only. A read-only look at the live held rows first confirms they are stale weeks and not a second, later date.
- (A hub "assume consent" button is ruled out by A-?3: no new consent button.)
- **Recommendation: Option 2.** It is automation under a rule you already set (21/22 Nov), which matches the intent of A-?3. Fall back to Option 1 if the live rows show a second, later date.
- **Thomas ruled OT-1 = Option 2 (8 Dec).** Before building, the builder looks read-only at the live held rows. If they show a second, later date rather than a stale week, the builder falls back to Option 1 and reports it. No new consent button; assume-consent still needs a dated text (A-?3). This is in scope for lane L2. Option 2 is narrowed, as ruled by the orchestrator (review 2, should-fix 3), so it enforces A-?3 and nothing wider:
  - **Which rows.** At each consent check the console re-plans only rows whose **only** hold is "Parent texted late (d/m/y)? Check in Elvanto" **and** that have a dated text (the late date the hold itself names). Never a whole week: the rest of the week's rows stay exactly as last pushed. The re-plan is `textProof` with the 22 Nov `until` rule (youth-plan.js:901-904) for that one row; the row's hold clears only if that rule now counts the late text as on time.
  - **Never assume without a date.** A row with no dates is never assumed on this path, even though the 3 Dec rule (a Complete step-1 row with no dated evidence returns `{}` and counts as texted, youth-plan.js:794) would. A row held by anything else (family unreadable, profile archived, an unclear save, "No dated record", a second hold next to the late one) is untouched, so fixing that other hold later never turns it into "No reply: assume consent" through this path. The 22 Nov `dueLate` late-form rule (youth-plan.js:913) is not re-run on old weeks either.
  - **Which weeks.** Only held weeks still inside the console's existing consent lookback window: `old-weeks.js` `WEEKS = 8` (the 56-day back bound that `datesFor`, `refreshOk` and the 2 Dec old-week refresh share). An older week stays a manual check in Elvanto. The existing old-week refresh (`ys-link.js` ~2106, `old-weeks.js`) already pushes those dates; the builder narrows what a re-plan may change there to the rows above, and leaves the refresh's schedule, state and caps alone.
  - **How a re-planned row reaches Elvanto.** Unchanged: the re-plan only changes the plan the console pushes (a hold clears, the row becomes Ready / "No reply: assume consent" with its dated text). Nothing is written by the re-plan itself. A write still needs an admin tap on Save, which runs the existing `consentSave` chain (`ys-intake.js` `chain`, per-step act, confirm by re-reading, sent-log), or the morning `consentRecord` prompt path (`ys-link.js` `PROMPTS`, 06:30), which prompts and writes nothing. Auto-record (A-?6, Off live) records only its own Friday's date and never a re-planned old week, so no consent is written with nobody tapping beyond what A-?6 already rules.
  - **`until` has no limit.** The 22 Nov rule counts a late text "any number of checks back", so a late text dated many weeks after the week eventually counts as on time for that old week. This is the existing, already-ruled rule, not a new path; it is stated here so the ruling is made knowingly. The 8-week window above is what bounds how far back this path acts.
  - Ruling: OT-1 Option 2 re-plans only rows whose sole hold is "Parent texted late" and that have a dated text; never a whole week; never an assume on a row with no dates; only inside the `old-weeks.js` `WEEKS = 8` window; rows reach Elvanto only by the existing Save (`consentSave` chain) tap or the `consentRecord` prompt, never by the re-plan or by auto-record (orchestrator, review 2 should-fix 3 and minors 5, 6).
  - **Tests** (`spike/verify-late-text.js`, extend; pure `textProof` plus the narrow re-plan filter, fictional names, temp LOCALAPPDATA): (1) a row whose sole hold is "Parent texted late" with a dated text clears; (2) a row with no dates is never assumed on this path; (3) a row with another hold (alone or next to the late one) is untouched; (4) a held week outside the 8-week window is untouched; (5) the other rows of a re-planned week keep the plan as last pushed.
