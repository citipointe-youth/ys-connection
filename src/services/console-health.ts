// Rev 32: the console's health report (claim.health, stored on link_console.health), read by status(), sweepStale and the health push.
// A console below rev 32 never reported health, and a rolled-back console's old report must not stay live: every reader goes through here.
import type { ConsoleRow, MirrorKind, MirrorStateRow } from '../core/link-types';
import type { MinistryConfig } from '../core/ministry-config';

export const HEALTH_MIN_REV = 32;
/** The report of this console, or null while its linkRev < 32 or it has sent none. */
export const liveHealth = (c: ConsoleRow | null | undefined): NonNullable<ConsoleRow['health']> | null =>
  c && c.linkRev >= HEALTH_MIN_REV && c.health && Object.values(c.health).some((v) => v !== undefined) ? c.health : null; // {} = every member failed validation = no report

/** Review Focus 1: a console clock ahead of ours must not read as "ran in 3 days": an at/since further ahead than this is "not reported". */
export const FUTURE_SKEW_MS = 24 * 3600e3;
/** 7 days + 4 h from lastFriday.at: the 21:10 run plus retries. */
export const FRIDAY_STALE_MS = (7 * 24 + 4) * 3600e3;
const DIGEST_WINDOW_MS = 8 * 24 * 3600e3;
const SEEN_MS = 24 * 3600e3;

/** Rev 33: two missed daily backups. Judged on the time alone, so a console that is switched off still raises it. */
export const BACKUP_STALE_MS = 50 * 3600e3;

/** Y4: a pushed Elvanto list older than this is out of date. */
export const STALE_LIST_MS = 12 * 3600e3;
const LIST_SEEN_MS = 3600e3; // a console away longer than this is the offline line's job

/** Y4: the lists the console should have refreshed and has not. Pure; needs no health report. */
export function staleLists(mirrors: Pick<MirrorStateRow, 'kind' | 'takenAt' | 'rowCount'>[], modules: MinistryConfig['modules'],
  console: Pick<ConsoleRow, 'lastSeenAt'> | null, now: Date): { kind: MirrorKind; takenAt: string }[] {
  const t = now.getTime();
  if (!console || t - Date.parse(console.lastSeenAt) > LIST_SEEN_MS) return [];
  const on = (k: 'checkin' | 'lifegroupReport' | 'flows') => modules[k] !== 'off';
  return mirrors.filter((m) => {
    if (!m.takenAt || t - Date.parse(m.takenAt) <= STALE_LIST_MS) return false;
    if (m.kind === 'services') return on('checkin') || on('lifegroupReport') || on('flows');
    if (m.kind === 'flows') return on('flows') && m.rowCount > 0; // the console rightly stops sending an empty flow list
    return true;
  }).map((m) => ({ kind: m.kind, takenAt: m.takenAt }));
}

/** The console health codes, defined once (live counts, route console). */
export const CONSOLE_HEALTH_CODES = ['console-friday-failed', 'console-friday-missing', 'console-mail-failed', 'console-digest-failed', 'console-update-failed', 'console-backup-late', 'console-lists-stale', 'console-forms-short'] as const;
export type ConsoleHealthCode = (typeof CONSOLE_HEALTH_CODES)[number];

/** The newest console by lastSeenAt: status(), the bus check, the error log and the health flags all use this one; a stale rev-31 console never supplies the flags. */
export const newest = (cs: readonly ConsoleRow[]): ConsoleRow | null =>
  [...cs].sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))[0] ?? null;

/** The codes (and the push once-keys) for one console at `now`. Pure; all false for null, linkRev < 32 or no report.
 *  console-lists-stale is not judged here (it needs no report): see staleLists. */
export function consoleHealthFlags(c: ConsoleRow | null, now: Date): {
  codes: Record<ConsoleHealthCode, boolean>;
  keys: { mail?: string; friday?: string; fridayMissing?: string; backup?: string };
} {
  const codes = Object.fromEntries(CONSOLE_HEALTH_CODES.map((k) => [k, false])) as Record<ConsoleHealthCode, boolean>;
  const keys: { mail?: string; friday?: string; fridayMissing?: string; backup?: string } = {};
  const h = liveHealth(c);
  if (!c || !h) return { codes, keys };
  const t = now.getTime();
  const ok = (iso: string | null | undefined): number | null => { // the instant, or null when absent or further ahead than the skew
    const ms = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(ms) && ms - t <= FUTURE_SKEW_MS ? ms : null;
  };
  const f = h.lastFriday, fAt = f ? ok(f.at) : null;
  if (f && fAt !== null) {
    if (f.outcome === 'failed') { codes['console-friday-failed'] = true; keys.friday = `friday:${f.at}`; }
    if (t - fAt > FRIDAY_STALE_MS && t - Date.parse(c.lastSeenAt) <= SEEN_MS) { codes['console-friday-missing'] = true; keys.fridayMissing = `friday-missing:${f.at}`; }
  }
  const m = h.mail;
  if (m && m.ok === false && ok(m.at) !== null && (m.since == null || ok(m.since) !== null)) {
    codes['console-mail-failed'] = true;
    keys.mail = `mail:${m.since ?? 'no-since'}`; // the console always stamps since on a failure; a null since pushes once (at changes every claim)
  }
  const dg = h.digest, dAt = dg ? ok(dg.at) : null;
  if (dg && dAt !== null && dg.outcome === 'failed' && t - dAt <= DIGEST_WINDOW_MS) codes['console-digest-failed'] = true;
  const u = h.update;
  if (u && u.ok === false && ok(u.at) !== null) codes['console-update-failed'] = true;
  if (h.formsShort) codes['console-forms-short'] = true; // the console clears it at the next whole list
  const b = h.backup, last = b ? ok(b.lastOkAt) : null;
  if (b && (last !== null ? t - last > BACKUP_STALE_MS : b.lastOkAt === null && b.ok === false)) { // never one good copy, and the last try failed
    codes['console-backup-late'] = true;
    keys.backup = `backup:${b.lastOkAt ?? `never:${(b.at ?? '').slice(0, 10)}`}`; // dated: a later "never" (a moved PC) still pushes
  }
  return { codes, keys };
}
