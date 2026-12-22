# January round: design (YS Connection and Elvanto Sync Console)

22 Dec 2026. Covers both apps. Code checked at YS `feat/jan-round` be5b92ae (`wt\ys-jan`) and console `feat/jan-round`
44c8751f (`wt\con-jan`). Line numbers are hints from those commits; the function names are the reference.
Approved pictures: `C:\dev\review-2026-12-22\proto\ys` and `proto\console` (list in `proto\build2.py`). Prototype branches (`wt\ys-proto`,
`wt\con-proto`) are throwaway: copy looks and words from them, not code. Words in "double quotes" here are the exact on-screen words.

## 1. Why, goals, limits

**Goal:** the faults a leader or the admin would meet on the first youth nights of 2027 are gone, with the smallest change for each.

**Two go-lives**

| | YS | Console |
|---|---|---|
| **Part 1, live by Wed 20 Jan 2027** | sections 3 and 4 | section 5 |
| **Part 2, after the first youth night** | section 6 | section 7 |

The console has one real Friday run on part 1 (Fri 22 Jan) before the first youth night (assumed Fri 29 Jan). C16 must be live before the
first 2027 digest.

**Not in this round:** any "ask" or "hold" when a yes form meets a profile that says no (ruled: "Save the yes, as now", in both apps); the
Consents line for earlier weeks and its Home link (Y2, cut); the "Leaders Discipleship" button name (Y40, cut); Y1, C8 and the 21-22 Dec
consent fixes (already live); everything marked Later or Cut in `checked\six-hats.md`.

**No database migration. No link contract change:** YS `LINK_REV` stays 32, the console stays 33. The two apps can go live in either order.

**Rules for every builder** (verbatim): live Elvanto and the production database are read-only for Claude; no runner scripts (src/run.js,
run-digest.js, run-camp.js, run-messenger.js, run-missed.js) are ever required or run, `npm run sync` is a real live run; no personal data in
logs, commits, fixtures or tests (invented names only: Sample, Dummyton, Codeman); commit with explicit paths; never skip git hooks; no ship or
release without Tom's yes; blockouts Fri 17:30-20:00 and Sun 10:00-12:00; docs updated before a ship.

**Docs:** each item updates the area document that describes it (`docs/areas/` in both repos) in the same change.

**Screens:** the app's own components, compact, one line per row, no new helper sentences beyond the words here, no bigger buttons.

## 2. Approach

| Option | Why not / why |
|---|---|
| A. One release per app with everything | The label sweep (Y33) and the code removal (Y43) would land on the same night as the first youth night |
| B. One small release per item | About 40 ships; every YS ship is a full test run and a phone cache change |
| **C. Two releases per app: "must be right on the first night", then the rest** | **Picked.** Matches the approved board. Part 1 changes behaviour; part 2 holds the wide edits and removals |

Inside a release, work is grouped by the code it touches (section 8).

---

## 3. YS part 1: alerts, follow-up, access

### Y4. Old Elvanto lists show as a problem
**Now:** `linkService.status()` returns `mirrors[kind].takenAt` for roster, groups, services and flows, but nothing judges their age. Leaders can work
from a days-old list with no warning. (A refused Elvanto password shows up this way too.)
**Wanted**
- One pure function in `src/services/console-health.ts`, `staleLists(mirrors, modules, console, now)`, returns the kinds whose `takenAt` is over
  12 h old. Skip a kind when: `takenAt` is null; the console was not seen in the last hour (the offline line covers it); roster and groups never
  skip on modules; services is skipped unless `checkin`, `lifegroupReport` or `flows` is on; flows is skipped when `flows` is off **or its
  `rowCount` is 0** (the console rightly stops sending an empty flow list).
- `mirrorState()` already gives `rowCount`. Add `staleLists: [{ kind, takenAt }]` to `LinkStatus` (app API, not the console contract).
- New code `console-lists-stale` in `CONSOLE_HEALTH_CODES` and in the SPA mirror `EL_SETUP` (a test pins the two together). Judge it on its own:
  `consoleHealthFlags` returns early when the console sent no health report. `sweepStale` (`error-log.service.ts`) and `makeHealthKind`
  (`health-alert.ts`, wired in `container.ts`) need `mirrorState` and the module settings added to their deps. Once-key
  `lists:<lastSeen of its Error log row>` (when the streak began), sent once that row is 1 h old, so one streak is one push and a PC catching
  up after a night off sends none.
- **Error log text:** `['now', 'Elvanto lists are out of date', 'Restart the console on the church PC. Check its Elvanto login if this stays.']`.
- **Push to admins:** title "Elvanto lists are out of date", body "Open Is it working?" (same sender as "Console email is failing").
- **Is it working?** (`_ahRows`): row "Elvanto lists", after "Church PC". Good: "Up to date". Bad: "Lifegroups 2 days old", or "Lifegroups not updating" under
  2 days; several kinds are joined with ", ". Names: "People", "Services", "Lifegroups", "Flows". Tap opens the Error log sheet (`_awOpen('log', …)`), like the other rows: "Elvanto lists: Lifegroups not
  updated since Sun 20 Dec, 8:48am."
**Who:** admin. **Done when:** 11 h 59 is good and 12 h 1 min is bad; each skip rule has a case; a second sweep in the same streak sends no push;
a kind that recovers clears the row and the code.

### C9. "Didn't reach the app" stops naming leaders (YS code)
**Now:** `checkLifegroups` (`src/services/reconcile-rules.ts`) skips only `kind === 'leader'`. A group's leader whose Elvanto profile is a youth kind
is ticked in the report, dropped by the import (leader rows are not students) and then reported as missing.
**Wanted:** also skip a person who has `leader: true` in **that** group's `LinkGroupRow.members` (`link.groups()`; the check does not read it today,
so add the call and pass the rows in. `ReconcileDeps.link` already offers it).
**Done when:** a leader of group A ticked in A is not listed; the same person ticked as a member of group B still is.

### C5 (YS half). Say when a lifegroup was left out
**Now:** in `checkLifegroups`, `if (!lgId) continue;` drops a report whose group is not in the last lifegroup import. Nobody is told.
**Wanted:** collect those group ids once each as `absent`, beside the existing `noId` list, and store it the same way (`ReconcileItems`
and `WhoLatest` in `reconcile.service.ts`), code `recon-lifegroup-absent`, live count, names from `link.groups()`. `noId` holds the app's own
lifegroup ids and `absent` holds Elvanto group ids, so compare the two by group name (trimmed, lower case): a group in `noId` is not also in `absent`. A
"did not meet" report never counts. Runs stored before this release have no `absent`: read it as an empty list.
- Text (tier `later`): ["1 lifegroup's report is not in the Friday file.", "{n} lifegroups' reports are not in the Friday file."], "Check the group's category in Elvanto. The console
  reads only the categories in Sync settings." The sheet lists the group names, like the `noid` sheet.
- `src/core/link-contract.ts` does not change: its `CheckState` is `.strict()`, so leave `absent` out of the check state in the console's reconcile reply. The alert
  itself already travels there as a normal entry.
**Done when:** a sent report for an unknown group gives one entry with its name; the entry clears after an import that has the group.

### Y12. Words for seven alerts
**Now:** seven codes have no entry in `TEXT` (`src/services/error-log-text.ts`), so the admin sees a generic line.
**Wanted:** add entries only. No change to when they are raised.

