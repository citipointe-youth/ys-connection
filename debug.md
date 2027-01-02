# debug.md — YS Connection debugging map

> Companion to `CLAUDE.md`. Read **both** when picking up a bug report.
> CLAUDE.md = system/architecture/contract (current truth). docs/archive/history/HISTORY.md = the dated changelog of what shipped and why.
> This file = "where does this symptom live?" — a fast router, not a duplicate of CLAUDE.md.

## How to use this file (per bug report)

1. Read `CLAUDE.md` + this file. **Don't read the rest of `public/index.html` yet.**
2. From the **symptom router** below, jump to the one function/file that owns it.
3. **Confirm by Grep on the function/class name** — this file gives you the symbol to search
   for, not a trustworthy line number (they drift every time `index.html` is edited).
4. Read only that function's range (`Read` with `offset`/`limit`, or `Grep -A`/`-B`). Most SPA
   bugs live in one function.

> **Verify & deploy conventions:**
> - Gate: `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js` clean. A fix is done on a green gate; do not drive a browser by default. Ask the user first for a risky change (broad RBAC/scoping, no test coverage). Browser-extension screenshot timeouts are usually flaky, not an app hang (cross-check `get_page_text` / `read_console_messages`).
> - A push to `master` is the release (Vercel auto-promotes every master build; see DEPLOY.md). After it, `curl` `/auth/me` (401, not 500) and `/settings` (real JSON).
> - Before destructive local testing (Full Reset, admin/reset) use `PERSISTENCE=memory`; never against prod data.

### Per-bug input template

```
Read CLAUDE.md and debug.md. Don't read other files yet.
Account: <email> (role: grade | quad | oversight | admin)
Screen: <where you saw it>
Bug(s):
1. <symptom — what you saw vs expected>
```

Role decides RBAC scope; screen usually narrows straight to a symptom-router entry below.

---

## Symptom router

### A consent week emptied itself (28 rows, then 3, then 0) and never came back (25 Dec 2026)

- Cause: Elvanto remembered a "Pending" filter on the student and child form, so the intake week read 2 of 25 rows; the console's consent plan found no approved students; the empty push replaced the week, and both sides then forgot to ask for it again.
- Fix: the console refuses a form list far shorter than the last good one (all three lists) and says `listsOk` when whole; YS keeps a week on an empty push without it, asks again daily, and keeps the week 8 weeks. Check: clear the filter on the forms in Elvanto. A person on step 0 with consent but no consent row now gets **Complete step 0**.

### Save all did nothing; Text all found nobody (25 Dec 2026)

- Cause: rows `ready` with no action left (the steps were already done in Elvanto). Text next wanted a sent `intakeSave`, so they counted as saves, and the save skipped them.
- Fix: `link_intake_rows.steps_left` (0078), stored at ingest; `false` = text next, never in Save all.

### Auto run: no warning push, the save or record did not run, or the console prompt went anyway (2026-12-07)

- Settings: Admin > Youth Setup > Modules (`_arSetHtml`, `ministryConfig.autoRun`). A time set less than 30 min before T (save) / after T (record) does not fire that night (`setAt`); a module switched off means no pushes and no run.
- Run state: `GET /link/hub` `autoRun` (latest row per kind) or table `auto_runs` (kind, date, state, counts). Service `src/services/auto-run.service.ts` (`schedule`, `pass`, `closeLate`, `promptHold`), ticked from `sync.controller.ts` `alerts`. Error log codes `auto-run-error` (tick threw) and `auto-run-failed` (no active admin account).
- No push but the run went: VAPID or no admin phone subscribed (Q1: runs anyway). `missed` = no console check-in between T and T+2h. `failed` + "plan too old" = the console never re-pushed the plan in the window.
- Console prompt held or not: `promptHold` (`wait` leaves the kind out of the reply, `done` replies zeros); held only in [T-24h, T+2h) of that date.
- Auto-record stays `running` then `failed` + "plan too old": no consent list read after that day's cut-off arrived by T+2h (24 Dec 2026; before that it ended `done` with 0).
- "Mark all not received" is missing or someone is not in it: `notReceivedAll` in `hub-pick.ts` (form copy over 2 h old, e.g. during youth; an unreadable form; a form with the same surname; over 5 weeks ago; no recorded parent text).
- Which rows go: `src/services/hub-pick.ts` (`candidates`, `gate`, `notReceivedAll`); the SPA reads the same picker through `GET /link/hub/pick`.

### Call sheet: Parent name missing, or the template fills the wrong name

- Parent name (rev 31): console roster push `parentName` -> `PUSH_SCHEMAS.roster` -> `sync.service` push `roster` (`parentNameFixes` in `link-rules.ts`, `students.setParentNames`) -> `students.parent_name` (0068). No key keeps, null clears; only matched, active student rows. Hidden with the parent phone in `dnc.forActor`. Not shown: no matched row yet (next 3-hourly push) or console below rev 31.
- Template fill: `_fillSmsTemplate` / `_callRowHtml` / `_smsTplFirst` / `_callNames` in `public/index.html`: `<first name>` = recipient (parent row: the parent's first word, else the student), `<student name>`, `<parent name>`.

### Connection Audit — funnel / ladder / "Interacted" numbers look wrong

- **"Interacted" equals "Came to Youth"** (or any two adjacent rungs collapse to the same
  number): almost always **missing overlay data**, not a stage-math bug. `model()`
  (`public/index.html`, inside the `CA` module IIFE) builds `marks` from
  `st.uploads.team/connect/decision.rows` — if Team/Connect/Decision CSVs weren't (re-)staged
  on the last save, `saveAudit()`'s `carry()` fallback should have preserved the prior year's
  data; check the Data tab shows "N rows carried over from `<year>`" for those slots. If it
  shows nothing carried AND nothing staged, the data really is gone for that year (re-upload).
- **Quad-level funnel breakdown doesn't match the overall funnel** (e.g. overall shows
  Interacted > Came to Youth but every quad panel shows them equal): unmatched (`caOnly`)
  people need grade+gender in the uploaded Connect/Decision CSV to get a `computeQuad()`
  result — grep `computeQuad` and the `people.push(...quad)` call sites in `model()`. Rungs
  filtered by quad should read `p.quad`, never `p.s.quad` (the latter is null for `caOnly`
  people) — the one deliberate exception is `exportQuad()`'s follow-up CSV, which needs a real
  student's `gT`/`grade`/`ph` and can't include `caOnly` people at all.
- **A specific stage looks wrong for one student**: the whole stage ladder is one line in
  `model()` — grep `const stage=(teamActive&&s.gA>0)?5:`. Team requires `s.gA>0` too (a team
  member who isn't currently in a lifegroup is capped below stage 5, on purpose — see the
  comment right above it).
