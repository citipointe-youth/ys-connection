# CLAUDE.md — YS Connection

**YS Connection** (`ys-connection`): youth ministry platform for YS Brisbane. Phone-first SPA (`public/index.html`) on a TypeScript/Express API; students are *connected* to leaders. GitHub `citipointe-youth/ys-connection`; live at https://ys-connection.vercel.app (Vercel team `citipointe-youth`); Supabase Sydney, ref `ltcblcudlzlzfcyzlhpc`. The other half of the Elvanto link is Project 11.1 (Elvanto Sync Console); this app never talks to Elvanto itself.

## Commands

```bash
npm run dev                          # tsx watch, http://localhost:4300 (PORT overrides); PERSISTENCE=memory default
npm run typecheck                    # tsc --noEmit (strict); there is no separate build step
npm run migrate                      # scripts/migrate.ts (also the Vercel build: vercel-build)
npm test                             # vitest run, all of src/tests/**/*.test.ts
npx vitest run src/tests/bus.service.test.ts         # ONE file
npx vitest run src/tests/link                         # files matching a path fragment
npx vitest run src/tests/x.test.ts -t "rev 21"        # one test by name
node scripts/check-spa-syntax.js     # run after EVERY public/index.html edit
node scripts/screenshot-run.js  # 390/430 shots + layout-lint; a layout fix is closed only by a passing lint plus the after shot
```
Full gate (ship.sh + CI): `npx tsc --noEmit && npx vitest run && node scripts/check-spa-syntax.js`. Memory mode seeds demo logins with one random password printed in the server log. Details: `docs/areas/dev-testing.md`.

## Where things live

| Area | Key files | Notes |
|---|---|---|
| Layers | `src/core` (types, Zod, errors; no other imports) → `src/repositories` (interfaces, in-memory, `supabase/`) → `src/services` → `src/api` | `src/container.ts` is the ONLY file naming concrete repos; `src/app.ts`, `api/index.ts` (Vercel entry) |
| SPA | `public/index.html` (one inline script), `public/sw.js` | **read `docs/areas/spa-rules.md` before editing**; `spa-ui.md` |
| Routes | `src/api/http/router.ts`, `express-adapter.ts`, `vercel.json` | `src/api/CLAUDE.md` |
| Sign-in / remembered phones (0080) | `auth.service.ts`, `phone.service.ts`, `http/phone-cookie.ts`, SPA `API.renew` | `docs/areas/security.md`; Sign out ends that phone |
| RBAC / roles | `src/services/access-control.ts` | `src/services/CLAUDE.md`, `docs/areas/roles-terms.md` |
| Config | `src/core/ministry-config.ts` (`ministryConfig`, `L(key)`, `modules.*`; a stored module mode `admin` or `shadow` reads as ON, L6) | `docs/areas/setup-locations.md` |
| Elvanto link | `link.service.ts`, `sync.service.ts`, `link-rules.ts`, `core/link-contract.ts` (`LINK_REV`), `supabase.link.ts`, SPA `/* ── LINK MODULE ── */` | `docs/areas/elvanto-link.md`, `link-contract-revs.md` |
| Consent / flows / intake | `link-intake.service.ts`, `dnc.ts`, `supabase.link-consent.ts` | `docs/areas/consent-flows.md` |
| New person | `new-youth.service.ts`, `elvanto-forms.ts`, `new-person.service.ts` + `new-person-rules.ts` (the G1 record, 0065), SPA `/* NEW-YOUTH */` (`_ny*`, `_np*`) | `docs/areas/new-person.md` |
| Drop Home (Bus) | `bus.service.ts`, `bus-logic.ts`, `bus-plan.ts`, `services/routing/` (+ `routing_usage` guard), `supabase.bus.ts`, SPA `/* ── BUS MODULE ── */` | `docs/areas/bus.md` |
| Connection Audit / import | `connection-audit.service.ts`, `audit-*.ts`, `import.service.ts`, `aggregates.ts`, `terms.ts`, SPA `/* ── CA MODULE … ── */` | `docs/areas/connection-audit-import.md` |
| Error log / reconcile / console health | `error-log.service.ts`, `error-log-text.ts`, `reconcile.service.ts`, `console-health.ts`, `health-alert.ts` (rev 32) | `docs/areas/error-log-reconcile.md` |
| Notices / prayers | `notice.service.ts`, `prayer.service.ts` | `docs/areas/notices-prayers.md` |
| DB / persistence | `src/repositories/supabase/`, `supabase/migrations/`, `src/core/schema-version.ts` | `supabase/migrations/CLAUDE.md`, `docs/areas/env-prod-db.md` |
| Leaders Discipleship (ID Checks, Gifts, Lifegroups tabs) | `id-check.service.ts`, `id-check-rhythm.ts`, `spiritual-gifts.ts`, `leader-lifegroups.ts`, `supabase.id-checks.ts`, SPA `/*IC-LIST*/`..`/*IC-GRID*/`, `/*IC-GIFTS*/`, `/*IC-LG*/` | `docs/areas/id-checks.md` |
| Encryption | `src/utils/field-crypto.ts` (called in `supabase.students.ts`, `supabase.bus.ts`, `supabase.id-checks.ts`, `supabase.link.ts`, `supabase.link-consent.ts`, `supabase.link-intake.ts`, `new-youth.service.ts`) | `docs/areas/security.md` |
| Ship / deploy | `scripts/ship.sh`, `DEPLOY.md`, `.github/workflows/ci.yml` | `docs/areas/release.md` |

