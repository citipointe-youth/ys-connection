import { isProductionEnv } from '../config/is-production';
import { randomBytes, createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { verifyPassword } from '../utils/crypto';
import { generateId } from '../utils/id';
import type { IQuadPinRepository, IRememberedPhoneRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import type { Actor, User, SafeUser } from '../core/entities/user';
import { MAX_LOGIN_HISTORY, MAX_LOGIN_DEVICES, LOGIN_DEVICE_KEEP_MS } from '../core/entities/user';
import type { LoginDevice } from '../core/entities/user';
import { PHONE_COOKIE, phoneEndsAt, type RememberedPhone } from '../core/entities/remembered-phone';
import { PIN_TTL_MS } from '../core/entities/quad-pin';
import { USER_ROLES, type Grade, type Quad } from '../core/types/enums';
import { AppError, UnauthorizedError, SetupIncompleteError } from '../core/errors/app-error';
import { LoginInputSchema, type LoginInput } from '../core/validation/auth.schema';
import { isDoor, quadGenderOf } from './access-control';
import { addDays, brisbaneHHMM, brisbaneToday, instantOf, weekdayOf } from './link-rules';
import type { ISettingsRepository } from '../repositories/interfaces/entity-repositories';

// A quad login's (and quad oversight's) gender scope comes from its quad; anything else is null = no gender restriction.
export function deriveActorGender(user: User): 'male' | 'female' | null {
  return user.role === 'quad' || user.role === 'oversight' ? quadGenderOf(user.quad) : null;
}

// L1 (decision 10): a stored row whose role is no longer in USER_ROLES (a retired Grade login) answers as inactive.
const usable = (u: User | null | undefined): u is User => !!u && u.status === 'active' && (USER_ROLES as readonly string[]).includes(u.role);

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours (longer on the service day: sessionEnd)
// Admin account-preview tokens (see the `preview` param on issueTokenFor below)
// get a much shorter TTL than a normal login. A preview is meant to be a quick
// admin QA check, and every preview mints a full, real session token for the
// target account that sits in the admin's browser localStorage alongside their
// own — bounding its lifetime to an hour meaningfully shrinks that exposure
// window without needing server-side token revocation (tokens stay stateless).
export const PREVIEW_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
const INSECURE_FALLBACK = 'cms-dev-secret-change-in-production';
function rawSecret(): string { return process.env['SESSION_SECRET'] ?? INSECURE_FALLBACK; }

// Fail closed, not open: a missing SESSION_SECRET in production means every
// session token is forgeable with a publicly-known string. The app still STARTS
// (so the setup checklist can tell the owner what to add) but never signs or
// accepts a token while the secret is unusable.
/** True when a session secret is usable. In production a missing secret is never usable (fail closed).
 *  Same rule as the old import-time check: set and not the fallback. The >= 32 rule lives ONLY in the
 *  setup checklist row, never here - a shorter existing secret must not lock out a live deployment. */
export function sessionSecretConfigured(env: Record<string, string | undefined> = process.env): boolean {
  const s = env['SESSION_SECRET'];
  if (!s || s === INSECURE_FALLBACK) return !isProductionEnv(env);
  return true;
}

function secretOrThrow(): string {
  if (!sessionSecretConfigured()) {
    throw new SetupIncompleteError('The app is missing SESSION_SECRET. In Vercel, add SESSION_SECRET. Then redeploy.');
  }
  return rawSecret();
}

// The signed token carries the actor as a hint and `pw`, a fingerprint of the password hash.
// F5 (review 2026-10-16): resolveToken re-reads the account (per-instance cache 60 s), so a
// deactivation, demotion or password reset bites within a minute, not when the token ends.
/** F5: a short fingerprint of the stored password hash, carried in the token so a password reset revokes it. */
export function passwordFingerprint(hash: string | undefined | null): string {
  return hash ? createHash('sha256').update(hash).digest('hex').slice(0, 16) : '';
}

const sha256 = (s: string) => createHash('sha256').update(s).digest();

/** `by`: the admin phone that opened this Preview. The session ends with it, but it is not the login's own phone. */
type Session = { userId: string; expiresAt: number; actor?: Actor; pw?: string; phone?: string; by?: string };
/** The quad leader PIN was typed on this phone. Not a session: it only counts beside one, and `pin:` in its signature keeps every build from reading it as one. */
type PinProof = { userId: string; phone?: string; pin: string; expiresAt: number };

function signSession(actor: Actor, expiresAt: number, pw: string, phone?: string, by?: string): string {
  return sign({ userId: actor.id, expiresAt, actor, pw, ...(phone ? { phone } : {}), ...(by ? { by } : {}) });
}
function sign(what: Session | PinProof, prefix = ''): string {
  const payload = Buffer.from(JSON.stringify(what)).toString('base64url');
  const sig = createHmac('sha256', secretOrThrow()).update(prefix + payload).digest('base64url');
  return `${payload}.${sig}`;
}

const parseSession = (token: string) => parseSigned<Session>(token);
function parseSigned<T>(token: string, prefix = ''): T | null {
  if (!sessionSecretConfigured()) return null;
  const dot = token.lastIndexOf('.');
  if (dot === -1) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  try {
    const expected = createHmac('sha256', rawSecret()).update(prefix + payload).digest('base64url');
    const a = Buffer.from(sig, 'base64url');
    const b = Buffer.from(expected, 'base64url');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return JSON.parse(Buffer.from(payload, 'base64url').toString()) as T;
  } catch {
    return null;
  }
}

export function toActor(user: User): Actor {
  return {
    id: user.id,
    role: user.role,
    displayName: user.displayName,
    grade: (user.grade ?? null) as Grade | null,
    // Multi-grade grade accounts (§5.1a): carry the full set. Falls back to the
    // single grade for legacy accounts so old tokens/behaviour are unchanged.
    grades: (user.grades && user.grades.length > 0
      ? user.grades
      : user.grade != null
        ? [user.grade]
        : []) as Grade[],
    quad: (user.quad ?? null) as Quad | null,
    leaderId: user.leaderId ?? null,
    gender: deriveActorGender(user),
    mustChangePassword: user.mustChangePassword ?? false,
  };
}

export function toSafeUser(user: User): SafeUser {
  const { passwordHash: _pw, ...safe } = user;
  // A shared login must not hand every other phone's id, picked leader and alert state to whoever signs in.
  delete safe.loginDevices;
  if (isDoor(user)) delete safe.loginHistory;
  return safe as SafeUser;
}

/** The remembered phone's cookie (0080). `value` holds the secret: it goes in the Set-Cookie header and nowhere else. */
export type PhoneCookie = { value: string; maxAgeSec: number };
export type SignedIn = { token: string; user: SafeUser; phone: PhoneCookie | null };
type Says = Partial<Omit<LoginInput, 'email' | 'password'>>;
const SaysSchema = LoginInputSchema.omit({ email: true, password: true });

export interface AuthService {
  /** `oldCookie`: the phone this browser had is ended, whichever login it was. The door login gets no phone. */
  login(input: unknown, oldCookie?: string): Promise<SignedIn>;
  /** Swaps the phone's cookie for a new token. Refused = UnauthorizedError; a storage error is thrown as it is. `says`: what the phone says about itself, as at sign-in. */
  renew(cookie: string | undefined, says?: unknown): Promise<SignedIn>;
  /** `pinProof` (from pinToken) can only add pinOpen to the session of `token`; one that does not fit is ignored. */
  resolveToken(token: string, pinProof?: string): Promise<Actor | null>;
  /** Ends the phone of the cookie, else the one the token names (its signature counts, not its end). */
  logout(cookie: string | undefined, token: string | undefined): Promise<void>;
  /** After the caller changed their own password to `savedHash`: a new token, and this phone (not the login's others) stays signed in.
   *  null when the account holds another hash by now: an admin reset came after it, and wins. */
  afterPasswordChange(token: string, savedHash: string): Promise<string | null>;
  // Mint a session token from the user's CURRENT DB state, for admin Preview and first setup: it names no remembered
  // phone, so it is never renewed. Returns null if the user no longer exists/is inactive. `actorOverrides` layers additional fields onto
  // the freshly-derived actor before signing (used by the admin account-
  // preview feature to force mustChangePassword:false on a minted token
  // without touching the target account's real DB state). `ttlMs` overrides
  // the normal end, sessionEnd (used by preview to mint a short-lived token — see
  // PREVIEW_TOKEN_TTL_MS above). `by`: the phone it ends with (the previewing admin's).
  issueTokenFor(userId: string, actorOverrides?: Partial<Actor>, ttlMs?: number, by?: string): Promise<string | null>;
  /** Quad leader PIN: a proof for this login on this phone, for PIN_TTL_MS, with a fingerprint of the PIN hash. With no phone (Preview) it
   *  fits this session only and ends with it. Call only after the PIN was proved. Throws when `token` is not a session. */
  pinToken(token: string, pinHash: string): string;
}

// Upsert one device into an account's device list: bump count/last if the id is known,
// else add it; most recently seen first; capped. Pure, so it is unit-tested directly.
export function recordDevice(
  devices: LoginDevice[] | undefined,
  id: string,
  label: string,
  nowIso: string,
  said: Pick<LoginDevice, 'iam' | 'notif' | 'home'> = {},
): LoginDevice[] {
  const cutoff = Date.parse(nowIso) - LOGIN_DEVICE_KEEP_MS;
  const list = (devices ?? []).filter((d) => !(Date.parse(d.last) < cutoff));
  const existing = list.find((d) => d.id === id);
  // `said` replaces the last report whole, so an old answer never outlives the sign-in it came from.
  const updated: LoginDevice = existing
    ? { id, label: label || existing.label, first: existing.first, last: nowIso, count: existing.count + 1, ...said }
    : { id, label, first: nowIso, last: nowIso, count: 1, ...said };
  return [updated, ...list.filter((d) => d.id !== id)].slice(0, MAX_LOGIN_DEVICES);
}

// Y5 (SPEC #5): one message for every refused sign-in, so it never says which part was wrong, plus the next step.
const LOGIN_ERROR = 'Wrong username or password. Ask your admin to reset it.';

/** CI-A1/A2: the door login's sign-in window (youth night, local 16:00-23:59) and when its token ends (next local midnight).
 *  Always the server clock and structure.timeZone, never a phone's `localNow`. null = closed. Midnight is a wall-clock instant
 *  (instantOf), so a daylight-saving day is 23 or 25 hours long, not a fixed 24. */
export function checkinWindow(nowMs: number, s: { timeZone: string; serviceDayOfWeek: number }): { expiresAt: number } | null {
  const day = brisbaneToday(new Date(nowMs), s.timeZone);
  if (weekdayOf(day) !== s.serviceDayOfWeek || brisbaneHHMM(new Date(nowMs).toISOString(), s.timeZone) < '16:00') return null;
  return { expiresAt: instantOf(addDays(day, 1), '00:00', s.timeZone) };
}
const CHECKIN_CLOSED = () => new AppError('CHECKIN_CLOSED', 'Check-in opens on youth nights from 4 pm.', 403);

export function makeAuthService(users: IUserRepository,
  opts: { userTtlMs?: number; now?: () => number; settings?: Pick<ISettingsRepository, 'getSettings'>;
    pins?: Pick<IQuadPinRepository, 'find'>; phones?: IRememberedPhoneRepository } = {}): AuthService {
  const phones = opts.phones;
  const now = opts.now ?? Date.now; // tests drive the clock; production is Date.now
  // F5 (review 2026-10-16): tokens stay stateless, but each request re-reads the account through a small per-instance
  // cache, so a deactivation, demotion or password reset bites within USER_TTL instead of when the token ends.
  const USER_TTL = opts.userTtlMs ?? 60_000;
  const recent = new Map<string, { user: User | null; at: number }>();
  async function currentUser(id: string, force = false): Promise<User | null> {
    const hit = recent.get(id);
    if (!force && hit && now() - hit.at < USER_TTL) return hit.user;
    const user = (await users.findById(id)) ?? null;
    recent.set(id, { user, at: now() });
    return user;
  }
  // 0080: a removed phone ends its tokens within USER_TTL, the same way.
  const seen = new Map<string, { here: boolean; at: number }>();
  async function phoneHere(id: string): Promise<boolean> {
    const hit = seen.get(id);
    if (hit && now() - hit.at < USER_TTL) return hit.here;
    const here = !!(await phones?.find(id));
    seen.set(id, { here, at: now() });
    return here;
  }
  /** The phone of a cookie, only when its secret is right. */
  async function ownPhone(cookie: string | undefined): Promise<RememberedPhone | null> {
    const m = PHONE_COOKIE.exec(cookie ?? '');
    const p = m && (await phones?.find(m[1]!));
    return p && timingSafeEqual(sha256(m[2]!), Buffer.from(p.secretHash, 'hex')) ? p : null;
  }
  async function endPhone(id: string): Promise<void> {
    await phones?.remove(id);
    seen.delete(id);
  }
  const cookieFor = (value: string, p: RememberedPhone): PhoneCookie => ({ value, maxAgeSec: Math.floor((phoneEndsAt(p) - now()) / 1000) });
  // Login activity (ported from the Youth Camp Platform, 2026-09-20): a short per-account history so the admin can see who
  // hasn't used the app yet. Fail-open: a write failure never blocks a sign-in or a renewal.
  async function recordUse(user: User, { deviceId, deviceLabel, iam, iamOf, notif, home }: Says): Promise<void> {
    try {
      const nowIso = new Date(now()).toISOString();
      const history = [nowIso, ...(user.loginHistory ?? [])].slice(0, MAX_LOGIN_HISTORY);
      // A pick made under another login is cleared by the phone on this sign-in (_iamNewLogin), so it counts as nobody.
      const said = { ...(iam !== undefined ? { iam: iamOf && iamOf !== user.id ? null : iam } : {}),
        ...(notif ? { notif } : {}), ...(home !== undefined ? { home } : {}) };
      await users.recordSignIn(user.id, history, deviceId ? recordDevice(user.loginDevices, deviceId, deviceLabel ?? '', nowIso, said) : user.loginDevices ?? []);
    } catch { /* never let a tracking failure block a sign-in */ }
  }
  // Y15: a normal session lasts 12 h, or to the next local midnight on the service day if that is later. Unreadable settings = 12 h.
  async function sessionEnd(): Promise<number> {
    const at = now(), plain = at + TOKEN_TTL_MS;
    try {
      const s = (await opts.settings?.getSettings())?.ministryConfig.structure;
      if (!s) return plain;
      const day = brisbaneToday(new Date(at), s.timeZone);
      return weekdayOf(day) === s.serviceDayOfWeek ? Math.max(plain, instantOf(addDays(day, 1), '00:00', s.timeZone)) : plain;
    } catch { return plain; }
  }
  return {
    async login(input: unknown, oldCookie?: string) {
      secretOrThrow();
      const parsed = LoginInputSchema.safeParse(input);
      if (!parsed.success) throw new UnauthorizedError(LOGIN_ERROR);

      const { email, password, ...says } = parsed.data;
      const user = await users.findByEmail(email);
      if (!usable(user) || !user.passwordHash) throw new UnauthorizedError(LOGIN_ERROR);

      const valid = await verifyPassword(password, user.passwordHash);
      if (!valid) throw new UnauthorizedError(LOGIN_ERROR);
      let expiresAt = await sessionEnd(); // before the re-read below, so the settings read never sits between it and the save
      // Re-read after the slow bcrypt check: a retire (Simple logins on, role off, lock) that
      // landed meanwhile must win. So must a password reset: the phone and token below are stamped with the hash read here.
      const fresh = await users.findById(user.id);
      if (!usable(fresh) || fresh.passwordHash !== user.passwordHash) throw new UnauthorizedError(LOGIN_ERROR);
      // F5: a sign-in just read the row, so this instance's cache must not answer the new token with an older
      // (e.g. inactive, before a reactivation) copy. ponytail: per-instance only; another instance may lag <= 60 s.
      recent.delete(fresh.id);

      // CI-A1/A2: the door login, only after the password is right (the wrong-password error stays uniform). No settings
      // wired = closed (fail closed). Checked before the login-history write, so a refused sign-in leaves no trace.
      if (isDoor(fresh)) {
        const structure = (await opts.settings?.getSettings())?.ministryConfig.structure;
        const win = structure ? checkinWindow(now(), structure) : null;
        if (!win) throw CHECKIN_CLOSED();
        expiresAt = win.expiresAt;
      }

      // 0080: one browser keeps one phone, so the old one goes. On the door tablet it must be gone, or the tablet would fall
      // back into that login at midnight: a failure there fails the sign-in.
      const endOld = async () => { const old = await ownPhone(oldCookie); if (old) await endPhone(old.id); };
      if (isDoor(fresh)) await endOld();
      else await endOld().catch(() => {});
      await recordUse(fresh, says);

      const pw = passwordFingerprint(fresh.passwordHash);
      const at = new Date(now()).toISOString(), secret = randomBytes(32).toString('base64url');
      let phone: RememberedPhone | null = null;
      if (phones && !isDoor(fresh)) {
        await phones.removeEnded(fresh.id, now()).catch(() => {});
        phone = { id: generateId(), userId: fresh.id, secretHash: sha256(secret).toString('hex'), pw,
          deviceId: says.deviceId ?? null, label: says.deviceLabel ?? '', createdAt: at, lastUsedAt: at };
        try { await phones.add(phone); } catch { phone = null; } // signed in all the same, until the token ends
      }
      return { token: signSession(toActor(fresh), expiresAt, pw, phone?.id), user: toSafeUser(fresh),
        phone: phone && cookieFor(`${phone.id}.${secret}`, phone) };
    },

    async resolveToken(token: string, pinProof?: string) {
      const session = parseSession(token);
      if (!session || now() > session.expiresAt) return null;
      // F5: the account is re-read (cached 60 s). A fingerprint mismatch forces one uncached read, so the token
      // POST /accounts/me/password hands back works at once while this instance's cache still holds the old hash.
      let user = await currentUser(session.userId);
      if (user && session.pw && session.pw !== passwordFingerprint(user.passwordHash)) user = await currentUser(session.userId, true);
      if (!usable(user)) return null;
      if (session.pw && session.pw !== passwordFingerprint(user.passwordHash)) return null; // password reset since issue
      // Tokens from before this deploy carry no pw: honoured until their 12 h expiry.
      const actor = toActor(user);
      // 0080: signed out here, or removed by the admin. The 30 and 90 days stop renewal only, so nobody is cut off mid-evening.
      const lives = session.phone ?? session.by;
      if (lives && !(await phoneHere(lives))) return null;
      if (session.phone) actor.phoneId = session.phone;
      // Quad leader PIN: read each time (only /id-checks calls carry the proof), so a changed, reset or cleared PIN closes at once
      // and leaves the plain shared session.
      const proof = user.role === 'quad' && pinProof ? parseSigned<PinProof>(pinProof, 'pin:') : null;
      const fits = proof && now() <= proof.expiresAt && proof.userId === user.id && proof.phone === session.phone
        && (proof.phone || proof.expiresAt === session.expiresAt);
      const pin = fits ? await opts.pins?.find(user.id) : null;
      if (pin && proof!.pin === passwordFingerprint(pin.pinHash)) { actor.pinOpen = true; actor.pinName = pin.leaderName; }
      // The DB clearing mustChangePassword wins; so does a preview token's override (issueTokenFor(..., { mustChangePassword: false })).
      return { ...actor, mustChangePassword: !!actor.mustChangePassword && (session.actor?.mustChangePassword ?? true) };
    },

    async renew(cookie: string | undefined, says?: unknown) {
      secretOrThrow();
      const refused = () => new UnauthorizedError('Please sign in again.');
      const phone = await ownPhone(cookie);
      if (!phone) throw refused();
      const expiresAt = await sessionEnd(); // before the account read, as in login: recordUse writes back the lists read there
      // Read fresh, never from the 60 s cache: another instance may just have changed the password or the status.
      const user = await users.findById(phone.userId);
      recent.delete(phone.userId);
      const gone = phoneEndsAt(phone) <= now() || !usable(user) || isDoor(user), moved = !gone && phone.pw !== passwordFingerprint(user.passwordHash);
      // Changed seconds ago, maybe by this very phone (afterPasswordChange has yet to mark it): try again later, so it is not signed out.
      if (moved && Math.abs(now() - Date.parse(user.updatedAt)) < 10_000) throw new AppError('SERVICE_UNAVAILABLE', 'The service is temporarily unavailable. Please try again.', 503);
      if (gone || moved) {
        await endPhone(phone.id);
        throw refused();
      }
      const lastUsedAt = new Date(now()).toISOString();
      if (!(await phones!.touch(phone.id, lastUsedAt))) throw refused(); // removed meanwhile
      const said = SaysSchema.safeParse(says);
      // The device the phone signed in with: the browser may have lost its own id since. Nothing (or nonsense) said = the device row stays as it is.
      // Not again within 10 minutes: the history holds 15 lines, and quick renewals would push the real ones out.
      if (now() - Date.parse(phone.lastUsedAt) >= 600_000) await recordUse(user, said.success && said.data.deviceId ? { ...said.data, deviceId: phone.deviceId ?? said.data.deviceId } : {});
      return { token: signSession(toActor(user), expiresAt, phone.pw, phone.id), user: toSafeUser(user), phone: cookieFor(cookie!, { ...phone, lastUsedAt }) };
    },

    async logout(cookie: string | undefined, token: string | undefined) {
      const id = (await ownPhone(cookie))?.id ?? parseSession(token ?? '')?.phone;
      if (id) await endPhone(id);
    },

    async afterPasswordChange(token: string, savedHash: string) {
      const session = parseSession(token);
      const user = session && (await users.findById(session.userId));
      if (!session || !usable(user) || user.passwordHash !== savedHash) return null;
      recent.delete(user.id); // F5: as in login
      const pw = passwordFingerprint(user.passwordHash);
      // The password is already changed, so a failure here must not fail the call: this phone then asks for the password at its next renewal.
      if (session.phone) await phones?.setPw(session.phone, pw).catch(() => {});
      return signSession(toActor(user), await sessionEnd(), pw, session.phone);
    },

    async issueTokenFor(userId: string, actorOverrides?: Partial<Actor>, ttlMs?: number, by?: string) {
      const user = await users.findById(userId);
      if (!usable(user)) return null;
      recent.delete(userId); // F5: as in login
      const actor = actorOverrides ? { ...toActor(user), ...actorOverrides } : toActor(user);
      const expiresAt = ttlMs !== undefined || isDoor(user) ? now() + (ttlMs ?? TOKEN_TTL_MS) : await sessionEnd();
      return signSession(actor, expiresAt, passwordFingerprint(user.passwordHash), undefined, by);
    },

    pinToken(token: string, pinHash: string) {
      const session = parseSession(token);
      if (!session) throw new UnauthorizedError('Please sign in again.');
      const { userId, phone } = session;
      return sign({ userId, ...(phone ? { phone } : {}), pin: passwordFingerprint(pinHash), expiresAt: phone ? now() + PIN_TTL_MS : session.expiresAt } satisfies PinProof, 'pin:');
    },
  };
}
