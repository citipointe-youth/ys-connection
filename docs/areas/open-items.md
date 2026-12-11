# Open items, pending operator decisions, known bugs

## Carried from the HOMESERVER cutover (2026-10-25)

(The Admin New Year wizard was replaced by the Start of year checklist, L6 T11; the door Search-Elvanto button was removed 2026-11-06.)

- Unlinked legacy students (no active roster row, about 201 on 30 Oct) never roll grade or graduate: the admin reviews them in Import > Not on the Elvanto roster and graduates them there (`offRoster` in `link-rules.ts`).
- Run `spike/e2e-ys-link.js` (ship.sh warned it was not run for LINK_REV 20).
- Console side: the weekly digest does not exclude graduated students yet (see the console CLAUDE.md).

## Leader alerts, Part F (2026-11-07, branch feat/bday-alerts; watch items from the spec)

- **Operator follow-up: `CRON_SECRET`.** The Vercel cron item is closed: `vercel.json` has a daily `crons` entry for `/sync/alerts` (23:00 UTC = 09:00 Brisbane, round 2026-12 L8 T23). It does nothing until Thomas sets a 32+ character `CRON_SECRET` in Vercel (before Ship B); until then `GET /sync/alerts` answers 503 `CRON_OFF` and the console's 15-min `POST /sync/alerts` is the only scheduler, so a console outage means no alerts that day and no silent-church-PC push.
- Both new modules ship Off, so Part F shows nothing. Phones send their "I am" pick on their next boot; give it a few days before turning a module on.
- Watch: `ALERT_PUSH_FAILED` in the YS error log (`CRON_OFF` is the intended state, so the adapter writes no row for it); console log counts at each quarter hour; one real quad phone with "I am" set.
- Rollback: turn the module off (instant, no ship). A YS rollback leaves the 0056 columns and `alert_sends` unused.

## Birthday alerts, Part B (2026-11-07; watch items)

- Ship order: YS first (`LINK_REV` 23, `dob`, the sweep), then the console (`birthIso`, roster `dob`). After the first roster push fills the DOBs (outside the 08:00-11:59 window), **turn the Birthday alerts module on**.
- Watch the console log counts at 08:00 and the YS error log for `push-dob-held` and `ALERT_PUSH_FAILED`. Test with a student whose DOB is today, connected to a leader whose phone has "I am" set.
- **Tom to confirm IA-1 (B13): Elvanto's date of birth wins over a stored YS one** (a blank Elvanto DOB never clears it). The alternative, fill-blanks-only, would keep a wrong YS DOB firing every year.

## Lifegroup report reminders, Part L (shipped 2026-11-18 with feat/lg-fast; module Off until the admin turns it on)

- **Watch a Mon-Thu evening** after turning it on: one lifegroup that met, no report filed, its leader's phone with "I am" and the Lifegroup reminders switch on; the push should arrive 2 h after the meeting time and not repeat. Also watch the console log counts (`unlinked`, `hidden`, `stale`) and `ALERT_PUSH_FAILED`. R9, R10, R11 are the spec's watch items for this run.
- **Spec watch items:** R9 a report typed straight into Elvanto after the last groups push can't be seen, so that leader may get a needless reminder (app-filed reports are seen at once). R10 leader mapping is by name: an Elvanto leader with no YS leader of the same name (or a different name, or two YS leaders with one folded name) gets no reminder; Flows admin shows who is linked, and the run's `unlinked` count shows the same. R11 a group with no weekday or no time gets none, and a one-off time change in Elvanto is not reflected.
- **Tom to confirm, spec rulings (independent answerer, 6-7 Nov):** IA-2 fortnightly and monthly groups get a weekly reminder (the leader files "did not meet" or ignores it; revisit with a recurrence field only if leaders complain). IA-3 a leader is any Elvanto position other than None (same as `leadsGroup`).
- **Tom to confirm, build judgement calls (two):**
  - **Refused and cancelled reports count as "not done".** The outbox has no `failed` status (the plan said "failed -> not done"), so the check treats `refused` and `cancelled` as not done and only pending, claimed, sent and unclear as done. A leader whose report was refused or cancelled is still reminded.
  - **A login without `link:use` counts as hidden.** The screen check also needs `link:use` (same rule as `link.service` `usable`), so a login that cannot open Lifegroups gets no push and is counted in the run's `hidden`.
