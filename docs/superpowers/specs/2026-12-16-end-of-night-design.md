# End of night: design

Date 2026-12-16. Source: the operator's brief and prototype rulings of 16 Dec 2026, option A. Where the source is silent, the reading taken is under Assumptions (A1..) and cited. Examples use fictional names.

## 1. Intent

Leaders finish Friday night with almost no taps: pick who follows up each new person, then work through overdue flow people and text them.

**Goals:** assigning is one dropdown pick; messaging an overdue person is one tap once the list is open; Home rows are shorter; a Friday pick reaches the right flow row a week later.

**Not goals:** the app sending or scheduling texts; a nudge to pick; a warning when the picked leader has no notifications; any change to the Elvanto link contract; the separate device activity investigation.

**Approaches shown to the operator:** A, cards under the Home tiles where picked people stay for the night; B, people clear as they are picked; C, one Friday panel above everything. The operator picked A. The rulings replace the prototype where they differ: last names, A-Z order, step headers, and the category row.

## 2. Terms

- **Site time:** the church location's time zone. Every time below is site time.
- **Friday night window:** Friday 8:00 pm up to, not including, Saturday 12:00 am. 7:59 pm is outside; 8:00 pm and 11:59 pm are inside.
- **Consent week:** the time a person waits on the New People consent step (step 0). It ends for this feature when their flow row is on a later step.
- **Cut-off:** the "Consent closes at" time in Youth Setup, 9:00 am by default.
- **Pick:** the leader chosen for a new person in the tonight list.

## 3. Requirements

### Mode setting

- **EN-1** Youth Setup has one choice for new people with exactly two options: "Leader claims" and "End of night". Only a login that can change Youth Setup today can change it.
- **EN-2** The starting choice is "End of night". A site that has never saved this setting runs in End of night.
- **EN-3** Switching modes deletes nothing. A person who already has a leader, by claim or by pick, still has that leader after the switch (A1).

### Arrival notification (End of night)

- **EN-4** When a new person arrives, the logins of that person's quad that get the new person notification today get one, with name and grade. It is never sent twice to a quad for the same person, including when the form starts early and is finished later.
- **EN-5** It asks for nothing. Neither the notification nor what it opens has a claim button or "I'm on my way". No claim reminder follows, and no "not connected last night" message goes out on Saturday.
- **EN-6** Today's name rules hold. An unfinished form shows the grade only. A person whose name matches a do-not-contact person shows the grade only.

### Tonight list (End of night)

- **EN-7** From Friday 8:00 pm, Home shows a card titled "Who came tonight to connect" below the Home tiles. At 7:59 pm tonight's people are not on Home.
- **EN-8** Each person is one line: grade chip (blue boys, pink girls), first name then last name, leader dropdown. Long names shorten with an ellipsis; the chip and dropdown are never pushed off or clipped.
- **EN-9** Lines are sorted A-Z by first name, then last name. People with no name to show read "No name yet" and come last, by grade (A2).
- **EN-10** The card shows how many are still to pick ("3 to pick"). With no new people in the window it reads "No new people tonight."
- **EN-11** The dropdown starts at "Pick leader" and offers only active leaders who fit the person's quad (gender and grade). The server refuses any other leader.
- **EN-12** Choosing a leader saves at once. There is no Save button, no second step and no "I am" prompt (A3). If the save fails, the line returns to its earlier value and an error shows.
- **EN-13** A picked person stays on the card, marked green, until midnight. The pick can be changed or cleared there. Clearing makes the person unpicked again.
- **EN-14** From Saturday 12:00 am picked people leave Home. Anyone unpicked stays, all day every day, under "New people without a leader", and can be picked there. With nobody left the card is gone.
- **EN-15** An unpicked person stays until the next Friday at 8:00 pm, when that night's list replaces them (A4). No reminder is sent.
- **EN-16** An unfinished form expires at midnight as today, and its line and pick go with it.

### The pick, until the flow row

