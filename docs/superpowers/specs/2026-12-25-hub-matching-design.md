# Design: Matching refresh, grade/gender save, drop home links, Needs you (items 1-4)

Read-only study; nothing built or run. Line numbers are from `hub-ys` 2f3ba0cd and the `hub-con` worktree. YS = C:\Users\ThomasPC\wt\hub-ys, CON = C:\Users\ThomasPC\wt\hub-con.
Build order: 4, 2 (YS only, no contract) -> contract + migration -> CON 1 + 3 -> YS 1 + 3. YS ships first.

## 0. Rev 36 contract (YS `src/core/link-contract.ts`)

```ts
export const LINK_REV = 36;
// ACTION_TYPES += 'rosterRefresh', 'profileSet'   PUSH_KINDS += 'rosterRows'   REASONS += 'value-differs'
rosterRefresh: z.object({ ref: Uuid, personIds: z.array(Uuid).min(1).max(25) }).strict(),
profileSet: z.object({ personId: Uuid, field: z.enum(['grade', 'gender']), value: z.string(), seen: z.string().min(1).max(40).nullable() }).strict()
  .refine((p) => (p.field === 'grade' ? /^([6-9]|1[0-2])$/ : /^(male|female)$/).test(p.value)),
// PUSH_SCHEMAS.rosterRows
z.object({ contractVersion, consoleId, takenAt, requestId: Uuid,   // same header fields as DoorSearchPush
  rows: z.array(RosterRow).max(25), gone: z.array(Uuid).max(25) }).strict()
```
If a consumer calls `.shape` on PAYLOAD_SCHEMAS entries, put the refine in the service instead.