- **Executive brief / deck numbers disagree with the on-screen Overview/Funnel**: they
  shouldn't — `_buildDeckBody()` calls the same `model()`. If they diverge, suspect the deck
  is using a stale `TERM`/`AUDIT` (check `buildDeck(termOverride)`'s prior-state swap/restore).

### Connection Audit — Data tab / upload

- **A re-upload wiped Team/Connect/Decision(/Flows) for that year**: `saveAudit()`'s `carry()`
  helper — grep `const carry=(kind)=>`. It only carries forward when `AUDIT`/`AUDIT_YEAR` is
  the year actually being saved; check the admin didn't switch years mid-upload.
- **Grade/gender not being read from a Connect/Decision CSV**: `parseRows`/`parseMatrixRows`
  (public/index.html) — both look for `grade`/`school grade` and `gender` headers, optional
  (absent on exports that don't have them). `CA.upload(kind, input)` dispatches to one or the
  other depending on file shape.
- **New Year Refresh wizard step stuck / wrong step unlocked**: `_wiz` state object + the 6
  `_wizStepCard` calls in `renderNewYearWizard()` — steps gate strictly in order
  (`step1Done`→`step6Done`). `_wizReset()` only runs when the tab is re-opened, not on save.
- **Full Reset didn't actually clear everything**: `admin.service.ts` `reset()` — confirm it
  still wipes `connection_audits` (added 2026-07-09; a regression here would silently leave
  last year's per-student snapshot behind after a "full" reset).
- **Audit backup/restore (export-all / import-all) 404s or hits the wrong handler**: route
  order in `router.ts` — `/audits/export-all` and `/audits/import-all` (and `/audits/
  finalize-live`) MUST be registered before `/audits/:year`, since Express matches routes in
  registration order and a param route registered first swallows the static ones.

### Connect Setup screen

- **Page scrolls to the top after closing "Add Students"**: `pickerSyncBg()` should be called
  **once**, from `openStudentPicker`'s `onClose` callback — not per add/remove. If it's back to
  being called inside `addConnFromPicker`/`remPick`, that's the regression (repeated
  background re-renders while the modal is open clobber `window.scrollY` by the time it
  closes).
- **A leader's grade/gender checkboxes look wrong when a grade/quad login edits them**:
  `showEditLeader()` — `canBroadenGrades`/`lockGender` gate whether gender is a free `<select>`
  or a disabled one. All 6 grade checkboxes should always show for every role (grades are
  never restricted in the edit UI, only gender is locked for grade/quad).
- **A grade/quad login can't broaden a leader's grades** (403 / no effect): `submitEditLeader()`
  should route grades through `PATCH /leaders/:id/grades` (`LeaderService.updateGrades` —
  deliberately skips the creator/quad-scope ownership check `update()` enforces), not the
  general `PATCH /leaders/:id`. Name/active going through the general endpoint are
  best-effort for these two roles and silently no-op if you don't own the leader — that's
  expected, not a bug.
- **Bottom of every screen has a large dead white gap**: `.pg`'s `padding` bottom value (CSS
  near the top of `public/index.html`) — halved 2026-07-09 (was `76px`, more than the mobile
  bottom-nav it exists to clear, and pure dead space on desktop where that nav is hidden).
- **A leader broadened to a second grade still can't be shown that grade's students in "Add
  Students"**: the picker's pool (`_aS.students`) and the leader-card connected counts
  (`_aS.allocs`) come from `GET /students`/`GET /connections`, which — separately from the
  Leader record's own `grades` — are scoped server-side to the *actor's* own grade/bracket
  (`student.service.ts` `list()`, `connection.service.ts` `listAll()`). Grep `crossGrade`:
  Connect Setup requests `?crossGrade=1` on both (see `CONNECT_PATHS`), which relaxes that
  scoping to "own gender only" so the broadened grade's students actually reach the client;
  the picker's own default-view filter (`window._pickerGrades`, from the *leader's* `grades`)
  then narrows it back down to just that leader's assigned grade(s). If this regresses, check
  `SECTION_OF`/`CONNECT_PATHS` still point at the `?crossGrade=1` paths, not plain
  `/students`/`/connections` — the plain ones must stay grade-scoped for every other screen.
- **Add Students picker shows the wrong grade at the top of a bucket**: `_pickByOwnGradeFirst`
  sorts each of the three buckets so the logged-in login's own grade(s) — not the leader's —
  come first; it reads `window._pickerOwnGrades`, set in `openStudentPicker()` from
  `S.user.grade` (grade role) or `quadGrades(S.user.quad)` (quad role). Admin/oversight have no
  "home grade" so this is a no-op for them (falls back to plain first-name order).