## Always-true rules

**Deploy / ship**
- Pushing `master` IS a release: Vercel auto-promotes every master build and the build applies migrations. Ship only with `/ship` = `bash scripts/ship.sh <branch>` (`--dry-run` = preflight). Never ship Fri 17:30-20:00 or Sun 10:00-12:00 (site time); any other time is fine.
- Any change under `public/` needs a bumped `public/sw.js` `const CACHE = 'ysc-vN'` (next free number; now `ysc-v245`); ship.sh refuses otherwise.
- After a push: build log shows `Database up to date — …`; `/sw.js` line 1 shows the new `ysc-vN`; `/health` `schema.current` matches. Snapshot prod first when a migration adds tables. Roll back = Vercel Instant Rollback (then auto-promote stops until a build is promoted by hand).
- Link contract (`LINK_REV` 38: rev 38 lets `unclearMark` settle every re-checkable save and turns on automatic re-checks; rev 37 adds `consentClear`, clash rows on Mismatches, `health.formsShort` and `/sync/consents` `dncOnly`; rev 36 adds `rosterRefresh`, `profileSet`, push `rosterRows`, `listsOk` and a `visitor` removal; rev 32 adds the claim's `health` block and `POST /sync/texts`, rev 34 `POST /sync/consents`, rev 35 its `notLinked`; capabilities are read tolerantly: unknown types dropped, missing = off, a console may omit types; push rows stay strict): bump `LINK_REV` in `core/link-contract.ts`; ship YS first, then the console; frozen fixtures in `src/tests/fixtures/elvanto-link/` (11.1 keeps byte copies). `MIN_CONSOLE_REV` (12) rises only once every console runs the new rev.
- New writers ship live: no practice/shadow stage, no operator first-click lock (operator 2026-10-15). Claude still never writes to live Elvanto or the prod DB itself, never applies migrations with the Supabase MCP, and never tests destructive admin actions against prod (use `PERSISTENCE=memory`).
- Inactive Elvanto profiles show their consent fields (unhidden 16 Dec 2026). The `Profile is Inactive` hold and its buttons are only the fallback for a page that really has no fields.

**Migrations**: next free is `0082` (`0081` `import_records.result`, `0080` `remembered_phones` + `notice_push_subscriptions.phone_id`; round 2026-12: `0079` outbox type `consentClear`, `0078` `link_intake_rows.steps_left` / `parent_id` and the rev 36 outbox types, `0077` `quad_pins.leader_name`, `0076` `quad_pins` (quad leader PIN, plus the move of quad oversight ticks and entries to the shared logins), `0075` `leaders.student_id` (a Leader record made for a Student leader), `0074` End of night (`new_people.last_name`, `new_person_leaders.flow_at`, `how` 'pick', prompt kind `newp_follow`), `0073` `link_declined_leaders` (T13 declined Elvanto leaders), `0072` `routing_usage` (T10 monthly Google shipments), `0071` `lifegroup_leader_attendance` (leader marks from the group report), `0070` `link_console.health` + `'health'` in the `prompt_sends` kind check, `0069` `auto_runs`, `0068` `students.parent_name`, `0067` roster `category`, `0062` outbox `claimed_at`, `0063` notices feed, `0064` `dnc_since` + `phoneEdit`, `0065` L5 new person, `0066` L7 bus car log; check `ls supabase/migrations/*.sql | tail -1`); 4-digit, additive only, never edit a shipped file, no `create index concurrently`, bump `LATEST_MIGRATION` in `src/core/schema-version.ts` (a test enforces it). 3-digit numbers in old docs are folded into `0001`.

**New top-level API route**: register in all three of `router.ts`, `vercel.json` `routes[]` regex, `public/sw.js` `API_RE` (`route-registration.test.ts` checks), then `curl` it after deploy for a JSON 401.

**Security / privacy**
- `esc()` every user-data interpolation in the SPA (incl. error messages); `spa-xss-guard.test.ts` is a ship gate. No raw-markup `innerHTML`.
- `students.mobile` / `parent_phone` are AES-256-GCM encrypted; `FIELD_ENCRYPTION_KEY` must be in prod env before/with any deploy; never hand-copy ciphertext between rows.
- Names (IA-114/116, provisional): an early new-person record's feed rows and push carry the grade only until it is matched or Sent and passes the DNC check; a new person whose name key a DNC roster row holds shows no first name on the card, Home, feed or push (`docs/areas/new-person.md`). The Health list leaves DNC students out; My connections and All still list them.
- DNC: phones are `null` server-side unless `dnc.forActor` / `phonesFor` allow them (keep = L1's per-student `canSeeDncPhones`; contact state in `docs/areas/consent-flows.md`); any new student-shaped route goes through `dnc.forActor`; a DNC student never gets a push or feed name beyond the DNC notice. Flow steps rows of a DNC person reach `admin` only (`dncGuard` in `link.service`, not oversight, not quad logins); rules in `docs/areas/consent-flows.md`.
- ID Checks / Leaders Gifts / Lifegroups tab (2026-12-10, T11): a quad-oversight login or PIN session gets ONLY the leaders it is ticked for, of any quad (the tick alone decides, 17 Dec 2026: a Junior leader may be under the Senior quad leader), enforced server-side (list, detail, export, gifts decrypt); the overview sends no oversight names/initials. The Lifegroups tab is the exception (operator 2026-12-10): every leader of the quad (by grades/students, or on the roll of one of its groups with its gender) plus its ticked leaders, every group they are in, and anyone else in those groups as grey rows at the bottom, so footers count the whole group. Admin and all-seeing oversight see everyone.
- Quad leader PIN (0076, 17 Dec 2026): a shared `quad` login opens Leaders Discipleship with a 4-digit PIN, which gives a proof good for 96 h on that phone, sent beside the session on `/id-checks` calls only; without it every `/id-checks` read and write is 403 `PIN_REQUIRED`. It then follows the quad-oversight rules above and adds nothing on any other route. Each try is counted before the compare, and 5 wrong ones lock it. The admin sets the quad leader name (0077) beside the PIN; new entries carry it as author (`docs/areas/id-checks.md`).
- No personal data in logs, error log, commits, fixtures or tests: ids only, fictional names only (Sample, Dummyton, Codeman).
- `SESSION_SECRET` required in prod; CORS never `*` in prod. Commit with explicit paths, never `git add -A` (`supabase/.temp/`, `_design/`). Never `npm audit fix --force`.
- Accepted risks (do not re-flag): the 4-digit quad leader PIN working on any phone signed in to that shared login (17 Dec 2026); a phone staying signed in for 30 days since use and 90 days at most, every login but check-in, the admin included, and the quad leader PIN staying open 96 h (31 Dec 2026); an unlocked lost phone staying open until it is removed or the password is reset, admin included (31 Dec 2026); the other remembered-phone items in `docs/areas/security.md` (31 Dec 2026); the Bus items in `docs/areas/security.md` (`?as=` My car read, check-in address read and undo, address confirm for any student, a login reading the mobile of a student in its own car; 8 Dec 2026); the check-in login reading leader names for Leader quick check-in (17 Dec 2026); a Student leader reading the name and home street of anyone checked in tonight when it requests a drop home, the check-in login's reach (17 Dec 2026); prayer text plaintext; token in localStorage.

**Drop Home Ministry (internal `bus`)** (2026-12-10): every user-visible Bus label reads "Drop Home Ministry" / "Drop home"; only "Charter bus" stays. Taking a rider off tonight keeps the row (`notRiding`), never deletes it. A stored `labels.busMinistry` equal to the old default 'Bus Ministry' is mapped to the new text on read (server schema + SPA `L()`), custom values kept. Ids, routes, tables, CSS classes stay `bus`. Google Route Optimization guard (T10): every optimizeTours POST adds its shipments to `routing_usage` (Brisbane month); a solve that would pass 1,000 is refused (non-admin 429; admin 409 `ROUTING_LIMIT_CONFIRM` -> confirm -> retry with `routingOverride=1`, per request only); a failed usage write never fails a solve, a failed read refuses it; a blocked car re-order keeps its order (`reordered:false`, `reorderLimit`). Admin sees "Routing this month: N / 1,000 stops" on the Bus screen.

**Roles**: `leader` (shown as **Student leader**, 17 Dec 2026: one person, bound by admin to a student and a quad; personal details of its own connected students only, its quad's summary numbers, quad-login check-in and new person, request a drop home; no main Drop home screen, no Lifegroup report; default off; `docs/areas/roles-terms.md`) < `quad` (gender + bracket; Leaders Discipleship behind the quad leader PIN) < `oversight` (all + import; with `quad` set = quad oversight: its quad only, no import) < `admin` (all + back office; exactly one, undeletable). No Grade role (L1): a stored grade row cannot sign in. Plus `checkin` (the door tablet login, created by admin): exactly `link:use`, `intake:write`, `bus:lift`, server-fenced by the route allowlist `allowCheckin` (`checkin.allowlist.test.ts` is a ship gate), sign-in only on youth nights from 4 pm, token ends at local midnight, no self password change, writes carry `X-Door-Name` (audit label "<name> (check-in login)"). There is no Bus coordinator role: every login except the Student leader and check-in logins (which hold `bus:lift` only) has every Bus operational permission, `bus:analysis` (Past, Forms, Bus settings) stays oversight + admin. Never add a `cohortModel === 'none'` scoping bypass.

**Code**: repos return deep clones; ESM extensionless imports; strict TS (`noUncheckedIndexedAccess`); jsonb via `sql.json(value)`, never `JSON.stringify(x)::jsonb`; prod `DATABASE_URL` = Supavisor pooler SESSION mode port 5432. Keep client mirrors in sync (see `docs/areas/spa-rules.md`). Every bulk path caps at 50. Status/quad colours are not configurable. No dark mode.

**Operator rulings are not flipped on test findings** (e.g. new lifegroup reports default to "No service").

## Fix mode

For a targeted fix or tweak: one session, no subagents, write the failing test first, run only the affected test file(s), one self-review of the diff. Full review gates only for new features.

## Docs

- `docs/areas/`: `spa-rules`, `architecture`, `dev-testing`, `release`, `link-contract-revs`, `elvanto-link`, `consent-flows`, `new-person`, `bus`, `connection-audit-import`, `error-log-reconcile`, `notices-prayers`, `id-checks`, `roles-terms`, `setup-locations`, `spa-ui`, `security`, `env-prod-db`, `open-items` (pending operator decisions, known bugs, deferred items). The live console is on the church PC since 18 Dec 2026; the console on the old PC is stopped.
- Nested (auto-loaded per folder): `src/api/CLAUDE.md`, `src/services/CLAUDE.md`, `supabase/migrations/CLAUDE.md`.
- `DEPLOY.md` (live state, rollback notes), `docs/DEPLOYING.md` + `docs/GOOGLE-SETUP.md` (other locations), `debug.md` (symptom router), `docs/leader-handout.md`.
- `docs/superpowers/specs/`: design specs of record that code and areas docs cite (Elvanto link contract + app design, bus, multi-location, ID checks, phone encryption, batch endpoint, group names, UX batch).
- `docs/archive/` (index: `docs/archive/README.md`): shipped plans, reviews, old specs, `history/HISTORY.md` (to 2026-10-15) and `claude-md-archive.md` (rounds 2026-10-16/17). Older CLAUDE.md: `git show be6dabe:CLAUDE.md`, `git show d7759ba:CLAUDE.md`.
