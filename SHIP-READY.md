# SHIP-READY: flows / consent hub / console move round (11 Dec 2026)

Branch `fcm/round`. Ship: `bash scripts/ship.sh fcm/round` (run by the orchestrator under the round brief). SW `ysc-v214`. No migration (latest stays 0073), no `LINK_REV` bump (32), one new route `POST /link/flows/dismiss`.
**Rollback:** Vercel Instant Rollback to the build of master `58da4294` (ysc-v212), then promote by hand (auto-promote stops after a rollback). Nothing to undo in the database.
Console half of the round: its own `SHIP-READY.md` (console repo). Ship YS first.

## What ships

**Consent hub (lane B)**
- B1 Decline cancels that person's waiting saves and parent texts; the toast says how many were cancelled, or that one is already being sent. IA-2: also the waiting form approve / form fix.
- B2 Step 0 of last year's New People flow is a consent step too, until it is empty.
- B3 Parent texts are held 21:30 to 07:00 site time (the console's claim does not get them).
- B5 A Decline on an unmatched form is kept by the app (14 days, then the console's own mark).
- B6 Decline confirm wording. B8 doc says 10 min. B7 one joined Friday-chain test (phone API, server, stand-in console).

**Flow steps (lane C)**
- Quad logins with "I am": Only mine (on by default), "<leader> · Not you?", search, grade chips; unassigned people in the quad stay listed and read "Unassigned" (IA-1: the console's own Elvanto login counts as unassigned).
- "Mine" = app assignment, else the Elvanto assignee by name; Home "My flow people" uses the same rule.
- Rows: two lines, grade chip at the left; steps drawn open when Only mine or search is on.
- Complete: "<name> done · Undo" (8 s), the row leaves the leader's list at once, sends straight after an "I am" pick. A sent Complete shows "Done, updating" to oversight and admin and a second Complete or Remove is refused.
- Refused Complete: the note is kept; the leader sees "Done, with admin." and nothing else; admin and oversight get a "Needs admin (n)" chip with the note, Open and Dismiss (14 days back).
- Waiting flow actions live 14 days (was 3).
- Do-not-contact people: admin only, in Flow steps and Home. Someone who becomes do-not-contact mid-way disappears for everyone else and a waiting Complete is cancelled onto admin's list.
- Sheet: visits in the subtitle, counter only near the limit, "Call parent" / "Text parent" with the parent greeting. Category step: one-line descriptions, Note is the Inactive reason (marked required), Call added.
- Oversight and admin: Everyone / Mine / Unassigned, "Select all (n of m)", pinned bulk bar, one merged reassign toast.

## Rulings ticked off (evidence)

Tests are vitest names or files; "walk" = the orchestrator's memory-mode role walk at 360 px (17 screenshots, 30 checks, all pass), 11 Dec.

| Ruling | Evidence |
|---|---|
| B1 Decline cancels waiting saves and texts, says so when in flight | `friday-chain.test.ts` steps 3-4; walk: waiting save cancelled ("Declined. Cancelled 1 waiting save or text."), claimed save ("1 is already being sent and cannot be stopped from here"), the save never reached the console |
| B2 last year's step 0 | `friday-chain.test.ts` step 0; walk: 2025 and 2026 step 0 rows both `consentStep: true`, both sheets show "Waiting (consent Fri ...)" |
| B3 quiet hours | `friday-chain.test.ts` "21:40: the text is queued but the claim holds it" |
| B5 unmatched-form Decline kept | lane B tests (`overlayFormDeclines`) |
| B6 confirm wording, B8 doc | lane B SPA test; `docs/areas/consent-flows.md` |
| B7 Friday-chain test | `src/tests/friday-chain.test.ts` |
| C: shared quad logins, Only mine, search, grade chips, unassigned | `flows-lanec.spa.test.ts` C4-C7, C24, C36; walk q1 list |
| C: Mine rule incl. Home | `flows-lanec.spa.test.ts` C2, C3; walk q1 home |
| C: notes only with Complete / Remove | `flows-lanec4.spa.test.ts` C8 |
| C: refused Complete (note kept, "Done, with admin.", admin list, no Home line or push) | `link.flows-lanec.test.ts` C9-C13; walk q1 refused, o1 Needs admin panel (note shown), q1 home |
| C: 14 days | `link.flows-lanec.test.ts` C14; console `verify-ys-link-flows-c.js` |
| C: "Done, updating", second Complete refused | `link.flows-lanec.test.ts` C15, C16; walk: LINK_ALREADY_DONE |
| C: do-not-contact admin only, mid-way cancel | `link.flows-lanec.test.ts` C17-C20 and "deep review fixes"; walk: absent for quad (with and without "I am") and oversight on `/link/flows`, `/link/tonight` and the screen, a Complete aimed at the row answers exactly like an unknown row, admin sees it in place |
| C: UI scope (open steps, two-line rows, Undo toast, Not you?, sheet trims, category step, parent buttons, merged toast, pinned bar, three-way filter, Select all, Needs admin chip) | `flows-lanec.spa.test.ts`, `flows-lanec4.spa.test.ts` (by C-number); walk screenshots q1, o1, a1 |
| OUT items | not built (note starters, one-line rows, hiding "Assigned to: me", explaining Private, no-mobile hint, offline wording); no 44 px changes |

## Gates
- Full gate on the merged branch: tsc clean, vitest 6897 passed / 16 skipped / 0 failed, SPA syntax ok (re-run after the last commit: see the ship output).
- Reviews (3): lane A standard Sonnet (console), lane B deep Sonnet, lane C deep Opus. Lane C: no leak of a do-not-contact person's name, phone, note or row to a non-admin on the main paths; 3 medium and 8 low findings, all fixed except the per-batch memo (it would break the same-batch second-Complete check).
- Orchestrator fixes after review: session expiry also clears the Flow steps filter and search; the do-not-contact chip no longer clips on admin's row; one date fixture in `phone-edit.test.ts` that failed before 10 am.
- Personal data scan of the diff: fictional names and 04xx test numbers only; no email, address or local path.

## IA log (answers by a fresh Opus subagent acting as Tom)
- IA-1 an Elvanto assignee equal to the console's own login is unassigned; the row shows "Unassigned".
- IA-2 Decline also cancels that person's waiting form approve and form fix.
- IA-3 Only mine on a quad login also shows unassigned people in the quad.
- IA-4 the Needs-admin list looks back 14 days.
- IA-5 quad oversight may Dismiss a Needs-admin item within its own quad.
- IA-6 the Undo in the "<name> done · Undo" toast lasts 8 seconds.
- IA-7 note counter from 1,500 of 1,800, and from 160 of 200 on the Inactive note.
- IA-8 all-seeing oversight never sees do-not-contact rows in Flow steps.
- Prototype notes: "Unassigned" on line 2; the refused toast is neutral and never covers a row; the pinned bulk bar sits above the toast.

## Owed / known ceilings (also in `docs/areas/open-items.md`)
- A plain Decline (no form, no step 0 row) has no confirm box, as before; the toast carries the wording.
- A save or text leased just before a Decline or 21:30 can still go out.
- The mid-way do-not-contact cancel runs at pushes and claims, not instantly.
- Two active leaders with the same name: the row counts as unassigned and both get it under Only mine.
- Oversight sees step 0 rows as before (not changed this round).
- Not exercised: real dialler hand-off, iOS Safari, a long console outage. Tom's phone look owed.

## After the push
1. `/sw.js` line 1 = `ysc-v214`; `/health` `schema.current` = 0073.
2. `POST /link/flows/dismiss` with no session answers JSON 401.
3. One phone-width screenshot per changed screen (Flow steps list, sheet, category step, consent hub).
