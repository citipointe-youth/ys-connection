# Bus page strip-back: design (YS Connection)

Date: 8 Dec 2026 · Owner: Thomas · Status: **design approved, all rulings in.** Three parts: (1) Bus strip-back, §1-9, variant B; (2) Accounts: Retired collapsed, §10; (3) check-in account, §11.
Copy this file into the YS repo as `docs/superpowers/specs/2026-12-08-bus-simplify-design.md` when you start the spec → plan.

Approved prototype (clickable, variant B is the build target; A and C are the rejected options): https://claude.ai/artifact/XBSXG3eSmc26p6yPYCTdHo, source `C:\dev\bus-simplify\proto\index.html`. Background papers: `C:\dev\bus-simplify\BRIEF.md`, `council\*.md`, `council\VERDICT.md`, `DECISIONS.md`. Check-in account prototype (approved with the §11 changes: the name step is "Your name" only; "Request drop home" replaces the per-row Lift; ignore its "already here?" hints): https://claude.ai/artifact/MqU5GTKtwc2bLyNyH3mzcX, source `C:\devus-simplify\proto-checkin\index.html`. Prototypes show layout and flow; the real app's look (tokens, components) wins where they differ.

## 1. Intent and why

Bus Ministry (drop-home lifts after Friday youth) feels overwhelming to youth leaders who don't understand the process. Live use over 9 Fridays shows what's real: 5-21 riders a night, 2-7 leaders adding riders, cars sorted by 2-3 leaders talking it through (a similar core each week, kids they know in their car). On 3 of 8 nights with riders, nobody placed anyone in a car in the app. Lock, charter bus, dropped elsewhere and trips on other days were never used. Own car and Undo were used once each. Drop-off was ticked on one night only.

Goal: pull Bus back to a minimum core. It matches how the team already works, automates what needn't be a choice, and hides or deletes the rest. Success means a new leader can open Bus on a Friday and do their one job (add a lift, drive, or sort cars) without being shown anything else.

### Goals
- Three jobs, each obvious: **door** (add a lift at check-in), **driver** (my car tonight), **sorting** (the 2-3 leaders who place kids, ~9 pm).
- Kids land in a sensible car with no action (carry-over). Sorting is "tap kid, pick car".
- Safeguarding rules stay but are passive warnings, never blocks.
- Two small helpers for busy nights: **Fill empty seats** and **Suggest moves**.

### Non-goals
- No change outside the Bus page and its entry points (Home tile, check-in lift prompt, Setup > Modules, Admin for unmatched forms).
- No new notifications or texts. The app never sends texts itself.
- No redesign of Past, Forms (consent hub) or Bus settings beyond moving them under More.

### Anti-goals (failure even if it "works")
- Any new screen, tab or setting a leader has to learn to get through a normal Friday.
- Losing the girl / female-leader rule's enforcement now that the whole-night Generate solve is gone (see 6.3).
- Breaking phones still running cached ysc-v203 (they call the old routes).
- Losing logged trips or car logs (Past keeps 3 years).

