// L8 T23 (RB-?1 A, RB-X1): the church PC has gone quiet. When the newest console lastSeenAt is more than 6 h old, one push to
// the admins (ctx.admins only; other logins only trigger the check, T24), claimed once per silent spell (key = that
// lastSeenAt), so a run every day of the same spell sends nothing more. Counts and times only, never a name.
// On the youth service day (site setting and time zone) the wait is 35 min. lastSeenAt is written by POST /sync/claim only, and
// a running console claims at least every 15 min, also during a long push or the Friday sync: 35 min = two missed calls.
import type { AlertKind } from './alert-run.service';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import type { ISettingsRepository } from '../repositories/interfaces/entity-repositories';
import { brisbaneToday, weekdayOf } from './link-rules';
import { withTimeout } from '../utils/timeout';

export const SILENT_MS = 6 * 3_600_000;
export const YOUTH_SILENT_MS = 35 * 60_000;

type Site = { timeZone: string; serviceDayOfWeek: number };
const youthDay = (s: Site, now: Date) => weekdayOf(brisbaneToday(now, s.timeZone)) === s.serviceDayOfWeek;

/** The newest lastSeenAt when it is too long before now, else null (also the T24 pre-check). */
export async function silentSince(link: Pick<ILinkRepository, 'listConsoles'>, now: Date, site: Site): Promise<string | null> {
  const times = (await link.listConsoles()).map((c) => Date.parse(c.lastSeenAt)).filter((t) => !Number.isNaN(t));
  if (!times.length) return null;
  const last = Math.max(...times);
  return now.getTime() - last > (youthDay(site, now) ? YOUTH_SILENT_MS : SILENT_MS) ? new Date(last).toISOString() : null;
}

export function makeSilentKind(deps: { link: Pick<ILinkRepository, 'listConsoles'> }): AlertKind {
  return {
    kind: 'silent',
    async plan(ctx) {
      // ponytail: claims prune after 30 days, so a console silent for 30+ days is pushed again monthly; fine.
      const since = await silentSince(deps.link, ctx.now, ctx.structure);
      if (!since || !ctx.admins.length) return { skipped: null, items: [] };
      const when = new Intl.DateTimeFormat('en-AU', { timeZone: ctx.tz, weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
        .format(new Date(since)).replace(',', '').replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toLowerCase()}`);
      return { skipped: null, items: [{ key: since, leaderId: '', once: true, subs: ctx.admins,
        payload: { title: 'The church PC is off', body: `It hasn’t been in touch since ${when}. Check-ins, reminders and syncs are waiting.`, tag: 'silent' } }] };
    },
  };
}

/** L8 T24: GET /auth/me by an admin or oversight login, and by any login on the youth service day. At most once per 10 min per
 *  instance; the cheap pre-check first, then the silent run inside 3 s (with health: a PC that is off can't ask for its own
 *  late-backup push). Errors are swallowed and recorded by count only: `me` always answers. */
export function makeSilentCheck(deps: { link: Pick<ILinkRepository, 'listConsoles'>; settings: Pick<ISettingsRepository, 'getSettings'>;
  alerts: { run(now: Date, which: ['silent', 'health']): Promise<unknown> };
  errorLog: { record(r: { category: 'server'; code: string; route: string; count: number }): Promise<void> }; clock?: () => number }) {
  const clock = deps.clock ?? Date.now;
  let lastAt = -Infinity;
  // Every settings read on this instance notes the youth day, so another login's `me` on another day costs no query.
  // ponytail: a new instance that has read no settings yet reads them once here.
  let site: Site | undefined;
  const read = deps.settings.getSettings.bind(deps.settings);
  deps.settings.getSettings = async () => { const s = await read(); site = s.ministryConfig.structure; return s; };
  return async (role: string | undefined): Promise<void> => {
    const boss = role === 'admin' || role === 'oversight';
    const now = clock(), at = new Date(now);
    if (now - lastAt < 10 * 60_000 || (!boss && site && !youthDay(site, at))) return;
    const before = lastAt;
    lastAt = now;
    try {
      await withTimeout((async () => {
        if (!site) await deps.settings.getSettings();
        if (!boss && !youthDay(site!, at)) { lastAt = before; return; }
        if (await silentSince(deps.link, at, site!)) await deps.alerts.run(at, ['silent', 'health']);
      })(), 3_000);
    } catch {
      try { await deps.errorLog.record({ category: 'server', code: 'SILENT_CHECK_FAILED', route: 'auth/me', count: 1 }); } catch { /* me still answers */ }
    }
  };
}