- **EN-17** The pick is kept on the server, not the phone. It survives sign-out, another phone, and any delay until the person is matched and their flow row arrives.
- **EN-18** Each person has one picked leader. A new pick replaces the old one everywhere: the old leader gets no flow person, no connection and no notification from it.
- **EN-19** While the person is in the consent week, the pick changes nothing in the flow: the step 0 row is not assigned or shown to anyone who cannot see it today.
- **EN-20** When the person is matched and their New People flow row is past step 0, the picked leader becomes the app's assignee for that row, ahead of Elvanto's own assignee. It then counts as that leader's person wherever the app uses the assignee. This works whichever comes first, the match or the row.
- **EN-21** The pick is applied to the flow once. A later change of assignee by a person is never overwritten by the old pick, including on later refreshes (A5).
- **EN-22** The pick also connects the leader and the student, once the student has attended a second service (EN-32), or at the match for a student the app already knew. Doing it twice creates no second connection. If the pick changes after that, the connection it made moves to the new leader; connections made another way stay. *Ruling 16 Dec 2026 (after ship):* if the flow is reassigned in the app before the second service, the pick moves with it, so whoever has the flow is connected.
- **EN-23** If the picked leader is no longer active, or does not fit the matched student's quad, the pick is dropped: no assignee, connection or notification (A6).
- **EN-24** A person who is never matched, or never leaves step 0, gets no assignee and no notification, and causes no error.

### Next-Friday notification

- **EN-25** The picked leader gets one notification about the person, with name and grade, saying they are theirs to follow up. Nothing is sent to the leader when the pick is made.
- **EN-26** It goes at the first check at or after the cut-off on the Friday after the person arrived, and only if the person is past step 0 by then. It never goes earlier, even if the person moves earlier.
- **EN-27** If the person moves later, it goes at the next check that day, up to 9:00 pm. If they move after 9:00 pm it goes from 9:00 am the next day. This holds on any later day too.
- **EN-28** It is sent once per person. Repeated checks, refreshes and later reassignments do not send another. A change of leader before it goes means only the new leader gets it.
- **EN-29** It is not sent if the person never moves past step 0, if the pick was cleared, or if the person is do not contact at the time of sending.
- **EN-30** If the leader has no notifications set up, the pick still works and no extra warning shows.

### Second-service rule (Health and Connections)

- **EN-31** A new person, picked or not, does not appear in Health or My connections, or in their counts, after only the night they were added. A check-in on that same night does not count.
- **EN-32** They appear in both once they have attended a second service, or been checked in on any later night after the new person form.
- **EN-33** Meanwhile the student can be found by search, and their flow row is not held back by this rule.
- **EN-34** Students already showing in Health or My connections before the form stay there (A7).

### Overdue (End of night)

- **EN-35** Directly below the tonight card, Home shows "Overdue" with a count. It is on Home only in the Friday night window, for every login that sees overdue flow rows, and is gone at midnight. With none overdue it does not show (A8).
- **EN-36** It starts collapsed. One tap opens it and one tap closes it.
- **EN-37** It lists every flow row that login already receives and that is overdue: due before today. A row due today is not overdue. A person in the consent week is not overdue. The count equals the rows listed, and rows already completed and waiting to update are left out.
- **EN-38** Rows are grouped by the step they are overdue in, in step order, under very narrow headers "Step 1", "Step 2" and so on. Within a step they are sorted A-Z by first name, then last name. Empty steps have no header.
- **EN-39** Each row is one line: grade chip, first name then last name, assignee dropdown, message icon, complete icon.
- **EN-40** The dropdown shows the current assignee or "Nobody". Any login that can see the row may change it, to a leader who fits the person, within its own scope. It saves at once, in the app only: nothing is sent to Elvanto, for any role.
- **EN-41** The message icon opens Messages to the number the login may see today, with the text filled in (A9). The app sends and schedules nothing; the leader uses the iPhone's Send Later. With no visible number there is no message icon.
- **EN-42** The complete icon runs the existing Complete with its existing checks, refusals and "I am" rule. The row leaves the list and the count drops at once, with the existing Undo (8 seconds). Undo brings the row and the count back. A refused Complete goes to the admin as it does today.

### Step 3, the category row

- **EN-43** A row on the category step (step 3) has no message icon, and has a category dropdown in place of the complete icon. The grade chip, name and assignee dropdown stay.
- **EN-44** The choices are today's: Church member, Visitor, Inactive. Choosing Church member or Visitor completes the step with that category, with Undo (A10).
- **EN-45** Choosing Inactive completes nothing yet. It shows a small text box for the inactive reason, with today's date and the reason "Other" already filled in.
- **EN-46** The text is required, up to 200 characters. Blank text is refused with a message and nothing is sent. Sending it completes the step as Inactive with that date, "Other" and the text. Changing the category first hides the box and sends no inactive details.

### My flow people and row heights

- **EN-47** In End of night, "My flow people" is hidden on Home during the Friday night window, whether or not anything is overdue. It shows as today at all other times, including Friday 7:59 pm and Saturday 12:00 am.
- **EN-48** At 390 px wide, the Home rows in both "Not seen" lists and in "My flow people" are each about 20% shorter than before this change. Before and after heights are measured and recorded. The prototype's guide is 45 to 36 px and 56 to 45 px.
- **EN-49** Nothing in those rows is clipped or overlapping. No 44 px minimum applies to them or to the new lists.

