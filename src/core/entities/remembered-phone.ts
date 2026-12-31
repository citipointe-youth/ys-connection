import type { ID, ISODateString } from '../types/common';

export const PHONE_IDLE_MS = 30 * 86_400_000;
export const PHONE_MAX_MS = 90 * 86_400_000;
/** The cookie's exact shape, `<phone id>.<secret>`. Anything else never reaches the storage: Postgres throws on a non-uuid id. */
export const PHONE_COOKIE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([\w-]{43})$/;

/** One browser that stays signed in (0080). secretHash and pw never leave the server. */
export interface RememberedPhone {
  id: ID;
  userId: ID;
  secretHash: string;
  /** passwordFingerprint at sign-in. */
  pw: string;
  deviceId: string | null;
  label: string;
  createdAt: ISODateString;
  lastUsedAt: ISODateString;
}

/** When the phone needs a password: the earlier of last use + 30 days and sign-in + 90 days. */
export function phoneEndsAt(p: Pick<RememberedPhone, 'createdAt' | 'lastUsedAt'>): number {
  return Math.min(Date.parse(p.lastUsedAt) + PHONE_IDLE_MS, Date.parse(p.createdAt) + PHONE_MAX_MS);
}
