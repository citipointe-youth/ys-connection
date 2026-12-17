# Quad leader PIN: design

17 Dec 2026. Rulings are Thomas's (brief of 17 Dec); "my call" marks a routine choice made while designing.

## Why
A quad leader had a separate account (quad oversight) only to read Leaders Discipleship. The shared Junior/Senior login gets a PIN-locked door to it instead, so there is one login per quad.

## Rulings (do not reopen)
- 4 digits, works on any phone signed in to that quad's shared login. No trusted-phone step: risk explained and accepted.
- 5 wrong tries lock the PIN until it is reset. The quad leader (knows the PIN) changes it inside; admin sets, resets, clears.
- The PIN opens Leaders Discipleship only, until Exit. Nothing else on the shared login changes.
- Connect header: "+ Leader", "Excel", "Quad leader login" on one line at 390 px (12 px text, 3px 7px padding, 28 px high, 6 px gap).
- Button only for role `quad`, only when a PIN is set and the module is on.
- No 1111-type or straight-run PINs.
- Quad oversight stays in the code; only the one live account goes (Thomas deletes it).

## Approaches
1. **Second signed token with a PIN claim (picked).** Same account, same expiry as the shared session, plus a fingerprint of the PIN hash. Sent only on `/id-checks` calls. Stateless, reuses the F5 fingerprint pattern, closes everywhere when the hash changes.
2. Server-side PIN session table. Real revocation at once, but a new table read per request and session clean-up, for no real gain.
3. Send the PIN with every call. No token, but the PIN would sit on the phone and every request would cost a bcrypt compare.

## Server
- Table `quad_pins` (0076): `user_id` pk, FK cascade; `pin_hash`; `failed`; `updated_at`; RLS on. Never in `users`.
- Try = one atomic `update ... set failed = failed + 1 where failed < 5 returning`, BEFORE the compare. No row = locked or not set. Right PIN sets `failed = 0` where the hash is still the same one. Change PIN uses the same counter.
- Token: `Session.pin` = fingerprint of the hash. `resolveToken` sets `Actor.pinOpen` only for role `quad` when it matches the stored PIN (read on each call that carries the claim, no cache: changed after the quality review). A stale claim is not a dead session: the actor simply comes back without `pinOpen`.
- `can(actor, 'idcheck:use')` is true for `quad` only with `pinOpen`. That permission is read nowhere outside `id-check.service`, so the token adds nothing on other routes.
- `id-check.service`: one gate in `assertOn(a)`: a quad actor without `pinOpen` gets 403 `PIN_REQUIRED`, on every read and write. `tickLimit` and the lifegroups `group` parameter use `cohortScoped` instead of `isQuadOversight`. Ticked out-of-quad leaders read as they do for quad oversight today (the tick is the gate).
- Lock state does not close an open session (my call: a guesser must not be able to throw the quad leader out).
- Routes: `GET /id-checks/pin` {set}; `POST /id-checks/pin/open` {pin} -> {token}; `PUT /id-checks/pin` {current, next} -> {token}; `PUT` / `DELETE /accounts/users/:id/pin` (admin). `GET /accounts/users` rows of role quad carry `pin: 'none'|'set'|'locked'` (admin only).
- Replies: wrong = 400 `PIN_WRONG` with tries left; locked = 400 `PIN_LOCKED`. Neither is 401 (401 signs the app out) nor carries the digits.

## Data move (same migration)
For each quad with exactly one active `quad` login: copy ticks from that quad's oversight accounts (`on conflict do nothing`), set `author_id` of their entries to the shared login. Names kept. Content is sealed to the entry id, not the author, so it still opens. No account is deleted.

## Screens
- Connect header button -> PIN sheet -> Leaders Discipleship. Already open = straight in.
- Leaders Discipleship for a quad login: a bar like the Preview bar with Change PIN and Exit.
- Accounts: shared login rows show PIN not set / set / locked. No button of its own (Thomas, 17 Dec, after the prototype): the login's Reset password sheet holds the new password and the new PIN, either or both, plus Clear PIN.
- A login that becomes, changes as or stops being a shared login loses its PIN and its ticks (security review).
- Assign leaders grid: shared quad logins as columns, headed by the short quad label.
- The PIN field is a masked text field, not a password field (my call: a password manager would offer to overwrite the shared login's saved password with the PIN).

## Drafts
Exit and sign-out send unsaved drafts first, then clear them and say what was lost. `PIN_REQUIRED` mid-edit keeps the draft and asks for the PIN over the page. "I am", alerts and queued check-ins are untouched by open and exit.

## Not doing
Trusted phones, a lock on the whole app, PINs for other roles, a history of tries.