| Code | Tier | Line 1 | Line 2 |
|---|---|---|---|
| `intake-purge-open` | later | "{n} old form was removed without being done." / "{n} old forms were removed without being done." | "Forms older than 8 weeks are removed. Check Elvanto for those families." |
| `svc6m-failed` | later | "Recent youth attendance could not be counted." | "Held consent forms show no attendance. It is tried again at the next save." |
| `auto-run-failed` | now | "The Friday auto save and texts did not run." | "No admin account is active. Turn one on in Accounts, then run it by hand." |
| `auto-run-error` | now | "The Friday auto save and texts did not run." | "Open Consents and run it by hand." |
| `NEWP_MATCH_FAILED` | later | "A new person was not matched to their student record." | "Open Drop home and link them by hand." |
| `NEWP_PICK_FAILED` | later | "A new person's leader was not saved." | "Open Connect and pick the leader again." |
| `NEWP_RECORD_FAILED` | later | "A new person was sent, but their card was not made." | "Do not send them again. Tell their leader." |

**Done when:** `error-log-text.test.ts` has each code and both plural forms.

### Y13. Ignored and dismissed rows come back when it gets worse
**Now:** (a) an ignored error-log row stays hidden when its count grows; (b) a dismissed Home line (`localStorage` `ys-attn-dismissed`) whose count is
always 1 never returns on that phone.
**Wanted:** (a) in both `record()` implementations (`supabase.error-log.ts`, `in-memory/error-log.repository.ts`), when a live count is given and is
**higher than the stored count**, set `ignored` to false. An equal or lower count leaves it. (b) Inside `_attnLoad`, where the raw replies are still in hand
(`_attnCounts` turns a failed read into 0), delete a stored key when its source was read successfully **and** its line is absent. A failed or skipped read (null)
deletes nothing. Each key goes with the reply its count comes from (`offline` and `dnc` both come from the status reply).
**Needs:** C9 in the same release, or a wrong leader row would keep coming back.
**Done when:** ignore at 1, record 1: hidden; record 12: shown; offline dismissed, back online, offline again: shown; dismissed, then a failed read:
still hidden.

### Y3. Students of an inactive leader count as not connected
**Now:** `overview.service.ts getStats` builds `connectedIds` from every connection, though it already loads only active leaders. Connect
(`renderConnectView`, `connectedStudentIds`) counts from `GET /connections`, which includes inactive leaders' rows. The students look looked-after.
**Wanted:** a connection counts only if its leader is active. Server: `getStats` filters by the active leader ids; `connection.service.ts listAll`
adds `leaderActive: boolean` to each row. Client: the two places that build a set of connected students skip `leaderActive === false`:
`connectedStudentIds` in `loadConnectData` (counts and the "not connected" list) and `_connSet` on the admin and oversight Home. Keep the rows themselves in
`_aS.allocs`: each leader's own list uses them. Nothing is deleted or moved: make the leader active again and the count returns.
- `leader.service.ts` update calls `invalidateOverviewCache()`. The account path (`followAccount`) may wait out the cache's 60 seconds.
- No hand-over sheet, no list of names (cut). ID checks, birthdays and leader activity stay as they are.
**Who:** every login that sees the counts. **Done when:** a student with one inactive and one active leader is connected; with only an inactive one is
not, on Home and Connect alike, for a group login too.

### Y7. A graduated student who is back in a grade comes back
**Now:** the roster push (`sync.service.ts`) graduates students, but only the manual Ungraduate button (`student.service.ts ungraduate`) clears it.
**Wanted:** a pure function in `link-rules.ts` beside `graduations` (using `matchedStudent`): each roster student who is active, has a whole-number
grade 6 to 12 and matches a YS student with `graduatedAt` set gets `setGraduated(id, null)`. In `sync.service.ts`, run it straight after
`rematchRoster` and before the birthday block, on this push's own grades, with students from `findAllWithGraduated`, behind the same guards as
`graduations` (never on a partial or glitch push). Use the one-match rule: two possible students means no change. Nothing on screen.
**Done when:** graduated plus grade 11 returns; graduated plus blank grade, archived, or an ambiguous name does not; running it twice changes nothing.

### Y8. Search finds names with accents, apostrophes and two words
**Now:** `_matchesQuery` and `_lkFilter` (client) and `nameMatches` (`bus-logic.ts`) compare raw lower-case text, so "obrien" misses "O'Brien".
**Wanted:** compare folded text. The server uses the existing `matchFold` (`link-rules.ts`); the client gets one global `_foldName` with the same rule.
- Client: every typed word must be inside the folded full name. Some searches do not call the two helpers: the student search in Connect's "Add students" (near
  7075), and near 7491, 14419, 15013, and `cs-un-row`'s `data-name`. Give each `_foldName`. The server's `student.service.ts list` `filter.query` folds too.
- `nameMatches`: keep "starts with" on first and last name, on folded text, plus the whole folded query against the start of the folded full name
  ("mary jane s").
- Leave `normName` (used to decide two people are the same) alone.
**Done when:** "obrien", "o brien", "zoe" and "mary jane" find "O'Brien", "Zoë" and "Mary Jane" on Students, Connect, Check-in and Drop Home; the
existing `bus-logic` name tests still pass.

### Y10. "Not at a lifegroup" lists only students marked away
**Now:** `buildFollowup` (`followup.service.ts`) lists everyone without a tick in the newest lifegroup week, so one group's report makes every other
group's students look absent.
**Wanted:** list a student only when that week has a record for them with `attended: false` and none with `attended: true`.
The week's not-attended records have to reach the function, so its inputs change.
**Done when:** group A reported and group B did not: only A's absent students are listed; no reports: the list is empty.

### Y11. A failed load says so
**Now:** (a) `renderHomeFollowup` empties the block on any error but 403, and when `/leaders?pick=1` fails; (b) `loadConnectData` turns failed reads into
empty lists, so Connect can say everyone is allocated.
**Wanted**
- Home: heading "Follow Up" with a card "Could not load." and a button "Try again" (calls the same loader). 403 behaves as today.
- Connect: title "Connect" with the same card and button, when any read the page needs fails. A saved copy on screen stays there.
**Done when:** a 429 or 500 on each read shows the card; Try again redraws; an empty success still shows the normal empty words.

### Y14. After an unknown send, tell the admin
**Now:** five places (index.html near 12241, 12245, 12260, 12408, 12503) tell a volunteer to check Elvanto, which they cannot open.
**Wanted:** 12260 says "We don't know if the forms went in. Tell the admin before sending again." 12241, 12245 and 12408 say which form or when: keep that part and end
with "Tell the admin before sending again." The toast at 12503 says "Tell the admin". Words only; the resend block does not change.
**Done when:** the pinned words in `navfix-n4.spa.test.ts` and `new-youth.spa.test.ts` are updated and no old wording is left in `public/`.

### Y15. Signed in until midnight on youth night
**Now:** `TOKEN_TTL_MS` is 12 h, so a morning sign-in ends during the night. After signing in again, waiting taps are not sent until something else happens.
**Wanted**
- `auth.service.ts`: on the service day (site time zone, `structure.serviceDayOfWeek`), a normal sign-in expires at the later of 12 h and the
  next local midnight. Other days stay 12 h. Use one helper for `login` and for `issueTokenFor` without a `ttlMs`.