## 2. Constraints (hold these)
- Compact UI: no 44 px rule, no bigger buttons, one line per row where possible (Thomas's standing rule).
- Place IDs only. No coordinates stored. Google gets place IDs and numbers only; `routing.google-requests.test.ts` guards the request keys.
- QLD child-safe context. Privacy: everyone on the board sees **name + suburb**. Street address and phone appear only in **My car**, for the car you are driving, and in the address confirm, for the one student being added (the door must check it). **Enforce this on the server for every login** (review ruling Q1). Today it holds only because junior logins are redacted (`isRedactedLeader`), and giving every login every Bus permission would switch that off. The **Map** stays for everyone, with pins labelled name + suburb only. Thomas accepts that a pin shows roughly where a student lives.
- Words on screen: **"student"** and **"leader"** only. Never kid, rider, person or adult (review ruling Q3). The prose in this doc says "kid" for short; the UI must not.
- Never drop DB columns (pref_grades precedent).
- Keep old `/bus/*` routes that ysc-v203 phones call until after a service-worker bump plus one Friday. Server deletes go in a later round.
- Docs before ship: update `docs/areas/bus.md` in the same branch.
- Ship blockouts: Fri 17:30-20:00, Sun 10:00-12:00.

## 3. Approaches considered (Thomas picked B)

| | Shape | Trade-off |
|---|---|---|
| A Safe | Today's page, three tabs (Tonight · Cars · My car), kids as rows, tap kid then tap "Move here" on a car | Least change, but keeps a separate list tab and lots of rows |
| **B Middle (picked)** | Two views: **Board** + **My car**. Kids as chips, a "Move to" tray, a sticky bottom action bar | One place to sort and add; chips fit a whole car on one or two lines |
| C Radical | No Bus page for door/driver (Home card + check-in only); one "Sort lifts" page with a column per car | Fewest taps, but drivers lose a stable place and lanes scroll sideways on phones |

Rulings on the prototype (P1-P12): B overall; move via tray (P2); chips (P3, with changes below); action bar at the bottom (P4); driver view inside Bus, with the Home tile linking straight to it (P5); **no Late line** (P6); Suggest swaps wording and cap OK (P7); Log & navigate as one button OK (P8); Log a lift fields OK (P9); check-in Yes then confirm address OK (P10); Charter bus as a module switch OK (P11). After the builder check and the wording review (Opus, `review\WORDING.md`): Q1 server-enforced privacy + Map for everyone (section 2); Q2 one kind of car (5.2); Q3 "student"/"leader" everywhere, and the rest of the wording review accepted (section 9 is the final wording).

## 4. Who can do what

- **The bus coordinator role is deleted.** Every login gets every Bus operational permission: add, move, set up cars, Fill empty seats, Suggest moves, log. Thomas's rationale: people don't press what they don't understand, and everything is logged.
- Delete with it: the `bus:coordinate` / `bus:roster` split for operational actions (in `access-control.ts` every role that can open Bus gets them), the `coordinatorLeaderIds` picker in Bus settings, the read-only Assign view, the quad Simple-logins exception in `canWithConfig`, the `?owner=` gate on removing another leader's car, and the junior "My car only" mode (the junior login has no Students tab and lands on Car setup).
- Keep **admin/oversight only**: Past (`bus:analysis`), Bus settings, Forms (consent hub). These move into a **More** menu.
- **Adding** reverses SY-04: any login can search and add any student or a walk-in guest, seeing name + suburb only. SY-03 redaction (name + suburb) stays the board's rule for everyone.
- Bus uses the device's app-wide **"I am"** leader (`getMyLeaderId`). It asks only if that is unset. Remove Bus's own "Who are you / Not you".

## 5. Screens (variant B)

### 5.1 Entry points
- **Home tile** (`_busHomeTile`): unchanged for most people ("12 students · 2 cars"). For a driver on a running car tonight it reads "You're driving Frogs Van · 5 students" and opens straight to **My car** (P5).
- **More menu** item (`index.html` ~3972): unchanged.
- **Landing:** a driver on a running car tonight lands on My car. Everyone else lands on Board. The junior login never lands on Car setup.

### 5.2 Board (one screen: what was Students + Car setup + Assign)
Top to bottom:
1. Title "Bus · Fri 11 Dec", then a two-part switch: **Board · My car**. If you're not on a car tonight, the second part reads **I'm driving tonight** and opens a pick-a-car sheet.
2. Summary line: "**12** students · **3** need a car · **3** seats left".
3. Search box: "Search a student to add a lift". Recent riders rank first, each with a hint like "Rode 3 Fridays ago". Last row: "+ New person" for a walk-in (name, gender, grade, address). Tapping a student opens the address confirm (5.4).
4. **Needs a car** block (what the code calls Unassigned): kid chips.
5. One block per running car: colour dot, name, `n/seats`, leaders, on/off switch, edit (✎), passive warning chips, then kid chips.
6. Links "+ car" and "More".
7. Sticky bottom bar: **[Fill empty seats (N)] [Suggest moves] [Map] [Suburbs]**.

**Chips (P3):**
- A chip shows name + grade (e.g. "Sam L Y9"), with a pink or blue outline for girl or guy.
- In every block, chips are sorted **girls first, then guys; within each, youngest grade first** (then by name).
- The **Suburbs** toggle in the bottom bar makes chips taller and adds the suburb on a second line. It is off by default. Remembering it per device is the builder's call.
- Whether the toggle is on or off, tapping a chip opens the **Move tray**, which always shows the suburb: "Move **Sam L** (Mansfield) to: [Frogs Van 3 left] [YA Van 1 left] [Needs a car] ✕". A full car is greyed out. A hand move is final: nothing auto-moves that kid later.

**Late line: none (P6).** Lift-prompt yeses just appear in Needs a car (or their carry-over car).

**Off cars** live under More ("Cars tonight" with on/off switches). Turning a car on pulls back any Needs-a-car kids whose last car it was (rule check applies). Turning it off sends its kids to Needs a car.

**Car setup collapses:**
- Last week's cars and leaders carry over (`ensureRun`, today's behaviour).
- **One kind of car** (review ruling Q2). "+ car" adds a car that carries over to next week like the others; switch it off when it's not needed. The separate tonight-only "own car" goes from the UI. Existing own-car rows stay readable in Past; never drop columns.
- "+ car" is a sheet: name, seats for students, last stop (optional), first leader with gender.
- The edit sheet holds seats, Ends at and leaders.
- Changing a car's leaders = tapping the leader chips on the car (as today's Car setup), done inside the edit sheet or on the block. Which of the two is the builder's call.
- Delete: Leader pool UI, Own cars section (folded into "+ car"), the seat-totals header, the "Needs 1 more leader" chip.

