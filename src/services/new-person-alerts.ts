// L5 (G1, design 6.2): the three new person push kinds. They read the repository, not the service (no cycle).
// A body is first name + grade only. Never to admin or all-quad oversight (they get no newp push or feed row).
import type { INewPersonRepository } from '../repositories/interfaces/new-person.repository';
import type { IStudentRepository } from '../repositories/interfaces/entity-repositories';
import type { NewPerson } from '../core/entities/new-person';
import type { NoticeQuad } from '../core/entities/notice';
import type { AlertCtx, AlertItem, AlertKind } from './alert-run.service';
import type { Dnc } from './dnc';
import { cohortScoped, isQuadOversight } from './access-control';
import { addDays, brisbaneHHMM, brisbaneToday } from './link-rules';
import { NUDGE_FROM, NUDGE_TO, dncHoldsKey, isExpired, newPersonQuads } from './new-person-rules';
import type { LinkRosterRow } from '../core/link-types';

export interface NewPersonKindDeps {
  repo: INewPersonRepository;
  students: Pick<IStudentRepository, 'findById'>;
  /** A matched student who is Do Not Contact gets no name in a push (repo rule); the item is skipped. */
  dnc: Pick<Dnc, 'ids'>;
  /** The roster (dnc.roster in the container): an unmatched record whose name key a DNC row holds gets no name either. */
  roster(): Promise<Pick<LinkRosterRow, 'firstName' | 'lastName' | 'consent'>[]>;
}

const DAY_MS = 86_400_000;
/** The site's grade word (the run passes the whole structure; AlertCtx types only the scope part). */
const labelOf = (ctx: AlertCtx) => (ctx.structure as { gradeLabel?: string }).gradeLabel ?? 'Grade';

export function makeNewPersonKinds(d: NewPersonKindDeps): AlertKind[] {
  /** S3: the record's first name, else (matched) the student's; null = skip the item and do not claim it (the next run retries). */
  async function nameOf(rec: NewPerson, dncIds: () => Promise<Set<string>>): Promise<string | null> {
    if (rec.firstName) return dncHoldsKey(await roster(), rec.nameKey) ? null : rec.firstName;
    if (!rec.studentId || (await dncIds()).has(rec.studentId)) return null;
    return (await d.students.findById(rec.studentId))?.firstName || null;
  }
  const lazy = <T>(f: () => Promise<T>) => { let p: Promise<T> | null = null; return () => (p ??= f()); };
  const roster = () => d.roster(); // dnc.roster is cached 60 s

  const newp: AlertKind = {
    kind: 'newp',
    async plan(ctx) {
      const since = new Date(ctx.now.getTime() - DAY_MS).toISOString();
      const dncIds = lazy(() => d.dnc.ids());
      const items: AlertItem[] = [];
      for (const rec of await d.repo.findSince(since)) {
        if (isExpired(rec, ctx.now, ctx.tz)) continue;
        const name = await nameOf(rec, dncIds);
        if (!name) continue;
        const payload = { title: 'New person', body: `${name}, ${labelOf(ctx)} ${rec.grade}`, tag: `newp-${rec.id}`, screen: 'newp', id: rec.id };
        // A changed quad at Send gets its own key: the new quad is pushed once, the old one not again.
        for (const q of newPersonQuads(rec.grade, rec.gender, ctx.structure)) {
          items.push({ key: `${rec.id}:${q}`, leaderId: '', once: true, payload,
            subs: ctx.logins.filter((s) => cohortScoped(s.user) && s.user.quad === q) });
        }
      }
      return { skipped: null, items };
    },
  };

  const newpAssign: AlertKind = {
    kind: 'newp_assign',
    async plan(ctx) {
      const since = new Date(ctx.now.getTime() - DAY_MS).toISOString();
      const dncIds = lazy(() => d.dnc.ids());
      // ponytail: reads every record's leader rows (at most ~400 days of door sign-ups); a since-filter on leader rows if it grows.
      const recs = (await d.repo.findAll()).filter((r) => !isExpired(r, ctx.now, ctx.tz));
      const byId = new Map(recs.map((r) => [r.id, r]));
      const items: AlertItem[] = [];
      for (const row of await d.repo.leadersOf(recs.map((r) => r.id))) {
        if (row.how !== 'assign' || row.letGoAt !== null || row.createdAt < since) continue;
        const rec = byId.get(row.newPersonId)!;
        const name = await nameOf(rec, dncIds);
        if (!name) continue;
        items.push({ key: rec.id, leaderId: row.leaderId,
          subs: [...ctx.subs.filter((s) => s.leaderId === row.leaderId), ...ctx.juniorSubs.filter((s) => s.user.leaderId === row.leaderId)],
          payload: { title: 'New person for you', body: `${name}, ${labelOf(ctx)} ${rec.grade}`, tag: `newp-${rec.id}`, screen: 'newp', id: rec.id } });
      }
      return { skipped: null, items };
    },
  };

  const newpNudge: AlertKind = {
    kind: 'newp_nudge',
    async plan(ctx) {
      const hhmm = brisbaneHHMM(ctx.now.toISOString(), ctx.tz);
      if (hhmm < NUDGE_FROM || hhmm > NUDGE_TO) return { skipped: 'window', items: [] };
      const today = brisbaneToday(ctx.now, ctx.tz), night = addDays(today, -1);
      const n = new Map<NoticeQuad, number>();
      for (const r of await d.repo.findSince(new Date(ctx.now.getTime() - 3 * DAY_MS).toISOString())) {
        if (!r.nudgedAt || brisbaneToday(new Date(r.nudgedAt), ctx.tz) !== today) continue;
        for (const q of newPersonQuads(r.grade, r.gender, ctx.structure)) n.set(q, (n.get(q) ?? 0) + 1);
      }
      const items: AlertItem[] = [...n].map(([q, c]) => ({ key: `${q}:${night}`, leaderId: '', once: true,
        subs: ctx.logins.filter((s) => isQuadOversight(s.user) && s.user.quad === q),
        payload: { title: 'New people', body: c === 1 ? '1 was not connected last night.' : `${c} were not connected last night.`, tag: 'newp-nudge', screen: 'newp' } }));
      return { skipped: null, items };
    },
  };

  return [newp, newpAssign, newpNudge];
}