- Smaller calls (no ruling needed): `thisWeek: 'unreadable'` skips the group whatever D is; a report sent from the app but not yet in the mirror does not stop the tap opening the form (the spec names `_lkWeekReport` only); the tap goes on to the form even if a kept draft opened first.
- Test gate state at the last full run: 4608 pass, 9 skipped, 2 fail (the known 0054 CRLF test, and an `id-check.privacy` 5 s timeout under load that passes alone).
- Rollback: turn the module off (instant, no ship).

## Lifegroup report faster, review leftovers (2026-11-18, feat/lg-fast)

- A student added in the form is ticked but NOT sent as an attendee until Elvanto has them (the console refuses a report with an unknown attendee); a toast says so, edit the report later.
- Edit mode starts from the current members only: an attendee who has since left the group is dropped (or the report hits `member-left`). Edit "Private?" starts unticked (notes are never read back).
- Home card loads `/link/lifegroups` (+ `/link/checkin` once) on Home visits (30 s throttle); trim the check-in read if Home feels slow.
- The 08:00 nudge for a Sunday meeting relies on the mirror (an Elvanto-typed report only shows after the next groups push, up to 6 h stale).
- Leaders see "Remove X from group?" (plain wording, `_lkSay`); admin/oversight see "... in Elvanto?".

## Open items

- **Auto run (2026-12-07), deferred:** (Q1) a Settings line "No admin phone gets the warning" (needs a push-subscription lookup); the run goes anyway. Parked review Minors: the run's stale check matches the picker's skip text ("over 2 hours old"); a row left `running`/`saved` after the setting is turned Off stays until pruned (30 days); the `stale-plan` push wording after a mid-batch kill; with Text off a `done` save answers the console's consentText prompt, so no text reminder goes. Watch after the first live Friday: the go push came at T-15, the run went at T, the Settings last-run line, and no 06:30 console consent prompt while auto-record is on.

- **L2 (round 2026-12), not built:** I-2 gap 8 (bus guests have no DNC contact state) and gap 9 (manual-match edge cases beyond IA-73/IA-77). Later console clean-up: once every console runs rev 29 and YS owns Declined, a console release may stop sending `declined: true`; that day a YS rollback to rev 28 stops being safe (`DEPLOY.md`), so do it only with that note updated.

**Ship A (W0, 5 Dec 2026)**
- R-3: live `/health` read `schema.current` null. `/health` now says `schema.why` (`timeout` / `empty` / SQLSTATE) and does not cache a null. After Ship A, read `why` once: `empty` means the read sees no rows (role or RLS): fix in W1 with a `security definer` read.
- HC-B6 closed: a down db is HTTP 503 `status: 'down'` (the console setup step reads it as database down).

