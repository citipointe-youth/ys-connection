# Auto run: scheduled Save / Text / Record consent (design, 2026-12-07)

Brief: `docs/superpowers/specs/2026-12-07-auto-run-PROMPT.md` (what Tom wants, settled proposals, chosen approach: YS does the
work on the console's 15-min `POST /sync/alerts` tick). This spec does not reopen those. It replaces Tom's 21 Nov ruling
"the 06:30 run with an admin tap" and the console spec's anti-goal "No unattended parent SMS" (console
`docs/archive/superpowers/specs/2026-11-21-consent-automation-design.md:21`) for the auto run only, at Tom's request (7 Dec).
The Text toggle defaults off.

## 1. Settings shape and storage
Stored in `ministryConfig` (the `app_settings` jsonb), next to `hideUnmarkedPhones` (`src/core/ministry-config.ts:104-105`):
```ts
autoRun: z.object({
  save:   z.object({ at: Hhmm15.nullable().default(null).catch(null), text: z.boolean().default(false).catch(false) }).default({}),
  record: z.object({ at: Hhmm15.nullable().default(null).catch(null) }).default({}),
}).default({}).catch({})
// Hhmm15 = /^([01]\d|2[0-3]):(00|15|30|45)$/   (15-minute steps; null = Off)
```
- **Bad stored value reads Off, not "reset everything".** `supabase.settings.ts:28-31` falls back to ALL defaults when
  `MinistryConfigSchema.parse` throws, so one bad `autoRun` would wipe the whole config. Hence the `.catch` on `autoRun` and on
  each time/flag field above.
- Auto-save and auto-record both run on the service day (`structure.serviceDayOfWeek`, `ministry-config.ts:151`, Friday) at
  `save.at` / `record.at`; the plan date is that day (the date the console's 06:30 prompt uses: console `src/ys-link.js:165-180`,
  `d.ymd`). No record-day setting (Q5).
- Saved by the existing `PATCH /settings` (admin, `router.ts:95`) with `expectUpdatedAt` (409 `SETTINGS_CHANGED`,
  `docs/areas/elvanto-link.md` L6 routes), as the Hide-phones switch does (`public/index.html:4361`). No migration for settings.
- `GET /settings` is unauthenticated (`router.ts:94`, `settings.controller.ts:8-11`), so the two times become public. They are
  not personal data; accepted (no strip).
- UI (Admin, Settings, New people): `Auto-save to Elvanto [Off | time]` + `☐ Also text the parents` (disabled while Off);
  `Auto-record consent [Off | time]` (turning it on offers 07:30 first; the stored default stays Off). Under each: the last run line from `autoRun` in the `GET /link/hub` reply (2.2), e.g.
  "Fri 12 Dec: 11 saved, 9 texted" / "Skipped by <login> 19:41" / "Didn't run (no check-in from the church PC)".

**Run state table, migration `0069_auto_runs.sql`** (additive; bump `LATEST_MIGRATION`, `src/core/schema-version.ts:2`):
```sql
create table if not exists auto_runs (
  kind text not null check (kind in ('save', 'record')),
  date date not null,                        -- the plan date
  state text not null check (state in ('noticed','warned','running','saved','done','skipped','missed','failed')),
  noticed_at timestamptz,                   -- T-30 look push tick
  warned_at timestamptz,                     -- T-15 go push tick
  lease_until timestamptz,                   -- one tick works a run at a time
  ids uuid[] not null default '{}',          -- the PLANNED outbox ids, written before link.batch (max 50 + 50)
  counts jsonb not null default '{}',        -- {picked, saved, texted, refused, left}; counts only
  by_user uuid,                              -- who skipped (users.id, no FK)
  updated_at timestamptz not null default now(),
  primary key (kind, date)
);
alter table auto_runs enable row level security;
```
`prompt_sends` (0058, widened in `0063_notices_feed.sql:27-28`) is not touched: the auto-run pushes are claimed by this row's
state, not by `claimOnce`. Pruned (older than 30 days) **inside `autoRun.tick`**, not after `alerts.run`'s push-off / module-off early
return (`alert-run.service.ts:70-77`), which would skip it.

