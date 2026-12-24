# Design: no contact, list guard, re-heal, button for every card (items 6, 7; audit findings 1, 2, 3, 4, 5, 9)

Read at console e878e002, YS 2f3ba0cd. Design only: nothing was run or changed. C = `wt\hub-con`, Y = `wt\hub-ys`. Line numbers are from those commits.

## 0. Rev table

| Part | Needs rev 36 | With a rev-35 console |
|---|---|---|
| A. Consent rows: refusal, category, off the flow (C plan) | no | Old behaviour until the console updates. The new rows fit today's contract, so YS needs no change |
| B. One-tap "Take off New People" with the Visitors move | **yes** (`removeFromFlowStep.visitor`) | YS does not set the field or show the button. The card says "Do not contact" and More > Remove from New People works (removal only, no category move) |
| C. List guard (finding 1) | no (console only) | - |
| D. Empty push refused (finding 2) | YS half no; `listsOk` is an optional key sent at 36 | No `listsOk`: an empty push never clears a past week with unfinished rows |
| E. Daily re-heal of empty weeks | no | Works (existing refresh hint) |
| F. Flows cut or halved (finding 4), G. flag lift (5), H. old forms (9), I. card fallback (7) | no | Work on whichever side has shipped |

`ConsentPush` / `IntakePush` / `intakeEnvelope` are not `.strict()`, so an older app strips `listsOk`. The `removeFromFlowStep` payload IS strict, but only YS writes it. An older console ignores the extra field, so YS must gate it.

## A. No contact always comes off step 0 (C)

**Order: refusal on the profile -> category -> off the flow.** The step-0 row is what keeps the person planned.
- Approve or copy fails or is unclear: the chain stops, they stay on step 0, still listed.
- Category fails: the refusal is saved, still on step 0, the row stays Ready with [category, remove].
- Remove fails: only the remove is left.
- Remove first would make `removed` read Done and lose the category move, or lose an unrecorded refusal.

Every writer reads first (`already`), so a second run sends nothing. Do-not-contact flags are not touched. `approve` already re-reads the profile and is Unclear if the consent fields differ from the form (`elvanto-write.js:318-331`), so it proves the refusal.

### `src/youth-category.js`
Export `NEW_PEOPLE` (exists, L23).

### `src/youth-plan.js` `planConsent` (L952)
After `const R = s.row`:
```js
const cat = (s.facts && s.facts.category) || '';
// refusal proved first, then category, then off step 0: the step-0 row is what keeps a half-done row listed
const off = () => [
  ...(NEW_PEOPLE.test(cat) ? [step('category', 'student', 'Set student to Visitors', { person: s.personId, target: 'ysVisitor', expect: cat }, 'todo')] : []),
  R && !R.done ? rmStep(R, s.personId) : step('removeFromStep', 'student', 'Remove from step 0', {}, 'done')];
```
`ysVisitor` is an existing target with an allowed sent-log key part. `advance` and act's `endsWith(':' + mark)` do not match it, so no Inactive-choice mark moves. `R.done` now gives a done remove; today it plans a remove the writer refuses.

1. **Late no form**: `useLate = (ok(id) || dueLate || (!!lf && !!lf.ymd && noContact(lf))) && late.has(id) && !!lf`.
2. **Several forms, newest says no** (newest wins is the existing rule, debug.md:492). After `subs` is set:
```js
if (subs.length > 1 && subs.every((x) => !x.onFile && x.ymd && x.anchors !== false)) {
  const top = subs.reduce((a, b) => (b.ymd > a.ymd ? b : a));
  if (noContact(top) && subs.every((x) => x === top || x.ymd < top.ymd || noContact(x))) subs = [top];
}
```
   A newer yes, a same-day yes, or an undated or unreadable form stays "Two consent forms" (a person decides).
