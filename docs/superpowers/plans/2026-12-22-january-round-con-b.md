# January round, lane con-b: an old "consent not received" date, and an older no (C6)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** The date only counts for the form it was set for, a newer yes is saved, and an older linked no is never assumed over.

**Architecture:** One helper, `oldNotReceived`, read by the planner and the gather. The gather decides which older forms reach the planner; the planner's existing rows, steps and writers do the rest. No new hold words.

**Tech Stack:** Node (no build step, no new packages), plain `spike/verify-*.js` test scripts

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\con-b`, branch `jan/con-b`. **Builder:** Opus, medium. **Reviewer:** Opus, deep (consent). **Runs beside:** con-a, con-c, con-d.

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read the repo's `CLAUDE.md` and the nested `CLAUDE.md` of each folder you edit. Files are LF only. No personal data in a log, an email or a fixture.
- Run tests with `npm test -- <part of the file name>`; every script here sets a temporary `LOCALAPPDATA` before its first require. Finish with `npm test -- verify-syntax`.
- Spec: section 5, C6, **all of it**, at commit f1fa040c or later (it gained the older-no table and its edge cases on 22 Dec). Read it before the code.
- `node C:/dev/review-2026-12-22/accept/consent.js C:/Users/ThomasPC/wt/con-b` must pass **in full** before review (about 2 minutes, so allow the command 5; `--all` lists every failure, `--today` checks the unchanged rules). You may not edit it. If you think one of its cases contradicts the spec, stop and report the case; do not bend the code to it.
- `keeps` and `onFileFacts` (the intake week's "does this parent get a text") do not change. Nor do `PROFILE_NO`, `refuses`, the 9:00 wait, `textProof`, `settled`, the writers, or any hold text.
- You alone own `src/youth-plan.js` and `src/youth-gather.js`.

## Review Focus

- Any path where a no, on the profile, in a linked form or in a form of this week, ends as "assume consent" or "Consent on file".
- A save that stops halfway: copied the no, then the next plan holds the row or changes its step keys (Task 2).
- A student who has left step 0: "Moved on" must not become "Not found in consent step" (Tasks 1 and 2).
- A profile that could not be read while an older no exists: it must hold, never copy the no over a possible newer yes (Task 2).
- An Inactive student whose copied no makes the profile refuse (Task 2).

---

### Task 1: an old date does not decide this form

**Files:** Modify `src/youth-plan.js` (helper after `isoDay` 231; `clash` in Task 2 goes after `onFile` is known; `planConsent`: `direct` near 962, the two "on file" branches, the `textProof` skip near 1043; exports 1101 gain `oldNotReceived` and `isoDay`), `src/youth-gather.js` (import line 5, `blockOf` 116, `consentOnFile` 462). Tests: `spike/verify-youth-plan.js`, `spike/verify-consent-on-file.js`.

**Interfaces – Produces:** `oldNotReceived(s) -> boolean`; blocks from `blockOf` carry `consentDate` (the text of the form's own consent date field, `''` when none).

- [ ] **Step 1: change the fixtures that do not read** (they pass today only because any text counts): `verify-youth-plan.js` 503 and 525 `'2026-10-02'` becomes `'02/10/2026'`; 587 `'x'` becomes `'25/09/2026'`, the day of `stu()`'s form. `npm test -- verify-youth-plan` still passes. Then the one expectation that flips on purpose: 772 (the 22 Nov case, `'01/10/2025'`) is now held by the text check.
- [ ] **Step 2: failing tests.** `verify-youth-plan.js`, student form 2026-09-25, after 9:00:
  - `oldNotReceived`: `''` false; `'24/09/2026'` true; `'25/09/2026'` false; `'31/02/2026'` true; any date with a form that has no `ymd` true.
  - `24/09/2026`, parent never texted: held `Parent not texted yet. Finish intake for this family first.`; text proved: `No reply: assume consent`, steps `consentNotReceived` done and `complete` todo; step 0 done: status `done`; no step 0 row and step 1 done: `Moved on`.
  - `24/09/2026` and the profile says no contact, with a newer linked yes: `PROFILE_NO`, no steps.
  - an Inactive student with only an old date: the row today's Inactive rule gives.
  `verify-consent-on-file.js` (gather world `cw()`; let `pform` take the date text): old date with a profile yes dated after it: on file, `complete` only; the same dated before, on the same day, undated, or unreadable: not on file; a linked yes after it: `consentFix` then `complete`; old date and no step 0 row: not looked for. Line 324 (`'01/10/2026'`, profile yes 2024) stays not on file.
- [ ] **Step 3: build the helper and the four readers.**
```js
// A "Consent Not Received" date decides only the form it was set for: older than this row's student form, or unreadable, it is old (C6).
const oldNotReceived = (s) => { const nr = String((s.facts && s.facts.notReceived) || '').trim(); if (!nr) return false;
  const d = isoDay(nr); return !d || !(s.sub && s.sub.ymd) || d < s.sub.ymd; };
