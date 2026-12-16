// L5 (G1): the new person record's lifecycle (L5-design 5). Feed rows are written whatever the Notices module says (decided 8).
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Actor } from '../core/entities/user';
import { FLOW_OVERRIDDEN, PAIR_KEPT, type NewPerson, type NewPersonLeader } from '../core/entities/new-person';
import type { NoticeQuad } from '../core/entities/notice';
import type { Leader } from '../core/entities/leader';
import { NOTICE_QUADS, feedNotice } from '../core/entities/notice';
import { BadRequestError, ConflictError, ForbiddenError, ModuleDisabledError, NotFoundError, TooManyRequestsError } from '../core/errors/app-error';
import { gradeRange } from '../core/ministry-config';
import { typedName } from '../core/validation/text';
import type { INewPersonRepository } from '../repositories/interfaces/new-person.repository';
import type { IConnectionRepository, ILeaderRepository, INoticeRepository, IServiceAttendanceRepository, IServiceSessionRepository, ISettingsRepository, IStudentRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import { isDnc } from '../core/link-contract';
import type { RateLimiter } from '../utils/rate-limiter';
import type { AlertKindName, AlertRun } from './alert-run.service';
import type { ErrorLogService } from './error-log.service';
import type { Dnc } from './dnc';
import { UUID_RE } from './new-youth.service';
import { addDays, brisbaneHHMM, brisbaneToday, flowRowDnc, genderFits, isConsentStep, matchFold, serviceDay } from './link-rules';
import { quadLabelFor } from '../core/types/enums';
import { assertCan, can, canUseNewYouth, cohortScoped, leaderInScope, quadOversightLogins, seesAll, type StructureScope } from './access-control';
import { NAME_KEEP_DAYS, NEWP_PUSH_WAIT_MS, NUDGE_FROM, NUDGE_TO, RECORD_KEEP_DAYS, STATS_PEOPLE_MAX, UNMATCHED_CANDIDATES_MAX, assignable, inTermOf, quadStats, termStart, canSeeNewPerson, listDay, newPeopleRow, isExpired, nameKeyHash, newPersonQuads, longGender, dncHolds, fromEarlierVisit, isLive, newestPicks, planMatches, shownNewPersonName, newPersonBody, type NameReads, type MatchStep, type NewPeopleStats, type NewPeopleSummary, type NewPersonCard, type NightRow, type QuadStats, type RosterName, type UnmatchedRow } from './new-person-rules';

/** What new-youth.service hands over after a Send (5.1). */
export interface NewPersonSent { id: string; firstName: string; lastName: string; grade: number; gender: 'm' | 'f' | null; by: string }

export interface NewPersonDeps {
  repo: INewPersonRepository;
  settings: ISettingsRepository;
  leaders: ILeaderRepository;
  connections: IConnectionRepository;
  students: Pick<IStudentRepository, 'findById' | 'findAllWithGraduated'>;
  link: Pick<ILinkRepository, 'roster' | 'flows' | 'flowAssignments' | 'setFlowAssign'>;
  users: Pick<IUserRepository, 'findAll' | 'findById'>;
  /** roster = dnc.roster in the container (cached 60 s). */
  dnc: Pick<Dnc, 'contact' | 'forActor' | 'ids'> & { roster(): Promise<RosterName[]> };
  serviceSessions: Pick<IServiceSessionRepository, 'findValid'>;
  serviceAttendance: Pick<IServiceAttendanceRepository, 'lastAttended'>;
  notices: Pick<INoticeRepository, 'add' | 'updateByRef' | 'deleteByRef'>;
  alerts: Pick<AlertRun, 'run'>;
  errorLog: Pick<ErrorLogService, 'record'>;
  /** The early route's own budget (never the Send's). */
  limiter: RateLimiter;
  now?: () => Date;
}

export interface NewPersonService {
  onSent(input: NewPersonSent): Promise<void>;
  early(actor: Actor, body: unknown): Promise<{ id: string }>;
  discard(actor: Actor, id: string): Promise<void>;
  /** The newp-expire job: every early record past midnight site time. Returns the count. */
  expireEarly(now: Date): Promise<number>;
  /** 5.3: a quad login or quad oversight of one of the record's quads; leaderId = the device's "I am" leader, in scope. */
  accept(actor: Actor, id: string, body: unknown): Promise<NewPersonCard>;
  /** 5.4: same who; the leader's row must be live. Removes only a connection the hand-over made. */
  letGo(actor: Actor, id: string, body: unknown): Promise<NewPersonCard>;
  /** T12: the accepter moves their own hand-over to another in-scope leader of the quad ({ fromLeaderId, leaderId }): one call, no
   *  second connection, the new leader gets a feed row + push. Same who as accept / let go. */
  reassign(actor: Actor, id: string, body: unknown): Promise<NewPersonCard>;
  /** End of night: { leaderId: uuid | null } from any login of the quad replaces the follow-up leader, with no feed row and no push.
   *  Leader claims, 5.5: admin, all-quad oversight, or oversight of one of the record's quads; the leader must be assignable. */
  assign(actor: Actor, id: string, body: unknown): Promise<NewPersonCard>;
  /** 5.6: match pending records to roster people and students; reads only when something is pending. Never throws (NEWP_MATCH_FAILED). */
  rematch(): Promise<void>;
  /** End of night: hands each pick to the person's flow row once they are past the consent step (once only), and connects the
   *  student after a second service (a returning person at once). Runs after every push, after a pick and in the sweep, and is the
   *  one place that repairs picks: a second live one is dropped, a lost flow row is assigned again. Never throws (NEWP_PICK_FAILED). */
  settlePicks(): Promise<void>;
  /** End of night: new people's student ids with no service since their first night: not yet in Health or Connection. */
  firstVisitIds(): Promise<Set<string>>;
  /** 7.2: the admin links a record to a roster person (link:admin); then the student step as 5.6. */
  link(actor: Actor, id: string, body: unknown): Promise<NewPersonCard>;
  /** newp-close: sent, unmatched, sent over 30 days ago: first name and name key go. Returns the count. */
  closeUnmatched(now: Date): Promise<number>;
  /** newp-purge: records over 400 days old go, except a matched new person whose student still reads waiting (5.9). */
  purgeOld(now: Date): Promise<number>;
  /** newp-nudge (5.10): 08:00-11:59 site time, last night's sent records nobody took: one feed row per quad oversight login. */
  nudgeData(now: Date): Promise<number>;
  /** 7.1-7.2: the hero card counts (one quad, four, or none) and tonight's count + the first names this login may see or made. */
  summary(actor: Actor): Promise<NewPeopleSummary>;
  /** 7.2: one record; a junior leader reads only a record its own leader holds a live row on. */
  card(actor: Actor, id: string): Promise<NewPersonCard>;
  /** 8.1: the stats popup: per quad the counts and the current term's sent records (max 100), with their flow steps. */
  stats(actor: Actor): Promise<NewPeopleStats>;
  /** 7.2: link:admin only; sent records with no student and a name still held, with roster candidates. */
  unmatched(actor: Actor): Promise<{ rows: UnmatchedRow[] }>;
}

const EarlySchema = z.object({
  requestId: z.string().uuid(),
  firstName: typedName(50),
  grade: z.number().int(),
  gender: z.enum(['m', 'f']),
});
const LeaderBody = z.object({ leaderId: z.string().min(1).max(64) });
const PickBody = z.object({ leaderId: z.string().min(1).max(64).nullable() });
const ReassignBody = z.object({ fromLeaderId: z.string().min(1).max(64), leaderId: z.string().min(1).max(64) });
const LinkBody = z.object({ personId: z.string().uuid() });
const EARLY_LABELS: Record<string, string> = { requestId: 'details', firstName: 'first name', grade: 'grade', gender: 'gender' };

export function makeNewPersonService(d: NewPersonDeps): NewPersonService {
  const clock = d.now ?? (() => new Date());
  const config = async () => (await d.settings.getSettings()).ministryConfig;
  const isNight = async () => (await config()).modules.newPersonFollowUp === 'night';
  const claimsOnly = async () => { if (await isNight()) throw new ConflictError('Pick who follows up from Home.'); };
  const nameReads: NameReads = { roster: () => d.dnc.roster(), dncIds: () => d.dnc.ids(), studentFirstName: async (id) => (await d.students.findById(id))?.firstName };
  /** A feed body: first name + grade, or the grade alone when no name may be shown (shownNewPersonName, shared with the push). */
  const who = async (rec: NewPerson, label: string) => newPersonBody(await shownNewPersonName(rec, nameReads), label, rec.grade);
  /** IA-116: an unmatched record whose person or name key a DNC roster row holds (the sticky inactive row too) shows no name anywhere. */
  const namesakeHeld = async (rec: NewPerson) => !rec.studentId && dncHolds(await d.dnc.roster(), rec);
  /** H2: a feed row follows the record (a later DNC match drops the name). */
  async function refreshFeed(rec: NewPerson) {
    const body = await who(rec, (await config()).structure.gradeLabel);
    await d.notices.updateByRef(rec.id, ['newp'], { title: 'New person', body });
    await d.notices.updateByRef(rec.id, ['newp_assign'], { title: 'New person for you', body });
  }

  /** F-13: start the push run and wait at most NEWP_PUSH_WAIT_MS; the 15-min trigger sends what this misses. */
  async function push(now: Date, kind: AlertKindName) {
    let t: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([d.alerts.run(now, [kind]).catch(() => undefined), new Promise((r) => { t = setTimeout(r, NEWP_PUSH_WAIT_MS); })]);
    clearTimeout(t);
  }

  /** 6.1: at most one newp row per record; a changed grade, gender or first name updates it in place. */
  async function notify(rec: NewPerson, now: Date) {
    const { structure } = await config();
    const quads = newPersonQuads(rec.grade, rec.gender, structure);
    if (!quads.length) return;
    const title = 'New person', body = await who(rec, structure.gradeLabel);
    if (!(await d.notices.add(feedNotice({ kind: 'newp', key: rec.id, ref: rec.id, recipients: quads, title, body }, now)))) {
      await d.notices.updateByRef(rec.id, ['newp'], { title, body, recipients: quads });
    }
    await d.notices.updateByRef(rec.id, ['newp_assign'], { title: 'New person for you', body });
    await push(now, 'newp');
  }

  /** 5.8: delete the record while still unsent (M2: a Send that landed meanwhile keeps it), drop its feed rows, tell each
   *  leader with a live row. Returns false when the record was sent or gone. */
  async function unfinish(rec: NewPerson, now: Date) {
    const { structure } = await config();
    const live = (await d.repo.leadersOf([rec.id])).filter(isLive);
    if (!(await d.repo.removeEarly(rec.id))) return false;
    await d.notices.deleteByRef(rec.id, ['newp', 'newp_assign']);
    for (const r of live) {
      if (r.how === 'pick') continue; // End of night asks the leader for nothing
      await d.notices.add(feedNotice({ kind: 'newp_unfinished', toLeaderId: r.leaderId, key: rec.id, ref: rec.id,
        title: 'Form not finished', body: `${await who(rec, structure.gradeLabel)}: check with the host.` }, now)).catch(() => false);
    }
    return true;
  }

  const fresh = (id: string, now: Date, o: Partial<NewPerson>): NewPerson => ({ id, firstName: null, lastName: null, grade: 0, gender: null, nameKey: null,
    createdBy: '', createdAt: now.toISOString(), sentAt: null, personId: null, studentId: null, matchedAt: null, returning: false, nudgedAt: null, ...o });

  /** A record this login may see and write (New person on, not expired); unknown, expired and unseen all answer the same 404. */
  async function load(actor: Actor, id: string, juniorRead = false) {
    const now = clock(), mc = await config(), structure = mc.structure as StructureScope;
    const on = canUseNewYouth(actor, mc.modules.newYouthForms);
    if (!on && !(juniorRead && actor.role === 'leader')) throw new ModuleDisabledError('New person');
    if (!UUID_RE.test(id)) throw new NotFoundError(); // a non-uuid :id never reaches Postgres (22P02 = 500)
    const rec = await d.repo.findById(id);
    if (!rec || isExpired(rec, now, mc.structure.timeZone)) throw new NotFoundError();
    const rows = await d.repo.leadersOf([id]);
    const quads = newPersonQuads(rec.grade, rec.gender, structure);
    const mine = actor.leaderId ? liveRow(rows, actor.leaderId) : undefined;
    const myLive = !!mine;
    // 7.1: a junior leader with its own live assign (or pick) row reads the card whatever the module says
    const juniorOk = juniorRead && actor.role === 'leader' && !!mine && mine.how !== 'accept';
    if (!(on || juniorOk) || !canSeeNewPerson(actor, quads, myLive)) throw new NotFoundError();
    return { rec, rows, quads, now, structure };
  }
  async function leaderOf(body: unknown): Promise<Leader | null> {
    const p = LeaderBody.safeParse(body);
    if (!p.success) throw new BadRequestError('Check the leader');
    return d.leaders.findById(p.data.leaderId);
  }
  /** `pre` (stats, up to 400 cards): the leader rows and leader names already read, so no read per card. */
  async function cardOf(rec: NewPerson, quads: NoticeQuad[], pre?: { rows: NewPersonLeader[]; names: Map<string, string> }): Promise<NewPersonCard> {
    const live = (pre ? pre.rows.filter((r) => r.newPersonId === rec.id) : await d.repo.leadersOf([rec.id])).filter(isLive)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const nameOf = async (id: string) => (pre ? pre.names.get(id) : (await d.leaders.findById(id))?.fullName) ?? '';
    const onWay = await Promise.all(live.map(async (r) => ({ leaderId: r.leaderId, name: await nameOf(r.leaderId), how: r.how })));
    const held = await namesakeHeld(rec); // IA-116: no name, and the card says DNC
    const firstName = held ? '' : await firstNameOf(rec);
    return { id: rec.id, firstName, grade: rec.grade, quads, state: rec.studentId ? 'matched' : rec.sentAt ? 'sent' : 'early',
      returning: rec.returning, createdAt: rec.createdAt, onWay, ...(held ? { dnc: true } : {}) };
  }
  /** L4: every card answer carries the DNC mark (the SPA repaints from accept / let go / assign too). */
  const markedCard = async (actor: Actor, rec: NewPerson, quads: NoticeQuad[]) => (await marked(actor))(await cardOf(rec, quads), rec.studentId);
  /** 5.3/5.4 who: a quad login or quad oversight whose quad is one of the record's (the logins that got the notice). */
  function assertDoorLogin(actor: Actor, quads: NoticeQuad[]) {
    if (!cohortScoped(actor) || !can(actor, 'connection:write') || !quads.includes(actor.quad as NoticeQuad)) throw new ForbiddenError('Only the quad logins can do this');
  }
  const liveRow = (rows: NewPersonLeader[], leaderId: string) => rows.find((r) => r.leaderId === leaderId && isLive(r));
  /** The record's first name, or the student's once matched. */
  async function firstNameOf(rec: NewPerson): Promise<string> {
    return rec.studentId ? (await d.students.findById(rec.studentId))?.firstName ?? '' : rec.firstName ?? '';
  }
  /** Repo rule: a student-shaped answer goes through dnc.forActor (adds dnc / contact, strips phones; L5 shapes hold none). */
  async function marked(actor: Actor) {
    const m = await d.dnc.forActor(actor);
    return <T extends object>(o: T, studentId: string | null) => (studentId ? m(o, studentId) : o);
  }
  async function termNow() {
    const [s, sessions] = await Promise.all([d.settings.getSettings(), d.serviceSessions.findValid()]);
    return termStart(sessions.map((x) => x.sessionDate.slice(0, 10)), s.termGapDays, s.ministryConfig.structure.serviceDayOfWeek);
  }
  /** 7.2: one QuadStats for a quad login or quad oversight, four for admin and all-quad oversight, none otherwise. */
  async function statsFor(actor: Actor, recs: NewPerson[], rows: NewPersonLeader[], now: Date): Promise<QuadStats[]> {
    const quads = seesAll(actor) ? [...NOTICE_QUADS] : cohortScoped(actor) && actor.quad ? [actor.quad as NoticeQuad] : [];
    if (!quads.length) return [];
    const [s, sessions] = await Promise.all([d.settings.getSettings(), d.serviceSessions.findValid()]);
    const st = s.ministryConfig.structure;
    const got = quadStats(recs, rows, now, st.timeZone, sessions.map((x) => x.sessionDate.slice(0, 10)), s.termGapDays, st.serviceDayOfWeek, st);
    return quads.map((q) => got.find((x) => x.quad === q) ?? { quad: q, label: quadLabelFor(q), lastWeek: 0, term: 0, returning: 0, notConnected: 0 });
  }

  /** 5.7: a connection per live row not yet handed over; a pair that already exists is left alone (connectedAt stays null).
   *  Connections are written before the record is patched as matched, so a crash re-runs it. H3: the record's grade or gender
   *  may differ from the student's (a corrected Send, the admin's link), so each leader must fit the student's quad, as
   *  connection.assign asks; a row that does not is let go. A student with no grade is taken on the record's quads.
   *  A pick connects only from settlePicks (`picks`), once: a pair that was already there closes it (PAIR_KEPT), so a pair
   *  removed by hand stays removed. */
  async function handOver(studentId: string, rows: NewPersonLeader[], now: Date, picks = false) {
    const st = await d.students.findById(studentId), structure = (await config()).structure as StructureScope;
    const quads = st?.grade != null ? newPersonQuads(st.grade, st.gender === 'female' || st.gender === 'male' ? st.gender : null, structure) : null;
    for (const r of rows) {
      if (r.letGoAt !== null || r.connectedAt !== null) continue;
      if (quads) {
        const l = await d.leaders.findById(r.leaderId);
        if (!l || !assignable(l, quads, structure)) { await d.repo.patchLeader(r.newPersonId, r.leaderId, { letGoAt: now.toISOString() }); continue; }
      }
      if (r.how === 'pick' && (!picks || !(await stillLive(r)))) continue;
      if (await d.connections.findByStudentAndLeader(studentId, r.leaderId)) {
        if (r.how === 'pick') await d.repo.patchLeader(r.newPersonId, r.leaderId, { connectedAt: PAIR_KEPT });
        continue;
      }
      await d.connections.save({ id: randomUUID(), studentId, leaderId: r.leaderId, assignedByRole: r.byRole, createdAt: now.toISOString() });
      await d.repo.patchLeader(r.newPersonId, r.leaderId, { connectedAt: now.toISOString() });
    }
  }
  /** Applies match steps: the person id, then for a student step the hand-over and the matched patch (name and key go).
   *  After the patch the rows are read again: an accept that landed mid-run is handed over, and a let go that landed mid-run
   *  loses the pair the first pass made. One failing step records NEWP_MATCH_FAILED and the rest carry on. */
  async function applySteps(steps: MatchStep[], now: Date) {
    for (const st of steps) {
      try {
        if (st.personId) await d.repo.patch(st.id, { personId: st.personId });
        if (!st.studentId) continue;
        await handOver(st.studentId, await d.repo.leadersOf([st.id]), now);
        await d.repo.patch(st.id, { studentId: st.studentId, matchedAt: now.toISOString(), returning: !!st.returning, firstName: null, lastName: null, nameKey: null });
        const rows = await d.repo.leadersOf([st.id]);
        await handOver(st.studentId, rows, now);
        for (const r of rows) if (r.letGoAt !== null && r.connectedAt !== null && r.connectedAt !== PAIR_KEPT) await d.connections.deleteByStudentAndLeader(st.studentId, r.leaderId);
        const after = await d.repo.findById(st.id);
        if (after) await refreshFeed(after);
      } catch {
        await d.errorLog.record({ category: 'server', code: 'NEWP_MATCH_FAILED', route: 'new-people', count: 1 }).catch(() => {});
      }
    }
  }
  async function rematch() {
    try {
      const pending = await d.repo.findPending();
      if (!pending.length) return;
      const [roster, students] = await Promise.all([d.link.roster(), d.students.findAllWithGraduated()]);
      // review-L5 I-2: only an unmatched record holds its person; a matched one's person may come back (returning)
      const taken = new Set((await d.repo.findAll()).flatMap((r) => (r.personId && !r.studentId ? [r.personId] : [])));
      await applySteps(planMatches(pending, roster, students, taken, (await config()).structure), clock());
    } catch {
      await d.errorLog.record({ category: 'server', code: 'NEWP_MATCH_FAILED', route: 'new-people', count: 1 }).catch(() => {});
    }
  }

  /** New people with a student and a service after their first night (a returning person always counts). */
  async function secondVisit(recs: NewPerson[], tz: string): Promise<Set<string>> {
    const ids = recs.flatMap((r) => (r.studentId && !r.returning ? [r.studentId] : []));
    const last = ids.length ? await d.serviceAttendance.lastAttended(ids) : new Map<string, string>();
    return new Set(recs.filter((r) => r.studentId && (r.returning || (last.get(r.studentId) ?? '') > serviceDay(new Date(r.createdAt), tz))).map((r) => r.id));
  }
  /** Read again just before a write: a re-pick may have landed since the rows were read. */
  const stillLive = async (p: NewPersonLeader) => !!liveRow(await d.repo.leadersOf([p.newPersonId]), p.leaderId);
  const pickFailed = () => d.errorLog.record({ category: 'server', code: 'NEWP_PICK_FAILED', route: 'new-people', count: 1 }).catch(() => {});
  /** One failing pick never stops the others. */
  async function eachPick(picks: NewPersonLeader[], fn: (p: NewPersonLeader) => Promise<void>) {
    for (const p of picks) try { await fn(p); } catch { await pickFailed(); }
  }
  /** The pick goes to the flow row once: a newer assignment made in Flows stays, a DNC person never gets one. A push without the
   *  person deletes the assignment, so their pick is opened again (30 days at most: a later visit is not this pick's), unless
   *  somebody had cleared the assignee by hand (FLOW_OVERRIDDEN, EN-21). Until it connects, the pick follows the flow: a hand
   *  change moves it to the new leader (ruling 16 Dec 2026). `newest` is updated with the move. */
  async function carry(newest: Map<string, NewPersonLeader>, recs: Map<string, NewPerson>, now: Date) {
    const cut = new Date(now.getTime() - NAME_KEEP_DAYS * 86_400_000).toISOString();
    const todo = [...newest.values()].filter((p) => (!p.flowAt || p.createdAt >= cut || p.connectedAt === null) && recs.get(p.newPersonId)?.personId);
    if (!todo.length) return;
    const assigned = await d.link.flowAssignments(); // before the flows: a push between the two reads must not look like a hand change
    const [mc, flows, roster, dncIds] = await Promise.all([config(), d.link.flows(), d.link.roster(), d.dnc.ids()]);
    const today = brisbaneToday(now, mc.structure.timeZone), byPerson = new Map(roster.map((r) => [r.personId, r]));
    await eachPick(todo, async (p) => {
      const rec = recs.get(p.newPersonId)!, row = newPeopleRow(flows, rec.personId, today, mc);
      const none = !row || fromEarlierVisit(row, serviceDay(new Date(rec.createdAt), mc.structure.timeZone));
      const cur = assigned.find((a) => a.flowId === row?.flowId && a.personId === rec.personId);
      const quads = newPersonQuads(row?.grade ?? rec.grade, row?.gender ?? rec.gender, mc.structure);
      /** True = the pick is the new leader's now. False = it cannot move (already connected, or they do not fit the person). */
      const follow = async (leaderId: string): Promise<boolean> => {
        const to = await d.leaders.findById(leaderId), rows = await d.repo.leadersOf([p.newPersonId]);
        if (liveRow(rows, p.leaderId)?.connectedAt !== null || !to || !assignable(to, quads, mc.structure)) return false;
        await saveRow({ ...p, leaderId, createdAt: now.toISOString() }, liveRow(rows, leaderId));
        await d.repo.patchLeader(p.newPersonId, leaderId, { flowAt: now.toISOString() });
        await d.repo.patchLeader(p.newPersonId, p.leaderId, { letGoAt: now.toISOString() }); // last: cut short, the newest pick still wins
        const next = liveRow(await d.repo.leadersOf([p.newPersonId]), leaderId);
        if (next) newest.set(p.newPersonId, next);
        return true;
      };
      const moved = !none && cur && cur.leaderId !== p.leaderId && (p.flowAt || cur.assignedAt >= p.createdAt);
      if (moved && (await follow(cur.leaderId))) return;
      if (p.flowAt) {
        if (p.flowAt !== FLOW_OVERRIDDEN && (none || cur?.leaderId !== p.leaderId) && !(none && p.createdAt < cut)) {
          await d.repo.patchLeader(p.newPersonId, p.leaderId, { flowAt: none ? null : FLOW_OVERRIDDEN });
        }
        return;
      }
      if (none || isConsentStep(row, row.flowName) || flowRowDnc(row, byPerson, dncIds)) return;
      const leader = await d.leaders.findById(p.leaderId);
      if (!leader || !assignable(leader, quads, mc.structure) || !(await stillLive(p))) return;
      const newer = (await d.link.flowAssignments()).find((a) => a.flowId === row.flowId && a.personId === rec.personId && a.assignedAt >= p.createdAt); // read again: a hand choice made meanwhile wins
      if (newer && newer.leaderId !== p.leaderId && (await follow(newer.leaderId))) return;
      if (!newer) await d.link.setFlowAssign({ flowId: row.flowId, personId: rec.personId!, leaderId: p.leaderId,
        assignedBy: (await d.users.findById(p.byUser))?.email ?? p.byUser }); // the username, as assignFlow
      await d.repo.patchLeader(p.newPersonId, p.leaderId, { flowAt: newer && newer.leaderId !== p.leaderId ? FLOW_OVERRIDDEN : now.toISOString() });
    });
  }
  async function settlePicks() {
    try {
      const now = clock(), all = await d.repo.findAll(), recs = new Map(all.map((r) => [r.id, r]));
      const live = (await d.repo.leadersOf(all.map((r) => r.id))).filter((r) => r.how === 'pick' && isLive(r));
      if (!live.length) return;
      const newest = newestPicks(live);
      await eachPick(live.filter((r) => newest.get(r.newPersonId) !== r), (r) => drop(r, now));
      await carry(newest, recs, now);
      const open = [...newest.values()].filter((p) => p.connectedAt === null && recs.get(p.newPersonId)!.studentId);
      const ready = await secondVisit(open.map((p) => recs.get(p.newPersonId)!), (await config()).structure.timeZone);
      await eachPick(open.filter((p) => ready.has(p.newPersonId)), (p) => handOver(recs.get(p.newPersonId)!.studentId!, [p], now, true));
    } catch {
      await pickFailed();
    }
  }
  /** A leader comes off: the pair the hand-over made goes, and the flow assignment the pick made if it is still that leader. */
  async function drop(row: NewPersonLeader, now: Date) {
    await d.repo.patchLeader(row.newPersonId, row.leaderId, { letGoAt: now.toISOString() });
    const cur = await d.repo.findById(row.newPersonId), after = (await d.repo.leadersOf([row.newPersonId])).find((r) => r.leaderId === row.leaderId);
    if (after?.connectedAt && after.connectedAt !== PAIR_KEPT && cur?.studentId) await d.connections.deleteByStudentAndLeader(cur.studentId, row.leaderId);
    if (!after?.flowAt || !cur?.personId) return;
    const mc = await config(), fr = newPeopleRow(await d.link.flows(), cur.personId, brisbaneToday(now, mc.structure.timeZone), mc);
    const a = fr && (await d.link.flowAssignments()).find((x) => x.flowId === fr.flowId && x.personId === cur.personId);
    if (a?.leaderId === row.leaderId) await d.link.setFlowAssign({ flowId: a.flowId, personId: a.personId, leaderId: null, assignedBy: row.byUser });
  }
  /** Saves a leader's row. Their live row from the other mode gives way (saveLeader never overwrites a live one); the pair and the
   *  flow assignment it made carry over, so letting go later still takes them back. Returns the row saved. */
  async function saveRow(row: NewPersonLeader, old?: NewPersonLeader): Promise<NewPersonLeader> {
    if (old) await d.repo.patchLeader(old.newPersonId, old.leaderId, { letGoAt: row.createdAt });
    const next = { ...row, connectedAt: old?.connectedAt ?? null, flowAt: old?.flowAt ?? null };
    await d.repo.saveLeader(next);
    return next;
  }
  /** Leader claims: the leader's live claim or assign. A leftover pick is not one. */
  const claimed = (rows: NewPersonLeader[], leaderId: string) => { const r = liveRow(rows, leaderId); return !!r && r.how !== 'pick'; };
  /** End of night: the one follow-up leader, changed from Home as often as they like. No feed row, no push. */
  async function pick(actor: Actor, id: string, body: unknown) {
    const { rec, rows, quads, now, structure } = await load(actor, id);
    if (!(seesAll(actor) || cohortScoped(actor)) || !can(actor, 'connection:write')) throw new ForbiddenError('Only the quad logins can do this');
    const p = PickBody.safeParse(body);
    if (!p.success) throw new BadRequestError('Check the leader');
    const leader = p.data.leaderId ? await d.leaders.findById(p.data.leaderId) : null;
    if (p.data.leaderId && (!leader || !assignable(leader, quads, structure) || (!seesAll(actor) && !leaderInScope(actor, leader, structure)))) {
      throw new BadRequestError('Pick a leader of this quad');
    }
    const old = leader ? liveRow(rows, leader.id) : undefined;
    if (leader && old?.how !== 'pick') {
      await saveRow({ newPersonId: id, leaderId: leader.id, how: 'pick', byUser: actor.id, byRole: actor.role,
        createdAt: now.toISOString(), letGoAt: null, connectedAt: null }, old);
    }
    for (const r of rows.filter(isLive)) if (r.leaderId !== leader?.id) await drop(r, now);
    await settlePicks();
    return markedCard(actor, (await d.repo.findById(id)) ?? rec, quads);
  }
  /** Home's "Who came tonight to connect": the list day's people and the week before it; a picked one stays for the night only.
   *  A leader who no longer fits (made inactive, or the grade was corrected) does not count as picked. */
  async function nightList(actor: Actor, recs: NewPerson[], rows: NewPersonLeader[], now: Date, flowHeld: (r: NewPerson) => Promise<boolean>) {
    const { structure } = await config(), tz = structure.timeZone;
    const day = listDay(now, tz, structure.serviceDayOfWeek), tonight = brisbaneToday(now, tz) === day, from = addDays(day, -7);
    const out: NightRow[] = [], live = rows.filter(isLive), leaders = new Map(live.length ? (await d.leaders.findAll()).map((l) => [l.id, l]) : []);
    for (const r of recs) {
      const came = serviceDay(new Date(r.createdAt), tz), quads = newPersonQuads(r.grade, r.gender, structure);
      if (came <= from || came > day || !canSeeNewPerson(actor, quads, false)) continue;
      const fit = live.filter((x) => { const l = x.newPersonId === r.id && leaders.get(x.leaderId); return l && assignable(l, quads, structure); });
      const leaderId = (newestPicks(fit).get(r.id) ?? fit[0])?.leaderId ?? null;
      if (leaderId && !tonight) continue;
      const who = !(await flowHeld(r)) && (await shownNewPersonName(r, nameReads)) && (r.studentId ? await d.students.findById(r.studentId) : r);
      out.push({ id: r.id, name: who ? `${who.firstName ?? ''} ${who.lastName ?? ''}`.trim() : '', grade: r.grade, gender: r.gender, quads, leaderId });
    }
    out.sort((a, b) => Number(!a.name) - Number(!b.name) || a.name.localeCompare(b.name));
    return { tonight, rows: out };
  }

  return {
    async onSent(i) {
      try {
        const now = clock();
        // H3: an early id made by another login is never overwritten; this Send gets its own record
        const old = await d.repo.findById(i.id), id = old && old.createdBy !== i.by ? randomUUID() : i.id;
        const rec = fresh(id, now, { firstName: i.firstName, lastName: i.lastName, grade: i.grade, gender: longGender(i.gender), nameKey: nameKeyHash(i.firstName, i.lastName),
          createdBy: i.by, sentAt: now.toISOString() });
        await d.repo.upsert(rec); // an early row keeps its created_at / created_by; a matched row is left alone
        await rematch(); // 5.1: a returning person matches in the same call, before the feed row and push (M1: a DNC match drops the name)
        await notify((await d.repo.findById(rec.id)) ?? rec, now);
      } catch {
        await d.errorLog.record({ category: 'server', code: 'NEWP_RECORD_FAILED', route: 'new-youth', count: 1 }).catch(() => {});
      }
    },

    async early(actor, body) {
      assertCan(actor, 'intake:write');
      const mc = await config();
      if (!canUseNewYouth(actor, mc.modules.newYouthForms) || mc.modules.newPersonEarly !== 'on') throw new ModuleDisabledError('New person');
      if (d.limiter.isBlocked(actor.id)) throw new TooManyRequestsError('Too many forms from this login. Try again in an hour.');
      const p = EarlySchema.safeParse(body);
      if (!p.success) throw new BadRequestError(`Check the ${EARLY_LABELS[String(p.error.issues[0]?.path[0])] ?? 'details'}`);
      if (!gradeRange(mc.structure).includes(p.data.grade)) throw new BadRequestError('Check the grade');
      const now = clock(), b = p.data;
      const old = await d.repo.findById(b.requestId);
      if (old && old.createdBy !== actor.id) throw new NotFoundError(); // H3: only its own login writes an early record
      if (old && (old.sentAt || old.studentId)) return { id: old.id }; // the Send got there first: it owns the record
      const rec = fresh(b.requestId, now, { firstName: b.firstName, grade: b.grade, gender: longGender(b.gender), createdBy: actor.id });
      await d.repo.upsert(rec);
      await notify(rec, now);
      return { id: rec.id };
    },

    async discard(actor, id) {
      const now = clock(), mc = await config(), tz = mc.structure.timeZone;
      if (!canUseNewYouth(actor, mc.modules.newYouthForms)) throw new ModuleDisabledError('New person');
      const rec = UUID_RE.test(id) ? await d.repo.findById(id) : null;
      if (!rec || rec.createdBy !== actor.id || rec.sentAt !== null || isExpired(rec, now, tz)) throw new NotFoundError();
      await unfinish(rec, now);
    },

    async expireEarly(now) {
      const tz = (await config()).structure.timeZone;
      let n = 0;
      // ponytail: reads every record (at most ~400 days of door sign-ups); add a repo filter if that grows past a few thousand.
      for (const rec of await d.repo.findAll()) if (isExpired(rec, now, tz) && (await unfinish(rec, now))) n++;
      return n;
    },

    async accept(actor, id, body) {
      const { rec, rows, quads, now, structure } = await load(actor, id);
      await claimsOnly();
      assertDoorLogin(actor, quads);
      const leader = await leaderOf(body);
      if (!leader?.active || !leaderInScope(actor, leader, structure)) throw new ForbiddenError('This leader is not one of yours');
      if (!claimed(rows, leader.id)) {
        const row = await saveRow({ newPersonId: id, leaderId: leader.id, how: 'accept', byUser: actor.id, byRole: actor.role,
          createdAt: now.toISOString(), letGoAt: null, connectedAt: null }, liveRow(rows, leader.id));
        const cur = await d.repo.findById(id); // a match that landed after load() still hands over (rematch re-reads after its patch)
        if (cur?.studentId) await handOver(cur.studentId, [row], now); // 5.3: a matched record connects this one row
      }
      return markedCard(actor, (await d.repo.findById(id)) ?? rec, quads); // G1-15: no feed row, no push
    },

    async letGo(actor, id, body) {
      const { rec, rows, quads, now, structure } = await load(actor, id);
      await claimsOnly();
      assertDoorLogin(actor, quads);
      const leader = await leaderOf(body);
      if (!leader?.active || !leaderInScope(actor, leader, structure)) throw new ForbiddenError('This leader is not one of yours');
      const row = liveRow(rows, leader.id);
      if (!row) throw new NotFoundError('Not on their way');
      await drop(row, now); // reads again: a match that landed after load() may have handed this row over
      return markedCard(actor, (await d.repo.findById(id)) ?? rec, quads);
    },

    async reassign(actor, id, body) {
      const { rec, rows, quads, now, structure } = await load(actor, id);
      await claimsOnly();
      assertDoorLogin(actor, quads);
      const p = ReassignBody.safeParse(body);
      if (!p.success) throw new BadRequestError('Check the leader');
      const [from, to] = await Promise.all([d.leaders.findById(p.data.fromLeaderId), d.leaders.findById(p.data.leaderId)]);
      if (!to?.active || !leaderInScope(actor, to, structure) || !assignable(to, quads, structure)) throw new ForbiddenError('This leader is not one of yours');
      if (from && !leaderInScope(actor, from, structure)) throw new ForbiddenError('This leader is not one of yours');
      const fromRow = from && liveRow(rows, from.id);
      if (!from || !fromRow) throw new NotFoundError('Not on their way');
      if (from.id === to.id) return markedCard(actor, rec, quads);
      if (!claimed(rows, to.id)) {
        const row = await saveRow({ newPersonId: id, leaderId: to.id, how: 'assign', byUser: actor.id, byRole: actor.role,
          createdAt: now.toISOString(), letGoAt: null, connectedAt: null }, liveRow(rows, to.id)); // new row first: the record is never without a live leader mid-move; how 'assign' lets a junior leader open the card it was told about
        const cur = (await d.repo.findById(id)) ?? rec;
        if (cur.studentId) await handOver(cur.studentId, [row], now);
        const { gradeLabel } = (await config()).structure;
        await d.notices.add(feedNotice({ kind: 'newp_assign', toLeaderId: to.id, key: id, ref: id, title: 'New person for you', body: await who(cur, gradeLabel) }, now));
        await push(now, 'newp_assign');
      }
      await drop(fromRow, now); // as letGo: only a pair the hand-over made goes
      return markedCard(actor, (await d.repo.findById(id)) ?? rec, quads);
    },

    async assign(actor, id, body) {
      if (await isNight()) return pick(actor, id, body);
      if (actor.role !== 'admin' && actor.role !== 'oversight') throw new ForbiddenError('Only oversight can assign');
      const { rec, rows, quads, now, structure } = await load(actor, id);
      const leader = await leaderOf(body);
      if (!leader || !assignable(leader, quads, structure)) throw new BadRequestError('Pick a leader of this quad');
      if (claimed(rows, leader.id)) return markedCard(actor, rec, quads);
      const row = await saveRow({ newPersonId: id, leaderId: leader.id, how: 'assign', byUser: actor.id, byRole: actor.role,
        createdAt: now.toISOString(), letGoAt: null, connectedAt: null }, liveRow(rows, leader.id));
      const cur = (await d.repo.findById(id)) ?? rec; // fresh: a match that landed after load()
      if (cur.studentId) await handOver(cur.studentId, [row], now); // 5.5
      const { gradeLabel } = (await config()).structure;
      await d.notices.add(feedNotice({ kind: 'newp_assign', toLeaderId: leader.id, key: id, ref: id, title: 'New person for you', body: await who(cur, gradeLabel) }, now));
      await push(now, 'newp_assign');
      return markedCard(actor, cur, quads);
    },

    rematch,
    settlePicks,

    async firstVisitIds() {
      const mc = await config();
      if (mc.modules.newPersonFollowUp !== 'night') return new Set();
      const recs = (await d.repo.findAll()).filter((r) => r.studentId);
      const [seen, rows] = await Promise.all([secondVisit(recs, mc.structure.timeZone), d.repo.leadersOf(recs.map((r) => r.id))]);
      for (const r of rows) if (isLive(r) && (r.how !== 'pick' || r.connectedAt)) seen.add(r.newPersonId); // already connected (Leader claims)
      return new Set(recs.filter((r) => !seen.has(r.id)).map((r) => r.studentId!));
    },

    async link(actor, id, body) {
      assertCan(actor, 'link:admin');
      const { rec, quads, now } = await load(actor, id);
      const p = LinkBody.safeParse(body);
      if (!p.success) throw new BadRequestError('Check the person');
      if (!rec.sentAt || rec.studentId) throw new ConflictError('This person cannot be linked now.');
      const [roster, all] = await Promise.all([d.link.roster(), d.repo.findAll()]);
      const row = roster.find((r) => r.personId === p.data.personId);
      if (!row?.active || row.kind !== 'student') throw new BadRequestError('Pick a youth from the roster');
      const held = new ConflictError('This person is linked to another new person.');
      if (all.some((r) => r.id !== id && !r.studentId && r.personId === row.personId)) throw held; // I-2: unmatched holders only
      try { await d.repo.patch(id, { personId: row.personId }); } catch (e) { if ((e as { code?: string }).code === '23505') throw held; throw e; } // L2: lost race
      // the admin's pick is the override: no band fit or DNC namesake check here (planMatches' guards are for the automatic match)
      const st = row.studentId ? await d.students.findById(row.studentId) : null;
      await applySteps(st ? [{ id, studentId: st.id, returning: st.createdAt < rec.createdAt }] : [], now);
      const after = await d.repo.findById(id);
      return cardOf(after ?? rec, quads);
    },

    async closeUnmatched(now) {
      const cut = new Date(now.getTime() - NAME_KEEP_DAYS * 86_400_000).toISOString();
      let n = 0;
      for (const r of await d.repo.findAll()) {
        if (!r.sentAt || r.studentId || r.sentAt >= cut || (r.firstName === null && r.nameKey === null)) continue;
        await d.repo.patch(r.id, { firstName: null, lastName: null, nameKey: null }); n++;
      }
      return n;
    },

    async purgeOld(now) {
      const cut = new Date(now.getTime() - RECORD_KEEP_DAYS * 86_400_000).toISOString();
      const keep: string[] = [];
      for (const r of await d.repo.findAll()) {
        if (r.createdAt < cut && r.studentId && !r.returning && (await d.dnc.contact(r.studentId, now.getTime())).state === 'waiting') keep.push(r.id);
      }
      return d.repo.removeBefore(cut, keep);
    },

    async nudgeData(now) {
      if (await isNight()) return 0; // no Saturday nudge
      const { structure } = await config(), tz = structure.timeZone, hhmm = brisbaneHHMM(now.toISOString(), tz);
      if (hhmm < NUDGE_FROM || hhmm > NUDGE_TO) return 0;
      const night = addDays(brisbaneToday(now, tz), -1);
      const recs = (await d.repo.findAll()).filter((r) => r.sentAt && !r.nudgedAt && serviceDay(new Date(r.createdAt), tz) === night);
      if (!recs.length) return 0;
      const liveIds = new Set((await d.repo.leadersOf(recs.map((r) => r.id))).filter(isLive).map((r) => r.newPersonId));
      const byQuad = new Map<NoticeQuad, NewPerson[]>();
      for (const r of recs) if (!liveIds.has(r.id)) for (const q of newPersonQuads(r.grade, r.gender, structure)) byQuad.set(q, [...(byQuad.get(q) ?? []), r]);
      const users = await d.users.findAll();
      const nudged = new Set<string>();
      for (const [quad, rs] of byQuad) {
        const to = quadOversightLogins(users, quad);
        if (!to.length) continue; // no quad oversight: nothing is written (no admin fallback, spec 2.4)
        for (const r of rs) if (!nudged.has(r.id)) { await d.repo.patch(r.id, { nudgedAt: now.toISOString() }); nudged.add(r.id); }
        for (const u of to) {
          await d.notices.add(feedNotice({ kind: 'newp_nudge', toUserId: u.id, key: `${quad}:${night}`, title: 'New people not connected',
            body: `${rs.length} from last night.` }, now));
        }
      }
      return nudged.size;
    },

    async summary(actor) {
      const now = clock(), mc = await config(), tz = mc.structure.timeZone;
      if (!canUseNewYouth(actor, mc.modules.newYouthForms)) throw new ModuleDisabledError('New person');
      const recs = (await d.repo.findAll()).filter((r) => !isExpired(r, now, tz));
      const rows = await d.repo.leadersOf(recs.map((r) => r.id));
      const night = serviceDay(now, tz), tonight = recs.filter((r) => serviceDay(new Date(r.createdAt), tz) === night);
      const homeList = mc.modules.newPersonFollowUp === 'night' && (seesAll(actor) || cohortScoped(actor));
      // a flows push can carry the do-not-contact flag before the roster does; read once, only when somebody is matched
      let flows: ReturnType<typeof d.link.flows> | undefined;
      const flowHeld = async (r: NewPerson) => homeList && !!r.personId && (await (flows ??= d.link.flows())).some((f) => f.personId === r.personId && isDnc(f.consent));
      const names: string[] = [];
      for (const r of tonight) {
        const mine = r.createdBy === actor.id || canSeeNewPerson(actor, newPersonQuads(r.grade, r.gender, mc.structure),
          !!actor.leaderId && rows.some((x) => x.newPersonId === r.id && x.leaderId === actor.leaderId && x.letGoAt === null));
        const dncStudent = !!r.studentId && (await d.dnc.ids()).has(r.studentId); // THOMAS-CHECK 6 Dec: a matched DNC student is not named
        const name = mine && !dncStudent && !(await namesakeHeld(r)) && !(await flowHeld(r)) ? await firstNameOf(r) : ''; // IA-116
        if (name) names.push(name);
      }
      return { quads: await statsFor(actor, recs, rows, now), tonight: { n: tonight.length, names }, ...(homeList ? { night: await nightList(actor, recs, rows, now, flowHeld) } : {}) };
    },

    async card(actor, id) {
      const { rec, quads } = await load(actor, id, true);
      return markedCard(actor, rec, quads);
    },

    async stats(actor) {
      const now = clock(), mc = await config(), tz = mc.structure.timeZone, svcDow = mc.structure.serviceDayOfWeek;
      if (!canUseNewYouth(actor, mc.modules.newYouthForms)) throw new ModuleDisabledError('New person');
      if (!seesAll(actor) && !cohortScoped(actor)) throw new NotFoundError();
      const recs = (await d.repo.findAll()).filter((r) => !isExpired(r, now, tz));
      const rows = await d.repo.leadersOf(recs.map((r) => r.id));
      const [flows, mark, start, all] = await Promise.all([d.link.flows(), marked(actor), termNow(), d.leaders.findAll()]);
      const pre = { rows, names: new Map(all.map((l) => [l.id, l.fullName])) };
      const out: NewPeopleStats = { quads: [] };
      for (const q of await statsFor(actor, recs, rows, now)) {
        // recs is newest first (findAll)
        const mine = recs.filter((r) => r.sentAt && inTermOf(r, start, tz, svcDow) && newPersonQuads(r.grade, r.gender, mc.structure).includes(q.quad))
          .slice(0, STATS_PEOPLE_MAX);
        const people = [];
        for (const r of mine) {
          const steps = r.personId ? flows.filter((f) => f.personId === r.personId).map((f) => ({ flowName: f.flowName, stepName: f.stepName })) : [];
          people.push(mark({ ...(await cardOf(r, newPersonQuads(r.grade, r.gender, mc.structure), pre)), flows: steps }, r.studentId));
        }
        out.quads.push({ ...q, people });
      }
      return out;
    },

    async unmatched(actor) {
      assertCan(actor, 'link:admin');
      if (!canUseNewYouth(actor, (await config()).modules.newYouthForms)) throw new ModuleDisabledError('New person');
      const recs = (await d.repo.findAll()).filter((r) => r.sentAt && !r.studentId && r.firstName);
      if (!recs.length) return { rows: [] };
      const roster = (await d.link.roster()).filter((r) => r.active && r.kind === 'student');
      return { rows: recs.map((r) => ({ id: r.id, firstName: r.firstName!, grade: r.grade, gender: r.gender, sentAt: r.sentAt!,
        candidates: roster.filter((x) => matchFold(x.firstName) === matchFold(r.firstName!) && genderFits(r.gender, x.gender))
          .slice(0, UNMATCHED_CANDIDATES_MAX).map((x) => ({ personId: x.personId, name: `${x.firstName} ${x.lastName}`.trim(), grade: x.grade })) })) };
    },
  };
}