3. **Refusing form ready to act on**, after `clash`:
```js
const no1 = subs.length === 1 && noContact(subs[0]) && subs[0].anchors !== false && !clash && !undated.has(s.personId) && (!late.has(s.personId) || useLate);
```
4. **`dflt`** must be false when `no1`. Its hold and its "Inactive: parent in the flow" done row would hide a refusal. Make `dflt`/`choice` `let` and set them after `no1`, before anything reads `choice` (`held`, `settled`).
5. **New branch directly after the `blockHold` branch, before `removed`**. It must beat `waiting`, both "Moved on" branches and the 9:00 wait, which can drop the person with the refusal unrecorded:
```js
else if (R && no1) {
  if (cat && held(cat)) reason = INACTIVE_HOLD;            // fields hidden: the three buttons
  else {
    outcome = 'No contact';
    const approved = subs[0].status === 'approved' && subs[0].personId === s.personId;
    const rec = viaLink ? copy
      : approved && s.facts.consentOnPage && !refuses       // approved, but the profile does not show it
        ? step('consentFix', 'student', COPY_FORM, { person: s.personId, submission: subs[0].id }, 'todo')
        : step('approve', 'consent', 'Approve the consent form', approveArgs(subs[0]), approved ? 'done' : 'todo');
    steps = [rec, ...off()];
  }
}
```
   Then drop the `no ? ... :` arms in the later `subs.length` branch, which this makes unreachable (check `olderNo` first: C6 tests).
6. **`removed`** (already off step 0): last step becomes `...off()`, so someone removed by hand and still New People gets the Visitors move, and is otherwise Done as today.
7. **PROFILE_NO branch** (L1067) becomes `outcome = 'No contact'; steps = off();`. Move it above `beforeNine` (it is) and leave the `held` exclusion. Keep the `PROFILE_NO` constant only if something else uses it (it is used nowhere else in `src`, `audit`, `gui` or YS; tests only).
8. **`!R && refuses && !subs.length && !clash`**, before the "Not found in consent step" line: `outcome = 'No contact'; steps = off();`. That hold offers Add to step 0, which is wrong here.

**Inactive with hidden fields**: one tap stays needed. Do not auto-pick `keepInactive`: its reason snapshot is taken by `consentChoice` before the mark (`ys-intake.js:391`), so a planned default would lose the reason. Leave inactive but update then runs Visitors, approve, remove, back to Inactive, restore (5 steps, limit 6) and keeps the category. Church Member and Inactive showing its fields: no category step.

**Declined rows** stay the operator's. The Decline sheet already has its "take off step 0" tick.

**Already past step 0** (`R.done`, now on New People step 1): out of scope, step 0 only. The Flows screen removes them.

### `src/ys-intake.js` `buildPush` (L114)
Early filter: add `|| r.outcome === 'No contact'`. Without it a PROFILE_NO person in an early week is dropped from the push. If an early week has no consent form at all, `interact-api.js:575` returns no rows; part B covers that person.

`autoKeys` (`ys-link.js:207`) allows up to 4 plain consent steps, so [approve, category, remove] auto-saves when that setting is on, and YS Save all and Auto-record take it too (`hub-pick` has no do-not-contact filter on `consent`). No YS change.

### Tests: `spike/verify-youth-plan.js`, `verify-consent-on-file.js`, `verify-ys-intake.js`
| Case | Expect |
|---|---|
| New People, pending no form | [approve, category ysVisitor, remove] in that order, ready |
| Same, Church Member / Visitors / Inactive showing fields | [approve, remove] |
| Unknown or blank category | [approve, remove], no category |
| Profile refuses, no form | 'No contact', [category?, remove]. **Five existing PROFILE_NO tests change on purpose** (verify-consent-on-file 150-160, 347, 415, 461; verify-youth-plan 797) |
| Early week, both of the above | row present in `buildPush(..., true)` |
| Late no form | used, not "Late consent form". Late yes: held as today |
| Two forms, newest no / newest yes / same day / undated | used / held / held / held |
| Unarchived student in Visitors, pending no form | approve planned, never "Moved on" |
| Approved form, readable profile not refusing | consentFix first, never remove alone |
| Older no beside a yes on the profile | still held (C6) |
| Inactive, hidden fields, no form, with and without a parent in the flow | INACTIVE_HOLD, never done |
| `R.done` | remove is done, row done |
| Off step 0 already, still New People / Visitors | one category step / done |
| Refuses, not on step 0, no form | 'No contact', never "Not found in consent step" |
| Category refused (`category-moved`) mid-chain | remove not sent, next plan [category, remove] |
| Re-run after all landed | nothing sent |

Not verified by running: that the YS save chain treats a category step that vanishes from the next plan as finished. The `visitor` choice move behaves that way today; the mid-chain test above must cover it.

## B. On step 0, do not contact, no consent row (the 2 people)

Existing type `removeFromFlowStep`, one new server-set field.

**Y `src/core/link-contract.ts:193`**: add `visitor: z.literal(true).optional()`. LINK_REV 36.