- `seen`: null = the admin saw a blank; else the Elvanto label shown to them.
- `value-differs` is sent for `profileSet` only; `detail` = Elvanto's own label ("Year 8").
- MIN_CONSOLE_REV stays 12.
- Migration `0078` (the round's one file, shared with other lanes): drop + add `link_outbox_type_check`, current list + `'rosterRefresh','profileSet'`. Model 0064. Take the list from the newest migration that touches the constraint. Bump `LATEST_MIGRATION` in `src/core/schema-version.ts` to '0078'.
- `link-rules.ts` `dedupeKey` (~167): `rosterRefresh` -> `rr:${p.ref}`; `profileSet` -> `profileSet:${p.personId}:${p.field}`.
- Fixtures: `claim-response-rev36.json` (both types), `push-rosterRows.json`, a result with `value-differs`; manifest sha256; byte copy to CON `spike/fixtures/ys-link`.
- Bump every `toBe(35)`: link-contract, link.rev28, link-consent-snapshot, check-save-again.spa, new-person.controller, link.service (`appLinkRev`) tests; grep CON spikes for the same.

| Console | What happens |
|---|---|
| rev 35 or none | It never lists the two types. The server refuses to queue unless newest console `linkRev >= 36` and the capability is not off/absent. Refresh says "The church PC needs an update." Grade/gender of a YS student still saves in YS and says it wasn't sent. |
| rev 36, app rev 35 | CON `MIN_REV` = 36 for both types, so they are not offered. |
| rev 36, offline | The row waits as pending; swept `too-old` at 3 days like any row. |

## 1. Refresh from Elvanto

### CON `src/ys-link.js`
- `REV36_TYPES = new Set(['rosterRefresh','profileSet'])` + `MIN_REV` (123-124); `TYPES` (18) += `rosterRefresh`; REASONS += `value-differs`; `LINK_REV` 36 (737). No `module-gate.js` entry (none = always allowed). `src/health.js:16` push-kind regex += `rosterRows`.
- `runRow` (662): `if (row.type === 'rosterRefresh') return cap !== 'live' ? locked : ctx.rosterRefresh(row)`, beside doorSearch; add to `base` (1463).
- Lift the row building out of `BUILD.roster` with no behaviour change: `rosterRowOf(id, f)` -> row | null (not youth/yasplus/formKid, or no first name). It takes `ymdOf/catOf/pnOf/datesOf`, `gradeUnknown`, `kind` and the `rb.rows.push({...})` object. BUILD.roster calls it.

```js
const REFRESH_MAX_AGE = HOUR;
// shared by rosterRefresh and by profileSet's tail. Returns { rows, gone, bad }
async function freshRows(ids) {
  const rows = [], gone = []; let bad = 0;
  for (const id of ids) {
    consentChanged(id, true);            // drops cached facts, follows them from now on, roster + flows due
    let f;
    try { f = await personFacts(id, 0); } catch (e) {
      const err = e?.reply?.body?.error;
      if (!err || SESSION_WIDE.has(err)) throw e;
      if (err === 'archived') { seen.delete(id); facts.delete(id); gone.push(id); } else bad++;   // never push old or part facts
      continue;
    }
    const r = f.archived ? null : rosterRowOf(id, f) || leaderRowFor(id);   // the full build's leader rows stay
    if (r) rows.push(r); else if (f.archived || seededOnce) gone.push(id); else bad++;
    if (rb) { rb.rows = rb.rows.filter((x) => x.personId !== id); if (r && rb.ids.indexOf(id) < rb.i) rb.rows.push(r); }
  }
  return { rows, gone, bad };
}
async function rosterRefreshRow(t, row) {
  const ids = [...new Set((row.payload.personIds || []).map((x) => String(x).toLowerCase()))];
  if (!ids.length || ids.length > 25 || !ids.every(isId)) return refused(row, 'bad-answer');
  if (ms() + offset - Date.parse(row.createdAt) > REFRESH_MAX_AGE) return refused(row, 'too-old');
  if (inWindowNow && ids.length > TOPUP_READS) return <the lookupRow window retry: 'console-busy', until window end>;
  // api.priority + catch exactly as doorSearchRow; push/rosterRows {takenAt, requestId: row.id, rows, gone}
  // push only when rows or gone is not empty; push not applied -> refused 'unknown'
  if (bad) return refused(row, 'console-cannot-read');   // the readable ones are already pushed; never say Updated for all
  return { id: row.id, outcome: 'planned' };
}
```
Check while building:
- `consentChanged(id, true)` appends to `rb.ids`; the splice above must not leave a person in twice (the build re-reads an id at or after `rb.i`).
- `leaderRowFor(id)`: reuse `leaderHits`/`leaderRow`; no new Elvanto search.
- `gone` needs `seededOnce`: before the past list is seeded `formKids` is empty, so a youth known only by a form would wrongly read as gone.
- `planned` carries no `detail` in the contract (305), so a part-read refresh is a refusal, not a `planned`.
- takenAt is stamped before the first read.
- Consent comes from `personFacts` (profile + form overlay), so DNC goes with it. In the service window no form is read and the last known form flag is used; it can only tighten.
- Renew the lease between reads as other long rows do (25 profile reads can pass a lease).

### YS server
- `src/repositories/interfaces/link.repository.ts` + both implementations: `mergeRoster(rows: LinkRosterPushRow[], gone: string[]): Promise<number>`.
  - Supabase: lift the per-chunk upsert + category update out of `replaceMirror` (382) into `upsertRoster(tx, rows)` and call it from both. Same `link_mirror:roster` lock. Then `update link_roster set active = false where person_id in gone`. No other row is deactivated; `mirror_state` is untouched.
  - Do NOT reuse `addRoster`: on conflict it leaves consent, dates, dnc_since and category as they were.
  - `keepDates` is computed per push ("no dates at all keeps"). For a small push pass `anyDates = true` only when a row carries dates; a cleared date then waits for the next full roster.
- `sync.service.ts`, next to the doorSearch branch (386):

```ts
if (pk === 'rosterRows') {
  const req = parseBody(PUSH_SCHEMAS.rosterRows, body), row = await d.link.getAction(req.requestId), p = row?.payload as any;
  if (!row || !['rosterRefresh', 'profileSet'].includes(row.type) || row.status !== 'claimed' || row.leaseOwner !== req.consoleId) return { applied: false };
  const ok = new Set<string>(row.type === 'rosterRefresh' ? p.personIds : [p.personId]);
  if (![...req.rows.map((r) => r.personId), ...req.gone].every((x) => ok.has(x))) return { applied: false };
  const rows = <grade key missing -> stored grade; null over a stored 12 -> stored 12; DNC_LIFT_LIMIT hold, same helper as the full push>;
  await d.link.mergeRoster(rows, req.gone);
  await rematchRoster(d.link, d.students);     // autoMatch -> setMatches -> saveRosterFixes
  // then refuseDncWaiting, newPeople.rematch, settlePicks, in the full push's order
  return { applied: true, rows: rows.length };
}
```
  - Stored 12 kept: the next FULL push must still see 12 -> null, or its graduation step never runs for that person.
  - Create eligibility needs no work: `matchRows` (link.service 426) computes `create/noCreate/why/candidates` on every read.
  - DOB and parent name fixes stay with the full roster, which `consentChanged` has just made due.
- `link.service.ts`: `refreshRoster(actor, body)`, modelled on `recheckUnclear` (1800): `gate(actor,'admin')`, parse 1-25 ids, every id must be a roster row (else 400), capability + rev check (else `LinkUnavailable`), `insertAction` with `id === payload.ref`. Returns `{ id }`.
- In `enqueueChecked`, refuse `rosterRefresh` and `profileSet` ("admin route only") with recheck/unclearMark, BEFORE the `FEATURE_OF[it.type]!` line (734), which is undefined for them.
- Route: `POST /link/admin/roster/refresh`, registered BEFORE any `/link/admin/roster/:personId` (router.ts 309-313).
- Claim, all screens off: the keep-set at ~180 drops these types. Add `rosterRefresh` to it (Matching works with every screen off); leave `profileSet` out.
- Lease lost to another console makes the row `unclear`, and `listActions` (1261) lists every unclear type but recheck, so a dead refresh would ask "It's in Elvanto?". Filter `rosterRefresh` out when `f.status === 'unclear'` (the ids read must still return it). Same filter for the admin unclear count if it counts rows itself, and for the swept rows sent to the Error log.
- `error-log-text.ts` route labels: `rosterRefresh: 'Matching refresh'`, `profileSet: 'Grade or gender'`; TEXT for `value-differs` (tier later): "Elvanto already has a different {type}" / "Open Admin > Is it working? > no grade or gender and choose." SPA `_lkVerb` and `_lkEvents` get the same two labels.

### SPA `public/index.html`
- Matching row `lk-acts`: `Refresh` (class as its neighbours, `btn btn-secondary btn-sm`). Tab line: `Refresh all (n)`, n = the up-to-60 shown rows, sent as chunks of 25, one after another.
- State `LINK.adm.rf = { [personId]: { id, s, t } }`; `_lkAdmRefresh(ids)` posts, then polls `/link/actions?ids=` every 3 s (model `_pePoll`, 60 tries; stop if `LINK.adm` changed or signed out). Buttons for those people are disabled while waiting.
- On the end state: `await _lkAdmLoadRoster()`, `Cache.del('/students')`, `_lkStatusLoad()` (item 2's count), redraw.

| Server row | Text |
|---|---|
| pending, console online | Waiting for the church PC |
| pending, reason `console-busy` or `status.console.inWindow` | Waiting: the church PC is busy with the service |
| pending, console offline | Waiting: church PC offline since {_lkDayTime(lastSeenAt)} |
| claimed | Reading Elvanto |
| sent (YS stores `planned` as `sent`, reason `planned`) | Updated {time} ("No change" when the redrawn row is the same) |
| refused too-old | Not read in time. Refresh again. |
| refused console-cannot-read | One person: Couldn't be read from Elvanto. Try again. Several: Some couldn't be read. Refresh again. (reload the list here too) |
| unclear | Didn't finish. Refresh again. |
| POST LinkUnavailable | The church PC needs an update. |

After 3 minutes of polling the last "Waiting" text stays; reopening the page shows the normal list. A person who leaves the tab (paired, or gone) simply leaves it; the tab line then says "{n} updated, {k} paired".

## 3. Set grade and gender

### Where values meet (settled)
- `link_roster` mirrors Elvanto. Only console pushes write it; the admin's value never does.
- A roster push DOES overwrite `students.grade` (matched active row, Elvanto grade 6-12) and `students.gender` (Elvanto male/female, name and grade agree). A blank in Elvanto never clears YS. So Elvanto wins, and a value that isn't sent can later be replaced by Elvanto's.
- A Matching person without a YS student is only a roster row: nothing to save in YS. The value goes to Elvanto, comes back by `rosterRows`, and Create appears.

### Missing today in `src/elvanto-write.js` `setField`
`FIELDS.gender`; matching a gender option; any `seen` check (setField overwrites today); `grade`/`gender` in `sent-log.js` KEY_PART (62); a route (phone-edit allows only PHONE_FIELDS).

### CON
```js
const FIELDS = { ..., gender: 'member_gender' };
// args: seen: 'opt-text'
} else if (!mobile) {
  const same = a.field === 'gender' ? genderEq : gradeEq;            // youth-plan.js 220 / 182; genderEq must be exported
  const opts = ctl[0].options || [], hits = opts.filter((o) => o.value !== '' && same(o.text, a.value));
  if (hits.length !== 1) throw fail('elvanto-shape', `Elvanto's ${a.field} list has no single option for that, so nothing was sent. Change it in Elvanto.`);
  want = hits[0].value;
  const raw = String(pair[0][1]).trim(), now = raw === '' ? '' : ((opts.find((o) => o.value === raw) || {}).text || raw).trim();
  if (a.seen !== undefined && now && raw !== want && now !== a.seen && !same(now, a.seen))   // seen '' = the admin saw a blank
    throw Object.assign(fail('elvanto-shape', 'Elvanto holds a different value, so nothing was sent.'), { reason: 'value-differs', now: now.slice(0, 40) });
}
```
- `seen` left out = today's behaviour, so existing setField callers do not change. The new route ALWAYS passes it (`p.seen ?? ''`). `opt-text` accepts ''.
- `same(now, '')` is false for both, so a blank `seen` never matches a value.
- Gender options in fixtures: `''`, `M` Male, `F` Female; a capture shows `member_gender` of length 1. The live labels were not read. Anything but exactly one match sends nothing.
- Field not on the page (Elvanto hides fields by category): the existing `phone-field` throw fires; `writeOutcome` words it for profileSet as "Elvanto hides that field on this profile. Change it there."
- `interact-api.js`: route `profile-set`, a copy of phone-edit's body (1450-1460) with `PROFILE_FIELDS = new Set(['grade','gender'])` and `seen`; LOCAL ONLY; same key check, `exclusive`, busy under a run lock. Error reply (1570) += `...(err.now ? { now: err.now } : {})`. `now` is never logged.
- `run-settings.js` 1341 YS_WRITE_TYPES += `profileSet`. `sent-log.js` KEY_PART += `'grade'`, `'gender'`.
- `ys-link.js`: `keyFor` -> `setField:ys:<pid lower>:<field>:<row.id>`; `mapRow` branch beside phoneEdit (re-validate field and value); `writeOutcome`: `value-differs` -> `{ ...refused(row, 'value-differs'), detail: b.now }`; `ctx.touch` (714) for profileSet.
- `after()` (1343): for profileSet with outcome sent / already / unclear, or refused `value-differs`: `freshRows([pid])` -> `push/rosterRows` with `requestId: row.id`, BEFORE the result is queued (the row must still be claimed). A failed push never changes the result; the next full roster brings it.

### YS server
`POST /link/admin/profile` -> `link.service.ts setProfile(actor, body)`, admin only:
```ts
{ studentId?: string, personId?: Uuid, field, value, seen?: string | null }   // exactly one of studentId / personId
-> { ys: boolean, elvanto: 'queued' | 'notLinked' | 'off' | 'needsUpdate', id?: string }
```
1. Resolve: studentId -> the active roster row holding it (auto or manual); personId -> its roster row, and `studentId` if matched.
2. Grade in the ministry's range (`assertGradesInRange`), also when only a roster row exists.
3. YS student: `students.update(actor, id, { grade: Number(value) } | { gender: value })`. It already recomputes quad.
4. No link -> `notLinked`. liveLink off or every link screen off -> `off`. No console at rev 36 -> `needsUpdate`. Else insert `profileSet`, superseding a pending one with the same key, after settling an unclear one (the phoneEdit lines 1050-1054).
5. An open CLAIMED one -> 409 "Still sending the last change." (never report it as this value being saved).
6. personId without a student and not queueable -> 409 with the reason; nothing was saved.

- `MatchRow` += `gender`.
- An unclear profileSet stays in Saves to check in Elvanto like phoneEdit; add it to the settle list at 1087 only if unclearMark knows the type on the console.
- DNC: allowed. It contacts nobody, shows no number, and never touches consent.

### SPA
- `_ngPaint` (13241): on each row a select only for what is missing: grade from `_gradeList()`, gender Male/Female. Saves on change, no extra button. Status text on the same line.
- Store edits in `_aw.ngE[studentId]`; a saved row stays, with its status, until the sheet is reopened, so the list doesn't jump. After a save: `Cache.del('/students')`.
- `_lkAdmMatchHtml`: the same select(s) on `none` and `ambiguous` rows where `r.grade == null` or `!r.gender`, posting `personId`. Reword NOC: noGender "No gender in Elvanto. Set it here."; badData "No grade or name in Elvanto. Set the grade here, or use Match."
- One helper `_gsSet(key, who, field, value, seen)` posts, polls and paints both places.

| Result | Text |
|---|---|
| notLinked | Saved in YS. Not linked to Elvanto, so not sent. |
| off | Saved in YS. The Elvanto link is off, so not sent. |
| needsUpdate | Saved in YS. Not sent: the church PC needs an update. |
| pending / claimed | Saved in YS. Sending to Elvanto. (no YS student: "Sending to Elvanto.") |
| sent | Saved in YS and Elvanto. |
| value-differs | Elvanto has {detail}. [Replace with {value}] [Keep Elvanto's] |
| other refused | Saved in YS. Not saved in Elvanto: {detail} |
| unclear | Not sure it saved in Elvanto. Check it there. |

- Replace re-posts with `seen: detail`. If Elvanto changed again it refuses again with the new label.
- Keep: posts nothing. The `rosterRows` push already put a usable Elvanto value (6-12, male/female) into YS. If Elvanto's label isn't usable (say "Year 5"), YS keeps the admin's value.
- `gender` is `not null` in YS, so "No gender" is an empty string. `'other'` isn't listed as missing: leave it.

## 4. Drop home forms: open the form
Stored already: `bus_consent_forms.submission_id` (0044, not null), `BusConsentForm.submissionId`. No contract or migration change.
- `src/services/bus.service.ts` ~1573: `.map((f) => ({ name: ..., submittedAt: f.submittedAt, submissionId: f.submissionId }))` + its return type. The list is already oversight/admin only.
- `_unmPaint` (8820). URL as the console builds it (`elvanto-write.js:133`): `<base>/admin/forms/form_submission/?id=<submissionId>`.

```js
const base = String((((S.settings || {}).ministryConfig || {}).elvanto || {}).baseUrl || '').trim().replace(/\/+$/, '');
const txt = (u) => `${esc(u.name)} · ${esc(fmtDay(u.submittedAt))}`;
(u) => u.submissionId && /^https:\/\//i.test(base)
  ? `<a class="tn-row" href="${esc(base + '/admin/forms/form_submission/?id=' + encodeURIComponent(u.submissionId))}" target="_blank" rel="noopener">${txt(u)} ›</a>`
  : `<div class="tn-row">${txt(u)}</div>`
```
Check `.tn-row` on an `<a>`: it is `display:flex`, so only `color:inherit` may be needed.

## 2. Needs you: people to match
- `src/services/dnc.ts`: export the predicate `dncFullyOn` already uses, and use it in both places:
```ts
export const toMatch = (r: LinkRosterRow) => r.active && r.kind === 'student' && (r.match === 'none' || r.match === 'ambiguous');
```
- `link.service.ts status` (1181): for `actor.role === 'admin'` and liveLink on, return `matching: { none, ambiguous }` counted with `toMatch`. Read the roster for that admin even when every link screen is off, but keep `dncReady` conditional on `boss` as now.
- This equals the tabs: `matchRows` lists inactive rows only when they hold a student, and none/ambiguous rows hold none. `ignored` is not counted.
- `_awHtml` (13281), replacing the DNC line:
```js
const mt = m.st && m.st.matching, nm = mt ? mt.none + mt.ambiguous : 0;
if (nm) N.push(['warn', nm === 1 ? '1 person to match' : nm + ' people to match', a && a.dnc ? 'Do not contact not fully on' : '', `_lkGoMatch('${mt.none ? 'none' : 'ambiguous'}')`]);
else if (a && a.dnc) N.push(['warn', 'Do not contact not fully on', 'Finish Matching', "go('link-admin')"]);   // roster never pushed, or an old server
```
- `_lkGoMatch(f)`: `if (!LINK.adm) LINK.adm = _lkAdmFresh(); LINK.adm.mf = f; go('link-admin');` then scroll `#lk-adm-match` into view. `renderLinkAdmin` keeps an existing `LINK.adm`, so the tab survives.
- Call `_lkStatusLoad()` after Match, Not in YS, Create, Create all, Link all and Refresh, so the count is right on return.
- The Home line (`_attnLines`) keeps its DNC wording; no second line there.

## Tests (names: Sample, Dummyton, Codeman)
YS
- `link-contract.test.ts`: rev 36; 26 ids refused; profileSet grade '5', '13', 'male' and gender 'other' refused; `seen` missing refused; fixtures parse; manifest matches.
- `migration-0078.test.ts` (model 0064): the CHECK list equals ACTION_TYPES.
- `roster-refresh.test.ts` (model door-search): not admin 403; unknown id 400; rev 35 console refused; batch route refuses both types; push refused for an unclaimed row, another console's row, or an id not in the payload; merge leaves other rows active; `gone` turns inactive, consent kept; new DNC lands with dnc_since and refuses waiting contact rows; `unknown` never clears DNC; grade key missing keeps grade; null over 12 keeps 12 and the next full push still graduates; a new name pairs by itself; a new gender makes `create` true; a lease-lost refresh is not in the unclear list but its ids read returns it; claimed with every screen off.
- `link.repository.supabase.test.ts`: `mergeRoster` and `replaceMirror` give the same row for the same input.
- `profile-set.test.ts`: linked = student saved + row queued; unlinked = YS only; link off; rev 35; roster row only; grade out of range; second edit supersedes a pending one; 409 while claimed; settles an unclear one; `value-differs` then Replace carries `seen`; quad recomputed.
- `sync.service.test.ts`: rosterRows accepted for a claimed profileSet, its own person only.
- SPA: Refresh texts per row of the table; chunks 25/25/10 for 60; escaped names; `_ngPaint` shows only the missing select; Replace flow; `_unmPaint` link, no-id, http and blank base; `_awHtml` count 0/1/n, never both rows, old server without `matching`; status count equals the rows the tabs show for one mixed roster (ignored, inactive, leader, manual, auto).

CON (`spike/verify-*.js`, fakes only)
- `verify-ys-link-roster-refresh.js` (model door-search): 1 id; 25 ids; archived -> gone; not youth -> gone only once seeded; leader stays; unreadable one skipped, others pushed, result cannot-read; all unreadable -> no push, cannot-read; session down -> retry; older than 1 h -> too-old; window with 5 read, 6 retry; a build in progress ends with the new row once; an unfollowed person is in the next full roster; not offered to an app at rev 35.
- Roster build output is identical before and after lifting `rosterRowOf` (existing roster spikes stay green).
- `verify-profile-set.js` (model verify-phone-edit): blank -> set; same -> already, no POST; differs -> refused, no POST, `now` set; differs with matching `seen` -> one POST; differs again -> refused; no option / two options -> refused; field missing -> refused; confirm mismatch -> unclear; every other form pair resent unchanged; bad key refused; setField without `seen` unchanged; no value in logs.
- `verify-ys-link-contract.js`, `verify-ys-link-rollback.js`: rev 36, new types.

## Docs
YS: `docs/areas/link-contract-revs.md`, `docs/areas/elvanto-link.md`, `supabase/migrations/CLAUDE.md`, `CLAUDE.md` (~50). CON: `docs/areas/ys-link.md`, `CLAUDE.md` (LINK_REV).

## Not proven here
- Live labels of Elvanto's gender list (fixtures and captures only); the writer sends nothing if they don't match.
- Lease renewal inside one long row, and the points under "Check while building".
