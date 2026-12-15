# End of night Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development (Tasks 1-6 were built inline before 16 Dec evening, then reviewed as one lane), with superpowers:test-driven-development per task.

**Goal:** A second new-person mode, "End of night": one-tap follow-up picks on Friday night that reach the flow row a week later, an Overdue list, and 20% shorter Home rows.

**Architecture:** A pick is a `new_person_leaders` row with `how: 'pick'`. It survives matching. A sweep copies it once to `link_flow_assign` when the person's New People flow row leaves step 0, makes the connection once they attend again, and a once-only push goes the next Friday morning. The SPA draws from the existing `/intake/new-people` summary and `/link/flows`.

**Tech Stack:** TypeScript/Express, Vitest, Supabase SQL migration, one-file SPA.

**Spec:** `docs/superpowers/specs/2026-12-16-end-of-night-design.md` (from the operator's brief and rulings; written after Tasks 1-6, without reading their code, so the build is checked against it).

## Trace (door form to flow row)

1. Door Send -> `onSent` -> `new_people` (first name, `name_key`; the last name was NOT kept, so the list could not show it).
2. Pick -> `new_person_leaders`. Survives the match and 400 days.
3. Roster push -> `rematch` -> `person_id`, then `student_id` -> `handOver` writes `connections` at once.
4. Flows push -> `link_flow_people`. It deletes `link_flow_assign` rows with no matching person, so a pick cannot be written early.
5. **Gap:** nothing copied 2 to `link_flow_assign`. Today the follow-up leader is lost at step 4.
6. **Second service:** not true today. Health and Connection show anyone with one attendance (`svcAttended > 0`), and step 3 connects before any second visit.

Migration 0074 is needed for: `new_people.last_name`, `new_person_leaders.flow_at`, `'pick'` in the `how` check, `'newp_follow'` in the `prompt_sends` kind check.

## Global Constraints

- "Leader claims" behaves exactly as before. Every change is gated on `modules.newPersonFollowUp === 'night'` (default `'night'`) or on `how === 'pick'`. Existing claim tests only gain `newPersonFollowUp: 'claims'` in their setup.
- Site time always (`structure.timeZone`, `serviceDayOfWeek`). Opens 20:00; Overdue closes 24:00.
- Names: early record, DNC-held name key or DNC student = no name, never a reason why. DNC: no carry-over, no push.
- No LINK_REV change. Migration additive. SW `ysc-v218`. `esc()` all user data. Fictional names only. No 44 px minimum.
- Quad logins: only their own quad's people and in-scope leaders, checked on the server.

## Review Focus

- A leader re-picks A -> B -> A: A is live again, B is let go, one live row (Task 2).
- An admin changes the assignee in Flows before or after the carry-over: the change is never overwritten (Task 3).
- The person moves steps late (Friday night, Saturday) or never: next allowed morning, or no push (Task 4).
- A returning person who is already in app: connected at once, not hidden from Health (Task 5).
- The phone is left open on Home across 8:00 pm and midnight: the cards change without a reload (Task 7).

## Lane A: server (Opus, inline)

### Task 1: setting, migration, record
Files: `0074_end_of_night.sql`, `schema-version.ts`, `ministry-config.ts`, `entities/new-person.ts`, both new-person repos, tests `new-person.repository.test.ts`.
Produces: `modules.newPersonFollowUp: 'claims' | 'night'`; `NewPerson.lastName: string | null`; `NewPersonLeader.how` includes `'pick'`; `NewPersonLeader.flowAt: string | null`; `patchLeader({flowAt})`.
- [ ] Test: last name round-trips, and is nulled with the first name on match and at 30 days.
- [ ] Test: config with no key parses as `'night'`.
- [ ] Implement, run, commit.

### Task 2: the list and the pick
Files: `new-person-rules.ts`, `new-person.service.ts`, `new-person.night.test.ts` (new).
Produces: `listDay(now, tz, svcDow): string` (the service date whose 20:00 last passed); summary gains `night?: { tonight: boolean; rows: { id; name; grade; gender; quads; leaderId: string | null }[] }`; `POST /:id/assign` takes `{ leaderId: uuid | null }` in night mode from quad, quad oversight, all-quad oversight and admin.
Rows = records whose service day is in `(listDay-7, listDay]`; picked ones only while `today === listDay`; sorted by name, nameless last. Never sent to check-in or junior logins.
- [ ] Tests: 19:59 no list / 20:00 list; unassigned stays to next Friday 19:59 and is gone at 20:00; picked gone after midnight; quad scope (other quad 404s and sees nothing); DNC-held and unfinished have `name: ''` and no flag; out-of-scope leader refused; A -> B -> A; null clears; check-in gets no `night`.
- [ ] Tests: night mode: accept and reassign refused, pick sends no feed row and no push, no Saturday nudge, unfinished form sends no "check with the host" row for a pick.
- [ ] Implement, run, commit.

### Task 3: carry-over
Files: `new-person.service.ts` (`carryPicks()`), `sync.service.ts` (after a flows push), `container.ts`.
Rule: live `pick`, `flowAt` null, `personId` set, not DNC, a New People flow row past step 0 -> `setFlowAssign` unless an assignment newer than the pick exists; then stamp `flowAt`. Also runs after a roster rematch and after a pick. Never throws.
- [ ] Tests: waits during step 0; carried after; a manual change is kept; DNC not carried; once only.
- [ ] Implement, run, commit.

### Task 4: the Friday push
Files: `new-person-alerts.ts`, `alert-run.service.ts` (`newp_follow`, a OnceKind in `ALWAYS_RUN_KINDS`).
Rule: carried pick; today >= first service day after the record's; site time between `consentCutoff` and 21:00; record under 30 days old; goes to the flow's current app assignee; claimed once per record. Body = first name + grade, opens My flow people on Home.
- [ ] Tests: 08:59 / 09:00; not before Friday; late move goes next morning; reassigned before = new leader only; second run sends nothing; DNC none.
- [ ] Implement, run, commit.

### Task 5: second service
Files: attendance repos (`lastAttended(ids): Map<id, ymd>`), `new-person.service.ts` (`firstVisitIds()`), `student.service.ts`, `overview.service.ts`, `container.ts`.
Rule (night mode, not returning): until an attended service is dated after their first night, the student view carries `firstVisit: true`, overview does not count them, and a pick makes no connection. The sweep connects them afterwards.
- [ ] Tests: first night ticked = hidden and unconnected; second service = shown and connected; first check-in later with no first-night tick = shown; returning = at once; claims mode unchanged.
- [ ] Implement, run, commit.

### Task 6: quad logins change the assignee, and the whole chain
Files: `link.service.ts` (`assignFlow`, `flows().leaders`), `end-of-night-chain.test.ts`.
- [ ] Tests: night mode quad reassigns own row, other quad's row refused, DNC row answers "not in this flow"; claims mode still refuses; `reassignStep` still admin/oversight.
- [ ] Chain test over the real API and stand-in console: Friday form -> 20:05 pick -> roster push -> flows push at step 0 -> flows push at step 1 -> `GET /link/flows` shows the picked leader -> Friday 09:00 push once.

## Lane B: Home UI (Sonnet)

### Task 7: cards, rows, setting
Files: `public/index.html`, `public/sw.js`, `src/tests/end-of-night.spa.test.ts`, `scripts/screenshot-run.js` (Playwright path).
Consumes: Task 2 `night`, Task 5 `firstVisit`, Task 6 `leaders` on `/link/flows`.
- [ ] Measure `.fu-row` and My flow people rows at 390 px in the real app, before.
- [ ] Tests then code: card A; Overdue; hidden My flow people Friday 20:00-24:00; setting; claim UI hidden in night mode; `_hasAttended` false for `firstVisit`; 8 pm / midnight redraw.
- [ ] Measure after (about 20% shorter, nothing clipped).

## Last step: show the operator

### Task 8: screenshots of the three moments
After every review fix is in. Memory mode, fictional names, the real app and the real server, 390 px phone width at 2x.
Files: none in the repo; pictures go to `wt/eon-proto/final/`.
- [ ] `1-notification.png`: the "someone's here" alert a leader gets when a new person arrives. Title and body come from the payload the server really sends. It is drawn on a lock screen and labelled "drawn, real wording": a phone's own notification cannot be captured here. Add the real Notices feed row it makes.
- [ ] `2-home-assign.png`: Home on a Friday after 8 pm, "Who came tonight to connect" with one person picked (green) and one not, Overdue collapsed below.
- [ ] `3-flow-complete.png`: Overdue open with Step headers; a tick tapped with its Undo showing, and a step 3 row with Inactive chosen and its reason box.
- [ ] Look at each picture; nothing clipped, no real name. Send all three to the operator with the final report, then ask about shipping.

## Review matrix (4 reviewers)

| What | Depth | Model |
|---|---|---|
| Lane A | deep, combined | Opus |
| Lane B | standard, combined | Sonnet |
| After merge: seam review | once | Opus |
| After merge: quality pass (thermo-nuclear) | once | Sonnet |
| Ponytail, Impeccable, screenshots (phone/iPad/PC), personal data scan | once each, inline | - |

Docs: `CLAUDE.md`, `new-person.md`, `consent-flows.md`, `open-items.md`, services and migrations `CLAUDE.md`, `DEPLOY.md` rollback note. Stop before ship.
