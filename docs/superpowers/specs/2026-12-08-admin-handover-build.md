# Admin handover build round: build spec (8 Dec 2026)

Governs: `C:\dev\e2e-review\admin-handover\BUILD-DESIGN.md` (Thomas's rulings A-?1..A-?10, final, not re-opened). Detail and file:line evidence: `verdict.md`, `console-to-app.md`, `proto/index.html` in the same folder. Where verdict.md or console-to-app.md say "ring Thomas" or "Needs Thomas", BUILD-DESIGN overrides: **no who-to-call anywhere in the status panel.**

Repos and branches:
- YS: worktree `C:\Users\ThomasPC\wt\ys-handover`, branch `feat/admin-handover` from `28ff3d99`. Ships first.
- Console (11.1): worktree `C:\Users\ThomasPC\wt\console-handover`, branch `feat/admin-handover` from **local** `master` (`c6cb1ce6`). Ships second, via its release script (read it first or `RELEASE_DRY=1`; it has no `--help`). HOMESERVER install: one message to the "home server" session.

House rules for the build: live data read-only; demo/memory mode (`PERSISTENCE=memory`) for screenshots; console syntax checks are `node --check` only (never `require` or run console runners); stop servers by PID, never by image name; no PII in payloads, codes, status lines, tests or fixtures (counts, outcomes and codes only); repo docs updated and committed before ship.

Every builder decision in this spec is a line that starts `Ruling:`.

---

## 1. Claim contract (C1 status, both repos)

### 1.1 Wire shape

`ClaimRequest` (`src/core/link-contract.ts`, line ~232) gains one optional object, `health`. All four members are optional and nullable. No names, no counts of people, no free text.

```ts
const IsoZ = z.string().datetime();               // the same ISO check the contract already uses
const Code = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
export const ConsoleHealth = z.object({
  lastFriday: z.object({ at: IsoZ, outcome: z.enum(['done', 'issues', 'failed']), code: Code.nullable() }).nullable().optional(),
  digest:     z.object({ at: IsoZ, outcome: z.enum(['done', 'failed']),           code: Code.nullable() }).nullable().optional(),
  mail:       z.object({ ok: z.boolean(), at: IsoZ, code: z.enum(['auth', 'sender', 'other']).nullable(), since: IsoZ.nullable() }).nullable().optional(),
  update:     z.object({ ok: z.boolean(), at: IsoZ, code: z.enum(['swap-failed', 'rolled-back', 'broken', 'stage-failed']).nullable() }).nullable().optional(),
});
// in ClaimRequest:
health: ConsoleHealth.optional().catch(undefined),
```

Ruling: `health` uses `.optional().catch(undefined)`, so a malformed health block is dropped and never rejects the heartbeat (a bad status field must not stop check-ins and saves).
Ruling: `lastFriday.outcome` is `done` (exit 0), `issues` (exit 2, real issues only after A-?2) or `failed` (exit 1, watchdog, signal). `code` is the console's error category (`AUTH_REJECTED`, `NETWORK`, ...) or `HUNG`, else null.
Ruling: `mail.since` is the time of the first failure in the current failing streak (null when `ok`); it is the push/once key, so one failing streak gives one push.
Ruling: `update` reports only the console's own update journal; `ok: false` with `swap-failed` means the last swap failed and has not been fixed by a later install.

### 1.2 LINK_REV

Ruling: `LINK_REV` goes 31 -> 32 on both sides (`link-contract.ts:72`, console `src/ys-link.js:736`), with a rev-32 comment line in both rev histories ("rev 32 (8 Dec 2026): claim += health; POST /sync/texts"). `MIN_CONSOLE_REV` stays 12.
Backward compatibility: YS rev 32 accepts claims with no `health` (old console) and `linkRev` 31. The status panel then shows "Not reported yet" for the four health rows (2.3). A rev-32 console talking to a rev-31 YS has its `health` stripped by zod and gets a 404 from `/sync/texts`, which it treats as "no YS dates" (4.3 A-?3); nothing else changes. That is why YS ships first.

### 1.3 Console side: where each field comes from

File `src/ys-link.js`, `claimBody` (line ~1305) adds `health: healthNow()`. New small function in the same file (no new module):

- `lastFriday`: newest `state.recentRuns()` entry with `job === 'weekly'`, `!noop`, `code !== 3` (lock exit). `code 0 -> done`, `2 -> issues`, else `failed`. `code` from note `/^failed - ([A-Z_]+)$/`; note starting `failed - watchdog` -> `HUNG`; a signal note -> `INTERNAL`.
- `digest`: same rule with `job === 'digest'`; exit 2 maps to `done` (the digest has no issues tier).
- `mail`: read from `state.json` key `mail` (below).
- `update`: read from the update journal (`update-state.json` in `config.paths.root`): `swapFailedAt` set -> `{ ok:false, at: swapFailedAt, code:'swap-failed' }`; `lastResult.kind` `rolled-back` / `broken` / `stage-failed` -> `ok:false` with that code; otherwise `{ ok:true, at: lastResult.at, code:null }`; no journal -> null.

Console writes (only these):
- `src/notify/email.js` `send()`: on success `state.saveMerged({ mail: { ok:true, at, code:null, since:null } })`; on failure `{ ok:false, at, code: auth|sender|other (from _describeError), since: previous.since || at }`. Wrapped in try/catch: a state write failure never changes what `send()` throws or returns.
- `scripts/update.js`: on the swap-failed path (line ~515, before `defer('swap-failed')`) set `journal.swapFailedAt = now`; `commit()` (line ~391) and the installed/applied paths delete it.

Ruling: no new console file; `healthNow()` lives in `ys-link.js` beside `claimBody`, and the mail record rides the existing `state.json` via `saveMerged`.

### 1.4 YS side: storage and read

- Migration `supabase/migrations/0070_console_health.sql`:
  ```sql
  alter table link_console add column if not exists health jsonb;
  alter table prompt_sends drop constraint if exists prompt_sends_kind_check;
  alter table prompt_sends add constraint prompt_sends_kind_check
    check (kind in ('consentText','consentRecord','silent','dnc_lift','newp','newp_nudge','health'));
  ```
  (Copy the exact current kind list from 0063 plus any later migration before writing; add only `'health'`.)
- Bump `LATEST_MIGRATION` in `src/core/schema-version.ts` to `0070` (a test enforces it).
- `src/core/link-types.ts:47` `ConsoleRow` += `health?: ConsoleHealth | null`.
- `src/services/sync.service.ts` `claim()`: pass `health: b.health` into `d.link.claim({ console: {...} })` only when present.
- Supabase `src/repositories/supabase/supabase.link.ts` (~202): on conflict `health = coalesce(excluded.health, link_console.health)`. In-memory `src/repositories/in-memory/link.repository.ts:129`: keep the old `health` when the new row has none.
- `src/services/link.service.ts` `LinkStatus` (~108) += `health?: ConsoleHealth | null`, filled in `status()` (~1081) **only when `actor.role === 'admin'`**.
- Memory seed: the demo console row gets no `health` (fresh memory = "Not reported yet"); the review fake console sends it (tests, 5).

Ruling: health is stored on the existing `link_console` row (one jsonb column), not a new table; coalesce keeps the last report when an older console claims.
Ruling: oversight logins do not get `health` (BUILD-DESIGN: admin logins only), even though `status()` treats oversight as a boss elsewhere.

---

## 2. Status panel (C1, YS `public/index.html`)

### 2.1 Variant

Ruling: **Variant C** (traffic-light header + problem rows, green rows folded under "Show all checks (n ok)"), because it reuses System check's existing fold pattern (`_setupChecklistHtml`, line ~4214) and shows every problem without a tap.

### 2.2 Where and who

- Admin > **Is it working?** tab (the default Admin tab, `_adminTab = 'working'`), first thing in the tab body: `'<div id="ah-status"></div>'` before `<div id="lk-status">` (line ~8160). **Never on Home.**
- Rendered only when `S.user.role === 'admin'`; any other role gets an empty string.
- Painted from the same `/link/status` response that paints `#lk-status` (line ~12574): one new pure function `_ahStatusHtml(st, attn, now)` plus one draw call there. `attn` is the existing `_attnCounts` result (line ~4759).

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
| | off: no `health` or `lastFriday` null | "Not reported yet." |
| Alert email | ok | "Working. Last sent {_lkSeen(at)}." |
| | bad | "Failing since {_lkSeen(since)}. Alert emails are not arriving." |
| | off | "Not reported yet." |
| Tuesday digest | ok / bad (`failed`) | "Sent {_lkDay(at)}." / "Failed {_lkDay(at)}." |
| | hidden | row omitted when `digest` is null or older than 8 days |
| Console version | ok | "{consoleVersion}. Up to date." (version string only) |
| | warn: `update.ok === false` | "Update didn't install. The console retries by itself." |
| | off | "Not reported yet." |
| Needs you | ok: no lines | "Nothing waiting." |
| | warn: n lines | "{n} thing(s) waiting." followed by the existing `_attnLines` sentences minus the offline line (it is the Church PC row) |

Header (one line, coloured by the worst row):
- any bad -> "Not working ({n} problem/problems)"
- else any warn -> "{n} thing/things for you"
- else Church PC never seen -> "Can't tell. Waiting for the PC."
- else -> "All good"

Problem rows (bad, warn, off) always show; ok rows fold under `<details><summary>Show all checks ({n} ok)</summary>`. With no problem rows the fold reads "Nothing to fix. Show all checks" (same words as System check).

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

Plus "Not reported yet" (old console, no `health`, PC online): the four health rows show unfolded as `off` "Not reported yet."
Ruling: `off` rows do not count as problems in the header; with the PC online, health missing and nothing else warn/bad, the header reads "Can't tell yet. Waiting for the PC's first report." (it must not say "All good" over unknown rows).

---

## 3. Error-log codes and push (C1)

### 3.1 Codes (YS `src/services/error-log-text.ts`, `error-log.service.ts`)

All category `link`, route console, written as `setCount` live-count rows on a fixed id (count 1 while true, 0 deletes, so they self-clear), evaluated inside `sweepStale` (the same place `pending-24h` / `claimed-1h` are evaluated, before every admin error-log read) from the stored `link_console.health` and `lastSeenAt`. Added to `COUNT_CODES` (exempt from `REFUSAL_KEEP_DAYS`). No PII: line1/line2 are fixed text.

| Code | Tier | True when | line1 | line2 | Push |
|---|---|---|---|---|---|
| `console-friday-failed` | now | `lastFriday.outcome === 'failed'` | "The Friday run failed" | "The console tries again next Friday. Check Admin > Is it working? after the next run." | yes |
| `console-friday-missing` | now | console seen in last 24 h and `lastFriday.at` older than 7 d 4 h | "No Friday run this week" | "The church PC is on but the Friday run didn't happen. Check Admin > Is it working? after the next run." | yes |
| `console-mail-failed` | now | `mail.ok === false` | "The console can't send alert emails" | "Alerts show here and in Admin > Is it working? until email works again." | yes |
| `console-digest-failed` | later | `digest.outcome === 'failed'` within 8 days | "The Tuesday digest failed" | "Leaders did not get this week's digest email." | no |
| `console-update-failed` | later | `update.ok === false` | "A console update didn't install" | "The console retries by itself every hour." | no |

Ruling: health codes are live-count rows evaluated in `sweepStale`, not written at claim time, so a claim every few seconds never churns the log and a fixed problem clears itself.
Ruling: `console-friday-missing` needs the PC seen in the last 24 h; an offline PC is already the silent-console alert's job and must not double up.

### 3.2 Push to admins

`src/services/alert-run.service.ts`: new `OnceKind` `'health'` (add to `AlertKindName` and `ALWAYS_RUN_KINDS`; register in `container.ts:352`), modelled on `makeSilentKind` (`silent-console-alert.ts`): subs `ctx.admins`, payload `{ title, body, tag }`, one item per key, claimed once in `prompt_sends` (kind `'health'`).

| Key | Title | Body |
|---|---|---|
| `mail:${mail.since}` | "Console email is failing" | "Alert emails from the church PC are not arriving. Open Admin > Is it working?" |
| `friday:${lastFriday.at}` | "Friday run failed" | "This week's Friday run failed. Open Admin > Is it working?" |
| `friday-missing:${lastFriday.at}` | "No Friday run this week" | "The church PC is on but the Friday run didn't happen. Open Admin > Is it working?" |

Ruling: push only for the three `now` codes; digest and update failures are `later` and stay in the log.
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
- YS: new read-only endpoint `POST /sync/texts` (sync token auth, same guard as claim; `sync.controller.ts` + `sync.service.ts`). Body `{ contractVersion, consoleId, since }` (`since` = YYYY-MM-DD, at most 8 weeks back). Reply `{ texts: [{ row, ymd }] }`: `row` = the step-1 row id from each sent `intakeText` action's key `complete:parent:<row>`, `ymd` = the site day it was confirmed sent. Only actions with status `sent`/`done`. Zod schemas `TextsRequest` / `TextsResponse` in `link-contract.ts`. No names. Register the route in `router.ts`, `vercel.json` `routes[]` and `public/sw.js` `API_RE` if `/sync/` is not already matched (`route-registration.test.ts` checks); after deploy, `curl` it for a JSON 401.
- Console `src/youth-gather.js` `parentsOf` (527-548): merge these dates into the `sent` map (keyed by step-1 row) when the sent-log has none for that row. `src/ys-link.js` fetches once per consent plan build; 404 or error = empty list, plan builds as today.
- `src/youth-plan.js` `textProof` (~780) unchanged: a dated text in time clears the hold; undated still holds ("no dated record"). **Assume-consent still needs a dated text.**
- YS hub hold copy (`index.html:15076`, `_ikHoldReason` late passed): replace "Check Elvanto, then press Assume consent anyway on the console PC." with "Check Elvanto. A text sent from the app clears this at the next check. A text sent outside the app stays on hold."
Ruling: a new small endpoint, not a claim-reply field, so 8 weeks of rows are not sent on every poll.
Ruling: the YS date only fills a gap; when the console's own sent-log has a date for the row, the console's date wins.

**A-?4 missed-last-night retry, console.**
- `src/schedule.js` (`tasksFor` ~150): missed cascade becomes 9:00, 9:10, 9:20, 10:00, 11:00, 12:00 on the day after youth night.
- `src/run-missed.js`: `LAST_SLOT_MIN = 12 * 60`; `missedHeld` alert only at the last slot; ledger "never twice" unchanged.
- `src/alert-text.js` `missedHeld` line2: "Nothing was sent. The console tried until 12:00 and attendance was still not marked. Mark it in Elvanto; next week's email runs as normal."
Ruling: hourly after 9:20 (three extra slots), not every 10 min, so Task Scheduler gains three tasks only.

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
- Inactive choices: the existing confirm gets "Writes to Elvanto. Can't be undone from the app."
Ruling: one shared constant `IK_UNDO = "Can't be undone from the app."`; no new controls.

### C6 holds, YS
- Hold links: under each hold line in `_ikHead` (~15612), when the hold is about a profile (`Parent mobile needs fixing`, `Saved before, not in Elvanto now`, archived-profile holds) show the matching `d.links` profile link ("Student profile" / "Parent profile"); for form holds ("Waiting for parent form", "Late consent form"), the form link. Reuse the existing `d.links` filter and `_extOpen`.
- Set mobile: the `setField mobile` extra button (today in More, `_hubMoreHtml` ~16491) also renders directly under the "Parent mobile needs fixing" line; the hold text then says "Press Set mobile below to use {number} from their form." (unchanged wording otherwise).
- After "Fix in Elvanto, then Refresh:" (`_ikNext` ~15064) add: "Fixes in Elvanto clear here at the next check (a few minutes)."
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

### C8 matching, YS
- Several possible (`_lkAdmMatchHtml`, ~14621 tabs): each candidate line shows one telling fact: birth date when the two candidates differ by it, else grade, plus the Elvanto profile link built as in `_ncMarkHtml` (line ~4337, `elv + '/admin/people/person/?id='`).
- No-gender row: "No gender in Elvanto. Set it there, or use Match." -> "No gender in Elvanto. Set it there."
- "Not a YS student yet." -> "Not a YS student yet. Safe to Create; they show once they attend."
- Keep Create all.
Ruling: the birth date shown is day and month only (`_lkDay`-style, no year) to keep a minor's date of birth off the admin screen beyond what tells the two apart. (Admin-only screen; candidates already carry `dob`.)

### C9 intake, YS
- Same person? (`_ikVerdictHtml` ~15725/15738): when options are same/new, render each candidate under the question as "{name} · Grade {g}" (name and grade only), admin login only.
- Unsent (`_usRowHtml` ~8452): show Elvanto's reason when the server has one: `elvanto-forms.ts` `classifyPost` captures the first error text from a refused form (`name="save"` page: the text of the form's error block, max 120 chars, tags stripped) into the unsent row as `detail`; the card shows "Elvanto said: {detail}". The help line becomes "Check the parent in Elvanto, then Retry."; `error-log-text.ts` `STUDENT_FORM_FAILED` / `PARENT_FORM_FAILED` line2 -> "Open Admin > Is it working? > Unsent new people. Check the parent in Elvanto, then Retry."
- Door "Use this service": pre-select the highlighted service row so the button is enabled.
Ruling: the Elvanto reason is stored in the existing encrypted unsent payload, not a new column; if no error text is found the card shows the reason word as today.

