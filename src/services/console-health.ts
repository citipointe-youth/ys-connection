// Rev 32: the console's health report (claim.health, stored on link_console.health), read by status(), sweepStale and the health push.
// A console below rev 32 never reported health, and a rolled-back console's old report must not stay live: every reader goes through here.
import type { ConsoleRow } from '../core/link-types';

export const HEALTH_MIN_REV = 32;
/** The report of this console, or null while its linkRev < 32 or it has sent none. */
export const liveHealth = (c: ConsoleRow | null | undefined): NonNullable<ConsoleRow['health']> | null =>
  c && c.linkRev >= HEALTH_MIN_REV ? c.health ?? null : null;