**Y `src/services/link.service.ts`**
- Flow branch, after the busy-row check:
```ts
if (it.type === 'removeFromFlowStep') { // server-set, never taken from the phone (as notReceived)
  delete (p as { visitor?: true }).visitor;
  const people = peopleFlowOf(await c.flows(), clock(), c.time.timeZone, peoplePrefix(c.settings));
  if (row.personId && isConsentStep(row, people) && isDnc(shownConsent(row, new Map(roster.map((x) => [x.personId, x]))))
    && (newest(await c.consoles())?.linkRev ?? 1) >= 36) (p as { visitor?: true }).visitor = true;
}
```
- `replay`'s `sent()` (L712) strips `notReceived` for completeStep only: also strip `visitor` for removeFromFlowStep, or a retried tap reads as a reused id.
- This also makes the existing More > Remove do the move for these people.
- `link-rules.ts:160` dedupe key `rm:<rowId>` is unchanged.

**C `src/ys-link.js`**
- Builder L584: when `p.visitor === true`, read the row's own person (`get(api,'row',{row})`), refuse `person-unknown` if it is not `p.personId`, and send `person` and `visitor: true` in the body.
- `noteLeft` L679: add `|| (row.type === 'removeFromFlowStep' && !!ls && /^category:/.test(ls.key))`. Otherwise a crash after the category step answers "sent" with the person still on the flow.
- `LINK_REV = 36`.

**C `src/interact-api.js` `flow-remove` (L1362)**: `person = note || b.visitor === true ? uuid(...) : null`. Inside `exclusive`, before the remove (also when `gone`):
```js
if (b.visitor === true) {
  const f = await reader.facts(person).catch((e) => { throw completeMod.mark(e, false); });
  if (!(f.consentOnPage && f.noContact)) throw Object.assign(bad("Elvanto's profile doesn't say no contact yet. Approve their consent form first."), { reason: 'needs-you' });
  if (NEW_PEOPLE.test(f.category || '')) {
    const m = await writer.run('category', { person, target: 'ysVisitor', expect: f.category }, { key: `category:ys:${person}:ysVisitor`, role: 'ys' });
    if (m.status !== 200) return m;                       // the removal is not sent
  }
}
```
`refused()` replaces the sentence with the stock "The family needs a look first." So add to `writeOutcome`, before the general `bad-input` line: `if (row.type === 'removeFromFlowStep' && e === 'bad-input' && b.reason === 'needs-you') return { ...refused(row, 'needs-you'), detail: "Elvanto's profile doesn't say no contact yet. Approve their consent form first." };` An unclear category line plus Check again is safe: the re-check sees the row still in the step, answers not landed, and the next tap reads the category first.

An Inactive person with hidden fields is refused here. Their route is the consent row's three buttons, or removal in Elvanto.

**Y `public/index.html` `_hubNext` (L17403)**, before the `decided` line:
```js
const r36 = ((_ik().head || {}).consoleLinkRev || 0) >= 36;
if (c.flow && ['contact', 'all'].includes(c.flow.consent) && r36 && _lkCanRemove(c.flow) && !(cr && cr.status !== 'done')) return ['off', 'Take off New People'];
```
- `_hubFlowCard`: the button and one confirm, "Take {name} off New People? Moves them to Visitors in Elvanto if they are New People. They stay do not contact." Reuse the `_hubDeclAlsoGo` post (note null, leaderId null).
- Test `consent`, not `dnc`: `dnc` also counts YS's own name list, which Elvanto does not know about.
- Only `admin` sees do-not-contact rows (`dncHide`), so oversight never gets this button.
- `_hubNext` is also read by tests with no `_ik().head`: guard as written.

Tests: link.rev6 (visitor set / phone-sent visitor dropped / rev 35 not set / replay ok), link-contract, consent-hub.spa (36 shows, 35 does not, name-only DNC does not), C `verify-ys-link-rev6.js` (category then remove; not refusing -> nothing sent; category fails -> no remove; crash after category -> runs again; already gone but still New People -> category only).

## C. One guard for all three form lists (finding 1)

**`src/consent-list.js`**. Keep `form`, `n`, `short`, `flags` at the top for the consent form. Add `lists: { child: { form, n, at, short? }, parent: {...} }` and a top-level `at`. An old version reads its own keys and keeps the rest (`save({ ...c })`). A missing entry takes the first list as it is, as today.
```js
const slot = (c, kind) => (kind === 'consent' ? c : (c.lists || {})[kind] || {});
const put = (c, kind, v) => save(kind === 'consent' ? { ...c, ...v } : { ...c, lists: { ...c.lists, [kind]: { ...slot(c, kind), ...v } } });
function check(form, found, kind = 'consent') { /* today's body on slot/put; at = Date.now() when the form is new or had no n */ }
function short()   // the first refused list: { kind, n, last } or null
function accept()  // every refused list
function proven(kinds) // every kind has n, no short, and (no at, or at over 24 h ago)
```
The refusal text names the form: child "student form", parent "parent form", consent "parent consent form".