```
  In `planConsent`, once per student: `const old = oldNotReceived(s), nrCounts = !!s.facts && !!s.facts.notReceived && (!old || !!(R && R.done));`. `direct` reads `nrCounts` where it read `!!s.facts.notReceived`. Both "on file" branches: `!s.facts.notReceived` becomes `(!s.facts.notReceived || old)`. The `textProof` branch: `!s.facts.notReceived` becomes `!nrCounts`. The `consentNotReceived` step stays `done` whenever the field has text.
- [ ] **Step 4: `blockOf`** adds `consentDate: consentValues(x.form, site).consentDate`. **`consentOnFile`** is rewritten once, in Task 2; here add only the filter `(!s.facts.notReceived || (oldNotReceived(s) && s.row))` and, when old, keep a linked block or the profile only if its `isoDay(consentDate)` and `isoDay(notReceived)` both read and the first is later. If no linked yes survives, the profile is still asked.
- [ ] **Step 5:** `npm test -- verify-youth-plan` and `npm test -- verify-consent-on-file` pass; the acceptance script fails only on "older refusal" cases. **Step 6:** commit: `fix(consent): an old "not received" date no longer decides a new form (C6)`.

### Task 2: an older linked no is never assumed over (live bug)

**Files:** Modify `src/youth-gather.js` (`consentOnFile`), `src/youth-plan.js` (`planConsent`: `form` near 960, one hold branch), `docs/areas/youth-intake.md` (135, 173, 193, 211, 222), `docs/areas/open-items.md` (35, closed), `docs/admin-guide.md` (one paragraph). Tests: the same two scripts.

- [ ] **Step 1: change the one test that flips on purpose:** `verify-consent-on-file.js` 326-331, the `no-contact` form in the loop: the older no now joins the list (`onFile` `'link'`). `declined` and `still pending` stay as they are. **Then failing tests** in the same file, gather then plan, student of this week, no form this week, parent texted, linked approved form that says no (once with a total date, once with the opt-out box):

| Case | Row |
|---|---|
| nothing says yes (field blank, old date, and same-day date) | `No contact`, Ready, steps `consentFix` todo, `removeFromStep` todo |
| linked yes dated after the no; profile yes dated after the no | the same row as without the no |
| linked yes on the same day, before it, or undated | held `Two consent forms`, no steps |
| profile yes on the same day, before it, or undated; or the profile page could not be read | held `Unsure consent form`, no steps |
| two linked noes, no yes | `No contact`, copying the newer one |
| two linked noes, one with no readable date, and any dated yes | held, as for a no whose date cannot be read |
| no step 0 row, a yes on file as well | exactly what it is today |
| no step 0 row, the no only, never copied | `No contact`, Ready, `consentFix` todo (the one exception to "Moved on") |
| old "not received" date; a yes later than the no but on or before that date | the text check decides, as with no yes at all |
| the profile already says no, a newer linked yes | `PROFILE_NO`, unchanged |
| the profile already says no, an older linked yes | `No contact` |
| either hold above, then the opt-out set on the profile | `No contact`, walks to the end |
| either hold above, then a consent date later than the no set on the profile | `Consent on file`, `complete` only; the older linked yes is not copied |

  And the walk, the no only, with the step keys equal in all three plans: first plan as row one; then the profile shows the no (`noContact: true`, `linkMatch` true): still `No contact`, `consentFix` done, `removeFromStep` todo; then no step 0 row: `No contact`, all done. The same walk for an Inactive student whose profile shows its consent fields. And `onFileFacts` for the same world gives what it gives today.
- [ ] **Step 2:** both scripts fail on these. **Step 3: gather.** Per student, inside `consentOnFile` (the outer filter keeps only the "no form this week" tests; the `notReceived` test moves inside):
```js
const nr = s.facts.notReceived, old = oldNotReceived(s), useYes = !nr || (old && !!s.row);
const later = (d, than) => !!d && !!than && d > than, on = (b) => isoDay(b.consentDate);
const blocks = (await …blockOf per linked id, as now…).filter((b) => b && b.status === 'approved');
const yes = blocks.filter(keeps), noes = blocks.filter((b) => !keeps(b));
// the day a no was given: the later of its total date and its consent date; '' when a filled one, or both, cannot be read
const noDay = (b) => { const d = [b.total, b.consentDate].filter((x) => String(x || '').trim()).map(isoDay); return d.length && d.every(Boolean) ? d.sort().pop() : ''; };
const datedOk = (d) => useYes && (!old || later(d, isoDay(nr)));            // Task 1's date rule, for a linked yes or the profile's
```
  Read the profile when `noes.length`, or when `useYes` and no linked yes passes `datedOk`. It gives a yes with its day, or no yes. **When there is a no, a page that could not be read counts as a yes with no readable day.** Then:
  1. **No noes:** Task 1's rule as it stands (linked forms that pass, else the profile if it passes).
  2. **A yes dated later than every no's day** (an unreadable day on either side is never later): the noes are dropped. Use the linked yes forms that are later and pass `datedOk`; else, when it is the profile's yes that is later, the profile if it passes; else nothing, and the row goes to the text check. An older linked yes is dropped here too: copying it would put an older date over the newer one and bring the no back in the middle of a save.
  3. **Another yes exists and the student has no step 0 row:** the noes are dropped, then rule 1 (as today).
  4. **Otherwise the no stands:** push the newest no (an unreadable day counts as newest) with `onFile: true, late: false`, plus every linked yes. `by` is `'link'`, or `'profile'` when the only yes is the profile's or its unreadable page.
- [ ] **Step 4: planner.** (a) `form` counts an on-file no: `subs.some((x) => !x.onFile || noContact(x))`, so an Inactive student's row still finishes after the copy. (b) `const clash = subs.length === 1 && subs[0].onFile && noContact(subs[0]) && onFile === 'profile';` gives `reason = 'Unsure consent form'` in the hold chain beside the other "Unsure consent form" line (by the gather's rule 3 it is only ever true with a step 0 row, so `removed` is not affected). "Two consent forms" needs no change: two entries reach the planner. `refuses` already drops the older yes once the profile says no, which is what lets the walk finish.
- [ ] **Step 5:** `npm test -- verify-youth-plan`, then `verify-consent`, `verify-intake`, `verify-ys-intake` (each name part runs several scripts) pass. **Step 6:** the acceptance script passes in full. **Step 7:** docs: `youth-intake.md` at the lines above says the date rule, the older-no table in three lines, that an old date with no newer yes waits for the text, and how to clear the two holds; the admin guide says the last part in plain words: "Two consent forms" or "Unsure consent form" with an older no: set the opt-out, or a newer consent date, on the person's Elvanto profile, then check again; close `open-items.md` 35 only for the part this settles. **Step 8:** commit: `fix(consent): an older linked no is never assumed over (C6)`.

### Lane done

The acceptance script in full, the scripts of Step 5, `npm test -- verify-syntax`. Report the commits, the acceptance totals, and any case you think the spec and the script read differently.
