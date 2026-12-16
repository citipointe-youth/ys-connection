# Student leader login Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the single-person login (role id `leader`) into "Student leader": bound to a student, placed in a quad, quad numbers on Home, quad-login check-in, new-person alerts for its quad.

**Architecture:** The role id stays `leader`. New rules are named functions in `src/services/access-control.ts`; services call them. One additive column marks a Leader record made for a student. The SPA reuses the Junior/Senior Home hero, check-in and new person screens.

**Tech Stack:** TypeScript, Express, vitest, one-file SPA (`public/index.html`), Supabase migrations.

**Spec:** `docs/superpowers/specs/2026-12-17-student-leader-design.md` (rulings 1-8), plus ruling 9 below.

## Global Constraints

- Role id stays `leader` in code, DB and tokens. User-visible label: "Student leader".
- RBAC only in `access-control.ts`. No `role === 'leader'` check added in any other file; no `cohortModel === 'none'` bypass.
- Any student-shaped reply goes through `dnc.forActor`.
- Existing `leader` accounts keep signing in and keep their connected students. No quad set = no stats (403), no quad alerts.
- Tests use `PERSISTENCE=memory`, fictional names only (Sample, Dummyton, Codeman). No personal data in logs.
- `esc()` every user-data interpolation in the SPA. Run `node scripts/check-spa-syntax.js` after every `public/index.html` edit.
- Lanes do not commit and do not run the full suite while the other lane is live; run only their own test files. No `git add -A`.
- Ruling 9 (Tom 17 Dec): a Student leader with a quad gets notifications, and is notified of a new person arriving in its quad the same way the quad login is.

## Review Focus

- A `leader` account with `quad` set reaches a student-shaped route for a student it is not connected to: must stay 404/403 (the quad on the actor must not make `cohortScoped`, `canAccessStudent` or `genderScopeOf` treat it as a quad login).
- A stats reply (overview, trends, lifegroup stats) for a Student leader carrying a student name or id: must carry none.
- A `leader` account with no quad calling a stats route: 403, as today.
- Archiving an account bound to a Leader record with no `student_id` (an adult leader): the Leader record stays active.
- The check-in login reading `/link/checkin`: gains `leaders` (name, in or not) and nothing else new; every unflagged route still 403.

---

## Lane S (server). Files: `src/**` except `*.spa.test.ts`, `supabase/migrations/0075_leader_student.sql`

### Task S1: failing matrix test

**Files:** Create `src/tests/student-leader.matrix.test.ts` (pattern: `src/tests/checkin.role.test.ts`).

- [ ] Write the matrix as tests against the real services in memory mode, one `it` per row, all asserted before any implementation:
  - connected student: `GET /students/:id` shape has phones; a DNC connected student's phones are null unless `dnc.forActor` allows.
  - not-connected student of its own quad: student get 404, connections read refused, no name/phone/parent/notes/health in any reply.
  - stats with quad: overview, trends, lifegroup stats succeed, scoped to its quad, and `JSON.stringify(reply)` contains no fixture student name or id.
  - stats without quad: 403 on all three.
  - `can(actor,'bus:use'|'bus:roster'|'bus:coordinate')` false; `bus:lift`, `link:use`, `intake:write` true.
  - lifegroup report read refused; check-in read equals what a `quad` login of the same quad gets in shape (has `leaders`).
  - `receivesAlertKind` true for the new-person arrival kind when quad set, false when not; `newp_assign` and `newp_follow` true either way.
  - account create with `studentId`: creates a Leader `{ fullName, gender, grades: [], studentId }`; second create for the same student reuses it; an active same-name Leader with no `studentId` is bound and stamped.
  - deactivate and delete: Leader with `studentId` goes `active: false` (reactivate account: `true`); Leader without `studentId` untouched.
  - Leaders Discipleship: a student-made Leader with no grades and assigned quad `g1012` appears in overview, gifts roster and lifegroups for admin and for the `g1012` quad oversight login, not for `b79` quad oversight.