**`src/youth-gather.js`**. Replace `consentRows`' body with one reader and keep the export:
```js
async function listOf(reader, kind, site, opts) {
  const form = await formId(reader, kind, site), rows = await reader.listSubmissions(form, 'all', opts);
  require('./consent-list').check(form, rows.found, kind);
  return rows;
}
const consentRows = (reader, site, opts) => listOf(reader, 'consent', site, opts);
```
Use it at L370, 433, 527, 640, 666, and in `interact-api.js:827`. `rows.found` is Elvanto's whole count even with `since`, so a quiet week is not "short".

Leave alone: `interact-api.js:636` (raw viewer), 841 (bus form, own cursor), 1505 (Check names, one page). No caller exists in `audit/`, `friday-check/`, `gui/` or `scripts/`.

Wording only: `readiness.js:1013`, `health.js` "Consent forms", `handover.js:45`.

A refused list throws, so the push is not sent and YS keeps its copy.

Limits kept: a drop under 3 forms or under a fifth passes; a first count taken while a filter is on is wrong until the filter goes.

Tests, `verify-consent-list-short.js`: child 25 -> 2 refused in intake, consent, consentLists, otherList, weeks and youth-form-dates; parent the same; one short list does not block another; today's file still works; the file with `lists` survives old `save({ ...c })`; `accept()` takes all; a changed form id starts again; fake readers without `found` are not checked.

## D. An empty push does not wipe a week (finding 2)

**Y `link-contract.ts` `intakeEnvelope`**: `listsOk: z.literal(true).optional()`.

**C `pushIntakeBody`**, where `body` is built: `...(!b.rows.length && CL.proven(mode === 'intake' ? ['child', 'parent'] : ['child', 'consent']) ? { listsOk: true } : {})`. Any refused list has already thrown by this point. The 24 h rule stops a first count taken under a filter from proving its own emptiness.

**Y `replace(mode, meta, rows, opts)`**, both repositories, inside the lock, before the delete. New option `keepOpen`:
```ts
if (opts.keepOpen && !rows.length) {
  const [o] = await tx`select count(*)::int as n from link_intake_rows where mode = ${mode} and date = ${m.date} and status <> 'done' and not declined`;
  if (o!.n) return { applied: false, rows: 0, kept: o!.n };
}
```
**Y `link-intake.service.ts` `push`**: `keepOpen: !req.listsOk && !early`, where `early` = consent and now before that date's cut-off (`instantOf(date, consentCutoff, timeZone)`). On `kept`, record `push-empty-week` (count = kept) with a line in `error-log-text.ts`: "The console sent an empty week, so the app kept the one it had. / Clear any filter on the student and parent forms in Elvanto." Add it to `baseline-nav.json`.

**C, same function, after the push**: today `applied: false` is handled as landed, so 0 is recorded and the old-week entry is forgotten. Add `if (r.json.applied !== true && !body.rows.length) { log(...); return true; }` before `lastPlan[k] = ...`. (Safe with an older app.)

**An honestly empty week still clears:**
1. Rows finished: they are done, not unfinished, so the empty push applies.
2. One or two forms deleted: the guard passes, `listsOk` is sent, the week clears.
3. Many forms deleted: the guard refuses, someone presses Check names, `accept()` takes the new count, `listsOk` is sent, the week clears.
4. An early week is exempt.
5. Rev-35 console: Decline the rows, or they go at 56 days.

Kept rows keep their old `takenAt`, so they show as over 2 hours old and Save stays off until a real read lands.

Not covered by the empty rule: a week cut from 28 rows to 3. Part C stops that at the source.

Tests, both repositories and link-intake.test: unfinished + empty -> kept, logged, `takenAt` unchanged; with listsOk -> cleared; all done -> cleared; all declined -> cleared; early -> cleared; non-empty push unchanged. C: a refused empty push does not call `OW.record`; listsOk absent under 24 h, or when any list is short.

## E. Re-heal emptied weeks, now and later