### C10 auto-run confirm (A-?6), YS
- `_setupRiskyDiff` (~9133) adds `autoRun.save` when `autoRun.save.at` or `.text` differs, and `autoRun.record` when `autoRun.record.at` differs, between saved and draft.
- `confirmSaveMinistrySetup` adds the red risk line: save on: "Auto-save writes to Elvanto every Friday at {time} with nobody tapping. Can't be undone from the app." (+ " It also texts parents." when `text`); record on: "Auto-record records consent every Friday at {time} with nobody tapping. Can't be undone from the app."; a time change says the same with the new time; switching off: "Auto-save turns off." (amber).
Ruling: off is amber, on/time change red; no new control.

### C11 cut-off (A-?5), console
- `src/ys-link.js` `tickInner` (~2222): after `loadConfig()`, overlay `cfg.site.consentCutoff` with the last YS `site.consentCutoff` (validated `^\d{2}:\d{2}$`), persisted beside the appRev file (`writeAppRev`, line ~742) so it survives restarts.
- Delete `site.consentCutoff` from `run-settings.js` (338 default, 380 field, 442 validation), from `SITE_FACTS` (144), the `cutoff-mismatch` skip in `promptDue`, and `FIXED.consentPromptHeld`.
- Readers (`youth-plan.js:46`, `gui/public/ix-logic.js:151`, `gui/public/site.js:24`) keep reading `site.consentCutoff`; they get YS's value; default '09:00' when YS has never answered.
Ruling: the console keeps the last YS value on disk; before the first claim reply the old default '09:00' applies.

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
- `src/tests/link-contract.test.ts`: claim with no health, with full health, with a malformed health (claim still parses, health undefined); `LINK_REV === 32`.
- `src/tests/link.service.test.ts` + `link.repository.test.ts`: health stored, coalesced on a claim without it, returned to admin only (oversight and leader get none).
- New `src/tests/admin-status.spa.test.ts`: `_ahStatusHtml` with the five named states + "Not reported yet"; asserts header text, which rows are folded, the exact offline sentence, and that no fixture output contains "Thomas", "ring" or "call".
- `src/tests/error-log.test.ts` + `error-log-text.test.ts`: each `console-*` code appears and clears through `sweepStale`; tiers; `SETUP_CODES` tag.
- `src/tests/alert-kinds.test.ts` / `alert-run.test.ts`: health kind pushes once per key, admins only, not for digest/update.
- `src/tests/link.routes.test.ts`: `POST /sync/texts` auth, 8-week cap, no names in the reply.
- `src/tests/consent-hub.spa.test.ts`: `_hubWk()` default `cur`; C5 lines; late-hold copy.
- `src/tests/error-log.spa.test.ts`: "Nothing to do" rows hidden; new mark words.
- `src/tests/link-intake.spa.test.ts`: C6 links and Set mobile under the hold; C9 candidate lines.
- `src/tests/r22-l5-a9-unsent.spa.test.ts` + `newperson-unsent.test.ts` + `elvanto-forms.test.ts`: Elvanto reason captured (fixture with an error block) and shown.
- `src/tests/link.spa.test.ts` (matching): C8 words and fact line.
- `src/tests/auto-run.spa.test.ts` / `l6-setup-save.spa.test.ts`: `_setupRiskyDiff` auto-run keys and sheet lines.
- `src/tests/l6-start-year.spa.test.ts` + `id-checks-list.spa.test.ts`: count equals the list; footer; "on this phone".
- `src/tests/check-spa-syntax.test.ts` runs as usual; SW version bump.

