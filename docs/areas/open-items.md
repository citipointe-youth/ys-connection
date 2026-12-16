# Open items, pending operator decisions, known bugs

**Backlog cut 12 Dec 2026 (Tom's ruling).** Everything that was here before is closed unless listed below: phone and
screenshot checks, "watch the first Friday / evening" items, LATER lists (Impeccable, thermo, ponytail, gate-shots, the
13 Oct DEFER ids, October rework and new-person minors), Bus round 2 deletes and the "rider" words sweep, the lag
investigation, the Elvanto profile table, the Bus `/security-review`, `e2e-ys-link.js` runs, the `ship-ci-wait` diff, the
Supabase pool raise, the Google paid account and budget alert, and the Fable/1 Dec leftovers. Do not re-raise them;
anything that still hurts comes back as a new request. The old text is in git history (`docs/areas/open-items.md` before
this commit).

## Open

- **Console move to the church PC** (rulings in memory `project-flows-consent-move-rulings-2026-12-11`). Settle first:
  does the console's "update pipeline F1, trusted keys per release" blocker (console `scripts/CLAUDE.md`) apply to it?
- **Google `ys-bus` key:** Tom is switching it to the free tier (13 Dec); then restrict the API key.
- **Next-year feature round** (from the 2 Dec consent hub clean-up, check each against the rev 29 round first):
  1. Unarchive in the intake chain (archived profile: unarchive, add to flows, set Visitors, take the student off the step).
  2. YS student list = anyone with a service attendance in the last 12 months (also settles the ~200-326 unlinked legacy students).
  3. Edit a student's mobile from their YS profile (console writes it to Elvanto; LINK_REV bump).
  4. Approve linked consent forms from the hub.

- **Login activity per phone** (asked 16 Dec, investigated, not built): a "Leaders" view inside Admin > Login activity that
  shows who has signed in, picked a name and turned notifications on. No migration. Waiting on the operator: chase every
  active leader, or only those expected to use the app?

## Rulings taken 16 Dec 2026 (End of night; spec `docs/superpowers/specs/2026-12-16-end-of-night-design.md`)

- My flow people is hidden only Friday 8 pm to midnight, where Overdue takes its place.
- Any login that can see a flow row may change its assignee (app only, own scope).
- A pick also connects the leader, and the person shows in Health and Connection, only after a second service.
- If the flow is moved to another leader before that second service, whoever has the flow is connected, not the leader first picked.
- The picked leader gets one push, after the next Friday cut-off and once the person is past the consent step.
- No extra warning when a picked leader has no notifications.

## Rulings taken 12 Dec 2026 (defaults accepted)

- Elvanto's date of birth wins over a stored YS one; a blank Elvanto DOB never clears it (IA-1).
- Lifegroup reminders: fortnightly and monthly groups get a weekly reminder (IA-2); a leader is any Elvanto position
  other than None (IA-3); refused and cancelled reports count as not done; a login without `link:use` counts as hidden.
- T21: Follow-up / Health / My students keep needing 1 visit today (no change).
- YASPlus-only people stay counted as leaders in Connect (no change).
- The weekly digest leaves out graduated students (console change, next console release).
- `CRON_SECRET`: not set, by ruling. The console's 15-min `POST /sync/alerts` stays the only alert scheduler, so a
  console outage means no alerts and no silent-PC push that day.
- Safeguarding sign-off for Bus (female-leader rule, lone-adult cars) is done (Tom, 12 Dec).
- Hide phones with no consent mark (`hideUnmarkedPhones`): Admin > Is it working? > "No consent mark" row > switch at the
  top of the sheet. The row (and so the switch) only shows while at least one student has no consent mark.

## Known ceilings (reference, not to-do)

- Plans are never stored: after a console restart, held old weeks clear only when an admin taps Refresh date (I-2).
- A Friday run that fails then succeeds on retry still leaves its failure push on the phones.
- Bus: the charter bus stays hidden while the Charter switch is off; Suggest moves gives at most floor(cars / 2) moves.
- Form Declines (unmatched consent forms) have no durable table: the outbox keeps answered rows 14 days, then the console's
  mark is the record.
- A Decline cannot stop a save the console already holds (`inFlight`); a save or text leased just before a Decline (or a
  text leased just before 21:30) can still go out minutes later. When the console refuses a Decline, saves already
  cancelled stay cancelled and must be tapped again.
- Flow steps: a leader literally named "Unassigned" reads as unassigned; the mid-way do-not-contact cancel runs at pushes
  and claims, not instantly; Undo after the console claimed the Complete is too late; two active leaders with the same
  folded name both get the row under Only mine and Home shows it to neither. Dismiss, the 14-day Needs admin look-back,
  the 8 s Undo and the 1,500-character counter are defaults taken without a ruling.
- Admin Preview of the check-in login: the preview fills the door name as "Admin preview", so any check-in tapped
  during a preview is stamped "Admin preview (check-in login)" and is real.