## 2. One server row picker
Today the picking is SPA-only: `_hubBulkRows` (`public/index.html:16229-16239`) on the hub model (`_hubFamilies` 15803,
`_hubStage` 15756, `_hubTextNext` 15787, `_hubStray` 15792), then `_hubBulkOpen` (16254-16301) reads each row's detail and gates it
with `_ikSaveAllItems` (16520) / `_ikSaveBlock` (14872) / `_ikTodo` (14864) / `_ikTextStep` (14868) / `_ikTextBlock` (14887) and
`_ikReadyRows` (16512). `_cwRun` (16331) and `_cwNext` (16344, re-armed from `_hubLoad` at 15935) chain save then text.

New pure module `src/services/hub-pick.ts`, a straight port of those predicates (no new rules except the three in 2.1):
- `candidates(lists, kind)`: list-level, = `_hubBulkRows`. Kids grouped as `_hubFamilies` (intake by `personId` else `k:<row key>`,
  newer date wins; consent joined by `row.key === personId`); stage as `_hubStage` for the parts these kinds read (consent row
  done = out; intake needs-you = out; intake ready or `hasText` = `elvanto`; else consent outcome or stray = `decided`).
  `save` = elvanto + `_ikReadyRows`; `text` = elvanto + `_hubTextNext` + no open action; `consent` = decided, not stray,
  `_ikReadyRows`; `approve` = decided, stray (manual only: the auto run never approves).
- `gate(detail, actions, list, kind)`: detail-level, = `_ikSaveBlock` / `_ikTextBlock` (plan under 2 h, no open intakeAnswer /
  save / text, todo steps) and builds the item payload exactly as `_ikSaveAllItems` / `_hubBulkOpen` do:
  `intakeSave {date,row,confirmed,one:false}`, `consentSave {date,row,confirmed}`, `intakeText {date,row,key}`.
  Skips carry the `_ikSkipLabel` wording (16535).
- Service method `intake.pick(kind, scope)` in `link-intake.service.ts`: reads both modes' lists through the existing cached
  `readList` (`link-intake.service.ts:188-237`), then `d.intake.detail` + `actionsOf` (184) for each candidate, **one at a time**
  (no `Promise.all` over 50: the Supavisor pool, `debug.md:545`). Cap 50 (CLAUDE.md "Every bulk path caps at 50").

### 2.1 Three tightenings (apply to manual and auto alike, since they share the picker)
1. **Declined is server truth.** The SPA's `I.decl` optimism is not ported; YS owns the flag since CH-X2 (accepted mark sets it
   after the outbox insert, `link.service.ts:961`, `consent-flows.md` "Decline ownership"). A row is also out when any open row
   of the same `personId` (any date, either mode) is declined (today `_hubFamilies` only hides flows and mis-rows by `dp`).
2. **One parent text per row.** `text` also leaves out a row with any `intakeText` that is `sent` or `unclear` (today only an
   open one blocks, `_ikTextBlock` 14892-14893), so the gap between a sent text and the console's re-push can never re-text.
3. **DNC parent text** (open question Q2): `text` leaves out a person whose `contactState` is `dnc`. Input: the `contactState`
   builder inside `makeDnc` (`dnc.ts:122`, fed by roster match + `nameDnc`). An intake row with `personId` null (unmatched) gets
   the name-key check via `nameDnc` only; no match and no name hit = not DNC.

### 2.2 How the SPA switches
- New routes (under `/link`, so only `router.ts`; the `vercel.json` and `sw.js` `API_RE` regexes already cover `/link`):
  `GET /link/hub/pick?kind=&date=|wk=` (consentsGate + intakeGate as the batch types need) → `{ items: [{key,title,outcome,
  sendTo,payload}], skipped: [{title, why}] }`. Admin only; names are what today's confirm modal already shows. It carries
  names but no phone, like `/link/intake/row` (no `dnc.forActor` there either, `link-intake.service.ts:271`); the Q2 DNC filter
  uses the `makeDnc` roster read directly (2.1(3)), so no student-shaped output needs `forActor`.
