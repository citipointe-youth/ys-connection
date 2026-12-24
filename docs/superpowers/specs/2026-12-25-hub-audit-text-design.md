# Design: audit part B, the Save all / Text all rule, parent-text guards

Code reading only, nothing was run. C = `C:\Users\ThomasPC\wt\hub-con`, Y = `C:\Users\ThomasPC\wt\hub-ys`. Line numbers are from today's branch.
No contract change is needed for anything here. One migration (0078), two columns, below.

Build order: Y item 5 + finding 6 (one lane, same files), C finding 7, C audit B1-B3, Y B4 (needs 0078's `parent_id`).

---

## Migration 0078 (the round's one file; other lanes add to it)

```sql
-- steps_left: does a family Save still have a step to do. parent_id: the parent's Elvanto person. null = not known (row pushed before this).
alter table link_intake_rows add column if not exists steps_left boolean;
alter table link_intake_rows add column if not exists parent_id text;
```
- `src/core/schema-version.ts`: bump `LATEST_MIGRATION`.
- `src/repositories/interfaces/link-intake.repository.ts` `IntakeRowLite`: `stepsLeft?: boolean | null; parentId?: string | null;` (optional, like `svc6m`; `IntakeRowWrite` inherits).
- `src/repositories/supabase/supabase.link-intake.ts`: `toLite` (`stepsLeft: r.steps_left ?? null, parentId: r.parent_id ?? null`), the insert in `replace` (`steps_left: x.stepsLeft ?? null, parent_id: x.parentId ?? null`), the column list in `rows`. `detail` is `select *`, no change.
- In-memory repo: no change (`replace` clones every field).
- Neither column is personal text: a boolean and an Elvanto id (`person_id` is already stored the same way).

---

## Item 5: one rule for Save all / Text all

Cause: `ready` + `hasText` + no `intakeSave` in the outbox (student steps done in Elvanto) reads as a save; `gate()` then skips it "nothing to save", and Text all never offers it.

### Y `src/services/hub-pick.ts`
```ts
export const todoOf = ...            // unchanged body, now exported (the one "steps left" rule)
export interface HubRow { ...; stepsLeft?: boolean | null; parentId?: string | null }

const textNext = (r: HubRow) => {
  if (!r.hasText) return false;
  if (r.status !== 'ready') return true;                                   // as today
  const s = r.actions.find((a) => a.type === 'intakeSave' && a.status !== 'cancelled');
  return s?.status === 'sent' || (r.stepsLeft === false && s?.status !== 'unclear');
};
```
- `candidates`, kind `save`: add `&& ir.stepsLeft !== false` after `readyRow(ir)`.
- `candidates`, kind `text`: unchanged guards (`openAct`, a sent/unclear `intakeText`, DNC), with the wider DNC test of finding 6.
- `gate` needs no change: it reads the full stored plan again.

### Y `src/services/link-intake.service.ts`
- `push` rows map (l.456): `stepsLeft: mode === 'intake' ? todoOf(r).length > 0 : null`, `parentId: mode === 'intake' && 'profiles' in r ? (r.profiles as { parent?: { id: string } | null }).parent?.id ?? null : null`. A `wait` step counts as left (`state !== 'done'`), so a family with a profile still to be made is never text-next.
- `readListRaw` rows map (l.248): add `stepsLeft: r.stepsLeft ?? null, parentId: r.parentId ?? null`.
- `pick`: after `gatePick`, drop a second item with the same text key (one parent, two week lists):
```ts
const seen = new Set<string>();   // beside items
if ('item' in r) { const k = String(r.item.payload.key ?? ''); if (k && seen.has(k)) continue; if (k) seen.add(k); items.push(r.item); } else ...
```

### Y `public/index.html`
```js
function _hubTextNext(ir) {
  if (!ir || !ir.hasText) return false;
  if (ir.status !== 'ready') return true;
  const s = (ir.actions || []).find((a) => a && a.type === 'intakeSave' && a.status !== 'cancelled');
  return (!!s && s.status === 'sent') || (ir.stepsLeft === false && !(s && s.status === 'unclear'));
}
```
- `_hubNext` follows it (no edit). `_hubBulkHtml` / `_hubBulkBtn` / `_hubBulkAt` show the server's counts (no edit).
- Bump `public/sw.js` CACHE.

### Auto-run (`src/services/auto-run.service.ts`): no logic edit
It uses `intake.pick` and `intake.counts`. A night with only text-ready rows gives 0 saves and goes straight to the text step, which still wants a pushed plan.

### Truth table (one test row each, run on server AND SPA: extend the parity test in `hub-pick.spa.test.ts`)
All rows `ready`, `hasText` unless said.

| stepsLeft | newest intakeSave | save | text |
|---|---|---|---|
| false | none / cancelled | no | YES (the bug) |
| false | refused | no | YES |
| false | sent | no | yes |
| false | unclear | no | no |
| false | pending / claimed | no | no |
| true | none | yes | no |
| true | sent (plan not re-pushed) | no | listed, `gate` skips "save first" (today) |
| null | none | yes | no (today) |
| null | sent | no | yes (today) |
| false, `hasText` false | none | no | no |
| false, `needs-you` | none | no | no (`stageOf`) |

Service tests (`link-intake.test.ts`): ingest stores false when only the parent text is `todo`; true with a `wait` step; under "Waiting for parent form" only student steps count; consent rows null; `parentId` stored.
Auto-run test (`auto-run.service.test.ts`): a date with only 3 `stepsLeft: false` rows queues 3 `intakeText`, a second run queues 0. Same three keys from `pick('text')` and from the hub counts.

---

## Proof: no parent is texted twice, and never the parent of a do-not-contact student

### Guards, tap to Elvanto

| # | Where | Guard | Covers |
|---|---|---|---|
| 1 | Y SPA `_ikTextBlock`, `_ikOpenOf` | open save/text/answer, plan over 2 h | double tap |
| 2 | Y `candidates` text | open action; `intakeText` sent or unclear; declined on any date; DNC | Text all, auto-run |
| 3 | Y `gate` text | text step still `todo` in the stored plan; sent/unclear over 5 actions; steps left; stale; open rows | list out of date |
| 4 | Y `checkIntakeItem` | declined; `IntakeStale`; key in the stored plan; no `complete:parent:` inside a Save | single button, replay |
| 5 | Y `insertAction` | same id = replay; dedupe `it:<date>:<row>` blocks a second pending/claimed/unclear row | two phones, two admins |
| 6 | Y `sync.claim` | `hold: ['intakeText']` 21:30-07:00; keys stripped when Intakes is off; `for update skip locked`; a claimed row goes back only to its own console; after 1 h from another console it is swept to `unclear`, never re-leased | night, two consoles |
| 7 | C ys-link `pump` | `famIds` (every uuid in the payload, the step row included): one family or parent at a time | siblings, two week lists |
| 8 | C `YI.chain` text | re-plans first; only the exact confirmed key; steps left = `chain-not-done`; `declined` refused; done = `already` | text done by hand |
| 9 | C `planIntake` | siblings: one owner row carries the text; DNC child drops it (`noText`); Inactive child with hidden fields waits | siblings, DNC |
| 10 | C `act` | `sentLog.blocks(key)`; row must be `ready`; first `todo` must be this key; confirmed alone; `NO_REUSE` has `complete` (always a fresh read) | anything changed since the tap |
| 11 | C `sentLog.intent` | key `complete:parent:<step row>` is per parent, not per student or date; confirmed or "landed" blocks forever, unclear blocks until a person looks; kept by `trim` | second send of any age |
| 12 | C `machine.liveElsewhere` | a handed-over PC does not poll | two consoles |

What item 5 changes: only guard 2 lets more rows through (`stepsLeft === false` with no sent save). Guards 3 to 12 see them like any other text. The new rows have no outbox history in YS, so for them the protection is 3, 8, 10 and 11. That is enough:
- Texted by hand after the last push: 8 and 10 re-read, answer `already`, no request.
- Texted by the console, row deleted from YS after 14 days, step still looks open: 11 refuses (`saved-before`).
- `stepsLeft` wrong or old: 3 re-derives from the stored plan, 8 re-derives from Elvanto.

### Holes

| Hole | Opened by item 5? | Do |
|---|---|---|
| H1 One parent in two week lists = two items, two dedupe keys | no, more likely now | `pick` key de-dupe above; 7 + 11 stop the send anyway |
| H2 Single "Text parent" and waiting rows skip the DNC check | no | finding 6 below |
| H3 DNC brother or sister with no form that week | no | finding 7 below |
| H4 The sent-log is per PC. A second PC that is not the live one, with no copied log, has only the fresh read (8, 10) | no | none; hand-over copies the log. An unclear text on PC 1 stays `unclear` in YS, so guards 2 and 5 hold it |
| H5 Three keys for one step row: `complete:parent:`, `complete:ys:` (Flow steps), `complete:manual:` (Flows page). A Complete there does not see an unclear `complete:parent:` | no | one line in C `interact-api.js` route `complete`, before `exclusive`: refuse `sent-log-blocked` when `sentLog.blocks('complete:parent:' + input.row)` |
| H6 `completeStep` on Parent Consent step 1 is not in the night hold | no; only reachable with New youth & consent Off, because B4 stays display only | leave; report to Thomas |

### Tests for the proof
Y:
1. `hub-pick`: `stepsLeft: false` with `intakeText` sent / unclear / pending / claimed: not picked (4 rows).
2. `hub-pick`: `stepsLeft: false`, DNC by id, DNC by name, declined on another date: not picked.
3. `link-intake`: two dates, one `complete:parent:<row>` key: one item.
4. `gate`: `stepsLeft: false` in the list but a step left in the detail: "save first".
5. `link` batch: the same text from two logins: second answers `duplicate`; same while the first is `unclear`.
6. `sync-claim-hold`: a `stepsLeft: false` text queued at 21:40 is leased at 07:00, once.
7. claim: another console asks 2 min after the lease: gets nothing; after 61 min the row is `unclear`, still not leased.

C (`spike/verify-ys-intake.js`, `verify-interact.js`, `verify-youth-plan.js`; reuse any that exist):
8. text, step completed by hand between push and claim: `already`, 0 posts.
9. text, key confirmed 400 days ago, step reads open: `saved-before`, 0 posts.
10. text, key `not-confirmed`: 0 posts, 0 reads.
11. two rows with one parent row id, both leased: 1 post; second `already`, or `saved-before` when the read lags.
12. H5: route `complete` on a row whose `complete:parent:` is unclear: refused, 0 posts.

---

## Finding 6: DNC check on a queued or single parent text (Y)

`src/services/hub-pick.ts`, one rule used in three places:
```ts
/** A parent text is off when this student, or any listed student with the same parent, is do not contact. */
export const textDnc = (row: TextRow, all: TextRow[], dnc: DncTest) => dnc(row as HubRow) || all.some((r) => dnc(r as HubRow)
  && ((!!row.family && r.family === row.family) || (!!row.parentId && r.parentId === row.parentId)));
type TextRow = Pick<HubRow, 'personId' | 'title' | 'family' | 'parentId'>;
```
1. `candidates` text: replace `!dnc(ir)` with `!textDnc(ir, allIntakeRows, dnc)` (`allIntakeRows` = rows of every `intake|` list, declined ones included).
2. Batch: in `link.service.ts` after `checkIntakeItem` (l.886), when `it.type === 'intakeText'`: `const rows = await d.intake.rows('intake')`, find `(date, key)`, `if (textDnc(row, rows, dncTest(roster))) throw new LinkTextDnc()`. `LinkDnc`'s sentence talks about a step, so add `LinkTextDnc` beside it in `src/core/errors/link-errors.ts`: code `LINK_DNC`, 409, "Do not contact: this parent can't be texted." Use the fresh roster read, not the 60 s cache.
3. Waiting rows: `refuseDncWaiting(link, dnc, intake?)` in `sync.service.ts`. List `['completeStep', 'intakeText']`; for a text find its row in `intake.rows('intake')` and `cancelPending(w.id, 'dnc')` when `textDnc`. Read the intake rows only when a text is waiting. Pass a `rows` reader at both callers (claim l.194, push l.447); add `'rows'` to `SyncDeps.intake`, or pass the repo from `container.ts`.
   - Fail closed for texts: the claim now does `.catch(() => 0)`. If that call throws, add `intakeText` to `hold` for this claim, so the text waits for the next one: `const dncOk = await refuseDncWaiting(...).then(() => true, () => false)` then `const hold = !dncOk || inQuietHours(...)`.
4. SPA: no new check is needed for safety. The refusal shows as the server's message; `_ikChip` gives a cancelled row no chip, so the row goes back to its plan state.

Limit: a claimed text cannot be recalled (it is in Elvanto within seconds).

Tests: single text for a DNC student: 409, no row; sibling DNC with the same `family`: 409; same `parentId` in another week: 409; text queued 21:40, roster push marks DNC at 23:00: `cancelled-by:dnc`, nothing leased at 07:00; DNC read fails at the claim: text not leased, `intakeSave` still is; a non-DNC family is unaffected; `completeStep` behaviour unchanged (existing tests).

Console side (its own Youth page texts too), no extra reads: `consentList.flags()` already holds each person's form refusal on disk. In C `youth-gather.js` `intake()`, after `loadFacts`:
```js
const formNo = new Map(require('./consent-list').flags()); // 'all' | 'contact' from the newest form, approved or not
for (const id of Object.keys(facts)) if (formNo.has(id) && facts[id]) facts[id].formNo = true;
```
and in `planIntake` `noText`: `|| f.formNo === true`. Test: pending form refuses, profile is clean: no text step.

---

## Finding 7: a do-not-contact brother or sister from another week (C)

`src/youth-gather.js` `intake()`, in the `parents.map` block (approved parents only). Read only when a text is still possible: `rows[id] && !rows[id].done && !rows[id].truncated`.
```js
// kin[parent] = 'dnc' | 'unread' | null: the parent's other family members who are not this week's students.
const ADULT = /^(primary|spouse|partner|parent|grandmother|grandfather)$/i;
async function kinOf(reader, pf, known, formNo) {
  const ids = [...new Set((pf.familyNamed || []).filter((m) => m.id !== pf.id && !known.has(m.id) && !ADULT.test(m.relation || '')).map((m) => m.id))];
  if (ids.some((id) => formNo.has(id))) return 'dnc';
  const fs = await Promise.all(ids.map((id) => soft(reader.facts(id))));
  if (fs.some((f) => f && f.noContact === true)) return 'dnc';
  return fs.some((f) => !f || (INACTIVE_CAT.test(f.category || '') && f.consentOnPage !== true)) ? 'unread' : null;
}
```
- `known` = this week's children's person ids (they are judged by `noText`). Put the result in `out.kin`, apart from `facts`, so no other rule sees new people.
- `interact-api.js:520` `join` lists its keys by name: add `'kin'`. Otherwise the pre-send family re-read loses it. Check every other place that rebuilds `data`.
- `youth-plan.js` `planIntake`, beside `noText`: `const kin = (data.kin || {})[parentPersonId]`. `'dnc'`: drop the text step, as `noText` does. `'unread'`: keep the step and add the hold `{ role: 'parent', text: "Couldn't check the parent's other children. Check in Elvanto" }`.
- Why a hold and not a drop for `unread`: a dropped step makes the row read Done with the parent never texted. The review said drop; this is as safe (a held row is never sent, guard 10) and is visible.
- `facts` must carry `familyNamed` here (`elvanto-read.js:756` returns it). A parent with no `familyNamed` = `'unread'`.
- Cost: one profile read per extra family member, only for parents about to be texted, through the reader's cache and lanes. The pre-send slice repeats it for one family.
- An archived family member cannot be read, so that family is held. Expected to be rare. Count held rows in the first week.

Tests (`verify-youth-plan.js`, `verify-interact.js`): sibling Dummyton with a TOTAL date and no form this week: no text step; sibling opted out on a form only: none; sibling read fails: held, not Done; spouse opted out: text stays; no extra members: 0 extra reads; step 1 done: 0 extra reads; sibling turns DNC between plan and send: `act` refuses, 0 posts; two students, one parent: each sibling read once; no name or id in the log line.

---

## B1: rename 2b to "Add parent to the consent flow"

| File | Change |
|---|---|
| C `audit/public/index.html:199` | summary "2b. Add parent to the consent flow" |
| `:208` button `contact-apply` and `audit/public/audit.js:1333` base label | "Add to the consent flow" |
| `audit/public/audit.js:935` | aria "Add NAME's parent to the consent flow" |
| `audit/public/audit-view.js:264` | "Add parent to the consent flow (2b)" |
| `audit/public/audit-view.js:608` | "Add parent to the consent flow (up to three saves each)" |
| `audit/public/audit-view.js:48` | "No parent to add to the consent flow." |
| Docs | `docs/tip-sheets/5-eoy-audit.md:52`, `docs/areas/eoy-audit.md:65,189,287`, `audit/CLAUDE.md`, comments `audit/server.js:1470`, `src/audit-plan.js:1102` |
| Tests | `spike/verify-audit-page.js:165`, `spike/drive-audit.js:286`, `spike/verify-audit-server.js:2164` |

Leave: action id `contact`, sent-log keys, `Audit-EOY-Contact-<date>.csv`, the note at `index.html:200`, and every sentence about the real text (`gui/public/ix-logic.js`, `HOLD_TEXT` "text has not gone out").
Test: grep `Send the consent text` in `audit/` and `docs/` = 0.

---

## B2: family word "Other" may be a parent or carer

### Changes (all in the audit)
C `src/audit-plan.js`
- `const MAYBE_PARENT_RELS = ['other'];` beside `PARENT_RELS` (l.261). Guardian, blank and any other word stay `relationship-unknown`.
- `parentState(family, steps, flows, cfg, { notParent } = {})`: `sure` = PARENT_RELS; `maybe` = Other and not `notParent(f)`; `strange` = the rest. `notParent` = the student, or anyone in this check's population (a listed youth is not a carer). First match wins:

| # | Case | Result |
|---|---|---|
| 1 | a sure parent Completed | `completed` (as now) |
| 2 | any strange word | `relationship-unknown` (as now) |
| 3 | a sure parent in a step, or a cut list with a sure parent | as now |
| 4 | an Other Completed | `completed`, `other: true` |
| 5 | an Other in a step | `in-flow`, `other: true` |
| 6 | lists cut | `truncated` |
| 7 | one Primary | contact = Primary, `other: true` if there is an Other |
| 8 | no sure parent, one or more Other | contact choice = each Other, `other: true` |
| 9 | sure parents, no single Primary | `parent-unclear` (never the Other instead) |
| 10 | nobody | `no-parent` |

  Rows 4 and 5 are required: without them the next check would offer a parent already added.
- `parentRows` (l.667): include the Others, so 2a shows their step date.
- `judge: true` on a 1b / 2a / 2b row when `parent.other`; help lines for `FAMILY_HOLDS.includes(r.held) || r.judge` (l.1101). `helpOf` gives name and relation per family member; add the grade or category when it was read.
- 2b with several Others: `options: [{ parent, parentNow, values, sends }]`, and the row's own `values` stays null until chosen. The scan's parent read (`audit/server.js` ~893) reads each option.
- 2c does not loosen: `use === '2c'` with `parent.other` stays held `relationship-unknown`.
- 2b family DNC hold (matches finding 7): a 2b row whose family has another person in `pop` with `consentOf(profile).total` or a contact opt-out (`CONTACT_OPT`) is held `family-dnc`, "A brother or sister is do not contact".

`audit/public/audit-view.js`: `tickAllKeys` (l.565) skips `x.row.judge`; the row stays tickable by hand; nothing is ever pre-ticked. 2b row: a small select when `options.length > 1`, tick off until one is picked. Help lines through the existing `withHelp`.
`audit/server.js`: `rowProblem` (contact) accepts `values` equal to the row's or to one option's; `sendsOf` and `dryRunReads` use the option with `values.parent`. The dry run compares the parent's state live, as now.

### Every place that reads the family word

| Place | Change? |
|---|---|
| `audit-plan.js` `parentState`, `parentRows`, `helpOf` | yes |
| `audit-plan.js` `familyMatches` (Church Member keep), `parentsOf` / `parentRule` (Tab 4), `namesBack`, alike `parents` list (l.867) | no |
| `interact-api.js:737-742` audit-person | no, passes the word through |
| `elvanto-write.js:657-662` family link | no, always writes `primary` |
| Youth intake and texting: `youth-gather.js`, `youth-plan.js:516`, `ys-intake.js:188` | no, they use family ids, never the word |
| New `kinOf` (finding 7) | "Other" counts as a possible child there, so it is checked. This tightens |

### Tests
`verify-audit-plan-match.js` (:120-124, :804-828), `verify-audit-plan-rules.js`, `drive-audit.js:1327-1347`: update, and add: Other alone, not in flow: offered, `judge`, not in Select all; Other Completed: 2a with date; Other in step 1: held "text not sent"; Primary + Other in flow: no 2b; Guardian: still held; Other is a listed youth: `no-parent`; cut list: `truncated`; no attendance: held, never 2c; two Others: no tick before a choice, a third id refused `not-a-contact-row`; Other joined the flow after the check: dry run says changed; DNC sibling: `family-dnc`; the scan log's `rels=` counts unchanged and no names.

---

## B3: search Elvanto for duplicate names (read only)

- `dupesOf` needs a form submission and is not exposed; reuse the console's `search` route (`searchPeople`), already in the audit's FORWARD whitelist, with the same cap of 5 hits.
- `audit/server.js` `runScan` (l.795-830): after the match-rate guard, and not when Only is set. Names = service-list `dup` entries plus `duplicate-name` Tab 3 rows not yet in `searches`; distinct; first 30.
```js
for (const name of dupNames.slice(0, 30)) dupSearches.set(key(name), await cachedSearch(name)); // gate.read('search', { q }), C.searches, 24 h
```
- Keep `dupSearches` apart until after the guard, so its size never enters the match rate. Then read `audit-person` for up to 5 exact-name, not archived hits each through `readProfiles`, and rebuild the plan.
- Result shows in the existing `alikeOf` / `alikeLines` (name, grade, gender, category, Open in Elvanto). Names past 30 keep "Elvanto: not searched".
- Never changes a match: `resolveName(dup)` returns unsure first, so the row gets no id, tick or save.
- A failed search: that name stays "not searched", the scan goes on. A lost sign-in stops the scan, as other reads do.

Tests: `verify-audit-plan-match.js:862`, `verify-audit-page.js:285`, `drive-audit.js:1357` (now shows hits); `verify-audit-server.js`: 31 names = 30 searches; second scan = 0; Only = 0; match-rate denominator unchanged; row still unsure, no id; one failure keeps the rest; no name in the log; no POST but `search`.

---

## B4: YS lists the parents 2b added

### What is there today
- C `ys-link.js` `flows()` pushes every not-started row of every step of the flows in `ysLink.flows`, with the parent's person id, name and due date. The Parent Consent step-1 rows are therefore already in `link_flows`, provided that flow is in `ysLink.flows`. Confirm the setting on the live console before building (not checked: live is off limits here).
- With New youth & consent On no screen shows such a parent usefully: Flow steps shows the row read-only (`_lkHubOwned`) with a button to the hub, and `_hubFamilies` takes only `consentStep` rows (New People step 0).
- `GET /link/hub` already returns these rows in `flows.rows`. No contract change, no new route.

### Design: a display-only fold in the hub
Y `public/index.html`:
```js
// Parents on Parent Consent step 1 with no family in the lists (the audit's 2b adds them). Display only: the text goes from Elvanto.
function _hubLoneParents() {
  const h = _ik().hub || {}, f = _lkFirstStep('parent'), known = new Set();
  if (!f || !h.flows) return [];
  for (const [k, l] of Object.entries(h.lists || {})) if (k.startsWith('intake|')) for (const r of l.rows || []) if (r.parentId) known.add(r.parentId);
  return h.flows.filter((r) => r.flowId === f.flowId && r.stepId === f.stepId && r.personId && !r.dnc && !known.has(r.personId));
}
```
- `_hubBodyHtml`: after the "Left pending" fold, only in the All view: `Parents to text (N)`, one line per row: name, due date, "Open in Elvanto" (the profile link as built at l.16127-16135, `noopener`, only for an https base). Closed at first; no row when N = 0. `esc()` everything.
- Not counted in Needs action, not in Text all, not in auto-run.
- Do not open the step sheet from it: inside the hub `_lkHubOwned` is false, so the sheet would offer Complete, which sends the text with no night hold and no child DNC check.
- It leaves the list when step 1 is completed (the next flows push drops the row).

Why `parentId` and not `hasText`: a parent whose text was dropped because the child is do not contact has an intake row with no text step. By id that parent is known and stays off this list.

Limits:
- Rows stored before 0078 have no `parentId` until the date is pushed again (each push for the current dates, the weekly old-week refresh for the rest). Until then a family can show in both places. Nothing is sent from here, so no harm.
- A child who becomes do not contact after 2b is not known to YS for this list. B2's `family-dnc` hold covers the moment of adding. Whoever completes step 1 by hand in Elvanto must still look.
- `flows` is null when the Flows module is off: no fold.

Tests (`consent-hub.spa.test.ts`): lone step-1 parent: listed; parent with an intake row, any status, declined too: not listed; `dnc`: not listed; step-2 row, last year's flow, New People row: not listed; `flows: null`: no fold; name `<b>Sample</b>` escaped; no `onclick` to `_lkOpenStep` in the fold; Text all count unchanged. `spa-xss-guard` and `node scripts/check-spa-syntax.js`.

---

## For the coordinator
1. Finding 7's unreadable or archived sibling is a visible hold, not the silent drop the review suggested.
2. H6 (Parent Consent step 1 completed from YS at night while New youth & consent is Off) exists today and is left alone.
3. Docs: Y `docs/areas/consent-flows.md`, CLAUDE.md migrations line; C `docs/areas/eoy-audit.md`, `docs/areas/ys-link.md`, tip sheet 5.
