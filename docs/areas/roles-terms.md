# Roles (more rules), quads, term model, trends

Core role table + scoping: `src/services/CLAUDE.md`. Roles (L1, Dec 2026): `leader < quad < oversight (optional quad) < admin`, plus the door-only `checkin` login (below, outside the hierarchy). Quad oversight (`oversight` with `quad` set) reaches its quad like a quad login, keeps oversight's writes, cannot import, sees its quad's DNC phones only per row in `/link/flows`. The Grade role is deleted: a stored grade row cannot sign in. The `director` role was renamed `oversight` (migration 0052, 2026-10-30); older rounds in the archives still say director.

**Quad oversight in the SPA (L1-SPA, Dec 2026):** drawn like its quad's login on every screen (its quad's grades and gender, the grade filter and Home grade buttons, no gender chips, no `/connections` read) through `_quadOf`/`_seesAll`; keeps oversight's powers (notices to its own group, ID checks, flows, bus history, Assign) and the `?pick=1` "I am" list. No Needs-attention card (IA-100), no Import or Connection Audit (IA-80, also by URL), badge `<Quad> oversight`. Ticked out-of-quad leaders show read-only (IA-78). On Leaders Discipleship it sees the leaders ticked for it, of any quad, and on Lifegroups its whole group too, including Jnr/Snr visitors who attended one of its lifegroups and the lifegroups they visited, by name; the scope is strict under every `genderPolicy` (D6).

**Quad leader (17 Dec 2026):** not an account and not a role: the person who knows the PIN of a shared `quad` login. The PIN opens Leaders Discipleship on that login and nothing else (`docs/areas/id-checks.md`). Quad oversight stays in the code as a capability, but quad leaders no longer get such an account.

**Bus permissions (8 Dec 2026, bus simplify; 17 Dec: Student leader narrowed):** there is no Bus coordinator role. `quad`, `oversight` and `admin` all hold `bus:use`, `bus:roster`, `bus:coordinate` and `bus:lift`; `leader` and `checkin` hold `bus:lift` only; `bus:analysis` (Past, Forms, Bus settings) stays `oversight` + `admin`. Detail: `docs/areas/bus.md`.

**The `checkin` role (door login, 8 Dec 2026).** A shared login for the check-in tablet, created by admin in Accounts (role "Check-in"; listed with the live accounts). Exactly three actions: `link:use`, `intake:write`, `bus:lift` (no `student:read`, no `bus:use`). It can: check students in and out at the door and cancel or undo (any door login can), add a new person (the host is stamped `"<door name> (check-in login)"` by the server), and, with Bus on, **Request drop home** (the lift prompt, the address confirm, undo of its own lift). It cannot see phones, parents, notes, health, consent or history; its `/link/checkin` and `/link/actions` replies are tonight only. Since 17 Dec 2026 (Tom) it gets Leader quick check-in: `/link/checkin` carries `leaders` (id, name, in or not; no action, no `mine`) and it may check a leader in or out; `people` stays students only.
- **Server fence:** `allowCheckin` on the `Route` (`src/api/http/types.ts`, checked in `express-adapter.ts` like `allowMustChangePassword`): a `checkin` actor on any `auth: true` route without the flag gets 403 before the handler runs. Flagged: `GET /auth/me`, `GET /link/checkin`, `GET /link/status`, `POST /link/batch`, `GET /link/actions`, `POST /intake/new-youth`, `GET|POST /intake/new-people`, `DELETE /intake/new-people/:id`, `GET|POST /bus/lift`, `GET /bus/places/autocomplete`, `GET /bus/places/details`. `/link/batch` refuses any item type other than `checkIn`, `checkOut`, `firstTimerCheckIn`, `doorSearch`, `cancel`, `undo` (refusals are per item in a 200 reply). `selfLeaderId` is null for it, so `?as=` elevates nothing.
- **Sign-in:** only on youth nights (the service day) from **4 pm** local to 23:59, by the server clock and `structure.timeZone` (checked after the password, so a wrong password gives the usual error; outside the window: 403 `CHECKIN_CLOSED`, "Check-in opens on youth nights from 4 pm."). The token **expires at the next local midnight**, not 12 h, and this login gets **no remembered phone**: its sign-in ends the one the browser had. It **cannot change its own password** (`changeOwnPassword` refuses with `SHARED_PASSWORD`, whatever `mustChangePassword` says); admin resets it in Accounts at any time.
- **Locked to Check-in:** the SPA bounces every page to `link-checkin` (no Home, nav or bottom bar), with a header line "Checking in as Jess T · Change · Sign out".
- **Door name:** after the password it asks "Your name" (first and last, `sessionStorage` `yap_door_name`). The API wrapper sends it as header `X-Door-Name` (URI-encoded, 1-60 characters); the adapter sets `ctx.displayName = "<name> (check-in login)"` (ignored for every other role). A write from this role with no valid name is 400 "Enter your name" (reads and sign-out need none). The label is what the link log, check-in history, Bus `lastChangeBy` and Past show. Queued taps keep the name stamped at tap time (one batch per name).
- Ship gate: `src/tests/checkin.allowlist.test.ts` (real adapter, handlers stubbed; every unflagged `auth: true` route 403 with the handler never called, every flagged route reaches its handler). Accepted risks: `docs/areas/security.md`.

