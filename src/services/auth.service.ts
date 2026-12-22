import { isProductionEnv } from '../config/is-production';
import { randomBytes, createHmac, createHash, timingSafeEqual } from 'node:crypto';
import { verifyPassword } from '../utils/crypto';
import type { IQuadPinRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import type { Actor, User, SafeUser } from '../core/entities/user';
import { MAX_LOGIN_HISTORY, MAX_LOGIN_DEVICES, LOGIN_DEVICE_KEEP_MS } from '../core/entities/user';
import type { LoginDevice } from '../core/entities/user';
import { USER_ROLES, type Grade, type Quad } from '../core/types/enums';
import { AppError, UnauthorizedError, SetupIncompleteError } from '../core/errors/app-error';
import { LoginInputSchema } from '../core/validation/auth.schema';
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

type Session = { userId: string; expiresAt: number; actor?: Actor; pw?: string; pin?: string };

function signSession(actor: Actor, expiresAt: number, pw: string): string {
  return sign({ userId: actor.id, expiresAt, actor, pw });
}
function sign(session: Session): string {
  const payload = Buffer.from(JSON.stringify(session)).toString('base64url');
  const sig = createHmac('sha256', secretOrThrow()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function parseSession(token: string): Session | null {
  if (!sessionSecretConfigured()) return null;
  const dot = token.lastIndexOf('.');
  if (dot === -1) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  try {
    const expected = createHmac('sha256', rawSecret()).update(payload).digest('base64url');
    const a = Buffer.from(sig, 'base64url');
    const b = Buffer.from(expected, 'base64url');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return JSON.parse(Buffer.from(payload, 'base64url').toString()) as Session;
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

export interface AuthService {
  login(input: unknown): Promise<{ token: string; user: SafeUser }>;
  resolveToken(token: string): Promise<Actor | null>;
  logout(token: string): Promise<void>;
  // Mint a fresh session token from the user's CURRENT DB state. Needed after
  // a password change: the old token's pw fingerprint no longer matches (F5,
  // review 2026-10-16; resolveToken now re-reads the account, so other claims
  // such as mustChangePassword follow the DB anyway). Returns null if the user no
  // longer exists/is inactive. `actorOverrides` layers additional fields onto
  // the freshly-derived actor before signing (used by the admin account-
  // preview feature to force mustChangePassword:false on a minted token
  // without touching the target account's real DB state). `ttlMs` overrides
  // the normal end, sessionEnd (used by preview to mint a short-lived token — see
  // PREVIEW_TOKEN_TTL_MS above).
  issueTokenFor(userId: string, actorOverrides?: Partial<Actor>, ttlMs?: number): Promise<string | null>;
  /** Quad leader PIN: a second token for the same session (same account, same end) that also carries a fingerprint of the PIN hash.
   *  Call only after the PIN was proved. Throws when `token` is not a session. */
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
    pins?: Pick<IQuadPinRepository, 'find'> } = {}): AuthService {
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
    async login(input: unknown) {
      secretOrThrow();
      const parsed = LoginInputSchema.safeParse(input);
      if (!parsed.success) throw new UnauthorizedError(LOGIN_ERROR);

      const { email, password, deviceId, deviceLabel, iam, iamOf, notif, home } = parsed.data;
      const user = await users.findByEmail(email);
      if (!usable(user) || !user.passwordHash) throw new UnauthorizedError(LOGIN_ERROR);

      const valid = await verifyPassword(password, user.passwordHash);
      if (!valid) throw new UnauthorizedError(LOGIN_ERROR);
      let expiresAt = await sessionEnd(); // before the re-read below, so the settings read never sits between it and the save
      // Re-read after the slow bcrypt check: a retire (Simple logins on, role off, lock) that
      // landed meanwhile must win. The full-row saves below would otherwise write 'active' back.
      const fresh = await users.findById(user.id);
      if (!usable(fresh)) throw new UnauthorizedError(LOGIN_ERROR);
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

      // Login activity tracking (ported from the Youth Camp Platform, 2026-09-20): a short
      // per-account history so the admin can see who hasn't logged in yet. Fail-open — a
      // write failure here must never block or fail an otherwise-successful login. Uses the
      // ordinary read-modify-write save() every other account mutation in this file already
      // uses, not a dedicated atomic method.
      try {
        const nowIso = new Date().toISOString();
        const history = [nowIso, ...(fresh.loginHistory ?? [])].slice(0, MAX_LOGIN_HISTORY);
        // A pick made under another login is cleared by the phone on this sign-in (_iamNewLogin), so it counts as nobody.
        const said = { ...(iam !== undefined ? { iam: iamOf && iamOf !== fresh.id ? null : iam } : {}),
          ...(notif ? { notif } : {}), ...(home !== undefined ? { home } : {}) };
        const devices = deviceId ? recordDevice(fresh.loginDevices, deviceId, deviceLabel ?? '', nowIso, said) : fresh.loginDevices;
        await users.save({ ...fresh, loginHistory: history, loginDevices: devices });
      } catch {
        // Never let a tracking failure block a successful login.
      }

      const token = signSession(toActor(fresh), expiresAt, passwordFingerprint(fresh.passwordHash));
      return { token, user: toSafeUser(fresh) };
    },

    async resolveToken(token: string) {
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
      // Quad leader PIN: read each time (only /id-checks calls carry the claim), so a changed, reset or cleared PIN closes at once
      // and leaves the plain shared session.
      const pin = user.role === 'quad' && session.pin ? await opts.pins?.find(user.id) : null;
      if (pin && session.pin === passwordFingerprint(pin.pinHash)) { actor.pinOpen = true; actor.pinName = pin.leaderName; }
      // The DB clearing mustChangePassword wins; so does a preview token's override (issueTokenFor(..., { mustChangePassword: false })).
      return { ...actor, mustChangePassword: !!actor.mustChangePassword && (session.actor?.mustChangePassword ?? true) };
    },

    async logout(_token: string) {
      // Stateless tokens: logout is client-side (discard the token). To sign a shared login out everywhere,
      // change its password (F5: the token's pw fingerprint then stops matching on every device).
    },

    async issueTokenFor(userId: string, actorOverrides?: Partial<Actor>, ttlMs?: number) {
      const user = await users.findById(userId);
      if (!usable(user)) return null;
      recent.delete(userId); // F5: as in login
      const actor = actorOverrides ? { ...toActor(user), ...actorOverrides } : toActor(user);
      const expiresAt = ttlMs !== undefined || isDoor(user) ? now() + (ttlMs ?? TOKEN_TTL_MS) : await sessionEnd();
      return signSession(actor, expiresAt, passwordFingerprint(user.passwordHash));
    },

    pinToken(token: string, pinHash: string) {
      const session = parseSession(token);
      if (!session) throw new UnauthorizedError('Please sign in again.');
      return sign({ ...session, pin: passwordFingerprint(pinHash) });
    },
  };
}
