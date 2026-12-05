// L8 T23 (RB-?1 A, RB-X1): the church PC has gone quiet. When the newest console lastSeenAt is more than 6 h old, one push to
// the admins (ctx.admins only; oversight logins only trigger the check, T24), claimed once per silent spell (key = that
// lastSeenAt), so a run every day of the same spell sends nothing more. Counts and times only, never a name.
import type { AlertKind } from './alert-run.service';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';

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