- The manual path keeps the client-only filters `I.resend` / `I.debT` (`index.html:14874`, in `_ikSaveBlock`) applied to the
  `/link/hub/pick` result before the confirm modal; they are phone state the server cannot see.
- `GET /link/hub` (`link-intake.service.ts:252`) adds `autoRun: {save|record: {date, state, counts, skippedBy}}` (reads `auto_runs`;
  the Settings last-run line and the consentweek sheet read it) and `bulk: {save|text|consent|approve: {<date>: {n, assume}}}` from
  `candidates` (list-level only, no detail reads, so the 5 s poll costs nothing new).
- `_hubBulkBtn` and `_cwCounts` read `hub.bulk`; `_hubBulkOpen` fetches `/link/hub/pick` instead of `_hubBulkRows` + per-row
  `/link/intake/row`; posting is unchanged (`_ikSaveAllGo` 16561, the phone queue, `I.hubSend`). `_hubBulkRows` and `_cwRows`
  are deleted. `_cwRun` / `_cwNext` keep the save-then-text chain on the phone (manual Run stays a phone action under the admin's
  own login); the rows it texts come from the same picker.
- Public change: `sw.js` CACHE and `index.html` BUILD bump.
- Doc task: add the SPA/server picker pair (`_ik*`/`_hubBulk*` predicates and `hub-pick.ts`) to the mirror list in
  `docs/areas/spa-rules.md` (line 13).

## 3. The auto run on the tick
`POST /sync/alerts` today: `housekeep()`, then `alerts.run(...)` (`src/api/controllers/sync.controller.ts:25-27`). New order:
`housekeep()` → `alerts.run(...)` (budget lowered, 3.0) → `autoRun.tick(now, deadline)`; `due` is filtered first (3.6).
`autoRun.tick` lives in a new `src/services/auto-run.service.ts` and **never throws**: any error is caught, logged and the
reply still goes.

### 3.0 One time budget
Vercel kills the function at 60 s (`vercel.json:6`); the console times out at 60 s and holds the trigger 1 h on any non-2xx or
timeout (console `src/ys-link.js:996,1005-1006`). `ALERT_BUDGET_MS` is 40 s from `alerts.run` start
(`alert-run.service.ts:44,67,108`), so the two cannot simply add. Rule: one per-request deadline (start + ~45 s) passed to both;
`alerts.run` goes first with its budget lowered to ~20 s, `tick` gets the remainder and stops claiming new chunks when the
deadline is near. A run that does not finish spills over to the next tick (resume, 3.2). Warn-time counts come from list-level
`candidates` (as `hub.bulk`), not `intake.pick`'s per-row detail reads. Reason: the console holds this trigger for 1 h after any non-2xx
(console `docs/areas/ys-link.md:112-116`), which would also stop birthdays, DNC notices and the next warn. The console calls at
most once per site quarter hour and possibly late in it (same lines; `pollMsNow` up to 900 s, console `src/ys-link.js:874`).

Per tick, for each kind whose time is set (`T` = `instantOf(planDay, at, tz)`, `link-rules.ts:37`). **The table is the save kind.**
The record kind is a single event (Tom, 7 Dec, §10): no look push, no go push, no Skip, no `noticed`/`warned`. At the first tick in
`[T, T+2h)` with no row (setting saved before `T`) it inserts `running` with the lease (on conflict do nothing; loser stops), runs
the record pass (3.2) and ends `done`, then ALWAYS sends one result push (6). `running` with a lapsed lease resumes as below;
`>= T+2h` with no row = `missed` + one push.