- **Total/Connected/Pending or "Students not Connected" includes students from the wrong
  quad/grade** (e.g. a Girls Yr 7–9 quad login's counts are inflated by Girls Yr 10–12 students):
  `renderConnectView()`'s `inOwnScope` filter (grep it) — `connectable` is built from `students`,
  which is fetched with `crossGrade=1` (see the entry above) and therefore includes other-
  bracket/other-grade same-gender students on purpose, for the leader cards + Add Students
  picker. `inOwnScope` narrows `connectable` back down to `s.quad === u.quad` (quad) /
  `s.grade === u.grade` (grade) before it feeds Total/Connected/Pending and the unallocated
  list — those two must stay wrapped in that filter even if the surrounding code changes;
  `students`/`_aS.students` itself must NOT be filtered (that would break cross-grade
  connecting via the picker).
- **"Students not Connected" list is in a weird order for a quad/oversight/admin login**: sorted
  grade-ascending first, then alphabetically within the grade (`unallocated.sort(...)` in
  `renderConnectView()`, grep the comment above it) — a no-op for grade logins since
  `connectable` there is already one grade.

### Home / My Students — leader identity picker

- **"Not you?" / leader-switch control is barely visible**: both Home's Follow Up card
  (`renderHomeFollowup()`, `changeBtn`) and My Students (`renderMyStudents()`, `msNotYouBtn`)
  render this as a `btn btn-secondary btn-sm` button — if it regresses to `btn-ghost`, it's back
  to reading as a faint text link, the exact thing fixed 2026-07-18. My Students only shows the
  button once `_msLeader` is already set — it sits next to the "I am…" label, not a hidden-state
  swap like Home's (which replaces the whole picker with the follow-up card once chosen).
  Since 2 Jan 2027 Home's [Not you?] [Template] sit on the "Follow up · first name" line (one `.hs-h`); `_smsTplBtn()` is a labelled btn-secondary 'Template' (Students keeps it on the
  title line: a lone button on its own row trips layout-lint's orphan rule).

### Edit phone number says saved, but YS still shows the old number

- `sync.service.ts` `result()` marks the phoneEdit sent (`applyResults`) before it writes the number to the student (`setPhone`).
  If the server stops between the two, Elvanto has the new number and YS keeps the old one. Found by review on 2 Jan 2027, never
  seen live, not fixed. Check Elvanto first, then make the edit again.

### Home hero / tiles / quad nav (7 Dec 2026, ysc-v200)

- **Hero**: no name row (the header names the login). Grade chips first, then the This term table,
  then one row: '› Prev term' left, 'Trends ›' right (`_renderHomeInner`). Home chips TOGGLE like
  Students (`_gsTap`, multi-select; empty pick = All).
- **Tiles**: `_homeTilesRow(u)` draws `.home-tiles` (3 cols, `.bus-tile`, 67 px min since 2 Jan 2027): Bus (`data-home="bus"`
  host kept for `_busHomeUpdate`), Lifegroup report, Flow steps (not leader), Check-in.
  `_homeCheckinTile` returns '' when `bottomNavItems()` already holds `link-checkin`.
- **Quad bottom nav** (`_navItemsBase` quad branch, not quad oversight): Home · Students ·
  Check-in · Connect · Prayers (when on), no More (operator, 2 Jan 2027). With Check-in off the middle
  slot is New person, else Trends. Golden: `src/tests/fixtures/baseline-nav.json`
  (regenerate with `UPDATE_BASELINE=1`, reviewed diff only).
- **Quad Trends > Lifegroups** (`_lgQuadView`): shared `_vgGrades()` pick with Fridays; weekly chart
  sums the per-grade `byGrade[].weekly` (lifegroup-stats.service.ts). Weekly = sum of rounded
  per-grade `avgPerWeek`, so it can be off by 1 per grade (accepted).
- **Student row dots** (`_contactDot`): only amber (consent week) and red (DNC) draw; green/grey
  were dropped on purpose (operator 7 Dec). Not a regression.
- **Error log Who? 'Roster students with no YS record'**: each row has Match (`elMatch`) → Admin >
  Elvanto link > Matching, Unmatched filter (admin only: drawn when `_linkAdminOn()`).
- **A student shows Do not contact but has no Elvanto link**: a flagged Elvanto person has nearly the same name (`dncKey`: spelling and
  spacing ignored). On purpose. If it is a different person, link the student to their own ACTIVE Elvanto profile in Matching
  (an inactive one lets go again at the next push).
- **A Needs linking student is not in "YS students to link"**: by design when the app's copy of Elvanto has no free same-name student
  row, a row with that name is Do not contact, or the row is held by a second YS record (`linkProposals`). The group is up to 60 s old.
- **Message template refused as too long**: `leader.service.ts` `smsTemplate` max is 1500 chars (was
  500, operator 7 Dec); the column is plain `text`, the SPA textarea has no maxlength.

### Prayers screen

- **Add Prayer FAB overlaps the bottom nav / sits too low**: `.pfab` (CSS near the top of
  `public/index.html`) — `bottom` was raised `76px` → `114px` on 2026-07-18 (~1cm) to clear the
  nav more comfortably. If it drifts back down, that's the value to check first.
- **Add/Edit Prayer modal's "For" field has no way to pick between a student and a general
  (no-student) prayer, or it's back to a sentence-styled link**: `openPrayerModal()`'s `forHtml`
  branch for a brand-new, not-yet-locked prayer renders a `Student`/`General` tab pair
  (`#pr-for-tab-student`/`#pr-for-tab-general`), toggled by `_prayerUsePicker()`/
  `_prayerUseGeneral()` — replaced the old "Not about a specific student — mark as general" link
  2026-07-18. `window._prayerPickStudentId` stays tri-state (`undefined` = nothing chosen yet,
  blocks submit; a student id; `null` = general) — don't collapse that back to a boolean.
- **A grade/quad account sees a general prayer it shouldn't (or can't see one it should)**:
  `access-control.ts`'s `canAccessGeneralPrayer()` (grep it) — checks the viewer's grade+gender
  against `createdByGrades`/`createdByGender`, captured at creation time by
  `generalPrayerCreatorScope()`. admin/oversight/leader viewers always pass; a grade/quad viewer
  needs a grade overlap + gender match. If a general prayer is wrongly wide-open, check whether
  it predates migration `0007` (existing rows have `created_by_grades`/`created_by_gender` both
  `NULL`, which reads as "no boundary" on purpose — not a bug, a deliberate backward-compat
  default for prayers created before this scoping shipped).
