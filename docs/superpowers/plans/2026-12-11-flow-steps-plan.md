# Flow steps (lane C) Implementation Plan

> For agentic workers: use superpowers:executing-plans (inline) or subagent-driven-development. Steps use checkbox syntax. Read the round's house rules file (kept outside the repo; binding) first. Spec: `docs/superpowers/specs/2026-12-11-flow-steps-design.md` (C1..C36, role table section 1, hold table section 2).

**Goal:** build C1-C36. **Architecture:** the server decides everything about who sees a flow row (one `dncGuard`, one `flowHold`); the SPA draws what it gets. No migration, no `LINK_REV` bump, SW `ysc-v214` (orchestrator renumbers at merge). Console touched twice (C14, C36).

**Review matrix (total reviewers: 2):** one combined deep-opus reviewer after batch 1 (DNC / PII paths), one combined standard-sonnet reviewer after batch 4 (SPA + console + docs). Gates once at the end per the round rules.

**Batches, run in order (each ends with named tests green and a commit with explicit paths):**
1. YS-server: guard, hold, refused list, 14 days
2. console: 14-day row max, "You" to Unassigned
3. YS-SPA: Flow steps list (filters, rows, Needs admin, bulk, Home)
4. YS-SPA: step sheet, category step, parent buttons, toasts, SW bump
5. docs (both repos) + screenshot task (orchestrator)

YS gate (end of each YS batch): `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`. Console gate (end of batch 2): `npm test` plus `node spike/e2e-ys-link.js`. Fictional names only; memory mode only; never push, merge or ship.

---

## Batch 1 (YS-server)

Files: `src/services/link-rules.ts`, `link.service.ts`, `sync.service.ts`, `src/core/errors/link-errors.ts`, `src/core/link-types.ts`, `src/repositories/interfaces/link.repository.ts`, `src/repositories/in-memory/link.repository.ts`, `src/repositories/supabase/supabase.link.ts`, `src/api/http/router.ts`; tests: new `src/tests/link.flows-lanec.test.ts` (harness: copy the setup of `link.rev6.test.ts` for flow rows, batch and claim), `link-rules.test.ts`, `link-tonight.test.ts`, `link.repository.test.ts`.

### Task 1.1: `flowHold` (pure) and `LINK_ALREADY_DONE` (C15, C16)
- [ ] Failing tests in `link-rules.test.ts` ("flowHold"): one case per row of the spec section 2 table (open, sent before/after a flows push, refused, dnc-cancelled, dismissed before/after push, cancelled by Undo = free, newest wins over an older refused).
- [ ] Implement `flowHold(actions: Pick<OutboxRow,'type'|'status'|'detail'|'resultAt'|'createdAt'|'id'>[], dismissedAt: string | null, pushAt: string | null): 'updating' | 'withAdmin' | 'dismissed' | null` in `link-rules.ts`. Add `LinkAlreadyDone` (`LINK_ALREADY_DONE`, 409, "Someone already did this. It is updating.") to `link-errors.ts`; add its message to the error-text table test (`link-errors.test.ts`).
- [ ] PASS: `npx vitest run src/tests/link-rules.test.ts src/tests/link-errors.test.ts`.

### Task 1.2: `dncGuard` in `flows()` (C17, C20)
- [ ] Failing tests (`link.flows-lanec.test.ts`, "C17 dnc admin only rows and counts", "C20 admin sees dnc in place"): push a flow with one DNC person (row consent `all`), one whose roster row only is DNC, one name-key DNC namesake, two normal people. `flows(admin)` returns all five with `dnc: true` on three; `flows(oversight all)`, `flows(quad oversight)`, `flows(quad login)` return the two normal rows only; the `steps` list is unchanged; derive each login's step count from its `rows` and assert it excludes the DNC rows.
- [ ] Implement `dncGuard(actor)` in `link.service.ts`: `role === 'admin'` returns a no-op; otherwise `const mark = await d.dnc?.forActor(actor)` and `hide = (f) => rowDnc(f) || (sid && mark({}, sid).dnc)` where `rowDnc` is the existing `isDnc(shownConsent(...)) || isDnc(roster consent)` test lifted out of `flows()`. Apply in `flows()` before the sort/map. Fail closed: `d.dnc` missing keeps today's row-level test only.
- [ ] PASS the new tests.

