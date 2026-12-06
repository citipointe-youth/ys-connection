// L2 (design 2.3, 2.4): a roster flag turning DNC tells the student's connected leaders (push where allowed, feed always: T25);
// a lift tells admin as a count. Keys, ledger rows and logs hold ids and counts only; a name rides only in the payload / feed row.
import { isDnc } from '../core/link-contract';
import type { LinkRosterRow } from '../core/link-types';
import type { Connection } from '../core/entities/connection';
import type { IAlertSendRepository, INoticeRepository, IStudentRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import { feedNotice } from '../core/entities/notice';
import type { Actor } from '../core/entities/user';
import { can } from './access-control';
import type { HousekeepJob } from './sync.service';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import type { AlertItem, AlertKind } from './alert-run.service';

export interface DncDeps {
  link: Pick<ILinkRepository, 'roster'>;
  connections: { findByStudent(id: string): Promise<Connection[]> };
  students: Pick<IStudentRepository, 'findAll'>;
}
export interface DncItem { studentId: string; leaderId: string; key: string; firstName: string; grade: number | null }

const WINDOW_MS = 3 * 86_400_000;
export const DNC_TITLE = 'Do not contact';
const recent = (since: string | null | undefined, now: Date) => !!since && now.getTime() - Date.parse(since) <= WINDOW_MS;
const transitions = async (d: DncDeps, now: Date, dnc: boolean) =>
  (await d.link.roster()).filter((r: LinkRosterRow) => r.kind === 'student' && isDnc(r.consent) === dnc && recent(r.dncSince, now));

export function dncText(names: { firstName: string; grade: number | null }[]): string {
  const label = (n: { firstName: string; grade: number | null }) => (n.grade == null ? n.firstName : `${n.firstName} (Yr ${n.grade})`);
  const more = names.length > 3 ? ` and ${names.length - 3} more` : '';
  return `Do not contact: ${names.slice(0, 3).map(label).join(', ')}${more}. Please stop texting or calling.`;
}
export const liftText = (n: number) => `${n} student${n === 1 ? ' is' : 's are'} no longer marked Do not contact. Check each one.`;

/** One item per (matched student, connected leader); a name-key DNC (no studentId) sends nothing. */
export async function planDnc(d: DncDeps, now: Date): Promise<DncItem[]> {
  const rows = (await transitions(d, now, true)).filter((r) => r.studentId);
  if (!rows.length) return [];
  const byId = new Map((await d.students.findAll()).map((s) => [s.id, s]));
  const out: DncItem[] = [];
  for (const r of rows) {
    const s = byId.get(r.studentId!);
    if (!s) continue;
    for (const leaderId of new Set((await d.connections.findByStudent(s.id)).map((c) => c.leaderId)))
      out.push({ studentId: s.id, leaderId, key: `dnc:${s.id}:${r.dncSince}`, firstName: s.firstName.trim(), grade: s.grade });
  }
  return out;
}

/** The count of recent lifts; key = the newest dncSince (a new lift = a new key); ids = matched students only. */
export async function planDncLift(d: Pick<DncDeps, 'link'>, now: Date): Promise<{ n: number; key: string; ids: string[] } | null> {
  const rows = await transitions(d as DncDeps, now, false);
  if (!rows.length) return null;
  const newest = rows.map((r) => r.dncSince!).sort().at(-1)!;
  return { n: rows.length, key: `dnc_lift:${newest}`, ids: [...new Set(rows.flatMap((r) => (r.studentId ? [r.studentId] : [])))] };
}

/** Per leader: claims each (student) key itself, then one grouped push of the ones it won.
 *  ponytail: the per-student claims are taken before the run's budget check, so a run cut off at 40 s drops that leader's push (rare: few items). */
export function makeDncKind(deps: DncDeps & { claims: Pick<IAlertSendRepository, 'claim'> }): AlertKind {
  return {
    kind: 'dnc',
    async plan(ctx) {
      const leaders = new Set(ctx.subs.map((s) => s.leaderId!));
      if (!leaders.size) return { skipped: null, items: [] };
      const mine = new Map<string, DncItem[]>();
      for (const it of await planDnc(deps, ctx.now)) {
        if (!leaders.has(it.leaderId) || !(await deps.claims.claim('dnc', it.key, it.leaderId))) continue;
        mine.set(it.leaderId, [...(mine.get(it.leaderId) ?? []), it]);
      }
      const items: AlertItem[] = [...mine].map(([leaderId, xs]) => ({
        key: `${xs[0]!.key}+${xs.length}`, leaderId, subs: ctx.subs.filter((s) => s.leaderId === leaderId),
        payload: { title: DNC_TITLE, body: dncText(xs), tag: 'dnc', screen: 'dnc', ids: xs.map((x) => x.studentId).slice(0, 10) }, // L2-SPA T-2: the SPA's _navRoute takes 1-10 ids
      }));
      return { skipped: null, items };
    },
  };
}

export function makeDncLiftKind(deps: Pick<DncDeps, 'link'>): AlertKind {
  return {
    kind: 'dnc_lift',
    async plan(ctx) {
      const p = ctx.admins.length ? await planDncLift(deps, ctx.now) : null;
      if (!p) return { skipped: null, items: [] };
      return { skipped: null, items: [{ key: p.key, leaderId: '', once: true, subs: ctx.admins,
        payload: { title: DNC_TITLE, body: liftText(p.n), tag: 'dnc_lift', screen: 'dnclift', ids: p.ids.slice(0, 10) } }] }; // L2-SPA T-2: the lift list; _navRoute takes 1-10 ids
    },
  };
}

/** T25: the in-app feed, push or not, module on or off (design 2.3/2.4). The add is idempotent on (kind, recipient, key), so it runs
 *  on every trigger. Lift rows go to admin logins only (IA-68): active, notice:alerts + intake:admin, the same set as ctx.admins. */
export function makeDncFeedJob(deps: DncDeps & { users: Pick<IUserRepository, 'findAll'>; notices: Pick<INoticeRepository, 'add'> }): HousekeepJob {
  return {
    name: 'dncFeed',
    async run() {
      const now = new Date();
      for (const it of await planDnc(deps, now))
        await deps.notices.add(feedNotice({ kind: 'dnc', toLeaderId: it.leaderId, key: it.key, ref: it.studentId, title: DNC_TITLE, body: dncText([it]) }, now));
      const lift = await planDncLift(deps, now);
      if (!lift) return;
      const admins = (await deps.users.findAll()).filter((u) => u.status === 'active'
        && can(u as unknown as Actor, 'notice:alerts') && can(u as unknown as Actor, 'intake:admin'));
      for (const u of admins)
        await deps.notices.add(feedNotice({ kind: 'dnc_lift', toUserId: u.id, key: lift.key, ref: lift.ids, title: DNC_TITLE, body: liftText(lift.n) }, now));
    },
  };
}
