import type { ID, ISODateString } from '../types/common';
import type { UserRole, Grade, Quad } from '../types/enums';

/**
 * How many recent login timestamps are kept per account (newest first). A short activity
 * trail, not a full audit log — see auth.service.ts's login() for where it's written.
 */
export const MAX_LOGIN_HISTORY = 15;

/** How many distinct devices are remembered per account (most recently seen first). */
export const MAX_LOGIN_DEVICES = 40; // a shared Junior/Senior login is used by many phones
/** A phone not seen for this long is dropped at the account's next sign-in (as link_log, 400 days). */
export const LOGIN_DEVICE_KEEP_MS = 400 * 86_400_000;

export interface LoginDevice {
  id: string;
  label: string;
  first: ISODateString;
  last: ISODateString;
  count: number;
  // What the phone said about itself at its last sign-in (Login activity > Leaders). Absent = an older app version.
  /** The leader picked at "I am" for this login; null = nobody picked. Self-declared, not proof. */
  iam?: ID | null;
  /** The browser's notification permission; 'none' = this browser can't show alerts. */
  notif?: 'granted' | 'denied' | 'default' | 'none';
  /** iPhone/iPad only: opened from the Home Screen. */
  home?: boolean;
}

export interface User {
  id: ID;
  displayName: string;
  email: string;
  role: UserRole;
  // For grade logins — which grade this account manages. Legacy single-grade
  // field kept for back-compat with existing seeded accounts and old tokens.
  grade?: Grade | null;
  // For grade logins — the full set of grades this account manages (§5.1a,
  // generalisation). One or more grades. When present it is authoritative;
  // `grade` remains as the single-grade back-compat representation. Absent on
  // legacy single-grade accounts (which still work via `grade`).
  grades?: Grade[] | null;
  // For grade logins spanning >1 grade: gender scope set explicitly at account
  // creation (the grade7g/grade7b email regex only encodes one grade number and
  // doesn't generalise to a list). null = both genders. Single-grade accounts
  // may still leave this unset and rely on the email convention (back-compat).
  gender?: 'male' | 'female' | null;
  // For quad logins — which quad this account manages
  quad?: Quad | null;
  // For `leader` (junior leader) logins — the Leader record this account is bound
  // to (§5.2). The account sees exactly that leader's connected students.
  leaderId?: string | null;
  status: 'active' | 'inactive';
  passwordHash?: string;
  // True for accounts whose password was set by someone/something other than the
  // account holder (seed data, admin-created) and hasn't been changed since. The
  // holder is blocked from everything except changing their password until this
  // clears. Only ever set true by seed/migration data today.
  mustChangePassword?: boolean;
  /**
   * Recent login timestamps (ISO strings), newest first, capped at {@link MAX_LOGIN_HISTORY}.
   * Written by `auth.service.ts`'s `login()` on every successful login — never by anything
   * else. Absent/empty means "never logged in". This is a short activity trail for the admin
   * (see the Admin → Login Activity tab), not a full audit log.
   */
  loginHistory?: string[];
  /** Distinct browsers/phones that have logged in, most recently seen first, capped at {@link MAX_LOGIN_DEVICES}. */
  loginDevices?: LoginDevice[];
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

export type SafeUser = Omit<User, 'passwordHash'>;

export interface Actor {
  id: ID;
  role: UserRole;
  displayName: string;
  // L1: no login is grade-scoped any more (the Grade role is gone); kept for token shape only.
  grade: Grade | null;
  grades?: Grade[] | null;
  quad: Quad | null;
  // For `leader` logins — the bound Leader record id (§5.2); the actor sees only
  // students connected to it. null/absent for every other role.
  leaderId?: string | null;
  // Gender scope, derived at sign-in from the quad (quad logins and quad oversight).
  // null/absent = no gender restriction (all-quad oversight, admin, leader).
  gender?: 'male' | 'female' | null;
  // See User.mustChangePassword. Embedded in the signed session token so the
  // route gate can check it without a DB round-trip.
  mustChangePassword?: boolean;
  /** A shared Junior/Senior login whose token was opened with the current quad leader PIN. Set only by auth.resolveToken; it
   *  unlocks Leaders Discipleship (idcheck:use) and nothing else. */
  pinOpen?: boolean;
  /** With pinOpen: the quad leader name the admin set (0077). The author of new Leaders Discipleship entries. */
  pinName?: string | null;
  /** The remembered phone (0080) this session belongs to. Set only by auth.resolveToken. */
  phoneId?: string;
}