### Task 1.3: the guard on every other path (C18)
- [ ] Failing tests, one per path, name prefix "C18 dnc guard": (a) `tonight(quad oversight)` and `tonight(oversight)` with a refused flow action on a DNC row: `n` and `problems` exclude it, admin's include it (extend `link-tonight.test.ts`); (b) batch `completeStep`, `reassignStep`, `removeFromFlowStep` by oversight on a DNC row: 403 `This person is not one of yours.`; admin Remove still accepted, admin Complete still `LINK_DNC`; (c) `assignFlow(oversight)` on a DNC row refused the same; (d) `needsAdmin` (task 1.5) excludes DNC for non-admin.
- [ ] Implement: pass `hide` into `flowRowVisible` callers (batch check ~L834, `assignFlow`, `tonight.inScope`) by adding an optional `hide` argument to `flowRowVisible`; the batch ctx builds it once per request (`c.dncHide`).
- [ ] PASS.

### Task 1.4: hold state in `flows()` and the batch check (C10, C15, C16)
- [ ] Failing tests ("C15 updating state", "C16 second complete refused", "C10 withAdmin hidden from quad"): leader queues Complete on row R: `flows(quad)` omits R, `flows(admin)` has `hold: 'updating'`; second Complete by another login with a new id: `LINK_ALREADY_DONE`; same id replayed: `replay`; console `sent`: still `updating` until a flows push with newer `takenAt`, then free; console `refused`: quad omits R, admin has `hold: 'withAdmin'`, a quad Complete on R is `LINK_ALREADY_DONE`, an admin Complete is accepted; Undo (`cancel` item) before claim: hold clears; after claim: `LINK_TOO_LATE`.
- [ ] Implement: widen the done read in `flows()` to `FLOW_KEEP_DAYS = 14` (keep `lastRefused` on a 7-day filter); read `d.link.listLog({event:'resolve', ...})` once for dismissals; per row `flowHold(...)`; non-admin rows with a hold are dropped, others get `hold`. In the batch check for `completeStep`, compute the hold for the row (same helper, one row) and throw `LinkAlreadyDone`. Add `hold` to `FlowView` (`link.service.ts` interface).
- [ ] PASS.

### Task 1.5: kept note, Needs admin list, Dismiss (C9, C11, C12)
- [ ] Failing tests ("C9 refused complete keeps note", "C11 needs admin list", "C12 no push"): a refused Complete with a note: `readNote(id)` returns it, `view()` and `/link/actions` never do; `flows(admin).needsAdmin` has one item with the note, reason, leader name, person name; `flows(quad oversight)` only its quad's; `flows(quad login)` has no `needsAdmin` key; a later sent Complete for the row removes the item; `POST /link/flows/dismiss` (admin and quad oversight in scope) writes one `resolve` log row, wipes the note, and the item goes; a quad login gets 403; dismiss of a row out of scope 403; an in-memory test that no push is attempted (the push sender fake records 0 calls).
- [ ] Implement `readNote(id)` in the interface, in-memory (returns the stored plaintext) and Supabase (select, `maybeDecrypt(note, noteAad(id))`, null on a failure, log id only); `NeedsAdminView` in `link-types.ts`; `needsAdmin` built in `flows()` for admin/oversight (person in scope through `personVisible` on the roster row; no roster row = seesAll only; DNC-cancelled and DNC persons AD only); `dismissFlow(actor, body)` in the service + `POST /link/flows/dismiss` in `router.ts` (path is under `/link/flows`, so `vercel.json` and `sw.js` `API_RE` need no new entry: confirm with `route-registration.test.ts`).
- [ ] PASS.

### Task 1.6: mid-way DNC (C19)
- [ ] Failing test ("C19 dnc mid way"): quad login queues a Complete (pending); the roster push then flips that person to DNC: after the push the action is `cancelled` with detail `cancelled-by:dnc`, `flows(quad)` has no row, `flows(admin)` shows the row in place and `needsAdmin` lists it flagged DNC, `flows(oversight)` lists nothing; a `claimed` one is left alone; the same on `claim`.
- [ ] Implement `refuseDncWaiting()` (list pending `completeStep`, test each with the guard for a non-admin view, `cancelPending(id, 'dnc')`), called at the end of `pushRoster`/`pushFlows` in `sync.service.ts` and at the start of `claim`.
- [ ] PASS.