- Door login (`checkinWindow`) and preview tokens (1 h) do not change. If settings cannot be read, use 12 h; never fail the sign-in.
- Client `_reauthGo`: after a successful sign-in call `_lkFlush()`.
- Longest session: 24 h, only for a sign-in just after midnight on the service day. Turning an account off or changing its password still ends
  sessions within a minute, as now.
**Done when:** tests cover Friday 9 am (midnight), Friday 3 pm (3 am), Tuesday (12 h), door, preview, unreadable settings, a non-Brisbane zone; update
`docs/areas/security.md`.

### Y17. Students search keeps the cursor
**Now:** `renderStudentView` rebuilds `#stu-search` when data arrives, so typing stops.
**Wanted:** before the redraw keep focus, `selectionStart` and `selectionEnd` if the box has focus; restore after. Same pattern as Connect's search.
Ship with Y29, which makes that redraw more common.
**Done when:** a background redraw while the caret is mid-word leaves text, focus and caret unchanged.

### Y29. Opens 2 s sooner on a weak signal
**Now:** `SHELL_WAIT_MS` in `public/sw.js` is 3000. `_lkHomeLgLoad` also asks for lifegroups for a Student leader, who never gets them.
**Wanted:** `SHELL_WAIT_MS = 1000`; `_lkHomeLgLoad` returns at once for role `leader`. Do not change the start-up order.
**Done when:** a new test pins 1000 (none does today); a Student leader's Home makes no lifegroup request.

### Y22. Birth dates kept to a login's own group
**Now:** the cross-grade student list (`student.service.ts list` with `crossGrade`, and the `/batch` Connect section) sends birth dates and at-risk marks for
students outside a group login's grades.
**Wanted:** for a `cohortScoped` actor, a row that fails `canAccessStudent` is sent with `dateOfBirth: null` and `atRiskStatus: null`. Everything else on
the row stays. Filter in the service, so both routes get it.
**Done when:** the visibility-matrix test shows null outside and real values inside the login's group; admin and all-group oversight are unchanged (oversight of one group gets the nulls too); Connect still
draws those rows.

### Y25. Students the app hides are findable
**Now:** `_stuSearchable` hides any student whose name equals an active leader's. Students with no grade or gender are in no group and nothing says so.
**Wanted:** keep a same-name student when `s.grade != null`. In Is it working?, Needs you: "1 student has no grade or gender" / "3 students have no grade or
gender" (amber, chevron). Tap opens a sheet "No grade or gender", one row per student: name and a chip "No grade" or "No gender" (both chips if both).
Counted from `/students`, graduated students left out.
**Who:** admin. **Done when:** a student with a grade who shares a leader's name is found by search; a leader's own gradeless entry stays hidden; zero
gives no line.

### Y6. Start of year has the three missing jobs
**Now:** `_soyRows` has four rows.
**Wanted:** three rows after them, same row component:

| id | Label | Button | Goes to |
|---|---|---|---|
| `qpin` | "Set quad leader PINs and names" | "Open accounts" | `switchAdminTab('accounts')` |
| `qtick` | "Tick leaders nobody looks after" | "Assign leaders" | `go('idcheck-grid')` |
| `slead` | "Check Student leader accounts" | "Open accounts" | `switchAdminTab('accounts')` |

`qpin` and `qtick` only while ID checks are on and the location uses the four Junior/Senior logins. With all on, the count reads "0 of 7 done". Below the
rows, one more `lk-sub` line: "Keep last year's lifegroups active in Elvanto until Term 1 ends."
**Done when:** count and rows follow the switches; ticks saved earlier this year still show.

### Y28. Prayers switched off: no build
The switch exists: Youth Setup > Modules > "Prayers" (`modules.prayers`). Tom turns it off when ready and saves; no code is removed or changed.
- **Goes from the screen:** the Prayers entry in More and the bottom bar, the Student leader Home tile, the "+ Prayer" button on a student. An old
  link to the page lands on Home.
- **Server:** every prayer route (list, add, edit, status, delete, export, import) refuses for every login, a direct API call too: 404 `MODULE_DISABLED`, or 403 first for a
  login that never had the right. The export is refused too while it is off, so export before turning it off.
- **Stored prayers:** kept, untouched. Turning it off offers "Export prayers first?" with a CSV.
- **Back on:** the same switch; everything returns with the old rows.
**Done when:** `prayer.service.test.ts` already proves every method refuses. Add only what is missing: the rows are still there after turning it on again.

### Y42. The screenshot run is trustworthy
**Now:** in `scripts/screenshot-run.js` the `admin-autorun` and `admin-setup-dirty` steps leave an unsaved Youth Setup draft, so "Discard changes?" covers
later `preview-*` pictures. The layout check reports 22 findings on unchanged code.
**Wanted:** discard the draft at the end of `admin-setup-dirty`; fix or list each known finding with its reason so a clean run reports 0. Do this **first**:
the round's own pictures need it.
**Done when:** two runs on unchanged code report 0 findings, and no `preview-*` picture shows the dialog.

### C4 (YS half). Refuse a lifegroup file with nobody ticked
**Now:** the service import refuses a file with no attendance when attendance is stored; `importGroupCsv` (`import.service.ts`) has no such check.
**Wanted:** the same guard, before anything is replaced: no attended mark in the file and at least one stored lifegroup attendance with `attended: true`.
`BadRequestError`, in `importGroupCsv` after the file is read and before `writeGroupImport`. Leaders' ticks do not count as attendance. Words: "Nothing was changed. This file has
nobody ticked in it, and importing it would erase the lifegroup attendance already saved. Export the lifegroup report again with its attendance."
**Done when:** refused with stored ticks (stored rows unchanged); accepted on an empty database.

### N1. What's new for leaders
**Wanted:** (a) `docs/leader-handout.md` updated in its own plain style for the points below; (b) this message, ready for Tom to send with Notices to the
four Junior/Senior logins **after part 1 is live**. Claude does not send it.

> Title: "What's new in the app"
> 1. On youth night you stay signed in until midnight.
> 2. Drop home: tap a student, then "Not coming tonight", to take them off the list.
> 3. Drop home: swap your car with the buttons on My car.
> 4. "Connected" now counts active leaders only, so your number may drop.
> 5. "Not At A Lifegroup Last Week" now lists only students marked away, so it may be shorter.

**Done when:** the message is under 1000 characters and every quoted button name matches the shipped screen.

---

## 4. YS part 1: Drop Home

All in `src/services/bus.service.ts` and the bus part of `public/index.html`. Update `docs/areas/bus.md`.

### Y5. Take a student off tonight, and stop a re-order undoing changes
**Now:** `DELETE /bus/riders/:id` (`removeRider`) exists but no screen calls it, and it **hard-deletes** a first-time walk-in, so an Undo could not bring them
back. Separately, `reorderCar` reads the riders, waits up to 15 s for the routing service, then writes the **whole old rows** back: a removal, move or
"home" tick made meanwhile is lost.
**Wanted, both in one release:**
1. **Re-order fix.** New repository method that writes only `stop_order`, and only where the row still has that id, is still in that car, and is still riding
   (Supabase and in-memory). `reorderCar` uses it. No other column is written by a re-order.
2. **Screen.** In the move tray (`busChipTap`), last row above Cancel: "Not coming tonight" (after the cars and "Needs a car"). Not shown for a student
   already marked home, nor on a read-only night. Same people as the tray (the tray needs `bus:coordinate`, the DELETE `bus:roster`; every login with a Board has both). One tap: DELETE, close, refresh; counts and seats update.
   Toast (`showUndoToast`): "Sophia C is not coming tonight" with "Undo".