**Y `link-intake.service.ts` `hint()`**, before `refresh` is worked out:
```ts
const DAY = 86_400_000, last = (x: IntakeDateRow) => Math.max(Date.parse(x.takenAt ?? '') || 0, Date.parse(x.refreshAskedAt ?? '') || 0);
const empty = inWindow ? undefined : dates.find((x) => (mode === 'on' || x.mode === 'consent') && !!x.takenAt && x.rowCount === 0
  && x.date >= addDays(today, -INTAKE_KEEP_DAYS) && cutPassed(x) && t.getTime() - last(x) >= DAY);
if (empty) await d.intake.askRefresh(empty.mode, empty.date); // one a claim; goes out with the next claim's hint
```
- The console answers a refresh with a whole read (`pushIntake whole: true`), so it skips the "old-week kept (no last push)" branch. That branch and `old-weeks.js` stay: they protect weeks that have rows.
- At most one ask per date per day, and only weeks with 0 rows. Weeks in the push window are re-sent often, so their `takenAt` is never a day old.
- "Once after the update" needs no flag: the emptied week is already over a day old at the first claim.
- **Deadline: 4 Dec is healed only if YS ships by 1 Jan 2027.** Purge then deletes a date with no rows. After that: nothing lists it.
- `rowCount` is the last push's size, not a live count. A week whose done rows were purged is past 28 days and out of range.
- An honestly empty holiday week costs one short read a day.

**SPA `_hubAsked` (L17549)**: also treat as open a `consent|` list with no rows whose cut-off has passed (`Date.now() >= _siteInstant(day(k), _consentCutoff())`), so Refresh asks for it.

Tests: empty past week asked once, not again within 24 h, again after; week with rows never; early week never; in the service window never; intake mode off asks consent only; hub-refresh.spa for `_hubAsked`.

## F. "Not received" after an emptied week (finding 3)

C, D and E remove the cause. **Y `hub-pick.ts:152` `readSince`**: `return l ? l.rows.length > 0 && !!l.takenAt && ... : ...`. Those people drop to `left` (one at a time), out of Mark all and Auto-record. Test in hub-pick.test: list with no rows -> `left`.

## G. Flow list cut or halved (finding 4)

**C `ys-link.js:1941`**:
```js
const L = await get(api, 'people', { flow: flowId, step: stp.id, view: 'notstarted' });
if (L.truncated) throw Object.assign(new Error('ys-link flows cut'), { reply: {} }); // YS keeps its last list
for (const p of L.people || []) {
```
It takes the same path as the existing 'ys-link flows' error just above. A step always over the page cap would stop flow pushes, so the log line must show it.

**Y `sync.service.ts`**, before `replaceMirror`, for `flows`:
```ts
const st = (await d.link.mirrorState()).find((m) => m.kind === 'flows');
if (st && st.rowCount >= SHRINK_MIN_ACTIVE && rows.length < st.rowCount / 2 && now().getTime() - Date.parse(st.takenAt) < 86_400_000) { await flag('push-flows-shrink', pk); return { applied: false }; }
```
The 24 h limit is the way out for a real drop (new year's flow, a flow taken off the list): a refusal leaves `takenAt` alone, so the smaller list is taken a day later. A filter left on longer than a day still gets through. Exempt a push of 0 rows with no `steps` (`flowsHeld`: the console's flow list was emptied on purpose). Text for the code: "The console sent a flow list under half the current size, so it was refused for a day."

Tests, sync.guard.test: 40 -> 15 refused, assignments kept; after 24 h applied; 40 -> 25 applied; 10 -> 2 applied; deliberate empty applied. C: truncated step -> no flows push.

## H. Absence never clears a do-not-contact flag (finding 5)

**C `consent-list.js`**: add `subs: { personId: submissionId }` beside `flags`. `setFlag(id, flag, sub)` stores or deletes both; its early return must also compare `sub`. Old versions keep the key and ignore it.

**C `ys-link.js` `withForm` (L1657)**:
```js
if (!sub) { // gone from the list proves nothing; the flag goes only when its own form is there and names someone else now
  const was = consentList.flagSub(id) || unlinked;
  if (!L.truncated && was && (L.submissions || []).some((x) => x.id === was)) setFlag(id, null);
  return tighten(f, formFlag.get(id));
}
```
L1661 passes `sub.id`. `withForm(id, f, unlinked)`: `linkRow` (L1693) passes `p.subId` for the people in `prev`, so an unlink still clears a flag saved before this change. The in-window `setFlag` at L1697 passes `p.subId`.

Effect to know: if the refusing form is deleted in Elvanto, the person stays do not contact until a newer form is read. That is the rule asked for. Finding 8 (a newer Pending yes lifts it) is unchanged.