- **A junior `leader` account gets "Access denied to this student" adding/viewing a prayer for
  their OWN connected student**: this was a real bug (fixed 2026-07-18) — `canAccessStudent()`
  always returns `false` for role `leader` (not one of `canAccessGrade`'s switch cases).
  `prayer.service.ts` now special-cases `actor.role === 'leader'` the same way
  `student.service.ts`/`atrisk.service.ts`/`connection.service.ts` already did, resolving via
  the optional `connRepo` param (`findByStudentAndLeader`/`findByLeader`) instead of
  `canAccessStudent`. If this regresses, check `container.ts` still passes `connections` as
  `makePrayerService`'s 4th arg.
- **Every `/prayers` call fails with a generic toast ("Request failed"/"Could not save"), and
  it looks like nothing reaches the server at all**: check `vercel.json`'s `routes[]` regex
  FIRST, before touching any app code. This was a real incident (2026-07-18) —
  `GET /prayers` was returning `200 text/html` (the SPA shell) instead of hitting
  `/api/index.ts`, because `prayers` was in `sw.js`'s `API_RE` and in Express's `router.ts`
  but never added to `vercel.json`. Confirm with `curl -sI <url>/prayers` — if
  `content-type` is `text/html` instead of `application/json`, or status is `200` instead of
  `401` when unauthenticated, that's this bug, not a code bug. Same root cause class as the
  `/manifest.json` incident (2026-07-11, "Generalisation went LIVE" section above) — **any
  new top-level API resource added anywhere in this app needs three edits, not two**:
  `router.ts`, `sw.js`'s `API_RE`, AND `vercel.json`'s `routes[]` regex. `curl` the new route
  directly post-deploy (expect JSON + the right auth status code) — don't just check
  already-covered routes and assume it generalises.

### Elvanto export guides ("How do I export these files from Elvanto?")

- **A guide button does nothing at all when clicked** (no overlay, no error toast): open the
  browser console — this is almost certainly a **thrown exception inside the `onclick`**, which
  fails silently by design. Real instance, fixed 2026-07-30: `EXPORT_GUIDES` is a **function**
  (`EXPORT_GUIDES()`, so its copy picks up customised labels at call time), but three call
  sites still indexed it like the object it used to be — `EXPORT_GUIDES[key]` → `undefined` →
  `TypeError` on the next property read. All three now go through **`_egGuide(key)`** (grep it);
  if a new call site is added, it must use that accessor too. **Both** buttons (Import screen
  and the CA Data tab) share this one viewer, so a break here always takes out both — if only
  ONE button is missing, it's the gating below, not this.
- **A guide button isn't rendered at all**: `_exportGuidesOn()` — Youth Setup → Modules &
  Import → `modules.exportGuides` set to `'hidden'` removes both buttons. Expected, not a bug.
- **A screenshot is missing/broken in a step**: images are plain static files under
  `public/img/export-help/*.png`, cache-first in the SW — replacing one needs a `CACHE` bump in
  `public/sw.js` or the old image is served forever.
- **Guide copy shows "Friday Nights"/"Lifegroup" for a ministry that renamed them**: the steps
  read `L('serviceNight')`/`L('smallGroup')` at call time — if a literal is showing instead,
  that string was hardcoded rather than going through `L()`. Note the *Elvanto* UI values in
  the copy (e.g. "Demographics: Youth") are deliberately NOT wired to `L()` — they're Elvanto's
  own option names, not this app's terminology.
- Regression coverage: `src/tests/export-guide.test.ts` extracts the real functions from
  `public/index.html` and drives them against a DOM stub — run it after touching anything in
  the `_eg*` block.

### Mobile viewport / iOS Safari quirks

- **White/grey gap appears below the bottom nav after using the keyboard** (e.g. typing in the
  Add Prayer modal's text field, then dismissing the keyboard): WebKit can leave the fixed
  header/bottom nav laid out against the stale keyboard-open viewport height instead of
  relaying out against the restored one, exposing a strip of body background below `.bot-nav`.
  Fixed 2026-07-18 with `_fixViewportGap()` (grep it, defined right after `_positionNprog`) — a
  same-position `window.scrollTo(0, window.scrollY)` nudge on `visualViewport.resize` (plus a
  delegated `focusout` fallback) forces WebKit to recompute fixed-element layout. If the gap
  comes back, check those two listeners are still wired, or that a newer iOS Safari needs a
  different nudge (this was tuned from a bug report + screenshot, not reproduced locally —
  there's no iOS device in this environment, so if it recurs, get a fresh screenshot + iOS
  version before assuming the same fix will cover it).
  **Caveat found 2026-10-09 (WebKit source):** `LocalDOMWindow::scrollTo` returns early when
  the target is the current origin, so this nudge does nothing while the page is scrolled to
  the top.
- **Gap below the bottom nav right after a page reload, until the screen is dragged**
  (2026-10-09, installed home-screen app, iPhone 16/17 Pro). Measured from screenshots: the nav
  sat exactly **62pt** (the status-bar height) above the screen bottom; its own height and
  safe-area padding were unchanged. Trigger: `location.reload()` (Bus "I am" / "Not you?" since
  `bab344f`, and the SW `controllerchange` reload). Mechanism (WebKit source, not reproduced on
  a device here): after a new document commits, `WebPage` drops visible-content-rect updates
  from before the commit and builds its own fixed-position rect until a fresh update arrives;
  a user scroll sends one. Fixed with `_reloadViewportFix()` (called at the end of `boot()`):
  only in `navigator.standalone` and on a `reload` navigation, it drops `viewport-fit=cover`
  from the meta viewport 150 ms after render and restores it two frames later, which makes
  WebKit send a fresh update (same workaround as tophatch/swift-pwa#285, measured on an iOS 27
  device for the related bug where a navigation leaves the next page's safe-area insets stale).
  Expect a one-frame shift. **If it doesn't fix it or the shift is visible**, the WebKit-source
  alternative is toggling `, interactive-widget=resizes-content` the same way. It doesn't touch
  inset behaviour, but may not be enabled in shipping iOS.
  **24 Nov 2026 (`ysc-v186`):** still seen after the Fable round (`ysc-v185` ran the toggle at the
  start of `boot()`, reloads only). The owner's screenshots showed it on a plain open, and on the
  sign-in page too: the 100dvh blue page also ended 62pt short. So the whole layout viewport is short,
  not only the fixed rect, and taking the nav out of `position:fixed` (held item G4) would not help.
  The toggle now runs on every installed-app open plus `pageshow` from the page cache. `_vpSnap()`
  records screen / innerHeight / visualViewport / clientHeight / 100dvh / safe insets at open and 1 s
  later, printed under Admin > System as "Screen:". Next step if the gap stays: read those two rows
  (open vs 1s) from a gap open; delete `_vpSnap` once settled.
  **Readout from a gap open (24 Nov 13:26, sign-in page):** open `inner 812 dvh 812 safe 0/0`, 1s
  `inner 812 dvh 812 safe 62/34` on a 874 screen. The band is outside the page (inner 812) yet the top
  inset says 62: the page draws under the opaque band and ends 62pt short. A touch or typing heals it;
  the viewport toggle does not. `ysc-v187`: `_vpCheck()` at 1 s detects that contradiction
  (standalone, top inset > 0, inner + inset <= screen) and does a 1px scroll and back (html gets
  `min-height: calc(100dvh + 2px)` for two frames so the sign-in page can scroll); the readout adds a
  `nudged` row. If the `nudged` row still shows safe 62 with the gap visible, a scroll is not enough.
  Related: in the same screenshots the status-bar strip is light, not our blue header, so
  `env(safe-area-inset-top)` is 0 on that device. That is WebKit bug 301994 ("Status bar
  remains visible in fullscreen", home-screen apps, reopened for iOS 26.5 / 27 beta), not our
  CSS. Tests: `src/tests/reload-viewport-fix.test.ts`.
- **Can't scroll to the very bottom of a tall screen** (last row/button sits behind the bottom
  nav, most noticeable on Prayers / My Connections / Connect Setup): `.pg`'s bottom padding (CSS
  near the top of `public/index.html`, the `/* Page */` rule) — must stay `≥76px` (`+safe-b`) to
  clear `.bot-nav`'s real rendered height (~57-68px). Fixed 2026-07-24 after it regressed to
  `38px` on 2026-07-09 from a flawed "matches desktop dead-space" rationale — desktop already
  zeroes this padding independently via its own media query, so the mobile value only ever
  needs to clear the mobile nav. If this drifts short again, cross-check against `#toast`
  (`bottom:76px`) / `.pfab` (`bottom:114px`) — both already encode the real clearance this nav
  needs and should stay roughly consistent with `.pg`'s padding.

### Student profile modal (`showStudentDetail`)

- **Leaders connected (the already-connected list) shows a scrollbar / gender+grade**: it
  shouldn't — that list is meant to be plain/uncapped. The capped ~2.5-row scrollable preview
  belongs on the **"search a leader to assign"** results (`sdLeaderSearch()` → `#sd-llist`,
  class `.leader-assign-list`), which also shouldn't show gender/grade. If these two got
  swapped again, that's the same mistake made once already this project's life — check
  `assignedHtml` (plain map, no wrapper) vs `sdLeaderSearch()`'s `el.innerHTML` (wrapped,
  name-only rows).
- **"Connect →" button reappears at the bottom**: it was deliberately removed (2026-07-09) —
  the modal's only action button should be "Close".

### Health tab (`renderAtRisk`)

- **Tooltip too technical for a non-technical leader**: the `helpTip(...)` next to the "Health"
  heading — keep it in plain language (no "stream"/"rate"/"20-point swing" jargon); the
  underlying model (`computeStatus` in `atrisk.service.ts` / `_arQualChips`) is
  threshold-free and shouldn't need to change just because the tooltip wording does.
- **Card's profile icon does nothing / wrong student**: the `onclick="showStudentDetail('${s.id}')"`
  button added to each card in the `AR_SEC` loop, bottom-right, `position:absolute`.

### Accounts / passwords

- **A leader's phone is lost:** Admin > Accounts > Login activity > the leader > **Remove** (or Accounts view > the login > Signed in). It stops within 60 s and its alerts stop. Not listed under the leader = look under the login (the pick may be old). To cut every phone and alert on a login, reset its password: do that too when the phone had signed out (it is not listed, but its alerts stay on) or when two rows look the same. After removing a lost admin phone, look in Accounts for logins you did not make.
- **"Why did the app ask for the password?"** A phone stays signed in for 30 days since use, 90 days at most (`remembered_phones`, `auth.service.ts` `renew`). Other causes: Sign out, Remove, a password reset or change, the account deactivated, another login signed in on the same browser, cookies or site data cleared. The check-in login gets no phone and signs in each youth night. A page showing "Can't reach the server" at a session end means `/auth/renew` got no answer, a 5xx or a 429; nothing was dropped.

- **iOS doesn't offer to save a password after login/change-password, or only sometimes**:
  expected to be imperfect — Safari has no Credential Management API, so `_offerSaveCredential()`
  (public/index.html, Chrome/Edge/Android only) is a no-op there; Safari's own save prompt
  depends on the real `<form>`/`autocomplete` hardening on `renderLogin`, `renderMustChangePassword`,
  and `showChangeOwnPassword` (2026-07-24, see docs/archive/history/HISTORY.md "Password-manager save hardening ... (2026-07-24)" and "Login form hardened further ... (2026-07-24)").
  "Sometimes" specifically on the **login** form pointed at a timing race — `go('home')` used to
  wipe the login DOM (incl. the just-submitted password field) in the same tick as the response,
  giving Safari's disappearing-field heuristic no time to fire; now wrapped in
  `setTimeout(..., 150)`. Confirmed worse on the **installed "Add to Home Screen" app**
  specifically (standalone `WKWebView`, not a Safari tab) — that's a known, only partially
  fixable iOS platform limitation, not purely a code bug. If it's still unreliable after this,
  compare a plain Safari-tab login against the home-screen-installed app on the same device
  before assuming the timing fix needs more tuning.
- **A login-screen help link is missing, or `/save-password.html` (or `/install.html`) 404s**:
  two separate things to check. (1) **Link missing**: both links live in ONE UA-gated paragraph at
  the end of `renderLogin()` (`/iPhone|iPad|iPod|Android/i.test(navigator.userAgent)`) — they are
  **phone-only by design**, so not seeing them on a laptop/desktop browser is correct, not a bug;
  spoof a phone UA before investigating further. (2) **404 on the page itself**: these are plain
  static files in `public/` (`save-password.html`, added 2026-07-30; `install.html`), served by
  `express.static('public')` / Vercel's `{ "handle": "filesystem" }` step — check the file is
  actually committed, and that no new `routes` entry in `vercel.json` shadows it before the
  filesystem handler runs (that ordering is what bit the dynamic `manifest.json`). Neither page is
  an API route, so `API_RE` in `sw.js` is irrelevant here; a stale copy served after an edit means
  the SW cache version wasn't bumped.
- **Admin's "Reset password" doesn't show the new password afterward**: `submitSetPassword()`
  should open a follow-up modal with a copyable `<input readonly>`, not just a toast — the
  value can never be retrieved again since it's bcrypt-hashed one-way.
- **Self-service "Reset Password" (Connect Setup, key icon) fails**: `POST /accounts/me/password`
  (`AccountService.changeOwnPassword`) — verifies the CURRENT password server-side; requires no
  `admin:manage` permission (any authenticated actor can change their own). Distinct from
  `POST /accounts/users/password` (admin resetting someone else).
- **A login gets stuck on "Set a New Password" / every screen 403s with `MUST_CHANGE_PASSWORD`**:
  expected for any account with `must_change_password = true` (2026-07-09) — seeded/migration
  005 accounts, until they successfully call `POST /accounts/me/password`. Not a bug unless the
  account has already changed its password (check `account.service.test.ts` — `changeOwnPassword`
  should have cleared the flag) or it's an admin-created account that was never seeded (`create()`
  in `account.service.ts` defaults `mustChangePassword: false` — if a freshly-created account is
  gated, that default regressed). The gate itself lives in `express-adapter.ts` right after
  `resolveContext` and in `render()` (public/index.html) via `S.user.mustChangePassword`.