### Names, do not contact, login scope

- **EN-50** The last name is kept only to show it on this list. It is removed whenever the first name is: at the match, or 30 days after the form was sent. It is never in a log.
- **EN-51** A do-not-contact person, or a new person sharing a do-not-contact name, never shows a first or last name on the tonight list. Their flow rows stay visible to admin only, so they are not in anyone else's Overdue list or count. No phone or notification goes beyond today's rules.
- **EN-52** If a person becomes do not contact after the pick, EN-51 applies from then on, and a waiting next-Friday notification is not sent.
- **EN-53** A quad login and a quad oversight login see and pick only for their own quad. Admin and all-quad oversight see all quads. A person with no gender recorded is in both quads of their grade group. Junior leader and check-in logins get neither list.
- **EN-54** All of EN-50 to EN-53 is enforced by the server. A request for a person outside the login's scope is refused without revealing that they exist.
- **EN-55** Names and all other typed text are shown as plain text, never run as page code.

### Leader claims, docs, finish

- **EN-56** In "Leader claims", claiming, "I'm on my way", reminders, notifications, the Home new people card, "My flow people", Health and Connections behave exactly as before, and their existing tests pass unchanged. Only the row heights (EN-48) change in both modes.
- **EN-57** The app's docs are updated in the same branch: both modes and the starting choice, what a pick does and when the leader is told, the Overdue list, the second-service rule, and how long the last name is kept.
- **EN-58** Stored data changes only by addition, and the link contract revision does not change.
- **EN-59** The operator gets screenshots of the arrival notification, Home with the end of night picks, and a flow completion. Nothing ships without the operator's yes.

## 4. Proof needed

- Tests for: 7:59 against 8:00 pm; midnight; carry-over to the next Friday; quad scope; do not contact; reassigning before the notification; notification once only; a late move before and after 9:00 pm; the second-service rule; category with and without Inactive.
- One test that walks the whole chain: arrive, pick, match, leave step 0, assignee set, connection made, one notification.
- Type check, full test suite, page script syntax check and layout lint pass.

## 5. Assumptions

Readings taken where the source is silent:

- **A1** A leader from either mode counts as a pick for "who still needs a leader". People claimed before the switch get no new notification for it.
- **A2** "Sorted alphabetically" on the tonight list means by first name, as ruled for Overdue.
- **A3** Picking needs no "I am", because assigning should take one pick. Complete still needs it.
- **A4** "Up to the next Friday" ends at 8:00 pm that Friday, so nobody drops off before the new list starts. Someone added between Fridays joins the next Friday's list at 8:00 pm (ruled in the build: showing them earlier would drop them just as leaders start picking).
- **A5** Changing the assignee in Overdue changes the flow person only, not the leader and student connection.
- **A6** Nobody is told when a pick is dropped. The flow row shows whoever Elvanto has, or Unassigned.
- **A7** The second-service rule runs in End of night only and covers every new person, so an unpicked first-timer is not listed as unconnected. It also keeps them out of Home's "Not seen" lists. A lifegroup visit does not make the connection, but it does show the student in Health.
- **A8** Overdue shows everyone the login can see, not just the "I am" leader's people. Where the existing rules block Complete, the icon is not offered. Steps with the same number in different flows share a header; a step with no number uses its name.
- **A9** The text is the greeting the app already uses for flow people, with the parent version for a parent's number. The longer sentence in the prototype was only an example.
- **A10** Choosing a category is the tap that completes, since it stands "instead of the tick". Undo covers a slip.
- **A11** Arrival and next-Friday notifications use the first name only, as today. The last name is for the tonight list. The exact next-Friday wording is left to the builder.

Where the operator's statements pull against each other, and the reading taken:

- **T1** "Leader claims behaves exactly as before" against shorter Home rows and hiding "My flow people". Read as: heights change in both modes, hiding is End of night only.
- **T2** "One notification the next Friday morning" against "only once the person is past the consent step". The second wins, so a late move can arrive Friday afternoon or the next day.
- **T3** The brief gives every overdue row a message and complete icon; the later ruling on step 3 removes both. The ruling wins for that step.
- **T4** "Attended a second service" against "first check in post new person form". These differ for someone who came before without a form. Either one is enough, but never the form night itself.
- **T5** Last names on the list against the existing rule that a new person record holds only a first name. The ruling wins, limited by EN-50.
