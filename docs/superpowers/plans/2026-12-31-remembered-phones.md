# Remembered phones Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A phone that signed in once stays signed in while it is used, and an admin can cut off one phone without changing the shared password.

**Architecture:** A password sign-in stores a phone record on the server and gives the browser a long-lived secret in an HttpOnly cookie. The cookie does one thing: `POST /auth/renew` swaps it for the same 12 h (or youth-night midnight) token the app uses today. Every token names its phone record, so deleting the record ends the phone within about a minute. The quad leader PIN becomes a separate proof beside the session, with its own 96 h end.

**Tech Stack:** TypeScript, Express 4, postgres.js, the single-page `public/index.html`, Vitest. No new dependency.

**Spec:** the rulings below (Thomas, 31 Dec 2026).

## Rulings

1. Remembered phone (option C). Replaces the rulings "a shared login stays signed in until midnight on the service day, 12 h otherwise" (22 Dec 2026) and "logout is stateless" (17 Oct 2026).
2. A phone stays signed in for 30 days since last use. The password is needed at least every 90 days.
3. Applies to Junior/Senior, Student leader, oversight **and admin** logins. The check-in tablet and admin Preview are unchanged.
4. The quad leader PIN stays open for 96 hours from when it was typed. Use does not extend it. Exit and Sign out still close it at once.

## Global Constraints