| now | row state | action |
|---|---|---|
| `[T-30m, T-15m)`, no row | — | insert `noticed` (on conflict do nothing; loser stops), send the look push (3.1) only if need-a-look > 0, `askRefresh(mode, date)` (`link-intake.repository.ts:45`). Only if the setting was saved before `T-30m` |
| `[T-15m, T+2h)`, no row or `noticed` | — / noticed | upsert to `warned` (conditional: `where state='noticed'`, or insert on conflict do nothing; loser stops), send the go push (3.1), `askRefresh`. A catch-up tick that skipped the look push folds the need-a-look clause into the go push. Only if the setting was saved before `T-30m` |
| `>= T`, `warned`, `warned_at <= now-10m`, `now < T+2h` | warned | conditional `update ... set state='running', lease_until=now+2m where state='warned'`; winner runs the save/record pass (3.2) |
| `running`, lease lapsed | running | take the lease again, resume the pass (a budget cut or a crash); `askRefresh(mode, date)` every tick (3.2) |
| `saved` (save kind, text on) | saved | take the lease (conditional update, lease lapsed), then the text step (3.3); `askRefresh` every tick |
| `>= T+2h`, no row (setting saved before `T-30m`), `noticed` or `warned` | — / noticed / warned | set `missed`, one push to admins (3.5) |

The run never goes without a warn at least 10 minutes earlier: a late first tick (catch-up) warns, and the run goes at the next
tick if that tick is still before `T+2h`, else `missed`.

### 3.1 Warn push and Skip (save kind only)
- Audience: the existing consent-prompt audience, active users with `notice:alerts` AND `intake:admin`, leader picked or not
  (`alert-run.service.ts:97-98`). Lift that filter into an exported `adminSubs(subs, users)` used by both. Sent with
  `sendToSubs` + `readVapid` (`push-send.ts`), not through an `AlertKind`, because `alerts.run` returns early with
  `module-off` / `push-off` before any claim (`alert-run.service.ts:70-76`); the run's state must not depend on push config.
- **Two pushes (Tom, 7 Dec).** Awareness, not a call to act: a run with nothing to fix sends only the go push.
  1. **Look push, first tick in `[T-30m, T-15m)`**, only when need-a-look > 0: `'Auto-save at 19:45: 3 need a look first.
     Tap to open.'`. Sent at 0 = nothing.
  2. **Go push, first tick in `[T-15m, T)`** (or a catch-up tick): `'Auto-save at 19:45: 12 will go, then parents texted. Tap to
     skip.'`. If the look push never went
     (catch-up) and need-a-look > 0, the go push adds ", 3 need a look".
  Ticks come once per quarter hour and may be late in it, so each push lands somewhere in its window. The pass picks its rows at T,
  not at push time, so a row fixed after either push still goes.
- Payload, counts only (never a name): `{title, body, tag: 'autoSave'|'autoRecord', screen: 'consentweek', mode: 'intake'|'consent',
  date}` (`autoRecord` / `consent` only on the record result, missed and failed pushes); the same tag means the go push replaces the look push on the phone. Counts from list-level `candidates` at push time.
  **Need a look** = rows of that date and mode that the picker would skip but an admin can fix: held, unclear, and "Same person?"
  rows (not declined, not DNC, not already sent). The sheet the tap opens lists them first, above the Skip button.
- **Tap target:** `_navRoute` (`public/index.html:2610-2612`) only accepts the keys `screen, nav, type, mode, ids, date` (any other
  key must be a uuid), so the payload uses `mode: 'intake'|'consent'`, never `kind`. It opens the existing consentweek sheet
  (`_cwOpen(mode, date)`), which shows the run state from `hub.autoRun` and a **Skip** button. No new screen, no
  `GET /link/auto-run`. `POST /link/auto-run/skip {kind,date}` is `intake:admin` (the push audience); `kind` must be `save`.