### Task 1.7: 14 days (C13) and C8 guard
- [ ] Failing tests ("C13 flow actions wait 14 days", "C8 no note action"): a pending `completeStep` 10 days old is not swept and still claimable while a 10-day-old `checkIn` is `too-old`; a batch Complete whose phone tap is 10 days old is accepted, a check-in tap 4 days old is `LINK_TOO_OLD`; a flow action 15 days old is swept; `ACTION_TYPES` has no note-only type.
- [ ] Implement `FLOW_CUTOFF_DAYS = 14` in `link-rules.ts`; `sweepTooOld(cutoffDays, flowDays = FLOW_CUTOFF_DAYS)` in interface, in-memory and Supabase SQL (`case when type in ('completeStep','removeFromFlowStep','reassignStep') then flowDays else cutoffDays end`); the batch check at ~L677 uses it per type. `LINK_CUTOFF_DAYS` stays 3.
- [ ] PASS; run the three files `link.repository.test.ts`, `link.supabase-flows.test.ts`, `link.service.test.ts`.

### Task 1.8: gate and commit
- [ ] `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js` green. Commit with explicit paths: `feat(flows): server rules for lane C (DNC guard, hold, Needs admin, 14 days)`.

---

## Batch 2 (console)

Files: `src/ys-link.js`; tests: new `spike/verify-ys-link-flows-c.js` (copy the harness of `verify-ys-link-batch.js`; offline, temp `LOCALAPPDATA`, `ELVANTO_SYNC_NO_SMTP=1`, own `ELVANTO_SYNC_GUI_PORT`).

### Task 2.1: row max by type (C14)
- [ ] Failing test "C14 row max by type": `runRow` with a `completeStep` created 10 days ago is not `too-old` (it reaches the write path with a stub), 15 days ago is `too-old`; a `checkIn` 4 days ago is `too-old`; `removeFromFlowStep` and `reassignStep` follow the flow rule.
- [ ] Implement `const ROW_MAX = 3 * 24 * HOUR, FLOW_ROW_MAX = 14 * 24 * HOUR` and `rowMax(type)` for `completeStep|removeFromFlowStep|reassignStep`; use it at the `too-old` line in `runRow`.

### Task 2.2: "You" is Unassigned (C36)
- [ ] Failing test "C36 push maps you": a flows push where Elvanto's list text is `You`, ` you `, `Unassigned`, `Cody Sample`: the pushed rows carry `Unassigned`, `Unassigned`, `Unassigned`, `Cody Sample`; the strict push schema still accepts it; no `LINK_REV` change (the contract test and fixtures are untouched and green).
- [ ] Implement in the `rows.push({... assignedTo ...})` line: `assignedTo: /^\s*you\s*$/i.test(p.assignedTo) ? 'Unassigned' : String(p.assignedTo || '').slice(0, 120)`.
- [ ] Gate: `npm test -- verify-ys-link-flows-c verify-ys-link-contract verify-syntax`, then the whole `npm test` and `node spike/e2e-ys-link.js`. Commit explicit paths: `feat(ys-link): flow actions wait 14 days; the console account reads Unassigned`.

---

## Batch 3 (YS-SPA): the Flow steps list

Files: `public/index.html` (LINK MODULE), tests: new `src/tests/flows-lanec.spa.test.ts` (loadFns/extractFn pattern of `flows-console-account.spa.test.ts`), update `flows-console-account.spa.test.ts` (C36), `flows-dnc.spa.test.ts`, `l5-flows.spa.test.ts`, `link.ux.spa.test.ts`; `scripts/layout-lint.js` unchanged. Every user-data interpolation through `esc()`; contractions in double quotes; `node scripts/check-spa-syntax.js` after each edit.

### Task 3.1: filters for every role (C2, C4-C7, C34, C21)
- [ ] Failing tests: `C2 mine uses currentLeaderId`; `C4 only mine default` (quad login, "I am" set, nothing stored: `mine`; toggled off then reloaded: `all`; no "I am": `all`); `C5 search all roles`; `C6 grade chips` (chips from row grades; selecting Y8 shows Y8 only; All clears); `C7 unassigned kept under only mine` (rows with no `currentLeaderId` stay, a row of another leader goes); `C34 three way filter` (Mine strict, Unassigned = no current leader, Everyone); `C21 steps open when filtered` (a step with rows is `open` when mine/none or a search is active; a manual close wins).
- [ ] Implement: `LINK.fm` becomes `'all'|'mine'|'none'` (migrate the stored `'1'`); `_lkFlowVisible` drops the `_lkBoss()` early return; grade chips `_lkFgHtml`; `_lkFfHtml` renders the 3-way control for oversight/admin and the "Only mine" checkbox for others; `_lkMinePick`/`_lkFmPick`; `_lkFlowsHtml` open rule.
- [ ] PASS.