- Work in `C:\dev\ys-remember-phone`, branch `feat/remember-phone`, cloned after the 30 Dec history rewrite. Never push from an older clone or worktree.
- Limits: `PHONE_IDLE_MS` = 30 days, `PHONE_MAX_MS` = 90 days, `PIN_TTL_MS` = 96 h. `sessionEnd()`, `PREVIEW_TOKEN_TTL_MS` and `checkinWindow()` do not change.
- Cookie in production: `__Secure-ys_phone=<id>.<secret>; Path=/auth; HttpOnly; Secure; SameSite=Strict; Max-Age=<seconds>`. Outside production: `ys_phone`, no `Secure`. The secret is `randomBytes(32)` base64url. Only its sha256 is stored, and it is compared with `timingSafeEqual`.
- The secret does **not** rotate on renewal: a reply lost on bad signal would sign the phone out.
- Never log or return the cookie, the secret or its hash. Logs, commits and fixtures hold ids and fictional names only.
- Screens copy the app's own rows, sheets and buttons. No explanatory text.
- Migration `0080` is additive. Write jsonb with `sql.json()`. The repo is public.
- Commit with explicit paths. Ship live only when every gate in Task 6 passes (Thomas's yes, 31 Dec 2026); never Fri 17:30 to 20:00 or Sun 10:00 to 12:00.

## Review Focus

1. The tablet had a Junior/Senior login on it before the door login: at midnight it must show sign-in, not fall back into the old login. (Task 2)
2. Sign out with no signal: the cookie cannot be cleared from the page, so reopening must not sign the person back in. (Task 4)
3. Bad signal or a server error while renewing: the phone stays signed in and nothing typed is lost. (Task 4)
4. An admin's Preview ends after 1 h: back to the admin session, never renewed as the previewed login. (Task 4)
5. An admin resets a password while phones are renewing: the old password must not come back. (Task 1)

## Files

| File | Job |
|---|---|
| `supabase/migrations/0080_remembered_phones.sql` (new) | the table, and `phone_id` on alert subscriptions |
| `src/core/entities/remembered-phone.ts` (new) | type and the two limits |
| `src/repositories/supabase/supabase.remembered-phones.ts` (new), in-memory twin | storage |
| `src/services/auth.service.ts` | remember, renew, sign out, PIN proof |
| `src/api/http/phone-cookie.ts` (new) | read, write and clear the cookie |
| `src/services/phone.service.ts` (new) | admin list and Remove |
| `public/index.html` | renew, sign-out flag, PIN header, phone rows |

---

### Task 1: Storage

**Files:** Create the migration, entity and repository above. Modify `src/core/schema-version.ts`, `src/repositories/interfaces/entity-repositories.ts`, `src/repositories/in-memory/in-memory.repositories.ts`, `src/repositories/supabase/supabase.users.ts`, `src/container.ts`. Test: `src/tests/migration-0080.test.ts`, `src/tests/remembered-phones.repository.test.ts`.

**Interfaces – Produces:**

```ts
export const PHONE_IDLE_MS = 30 * 86_400_000;
export const PHONE_MAX_MS = 90 * 86_400_000;
export interface RememberedPhone { id: ID; userId: ID; secretHash: string; pw: string; // passwordFingerprint at sign-in
  deviceId: string | null; label: string; createdAt: ISODateString; lastUsedAt: ISODateString }
/** When the phone needs a password: the earlier of last use + 30 days and sign-in + 90 days. */
export function phoneEndsAt(p: Pick<RememberedPhone, 'createdAt' | 'lastUsedAt'>): number;

export interface IRememberedPhoneRepository {
  find(id: ID): Promise<RememberedPhone | null>;
  findAll(): Promise<RememberedPhone[]>;
  add(p: RememberedPhone): Promise<void>;
  touch(id: ID, at: ISODateString): Promise<boolean>;          // false = already removed; never re-creates
  setPw(id: ID, pw: string): Promise<void>;
  remove(id: ID): Promise<boolean>;
  removeForUser(userId: ID): Promise<void>;
  removeEnded(userId: ID, now: number): Promise<void>;
}
// IUserRepository gains:
recordSignIn(id: ID, history: string[], devices: LoginDevice[]): Promise<void>; // updates those two columns only
```

- [ ] **Step 1: failing tests.** Copy the text and real-Postgres pattern of `migration-0076.test.ts` for: table `remembered_phones` (`id uuid primary key`, `user_id uuid not null references users(id) on delete cascade`, `secret_hash text not null`, `pw text not null`, `device_id text`, `label text not null default ''`, `created_at`, `last_used_at timestamptz not null default now()`), RLS on, an index on `user_id`, and `notice_push_subscriptions.phone_id uuid references remembered_phones(id) on delete set null`. Repository tests:
  - `phoneEndsAt`: used today, signed in 80 days ago gives sign-in + 90 days; signed in today gives + 30 days.
  - `touch` after `remove` returns false and `find` is still null.
  - `removeForUser` leaves another login's phone.
  - Review Focus 5: load a user, `save` it with a new `passwordHash`, then `recordSignIn` with the older copy's lists; `findById().passwordHash` is the new one.
- [ ] **Step 2:** `npx vitest run src/tests/migration-0080.test.ts src/tests/remembered-phones.repository.test.ts` fails.
- [ ] **Step 3: build** both repositories, set `LATEST_MIGRATION = '0080'`, wire `phones` in `container.ts` as `quadPins` is wired.
- [ ] **Step 4:** the same command plus `migration-rules.test.ts` passes, and `npx tsc --noEmit` is clean.
- [ ] **Step 5:** commit `feat(auth): store remembered phones (0080)`.

**Added after the plan challenge (31 Dec 2026), each with its test:**

- Text checks on the Supabase files (the default gate has no real Postgres): the `recordSignIn` statement sets `login_history` and `login_devices` and no other column; `touch` and `setPw` are an `update` with no `insert`.
- The in-memory phone `remove` / `removeForUser` / `removeEnded` empty `phoneId` on that phone's alert subscriptions, as `on delete set null` does in Postgres. (If the subscriptions repository cannot see that yet, leave it to Task 5 and say so in the report.)

### Task 2: Sign in, renew, sign out

**Files:** Create `src/api/http/phone-cookie.ts`. Modify `auth.service.ts`, `auth.controller.ts`, `account.controller.ts`, `account.service.ts:331` and `:402`, `http/types.ts`, `express-adapter.ts`, `router.ts`, `core/entities/user.ts`, `container.ts`. Test: `src/tests/remembered-phone.auth.test.ts`, `src/tests/remembered-phone.routes.test.ts`; update `checkin.allowlist`, `checkin.doorname`, `route-floor`, `write-scope-walk`, `account.controller`.

**Interfaces – Consumes:** Task 1. **Produces:**

```ts
type PhoneCookie = { value: string; maxAgeSec: number };
type SignedIn = { token: string; user: SafeUser; phone: PhoneCookie | null };
login(input: unknown, oldCookie?: string): Promise<SignedIn>;
renew(cookie: string | undefined, says?: unknown): Promise<SignedIn>;      // refused = UnauthorizedError
logout(cookie: string | undefined, token: string | undefined): Promise<void>;
afterPasswordChange(token: string): Promise<string | null>;               // keeps this phone, new token
// Session gains `phone?: string`; Actor gains `phoneId?: string` (set only by resolveToken).
// HttpRequest gains, on /auth/* only: phone?: { cookie: string | undefined; set(c: PhoneCookie): void; clear(): void }
```

- [ ] **Step 1: failing service tests** (fake clock, as in `quad-pin.auth.test.ts`):
  - renews at day 29 and again at day 58; refused at day 31 with no use; refused at day 91 even when used daily.
  - a wrong secret for a real id, a malformed cookie and an unknown id are all refused, and the real phone still renews.
  - `quad`, `leader`, `oversight` and `admin` get a phone; `checkin` gets `phone: null`.
  - Review Focus 1: `login` as `checkin` with a quad phone's cookie removes that phone, and `renew` with the old cookie is refused.
  - signing in again with an old cookie leaves one phone, not two.
  - `logout`, a password reset, deactivation, and `phones.remove(id)` each end both the cookie and a live token once the 60 s cache has passed. Another phone on the same login survives `logout` and `remove`.
  - deactivate then reactivate: the old cookie is still refused.
  - `afterPasswordChange`: the caller's phone still renews, the login's other phones do not.
  - `phones.add` throwing still signs in, with `phone: null` and a token that has no `phone`.
  - a `phones.find` error in `resolveToken` or `renew` is thrown, never turned into a 401.
  - a token with no `phone` (Preview, or from before this ship) works until its own end.
  - `renew` updates the phone's `lastUsedAt` and that device's `last`, `iam`, `notif` and `home`, so Login activity still means "used the app".
- [ ] **Step 2: failing route tests** on the real adapter: login sets the cookie with every attribute in Global Constraints; the body has no `phone` key; `/auth/renew` returns `{ token, user }`; a refused renew is 401 **and** clears the cookie; a 500 does **not** clear it; `/auth/logout` clears it with a dead token or none; a door login clears it.
- [ ] **Step 3:** run both files; they fail.
- [ ] **Step 4: build.**
  - `resolveToken` checks that the phone record exists, through a 60 s cache like `currentUser`. It does not check the 30 or 90 days: those stop renewal only, so nobody is cut off mid-evening.
  - `renew` checks in this order: record, secret, `phoneEndsAt`, `usable(user)`, not the door, `pw` against the current password. On a failed check after the secret matched, it removes the record. `touch` returning false = refused.
  - `login` and `renew` record activity through `users.recordSignIn`, not `users.save`. `login` also calls `removeEnded`.
  - Routes `POST /auth/renew` and `POST /auth/logout` are `auth: false`; `logout` takes the phone from the cookie, else from the bearer token.
  - `account.service` calls `phones.removeForUser` wherever a status becomes `inactive`.
- [ ] **Step 5:** both files and the five updated files pass; `npx tsc --noEmit` is clean.
- [ ] **Step 6:** commit `feat(auth): phones stay signed in, sign out ends the phone`.

**Added after the plan challenge (31 Dec 2026), each with its test:**

- `renew` reads the account with `users.findById`, never the 60 s cache, and drops `recent` for it. Test: two `makeAuthService` instances over the same repositories; the password changes on one (`afterPasswordChange`), the phone renews on the other. Same for a cached inactive copy after a reactivation.
- `removeForUser` runs in **both** directions of `toggleStatus`, in `account.service` `remove`, at `:402`, and at `settings.service.ts:271` (the logins switch also sets `inactive`). Test: add a phone after the deactivation and before the reactivation; it is refused.
- `phone-cookie.ts` accepts only `<uuid>.<43 base64url characters>`; anything else counts as no cookie. Route test: `ys_phone=abc.def` on renew is 401 and clears the cookie, never a 500.
- `/auth/login`, `/auth/renew` and `/auth/logout` read and set the cookie only when the request is `application/json` (a form post from another site must not plant a login). Test: a form-encoded sign-in sets no cookie.
- `allowMustChangePassword: true` stays on `/auth/logout` and goes on `/auth/renew`; the adapter must hand the bearer token to `/auth/logout` although it is `auth: false`. Test: logout as a must-change login is 200 and the phone is gone.
- Logout by cookie checks the secret before removing; by token it checks the signature and ignores the expiry. Test: a real id with a wrong secret removes nothing.
- Bookkeeping never blocks: `recordSignIn` throwing still renews, `removeEnded` throwing still signs in, a bad `says` still renews. **The door is the exception:** if removing the old phone fails, the door sign-in fails.
- Every sign-in makes a new phone id. The clearing cookie repeats the name, `Path=/auth` and, in production, `Secure`.

### Task 3: PIN open for 96 hours

**Files:** Modify `auth.service.ts`, `auth.middleware.ts`, `express-adapter.ts`, `public/index.html` (`API` `hdr` and `r`, `_pinLost`). Test: `quad-pin.auth.test.ts`, `quad-pin.spa.test.ts`, `quad-pin.id-check.test.ts`.

Why it changes shape: today the PIN token is a full session for the login. At 96 h it would be a 96 h session, and it would drop out at every renewal.

**Interfaces – Produces:** `pinToken(token: string, pinHash: string): string` keeps its name and now returns a proof: `{ userId, phone, pin, expiresAt }`, signed over `'pin:' + payload`. `resolveToken(token: string, pinProof?: string)`. Header `X-Quad-Pin`, read by the adapter on `/id-checks` routes only, and added to the allowed headers.

- [ ] **Step 1: failing tests.**
  - open at 95 h 59 min, closed at 96 h 1 min, with the session renewed in between.
  - the proof sent as a Bearer token is refused.
  - a proof from phone A is ignored on phone B, and after signing out and in again.
  - with no phone (Preview), the proof ends with the session.
  - a changed, reset or cleared PIN closes it at once (existing cases stay).
  - an old-style PIN token opens nothing.
  - SPA: `/id-checks` sends the session as Bearer and the proof in `X-Quad-Pin`; no other path sends the proof; 403 `PIN_REQUIRED` asks for the PIN and does not sign out.
- [ ] **Step 2:** they fail. **Step 3:** build. **Step 4:** they pass.
- [ ] **Step 5:** commit `feat(pin): quad leader PIN stays open 96 hours`.

**Added after the plan challenge (31 Dec 2026), each with its test:**

- `index.html:1576`: remove the `(pin && err.status === 401)` branch. A 401 on `/id-checks` now means the session ended, so it goes to the session handler and `yap_pin` stays. Only 403 `PIN_REQUIRED` calls `_pinLost`.
- The proof's signature must not be the HMAC of its bare payload. Test: parse it as a session token and it fails on the signature, not on its shape (an older build after a rollback must refuse it too).
- With no phone, the proof fits only a session with the same `expiresAt`. Test: a proof from one Preview does not open another.

### Task 4: The app renews itself

**Files:** Modify `public/index.html`: `API`, `boot`, `doLogin`, `_reauthGo`, `doLogout`, `_busFetchMap`, `_busLoadPastMap`. Test: `src/tests/remembered-phone.spa.test.ts`; update `fable-y2.spa`, `perf-y3.spa`, `qa-r-resilience.spa`, `spa-term-start`.

**Interfaces – Consumes:** `POST /auth/renew` from Task 2. **Produces:** `API.renew(): Promise<'ok' | 'ended' | 'offline'>`, one request shared by all callers; `API.authed(url, init): Promise<Response>` for the two map images; localStorage flag `yap_signed_out`.

- [ ] **Step 1: failing tests.**
  - a 401 renews once and repeats the request once; ten 401s together make one renew call; a second 401 after a good renew goes to `_handleAuthExpired`.
  - Review Focus 3: renew with no connection, or a 5xx, gives "Can't reach the server", keeps the token, and never calls `_handleAuthExpired`.
  - Review Focus 4: a 401 during Preview never calls renew.
  - renew answering with a different user id counts as `ended`.
  - boot with no saved token tries renew once; with `yap_signed_out` set it does not, and posts `/auth/logout` instead.
  - boot with a saved token and renew offline shows "No connection", not sign-in.
  - Review Focus 2: `doLogout` sets `yap_signed_out` before the request and removes it only when the server answers OK. A good sign-in removes it too.
  - a password sign-in with alerts already on posts the subscription again.
- [ ] **Step 2:** they fail. **Step 3: build.** `/auth/login`, `/auth/renew` and `/auth/logout` never trigger a renew. Renew sends `_deviceSays()`.
- [ ] **Step 4:** they pass, and `node scripts/check-spa-syntax.js` is clean.
- [ ] **Step 5:** commit `feat(app): renew the sign-in in the background`.

**Added after the plan challenge (31 Dec 2026), each with its test:**

- `API.renew()` is `ok` on 2xx, `offline` on no connection, 5xx or 429, and `ended` on any other 4xx (after a rollback the old server answers 404). Test: a 404 shows sign-in, or the sign-in-again sheet when something is typed.
- The retry rule is per request, never a page-wide latch. If the token changed since the request was sent (`asked !== _t`), repeat with the new token and do not renew. Only a 401 on that repeat goes to `_handleAuthExpired`. Test: a 401 that arrives after the shared renew has finished.
- Sign out is final. Tests, one each:
  - `API.renew()` answers `ended` with no request while `yap_signed_out` is set (a second tab cannot undo the sign-out).
  - boot looks at the flag first, saved token or not: drop the token, post `/auth/logout`, show sign-in.
  - `doLogout` sets the flag right after the "Sign out?" answer, before the drafts are sent (up to 5 s).
  - `_reauthDrop` (Sign out on the sign-in-again sheet) sets the flag and posts `/auth/logout` too.
  - `_onSignalBack` posts the logout again while the flag is set.
- A 401 on `/id-checks` with a proof stored renews, repeats with the same proof and never asks for the PIN.
- `boot`'s catch drops the token only when `S.user` is still empty. Test: a reload in Preview after the preview token ended keeps the admin token and calls no renew.
- Boot with no saved token and renew offline shows the sign-in page, so a password always works.
- Boot with a saved token whose renew answers for another login counts as `ended` (compare with the `userId` inside the saved token).
- `CACHE` in `public/sw.js` and `BUILD` in `public/index.html` go to `ysc-v240` here.

### Task 5: See and remove a phone

**Files:** Create `src/services/phone.service.ts`. Modify `admin.controller.ts`, `router.ts`, `container.ts`, `notice.service.ts` (`subscribe`), `supabase.notices.ts` and its in-memory twin, `public/index.html` (`_laLeadOpen`, `_loginActivityBodyHtml`). Test: `src/tests/phone.service.test.ts`, `src/tests/phones.spa.test.ts`; update `route-floor` and `write-scope-walk`.

**Interfaces – Produces:** `GET /admin/phones` gives `{ id, userId, login, leaderId, leaderName, label, signedInAt, lastUsedAt }[]`, newest use first, ended phones left out. `DELETE /admin/phones/:id` gives `{ ok: true }`. Both need `admin:manage`. `leaderId` is that device's `iam`, or the bound leader for a Student leader login.

- [ ] **Step 1: failing tests.** Only admin may list or remove (each other role is 403). The reply never has `secretHash`, `pw` or `deviceId`. Remove also deletes the alert subscriptions with that `phone_id`, so a lost phone stops showing student names. `subscribe` stores `actor.phoneId`. An unknown id is 404. SPA: a leader's sheet lists only that leader's phones, each with a small **Remove** button; an account's Devices block lists that login's signed-in phones; every name and label goes through `esc()`; Remove asks once.
- [ ] **Step 2:** they fail. **Step 3:** build with the existing `aw-row` and `btn btn-sm btn-secondary`. **Step 4:** they pass.
- [ ] **Step 5:** commit `feat(admin): remove one phone from Login activity`.

**Added after the plan challenge (31 Dec 2026), each with its test:**

- Remove deletes the alert subscriptions first, then the phone: Postgres empties `phone_id` when the phone goes, and the delete would then match nothing. The in-memory twin copies that, so the test fails on the wrong order.
- `subscribe` stores null when the phone record is already gone (otherwise a foreign-key 500, Postgres only).
- `DELETE /admin/phones/not-a-uuid` is 404. The list skips a phone whose account is missing.

### Task 6: Docs and gates

- [ ] **Step 1: docs.** `docs/areas/security.md` and `CLAUDE.md`: replace the session-length and stateless-logout entries with the four rulings, and record as accepted that an unlocked lost phone stays open until it is removed, admin included. `supabase/migrations/CLAUDE.md`: 0080. `docs/leader-handout.md` section 3: "You stay signed in on your phone. The app asks for the password again after 30 days without use, or after 90 days." Section 10 step 3: the page closes by itself after 96 hours. `docs/areas/spa-ui.md` and `debug.md`: renew, and "a leader's phone is lost: Login activity > the leader > Remove". `DEPLOY.md`: rollback = Vercel Instant Rollback to the build before this one; the table stays unused, and everyone signs in every 12 h again.
- [ ] **Step 2: gate.** Run these three at the same time in one call: `npx tsc --noEmit`, `npx vitest run`, `node scripts/check-spa-syntax.js`. All clean.
- [ ] **Step 3: screenshots** of the leader sheet and the Accounts devices block, on demo data at phone width.
- [ ] **Step 4: review.** Deep Opus review of the server work and of the app work, then one Fable agent attacks the finished sign-in code, then a names scan.
- [ ] **Step 5:** commit `docs: remembered phones`, then ship with `scripts/ship.sh feat/remember-phone`, outside the blocked hours.

**Added after the plan challenge (31 Dec 2026), each with its test:**

- `DEPLOY.md`: after an Instant Rollback, and before this feature ships again, the owner runs `delete from remembered_phones;` in the Supabase SQL editor. The older build cannot end a phone, so without this a signed-out phone or the door tablet's old login would come back. Everyone signs in once more.
- `DEPLOY.md`: right after the ship, a page still on the old version asks for the PIN again until it reloads.
- `security.md`: accepted, a copied cookie works beside the real phone until Remove or a password reset. The first admin made at `/setup/admin` has no phone until its next sign-in.
- `spa-ui.md`: one browser holds one remembered login; signing in to another in a second tab ends the first within a minute.

**At the ship:** everyone signs in once more within 12 hours, and quad leaders type the PIN once more. After that, phones are remembered.
