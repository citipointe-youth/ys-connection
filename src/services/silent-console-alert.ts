// L8 T23 (RB-?1 A, RB-X1): the church PC has gone quiet. When the newest console lastSeenAt is more than 6 h old, one push to
// the admins (ctx.admins only; oversight logins only trigger the check, T24), claimed once per silent spell (key = that
// lastSeenAt), so a run every day of the same spell sends nothing more. Counts and times only, never a name.
import type { AlertKind } from './alert-run.service';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import { withTimeout } from '../utils/timeout';

export const SILENT_MS = 6 * 3_600_000;

/** The newest lastSeenAt when it is more than 6 h before now, else null (also the T24 pre-check). */
export async function silentSince(link: Pick<ILinkRepository, 'listConsoles'>, now: Date): Promise<string | null> {
  const times = (await link.listConsoles()).map((c) => Date.parse(c.lastSeenAt)).filter((t) => !Number.isNaN(t));
  if (!times.length) return null;
  const last = Math.max(...times);
  return now.getTime() - last > SILENT_MS ? new Date(last).toISOString() : null;
}

export function makeSilentKind(deps: { link: Pick<ILinkRepository, 'listConsoles'> }): AlertKind {
  return {
    kind: 'silent',
    async plan(ctx) {
      // ponytail: claims prune after 30 days, so a console silent for 30+ days is pushed again monthly; fine.
      const since = await silentSince(deps.link, ctx.now);
      if (!since || !ctx.admins.length) return { skipped: null, items: [] };
      const when = new Intl.DateTimeFormat('en-AU', { timeZone: ctx.tz, weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
        .format(new Date(since)).replace(',', '').replace(/\s?(am|pm)$/i, (m) => ` ${m.trim().toLowerCase()}`);
      return { skipped: null, items: [{ key: since, leaderId: '', once: true, subs: ctx.admins,
        payload: { title: 'The church PC is off', body: `It hasn’t been in touch since ${when}. Check-ins, reminders and syncs are waiting.`, tag: 'silent' } }] };
    },
  };
}

/** L8 T24: GET /auth/me by an admin or oversight login. At most once per 10 min per instance; the cheap pre-check first, then
 *  the silent run inside 3 s (with health: a PC that is off can't ask for its own late-backup push). Errors are swallowed and recorded by count only: `me` always answers. */
export function makeSilentCheck(deps: { link: Pick<ILinkRepository, 'listConsoles'>; alerts: { run(now: Date, which: ['silent', 'health']): Promise<unknown> };
  errorLog: { record(r: { category: 'server'; code: string; route: string; count: number }): Promise<void> }; clock?: () => number }) {
  const clock = deps.clock ?? Date.now;
  let lastAt = -Infinity;
  return async (role: string | undefined): Promise<void> => {
    if (role !== 'admin' && role !== 'oversight') return;
    const now = clock();
    if (now - lastAt < 10 * 60_000) return;
    lastAt = now;
    try {
      await withTimeout((async () => { if (await silentSince(deps.link, new Date(now))) await deps.alerts.run(new Date(now), ['silent', 'health']); })(), 3_000);
    } catch {
      try { await deps.errorLog.record({ category: 'server', code: 'SILENT_CHECK_FAILED', route: 'auth/me', count: 1 }); } catch { /* me still answers */ }
    }
  };
}