- **Skip semantics, claim per (kind, date):** `update auto_runs set state='skipped', by_user=$me where kind=$k and date=$d and
  state in ('noticed','warned','running','saved')`. One row, one conditional update: Skip and the run's `warned→running` cannot both win.
  Skip while `running`/`saved` stops what is not yet queued and cancels this run's ids through
  `link.batch(skipperActor, {items:[{kind:'cancel', id}]})` (`doCancel`, `link.service.ts:1038-1047`, dispatched at 1221), so
  `link_log` records who skipped. Only `pending` rows cancel (a `claimed` row is already being written; the reply says how many
  could not be stopped, counts only). Because `auto_runs.ids` holds the PLANNED ids (3.2), cancelling an id not yet inserted is
  harmless. Skip on `done`/`missed`/`skipped` answers the state, no change. Any admin's Skip
  counts. Skip cancels that one date only; the setting stays on.
- No warn without a time set; the go push goes even when counts are 0 (the plan may still fill before T).

### 3.2 The save / record pass (actor and audit)
- Items come from `intake.pick('save'|'consent', {date})` and go through **`link.batch(adminActor, body)`**
  (`link.service.ts:1185`), not a direct insert, so every check a phone gets still applies: intake gate (`link.service.ts:645`),
  capability (655), declined refusal and 2 h staleness (`checkIntakeItem`, `link-intake.service.ts:62,85-86`), plan keys
  (98), `IDEMPOTENT_ACTIONS` resend rule (99-103; the auto run never sets `resend`), rate limit (943), dedupe +
  supersede (944-960). Chunks of 20 (as `_ikSaveAllGo`), at most 50 items.
- **Actor:** `toActor(admin user)` (`auth.service.ts:85`), the one undeletable admin (CLAUDE.md Roles), so `created_by` = that
  user (`0017_elvanto_link.sql:15`) and `leader_name` = its display name (`resolveLeader` with no pick, `link.service.ts:531-535`).
  The batch `device` is `{id: 'auto-run', label: 'Auto run'}`, so every `link_log` row of the run reads "Auto run" (the device
  column the Activity view and xlsx export already show). An admin user that is not active = `failed` (section 7).
- **Order of writes:** (1) compute the planned deterministic ids, (2) write them to `auto_runs.ids`, (3) only then call
  `link.batch`. Before each chunk the pass does a conditional update (`set updated_at=now() where kind=$k and date=$d and
  state='running'`) and stops if it matched nothing (skipped). A Skip between chunks cancels the planned ids of the remaining
  chunks (harmless if not yet inserted) and the pass stops. While `running`/`saved` the tick also calls `askRefresh(mode, date)`
  every time: in the Fri service window the console does no timed whole-date plan push (console `src/ys-link.js:2064-2066`,
  `docs/areas/ys-link.md:64-65`), only dates an admin asked for. The T+2h text deadline may still expire in a busy window (Q3).
- **Ids (at-most-once per run):** each item id = a lower-case uuid from `sha256('auto:<kind>:<date>:<phase>:<row key>')`
  (passes `Uuid`, `link-contract.ts:123`). A second pass, an overlapping tick or a resumed pass sends the same ids: `replay`
  (`link.service.ts:621-637`), or `LinkIdReused` when the plan keys changed; never a second row. With the open-row unique index
  (`0017_elvanto_link.sql:30-31`, keys `is:`/`cs:`/`it:` at `link-rules.ts:149-151`) a manual Save of the same row answers
  `duplicate`.
- A pass is complete when every pick was posted within budget; then `saved` (save kind) or `done` (record). A budget cut or a
  thrown DB error (503 from the batch, `link.service.ts:1237-1241`) leaves `running` with the lease; the next tick resumes.
- Stale plan at T (`IntakeStale` on every item): no rows are inserted, ask refresh again, stay `running` and retry each tick
  until `T+2h`, then `failed` + tell admins.