3. **Server removal.** `removeRider` keeps every row as `notRiding: true` (drop the "mistaken walk-in" hard delete; the 28-day guest purge clears them).
   Refuse when `droppedAt` is set: "Already marked home". Everything else stays, including not touching the lift stamp.
4. **Undo.** `POST /bus/riders/:id/move` accepts `{ runVehicleId, restore: true }` (add `restore` to the `MoveIn` input check). Only with `restore` may the row be `notRiding`; it is set riding again
   and goes to that car. If the car is full or off, or `runVehicleId` is null, it goes to Needs a car, unpinned, and the answer is success.
   Without `restore`, a `notRiding` row is still 404.
**Edge cases:** a second phone already removed the student: the 404 shows as the normal error and the Board refreshes. Undo twice: `restore` on a
row that is already riding changes nothing and answers success. A walk-in taken off no longer counts as a new person waiting to be linked (`pendingGuestList`: skip a guest
whose rows are **all** `notRiding`; a guest with no row still counts).
**Done when:** removal, move and home tick made during a stubbed solve all survive it; a walk-in can be removed and undone with address and car; the
tests that pinned the hard delete (`bus.carlog.test.ts`, `bus.history.test.ts`) are changed on purpose; home students have no row and the server refuses.

### Y18. Change car with buttons
**Now:** changing car means opening the driving sheet, and picking a new car leaves the leader on the old one too.
**Wanted:** at the top of the My car card, in place of the car-name title, the app's `gs-seg` pills (`role="group"`, `aria-label="Car"`): one per running car
that is not a bus, tonight's car pressed. The leaders line stays under them. One running car: one pressed pill.
- Tap another car: PATCH the **new** car's `leaderIds` to add me, then PATCH every other running car that has me to remove me. In that order, so a failure
  never leaves the leader without a car. Pills are disabled while it runs. No question asked.
- If the second save fails: `toastErr` with the server's message and refresh. Both cars then list me; tapping again repairs it.
- Once tonight's car has a saved log (`loggedAt`) the pills are disabled: the log keeps no leader names of its own, so moving off would take the leader out of the record of a car
  that has driven. The driving sheet still works as today.
- Read `leaderIds` from the refreshed Board, not from the page as first drawn. Unsaved note text stays with the leader as today.
- "I'm driving tonight" (no car yet) is unchanged.
**Done when:** after a tap I am in exactly one running car, other leaders on both cars are untouched; pills are off after the log is saved; a failed second call is shown; a bus is never a pill.

### Y19. A car that has driven cannot be turned off
**Now:** `updateRunVehicle` with `running: false` strips every rider with no check, even riders marked home.
**Wanted:** refuse with 400 "This car has already driven tonight" when the car has `loggedAt` or any of its riders has `droppedAt`, before any write.
Other edits to that car still work. The switch returns to on.
**Done when:** a logged car, and an unlogged car with one home tick, are both refused with riders unchanged; a car with no log and no ticks turns off.

### Y9. Seats
Words and default only; stored numbers do not change (capacity already takes the leaders off). Label "Total seats, leaders included" in Add a car (default 5)
and in the Edit car sheet (`ve-seats`). **Done when:** no "Seats for students" is left. Tom checks the saved cars' numbers once.

### Y21. Say so when the address does not change tonight
**Now:** a new address given at check-in for someone already on tonight's list is saved for later weeks, but the app says they were added. Another error,
from `routingFailedFor`, names a "Fix address" button that no longer exists.
**Wanted**
- `lift` adds `kept: true` to its answer when the student was already riding and an address was sent that is not the one on tonight's row. The row is still not
  touched (a deliberate rule: the door never disturbs a placed student).
- Client on `kept`: a login with the Board sees "Already on tonight's list. To change tonight's stop, search Zara on the Board." for 9 s (first name filled in).
  The door and Student leader logins have no Board, so they see "Already on tonight's list. Tell a Drop Home leader to change tonight's stop."