Tests, verify-consent-list-short / verify-ys-link: form hidden (1 of 126) -> flag stays, also after a restart; form moved to another person -> clears; unlinked -> clears; newer yes -> clears as today; old flags with no `subs` stay.

## I. Old Pending forms in every week view (finding 9)

**Y `_hubBodyHtml` (L17842)**: `const old63 = (f) => !!f && !!f.submitted && f.submitted < _hubAddDays(today, -63);` and the `unl` filter becomes `(inWk(f && f.submitted) || old63(f)) && _ikClNeeds(f)`. The count `n` follows. `lat` (Left pending) and the bulk buttons do not change. Test in hub-week-filter.spa: a 70-day form shows under Current, Last and All and is counted; a 30-day one only under All; declined or Left pending is not shown.

## J. Every card shows an action or a reason (SPA)

**1. Consent already ok, no consent row.** `consentWait` (link.service.ts:327) also returns `consentDone: verdict === 'done'`; add it to `FlowView` (L171) and the two literals (L583 and the flows map). The server already takes this Complete (`consentStepAllowed` -> 'done').
`_hubNext`, last line: for stage `consent` or `decided`, no open consent row, `c.flow && c.flow.consentDone && !c.flow.dnc && _lkCanComplete(c.flow)` -> `['mark', 'Complete step 0']`. `_hubFlowCard` prints `c.next[1]` on the button in place of the fixed "Mark consent", with the line "Consent is on the profile. Completes step 0."

`_lkCanComplete` works here: `_lkHubOwned` is false on the hub page, and `_lkStepBlock` lets `consent === 'ok'` through.

**2. Fallback line**, on `_hubFamRow` when `!c.reasons.length && !c.next`, and as the last arm of `_hubFlowCard`. Grey, one line, escaped:
```js
function _hubWhy(c) {
  const f = c.flow, cr = c.consent && c.consent.row, fri = _hubFriday(c);
  if (c.stage === 'done') return f ? 'Done. Still on step 0 in the last list.' : '';
  if (f && (f.openAction || f.hold === 'updating')) return 'Waiting for the console.';
  if (f && f.hold === 'withAdmin') return 'With the admin, under Needs admin.';
  if (f && f.dnc) return 'Do not contact.';
  if (c.stage === 'consent') return fri ? 'Waiting for the consent reply until ' + _lkDay(fri) + '.' : 'No date to count the consent week from.';
  if (!cr && !Array.isArray((_ik().hub || {}).flows)) return 'The flow list has not loaded. Tap Refresh.';
  if (!cr && !c.personId) return 'No Elvanto profile linked yet.';
  if (!cr) return 'Not in the consent list for ' + (fri ? _lkDay(fri) : 'any week') + '. Tap Refresh.';
  return 'Nothing to do yet. Tap Refresh.';
}
```
**Stage x status today with neither**
| Stage | Case | After |
|---|---|---|
| form | always has a reason | - |
| elvanto | ready row | action |
| elvanto | text already sent, not yet re-pushed | "Waiting for the console." |
| elvanto | do not contact, text blocked | finding 6's lane |
| consent | flow row only, or intake done, before the cut-off | "Waiting for the consent reply until ..." |
| consent | no due date and no text date | "No date to count ..." |
| consent / decided | consent ok, no row | **Complete step 0** |
| consent / decided | do not contact on step 0 | **Take off New People** (36), "Do not contact." (35) |
| decided | consent week empty, missing or not loaded | "Not in the consent list for ..." |
| decided | flows not loaded | "The flow list has not loaded ..." |
| decided | no person id | "No Elvanto profile linked yet." |
| any | flow row with an open action or hold | "Waiting for the console." / "With the admin ..." |
| decided | needs-you | already has its reason |
| done | step-0 row in an older flow list | "Done. Still on step 0 in the last list." |

The elvanto "text sent" row still has `next = ['text', ...]`; whoever builds finding 6 should make that `null` so this line shows.

Tests, consent-hub.spa: loop every stage over {no row, needs-you, ready, done} x {no flow, free, dnc, consentDone, openAction, updating, withAdmin} x {before, after cut-off} and require a next, a reason or a non-empty `_hubWhy` (done with no flow excepted). Names from the test set, one with `<` to prove escaping.

## Build order
1. C guard (C, H), then the plan (A). 2. Y: D, E, F, G, I, J. 3. Contract 36 on both sides (B, `listsOk`). No migration: nothing here uses 0078. YS ships first, by 1 Jan 2027 for the 4 Dec week.
