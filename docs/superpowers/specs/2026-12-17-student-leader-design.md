# Student leader login (design, 17 Dec 2026)

Status: awaiting Tom's yes. Role id stays `leader` everywhere (code, DB, tokens).

## Why

The single-person login becomes the login a student who leads gets: bound by admin to one person, placed in a quad, able to work the door, and able to see its quad's numbers but personal details only for the students connected to it.

## What already exists (so is not built)

- Role `leader` already holds `link:use`, `intake:write` and the four Bus operational permissions, and its nav reaches Check-in, New person, Lifegroup report and Drop home.
- `users.quad` already exists (stored null for this role today).
- The label is already "Leader" in one map (`_ROLE_LABEL_DEFAULTS`); "junior leader" survives in one server message, two help tips and comments.

## Rulings (Tom, 17 Dec)

1. The account is bound to a **Student** record that admin picks; the app makes (or reuses) a Leader record for them.
2. Check-in and New person are the **same screens and the same data as the Junior/Senior logins** (replaces the earlier door-view answer). The person is fixed to the login: no "I am".
3. **Leader quick check-in** also shows for the **check-in login** (widens `checkin` on his word).
4. Stats: **own quad on Home plus Trends**, numbers only.
5. The assigned quad **adds** the person to that quad in Leaders Discipleship Gifts and Lifegroups.
6. **No Lifegroup report and no main Drop home screen.** It only requests a drop home for a checked-in student, like the check-in login: it keeps `bus:lift` and loses `bus:use`, `bus:roster`, `bus:coordinate`. This narrows today's `leader` accounts too.
7. **Home** follows the Junior/Senior Home: the navy hero (name, grade pills, this term, Prev term, Trends), then Birthdays and (when on) Prayers as tiles, then Follow Up. **Nav bar:** Home, Students, Check-in, New person. No More menu.
8. The student picker in Accounts uses the app's own grade and gender pills (`gs-seg`) over a student list; Group is the same pill control.

## Approaches

- **A (picked): keep role `leader`, add a few named rules in `access-control.ts`.** `statsQuad(actor)` (the quad a login's summary numbers are scoped to), and the assigned quad fed into the one place Leaders Discipleship works out a leader's quads. Smallest diff; existing accounts are the same role so nothing forks.
- B: a new role id `studentLeader`. Clean separation, but a migration of role checks, tokens and every `role === 'leader'` branch (about 30) for no behaviour gain. Rejected.
- C: bind the account to the Student only and skip the Leader record. Breaks everything that scopes this login through `Actor.leaderId` (connections, prayers, at-risk, follow-up, Bus My car). Rejected.

## Data change

Migration `0075_leader_student.sql`, additive: `leaders.student_id text null` (the student this Leader record was made for). `LATEST_MIGRATION` bumped. No change for the rename or the quad.

## Behaviour

**Create (Accounts, admin only).** Role "Student leader" shows a student search and a Group select (prefilled from the student's grade and gender). The server then, in order: reuses a Leader record already stamped with that student; else binds an active Leader record with the same folded name (the group import makes one when the student is tagged leader or assistant leader of a lifegroup) and stamps it; else creates a Leader record (name and gender from the student, no grades). The login never has an "I am" picker.

**Archive.** Deactivating or deleting the account sets its Leader record inactive only when that record carries a `student_id`. Inactive = gone from Gifts, Lifegroups and pickers; ID-check entries stay attached to it, so reactivating the record later (a full leader next year) brings the history back. A Leader record with no `student_id` (today's accounts bound to adult leaders) is never touched. Re-activating the account re-activates the record.

**Existing accounts.** Same role, same binding, same connected students. No quad set = no summary numbers, exactly today's Home, until admin sets a group.

## Permission matrix (Student leader)

| Action | Result |
|---|---|
| Own connected students: record, phones, parents, notes, health, call sheet | Allowed (as today); DNC phones only through `dnc.forActor` |
| Any other student's record, phones, parents, notes, health, connections | Refused (404/403, as today) |
| Own message template, prayers, birthdays, at-risk for own students | Allowed (as today) |
| Check-in: same screen and data as a Junior/Senior login (names and grades of all students, check in/out, cancel/undo) | Allowed; record links, phones and notes still only for its connected students |
| Leader quick check-in (leader names + ticked state) | Allowed; also now allowed for `checkin` |
| New person form | Allowed (as today), host = its own leader |
| Request drop home for a checked-in student | Allowed (`bus:lift`) |
| Main Drop home screen, cars, roster, coordinate; Lifegroup report | Refused (removed from this role) |
| Home quad card + per-grade numbers, Trends, lifegroup stats | Own quad only, numbers only; no quad set = refused |
| Other quads' numbers (beyond the ministry block Trends gives every login) | Refused |
| Flow rows, connect/disconnect, leader edits, import, notices send, Leaders Discipleship, Accounts, settings | Refused (as today) |
| `checkin` login | Unchanged except: sees the Leader quick check-in list and may check a leader in or out |

## Code touched

- `access-control.ts`: `statsQuad` + `assertStats`, the three Bus actions and the lifegroup-report reach removed from `leader`, rename of the one message. No role checks added elsewhere.
- `account.service.ts`: `studentId` on create, quad kept for `leader`, the archive rule.
- `link.service.ts`: the leaders list returned to the check-in login and leader rows allowed for its check-in/out; lifegroup report refused for `leader`. The Student leader's check-in read is unchanged.
- `overview.service.ts`, `trends.service.ts`, `lifegroup-stats.service.ts`: scope through `statsQuad`.
- `id-check.service.ts` (+ the Lifegroups read): union the assigned quad into a leader's quads.
- SPA: labels, Accounts form (grade/gender pills + student list + Group pills), Student leader Home through the shared hero, its four-item nav, quick check-in button for the check-in login. `sw.js` -> `ysc-v220`.
- Tests: `student-leader.matrix.test.ts` (written first), `checkin.allowlist.test.ts` and `checkin.role.test.ts` updated for ruling 3.
- Docs: CLAUDE.md Roles, `src/services/CLAUDE.md`, `roles-terms.md`, `id-checks.md`, `security.md` (accepted: door login sees leader names), `leader-handout.md` if it names the login.

## Review

One reviewer: deep, Opus, whole branch diff, before the ship. Then one phone-width screenshot run.

## Open (my calls, correct me)

- Archive always sets a student-made Leader record inactive, even if Elvanto still tags them leader of a lifegroup; the next group import decides whether it comes back (to verify in build).
- Leader quick check-in for the door login shows leader names and whether each is in, nothing else.
