# January round, lane con-p4: search in the top bar, and a jump that lands (C7)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Work the tasks in order; steps use checkbox (`- [ ]`) syntax. You build one lane in one context. Do not spawn agents.

**Goal:** Any setting or page can be found by typing, on every page, and a jump always leaves the card open and its name in view.

**Architecture:** One new page script reads the list from the page on every search, so there is no second list. The jump fix is in `openTarget`; search uses it.

**Tech Stack:** Node (no build step, no new packages), plain page scripts, plain `spike/verify-*.js` and `drive-*.js` test scripts

**Spec:** `C:\Users\ThomasPC\wt\ys-jan\docs\superpowers\specs\2026-12-22-january-round-design.md`, sections named per task. Read only those.

**Where:** worktree `C:\Users\ThomasPC\wt\con-p4`, branch `jan/con-p4`. **Builder:** Sonnet, high. **Reviewer:** Sonnet, deep. **Runs beside:** nothing in the console (starts after con-p3 is merged).

## Global Constraints

- Read `C:\dev\review-2026-12-22\accept\RULES.md` first. It binds every task here (read-only Elvanto and production, no runner scripts, invented names, explicit-path commits, no push, targeted tests only, commit trailers).
- Every commit message below ends with the two trailer lines in that file.
- Read the repo's `CLAUDE.md` and the nested `CLAUDE.md` of each folder you edit. Files are LF only. No personal data in a log, an email or a fixture.
- Run tests with `npm test -- <part of the file name>`; every script here sets a temporary `LOCALAPPDATA` before its first require. Finish with `npm test -- verify-syntax`.
- You own `gui/public/phone-sync.js`, `console.js`, `index.html`, `console.css`, `phone.css`, the new `gui/public/search.js`, and `spike/drive-console.js`.
- Approved pictures: `C:\dev\review-2026-12-22\proto\console\c7-a-long.png`, `c7-a-type.png`, `c7-a-pick.png`, `c7-a-phone.png`, `c7-a-phonepick.png`, `c7-jump-after.png`. The `c7-b-*` set was turned down. `C:\Users\ThomasPC\wt\con-proto\gui\public\proto-search.js` (option A) shows the idea: look, do not copy its style block or its `proto` flags.
- No people, no shortcut key, no stored list. Text goes in with `textContent`, never `innerHTML`.

## Review Focus

- Unsaved changes in the open card, then a result is picked on a phone: the question is asked, and Keep editing leaves everything as it was (Tasks 1 and 2).
- A module is off: its settings and page are not found (Task 2).
- The same result picked twice, on a phone and on a computer: the card is open both times (Task 1).
- The top bar at 390 px with the back button showing (Task 2).
- Typing fast while the status poll redraws the page: focus and text stay (Task 2).

---

### Task 1: a jump always lands on an open card, under the bar

**Spec:** section 7, C7, the last two bullets. **Files:** Modify `gui/public/phone-sync.js` (`openTarget` 193-213, exports 500), `gui/public/console.css` / `phone.css`, `gui/public/console.js` (measure the bar). Test: `spike/drive-console.js`, `spike/phone-checks/sync.js`.

**Interfaces – Produces:** `window.PhoneSync.open(to)` = `openTarget`, with `to = { section, focus?, check? }` or `{ tool }`; the CSS variable `--hdr-h` on `:root`, the bar's height in px.

- [ ] **Step 1: failing tests:**
  - 390 px, already in settings with the Backups card open: `PhoneSync.open({ section: 'config', focus: 'cfg-notifyTo' })`; after 200 ms Sync settings is open, Backups is shut, the field has focus and its top is below the bar. The same call again: still open. (Today the late click shuts it.)
  - The same with a changed, unsaved field in Backups: the "You have unsaved changes" question shows and nothing moved; Keep editing leaves it so (picking a field of the **same** card moves to it, asks nothing, and the edit still counts as unsaved: a later pick in another card asks); Discard does what it does today for a title tap (the page reads everything again).
  - 390 px from Home, and 1280 px from Home: both land as today.
  - A long card scrolled half way at 390 and 1280: its title is at the bar's bottom edge (within 4 px) and is not covered by it.