### 5.3 My car (driver)
- Header: car name + leaders. A warning line if any rule is broken.
- **[Log & navigate]**, full width, primary. One tap saves the car log (riders, leaders, warnings, time) and opens Google Maps with the stops in order. There is no separate save button and no separate log link.
- Stops: number, name, street address, **Call** (the student's own mobile, `s.mobile`, Q10), and a **drop tick** per kid. Below them, one **All home ✓** that ticks everyone.
- "Add a note" (folded, optional).
- "Edit stops" sheet: ↑/↓ reorder plus **Optimise**. This replaces the arrows on the list.
- A **More** row with "Log a lift on another day" and "My past car logs". "All cars" goes, because the Board shows every car.
- Delete: Day picker, trips on other days, Dropped elsewhere, edit drop time, Remove trip, "Who are you / Not you".
- A car that drove with no log shows "no log" on its Board block (after its run) and in Past. No push alerts.

### 5.4 Adding a lift: address confirm (P10, Q12)
- The check-in lift prompt (`_busLiftAsk` / `_busLiftSheet`, fired from check-in at the `/*BUS-HOOK*/` line) stays as today: it pops up on the Check-in screen right after Check in for a student who has ridden in the last 8 weeks.
- The prompt becomes one question with **Yes / No** ("Lift home tonight?"). The "has had a lift in the last 8 weeks" line goes.
- **New:** Yes no longer saves straight away. It opens an **address confirm** step: the last address pre-picked as a radio, a one-tap **Confirm**, or **Change address** (the existing Google place pick). Then it saves.
- The same confirm sheet is used when adding from the Board search. There are no name-only adds anywhere.
- Server: today `POST /bus/lift {personId, lift:true}` drops the kid into tonight's Unassigned with no address. It needs to accept the confirmed address (place ID) and run the carry-over placement (6.1). Keep the old body shape working for cached phones (no address = last known address, as today).

### 5.5 Log a lift (replaces trips on other days)
- A sheet with: Day (date input, today back 14 days), Kids (search, chips), Who drove (defaults to "I am"), Note, Save.
- No stops, route or car setup.
- It shows in Past like a car log. Logged trips already in the DB stay readable in Past.

### 5.6 More menu (Board)
- Admin/oversight only: **Past**, **Forms**, **Bus settings**.
- Everyone: **Cars tonight** (on/off) and **Log a lift on another day**.

### 5.7 Charter bus (P11)
- **Setup > Modules**: add a "Charter bus" switch under the Bus Ministry switch, shown only when Bus is on. Off by default.
- On: the Board shows one **Charter bus** block (drop-off address, students, and "Over by N" only when N > 0).
- Turned off with a bus already set up: the bus is hidden and its students go to Needs a car (my call; none exist in live data).
- Off: no bus wording anywhere (today's "Charter bus" tick in the vehicle edit sheet goes).
- Keep the code paths (`kind:'bus'`, `fixedCarIdsOf`, `syncBusRiders`). They are hidden, not deleted.

### 5.8 Consent
- The consent banner, "Check for new consent forms" and "Forms we couldn't match" leave the Bus page.
- The new-forms check runs on its own (the builder picks the trigger: on Bus load, on a schedule, or both).
- Unmatched forms show to admin only, on the Admin page.
- "No bus consent 2026" stays as a passive warning on the kid's car.

## 6. Behaviour

### 6.1 Carry-over placement (new default)
When a kid is added (search, walk-in, or lift prompt), they go into the car they rode in last time if all three hold:
- that car runs tonight;
- it has a free seat;
- the rule check passes (a girl needs a female adult in the car).

Otherwise they go to **Needs a car**. A walk-in or first-time rider always goes to Needs a car. `recentRides()` already knows the last car.

### 6.2 Fill empty seats (was Generate; kept per Thomas, for busy nights)
- Places **only Needs-a-car kids** into free seats on running cars, including a car just added. It **never moves a placed kid**.
- It respects the female-leader rule, then groups like with like (same gender) where it can. Route-aware placement, reusing the solver on just the Needs-a-car kids, is preferred if cheap. That is the builder's call.
- The button label carries the count it can place: "Fill empty seats (3)". It is disabled at 0.
- After a fill, a toast reads "3 placed · Undo". Undo restores exactly that fill.
- Delete: full Re-generate, Unassign all, Pin/Unpin, Lock, the Routes header button and analysis screen, Try +N cars.

### 6.3 Suggest moves (new, Thomas's idea; named "Suggest swaps" in the prototype)
- Runs **on tap only**. It lists **at most 3** single-kid moves into an existing running car. Each must save **at least 5 min** of the longest drive. Both numbers are knobs in Bus settings, admin only. No move may break a rule.
- Each row is one plain sentence plus [Move] [✕]: "Move **Eli W** to YA Van: saves ~9 min. He lives 3 min from Zoe H."
- When nothing qualifies: "Looks good, no big savings."
- Nothing moves until Move is tapped. A suggestion is never stored.
- Suggested method (from the council; the builder verifies): reuse `analysisSolve` / `analysis()` detours, take the top ~5 detour kids, make one `computeRouteMatrix` call (~150 elements), insertion cost = t(a,kid)+t(kid,b)−t(a,b), net saving = detour − insertion, rank by makespan saved. Verify the matrix caps and pricing before committing to it.
- **Rule enforcement now lives in three places**: carry-over, Fill empty seats and Suggest moves.
- All three enforce the girl / female-leader rule (hard). None places a student in a car with no leader. Where another seat works, they avoid creating a "1 leader alone with 1 student" warning. Missing consent is a warning only (my call).
- "Change address" in the address confirm saves as the student's address for future weeks, the same as today's Fix address (my call). With the whole-night Generate gone, `buildFleetProblem`'s `allowedVehicles` is no longer the only guard. Hand moves keep their passive warning only.

### 6.4 Warnings (passive, everywhere cars show: Board blocks and My car)
- "1 leader alone with 1 student". This is the only two-leader rule (Q9).
- "Girl needs a female leader".
- "No bus consent 2026: <name>".

## 7. Build order (from the council's SAFE-BUILD seat)
1. **Round 1, SPA plus small server changes, no migration if avoidable:**
   - Board / My car UI;
   - role and permission collapse;
   - carry-over on add;
   - lift Yes with address;
   - Fill empty seats as a Needs-a-car-only fill;
   - Suggest moves;
   - Log a lift;
   - charter module switch;
   - consent check moved;
   - hides of every deleted control.

   Old routes stay. Bump the service worker.
   - **Retired collapsed (§10):** a few lines; fold it into any lane.
   - **Check-in account (§11)** is its own lane. It is auth/PII: one deep **Opus** reviewer, then the PII scan. It shares the address-confirm sheet and the `/bus/lift` changes with the Bus lane, so build those once (Bus lane first, or one shared task) and don't duplicate them. Its route allowlist test (§11.3) must pass before merge.
2. **Round 2 (after the SW bump plus one Friday):** delete the server routes and code nothing calls any more (Pin/Lock/Unassign-all/Re-generate/Try +N/trips-on-other-days writes). Never drop columns. Logged trips stay readable in Past.

## 8. Left to the builder
- Exact API shapes and whether any migration is needed (aim for none in round 1).
- Fill empty seats' placement method (6.2) and Suggest moves' exact algorithm (6.3), within the stated limits.
- Where leader chips are edited (block or edit sheet), and whether Suburbs is remembered per device.
- Trigger for the automatic consent-form check.
- How a car's run is judged "over" so "no log" shows (e.g. after Ends at or after 10 pm).
- Test plan, review matrix and reviewer count (owner's standing rules: one combined reviewer per lane, gates once after merge, phone screenshot run).

## 9. Words on screen (final, after the wording review)
Use only "student" and "leader" for people. Australian English.

Board: "Bus · Fri 11 Dec" · "Board" · "My car" · "I'm driving tonight" · "12 students · 3 need a car · 3 seats left" · "Search a student to add a lift" · "Rode 3 Fridays ago" · "+ New student" · "Needs a car" · "No students yet." · "Everyone has a car." · "+ car" · "More" · "Fill empty seats (3)" · "Suggest moves" · "Map" · "Suburbs" · "Move Sam L (Mansfield) to:" · "3 left" · "Full" · "3 placed · Undo"
Suggest moves: "Suggest moves" · "Move Eli W to YA Van: saves ~9 min. He lives 3 min from Zoe H." · "Move" · "Looks good, no big savings." · "Nothing moves until you tap Move."
Warnings: "1 leader alone with 1 student" · "Girl needs a female leader" · "No bus consent 2026: Eli W" · "No log"
My car: "Log & navigate" · "Log saved 9:31" · "Call" · "All home ✓" · "Add a note" · "Edit stops" · "Optimise" · "Done" · "Log a lift on another day" · "My past car logs" · "You're not driving tonight." · "Which car are you driving?"
Lift prompt: "Lift home tonight?" · "Yes" · "No" · "Confirm Zara K's address" · "Change address" · "Confirm" · "Zara added · Needs a car"
Log a lift: "Log a lift" · "Day" · "Students" · "Who drove" · "Note" · "Save" · "Add at least one student." · "Lift logged · Tue 1 Dec · 2 students"
Car sheet: "Add a car" · "Name" · "Seats for students" · "Last stop (optional)" · "Leader"
Home tile: "12 students · 2 cars" · "You're driving Frogs Van · 5 students"
Settings: "Charter bus" · "One bus to a single drop-off" · "Only suggest moves that save at least 5 min" · "Over by 2" (only when over)

The full table with reasons is in `C:\dev\bus-simplify\review\WORDING.md`. Where it and this list differ, this list wins (it applies Thomas's "student/leader" ruling).

## 10. Also in this round: Accounts screen
- In Accounts, the **Retired** group starts **collapsed** ("Retired (N)", tap to open). Today it is always open (`public/index.html` ~8147-8149, the `retired` role-group). A native `<details>` is enough.


## 11. Also in this round: check-in account

**Intent.** One shared, low-access login that Thomas creates and hands to a student leader, who signs in on their own phone at the door. It can check students in, add a new person and ask for a lift. A free-text name typed at sign-in goes on everything it does, so the audit trail shows who did what. **Thomas's steer: a simple, low-code addition. Reuse what exists; build as little new as possible.** Prototype: `C:\dev\bus-simplify\proto-checkin\index.html`.

**Anti-goals:** a second check-in screen; a new admin page; a list of names to pick from; anything the account can reach by changing the URL or calling the API directly.

### 11.1 Decisions (Thomas, 8 Dec)
1. **A real role, `checkin`, enforced on the server.** A fifth entry in `ROLE_PERMISSIONS` (`src/services/access-control.ts:36`), alongside leader, quad, oversight and admin. Only admin creates one, in Accounts as a role choice; normally there's just one.
2. **It sees the Check-in screen only, plus the new-person form opened from it.** No Home, Students, Connect, More or bottom bar. A thin line under the header reads "Checking in as Jess T · Change · Sign out".
3. **Name step.** After the password comes a required First name + Last name step (free text). Card heading is just **"Your name"**: no question, no explanation line (C1). "Change" asks again; a phone that gets handed on starts saving the new name from then on.
4. **A student shows as name, grade and gender**, plus checked-in status tonight. No phone numbers, parents, notes, groups, leaders, health, consent or history.
5. **"Signed in tonight (N)"**: name, grade and time, newest first. It does not show who checked each person in.
6. **Lift.**
   - The existing prompt still fires after check-in (rode in the last 56 days).
   - **No Lift button per row** (C3). Instead, one **"Request drop home"** button sits under "+ First time here". It opens a name search, and picking a student goes to the address step. If that student isn't checked in yet, it asks "Check Zara K in too?" [Yes] [No] first.
   - Both the prompt and the button open the bus design's address step (§5): last address pre-picked, Confirm or Change.
   - *My call:* "Request drop home" shows for every login on the Check-in screen when Bus is on, not just this role. That's one less role branch, and it's the same door job.
   - This is the only place the account ever sees a street address, and only for that one student.
   - After saving, the account can't see the address again; the confirmation toast offers Undo.
7. **New person**: today's form, unchanged (it has no "already here?" hints; the door search covers that). The account can't edit an existing person. It must respect the **"Grade and gender first"** module option (`modules.newPersonEarly`, `index.html:9244`, `11727`) exactly as it does for leaders (C2). Reusing the form unchanged gives that for free; check it in a test.
8. **The sign-in ends at midnight** on the night it was made.
9. **Sign-in works only on youth nights, from 4 pm.** Outside that window the login card says "Check-in opens on youth nights from 4 pm." Admin can change the password at any time.
10. **Audit trail: no new screen.** Wherever admin already sees who did something (check-in history, the link log, bus Past), it reads "Jess T (check-in login)".
11. **Under-18 student leaders may use it.** Thomas's safeguarding call: these names are already seen at the door.
12. **Full address on the drop-home step, no view logging.** Any student checked in tonight can be looked up, so the account could read peers' addresses one at a time. Thomas accepts this: the people rostered on are trusted, and simple wins.
13. **No leaders.** The account can't check in leaders, and the server leaves leader rows and names out of its responses. Leaders use their own logins.

### 11.2 Reuse map (the build should be mostly these)

| Need | Reuse | New code |
|---|---|---|
| Role + permissions | `ROLE_PERMISSIONS`, `can()` | One new role entry with a short action list. `USER_ROLES` (`src/core/types/enums.ts:84`) and the hard-coded role enum in `account.service.ts:30` gain `checkin`. No migration (`role` is plain text, no check). Accounts SPA lists too: `_accRowHtml` live list (~8071), `roleOrder` (~8120, else it lands in Retired), `_accRoleOptions`, role labels/tips. |
| Locked to Check-in | The junior-leader page bounce in `render()` (`public/index.html:4135`) | One line: role `checkin` → only `link-checkin`, anything else → `go('link-checkin')`. `_navItemsBase` already returns `[]` for an unknown role; hide the menu button only if still shown. |
| Name step | The `renderMustChangePassword()` gate and layout (`index.html:4126`, `4503`) | `if (role==='checkin' && !doorName) renderDoorName()`: one small card, name kept in sessionStorage. |
| Who did it | `leaderName` on link rows (`src/services/link.service.ts:960`), the "I am" slot | The API wrapper sends the name (`encodeURIComponent`) in one header on this role's writes. The adapter validates it (1-60 chars, `NewNamesSchema.displayName` rules) and sets `ctx.displayName = "<name> (check-in login)"`; every writer already falls back to `displayName` (`resolveLeader`, bus `whoLabel`). Fix cancel/undo log rows to fall back too (`link.service.ts:1047,1071`). Queued door taps carry the name stamped at tap time. |
| Check-in screen | `renderLinkCheckin` / `_lkPaintDoor`, unchanged | Hide "Check in leaders" and the service Change button for this role; add the header line. |
| Tonight's list | The existing "Checked in · N" list | Nothing. |
| Request drop home | The door's own search (`_lkSearchHtml`) inside a sheet, then the address step | One button under "+ First time here", plus the "Check in too?" step when the student isn't in yet. |
| Lift + address | `_busLiftAsk` hook (`index.html:12903`), the bus design's address-confirm sheet, `/bus/lift` | Allow `/bus/lift` (and undoing its own lift tonight) for `checkin`. The only street address returned to this role: the last address of the one student asked about. |
| New person | `nyOpen()` form + intake route, unchanged | Host field = the door name (no "I am" picker). |
| Midnight end | `login()` token signing (`auth.service.ts:192`) | For `checkin`: ttl = time until Brisbane midnight. `changeOwnPassword` refuses `checkin` (extend the quad `SHARED_PASSWORD` branch, `account.service.ts:229`) so it can't lock the login or mint a 12 h token. |
| Youth nights from 4 pm | `isServiceDay` + `structure.timeZone`, as bus `liftNight` uses (`bus.service.ts:646`) | Login refuses `checkin` outside 16:00-23:59 on a service day, and only **after** the password checks out (keeps the uniform login error). |
| Undo a check-in | Existing undo + `owns()` (`link.service.ts:1034`) | Nothing. As on every door login, it can also check anyone out. Accepted. |
| Undo a lift | none today | `POST /bus/lift {personId, undo:true}`: tonight only, only while still in Needs a car and added by this login. |
| Signed-in time | none for door check-ins | Add `at` (outbox `createdAt`) to `ActionView`; rows without one go last, no time. |

### 11.3 Server: lock it down (the important part)
The builder check (`review\CHECKIN-BUILDER-CHECK.md`) found that route `scope` labels don't enforce anything, so the action list alone isn't enough. Do all of these:
1. **Route allowlist (B2).** Give `Route` an `allowCheckin?: true` flag, checked in `express-adapter.ts:176` like `allowMustChangePassword`. Flag only: `GET /auth/me`, `POST /auth/logout`, `GET /settings`, `GET /link/checkin`, `GET /link/status`, `POST /link/batch`, `GET /link/actions`, `POST /intake/new-youth`, `POST|GET /intake/new-people`, `DELETE /intake/new-people/:id`, `GET|POST /bus/lift`, `GET /bus/places/*`. **One test** loops over `buildRoutes()` and expects 403 for `checkin` on every route that isn't flagged. Inside `/link/batch`, `checkin` may send only `checkIn`, `checkOut`, `firstTimerCheckIn`, `doorSearch` and the undo/cancel/identity kinds.
2. **No `?as=` for this role (B1).** `selfLeaderId` returns null for `checkin` and bus `allowed()` uses `can()` alone for it. Today `?as=<coordinator id>` (ids readable from `GET /settings`) would open the full Bus board. Don't rely on §4 deleting coordinators first.
3. **New action `bus:lift` (B3)**, given to every role including `checkin`; `checkin` does **not** get `bus:use`. `/bus/lift`, its address read and the place autocomplete gate on `bus:lift`.
4. **Lift for anyone checked in tonight (W7).** From "Request drop home", `lift()` accepts any active student checked in tonight (`effectiveCheckState`), not just recent riders.
5. **Address read (C3).** New `GET /bus/lift?personId=` returns the newest address, only for a student checked in tonight, only under `bus:lift`. It shows the full street address to `checkin` (Thomas, 8 Dec: rostered student leaders are trusted, an accepted risk; **no logging of views**).
6. **Strip from `/link/checkin`** for `checkin`: the `leaders[]` array and people with `leader: true`. From `/link/actions`: `leaderName`, `login`, and anything not today. The door search returns through `/link/checkin`, so one PII test covers both.

### 11.4 Left to the builder
Exact action names; the header's name; how Accounts offers the role (one more option in the role select). **Review:** this lane touches auth and personal data, so it gets one deep **Opus** reviewer, plus the PII scan gate.