- **Editing a grade account's grades doesn't update the display name, or DOES update a name the
  admin already customised** (2026-07-11/12): `suggestEmail()` (public/index.html) — it only
  overwrites the username/display-name fields while their CURRENT value still equals what it
  last generated, tracked in `_acctAutoEmail`/`_acctAutoName`. `showEditUser()` seeds those
  trackers by comparing the account's stored email/displayName against
  `_acctSuggestedGradeEmail`/`_acctSuggestedGradeName` for its CURRENT grades/gender — if they
  don't match (already customised), the trackers are set to `null` so nothing gets touched. If a
  seeded prod grade account (`grade9g` etc.) isn't recognised as "still default", check its
  `gender` column isn't null — migration `0004` should have backfilled it (see "Seed demo
  accounts" in CLAUDE.md).
- **Inactive accounts aren't at the bottom of their role group in Accounts**: the stable sort in
  `renderAdminView()` (grep `status === 'inactive'`) runs AFTER the existing grade-number/
  quad-label sort — if a role group looks unsorted, check both sorts are still there and in that
  order (JS `Array#sort` is stable, so reordering them would silently drop one).
- **A grade/quad account row's background tint looks wrong**: `_loginGender(u)` drives the
  `.acct-girls`/`.acct-boys` class in `renderAdminView()` — it mirrors the backend's
  `deriveActorGender()` (explicit `gender` field first, username/quad fallback), so a wrong tint
  usually means the account's `gender` field doesn't match what you'd expect, not a CSS bug.