- [ ] **Step 2:** `npm test -- drive-console` fails (it runs `spike/phone-checks` too). **Step 3: build.** Move the row, focus and scroll lines into `land(to)`, used by both paths. In `openTarget`, **before** `goScreen('sync')` (it closes the settings list, and `openAdvanced`'s late click then shuts the card):
```js
var sec = section(to.section);
if (phone() && sec && settingsCard(sec) && root.classList.contains('phone-settings')) {
  if (sec === open) land(to);                      // not openCard: it would forget which edits are unsaved
  else guard(function () { var was = open; open = null; collapse(was); openCard(sec); land(to); });
  return;
}
```
  The rest stays, ending in `land(to)`. (Tried on the phone drive: each jump lands, the question is asked, no extra history entries.)
  `console.js`: a `ResizeObserver` on `.hdr` sets `--hdr-h`. CSS: `html { scroll-padding-top: calc(var(--hdr-h, 56px) + 8px); }`; `.col > section[data-section] > .card-title { position: sticky; top: var(--hdr-h, 56px); }` with the card's own background and a `z-index` under the bar. A parent with `overflow: hidden` stops sticky (`.card` has none today).
- [ ] **Step 4:** `npm test -- drive-console` passes. **Step 5:** commit: `fix(console): a jump lands on an open card under the bar (C7)`.

### Task 2: the search box (C7)

**Files:** Create `gui/public/search.js`. Modify `gui/public/index.html` (the box and the phone button in `.hdr-top`, a script tag after `phone-sync.js`), `console.css`, `phone.css`; the list of served or checked files if one exists (`grep -rn "phone-sync.js" gui/server.js src scripts spike --include=*.js -l`). "Every page" means every page of the console's own bar; `health.html` is a separate page with no settings and no nav: leave it. Test: `spike/drive-console.js`, `spike/phone-checks/sync.js`.

- [ ] **Step 1: failing tests** at 1280 and 390:
  - For each `CONFIG_FIELDS` entry that is shown on the page: type its label, Enter; that field is in view below the bar, its card is open, and it carries the outline class, gone after 4 s (5 s check).
  - "Alerts sent" gives a row that reads "Alerts sent to · Sync settings". A page name gives "Flows · Page". At most 8 rows. "zzzz" gives "No matches" and Enter does nothing. Escape clears.
  - A module that is off: neither its settings nor its page is listed; on again: listed.
  - Order: the label that **is** the text, then labels that start with it, then labels that hold it, then help text that holds it.
  - 390 px: the magnifier (`aria-label="Search"`) opens the box as a second row of the bar with focus in it; again closes it. `document.documentElement.scrollWidth` is 390 with the back button showing.
  - The same result picked twice: the card is open. Text stays in the box over a status poll.
- [ ] **Step 2:** fails. **Step 3: build** `search.js` as one function: `items()` reads the page on each input; `find(items, q)` sorts and cuts to 8; `go(item)`.
  `items()`: for each `.col > section[data-section]` that is not `hidden` and whose module is on: the card's title text, then `.cfg-field, .sync-row, .check, label.choice, button` inside it (label from `.cfg-label, .sync-label, .check-label`, else its own text; help from `.cfg-tip-text, .cfg-help`), leaving out anything inside the title, a button inside one of the others, and anything hidden for a reason other than the card being shut. Hidden: walk up to the section and look for `hidden` or `getComputedStyle(node).display === 'none'`, passing over only the direct children of a shut card (`section.is-collapsed > *`) and the section itself when it is not shown because the settings list is shut. That covers what CSS alone hides (such as `.is-remote`), with no list of classes and nothing opened to measure. Then `#app-nav [data-nav], #app-nav [data-ix-tool], #nav-health` without `hidden` and not the More button.
  `go(item)`: a page item clicks its nav entry; a setting in a `section[data-advanced]` card uses `PhoneSync.open({ section, focus })` (give the element an id if it has none), then the outline class for 4 s when the card is open (after Discard, or not at all after Keep editing). The two cards on the Sync screen itself (`schedule`, `adhoc`) do not use it: `ElvantoConsole.go('sync')`, stop if it returns false, click the title if the card is shut, then scroll, focus and outline. The box is a real `<input type="search" placeholder="Search" aria-label="Search">`; results are buttons in a list under it.
- [ ] **Step 4:** `npm test -- drive-console`, `verify-server` pass. **Step 5:** `docs/areas/` page that describes the bar (`grep -ln "app-nav" docs/areas/*.md`): what is searched, that a new setting needs nothing. **Step 6:** commit: `feat(console): search in the top bar (C7)`.
- [ ] **Step 7: pictures.** Add to `spike/shoot-console.js`: typing, no matches, a picked field, the phone's open box, the phone's landing, a long card scrolled. Run them at 390, 820 and 1280 into `C:/dev/review-2026-12-22/shots/con-p4`, open every one and compare with the approved set. Commit the script: `test(shots): search`.

### Lane done

The scripts above and `npm test -- verify-syntax`. Report commits, results, picture folder.