### 3.3 Texts wait until the saves have landed (save kind, `text: true`)
On a `saved` tick: text when (a) every id in `ids` from the save phase is final (`sent`, `refused`, `cancelled`, `unclear`:
the `_hubSendPoll` rule, `public/index.html:16163-16175`) and (b) the intake plan for the date was pushed after the newest
`result_at` of those rows (the console re-pushed, so `_ikTodo` is empty and the text step is in the plan, which is what
`_cwNext` waits for by polling). Then one text pass from `intake.pick('text', {date})` (all text-ready rows of the date, as
today's Run), ids with phase `text`, then `done`. Not met by `T+2h`: `done` with `left = n`, and one push "Auto-save: 4
parents not texted yet. Open the list." No saves picked = text pass at once (today's `_cwRun` else-branch, 16341).
Text deadline open question Q3.

### 3.4 Manual Run, two ticks, Skip at T-1
- Manual Run before T: it saves the rows; at T the picker finds none (`_ikReadyRows` drops sent/open saves). Manual Run
  during the auto pass: same rows answer `duplicate` (unique open index) or are already gone from the pick.
- Two ticks at once (two consoles, a restart): the `warned→running` update and the lease let one tick work; the other sees
  `running` with a live lease and does nothing. Deterministic ids cover a lease that lapses mid-pass.
- Skip at T-1 min against a tick at T: one conditional update wins (3.1). Record has no Skip; to stop a record run, turn it Off.

### 3.5 Catch-up and missed
Console offline means no tick at all. The first tick after it returns: save kind inside `[T-30m, T+2h)` warns (if not warned)
and runs at the next tick; record kind inside `[T, T+2h)` runs at once; at or after `T+2h` with no run it sets `missed` and pushes once "Auto-save for Fri 12 Dec didn't run (no
check-in from the church PC). Open the list to run it." Catch-up and `missed` apply only when the setting was saved before
`T-30m` (save) / `T` (record). Only the latest scheduled date per kind is checked (an offline week
reports one miss; the daily `silent` check already tells admins the PC is off, `elvanto-link.md` "Church PC quiet").

### 3.6 The console's own prompts
The console still sends `due` consentText (Fri 19:45) / consentRecord (Fri 06:30) (`src/ys-link.js:151,165-180`). The filter keys on
the SETTING, not only the row (amended 7 Dec in plan review: with auto-record at 07:30 the 06:30 prompt arrives before any row
exists; likewise 19:45 consentText vs an auto-save at 20:00). For each `due` entry the controller takes the matching kind
(consentText = save, consentRecord = record) and computes `T` from that entry's date and the kind's `at`:
- **No run due** (`at` Off, or the setting saved after `T-30m` / `T`): the entry passes, normal prompt.
- **Run due, row absent / `noticed` / `warned` / `running` / `saved`**: drop the entry from `which` and `due` (`sync.controller.ts:27`
  builds `which` from `due`) and leave the kind OUT of the reply. The console marks a prompt done only if `r.json[kind]` exists
  (console `src/ys-link.js:1007`), so it asks again next tick, and gives up by itself 3 h after the slot (`PROMPT_LATE_MIN`).
- **Row `done`**: drop, and the reply keeps the kind as `{leaders:0, sent:0, failed:0, skipped:null}` so the console marks it done.
- **Row `skipped` / `missed` / `failed`**: the entry passes and the normal "This week" prompt goes (Q7).
The console's own Sat 06:00 - Sun 09:30 `autoSave` (console `src/ys-link.js:2072-2091`, default off, never texts) is unchanged;
it overlaps a Saturday record day, hence record day = service day only (Q5). The console re-reads the plan before each step
(console `src/ys-intake.js:279`), so a row already queued is not saved twice.

## 4. Interplay
- **Held, unclear, "Same person?"**: all are `needs-you` or carry an unclear/sent save, so `_ikReadyRows` drops them; the
  picker is the port, so the same holds. Unclear saves still need a person (Check again / Landed); the run never resends
  (`resend` unset; `checkIntakeItem` refuses it anyway outside `stuck`, `link-intake.service.ts:99-103`).