Console: `node --check` on every changed file only (`src/ys-link.js`, `src/notify/email.js`, `scripts/update.js`, `src/run.js`, `src/friday-email.js`, `src/alert-text.js`, `src/schedule.js`, `src/run-missed.js`, `src/youth-gather.js`, `src/run-settings.js`, `gui/public/*.js` touched). Never require or run console runners. The contract check `spike/verify-ys-link-contract.js` is read by the reviewer, not executed by the builder.

Screenshots: memory-mode YS + the review fake console `C:\dev\e2e-review\admin-handover\scripts\ys\fc.js`, extended to send `health` per mode (`--mode good|mail|fri|need`); state 4 = stop fc by PID, wait 16 min. Phone width and desktop for the panel; phone only for other clusters.

Ruling: one SPA test file for the panel; everything else extends existing test files.

---

## 6. Left out (deferred, not this round)
- CRON_SECRET for the 6 h silent-PC push (RB-?1).
- The "rename Advanced › Setup texts" follow-up from 6 Dec.
- Status on Home; who-to-call in the panel; a new consent button; hub reshape (CH-X1, CH-Q1, CH-Q8); ID Checks rename; any permission change for A-?9.
- Panel rows for consent backlog, unmatched and auto-run (2.3 ruling).

Docs before ship: YS `docs/areas/*` (link contract rev 32, Admin status panel, error codes); console README/debug.md (health fields, missed retry slots, cut-off from YS); then the one-pager's "(soon: ...)" marks after ship.

## Open for Thomas
None.
