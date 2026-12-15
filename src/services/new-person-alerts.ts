// L5 (G1, design 6.2): the new person push kinds. They read the repository, not the service (no cycle).
// A body is first name + grade only. Never to admin or all-quad oversight (they get no newp push or feed row).
import type { INewPersonRepository } from '../repositories/interfaces/new-person.repository';
import type { ISettingsRepository, IStudentRepository } from '../repositories/interfaces/entity-repositories';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import type { NewPerson } from '../core/entities/new-person';
import type { NoticeQuad } from '../core/entities/notice';
import type { AlertCtx, AlertItem, AlertKind } from './alert-run.service';
import type { Dnc } from './dnc';
import { cohortScoped, isQuadOversight } from './access-control';
import { addDays, brisbaneHHMM, brisbaneToday, flowRowDnc, isConsentStep, serviceDay, weekdayOf } from './link-rules';
import { FOLLOW_TO, NAME_KEEP_DAYS, NUDGE_FROM, NUDGE_TO, isExpired, newPeopleRow, newestPicks, newPersonBody, newPersonQuads, shownNewPersonName, type NameReads } from './new-person-rules';
import type { LinkRosterRow } from '../core/link-types';

export interface NewPersonKindDeps {
  repo: INewPersonRepository;
  students: Pick<IStudentRepository, 'findById'>;
  /** A matched student who is Do Not Contact gets no name in a push (repo rule); the item is skipped. */
  dnc: Pick<Dnc, 'ids'>;
  /** The roster (dnc.roster in the container): an unmatched record whose name key a DNC row holds gets no name either. */
  roster(): Promise<LinkRosterRow[]>;
  link: Pick<ILinkRepository, 'flows' | 'flowAssignments'>;
  settings: Pick<ISettingsRepository, 'getSettings'>;
}

const DAY_MS = 86_400_000;

export function makeNewPersonKinds(d: NewPersonKindDeps): AlertKind[] {
  const reads: NameReads = { roster: () => d.roster(), dncIds: () => d.dnc.ids(), studentFirstName: async (id) => (await d.students.findById(id))?.firstName };
  /** S3: shownNewPersonName (one rule with the feed); null = skip the item and do not claim it (the next run retries).
   *  dnc.ids and dnc.roster are cached 60 s. */
  const nameOf = (rec: NewPerson) => shownNewPersonName(rec, reads);
  const bodyOf = (name: string, ctx: AlertCtx, grade: number) => newPersonBody(name, ctx.structure.gradeLabel, grade);

  const newp: AlertKind = {
    kind: 'newp',
    async plan(ctx) {
      const since = new Date(ctx.now.getTime() - DAY_MS).toISOString();
      const items: AlertItem[] = [];
      for (const rec of await d.repo.findSince(since)) {
        if (isExpired(rec, ctx.now, ctx.tz)) continue;
        const name = await nameOf(rec);
        if (name === null) continue;
        const payload = { title: 'New person', body: bodyOf(name, ctx, rec.grade), tag: `newp-${rec.id}`, screen: 'newp', id: rec.id };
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
      // ponytail: reads every record's leader rows (at most ~400 days of door sign-ups); a since-filter on leader rows if it grows.
      const recs = (await d.repo.findAll()).filter((r) => !isExpired(r, ctx.now, ctx.tz));
      const byId = new Map(recs.map((r) => [r.id, r]));
      const items: AlertItem[] = [];
      for (const row of await d.repo.leadersOf(recs.map((r) => r.id))) {
        if (row.how !== 'assign' || row.letGoAt !== null || row.createdAt < since) continue;
        const rec = byId.get(row.newPersonId)!;
        const name = await nameOf(rec);
        if (name === null) continue;
        items.push({ key: rec.id, leaderId: row.leaderId,
          subs: [...ctx.subs.filter((s) => s.leaderId === row.leaderId), ...ctx.juniorSubs.filter((s) => s.user.leaderId === row.leaderId)],
          payload: { title: 'New person for you', body: bodyOf(name, ctx, rec.grade), tag: `newp-${rec.id}`, screen: 'newp', id: rec.id } });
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

  // End of night: the picked person is past the consent step. Once per person, from the next service day's consent cut-off, to
  // whoever has them in Flows now. Records over 30 days old are left out: prompt_sends is pruned at 30 days.
  const newpFollow: AlertKind = {
    kind: 'newp_follow',
    async plan(ctx) {
      const mc = (await d.settings.getSettings()).ministryConfig, { structure } = mc;
      const hhmm = brisbaneHHMM(ctx.now.toISOString(), ctx.tz), today = brisbaneToday(ctx.now, ctx.tz);
      if (hhmm < structure.consentCutoff || hhmm >= FOLLOW_TO) return { skipped: 'window', items: [] };
      const due = (r: NewPerson) => { const came = serviceDay(new Date(r.createdAt), ctx.tz);
        return today >= addDays(came, (structure.serviceDayOfWeek - weekdayOf(came) + 7) % 7 || 7); };
      const recs = new Map((await d.repo.findSince(new Date(ctx.now.getTime() - NAME_KEEP_DAYS * DAY_MS).toISOString())).filter(due).map((r) => [r.id, r]));
      const picks = [...newestPicks(await d.repo.leadersOf([...recs.keys()])).values()].filter((p) => p.flowAt);
      if (!picks.length) return { skipped: null, items: [] };
      const [flows, assigned, roster, dncIds] = await Promise.all([d.link.flows(), d.link.flowAssignments(), d.roster(), d.dnc.ids()]);
      const byPerson = new Map(roster.map((r) => [r.personId, r]));
      const items: AlertItem[] = [];
      for (const p of picks) {
        const rec = recs.get(p.newPersonId)!, row = newPeopleRow(flows, rec.personId, today, mc);
        // the carry-over's gate again: either can change between the carry and this run
        if (!row || isConsentStep(row, row.flowName) || flowRowDnc(row, byPerson, dncIds)) continue;
        const leaderId = assigned.find((a) => a.flowId === row.flowId && a.personId === row.personId)?.leaderId;
        const name = leaderId ? await nameOf(rec) : null;
        if (!leaderId || name === null) continue;
        items.push({ key: row.personId!, leaderId, once: true, // the person, not the record: a form entered twice is one push
          subs: [...ctx.subs.filter((s) => s.leaderId === leaderId), ...ctx.juniorSubs.filter((s) => s.user.leaderId === leaderId)],
          payload: { title: 'New person to follow up', body: bodyOf(name, ctx, rec.grade), tag: `newpf-${rec.id}`, screen: 'home' } });
      }
      return { skipped: null, items };
    },
  };

  return [newp, newpAssign, newpNudge, newpFollow];
}