- **Declined**: refused by `checkIntakeItem` (85) even if a race slips one past the picker; plus 2.1(1).
- **DNC**: the record pass saves "No contact" outcomes as today's Run does (the console removes them from New People). DNC
  phones are never read or sent by YS here. Parent text to a DNC person: Q2.
- **Inactive default / consentChoice**: rows with an open `consentChoice` are not ready (`_ikSaveBlock` open-action rule); the
  run never sends a `consentChoice` or `consentApprove` (no `approve` kind in auto).

## 5. Privacy
Pushes and the consentweek run state: counts and dates only, never a name (CLAUDE.md DNC + names rules; same as
`consent-week-alert.ts:13-17`). `auto_runs` holds ids and counts only. Error log rows: code + count. `GET /link/hub/pick` names
rows for the admin only, as today's confirm modal does. No new student-shaped route.

## 6. Failure and notice paths
One `failed` push with a reason code (`module-off`, `capability-off`, `stale-plan`): "Auto-save didn't run (<reason text>)".
Admin user inactive = Error log only (no admin to push to). Other cases:
- Console offline past `T+2h`: `missed` + one push (3.5).
- Save kind, some items refused: `done` with `refused` count; push only when `refused + left > 0`: "Auto-save: 11 saved, 2 need
  you." (Q4, save only).
- Record kind: ALWAYS one result push when the pass ends `done` (Tom, 7 Dec): "Consent recorded for Fri 5 Dec: 9 recorded, 3
  assumed, 12 moved on", plus ", 2 not done" when `refused + left > 0`. Counts only.
- DB error / budget: stays `running`, nothing pushed; next tick resumes. Error log `auto-run-error` (count).
- Push send failures: unchanged, `ALERT_PUSH_FAILED` as `alert-run.service.ts:121` (the `record` call).
Settings shows the last run per kind from `autoRun` (section 1).

## 7. Console and LINK_REV: no change
- No new outbox type: the run queues `intakeSave` / `consentSave` / `intakeText` with today's payloads (`_ikSaveAllItems`
  16529-16530, `_hubBulkOpen` 16263-16274), validated by the same `PAYLOAD_SCHEMAS` and `checkIntakeItem`.
- Dedupe keys unchanged (`link-rules.ts:149-151`); the console's sent-log is keyed by outbox id, and the run's ids are fresh
  uuids. `IDEMPOTENT_ACTIONS` (`link-contract.ts:75`) untouched.
- `POST /sync/alerts` request unchanged (`AlertsRequest`, `link-contract.ts:492-494`). Reply: no new key; a kind held while its run
  is pending is left out (the console asks again), a kind whose run is `done` appears as `{leaders:0, sent:0, failed:0,
  skipped:null}` so the console marks it done (3.6). The
  console's `[ys-link] alerts bday s/l ...` log is unaffected.
- New routes are SPA-facing only. So: **no `LINK_REV` bump, no fixtures, no console release.** Ship YS only.

## 8. Tests
- `hub-pick.test.ts`: parity table for save / text / consent / approve: ready, held, waiting, unclear save, refused save
  (re-picked), sent save awaiting text, sent text (2.1(2)), stray, newer date wins, declined row, person declined on another
  date (2.1(1)), consent row done, stale plan, open intakeAnswer, "Waiting for parent form" student-only keys.
- `auto-run.service.test.ts` (memory repos, fake clock, fake sender): save warn window and payload has no name; record sends exactly one result push and never a look or go push, and has no Skip; run at T only after
  warn+10 min; Skip before T = no outbox rows; Skip after start cancels pending, counts claimed; Skip vs run race (one wins);
  two concurrent ticks = one set of rows; budget cut resumes with the same ids; stale plan retries then `failed`; catch-up
  within 2 h warns then runs next tick; past 2 h = `missed` + one push; texts wait for final ids AND re-push; text deadline;
  refused save never re-sent in the run; `tick` throwing inside never fails `/sync/alerts` (alerts still run); `due` entry
  held per 3.6 (auto on and no row yet at 06:30 = held, key left out; `done` = zeros key; skipped/missed/failed = passes); rows carry admin `created_by` and `link_log` device "Auto run";
  **Skip mid-chunk** (remaining chunks not posted, `link_log` names the skipper); **total time < 60 s with a slow fake repo**
  (shared deadline, run spills to the next tick); **saved-state tick claim** (two ticks = one text pass); **reply keeps the consent
  key only when the held run is `done`**.