- **Admin account preview (2026-07-12)** — "Preview" button, Admin → Accounts, active grade/quad
  rows only: `enterPreview(id)`/`exitPreview()` (public/index.html) swap `API`'s token + `S.user`
  to/from a real session minted by `POST /accounts/users/:id/preview`
  (`AccountService.previewAccount` + `AuthService.issueTokenFor` with an actor-override param).
  It's a genuine impersonation, not a simulation — RBAC/nav/writes are all real, on purpose (no
  write-blocking, no audit log — see `docs/archive/specs/2026-07-12-admin-account-preview-design.md`).
  - **No Preview button on a row**: only shows for `role in (grade, quad)` AND
    `status === 'active'` — check both, not just role.
  - **Exit Preview button missing/banner not showing**: gated on `_previewStash` being non-null
    (module-level var, mirrored to `localStorage['yap_preview_stash']`). If it's null after a
    page refresh mid-preview, the boot-time restore (top of `boot()`) didn't find the
    `localStorage` key — check nothing else calls `localStorage.removeItem('yap_preview_stash')`
    (currently only `exitPreview()` and `doLogout()` do).
  - **Previewing a never-logged-in account immediately shows its forced "Set a New Password"
    screen**: the controller forces `mustChangePassword:false` in both the minted token AND the
    response's `user` object, and `boot()`'s `/auth/me` refresh re-applies that override
    (`_previewStash ? {...user, mustChangePassword:false} : user`) since `/auth/me` itself always
    returns the raw DB value. If this regresses, check that override wasn't dropped from one of
    those three spots.
  - **Stuck in preview with no way back**: `exitPreview()` restores the admin's stashed
    token/user — if the admin's own token had ended by the time they exit, the next call renews it
    from the admin's phone cookie; only if that is refused does the sign-in page show.
  - **Preview session dies after ~1h even though the button/banner are still showing**: expected
    (2026-07-12, independent review follow-up) — the preview token now uses a short
    `PREVIEW_TOKEN_TTL_MS` (1h) and is never renewed. The next API call goes back to the admin session
    ("Preview expired"); "Exit
    Preview" still works fine regardless (it's a pure client-side token swap, no server call). If
    a preview needs to last longer than that reliably, that's a product question (raise the TTL
    constant in `auth.service.ts`), not a bug.
  - **Preview icon looks wrong / no confirm popup before previewing**: the button/banner use
    the `eye` IC key (grep `icS('eye')`); `confirmEnterPreview(id)` shows the "Do you want to
    preview the X login?" modal and only calls `enterPreview(id)` on confirm — if either
    regressed, check the row's `onclick` still points at `confirmEnterPreview`, not
    `enterPreview` directly.
- **The protected admin account's Display Name field won't save, or its Username field DOES
  save** (should be the reverse, fixed 2026-07-12): `isProtectedAdmin()`
  (`account.service.ts`) / `_isProtectedAdmin()` (public/index.html) key off `email === 'admin'`
  (falls back to `displayName === 'Admin'` for an account already renamed under the old rules —
  see CLAUDE.md). If a protected account's username changed anyway, check `AccountService.update()`'s
  guard is still checking `patch.email` (not `patch.displayName`) before the uniqueness check.
  If the Edit Account modal has the wrong field disabled, check `showEditUser()`'s `_protectedEdit`
  const is applied to `#u-email`, not `#u-name`.

### Allocation import

- **"Auto-create leaders that don't match an existing leader" checkbox does nothing / creates the
  wrong grade or gender**: the checkbox (`#alloc-auto-leaders`, removed with the Admin Data tab 2026-10-22, so it is now always off) was read at
  upload time in `processAllocationImport()` and sent as `autoCreateLeaders` on
  `POST /connections/allocations/import` — confirm it's actually checked (default OFF) and the
  request body has it. Server-side, `deriveLeadersToCreate()` (`connection-allocations.ts`) only
  derives a new leader's grade(s)/gender from an UNAMBIGUOUS single-student match per row — a
  leader name paired only with an ambiguous (duplicate-name) or unmatched student contributes
  nothing, so a leader created from rows like that gets `grades: []`, `gender: null`. Check
  `report.leadersCreated` (returned alongside the usual counts) to see exactly what was derived
  before assuming a bug.

### Youth Ministry Setup / ministryConfig