**Operator decisions pending**
- Bus: Safeguarding sign-off with the youth director: the **female-leader rule** (girls auto-placed only in a car with ≥1 female leader; leaders with no gender count as not female; hand-placed girl only warned; Move/Undo don't enforce), gender soft, consent warning-only, and `as=` self-identification (now ruled and accepted by Thomas 8 Dec for every login, see security.md). Also: lone-adult cars, a leader on two cars not blocked server-side.
- `/security-review` (not yet run) for Bus. Confirm API-key restrictions + a billing budget alert in Google project `ys-bus`.
- Supabase: Pool Size raise still pending (operator) (≈30 is safe at max_connections 60).
- Simple logins flip for YS Brisbane (October rework step 5): confirm whether done.
- New person owner calls: "Check the forms list in Elvanto" wording for hosts without Elvanto (M7); a loaded settings file carrying `newYouthForms` to another location (M8); no server deadline before the student POST (M2).
- Prayers: a `leader`-created general prayer stays visible to everyone (no cohort to derive a boundary from).
- **Elvanto attach (finding, not implemented):** Elvanto's own attach is `submissions[0][person_id]` on POST `admin/forms/form_submission/?id=<sub>`.

**Known bugs / leaks**
- Junior-leader `endsAddress` (six-hat M7): closed on the `GET /bus/run` read since 2026-10-17 (Plan B F4; only the leader's own car), and on the drop-off and vehicle write routes by the Fable round (Y3-1, Y3-1b). Re-check `_busMapsLinks` if this area changes.
- OPEN: resolveLeader / iAm scope in link.service — addressed by Plan B F1 (2026-10-17, `scopedLeader`); keep the probe matrix green.

**Deferred technical (ids from the reviews, see docs/archive/history/HISTORY.md for the full text)**
- 2026-10-13 DEFER list: perf S6-S8, S10, S11, C6, C9; design S9, C3-C5, H3, H6, H7, H10, H12, H15; cleanup P7, P8, P12-P15; UI U15, U16, U18; real-DB V2 suite lacks `error_log`, intake tables and `link_flow_assign`.
- 2026-10-12 UX batch: CA CSV builder and SPA CA loop refuse grade 6; a lifegroupReport-only login gets the full door list (spec-allowed).
- 2026-10-12 October rework: near-simultaneous opposite flips (M2), quad may set any leader's filter (M3, by design), `enterPreview`/`exitPreview` don't reset BUS session fields (M11), source-regex SPA tests (M7/M8).
- New person deferred minors: colliding toasts, Youth Setup nav rebuild loses scroll, json-mode legacy boolean 404, `classifyPost` 201/202/204/408/429 = failed, weak Bus "New Person" regex test.
- Import: `#import-status` guard done 2026-10-02 (`_setImportStatus` null-safe); what emptied the history cache mid-flow: likely cause fixed (cold Home paint, Y1-1); close after one clean Friday import (docs/archive/history/HISTORY.md "OPEN — raise on the next update"; the console debug.md section U closes with it).

**Never visually verified by Claude** (owner checks on a real phone): Bus past-night map, Optimise route, iOS reload viewport fix, `ce7eaff`/`4c4a9e1`; real-phone 360 px grade chips (P1-22 / I1); Fable round G1 and G2 (owner phone check after the YS ship).

## 2026-11-19 (small-3, ysc-v179/v180)
- **Elvanto profile table (proposed, not built, needs Tom's yes):** a second table under Forms, same two columns (student profile, parent profile), same rows, "Differs" flags, "Not available (archived)" for archived profiles. The console already reads first/last/birthday/mobile/gender/grade/suburb (`reader.facts`, parents via the family ids); school is not read; archived = partial (`archivedFacts`). Needs a contract bump (the intake `Profile` is only id/name/archived), a console release (HOMESERVER via "home server 2") and a PII review.
- **Flow steps Complete / Mark not received** still use the server's `consentFriday` (flow row `textedOn`, which the console does not always send). Only New youth & consent uses the plan row's `textedOn` (v180). Aligning needs a server change.
- Stale git worktree entry `wt-consent-week` may remain in the console's `.git/worktrees` (OneDrive refused the delete); `git worktree prune` from a non-OneDrive shell.

## Admin handover round (8 Dec 2026, LINK_REV 32, SW `ysc-v204`, migration `0070`)
- **`CRON_SECRET` still unset (RB-?1, deferred).** The console's 15-min `POST /sync/alerts` is the only scheduler. When the church PC is down that call stops, so the 6 h silent-PC push needs the daily cron (503 `CRON_OFF` until the secret is set; an oversight login opening the app also triggers the silent check). Setting the secret is Thomas's, in Vercel.
- **Advanced > Setup texts rename (6 Dec follow-up), deferred.** Console copy and the one-pager still use the old name.
- **OT-1 outcome (late-text hold): option 2 was built, narrowed.** The console's automatic old-week refresh re-plans only rows whose sole hold is "Parent texted late (d/m/y)? Check in Elvanto" and that have a dated text, inside the 8-week window (`old-weeks.js` `WEEKS`); it never assumes an undated row. Admin-initiated whole re-plans (Refresh date, and a Decline or unclear mark on an old date after a console restart) still apply the 3 Dec no-dates rule (review M-7): a Complete row with no dated record counts as texted. A re-planned row reaches Elvanto only by a Save tap or the consentRecord prompt, never by the re-plan or by auto-record. Option 1 (leave it a human check) is what the hub says after the check has passed ("Check Elvanto. A late text can't be assumed from the app.").
- **Known limit (I-2): plans are never stored.** The console keeps its last pushed plan in memory only, so after a console restart held old weeks clear only when an admin taps Refresh date.
- **The health push can fire early.** A Friday run that fails at 21:10 raises `console-friday-failed` and its push before a 21:20 retry succeeds. The retry becomes the newest non-noop run, so the Error log row and the status panel clear themselves at the next sweep; the push stays on the phones. Expected, not a fault.
- **Elvanto refusal text (C9) is a guess until a live refusal.** `refusalDetail` looks for the classes `alert-danger`, `alert-error`, `error-message`; with no match the Unsent card keeps the reason word. First live refusal is the real test.
- **Console-side notes** (details in the console `debug.md` section BW): M-2 the `ysSent` text-date list is only refreshed by the link, so a plan built from the GUI can use an older list; M-4 the Friday-email fallback on a notes-only run whose render throws carries `SUCCEEDED_WITH_ISSUES`; M-5 friday-check `CFG-01` ("Consent cut-off differs between console and app") can now fire only on a fresh PC before its first claim reply, and its wording needs a decision.

## Bus simplify round 1 (8 Dec 2026, SW `ysc-v205`, no migration)
- **Round 2 deletes** (after the SW bump plus one Friday; design 7.2): remove the server routes and code nothing then calls: `POST /bus/run/generate`, `/bus/run/unassign-all`, `/bus/analysis*` (the view, not the map), Pin/Lock (`PATCH /bus/runs/:id/riders/:riderId`, `locked`), Try +N cars, `PATCH /bus/run/pool`, `/bus/leader-prefs/:leaderId`, trips on other days (`?date=` on own-car, stops, optimise, dropped), the own-car routes, `POST /bus/riders/:id/elsewhere`, the `coordinatorLeaderIds` config key (and its public `GET /settings` field), and the consent filing routes `consentPrefill` / `GET /bus/consent/prefill` and `POST /bus/consent-form` (Thomas dropped the leader-files-it-for-the-parent flow, 8 Dec). Never drop columns; logged trips stay readable in Past. `_busConsentStatusHtml` and the consent status code are live (last-checked line, auto check): do not delete them.
- **Charter off, hidden bus:** `GET /bus/run/cars`, the Board, `analysis`/`analysisMap` and Suggest leave a `kind:'bus'` vehicle out while the switch is off (gate fix I3). Prod at ship (8 Dec, count-only): 1 fleet bus on every recent run, 0 students ever seated on it, switch unset (= off), so hiding it moves nobody.
- **Gate leftovers (LATER, round 2):** thermo LATER items (`.superpowers` gate-thermo.md: `suggest()` greedy loop into `bus-plan.ts`, `bus.service.ts` now ~2400 lines, Board riders built then stripped, consent `details` built then deleted); ponytail net -16 (`_busCarWarns` duplicate rules, a field-reader closure written 3 times, `fillPlan` noHome arg twice); no test pins the `updateRider` undo-clear (I2), `bus.fill.test.ts` undo test swallows errors; `canCoordinate: true` still on `GET /bus/run` for v204 phones (drop with the round 2 deletes). Screenshot gate LATER: on the door address Change, the suggestion list covers Label and Cancel/Confirm until a pick (F2); the keyboard hint shows on touch phones and "Sign Out"/"Sign out" differ (F4); Signed in tonight rows shift columns (F5). Impeccable LATER: door "console offline" clipped by Undo (MUST if the console PC is offline on a Friday), ghost buttons read as captions and the Board has two "More" controls, Log a lift field spacing, Accounts rows without Preview shift columns, "All home" uses a Unicode tick, sticky bar wraps at 390 and bleeds 16 px from 600, a sticky "Nothing to undo" toast, the Move tray "Needs a car" row has no dot.
- **Words sweep (PM-8 follow-up):** about 85 uses of "rider", "People", "Avg riders" and "Past riders" remain on the kept screens (Past, Forms, Drop home settings, pending new people, the consent hub; `public/index.html` Bus module). The new screens say "student" and "leader" only (words test); the kept screens are untested. Sweep in round 2.
- **Suggest moves ceiling:** each car is used once, so a night with 3 cars gives at most 1 move (floor(cars / 2)); the setting "max moves" does not promise more.
- **Deploy check (done 8 Dec):** prod count-only check before ship found the one charter bus empty (see above); switch Charter bus on in Youth Setup > Modules only if the bus is wanted back.
- **Accepted, recorded in `security.md`:** `?as=` My car read (Q1), check in then read then undo (Q2), the check-in and Board-add address reads, and A1-M10 (a login can seat a student in its own car and read their mobile). A `checkin` account must be created by admin in Accounts before the first Friday.
- **First-Friday checks (owed after ship):** (1) an old ysc-v204 phone still works (Board data, Generate, move, lift prompt; expect misbehaving Students/Assign tabs, see `bus.md` Old routes); (2) a door login on a real phone (name step, check-in, Request drop home with address confirm, undo, midnight expiry the next day); (3) Fill empty seats and Suggest moves on a real night (counts match, Undo, Suggest with real Google, a night with few cars); (4) the "No log" display on a car after the run (22:00 onward, and clears once the car log is saved). Also a phone look at the Board at 360 px.
- **Known race, accepted:** two simultaneous carry-over adds into a car with one free seat can leave it at n+1 of n for a moment; the passive over-capacity warning covers it.

## Leaders Discipleship round (8 Dec 2026, SW `ysc-v206`, migration `0071`)
- **Phone look owed (Safari):** the two-line lifegroup header clamp (`.ic-lgh`, `-webkit-box`) on the Lifegroups tab; also the three tabs and the gift dropdown on a real phone.
- **Gift list owner:** Thomas supplied the final 20 gifts at the gate (5 LOVE, 5 WORD, 9 POWER, 1 OTHER). Keys are permanent; a change of the list is his call. There is no `retired` flag (ponytail gate): to drop a gift, keep its key out of `GIFTS`; stored picks with an unknown key print the raw key in the read view and are dropped from the matrix.
- **Leader null mark outcome:** a `null` ('-') in a leader's cell is read as not on the roll and skipped, not a miss (data check 8 Dec, D2/D5). Revisit only if a leader's real miss ever arrives as '-'.
- **Visitor count (count-only prod query, 8 Dec 2026):** 50 distinct leaders tagged "(leader)" in the 2026 group report; 2 appear in groups of both brackets (0 groups of unknown bracket). Visitors will show, rarely.
- **Accepted:** the Lifegroups window follows the service terms, so "Last term" is empty when the report starts this term and the newest group week can fall outside (`docs/areas/connection-audit-import.md`); the footer "weeks met" cannot count a week where no leader had a mark (`ponytail:` in `leader-lifegroups.ts`); `giftPicks` decrypts every check of the in-scope leaders, so add a side table written by `upsert` if it slows.
- **Leader grades from bracket-named groups (D8, 8 Dec):** a leader tagged only in a Junior/Senior-named group (no "Grade N"; 2 of 19 groups in 2026) now gets that bracket's grades from the import, as a "Grade N" group already gave its grade. Those leaders now also carry grades on other screens (leader pickers, quad logins).
- **Impeccable LATER (not done this round):** fold the "no answers yet" leaders into one expandable line and/or a sticky matrix header (S2); SVG lock instead of the emoji (N1); tabs styled apart from the group filter (N2); the ⚠ repeats the "missed last N" pill (N3); two-column ID Checks cards at >=1024 (N5); Gifts matrix uses only ~55% width at 1280 (N6).
- **Thermo LATER:** list/overview row code near-duplicate (S5, not a net deletion); the table lint waiver stays global (N7).
- **Not built (out of scope):** editing leader attendance in the app, a push or feed item for the missed-3 flag, any leader-facing view.
- **Rollback:** Vercel Instant Rollback; the `lifegroup_leader_attendance` table is left unused.

## 10 Dec 2026 fix round (ysc-v207, 0072 + 0073) — owed / later
- Thomas to rule: T20 turn on Setup `hideUnmarkedPhones` (leader/quad see phones of students with no consent mark yet while it is off); T21 Follow-up/Health/My students need only 1 visit today (he expected 2) — no code change until he rules.
- Thomas: Google Cloud Billing US$1/month budget alert (email only) and move Route Optimization to a paid account (backlog).
- Phone checks (Safari): Connect search box bottom edge (fix `.sbar input{overflow:visible}`, WebKit-only, unverified), Bus bottom bar at 360 px, Home tiles 20% shorter, follow-up row height.
- Console: its copy of `module-tree.json` still says "Bus" (label only; next console sync).
- LATER (gate-thermo, C:\dev\ys-fix-1210\gate-thermo.md): delete SPA-dead bus routes (generate, /bus/analysis, extra-cars); wire `routingUsage` only when Google is on; run the usage write alongside the POST; reuse the dnc gate in /link/flows; drop `_LEGACY_LABELS` once no stored old label remains.
- Later same day (10 Dec): Lifegroups tab rules changed twice by Thomas (whole quad + every group its leaders are in + grey rows for others; footers count everyone; T16 and I-1 withdrawn), ysc-v208; lag fixes ysc-v209. Parked by Thomas: the lag investigation (needs Vercel log access for team `citipointe-youth`; then judge cold starts and the 20-45 s wait before Try again). LATER from the diagnosis: Home repaints 2+ times after Back.

## Admin health round (10 Dec 2026, SW `ysc-v210`, no migration)
- OPEN question for Thomas: the console treats a YASPlus-only person as a leader, so they can show in Connect's "In Elvanto as a leader, not in YS" fold. Keep that rule, or drop YASPlus-only people? (A console change; not done this round.)
- Owed: phone looks at Is it working? (rows + sheets), Connect (M/F chips, sticky filters), Upcoming Birthdays.
- Later: the System check / Error log sheets on PC look slightly see-through in the headless shot (modal fade); check on a real PC.

## Consent fixes (11 Dec 2026, SW `ysc-v213`) — open points
- Form Declines (unmatched consent forms) have no durable table: the app keeps them from the outbox, which keeps answered rows 14 days; after that the console's own mark is the record. A table is the fix if 14 days proves too short.
- A Decline cannot stop a save the console already holds (`inFlight`); the console refuses a declined row (console lane).
- Known ceiling: a save or text leased just before a Decline, or a text leased just before 21:30, can still go out minutes later; the phone reports it as already being carried out.
- Known ceiling: when the console refuses a Decline (a consent row in keepInactive / keepMoved) the app reverts the flag, but saves it already cancelled stay cancelled and must be tapped again.

## Flow steps, lane C (11 Dec 2026, SW `ysc-v214`) — known ceilings
- An active leader literally named "Unassigned" would read as unassigned (the SPA and the console both use the word).
- The mid-way do-not-contact cancel runs at roster/flows pushes and at console claims, not the instant the flag changes; until then the waiting Complete is still waiting (the person is already hidden from non-admins).
- Undo after the console has claimed the Complete is too late: the toast says so and the row stays gone.
- The 3-day rule for non-flow types (`LINK_CUTOFF_DAYS`) has no new end-to-end test after the 14-day split; the unit and batch tests cover each side.
- Dismiss, the 14-day Needs admin look-back, the 8 s Undo and the 1,500-character counter are defaults taken without a ruling (spec open points 3-6); change them in one place each if Tom disagrees.
- Two active leaders with the same folded name: the row counts as unassigned for the filters, both get it under Only mine, line 2 shows the Elvanto name, and Home shows it to neither (accepted ceiling).