### Task 3.2: rows (C22, C24, C36, C10, C15)
- [ ] Failing tests: `C22 row markup two lines` (line 1 name, line 2 meta + status; chip is the first child; no third block; the `.lk-d` is single-line), `C24 not you` (the strip shows "<Leader> · Not you?" and it calls `_lkIamPick`), `C36 console account unassigned` (update `flows-console-account.spa.test.ts`: `_lkWho({assignedTo:'You'})` = 'Unassigned', a leader name wins; "Console account" gone from `public/index.html`), `C15 updating state` (a row with `hold: 'updating'` draws dimmed "Done, updating" and is not tickable for oversight), `C10 leader text` ("Done, with admin." for a refused own Complete when the login is not oversight/admin, neutral tone; oversight keep the red reason).
- [ ] Implement: `_lkFlowRowHtml` markup and CSS rules (`.lk-row` padding 8px 10px; chip left; `.lk-tick` label margins reduced; `.lk-d` `white-space:nowrap;overflow:hidden;text-overflow:ellipsis`); `_lkWho` maps "You" to "Unassigned"; `_lkStatusText` completeStep refused for non-boss; `hold` handling in `_lkTickable`/`_lkCanComplete`.
- [ ] PASS.

### Task 3.3: Needs admin chip (C11, C12)
- [ ] Failing tests: `C11 chip` (admin/oversight with `needsAdmin` of 2: chip "Needs admin (2)"; zero: no chip; quad login: none; the panel lists name, step, leader, reason, the kept note (escaped); Open calls `_lkOpenStep` with the note prefilled; Dismiss posts `/link/flows/dismiss` and removes the item), `C12 no home line` (`_lkHomeFlowsHtml` shows no refused/needs-admin text for any role).
- [ ] Implement `_lkNeedsHtml`, `_lkNeedsToggle`, `_lkNeedsDismiss`; read `needsAdmin` in `_lkLoadFlows` into `LINK.fNeeds`.
- [ ] PASS.

### Task 3.4: bulk bar, select all, Home (C3, C33, C35)
- [ ] Failing tests: `C3 home mine by Elvanto name` (`_lkMyFlowRows` uses `currentLeaderId`, so an Elvanto-assigned row shows), `C33 bulk bar pinned` (the bar element carries the `lk-bulk` sticky class; a CSS test greps the rule), `C35 select all n of m` ("Select all (3 of 5)" label, no longer than that).
- [ ] Implement: `_lkMyFlowRows`, `.lk-bulk{position:sticky;bottom:calc(var(--nav-h) + var(--safe-b) + 8px);z-index:5}` with `body.toast-on` lift, `selAll` label.
- [ ] Gate (YS): full gate green. Commit explicit paths.

---

## Batch 4 (YS-SPA): sheet, category step, parent buttons, toasts, SW

Files: `public/index.html`, `public/sw.js`, tests `src/tests/flows-lanec.spa.test.ts`, `l5-flows.spa.test.ts`, `fx2-copy.spa.test.ts`, `spa-xss-guard.test.ts`.