- The routing error (it also covers the church and a car's last stop) becomes: "Google can't locate Zara Sample's address. Pick it again from the suggestions."
**Done when:** already riding with a new address gives `kept` and an unchanged row; the same address, or a first add, gives no `kept`; no message on
screen says "Fix address" (update the three pinned messages in `bus.generate.test.ts`).

### Y36. Suburb only in search
**Now:** `search` uses `suburbOf(h.address)`, which can return a street for unit addresses. **Wanted:** use `suburbOnly`, as the Board does.
**Done when:** "Unit 3, 24 Sample Rd, Carina QLD" gives "Carina"; an address with no state gives a blank, never a street.

### Y39. The navigate button
After the log is saved the My car button reads "Navigate · log saved 9:31" (today "Log saved 9:31"). Before that it stays "Log & navigate". Nothing else changes.

---

## 5. Console part 1

### C1. Home tells the truth about Friday
**Now:** a check (dry run) is recorded like a real run and a later success or check hides a failed Friday. An old success still reads "Yes" weeks later.
**Wanted**
- `recordRun` in `src/run.js` marks a run with uploads off: history entry `check: true` (`state.recordRunResult`). Work the mark out once as a
  module constant, the way `CUSTOM_TAG` and `NOTIFY` are, so the crash, signal and watchdog paths carry it. `gui/run-supervisor.js` already knows at start whether a
  run uploads (`willUpload`): keep that as `check` in `snapshot()`, and Home skips a finished tracked run that has it.
- `healthRun` (`src/ys-link.js`) skips `check` entries. Export it and use it for Home and `src/health.js jobs()`, so Home, Health and YS agree. It already skips
  exit 3 and resolves the retry runs of the same day. A real run that ended with no result still counts as failed.
- `/api/status` carries the answer, worked out on the server: one `friday`, and the rows for the list below.
- Home (`gui/public/phone-sync.js`), from that one answer:

| State | Verdict card | Pill |
|---|---|---|
| failed | "No. Last Friday's sync didn't go through." | "Last run failed" |
| issues | "It ran, with problems." (amber) | "Last run had warnings" |
| newest real run older than 7 days 4 h | "No Friday sync since Fri 27 Nov." | "Ready" |
| done | today's words | "Ready" |

- The pill keeps today's "running", "Needs setup" and schedule-off words. Order: running, not set up, failed, no recent Friday, issues, things that need you, done.
- Card line: "Last Friday: failed Fri, 18 Dec, 9:14 pm."
- Last 4 Fridays: for each `weekKey`, one row with that week's `healthRun` answer, plus one row "Check only" (neutral) for that week's newest check, if any. Newest
  four rows, as in the picture ("Sat, 19 Dec, 10:05 am · Check only" above "Fri, 18 Dec · Failed"). The Sync page history also shows "Check only".
- Entries saved before this release have no mark and age out.
**Done when:** failed Friday then a passing check: still "No.", with both rows listed; failed 9:10 then passed 9:20: "Yes"; exit 2: amber; 7 d 4 h exactly is not old, one minute more
is; `spike/verify-*` for state, health, ys-link and the phone page cover these.

### C3. Alert email that can't send is on Home
**Now:** `state.mail` records only real sends, Home never shows it, and Verify's result is thrown away. An email password that Gmail refuses can sit for weeks.
**Wanted**
- `verifyLogin()` (`src/notify/email.js`) records its result with `recordMail` when it really tried. A **passing** login clears a stored `auth` or `other` failure but
  **not** `sender`: logging in does not prove Gmail accepts the "from" address. In that case keep the failure and its `since`, and update `at`.
- `gui/server.js`: beside `fyiRoundUp`, each minute, if this PC is live, email is set up and `state.mail.at` is missing or over 24 h old, call `verifyLogin()` once.
  One network blip must not raise a red line: an automatic login that ends in `other` while the stored result is good is not recorded; try again an hour later and
  record that one. While the stored failure is `other`, try hourly until it clears. It sends no email. `state.mail.at` is the only memory; no new setting.
- `/api/status` carries `mail`. Home, Needs you, tier Fix now, by code:
  - `auth`: "Alert emails failing since Sun 20 Dec: Gmail refused the email password." [Set → Setup, `cred-smtp`]
  - `sender`: "Alert emails failing since Sun 20 Dec: Gmail won't send from the “Alerts sent from” address." [Open → Sync settings, `cfg-notifyFrom`]
  - `other`: "Alert emails failing since Sun 20 Dec: this PC can't reach Gmail." [Open → Setup, `cred-smtp`]
- Health's Gmail and GitHub rows come from the installer's check and look current. Give each the detail "Checked when this PC was set up."
**Done when:** Verify with a refused password raises the line and a good one clears it; a good login leaves a `sender` failure; one `other` alone raises nothing, a second an
hour later does; otherwise at most one automatic login in 24 h; the test process never opens a real connection (`liveSmtp`).

### C2. A stuck updater, and updater emails that arrive
**Now:** `scripts/update.js` sends mail through `node -e`, which `liveSmtp()` treats as a test, so nothing is sent. Every hourly pass writes `lastCheck`, even when GitHub
could not be reached, so Updates looks healthy. `missed-run.js` marks a warning as told when only a pop-up worked.
**Wanted**
- **Email:** the `node -e` text first sets `liveSmtp` from the real check with the console entry named, as `spike/verify-credentials.js` does
  (`email.liveSmtp(process.env, <app>/gui/server.js)`). `ELVANTO_SYNC_NO_SMTP` and a temporary data folder still block it.
- **Journal:** `lastGoodCheck`, set when a check ends in a target, `up-to-date` or `soak`. On a bad check with no value yet, seed it from the previous `lastCheck`. No
  `lastGoodCheck` in the journal (the old updater never writes one): judge nothing from it.
- **Row** (`readiness.js updateRow`), console running a release:
  - last reason `fetch` and `lastGoodCheck` over 24 h: warn "can't reach GitHub, no update check since 2026-12-20 9:07 pm";
  - `node-upgrade-needed` or `not-on-master` for over 24 h: warn "Update v2027.1.5.1 not installed (node-upgrade-needed)", with its own tag and reason. The other reasons
    (`signature`, `header`, `bad-commit`) mark the tag bad on the first pass, are emailed then, and do not last;
  - a target waiting over 72 h: the existing waiting line, but warn.
- **To YS** (`healthNow().update`): `{ ok: false, at, code: null }` when `lastGoodCheck` is over 24 h old (`at` = `lastGoodCheck`: a hold, a stopped task and no
  GitHub all land here) or a target has waited over 72 h (`at` = `pendingSince`). `at` does not move during one fault. Not judged in the console's
  first 2 h after start, so a PC that was off does not alarm. An existing `failedAt` still wins. `code: null` is already allowed: no contract change.
- **Health** (the `FIX` map in `src/health.js`), Needs you, "Updates" [! Check]: "Tell whoever looks after the console. Updates start again once the hold or fault is cleared."
- **missed-run.js:** mark a slot told only if `delivered` includes `email`, or email is not set up on this PC.
**Timing:** the church PC runs the old updater until the release **after** this one, so its email fix starts then.
**Done when:** `fetch`, `node-upgrade-needed`, `not-on-master` and a long wait each have a row test; no `lastGoodCheck` raises nothing; `at` is equal on two passes of one fault; toast sent and email failed leaves the slot untold.

### C4. Refuse half-empty files
**Now:** only a 0-row file is refused (`run.js`, before the YS login). Rows are counted by line, so one answer typed over two lines counts twice.
**Wanted**
- Count with `parseCsv` (`src/flows.js`) in `assertValidCsvAndCountRows` (`src/elvanto.js`): records that are not blank, less the header.
- After a confirmed upload, `state.recordSuccess` also stores `rowCount` for that file. It replaces the whole entry, so a run with one-off changed settings
  (`CUSTOM_TAG`) must carry the old `rowCount` over, not set its own.
- A **scheduled** upload is refused, like an empty file, when a file has under half of that file's stored `rowCount`. All or nothing, before the YS login,
  same error type, `step: 'half-empty'`: "groups export has 60 rows, last good was 300 - not uploaded". The 9:20 and 9:30 tries run as usual
  and download again: a half-empty file is not kept as resumable, in the same place as the 0-row rule (`onReportDone` in `run.js` and `run-digest.js`).
- A run started by hand goes ahead and its count becomes the new "last good". A missing stored count means no check.
- `run-digest.js` uploads the groups file on Tuesdays: `refuseEmpty` uses the same rule through one shared function, for the scheduled upload only. Its other caller,
  `uploadFromDisk` (a button), keeps the 0-row rule alone.
**Done when:** 149 of 300 is refused, and the next try downloads again; 150 is not; manual passes; no stored count passes; a quoted two-line answer counts once.

### C6. Old "consent not received" date
**Ruling:** the date counts only if it is dated on or after the student's current form. An old date plus a newer yes form: save the yes and do the flow step.

**What the code does today** (`src/youth-plan.js planConsent`, `src/youth-gather.js consentOnFile`): **any** date in the profile's "Consent Not Received"
field is taken as a person's decision for this form. So with an old date: the check that the parent was texted is skipped; the row is Ready as "No reply: assume consent"; and
a yes already on file is never looked for. Nothing holds the student; they go through too easily, and the yes is not recorded. A yes form
**inside this week's window** already does both steps today and stays as it is.

**New rule.** One helper in `youth-plan.js`, `oldNotReceived(s)`, used by the planner and the gather. The date is **old** when the field is not blank and it is
unreadable, or the student form this row is for has no date, or it is earlier than that form's date (`s.sub.ymd`). The same day is not old. Dates are read with `isoDay`.

| Place that reads the date | Change |
|---|---|
| `consentOnFile` filter (gather) | also look when the date is old **and the student still has a step 0 row** (`s.row`; without it, "Moved on" would turn into "Not found in consent step"), and then keep only a yes dated **after** it |
| the two "on file" branches (planner) | taken when the field is blank **or** the date is old |
| the `textProof` skip, and `direct` | the date counts when it is not old, **or** step 0 is already completed (a finished row never goes back to "waiting") |
| `settled`, and the intake-week read (`onFileFacts`) | **no change.** A student who has left step 0 must still read "Moved on", or they would sit in "Not found in consent step" for good |

**The date of a yes on file** is the form's or profile's own consent date field (`consentValues(form, site).consentDate`), not the day it was sent in. `blockOf` builds its
result with no date, so it must add this one. If either date cannot be read, that yes is not used.

**What then runs** (flow "New People", step 0; the row, Save and Save all go through the existing planned steps and writers):

| Old date, and… | What the admin sees | Steps |
|---|---|---|
| a console-linked yes form dated **after** the old date | "Consent on file", Ready | `consentFix` (copies the form to the profile), then `complete` ("Complete step 0") |
| the profile already shows a yes dated **after** the old date | "Consent on file", Ready | `complete` only |
| no newer yes, parent text proved | "No reply: assume consent", Ready | `consentNotReceived` counted as done, then `complete` |
| no newer yes, parent never texted | "Parent not texted yet. Finish intake for this family first." | none. Finishing intake texts the parent; the next check goes on from there |
| no newer yes, text late or with no dated record | today's "Parent texted late" / "Parent texted? No dated record" words | none until the admin presses YS's "Parent was texted: assume consent" |

- No student is stuck: each held row has the way forward above, and setting the profile's date to today in Elvanto also clears it. Nothing in the consent check sends a text.
- A yes on file dated on or before the old date, or with no date, is **not** used: the row goes to the parent-text check like anyone else.
- The old date stays on the profile. The `consentNotReceived` writer already refuses to replace a date, and a second write would loop as "not saved".
- An Inactive student with only an old date falls back to today's Inactive rule.

**An older form that says no (live bug, fixed here).** Today `keeps` in `consentOnFile` drops a console-linked, approved form from before this week when it says no contact
(`contact` or `total`). With a clean profile, no form this week and a texted parent, the row is then Ready as "No reply: assume consent"; with an older linked yes as
well, "Consent on file". Both assume consent over a no. The rule:

| No form this week, and an older linked form says no | What the admin sees | Steps |
|---|---|---|
| nothing newer says yes | "No contact", Ready, as for a no in this week's window | `consentFix` (copies the no), then off step 0 |
| a linked yes, or a yes on the profile, dated **after** the no | as today ("Consent on file") | as today; the old no is never copied over it |
| both a no and a yes, and the no is the same day or newer, or either date cannot be read | "Two consent forms" (linked yes) or "Unsure consent form" (yes on the profile) | none |

- The no is looked for whatever the "not received" date says, old or not. Its date is the later of its total non-consent date and its consent date.
- After the no has been copied, the profile refuses too: the row must stay "No contact" and finish (off step 0), not fall back to `PROFILE_NO` halfway through a save.
- A yes newer than the no but on or before an old "not received" date cancels the no, and the date rule above still applies to that yes: the row goes to the parent-text check.
- The no is already on the profile and a newer yes form is linked: today's `PROFILE_NO` hold, unchanged. An older no and an older yes both linked while the profile refuses: "No contact".
- Two older linked nos: the newest one is used. If one has no readable date, it counts as "cannot be read" against any yes.
- A linked yes that is not newer than the no is never copied. So when a newer consent date on the profile clears the hold, the row is "Consent on file" with `complete` only.
- The student has already left step 0 and the no never reached the profile: "No contact", Ready, with the copy still to do. This is the one exception to "must still read Moved on".
- The two holds use existing words. `docs/areas/youth-intake.md` and the admin guide say how to clear them: set the opt-out, or a newer consent date, on the Elvanto profile. The builder proves that with a test.
- `keeps` is also used by the intake-week read to decide whether a parent is texted. Leave that use alone: change `consentOnFile` only.

**Guards that must not weaken:** `PROFILE_NO` still comes before any assumed consent; `refuses` still throws away an on-file yes over a refusal; the writer's own
"consent present" refusal; the 9:00 wait; every `textProof` hold; the unsure, late and two-form holds. The change can only **add** a text check or use a newer yes. No new
hold words, so YS's copy (`IK_HOLD`) does not change.

**Done when** (`spike/verify-youth-plan.js`, `spike/verify-consent-on-file.js`; their fixtures use '2026-10-02' and 'x' as dates, which do not read: change them to
dd/mm/yyyy): the date one day before the form: held for the text; same day: Ready as today; step 0 done with an old date and no newer yes: still done; gone from step 0 with an old
date: still "Moved on"; each table row above; a yes dated before the old date, and one with no date: not used; old date + newer yes + profile says no contact: `PROFILE_NO`, never
assumed; each row of the older-no table, including a save that walks to the end; `node C:\dev\review-2026-12-22\accept\consent.js <console folder>` passes in full; the 22 Nov case with an old date is now held, on purpose. Update `docs/areas/youth-intake.md` and close the line in `docs/areas/open-items.md`.

### C5 (console half). Lifegroup settings say what they are
In `CONFIG_FIELDS` (`gui/public/render.js`), keys unchanged:
- `lifegroups`: label "Lifegroup categories"; help "The Elvanto categories your lifegroups are in, one per line, not group names. " + `EXACT`.
- `groupCategories`: label "Youth and location filters"; help "The demographic and location ticked on the groups report, one per line, such as Youth and Brisbane. " + `EXACT`.

Correct the same two names in `docs/admin-guide.md` (Download settings line) and `SETUP.md` (settings table). **Done when:** no screen or guide says "one group per line".

### C13. The pop-up check can't lock Home
Every return of the toast row in `src/readiness.js`, and its catch fallback, gets `gates: false`, like the backup and update rows. It still shows amber with Fix.
**Done when:** a failed or timed-out toast check leaves `isReady` true and Run now on.

### C23. Right PC in the guides
- The live console is the church PC, not HOMESERVER: `CLAUDE.md` ("Live" and R-LIVE), `DEPLOY.md` (top line, install line, rollback steps),
  `docs/update-runbook.md` (table and release step). Check the soak hours in that table against how the church PC is set. Say "the church PC"; put no computer name
  or address in the repo.
- `src/notify/email.js _describeError`: escape the backslash so the email says `scripts\set-credential.ps1`.
- Delete `scripts/register-autostart.ps1` and `spike/verify-register-autostart.js`: `scripts/install-console.ps1` registers the same tasks. Also fix the mentions in
  `scripts/install-console.ps1`, `SETUP.md`, `scripts/CLAUDE.md`, `.claude/skills/windows-tasks/SKILL.md`, `docs/update-runbook.md`, and the file list in `spike/verify-uninstall-ps1.js`.
**Done when:** a search for `register-autostart` finds only archived documents and history comments, and the suite passes.

---

## 6. YS part 2

Build and commit in this order. Y33 goes first and alone; Y43 last and alone.

### Y33. "Gr 8" and "Guys" everywhere
- "Gr 8" for "Y8": `_busGradeChip`, the Flow filter pills, Drop Home search hits, the new-people card, past logs and suggestions (index.html near 12105, 15211, 18755,
  18764, 18886, 19120, 19171, 19418), and "(Yr n)" in `src/services/dnc-alert.ts`. Locations whose grade word is "Year" get "Yr 8": `_gradeWord()` returns
  "Grade" or "Year", so pick "Gr" or "Yr" from it.
- "Guys" for the plural "Boys": `_gsfx`, "♂ Guys" (near 5653), and near 11228. Single "Boy" / "Girl" on a person does not change.
- Do **not** change code that **reads** Elvanto group names ("Boys" there is input: near 14520 and in `enums.ts`).

**Done when:** a search of `public/` and `src/` shows only the readers left; the group-name tests are untouched and pass.

### Y26. A new leader is not "Due now" on day one
**Now:** `dueOn` (`id-check-rhythm.ts`) counts a never-checked leader from the cycle start, however new they are.
**Wanted:** with a cycle start set and no check yet, count from the later of the cycle start and the day the leader was added (site time zone). `rhythmFor(cfg).row` gets
that date from its caller. With no cycle start, never-checked stays due today, as now. The client shows "Due 14 Mar" style when the date is ahead, and "Due now" only when it
has come. **Done when:** added before the start: unchanged; added last week: due the catch-up months later; checked leaders: unchanged.

### Y38. "Add as a new person" keeps a half-typed form
**Now:** `_lkNyFromDoor` calls `nyReset()` at once.
**Wanted:** if a form is half typed, ask first. The form is not on the page at Check-in, so do not read the page: look at `NY.keep`. Half typed = no `NY.result`, and any of its typed
text fields (firstName, lastName, dobText, school, mobile, medicalNotes, parentFirst, parentLast, parentMobile) is not blank. Title "Keep it or discard it?", body "You have a half-finished form for Sam Dummyton." (no
name typed: "You have a half-finished form."), primary "Keep it", secondary "Discard".
- "Keep it", X, back and tapping outside all keep it and open that form as it was, without calling `nyReset()` (it also throws away the early record). Only "Discard" resets and fills in the searched name.
- `_lkAsk` answers false for both X and its second button, so it cannot be used as it is. Draw this one with `modal()` directly.
**Done when:** each way of closing keeps the text; Discard starts clean with the searched name; an empty form asks nothing.

### Y23. One pause date for lifegroup reminders
`ministryConfig` gets `lifegroupReminders.pauseUntil`, `''` or a date (same zod shape as `idChecks.cycleStart`), with the client default mirror. JSON settings, no migration.
- Youth Setup, directly under the "Lifegroup report reminders" switch and only while it is on: label "Pause lifegroup reminders until", a native date box. Saved with the
  normal Save.
- `makeLifegroupKind` (`lifegroup-reminder.ts`) skips any **meeting dated before** that date, in both the same-night reminder and the next-morning nudge. So a meeting on the date itself is
  the first one reminded, and that morning does not nudge about the night before. An old date does nothing. It gets `ctx.modules`, not the whole config: pass the date in. No other alert is
  affected.
**Done when:** a meeting the day before gets neither message, one on the day gets both, blank sends; a config without the key loads.

### Y43. Remove Drop Home code nobody can reach
Remove, after proving with a search that no screen, script or console call reaches each one:
- **Service** (`bus.service.ts`): generate, saveOwnCar/removeOwnCar, extraCars, consentPrefill/consentSubmit, prepareFleet, pastRidersList, riderAddresses,
  deleteRiderAddress, deletePastRider, personAddresses, analysis, carsView, setPool, setLeaderPrefs, updateRider, unassignAll, setElsewhere, consentWhere,
  onCarLeaderList, placeDetails; their routes, controllers and input checks; and the "someone is generating" lock.
- **`bus-plan.ts`:** autoFillPool, riderCost, buildFleetProblem, placementsFrom.
- **`index.html`:** routeMin, `_busBulkT`, `_busNpGender`, `BUS.analysis/extra/trying`, the `bus:` and `consent:` branches of `_busReadAddress`, and `pastRiders` in every Board
  refresh. The `/bus/consent/status` call moves to the Forms screen, its only user.

**Keep:** `DELETE /bus/riders/:id` and the restore move (Y5), Undo, `syncBusRiders`, `reorderCar`, `analysisSolve` with `GET /bus/analysis/map` (the Past map uses it),
`sendBusConsent` (new person sends use it), every database column, and `DELETE /bus/past-riders` (the only way to forget a person's saved addresses).
- Before deleting a test file, move its undo, move re-order and last-car cases to a file that stays. Correct `docs/areas/bus.md` where it describes removed parts.
- Removing the lock removes about 20 checks: `writableRun` and the past-night rules must stay exactly as they are.

**Done when:** the route-access test lists only live routes; the full suite and screenshot run pass with no picture changed.

---

## 7. Console part 2

### C10. Survive a failed log write and a damaged settings file
- `gui/server.js`, the `--log` stream: add an `error` handler that does nothing, so a full disk cannot stop the console.
- `config-store.js save()`: after the good rename, write the same text to `config.json.bak` (temp + rename). At console start, if the main file loads cleanly and there is no copy,
  make one.
- `readConfig()`: when the main file **exists** but is blank, not JSON or not an object, and the copy parses and validates, use the copy and return `fromBackup: true`. A
  **missing** file still means "not set up", and a file that parses but fails validation is still refused (a rollback relies on that).
- Home, Needs you, tier When you can: "The settings file was damaged. The last good copy is in use." [Open → Sync settings]. The next Save clears it.

No log trimming and no disk warning (cut). **Done when:** blank, half and `null` files each load the copy; no copy gives today's error; an unknown key is still refused; runs started by Task
Scheduler get the copy too (same function).

### C12. Unclear saves can be settled where they are shown
**Now:** Home says "tap Done", which does not exist, and the two marking buttons are hidden while New youth is read-only.
**Wanted**
- Home, Info: "1 save may not have reached Elvanto. Check that person in Elvanto." / "3 saves may not have reached Elvanto. Check those people in Elvanto." The same correction for
  the per-screen line.
- Under it, one row per save from `GET /api/interact/sent-log` through `IxLogic.unclearRows`: "Approve the student form onto the student's profile · 18 Dec, 7:42pm", link "Open in Elvanto",
  and two buttons (`btn btn-tint`) with the row's own `answers` words, as on Interact: here "Form approved" and "Form still pending". The picture's one pair for all ("It's in Elvanto" /
  "Not in Elvanto") reads wrongly for a removal, and for a parent text the "no" answer lets the text go out again: that row also shows its two "after" lines, as `unclearBox` does. No
  name: the log holds ids only.
- Home reads the log only while the count is over 0. Add `sent-log` to `PASSIVE_INTERACT` (`gui/server.js`), or an open Home page would look like someone working and hold back updates.
- The buttons post to the existing `sent-log/resolve`. Drop the `advSave` filter on them in `unclearBox` and `unclear()` in `interact.js`. **Only** these two buttons: they record an
  answer and write nothing to Elvanto. Every save button stays behind its switch.
- Leave other technical lines alone.

- `copy.js` has the old words twice; drop ", then tap Done" in both.

**Done when:** read-only New youth shows both answers and no save button; an answer on Home removes the row and the count; the "no" answer lets that step be saved again, as today; a
parent-text row on Home says what each answer does; opening Home does not change `lastInteractUse`.

### C14. Form answers do not stay on the PC
**Now:** the Connection Audit's downloaded files (the five prefixes in `src/config.js`: `Audit-Connect-`, `Audit-Decision-`, `Audit-Service-`, `Audit-Groups-`, `Audit-Team-`) are deleted
only at the end of a good upload.
**Wanted:** delete them however the run ends. One synchronous function, called from `main`'s `finally` and also from the watchdog and crash paths (they exit the process, so `finally`
does not run there; `state.releaseLock()` is called the same way): files with those prefixes in this run's download folder, changed since this run started. Never `Audit-EOY-*`. Do not
rebuild a missed week; the next good run catches up. A delete that fails is logged by count only. The console's `CLAUDE.md` says no code
path deletes a download: name this exception there.
**Done when:** a stubbed failure in export, YS login and upload, and a watchdog stop, each leaves none; an `Audit-EOY-` file and an older file stay.

### C16. The digest leaves out graduated students
**Now:** the Tuesday digest counts everyone in the files.
**Wanted:** in `buildAndSend` (`run-digest.js`), after parsing and the "unreadable" checks:
- Service: drop people with no grade and re-point the attendee indexes. If **nobody** in the file has a grade (column missing), drop nobody and log a warning.
- Lifegroups: do not count member rows whose name matches a dropped person, unless a person **with** a grade has the same name. `parseGroupCsv` takes an optional set of names to
  skip; it still returns counts only. A skipped member still counts as a sign that the group reported (`metaCount`); only the member and attended numbers drop. Otherwise a group of
  graduates would read as "no report".
- Student Team and flow figures do not change. A current student with no grade in Elvanto is left out too (accepted).
- Last year's weeks in the same email are counted by the same rule, so they compare like with like and read lower than the emails sent in 2026.
**Done when:** service and group counts drop for a gradeless person and not for a same-name student; no names in the log. **Must be live before the first 2027 digest.**

### C7. Search in the top bar, and a card name that stays
- A search box in the top bar on every page, placeholder "Search". Matches settings and page names; at most 8 results, such as "Alerts sent to · Sync settings"; none: "No matches".
  Enter opens the first, Escape clears. On a phone a magnifier button opens it as a second row of the bar.
- The list is read from the page itself (fields, switches, buttons in cards, nav entries), so there is no second list to keep up to date. Anything hidden or switched off is not listed. No people,
  no shortcut key.
- Picking a result opens its page and card, scrolls to it and outlines it for about 4 s.
- **Jump fix:** on a phone already inside settings, `openTarget` (`phone-sync.js`) first calls `C.openAdvanced`, whose click on the card title is held back a moment, then `openCard`
  opens the card, and the late click shuts it. There, call `openCard` alone (close the card that was open first; keep the unsaved-changes question).
- While a card is scrolled, its title sticks under the bar. The bar's height is measured (desktop and phone differ), and anchors stop below it.
**Done when:** a search for each `CONFIG_FIELDS` label lands on that field at 390 and 1280 px; the same result picked twice leaves the card open; a module's settings are not found
while the module is off; the top bar does not overflow at 390 px.

---

## 8. What touches what

**YS**
- `public/index.html` is one file. Run its edits one builder at a time, or in clearly separate blocks: (1) Is it working?, Home and Start of year: Y4, Y6, Y11, Y13, Y25; (2) Students, Connect and sign-in: Y3, Y8, Y15, Y17,
  Y25, Y29; (3) Drop Home: Y5, Y9, Y18, Y19, Y21, Y39; (4) New person words: Y14.
- Part 1 order: Y42, then Y4, C9, C5, Y12, Y13 (all use the error log), then the rest. Y5's re-order fix comes before its row. Y17 with Y29. N1 last.
- `error-log-text.ts`: Y4, C5 and Y12. `reconcile-rules.ts`: C9 and C5. `bus.service.ts`: all of section 4; one builder.
- Any change under `public/` raises the cache name in `public/sw.js`: once per release, at the merge, not per item. Link-block helpers must be global functions; the `/*BUS-HOOK*/` marks stay.

**Console**
- `gui/public/phone-sync.js`: C1 and C3 (part 1), C12 and C7 (part 2). `src/ys-link.js healthNow`/`healthRun`: C1 and C2. `src/readiness.js`: C2 and C13. `src/notify/email.js`: C3 and
  C23. `src/run.js` and `src/state.js`: C1, C4, C14. One builder for each of these groups.
- C6 stands alone (`youth-plan.js`, `youth-gather.js`).

**Between the apps:** nothing has to wait. C2's failed update shows in YS through words YS already has. The two halves of C4 and C5 work apart.

**If time runs short in part 1**, drop in this order: Y29 (with Y17), Y39, Y21, Y13, C13. Never drop Y3, Y4, Y5, Y8, Y10, Y15 or C1.

## 9. Risks and rollback

| Risk | Held by |
|---|---|
| **Consent (C6):** more families wait for a text than before | Intended. The change never assumes more than today; each held row has a way forward; the tests pin every guard named in C6 |
| **Access (Y15):** a shared phone stays signed in up to 24 h, once a week | Log out works; an account turned off still bites within a minute |
| **Access (Y22):** a screen quietly needed the birth date | The screenshot run on a Junior/Senior login's Connect, plus the matrix test |
| **Access (Y3):** counts drop on the first day | N1 tells leaders; nothing is deleted |
| **Access (Y36):** none left; the street stops leaving the server | Unit test |
| **Data loss (Y5):** a removal by mistake | Undo, and the row is kept |
| **Data loss (C4):** a real drop of over half, such as groups archived together, or a shorter saved date range, stops the upload every Friday until someone runs it by hand | The failure email says why; Run now goes past it and sets the new count |
| **Wrong return (Y7):** someone left on purpose comes back | Only while Elvanto shows them active in grade 6 to 12 |
| **Removal (Y43):** something still used it | Alone, last, after a search and a full picture run |
| **C16:** a student without a grade vanishes from figures | Accepted; Y25 lists them |

**Rollback:** both apps go back to the previous release; no data has to be changed back.
- YS: students brought back by Y7 stay back. A saved Y23 date is dropped by old code (its settings schema strips unknown keys), so reminders simply run again. Removed walk-ins stay as "not riding" rows, which old code handles.
- Console: `check`, `rowCount`, `lastGoodCheck` and `config.json.bak` are ignored by old code. Consent already recorded in Elvanto is never undone by a rollback.

## 10. Calls made here that the rulings did not cover

1. C6: a yes on file counts only if its consent date is **after** the old "not received" date; an undated or older yes goes to the parent-text check. (The other reading, any yes on
   file, would mean fewer waiting rows but would use a yes from before someone marked consent as not received.)
2. C6: same day counts; an unreadable date does not; a finished step 0 never goes back to waiting; the old date is left on the profile.
3. Y5: a first-time walk-in is no longer deleted when removed, so Undo can work. Undo reuses the move route.
4. Y5: "Not coming tonight" is not offered for someone already marked home.
5. Y18: add to the new car first, then remove from the old; no question; buses are not offered; the pills stop once tonight's car has a saved log.
6. Y21: the door and Student leader logins get their own sentence, because they have no Board; the routing error only loses the button's name.
7. Y4: 12 h for all four lists; an empty flow list is not judged; the error-log words.
8. Y6: the picture's "and in the console's list" is dropped: the console keeps no list of group names.
9. Y23: the date shown is the first meeting day that gets reminders again.
10. Y33: only plurals and grade chips change; "Yr" stays for locations that say Year.
11. Y43: keep `DELETE /bus/past-riders` although no screen uses it, because it is the only "forget this person's addresses" action.
12. C1: "too old" is 7 days 4 h, the same as YS (the prototype used 8 days).
13. C2: 24 h without a good check, or 72 h waiting, counts as failed; not judged in the first 2 h after start.
14. C3: a good login does not clear a "from address refused" failure; "can't reach Gmail" shows only after two tries an hour apart.
15. C4: the Tuesday groups upload follows the same half rule; the baseline is the last confirmed upload with the normal settings.
16. C5: the YS alert's words; its tier is "later".
17. C10: the Home words, and that only a damaged (not a missing or refused) file uses the copy.
18. C16: Student Team and flow figures are left as they are.
19. C12: each unclear save keeps its own two answers instead of the picture's one pair.

## 11. Open questions

None.