- `ministry-config` test: a bad stored `autoRun` (and a bad time field) reads Off and the rest of the config survives.
- SPA: `_navRoute` accepts the push payload (`screen:'consentweek', mode, date`) and opens the sheet.
- `link-intake.service` test: `hub.bulk` equals `candidates`; `pick` reads details one at a time.
- SPA: `_hubBulkRows` gone, `_hubBulkOpen` calls `/link/hub/pick`, consentweek Skip, settings controls (`spa-xss-guard`,
  `check-spa-syntax`). `route-registration.test.ts` for the new routes; `phone-scope-sweep` picks up the GETs.
- Migration: 0069 + `LATEST_MIGRATION`; `MinistryConfigSchema` accepts 15-min steps only.
- Full gate: `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`.

## 9. Rollback
- First turn both settings Off (stops new runs; a `warned` row then just ages out). Vercel Instant Rollback is safe: 0069 is
  additive and unused by the old build; an old build's `MinistryConfigSchema` strips `autoRun` on its next settings save (Off).
- Outbox rows already queued are ordinary rows; the console finishes them. To stop them: Skip (cancels pending) or cancel in
  Admin > Elvanto link.
- The old SPA picker comes back with the old build; no data depends on `hub.bulk`.

## 10. Rulings (Tom, 7 Dec 2026: all recommendations accepted)
Q1-Q7 below are RULED as recommended. Added by Tom: a look push at T-30 (only when rows need a look) and the go push at T-15,
see 3.1; meant for awareness, a normal night needs no action.
**Later the same day (Tom, 7 Dec): auto-record is a single event.** No look/go push, no Skip, no `noticed`/`warned`; at the first
tick in `[T, T+2h)` it runs and ends `done`, then always sends one result push (section 6). Suggested time Fri 07:30. `missed` still
pushes. Q4's "push only when something did not go" now applies to the save kind only. The save kind is unchanged.

### Questions as asked
- **Q1. Warn when push can't reach anyone** (notices module off, no VAPID, or no admin phone subscribed): run anyway or not?
  *Recommend:* run anyway (it is his setting). The "No admin phone gets the warning" Settings line is deferred (needs a
  subscription lookup).
- **Q2. Parent text for a Do Not Contact person:** today's Text all has no DNC check. *Recommend:* leave them out of Text (manual
  and auto), counted as held "Do not contact"; texting the parent is contact about the child.
- **Q3. Latest time for an auto text:** saves can take minutes each in the service window. *Recommend:* texts go only until
  `T+2h` (21:45 for a 19:45 run); the rest wait for a manual Text all, and admins are told the count.
- **Q4. Result push:** *Recommend:* push only when something did not go (refused, left, missed, failed); a clean run is
  silent and shows on the Settings line.
- **Q5. Record day:** the console's own autoSave runs Sat 06:00 - Sun 09:30 (`ys-link.js:2072-2091`), overlapping a Saturday
  record day. *Recommend:* record day = service day (Friday) only; no day setting.
- **Q6. The 2.1 tightenings change manual Save all / Text all too** (declined person on another date, one text per row).
  *Recommend:* accept; both only stop a send that today would be a mistake.
- **Q7. After Skip / missed / failed, does the console's normal "This week" prompt go again?** *Recommend:* yes. Amended 7 Dec (3.6): the
  prompt is held whenever the auto kind is on for that date, until the run is `done`; after skipped/missed/failed it goes.