- [ ] Run `npx vitest run src/tests/student-leader.matrix.test.ts`; expected: fails.

### Task S2: data and account binding

**Files:** `supabase/migrations/0075_leader_student.sql`, `src/core/schema-version.ts`, `src/core/entities/leader.ts`, the in-memory and `supabase/` leader repositories, `src/services/account.service.ts`, `src/container.ts`.

**Produces:**
- `Leader.studentId?: string | null`; column `leaders.student_id text null` (additive, `add column if not exists`).
- `POST /accounts` and `PATCH /accounts/:id` accept `studentId?: string | null` and, for role `leader`, `quad`. `leaderId` stays accepted (legacy). With `studentId`: reuse Leader where `studentId` matches (reactivate it), else bind the active Leader whose `matchFold(fullName)` equals the student's and stamp it, else create. A `leader` account needs `studentId` or `leaderId` (400 otherwise).
- Safe user reply for role `leader` carries `quad` and `leaderId` (and the leader's `studentId` is not needed by the SPA).
- `toggleStatus` / `remove`: when the bound Leader has `studentId`, set `active` to match (remove = false).

### Task S3: access rules

**Files:** `src/services/access-control.ts`, `overview.service.ts`, `trends.service.ts`, `lifegroup-stats.service.ts`, `auth.service.ts` (actor carries `quad` for `leader`), `bus.service.ts`, `link.service.ts`, `id-check.service.ts`, `leader-lifegroups.ts`, `new-person-alerts.ts`, `notice.service.ts`.

**Produces (all in `access-control.ts`):**
- `ROLE_PERMISSIONS.leader` without `bus:use`, `bus:roster`, `bus:coordinate`.
- `assertStats(actor: Actor): Actor`: an `overview:read` holder returns itself; a `leader` with `quad` returns a scoping copy `{ ...actor, role: 'quad', gender: quadGenderOf(actor.quad) }` used only inside the three stats services (replaces their `assertCan(actor,'overview:read')`); otherwise Forbidden. Strip any per-student field from those replies for this case.
- `liftOnly(a): boolean` = holds `bus:lift` and not `bus:use`. In `bus.service.ts` the lift-route data rules now keyed on `isDoor` use `liftOnly` where the rule is about reach (tonight's checked-in student only); the writer label stays the login's own name for a Student leader.
- `canLifegroupReport(a): boolean` = false for `leader`; the report read/write paths in `link.service.ts` call it.
- `leaderQuads(leader, structure?, assigned?: readonly Quad[])`: result unioned with `assigned`. `inScope(a, l, structure, assigned?)`: a cohort-scoped login also passes when `assigned` includes its quad. Callers pass the quads of active `leader` accounts bound to that Leader (`id-check.service.ts` overview, gifts; the lifegroups read and `leader-lifegroups.ts`).
- `receivesAlertKind`: a `leader` with `quad` also receives the kinds the quad login receives for a new person arriving. `quadAlertLogin(u, q)` = `(cohortScoped(u) || u.role === 'leader') && u.quad === q`, used by the arrival fan-out in `new-person-alerts.ts` (line ~48) and the feed read in `notice.service.ts`. Name rules (grade only until matched and DNC-checked) unchanged. Accept / let go stays as today.
- Check-in read for the `checkin` login returns `leaders: [{ leaderId, name, personId, checkedIn, action: null, mine: false }]`, and the batch accepts a check-in or check-out of a leader person from it. `people` stays students only for it.
- The message in `assertLeaderSelf` reads "Student leaders can only view their own connections".

- [ ] Implement S2 and S3 until `npx vitest run src/tests/student-leader.matrix.test.ts src/tests/checkin` passes; update `checkin.role.test.ts` for the leaders list. `checkin.allowlist.test.ts` stays green without edits.
- [ ] `npx tsc --noEmit` clean.

## Lane U (SPA). Files: `public/index.html`, `public/sw.js`, `src/tests/student-leader.spa.test.ts`

Read first: `docs/areas/spa-rules.md`, then in `public/index.html` the ranges `_ROLE_LABEL_DEFAULTS` (~3745-3775), `_gsBar` (~3969), `_navItemsBase` (~4493-4530), the page guard (~4649), `renderHome` / `_renderHomeInner` hero (~5184, ~5440-5475), `_homeTilesRow` (~5280), `renderLeaderHome` (~5582-5640), Add/Edit Account (~10270-10410), `renderLinkCheckin` (~13686) and Leader quick check-in (~14074). Mock of the two changed screens: https://claude.ai/artifact/8nsBaCuu96ZbD2pwBcK2Rv source at `C:\Users\ThomasPC\AppData\Local\Temp\claude\s\633703230481\scratchpad\proto\index.html`.

### Task U1: labels, nav, Home

- [ ] Failing test first: `src/tests/student-leader.spa.test.ts` (pattern `checkin.spa.test.ts`): the role label is "Student leader"; no user-visible string says "junior leader"; the `leader` nav is exactly Home, Students, Check-in, New person.
- [ ] Labels: `_ROLE_LABEL_DEFAULTS.leader = 'Student leader'`, role tip/description, the Accounts role-group header, help tips.
- [ ] Nav for `leader`: Home, Students, Check-in (module on), New person (module on). No More. Page guard allows `home, students, my-students, at-risk, prayers, birthdays, trends, link-checkin, new-youth`; `bus` and `link-groups` bounce Home.
- [ ] Home for `leader` with `user.quad`: the same hero as the quad Home (share the builder, do not copy it): display name, grade pills for the quad's grades, This term Seen/Weekly for service and lifegroups, Prev term, Trends. Numbers come only from `/trends` and `/lifegroups/stats` (the server scopes them to the quad); it must not call `/students` or `/overview` lists for the quad. If a hero number cannot be derived without the student list, stop and report which. Under the hero: tiles Birthdays and, when on, Prayers (the `bus-tile` style), then Follow Up as today. No quad: today's Home without the menu buttons and without the hero.
- [ ] Notifications: the bell, feed and push opt-in a quad login has for receiving (not sending) show for `leader`.
- [ ] Request drop home at check-in works for `leader` as it does for the check-in login; no Bus tile or Bus page.

### Task U2: Accounts form, check-in login

- [ ] Add Account, role Student leader: Student picker = `gs-seg` grade pills and gender pills over a `.stu-card` list of `.srow` buttons (from `/students`), then Group as `gs-seg` pills prefilled from the picked student's grade and gender. Posts `{ role: 'leader', studentId, quad }`. The linked-leader dropdown is removed from Add. Edit: shows the bound person's name read-only and the Group pills (sends `quad`).
- [ ] Check-in login: the "Check in leaders" button and sheet show for it (it now receives `leaders`).
- [ ] `public/sw.js` `CACHE = 'ysc-v220'`.
- [ ] `node scripts/check-spa-syntax.js` and `npx vitest run src/tests/student-leader.spa.test.ts src/tests/checkin.spa.test.ts src/tests/spa-xss-guard.test.ts` pass.

## After both lanes (orchestrator)

- [ ] Docs: `CLAUDE.md` Roles + migrations line + sw version, `src/services/CLAUDE.md`, `docs/areas/roles-terms.md`, `id-checks.md`, `security.md` (accepted: the check-in login sees leader names), `new-person.md`, `bus.md`, `docs/leader-handout.md` if it names the login.
- [ ] Full gate: `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`.
- [ ] Review (1 reviewer): deep, Opus, whole branch diff. Fix, re-run the gate.
- [ ] `node scripts/screenshot-run.js` at phone width, layout lint passing.
- [ ] `bash scripts/ship.sh feat/student-leader --dry-run`, then ship outside Fri 17:30-20:00 and Sun 10:00-12:00; check build log, `/sw.js`, `/health`.