**More role rules (lifted from the history).**
- **No `cohortModel` bypass.** quad accounts (and quad oversight) are scoped by their quad's grades/gender identically under both cohort models; cohortModel only changes account layout and report-breakdown granularity. **If you're touching `canAccessGrade`/`genderScopeOf` again: do not reintroduce a `cohortModel === 'none'` bypass** (2026-07-12 fix).
- **The `leader` role = Student leader (17 Dec 2026, Tom; the id stays `leader`).** One person, never an "I am" pick. Admin creates it in Accounts by picking a **student** and a **group** (quad): the server reuses the Leader record stamped with that student (`leaders.student_id`, 0075), else, when exactly ONE active Leader record has the same folded name (the group import makes one when the student is tagged leader or assistant leader of a lifegroup) and it has no `student_id`, the same gender, no connected students and no account bound, binds and stamps it, else creates one when no Leader has that name. A same-name Leader that has connected students is never a candidate and never bound, even on admin's pick (17 Dec audit): a new record is made beside it. Any other same-name case is refused 409 `LEADER_NAME_TAKEN` (only `{ leaderId, connected }` per candidate); the admin confirms in the SPA and the same request goes again with `studentId` plus that `leaderId` (refused if that Leader is stamped with another student). Deactivating, deleting or moving the account sets a stamped Leader record inactive only when no other active account is bound to it (ID-check history stays attached; reactivating brings it back); a Leader record with no `student_id` is never touched. It changes only the general prayers it wrote itself (`canEditGeneralPrayer`). Admin can Preview a Student leader account from Accounts, like the quad and check-in logins. Accounts made before this keep their `leaderId` binding and, with no quad, get no stats and no quad alerts.
  - **Sees:** personal details (record, phones, parents, notes, health, call sheet) of its connected students only; DNC phones through `dnc.forActor`. With a quad: that quad's summary numbers on Home and Trends through `assertStats` (overview, trends, lifegroup stats scoped like the quad login; no student names or ids), 403 without one. `/trends` `byQuad[]`/`byGrade[]` carry `uniqueAttenders`, `prevUniqueAttenders`, `prevAverageAttendance` so its Home needs no student list.
  - **Does:** Check-in and New person on the Junior/Senior screens with the same data; Request drop home for a student checked in tonight (`bus:lift`, the check-in login's reach, `liftOnly`); prayers, birthdays, its own message template.
  - **Does not:** the main Drop home screen (`bus:use`, `bus:roster`, `bus:coordinate` removed), Lifegroup report (`canLifegroupReport`), flows, connect, leader edits, import, Leaders Discipleship, Accounts.
  - **Notifications:** with a quad it gets the bell, feed and push, its quad's notices, and the new-person arrival alert the quad login gets (`quadAlertLogin`, `receivesAlertKind`); name rules unchanged; accept / let go stays for people given to it.
  - **Leaders Discipleship:** its quad adds its Leader record to that quad on Gifts and Lifegroups (`leaderQuads` takes the assigned quads), on top of any quad its gender and grades give.
  - **SPA:** nav Home, Students, Check-in, New person; Home is the quad hero (`_homeHeroHtml`) then Birthdays and Prayers tiles and Follow Up; Change password sits in the role-badge sheet.
  - It is bound to one `Leader` record (`Actor.leaderId`); it sees only that leader's connected students. `canAccessGrade` has no `leader` case (returns false), so every service that scopes a `leader` resolves its students via `connRepo` instead of `canAccessStudent` (students, at-risk, connections, prayers, follow-up).
- **Leaders and Flow steps (11 Dec 2026, C1).** Leaders work Flow steps through the shared quad logins with "I am" picked (Only mine is on by default for them); there is no separate leader login type for it. The `leader` role above sees no flow rows at all. Quad oversight and all-seeing oversight see every row of their scope except do-not-contact people (admin only); details in `consent-flows.md`.
- **Role toggles:** disabling a role in Youth Setup deactivates its active accounts. Re-enabling a role later does **not** auto-reactivate them (reactivation is manual, per account).
- **"Apply account layout"** (`cohort-account-layout.ts`, `POST /accounts/cohort-layout/preview|apply`): reconciles Accounts with the cohort model by username; matches are left alone, extras deactivated (never deleted), missing targets created with a one-time password; drifted matches are listed as `mismatched` (informational only). Since r27 (2026-10-27) no screen calls it (the Youth Setup button and its SPA mirror are gone); the routes stay as the only bulk creator of the 4 Junior/Senior logins.
- **Account preview** (Admin → Accounts → Preview, active quad and quad oversight only): a real session as that account with a 1 h token (`PREVIEW_TOKEN_TTL_MS`); the admin's own session is stashed in `localStorage['yap_preview_stash']` and restored in `boot()`. `boot()`'s `/auth/me` refresh must not re-trigger the target's forced-password screen: never ship a preview path without re-applying the `mustChangePassword:false` override there too.
- **Protected admin:** `isProtectedAdmin()` (`account.service.ts`, client `_isProtectedAdmin()`). Now keys off `email === 'admin'` (falls back to `displayName === 'Admin'`); that account's username is locked, its display name is editable.
- **Simple logins** (module switch, default off for YS Brisbane): labels become Junior and Senior, the layout targets no cohort logins (L1), each leader gets a server-side grade filter (`leaders.view_grades`, saves send `expect`, stale = 409). It no longer touches Bus: every login has every Bus operational permission.
- **Service day:** `saturdayOf(iso, serviceDayOfWeek)` buckets weeks ending the day after `structure.serviceDayOfWeek`; grade loops use `gradeRange(structure)`. `year-aggregates.ts` (Connection Audit only) is deliberately left Friday-anchored.
- Grade 6: One entry rule, `assertGradesInRange(structure, grades)` in `ministry-config.ts` (grade 6 only when Include Grade 6 is on). T14b: ONE junior bracket, `quadGradesOf(quad, structure)` (6-9 when `gradeMin` is 6, else 7-9).

### Quads

Four quads (internal ids; users see only Junior/Senior Girls/Guys, or "group") by age band + gender:
- `g79` Junior Girls, `b79` Junior Guys, `g1012` Senior Girls, `b1012` Senior Guys

The bands come from ONE helper, `gradeBands(structure)` in `src/core/types/enums.ts` (SPA mirror
`gradeBands()` in `public/index.html`): junior = gradeMin (6 with Include Grade 6, else 7) to 9,
senior = 10 to gradeMax. `GET /settings` returns it as `gradeBands: { junior, senior }` for the console
(r27, additive). `computeQuad()`, `quadGradesOf()` and the SPA buckets all read it. Grade labels on
screen use `structure.gradeLabel` (`_gradeWord()`), never a hard-coded "Yr".

**Who sees a lifegroup (2026-11-21, Tom, year-end rename): its Elvanto name only**, never its members' grades
(`groupScopeOf(name)` in `enums.ts`; `lifegroupNameVisible` in `access-control.ts` for stats, `groupVisible` in
`link.service.ts` for the link screens and reminders):
- "Grade 9", "Grade 9-10", "Grades 11 & 12" (or "Year N") -> those grades; Girls / Guys / Boys -> that gender, else both.
- Otherwise Junior / Senior / both / neither (= both bands) x Girls / Guys|Boys / neither (= both genders) -> quads.
  So "Senior Wednesday Mt Gravatt Lifegroup" = both senior quads; "Youth Lifegroup" = all four; "Junior & Senior Girls" = both girl quads.
- A group's own leaders (leader in the pushed members, matched to the "I am" leader) always see it and get its
  reminder, whatever their login, but only an "I am" leader that login may act as (`leaderInScope` via `scopedLeader`;
  review 21 Nov: an out-of-scope leader id unlocks nothing). Member lists show names + grades only outside the login's scope (no student link).
- The group import stamps the Elvanto group id by name only when no other group has that name (`groupIdsByName`);
  Reconcile matches by that id. Rename + import within one push (~15 min) gives "no id" rows until the next import.

**One name per quad in the SPA (impeccable review 2026-10-24):** `quadLabel()` always returns Junior/Senior Girls/Guys (`SIMPLE_QUAD_LABELS`) on every screen (header badge, Home cards, Connection Audit, pickers), the same names as the quad logins, Notices and Lifegroups; Flows keeps its ruled "Jr/Sr Guys/Girls" pills. `QUAD_LABELS` ("Girls Yr 7–9") stays only for the server mirror (`quadLabelFor`) and the Simple-logins display-name switch.

### Term model (this-term vs previous-term)

Attendance is split into the **current** and **previous** term everywhere; "this term" is the default, previous is shown as a comparison.

- **Boundaries** come from gaps between consecutive **service dates** > `termGapDays` (default 14), Saturday-bucketed so service Fridays and lifegroup Mondays land in the same Sat–Fri week. Only the last two terms are kept; resilient across the calendar-year boundary (last year's T4 as previous + this year's T1 as current). Pure helpers: `src/services/terms.ts` (`computeTerms`, `classifyDate`, `saturdayOf`).
- **Per-student aggregates** (`svc*`, `grp*`, `prev*` on `Student`) are computed **at import time** by `src/services/aggregates.ts` (`computeStudentAggregates`). BOTH imports (service and lifegroup) recompute BOTH streams from the authoritative service boundaries (lifegroup falls back to its own week-gaps when no service data), so the split is import-order-independent. Holiday-gap weeks classify to neither term and are excluded. **Re-import is required** for these fields to reflect new logic — trends/lifegroup-stats compute live and update immediately.
- `import` is the **sole writer** of `prev*` (new-year rollover only wipes data).
- `GET /trends` ministry block is **whole-ministry for every login** (a quad login still sees ministry-wide unique + average there); `byQuad`/`byGrade` stay scoped. The "Improving/Declining" badge is the trend WITHIN the current term.
- `GET /lifegroups/stats` (`lifegroup-stats.service.ts`) is the per-lifegroup / grade / quad / overall source — current + previous term, role-scoped. Each `TermAgg` has `uniqueAttenders`, `avgPerWeek`, `weeksRan`, `members` (enrolled = distinct students the scope ran for), `totalVisits` (Σ weekly attenders). Notes:
  - **Average denominator depends on scope:** grade / quad / overall use **VALID
    SERVICES in the term** — `avgPerWeek = totalVisits / (valid Fridays meeting the
    floor that term)`, falling back to `weeksRan` when there's no service data —
    which normalises those averages to the service calendar. An **individual
    lifegroup** instead divides by the **weeks THAT group met** (`weeksRan`), so its
    average reflects its own cadence. (`termAgg`'s `divideByWeeksRan` flag, set by
    `statForGroup`.)
  - Each `QuadLifegroupStat` carries a **gendered** per-grade breakdown (`q.grades`);
    the SPA uses that for the oversight drilldowns (not the combined top-level `byGrade`).
  - **Deliberate attribution:** per-LIFEGROUP counts ALL its attenders; per-grade /
    quad / overall count only attenders whose OWN `grade`/`quad` matches. So a single
    lifegroup can show more unique attenders than its grade total when it draws in
    other-grade / no-grade students — kept on purpose as a "reaching beyond its year"
    signal. Don't "fix" it to roll up by the group's grade.

### Trend qualifiers

- Rising/declining fire only when a stream's attendance **rate** moved **≥ 20 percentage points** vs the previous term (raised from 5pts). Threshold lives in **both** the backend (`atrisk.service.ts`, `trends.service.ts` groupSummary) and the SPA (`isRising`, `_streamQual`, and the CA module rate trends) — keep them in sync.
- **Declining / stopped need 3 dates (L4 BK-B3, BK-?3 A):** `streamDown` (`atrisk.service.ts`) and the SPA `_streamQual` only call a stream declining or stopped once the current term has `curT >= 3` dates, so week 1 and 2 of a term never flag anyone. Keep both in sync.

- Leader search on Connect Setup (`#cs-lq`) is admin/oversight, and quad (Junior/Senior) since 2026-10-21; non-matches hidden, count unchanged, focus kept across repaints (`setup-leader-search.spa.test.ts`).