### Task 4.1: Complete toast, Undo, send after pick (C23, C25)
- [ ] Failing tests: `C23 toast and undo` (after `_lkStepSend`: toast "<name> done" with an Undo action for 8 s; the row is hidden from the leader's list at once (optimistic `LINK.fgone[rowId]`); Undo while queued restores it; Undo on a pending server row sends `cancel`; a `LINK_TOO_LATE` answer shows "Too late to undo. It is being updated."; `LINK_ALREADY_DONE` shows "<name> was just done by someone else" and reloads), `C25 send after pick` (no "I am": Complete opens the picker; picking sends the Complete without a second tap, draft note and category kept).
- [ ] Implement `_lkStepSend`/`_lkStepAfterPick`, `LINK.fdraft`, `_lkStepUndoToast`.
- [ ] PASS.

### Task 4.2: sheet trims (C26, C27, C31)
- [ ] Failing tests: `C26 visits in subtitle` (subtitle "Step · Due Fri 12 Dec · 6 visits", no `.lk-sv` block), `C27 counter near limit` (hidden under 1,500, shown from 1,500), `C31 parent buttons greeting` (`mobileIsParent`: "Call parent" and "Text parent", sms body `Hey, Sample's leader here, ` matching `_callRowHtml`'s default via the shared `_smsGreeting(first, isParent)`; own number: "Call"/"Text" and `Hey <first> `; the existing Students-screen test still passes).
- [ ] Implement `_smsGreeting`, `_lkCallText`, `_lkTextHref`, `_lkStepHtml`.

### Task 4.3: category step (C28-C30)
- [ ] Failing tests: `C28 category one line` (each `LK_PCATS` description under 60 characters, no `<br>`), `C29 inactive reason is the note` (the Note box label "Note (required for Inactive)" is visible on the category step before any pick; Inactive with an empty note: toast "Add the reason." and nothing queued; with text: payload `reasonComment` = the text (max 200, box `maxlength` 200 once Inactive), the note carries it; the separate comments field is gone), `C30 call on category` (a category step with a number shows Call and Text).
- [ ] Implement `LK_PCATS`, `_lkCatHtml`, `_lkStepSend`, `_lkCallText` (`|| _lkCatStep(r)`).

### Task 4.4: merged reassign toast (C32)
- [ ] Failing test `C32 merged reassign toast`: single Reassign with Elvanto half: exactly one toast "Assigned to Cody Codeman. Changes the leader in Elvanto too."; the flush's `reassignStep` saved answer does not toast again; a refused or duplicate answer still does; bulk: one toast with "Elvanto updating for N."
- [ ] Implement in `_lkReassign`, `_lkBulkReassignSend`, `_lkFlush` (the `reassignStep` branch only sets `say` on a refusal or duplicate).

### Task 4.5: SW, sweep tests, gate
- [ ] Bump `public/sw.js` `CACHE` to `ysc-v214`; update the SW number in `CLAUDE.md` ("now `ysc-v214`").
- [ ] `node scripts/check-spa-syntax.js`; `npx vitest run src/tests/flows-lanec.spa.test.ts src/tests/flows-console-account.spa.test.ts src/tests/flows-dnc.spa.test.ts src/tests/l5-flows.spa.test.ts src/tests/link.ux.spa.test.ts src/tests/spa-xss-guard.test.ts`; full gate. Commit explicit paths.

---

## Batch 5: docs (both repos) and the screenshot task

### Task 5.1: YS docs
- [ ] `docs/areas/consent-flows.md`: replace the R4 "Admin/oversight only" Flow steps paragraph with the lane-C rules (shared quad logins; Only mine/search/grade chips; DNC admin-only server-side; hold states; Needs admin); `elvanto-link.md`: 14-day flow window, `LINK_ALREADY_DONE`, `needsAdmin`, `readNote`, `POST /link/flows/dismiss`, the "You" mapping; `roles-terms.md` (C1: leaders use shared quad logins with "I am"); `spa-ui.md` (row layout, filters, pinned bar, toast Undo); `link-contract-revs.md` (no rev, note the tolerant fields); `open-items.md` (the open points of the spec). Update the 3-day wording where it names flow actions.
- [ ] `npx vitest run` doc-sync tests if any (`grep -rn "areas/" src/tests`), full gate, commit docs.

### Task 5.2: console docs
- [ ] `docs/areas/ys-link.md`: ROW_MAX by type and the "You" push mapping; `CLAUDE.md` unchanged (no `LINK_REV` change). `npm test -- verify-syntax`; commit docs.

### Task 5.3 (orchestrator): screenshots at 360 px per role
Run `node scripts/screenshot-run.js <outDir> --only=link-flows:360 --login=<role>` (run once per login; use `--port` per the round's port rule; lane C 4298), memory mode with a seeded flow (a DNC row, an Elvanto-assigned row, an "You" row, an updating row, a refused Complete with a note). Required shots, 360 px:
1. Quad login with "I am" picked: Only mine on, "<leader> · Not you?", search, grade chips, steps open, an Unassigned row, no DNC row (C4-C7, C21, C22, C24, C17).
2. Same login right after Complete: toast "<name> done · Undo", the row gone (C23).
3. Quad login after a refused Complete: "Done, with admin.", row gone, Home without a flow line (C10, C12).
4. Step sheet for a parent's number: "Call parent" / "Text parent", subtitle with visits, no counter (C26, C27, C31).
5. Category step: one-line descriptions, required Inactive reason, Call (C28-C30).
6. Quad oversight: pinned bulk bar, "Select all (n of m)", Everyone/Mine/Unassigned, "Needs admin (n)" chip, an "Done, updating" row, the merged reassign toast, no DNC row (C15, C32-C35).
7. Admin: the same list with a DNC row in place, and the Needs admin list open (note shown, Open, Dismiss) (C11, C20).
Also the quad login without "I am" (picker prompt, all rows) and the layout-lint pass at 390 px. Tick each C-number against its named test or shot in `SHIP-READY.md`.
