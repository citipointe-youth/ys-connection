# Security/PII review of the Leaders Discipleship spec (§4.1-4.3, §5.7, matching §9/§10 rows)

Reviewer: Opus, 8 Dec 2026. Read only. Checked against `id-check.service.ts`, `supabase.id-checks.ts`, `access-control.ts`, `router.ts`, `express-adapter.ts`/`error.middleware.ts`, `id-check.privacy.test.ts`, `docs/areas/id-checks.md`, STATUS.md D3. Design rulings not argued.

Counts: 0 blocker, 6 should, 4 nit.

Verdict: the seam is sound. Scope runs before decrypt, the reply type cannot carry a note, `assertOn` + `assertCan('idcheck:use')` fences leader/quad/checkin logins (none hold `idcheck:use`; checkin is also stopped by `allowCheckin`), and the old tick-only routes stay unchanged. The findings below tighten wording that a builder could get wrong.

---

## S1 (should) §4.1 step 5, §5.7 step 2, §6.3 step 3: one scoped roster for all three routes
**Problem.** `withGrades(l)` (connected-student grades unioned with `Leader.grades`) is defined only in the overview. §5.7 step 2 says "active leaders passing `inScope`" and §6.10 says "in-scope leaders", but neither says which grades. If gifts or lifegroups call `inScope` on the raw `Leader` (roster grades only), a quad oversight login gets a different leader set on each tab. A leader who is in scope only through connected students would be listed by the overview but have no picks, or the reverse. Test (b) would only catch this if its fixture happened to hit the gap.
**Fix text** (add to §3.4 after "One scope function for the three routes"):
> `scopedActive(a, cfg)` in `id-check.service.ts` = `const g = await gradesByLeader(); return (await leaders.findActive()).map((l) => ({ l, w: withGrades(l, g) })).filter(({ w }) => inScope(a, w, cfg.structure));`. The overview (§4.1 step 3), the gifts route (§5.7 step 2, `ids` = its ids) and the lifegroups route (§6.10 `own`, and `leaderQuads` for every row's `groups`) all call it. Do not filter leaders any other way. Test (b) adds a quad oversight leader who is in scope only through a connected student and one who is in scope only through `Leader.grades`, and asserts both appear on all three routes.

## S2 (should) §4.1 SPA, §4.3: the IA-78 ticked out-of-quad leader drops out of the UI
**Problem.** D3 keeps the IA-78 exception on the old routes: a quad oversight login ticked for an out-of-quad leader can still open it through `GET /id-checks/leaders/:id`. But §4.1 rewrites `_icListHtml` to draw only `ov.leaders`, and the overview is strict. That leader therefore vanishes from the list, and the login can no longer reach the notes it is entitled to. The seed already holds such a quad oversight tick (`id-check.privacy.test.ts` line 81). This is not a leak, but it is a silent loss of ruled access.
**Fix text** (append to §4.1 SPA):
> The ID Checks tab also keeps `GET /id-checks` (it is fetched anyway for `questions`). Any leader in `list().leaders` that is missing from `ov.leaders` (only an IA-78 tick for quad oversight) is appended with `ticked: true` and the group pill from its own `gender`/`grades`. It shows on the ID Checks tab only, never on Gifts or Lifegroups (D3). Add an SPA `extractFn` test for the merge, and an HTTP test: a quad oversight login ticked for a Snr leader is absent from the overview, present in `GET /id-checks`, and still gets 200 on `GET /id-checks/leaders/:id`.

## S3 (should) §5.7 repo method: name the exact catch scope and pin it with a no-DB test
**Problem.** `maybeDecrypt` passes legacy plaintext straight through, and V8's `JSON.parse` SyntaxError message quotes the start of its input. A `try` that wraps only the decrypt, or none at all, would send a plaintext excerpt of a note to `console.error` and, outside production, to the 500 reply body (`error.middleware.ts` lines 27-30). The 5xx row in the error log carries the code only, but the console line does not. The in-memory twin never decrypts or parses, so no test in §10 exercises this path.
**Fix text** (replace "A row that fails to decrypt is skipped ... never a log." with):
> Decode in one exported pure helper `giftPicksFromRow(r): GiftPicks | null` in `supabase.id-checks.ts`: `try { return giftPicksOf(JSON.parse(maybeDecrypt(r.content, aad(r.id))!)); } catch { return null; }`. The bare `catch` wraps decrypt, `JSON.parse` and `giftPicksOf` together, never binds the error, never rethrows and never logs. `checkedOn` = `ymd(r.held_on)` (or select `held_on::text`). Test (no DB): a row encrypted with a fake key, a row with plaintext `"{not json SECRETNOTE"` and a row with a wrong AAD each give `null` with no throw, and a spy on `console.error`/`console.warn` sees no call.

## S4 (should) §4.3 / §10: the no-logging pin does not cover the new decrypt path
**Problem.** `id-check.privacy.test.ts` "the controller and service never log" checks only `id-check.controller.ts` and `id-check.service.ts`. The only new decrypt for a non-ticked viewer sits in `supabase.id-checks.ts` (and its in-memory twin), which are unpinned.
**Fix text** (§4.3, replace the `id-check.privacy.test.ts` bullet):
> `id-check.privacy.test.ts` "never log" list gains `repositories/supabase/supabase.id-checks.ts`, `repositories/in-memory/id-checks.repository.ts` and `core/spiritual-gifts.ts` (no `console.`, no `errorLog`). If `core/spiritual-gifts.ts` or `services/leader-lifegroups.ts` ends up matching the "no reader outside the module" regex, add it to `OWN` rather than weakening the regex.

## S5 (should) §6.3/§6.10 (lifegroups route, as it touches §4.1 scope): inactive leaders
**Problem.** §6.2 says "an inactive leader keeps rows but is not listed". But §6.10 builds rows from the attendance rows ("every leader with at least one row in the window", "visitors = leaders NOT in own with a row attended"), and those rows include inactive leaders. A builder who fetches names with `findAll` for completeness would list an inactive leader, including as a visitor to a quad oversight login.
**Fix text** (§6.3 step 3, append):
> Drop every leader-attendance row whose `leaderId` is not in `findActive()` before any count or list, so cells, overall, flag, `onRoll` and `avgAtMeeting` all count active leaders only. Names come only from `findActive()`. Test: an inactive leader with attended rows in a Jnr group is absent from rows, from visitors and from `onRoll`, under `all` and under `g79`.

## S6 (should) §10 (c): the DELETE wording does not match the code it says not to touch
**Problem.** `remove()` answers `NotFoundError('Entry not found')`, not "Leader not found", and §4.2 forbids editing it. Test (c) as written ("PUT/DELETE ... answer the same 404 'Leader not found'") would fail, or tempt the builder into an edit that §4.2 forbids. Also, an inactive leader is never "listed by the overview first".
**Fix text** (§10 (c), replace its first sentence):
> `GET /id-checks/leaders/:id` and `PUT /id-checks/entries/:id` answer 404 "Leader not found", and `DELETE /id-checks/entries/:id` answers 404 "Entry not found" (existing text, unchanged), for an unticked leader (after the overview listed it to the caller), a missing leader and an inactive one. The bodies are byte-identical across the three cases on each route.

## N1 (nit) §4.1 step 6 vs §5.6: an in-progress check is visible through `checkedOn`
**Problem.** Step 6 says "never reveal that someone has an open check on a leader the caller cannot open". The ruled §5.6 source (finished or in progress) means a `checkedOn` in the gifts reply that is newer than the overview's `lastCheckOn` reveals exactly that. The ruling stands, so the spec's claim is the part that is wrong.
**Fix text** (§4.1 step 6, after "else `false`"):
> (The overview does not reveal an open check. The gifts reply's `checkedOn` may, by the §5.6 ruling. Say so in the `security.md` entry.)

## N2 (nit) §3.5/§4.1 shape: the chip title needs a name the shape does not carry
**Problem.** The chip's title is the display name, but `oversight` carries only `{ userId, initials }`. A builder will either add a field ad hoc or look names up somewhere else.
**Fix text:** shape `oversight: { userId: string; initials: string; name: string }[]` (`name` = `displayName` of an `isIdCheckTickTarget` account only; `esc()`d in the SPA).

## N3 (nit) §6.3 route: validate the query through the file's `parse()` wrapper
**Problem.** A bare `z.enum` failure gives `VALIDATION_ERROR` with `details` that echo the received value, which breaks the file's "never echo a value" convention.
**Fix text** (§6.3, replace "the service validates with `z.enum`"):
> the service validates with `parse(LgQuery, q)`, where `LgQuery = z.object({ term: z.enum(['current','previous']).default('current'), group: z.enum(['all','g79','b79','g1012','b1012']).default('all') })`. Unknown keys are ignored, not `.strict()`, because Express adds none.

## N4 (nit) §10 (a)/(b): pin the remaining edges
**Fix text** (append to (a)):
> The reply's top-level keys are exactly `gifts, leaders`. A `checkin` login gets 403 (or the allowlist 403). For quad oversight, a spy on `repo.giftPicks` receives only in-scope leader ids ("scope first, then decrypt"). Overview: an unticked leader with an open check by another author has `inProgress: false`, and the serialised row contains neither that author's name nor the entry id. A tick held by a demoted account produces no `oversight` chip. An inactive leader is absent from the overview and from gifts.

---
Checked, no finding: there is no new existence or timing oracle on the old routes. In scope, the overview already discloses existence by ruling. Out of scope (quad oversight), probing needs an unguessable UUID and gets the existing response. Errors on the new routes are fixed-text `AppError`s, and the 5xx error-log row carries code, route and role only.