- **Whole app blank / every screen fails / can't reach Admin, after saving Setup** — and a
  toast said "validation failed": the stored `app_settings.ministry_config` is a jsonb *string*,
  not an object. `getSettings()` runs on nearly every request and used to throw in
  `MinistryConfigSchema.parse` → total lockout (you can't fix it in-app because Admin itself
  won't load). **Recover immediately** via Supabase SQL:
  `update app_settings set ministry_config = '{}'::jsonb, service_min_attendance = 100;`
  (`'{}'` = current YS Brisbane defaults). Root cause was the jsonb WRITE — see next entry. The
  READ is now resilient (`parseMinistryConfig` in `supabase.settings.ts`: unwraps a stringified
  blob, falls back to defaults instead of throwing), so this can't fully brick the app anymore,
  but a bad write still misbehaves.
- **A jsonb column round-trips as a double-encoded string** (config, `users.grades`, audit
  snapshot, notification target): NEVER write jsonb as `` `${JSON.stringify(x)}::jsonb` `` —
  postgres.js sees the `::jsonb` cast, types the param jsonb, and runs its OWN `JSON.stringify`,
  encoding an already-stringified string twice. **Always use `this.sql.json(value)`** (grep it in
  `supabase.settings.ts` / `supabase.users.ts` / `supabase.connection-audit.ts`). Regression test:
  `ministry-config-encoding.test.ts`.
- **A Setup field (Branding/Terminology/Modules & Import/Structure & Roles) doesn't save**: every
  input in `_youthSetupBody()` (public/index.html — was called `renderMinistrySetup` in older
  notes, renamed since) writes to `_setupDraft` via `_setupSet` / `_setupSetNum` / `_setupSetList`
  (arrays), and `saveMinistrySetup()` (behind a confirm modal, `confirmSaveMinistrySetup()`,
  since 2026-07-11) PATCHes the whole draft to `/settings`. The backend accepts/validates it in
  `settings.service.ts` (`mergeMinistryConfig` → full `MinistryConfigSchema`). If a value is
  rejected, the whole save is (clear error toast) — check the field against the schema in
  `src/core/ministry-config.ts`. Client defaults live in `MINISTRY_CONFIG_DEFAULTS_CLIENT` — keep
  in sync with the server `MINISTRY_CONFIG_DEFAULTS`.
- **"Deploy to another church" guide looks wrong / empty**: `_deployGuideText(cfg, svcMin)`
  (public/index.html) is a pure string builder off the current draft; Copy/Download go through
  `copyDeployGuide` / `downloadDeployGuide` → `_downloadText` (Blob + `a.download`, same pattern
  as the CSV/xlsx exports).
- **A branding/terminology change didn't appear everywhere**: expected — the header/nav are built
  once at login (`_initShell`) and only rebuild on re-login; stats cache ~60s. Not a bug.
- **A quad/grade/oversight/leader login can't sign in / its account looks deactivated after a Setup
  save, and nobody manually touched Accounts** (2026-07-11): expected if that role's toggle in
  Structure & Roles was just switched OFF and saved — `settings.service.ts`'s `update()` diffs
  `roles.enabled` before/after the merge and bulk-deactivates every currently-active account of a
  role that flips `true→false`. Turning the role back on does **not** reactivate them (deliberate —
  see the comment above the loop); an admin must flip each one back on individually in Accounts.
  The Accounts screen also hides that role's whole section while its toggle is off, even if
  inactive accounts of that role still exist (`renderAdminView`'s `rolesEnabled[role] === false`
  check) — if an admin can't find a role's accounts to reactivate them, the toggle needs to be
  switched back on first before they become visible again.
- **"Set Password & Continue" leads to a blank page** (fixed 2026-07-11, don't reintroduce): see
  the "Forced password change" gotcha in CLAUDE.md's Security notes — `changeOwnPassword` must
  keep returning a fresh token (`{ ok, token }`) and both frontend call sites
  (`submitMustChangePassword`, `submitChangeOwnPassword`) must keep swapping to it via
  `API.setToken()`. If this regresses, the symptom is the old one: the page after password-set
  looks broken/stretched and every subsequent request 403s `MUST_CHANGE_PASSWORD` until the user
  manually signs out and back in.
- **"Apply account layout" button is missing, or won't turn active**: it's ALWAYS rendered now
  (2026-07-12) at the bottom of Structure & Roles, next to Save — if it's not there at all, check
  the render didn't throw before reaching it. Greyed out ("already aligned") is computed
  CLIENT-SIDE from `_adminData.users` + the SAVED settings (not the draft) via
  `planCohortAccountLayoutClient()` (public/index.html) — it must stay in sync with the backend's
  `planCohortAccountLayout()` (`cohort-account-layout.ts`); if the button says "aligned" but the
  server's own preview shows a real diff (or vice versa), the two have drifted. Also remember it
  targets whatever's SAVED, not the unsaved draft — changing Cohort model or the Grade 6 toggle
  and clicking the button before hitting "Save Youth Setup" reconciles against the OLD structure.
- **Grade 6 toggle doesn't change the account layout the way you'd expect**: `gradeBrackets()`
  (`cohort-account-layout.ts`) anchors brackets from the TOP down (`11-12`, `9-10`, ...) and folds
  whatever's left into the LOWEST bracket — turning Grade 6 on should widen the lowest Simple
  bracket to `6-7-8`, NOT add a 4th bracket/account. If a 4th Simple account shows up, this
  function regressed back toward simple forward-chunking.
- **Switching the Cohort model dropdown didn't change Director/Quad below it**: expected to,
  via `_setupSetCohortModel()` (2026-07-12) — Complex turns both on, Simple turns both off. If it
  doesn't, check the `<select>`'s `onchange` still calls that function and not the older
  `_setupSet('structure.cohortModel', ...)`.
- **A Simple-ministry grade/quad login can see students outside its own grade/gender**: this
  would be a REGRESSION of the bug 8 follow-up fix (2026-07-12) — see the RBAC entry directly
  below before assuming it's expected "flat ministry" behavior. It isn't, as of that date.
- **Branding → Logo only offers "Default mark" / "Upload image", no "Paste SVG" option**:
  expected (2026-07-12, independent review follow-up) — raw-SVG-paste branding was removed
  entirely, not hidden. Its sanitiser (`sanitiseLogoSvg`) had a real XSS bypass (didn't strip
  unquoted event-handler attributes) and the markup rendered unescaped on the public, pre-auth
  login screen. Don't re-add a "Paste SVG" mode without a real sanitiser (proper SVG-profile
  DOMPurify, not a regex denylist) — see CLAUDE.md's Security notes.
- **"Apply account layout" preview shows an amber "N accounts may need a manual check" warning**:
  not a bug — that's the `mismatched` list (2026-07-12 follow-up): a username matched a target in
  the plan, but the account's actual `grades`/`gender`/`quad`/`role` disagree with what that
  username implies. The action never edits a matched account (by design), so this is purely
  informational — the admin needs to fix the flagged account manually (Edit Account) if the
  drift is real. Logic is `findMismatchReason()` in `cohort-account-layout.ts`; if it's firing
  when it shouldn't (or staying silent when it should fire), check `account.service.ts`'s
  `planCohortLayout`/`applyCohortLayout` are still passing `grades`/`gender`/`quad` through in
  the `all.map(...)` call — the check is silently skipped for any field a caller doesn't supply.

### RBAC / scoping (backend)

- **A role can/can't do something and you're not sure why**: `src/services/access-control.ts`
  is the ONLY place role→permission mappings live — grep the `Action` union and
  `ROLE_PERMISSIONS`, don't chase role checks scattered through services.
- **A grade/quad login is blocked from editing a leader they'd expect to own**: `leader.
  service.ts` `update()`'s ownership check (`createdByGrade !== actor.grade` for grade role;
  `assertLeaderInQuadScope` for quad) — most real leaders are auto-created by CSV import
  (`createdByGrade: null`), so this blocks almost everyone by design. The **only** two
  endpoints that deliberately skip it are `updateSmsTemplate` and `updateGrades` — both have a
  comment explaining why (no server-side binding between an Actor and "the leader they
  identify as").
- **`cohortModel: 'none'` (Simple ministry) — do NOT make this bypass grade/gender scoping
  again.** It used to (`canAccessGrade`/`genderScopeOf` in `access-control.ts` short-circuited to
  "everyone sees everyone" under `'none'`, documented at the time as a deliberate "known trap").
  That was found to be wrong and fixed 2026-07-12: a Simple ministry's grade/quad accounts are
  now scoped to their assigned grades/gender exactly like a Complex ministry's — cohortModel only
  changes account LAYOUT (bug 8's "Apply account layout") and report-breakdown granularity
  (`overview`/`trends`/`lifegroup-stats` still legitimately hide `byQuad`/`byGrade` under
  `'none'` — that part is fine and unrelated to per-actor scoping). `genderPolicy`
  (`strict`/`soft`/`off`) is the only thing that still relaxes gender scoping, independent of
  cohortModel. See `visibility-matrix.test.ts` for the regression coverage.

### Production performance / DB connection issues

**`/health` db down, why XX000 right after a deploy** = Supavisor session pool full of idle backends; remedy in `docs/areas/env-prod-db.md` (7 Dec 2026 entry).

Don't re-diagnose from scratch — CLAUDE.md "Production database" (levers + remedy) and docs/archive/history/HISTORY.md
"✅ RESOLVED — the actual root cause was the pooler CONNECTION MODE (2026-07-06)" (full investigation) has the full multi-day
investigation, dead ends, and the actual fix (session-mode pooler + per-account rate limiting).
The mitigation levers (idle_timeout, pool size, `max`) are listed there too — check that section
before touching `client.ts`'s pool config.

### Drop Home Ministry (internal `bus`; was "Bus Ministry" until 2026-12-10)

- **"Monthly free routing limit reached; resets on the 1st" (429) / admin confirm "Run anyway" (409 `ROUTING_LIMIT_CONFIRM`).** T10 guard: `routing_usage` row for the Brisbane month (`month`, `shipments`). Each optimizeTours POST adds its shipment count (retries too; cached analysis answers are free). Over 1,000 a solve is refused; admin override is per request (`routingOverride=1`). A car re-order that hits the limit keeps its stop order and the toast says the route was not re-optimised (`reorderLimit`). If routing stops for everyone, read the count line on the Bus screen (admin) before suspecting Google. Usage READ failing refuses solves (fail closed); a failed WRITE only logs `[routing] usage write failed`. Google bills by US Pacific month, so the Brisbane month is a little off at the edges (accepted).
- **Label still says "Bus" somewhere.** User-visible text goes through `L('busMinistry')` / words; a stored old default is mapped on read. A hard-coded string is a bug (Charter bus is the one exception). The console's copy of `module-tree.json` may still say Bus until its next sync.

- **Generate / analysis toast "Couldn't reach Google Maps" (502 `ROUTING_FAILED`).** Vercel logs show `[routing] <what> <status>: …` (key redacted). Usual causes: an API not enabled in the Google project (Route Optimization, Places API (New), Routes API, Maps Static API), the service account missing the Route Optimization role, or a `GOOGLE_SA_PRIVATE_KEY` pasted without its `\n` line breaks (`normalisePrivateKey` handles literal `\n`, not a mangled key). Nothing was changed and the lock was released.
- **Prod quietly gives straight-line "fake" routes.** One of the four Google env vars is missing — look for `[routing] Google env not set` in the logs.
- **"X is generating routes…" banner won't go away.** The lock auto-expires 30 s after `lock_until`; the next Generate takes it over. If it persists, the clock or the version poll is stuck, not the DB.
- **Rider shows "No map pin" / Generate says "N need a map pin".** Their saved address has no place ID (added in R1 or typed without picking a suggestion). They're never sent to Google; re-pick the address from the suggestions.
- **First car / first rider missing after a solve.** Google's proto3 JSON omits zero values (`vehicleIndex`, `shipmentIndex`, skipped `index`, `"0s"`). Parsers must default to 0 — see `parseOptimizeTours`.
- **Route minutes missing on a car card.** By design — drive times are not stored (Google terms); only the device that last generated shows them. Route analysis always has them.

One-off incident notes from 2026-10 (UX batch, run 2026-10-15b): `docs/archive/history/debug-incidents-2026-10.md`.

### 10 Dec 2026 fix round (ysc-v207, migrations 0072/0073)

- **Oversight login sees fewer leaders in ID Checks / Gifts / Lifegroups than before.** By design (T11): quad oversight gets only leaders it is ticked for (`id-check.service.ts` allow list, `leader-lifegroups.ts` `allow`). Fix the ticks in ID Checks access, not the code. "No leaders are ticked for you yet. Ask the admin." = zero ticks.
- **A lifegroup or leader missing from the Leaders Discipleship Lifegroups tab.** Rule (operator 2026-12-10, `buildLeaderLifegroups`): under a quad, rows = every quad leader (grades/students, or on the roll of a quad-named group with its gender) + quad oversight's ticked leaders; columns = the quad's groups + every group a listed leader is in (grey); others on those rolls = grey rows at the bottom. Every on-roll group is a cell and counts in Overall, 0 weeks included. Still missing = no `lifegroup_leader_attendance` rows: the import only records a leader tagged "(leader)" in that group's export, matched by name, for weeks with a youth mark (`import.service.ts`).
- **New person: "Connected with" picker missing or Undo gone.** Picker shows for the leader holding the live on-the-way row (`_npLeaders`); after a reassign (`POST /intake/new-people/:id/reassign`, saved `how:'assign'`) the Undo bar is hidden on purpose; move it back with the picker.
- **"In Elvanto as a leader, not in YS" person vanished.** Declined (T13, `link_declined_leaders`, admin only); "Show declined (N)" > Undo. Acts by person id.
- **Lifegroup report stuck "Adding X to the group, then sending…".** T19: the phone holds the report (`_late`) until the add's answer; 10 min from the add's POST (not the tap) then it sends without them ("was not added in time"); a refused/gone add releases at once. Editing an existing report: the late student goes as a named guest (console `lateGuests`) and is a member option next time.
- **New People phone hidden for a leader in the consent week.** T20a: `/link/flows` applies the consent waiting rule like other student routes. Unmarked (no consent yet) phones still show to leader/quad unless Setup `hideUnmarkedPhones` is on (operator decision pending).
- **App lags / screen does not load after Back or a screen change (10 Dec diagnosis, `C:\dev\ys-fix-1210\lag-diagnosis.md`).** Home, Students, Connect, Trends, Admin and Prayers reuse data under 30 s old (`Cache`); Drop Home, Check-in, Lifegroups and Flows always refetch. A failed load can sit on placeholder rows 20-45 s (20 s server guard, one 503 retry, 25 s client abort) before Try again. Supabase was healthy 8-10 Dec; connections spike after every deploy (cold starts + every phone reloading on a `ysc-vN` bump), so many ships in one day make it worse. Fixed (ysc-v209): Drop Home shows placeholder rows instead of a blank page; `boot()` fetches `/settings` alongside `/auth/me`. Not yet measured: Vercel request durations (the Vercel MCP got 403 for team `citipointe-youth`).
