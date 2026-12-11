# Flow steps round (lane C): design

Date 2026-12-11. Repos: YS Connection (`fcm/lane-c`) and, for C14 and C36 only, the Elvanto Sync Console. Source: operator rulings of the 11 Dec validator review ("Flow steps" and "Flow steps UI scope") plus IA-1. Every ruling is numbered C1..C36 so each can be ticked off with a test name or a screenshot. Rulings are final; this spec builds them and nothing else. Names in examples are fictional (Sample, Dummyton, Codeman).

## 0. Decisions that shape everything

- **No migration, no `LINK_REV` bump.** Everything new rides on tables and fields that exist: `link_outbox` (the Complete's note stays on its row up to 30 days after it is final, existing purge), `link_log` (an existing `resolve` event is the "handled" mark), and additive optional fields on the phone-bound `GET /link/flows` reply. The console's push keeps its strict schema (C36 only changes the text of an existing string). Next free migration stays `0074`. `LINK_REV` stays 32. SW: `ysc-v214` (lane B is at `ysc-v213`).
- **One server read model.** `link.service` gets one pure helper family in `link-rules.ts` (`flowHold`) and one guard (`dncGuard`) used by every path that can carry a flow row, count or name. The SPA never decides visibility; it only draws what the server sent.
- **Ship order:** YS first (server and SPA in one deploy), then the console (C14, C36). An old console with the new YS works (it refuses at 3 days instead of 14, it pushes "You" which YS also reads as unassigned). A new console with an old YS works (14-day refusal only matters once YS keeps rows that long).

## 1. Who sees what (server-enforced)

Roles: **Q1** quad login with "I am" picked; **Q0** quad login without; **QO** quad oversight; **AO** all-seeing oversight; **AD** admin. The `leader` role (own login, bound to one leader) behaves as Q1. Visibility inside a quad is the existing `flowRowVisible` (grade then gender); step 0 stays hidden from Q1/Q0 (existing `stepHidden`).

| Item | Q1 | Q0 | QO | AO | AD |
|---|---|---|---|---|---|
| Do-not-contact rows (list, step counts, Home, search, sameName flag) | never | never | never | never | yes, in place, as today |
| Step counts (`Step · n`) | rows they may see (no DNC) | same | same (no DNC) | same (no DNC) | all rows incl. DNC |
| Unassigned rows (no app assignee, Elvanto assignee unmatched or the console account) | yes, their quad | yes, their quad | yes, its quad | yes | yes |
| Other leaders' rows | yes (Only mine off) | yes | yes | yes | yes |
| Rows "done, with admin" or "Done, updating" | hidden | hidden | dimmed "Done, updating" or with the Needs-admin chip | same | same |
| "Needs admin (n)" list, kept notes | no | no | its quad, no DNC | all, no DNC | all, incl. DNC-cancelled |
| Phones | existing phone gate (consent `ok`/`assumed`/`unmarked` per `hideUnmarkedPhones`) | same | per-row `canSeeDncPhones` (no DNC rows reach it anyway) | all | all |
| Pick "I am" | own quad's leaders | needs it to Complete | own quad's | any | any |
| Complete / Remove / Reassign | Complete only | Complete after "I am" | all three, its quad | all | all |

**DNC rule (C17-C20).** `dncGuard(actor)` returns `hide(row)`: always false for `role === 'admin'` (note: `isAdminRole` also covers oversight, so the guard tests the role itself). For everyone else a flow row is hidden when ANY of: the row's own `consent` is DNC, its matched roster row's consent is DNC (`shownConsent` + `isDnc`, as `flows()` computes `dnc` today), or its student id is in `dnc.ids()`/marks DNC through `dnc.forActor(actor)`. `dnc.forActor` is the one place the student-shaped rule lives (60 s cached); the guard calls it so a name-key DNC hit hides the row too. Every response path:

1. `GET /link/flows`: `rows` (so every count the SPA draws) and the new `needsAdmin` list.
2. `GET /link/tonight`: `inScope` drops DNC flow rows for non-admin before counting and before naming problems (QO, AO).
3. Batch checks (`completeStep`, `reassignStep`, `removeFromFlowStep`) and `POST /link/flows/assign`: a DNC row is "not one of yours" (403 `This person is not one of yours.`, the same text as an out-of-quad row, so it leaks nothing). Oversight can no longer Remove a DNC row; admin still can (existing rule).
4. Home "My flow people" reads the same `rows`, so it inherits it.
5. Toasts and Undo: built client-side from rows the phone holds; the server never sends a name in an action answer, `/link/actions` returns no name. A row that turned DNC drops out of the next `rows` read and out of the SPA's list at once (C19).
6. Push: flows send none (C12); the DNC notice push is unchanged.

**Mid-way DNC (C19).** When a roster or flows push lands (`sync.service` push) and at every claim, `refuseDncWaiting()` finds `pending` `completeStep` rows whose row is now DNC and cancels them with `cancelPending(id, 'dnc')` (status `cancelled`, detail `cancelled-by:dnc`). A `claimed` one runs to its end (nothing can stop it) and is not listed. Cancelled-by-dnc rows appear on the admin's Needs-admin list only, flagged DNC. The leader's row simply disappears on the next read; the leader's phone, when it asks about its own action, gets `cancelled` and shows nothing.

## 2. Row hold state: "Done, updating", "done, with admin", second Complete

`flowHold(actions, dismissAt, pushAt)` (pure, `link-rules.ts`) looks at the newest `completeStep` action for one `rowId` in the last 14 days and answers one of:

| Newest `completeStep` | Hold |
|---|---|
| none, or `cancelled` by the leader's Undo | free |
| `pending`, `claimed`, `unclear` | `updating` |
| `sent` and the flows mirror `takenAt` is older than the action's `resultAt` (no push since) | `updating` |
| `sent` and a flows push since | free (the row is gone, or Elvanto did not move it and the row is honestly back) |
| `refused`, not dismissed (a Complete `cancelled-by:dnc` is not a hold: the row is hidden while DNC, free once lifted) | `withAdmin` |
| the above, dismissed (a `resolve` log row for any of the row's actions at or after the Complete), flows mirror `takenAt` older than the dismissal | `withAdmin` (no chip) until the next push, then free |

- `GET /link/flows` rows get `hold: 'updating' | 'withAdmin' | null`. Q1/Q0 never receive an `updating` or `withAdmin` row (server omits it). QO/AO/AD receive it with `hold` set: `updating` draws dimmed "Done, updating", not tickable, no Complete; `withAdmin` draws normally plus the Needs-admin entry.
- **Second Complete (C16).** In the batch check for `completeStep`: if the row's hold is `updating`, or `withAdmin` for a non-admin, refuse `409 LINK_ALREADY_DONE` ("Someone already did this. It is updating."). It is a new `AppError` in `link-errors.ts`, checked after visibility and before the `LinkBusyRow` test, and also catches a different id on an open row (today that answers `duplicate`). The same id replayed still answers `replay` (idempotent). The SPA shows the server text and reloads the list. Dedupe key `complete:${rowId}` is unchanged (open rows only); the hold, not the key, covers the `sent`-not-yet-refreshed gap.
- **What the other phones see.** The next `GET /link/flows` (opening Flow steps, the 30 s Home refresh, the 5 s result poll on the screen): the row is gone for quad logins, dimmed for oversight/admin. Between a Complete and that read, a second phone's Complete is refused with LINK_ALREADY_DONE (toast "<name> was just done by someone else"). Oversight's bulk Complete skips and counts those.
- **Undo (C23).** The toast shows "<name> done · Undo" for 8 s. (a) Still in the phone queue: remove it, restore the row (existing `_lkStepUndo`). (b) Queued to the server, `pending` and not claimed: send the existing `cancel` item (`cancelPending`), the row returns, hold clears (a cancelled newest action is `free`). (c) The console already claimed it (`claimed`/`sent`): `LINK_TOO_LATE`; the toast says "Too late to undo. It is being updated." and the row stays gone. No Undo after the 8 s. Bulk Complete has no per-row Undo (its single toast stays "N queued to complete").

## 3. Refused Complete (C9-C12)

- **Where the note is kept.** On the refused `link_outbox` row itself: the note column is untouched by a refusal (only the 30-day purge, and the new Dismiss, clear it). New repo method `readNote(id)` (both repos, read-only, decrypts with the row's AAD) feeds the Needs-admin list; nothing else reads it. `view()` still never carries a note.
- **Leader.** Their phone's own-action poll (`/link/actions?ids=`) returns `refused`; the SPA shows "Done, with admin." (neutral tone, no reason, no Elvanto wording) once, and the row is no longer in their rows (server hold `withAdmin`). No Home line, no push, no red text for them.
- **Admin / oversight.** Flow steps gets a chip "Needs admin (n)" at the top (next to the filters; hidden at n = 0). It opens a list, newest first, window 14 days: person, step, flow, leader, when, the reason in the existing `_lkStatusText` words (admin variant), and the kept note. Items: the refused `completeStep` and `removeFromFlowStep` rows with no newer sent/open action for that row and no dismissal, plus DNC-cancelled ones (admin only). Actions per item: **Open** (the person's step sheet; the Note box is prefilled with the leader's note; Complete sends as the admin) and **Dismiss** (`POST /link/flows/dismiss {id}`, admin/oversight, writes a `link_log` `resolve` row with outcome `dismissed`, wipes the note via `takeNote`, drops it from the list). Quad oversight sees only items whose person is in its quad. The list is read in `GET /link/flows` as `needsAdmin: NeedsAdminView[]`, absent for Q1/Q0.
- `lastRefused` on a row stays (7-day filter kept) for admin/oversight.

## 4. Rulings

| # | Ruling | Build | Evidence (test or shot) |
|---|---|---|---|
| C1 | Leaders use the shared quad logins with "I am" (no own leader logins) | Docs only (`roles-terms.md`, `leader-handout.md`): state it; no new login type | doc diff; shot 1 |
| C2 | "Mine" = app assignment, else the Elvanto assignee by name | SPA uses the server's `currentLeaderId` for Only mine and Home (never `assignedLeaderId` alone) | `C2 mine uses currentLeaderId` (SPA) |
| C3 | Home "My flow people" uses Mine | `_lkMyFlowRows` filters `currentLeaderId`; DNC absent via C17 | `C3 home mine by Elvanto name` (SPA) |
| C4 | Quad login: Only mine, on by default once "I am" is picked | Non-boss default `LINK.fm = 'mine'` when `getMyLeaderId()`; Only mine = mine + unassigned in the quad | `C4 only mine default` (SPA) |
| C5 | Quad login: search by name | search box for every role; no extra route | `C5 search all roles` (SPA) |
| C6 | Quad login: grade chips | one chip per grade present in the rows, multi-select, All default, kept in `sessionStorage` | `C6 grade chips` (SPA); shot 1 |
| C7 | A leader also sees unassigned people in their quad | Only mine keeps rows with no `currentLeaderId`, drawn "Unassigned" | `C7 unassigned kept under only mine` (SPA); shot 1 |
| C8 | Notes stay with Complete / Remove only | No new note type or action; guard test | `C8 no note action` (server + SPA) |
| C9 | Refused Complete keeps the note | outbox note kept, `readNote`, `needsAdmin[].note` | `C9 refused complete keeps note` (server) |
| C10 | Leader sees "done, with admin"; row leaves their list | hold `withAdmin`; server omits it for Q1/Q0; own-action poll text | `C10 withAdmin hidden from quad` (server), `C10 leader text` (SPA); shot 3 |
| C11 | Refused flow actions listed for admin/oversight: "Needs admin (n)" chip | `needsAdmin`, chip, Open, Dismiss, quad-scoped | `C11 needs admin list` (server), `C11 chip` (SPA); shot 7 |
| C12 | No Home line or push for the leader | no new Home line, no push for refused flow actions | `C12 no home line` (SPA), `C12 no push` (server) |
| C13 | Waiting flow actions live 14 days (app) | `FLOW_CUTOFF_DAYS = 14`: `sweepTooOld` (flow types), batch check, `FLOW_KEEP_DAYS` for the done read; `LINK_CUTOFF_DAYS` stays 3 for the rest | `C13 flow actions wait 14 days` (server) |
| C14 | Same in the console | `ROW_MAX` per type: 14 days for `completeStep`, `removeFromFlowStep`, `reassignStep`, else 3 | `verify-ys-link-flows-c`: `C14 row max by type` |
| C15 | A row whose Complete is sent is hidden / "Done, updating" for everyone | hold `updating` | `C15 updating state` (server), (SPA); shot 6 |
| C16 | A second Complete is refused | `LINK_ALREADY_DONE` | `C16 second complete refused` (server) |
| C17 | DNC rows visible to ADMIN ONLY in Flow steps (list, counts) and Home | `dncGuard` in `flows()` | `C17 dnc admin only rows and counts` (server) |
| C18 | Enforced server-side, every path | guard in tonight, batch checks, assign, needsAdmin | `C18 dnc guard every path` (server, one case per path in section 1) |
| C19 | Becomes DNC mid-way: row disappears quietly, waiting Complete cancelled onto the admin list | `refuseDncWaiting`, `cancelled-by:dnc` | `C19 dnc mid way` (server) |
| C20 | Admin sees DNC rows in place as now (no chip, no auto-remove) | no change for AD | `C20 admin sees dnc in place` (server), existing `flows-dnc.spa`; shot 7 |
| C21 | Steps drawn open when Only mine / search is on | `_lkFlowsHtml` opens a step that has rows when `LINK.fm` is mine/none or the search is non-empty (the manual `fOpen` still wins once toggled) | `C21 steps open when filtered` (SPA); shot 1 |
| C22 | Rows stay two lines; grade chip left; padding reduced | `.lk-row` rules, `.lk-d` single-line with ellipsis, tick and chip tightened | `C22 row markup two lines` (SPA); layout-lint + shot 1 |
| C23 | After Complete: toast "<name> done · Undo"; row leaves the list at once | `_lkStepSend` toast with action; optimistic hide | `C23 toast and undo` (SPA); shot 2 |
| C24 | "<leader> · Not you?" beside Only mine | opens the "I am" picker | `C24 not you` (SPA); shot 1 |
| C25 | Complete sends straight after an "I am" pick | draft kept, `_lkStepSend` runs on pick | `C25 send after pick` (SPA) |
| C26 | Sheet trim: visits into the subtitle | subtitle `Step · Due Fri · 6 visits`; the separate line goes | `C26 visits in subtitle` (SPA); shot 4 |
| C27 | Sheet trim: counter only near the limit | counter shown from 1,500 characters | `C27 counter near limit` (SPA) |
| C28 | Category step: one-line descriptions | `LK_PCATS` descriptions shortened to one line | `C28 category one line` (SPA); shot 5 |
| C29 | Note box = Inactive reason, marked required up front | one box, label "Note (required for Inactive)", max 200 for Inactive, sent as `reasonComment` and kept as the note; the separate field goes | `C29 inactive reason is the note` (SPA); shot 5 |
| C30 | Category step gets Call | `_lkCallText` Call+Text on a category step | `C30 call on category` (SPA); shot 5 |
| C31 | "Call parent" / "Text parent" with the Students-screen parent greeting | when `mobileIsParent`: labels "Call parent" / "Text parent", greeting `Hey, <first>'s leader here, ` (the one in `_callRowHtml`, extracted to `_smsGreeting`) | `C31 parent buttons greeting` (SPA); shot 4 |
| C32 | One merged reassign toast | one toast "Assigned to X. Changes the leader in Elvanto too."; the flush no longer overwrites it (refusals still show) | `C32 merged reassign toast` (SPA); shot 6 |
| C33 | Pinned bulk bar | `.lk-bulk` sticky at the bottom above the nav | `C33 bulk bar pinned` (SPA); shot 6 |
| C34 | Everyone / Mine / Unassigned filter | 3-way control replaces the checkbox for oversight/admin; Mine strict, Unassigned = no current leader | `C34 three way filter` (SPA); shot 6 |
| C35 | "Select all (n of m)" | label per step | `C35 select all n of m` (SPA); shot 6 |
| C36 | IA-1: an Elvanto assignee equal to the console's own login is unassigned, shows "Unassigned" | console pushes `assignedTo: 'Unassigned'` for Elvanto's own-account marker "You" (list text and row page both say YOU for the account the console is logged in as: that is Elvanto's marker for the login, not a person's name); YS `_lkWho` returns "Unassigned" for "You" from an older console; "Console account" wording removed | `C36 console account unassigned` (SPA), `C36 push maps you` (console) |

## 5. Design notes per ruling group

**Filters (C2, C4-C7, C34).** One state value `LINK.fm`: `'all' | 'mine' | 'none'`, in `sessionStorage` `yap_lk_flowm` (old `'1'` reads `'mine'`, `''` reads `'all'`). Quad logins get a checkbox "Only mine" (`mine` = mine + unassigned; off = `all`); default `mine` once `getMyLeaderId()` exists and the person never toggled. Oversight/admin get the 3-way control, default `all`. "Mine" without "I am" opens the picker (existing). Grade chips: `LINK.fg` = selected grades (empty = all), derived from the grades in `rows`. Quad dropdown (Jr/Sr) stays for oversight/admin only.

**Rows (C22).** Row = two lines: line 1 name (+ `Unassigned` text when no current leader, + same-name flag); line 2 `Due · leader` with the status text right-aligned; both single-line, ellipsis. The grade chip sits at the far left (before the tick for oversight/admin), `.lk-row` padding 8px 10px, the tick label keeps its size and loses its negative margins' extra gap.

**Needs admin chip (C11).** A pill in the filter row: `Needs admin (3)`, tone warn; tap toggles a panel above the list.

**Pinned bulk bar (C33).** `position: sticky; bottom: calc(var(--nav-h) + var(--safe-b) + 8px)`, above the toast when `body.toast-on` (uses `--toast-h`).

**Console (C14, C36).** `runRow` computes `rowMax(type)`; the YS claim's `cutoffDays` is YS-internal and stays 3 for the repo sweep default, with flow types swept at 14 inside `sweepTooOld`. The flows push maps `assignedTo` `/^you$/i` (trimmed) to `'Unassigned'`; the mapping is in the one place the push row is built (`ys-link.js`, rows.push). `elvanto-write.js` is untouched: a repeated Complete already refuses `step-moved`, which now only matters after the hold has expired.

## 6. Files

YS: `src/services/link.service.ts`, `link-rules.ts`, `sync.service.ts`, `src/core/errors/link-errors.ts`, `src/core/link-types.ts` (`FlowView.hold`, `NeedsAdminView`), `src/repositories/interfaces/link.repository.ts`, `in-memory/link.repository.ts`, `supabase/supabase.link.ts` (`readNote`, `sweepTooOld` flow days), `src/api/http/router.ts` (`POST /link/flows/dismiss`, already under the registered `/link/flows` prefix), `public/index.html` (LINK MODULE), `public/sw.js` (`ysc-v214`), `docs/areas/{consent-flows,elvanto-link,roles-terms,spa-ui,link-contract-revs,open-items}.md`, `CLAUDE.md` (SW number). Console: `src/ys-link.js`, `docs/areas/ys-link.md`.

## 7. Out of scope

Anything not in C1-C36. No new login type, no contract field, no change to the consent hub, step 0 visibility, or the Students screens.

## 8. Open points (recommended default taken)

1. C36 matches Elvanto's own-account marker ("You") rather than a login id: the flows list gives only text, the row page's `YOU` is the same marker. Default taken; a console-side id compare would need the login's Elvanto person id, which the console does not hold.
2. Only mine for a quad login includes unassigned rows (C4 + C7 read together). Default: included, labelled "Unassigned".
3. Needs-admin window 14 days (matches C13); notes purge at 30 days.
4. Dismiss is allowed to oversight in its quad (not admin only). Default yes.
5. Toast Undo window 8 s.
6. Counter threshold 1,500 characters.
