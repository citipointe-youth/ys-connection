// L5 (G1): the new person record's lifecycle (L5-design 5). Feed rows are written whatever the Notices module says (decided 8).
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Actor } from '../core/entities/user';
import type { NewPerson, NewPersonLeader } from '../core/entities/new-person';
import type { NoticeQuad } from '../core/entities/notice';
import type { Leader } from '../core/entities/leader';
import { feedNotice } from '../core/entities/notice';
import { AppError, BadRequestError, ConflictError, ForbiddenError, ModuleDisabledError, NotFoundError } from '../core/errors/app-error';
import { gradeRange } from '../core/ministry-config';
import { typedName } from '../core/validation/text';
import type { INewPersonRepository } from '../repositories/interfaces/new-person.repository';
import type { IConnectionRepository, ILeaderRepository, INoticeRepository, ISettingsRepository, IStudentRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import type { LinkRosterRow } from '../core/link-types';
import type { Student } from '../core/entities/student';
import type { RateLimiter } from '../utils/rate-limiter';
import type { AlertKindName, AlertRun } from './alert-run.service';
import type { ErrorLogService } from './error-log.service';
import type { Dnc } from './dnc';
import { addDays, brisbaneHHMM, brisbaneToday, serviceDay } from './link-rules';
import { assertCan, can, canUseNewYouth, cohortScoped, leaderInScope, quadOversightLogins, type StructureScope } from './access-control';
import { NAME_KEEP_DAYS, NEWP_PUSH_WAIT_MS, NUDGE_FROM, NUDGE_TO, RECORD_KEEP_DAYS, assignable, canSeeNewPerson, isExpired, nameKeyHash, newPersonQuads, planMatches, type MatchStep, type NewPersonCard } from './new-person-rules';

/** What new-youth.service hands over after a Send (5.1). */
export interface NewPersonSent { id: string; firstName: string; lastName: string; grade: number; gender: 'm' | 'f' | null; by: string }

export interface NewPersonDeps {
  repo: INewPersonRepository;
  settings: ISettingsRepository;
  leaders: ILeaderRepository;
  connections: IConnectionRepository;
  students: Pick<IStudentRepository, 'findById' | 'findAllWithGraduated'>;
  link: Pick<ILinkRepository, 'roster' | 'flows'>;
  users: Pick<IUserRepository, 'findAll'>;
  dnc: Pick<Dnc, 'contact'>;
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
  /** 5.5: admin, all-quad oversight, or oversight of one of the record's quads; the leader must be assignable. */
  assign(actor: Actor, id: string, body: unknown): Promise<NewPersonCard>;
  /** 5.6: match pending records to roster people and students. `loaded` = the roster and students the caller already read
   *  (then no read here); without it, reads only when something is pending. Never throws (NEWP_MATCH_FAILED). */
  rematch(loaded?: MatchInput): Promise<void>;
  /** 7.2: the admin links a record to a roster person (link:admin); then the student step as 5.6. */
  link(actor: Actor, id: string, body: unknown): Promise<NewPersonCard>;
  /** newp-close: sent, unmatched, sent over 30 days ago: first name and name key go. Returns the count. */
  closeUnmatched(now: Date): Promise<number>;
  /** newp-purge: records over 400 days old go, except a matched new person whose student still reads waiting (5.9). */
  purgeOld(now: Date): Promise<number>;
  /** newp-nudge (5.10): 08:00-11:59 site time, last night's sent records nobody took: one feed row per quad oversight login. */
  nudgeData(now: Date): Promise<number>;
}
export interface MatchInput { roster: LinkRosterRow[]; students: Pick<Student, 'id' | 'createdAt'>[] }

const EarlySchema = z.object({
  requestId: z.string().uuid(),
  firstName: typedName(50),
  grade: z.number().int(),
  gender: z.enum(['m', 'f']),
});
const LeaderBody = z.object({ leaderId: z.string().min(1).max(64) });
const LinkBody = z.object({ personId: z.string().uuid() });
const EARLY_LABELS: Record<string, string> = { requestId: 'details', firstName: 'first name', grade: 'grade', gender: 'gender' };

export function makeNewPersonService(d: NewPersonDeps): NewPersonService {
  const clock = d.now ?? (() => new Date());
  const config = async () => (await d.settings.getSettings()).ministryConfig;
  const who = (rec: Pick<NewPerson, 'firstName' | 'grade'>, label: string) => `${rec.firstName ?? ''}, ${label} ${rec.grade}`;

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
    const title = 'New person', body = who(rec, structure.gradeLabel);
    if (!(await d.notices.add(feedNotice({ kind: 'newp', key: rec.id, ref: rec.id, recipients: quads, title, body }, now)))) {
      await d.notices.updateByRef(rec.id, ['newp'], { title, body, recipients: quads });
    }
    await push(now, 'newp');
  }

  /** 5.8: tell each leader with a live row, drop the record's feed rows, delete it. */
  async function unfinish(rec: NewPerson, now: Date) {
    const { structure } = await config();
    for (const r of (await d.repo.leadersOf([rec.id])).filter((x) => x.letGoAt === null)) {
      await d.notices.add(feedNotice({ kind: 'newp_unfinished', toLeaderId: r.leaderId, key: rec.id,
        title: 'Form not finished', body: `${who(rec, structure.gradeLabel)}: check with the host.` }, now)).catch(() => false);
    }
    await d.notices.deleteByRef(rec.id, ['newp', 'newp_assign']);
    await d.repo.remove(rec.id);
  }

  const fresh = (id: string, now: Date, o: Partial<NewPerson>): NewPerson => ({ id, firstName: null, grade: 0, gender: null, nameKey: null,
    createdBy: '', createdAt: now.toISOString(), sentAt: null, personId: null, studentId: null, matchedAt: null, returning: false, nudgedAt: null, ...o });

  /** A record this login may see and write (New person on, not expired); unknown, expired and unseen all answer the same 404. */
  async function load(actor: Actor, id: string) {
    const now = clock(), mc = await config(), structure = mc.structure as StructureScope;
    if (!canUseNewYouth(actor, mc.modules.newYouthForms)) throw new ModuleDisabledError('New person');
    const rec = await d.repo.findById(id);
    if (!rec || isExpired(rec, now, mc.structure.timeZone)) throw new NotFoundError();
    const rows = await d.repo.leadersOf([id]);
    const quads = newPersonQuads(rec.grade, rec.gender, structure);
    const myLive = !!actor.leaderId && rows.some((r) => r.leaderId === actor.leaderId && r.letGoAt === null);
    if (!canSeeNewPerson(actor, quads, myLive)) throw new NotFoundError();
    return { rec, rows, quads, now, structure };
  }
  async function leaderOf(body: unknown): Promise<Leader | null> {
    const p = LeaderBody.safeParse(body);
    if (!p.success) throw new BadRequestError('Check the leader');
    return d.leaders.findById(p.data.leaderId);
  }
  async function cardOf(rec: NewPerson, quads: NoticeQuad[]): Promise<NewPersonCard> {
    const live = (await d.repo.leadersOf([rec.id])).filter((r) => r.letGoAt === null).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const onWay = await Promise.all(live.map(async (r) => ({ leaderId: r.leaderId, name: (await d.leaders.findById(r.leaderId))?.fullName ?? '', how: r.how })));
    const firstName = rec.studentId ? (await d.students.findById(rec.studentId))?.firstName ?? '' : rec.firstName ?? '';
    return { id: rec.id, firstName, grade: rec.grade, quads, state: rec.studentId ? 'matched' : rec.sentAt ? 'sent' : 'early',
      returning: rec.returning, createdAt: rec.createdAt, onWay };
  }
  /** 5.3/5.4 who: a quad login or quad oversight whose quad is one of the record's (the logins that got the notice). */
  function assertDoorLogin(actor: Actor, quads: NoticeQuad[]) {
    if (!cohortScoped(actor) || !can(actor, 'connection:write') || !quads.includes(actor.quad as NoticeQuad)) throw new ForbiddenError('Only the quad logins can do this');
  }
  const liveRow = (rows: NewPersonLeader[], leaderId: string) => rows.find((r) => r.leaderId === leaderId && r.letGoAt === null);

  /** 5.7: a connection per live row not yet handed over; a pair that already exists is left alone (connectedAt stays null).
   *  Connections are written before the record is patched as matched, so a crash re-runs it. No scope check (done at accept/assign). */
  async function handOver(studentId: string, rows: NewPersonLeader[], now: Date) {
    for (const r of rows) {
      if (r.letGoAt !== null || r.connectedAt !== null) continue;
      if (await d.connections.findByStudentAndLeader(studentId, r.leaderId)) continue;
      await d.connections.save({ id: randomUUID(), studentId, leaderId: r.leaderId, assignedByRole: r.byRole, createdAt: now.toISOString() });
      await d.repo.patchLeader(r.newPersonId, r.leaderId, { connectedAt: now.toISOString() });
    }
  }
  /** Applies match steps: the person id, then for a student step the hand-over and the matched patch (name and key go). */
  async function applySteps(steps: MatchStep[], now: Date) {
    for (const st of steps) {
      if (st.personId) await d.repo.patch(st.id, { personId: st.personId });
      if (!st.studentId) continue;
      await handOver(st.studentId, await d.repo.leadersOf([st.id]), now);
      await d.repo.patch(st.id, { studentId: st.studentId, matchedAt: now.toISOString(), returning: !!st.returning, firstName: null, nameKey: null });
    }
  }
  async function rematch(loaded?: MatchInput) {
    try {
      const pending = await d.repo.findPending();
      if (!pending.length) return;
      const [roster, students] = loaded ? [loaded.roster, loaded.students] : await Promise.all([d.link.roster(), d.students.findAllWithGraduated()]);
      const taken = new Set((await d.repo.findAll()).flatMap((r) => (r.personId ? [r.personId] : [])));
      await applySteps(planMatches(pending, roster, students, taken, (await config()).structure), clock());
    } catch {
      await d.errorLog.record({ category: 'server', code: 'NEWP_MATCH_FAILED', route: 'new-people', count: 1 }).catch(() => {});
    }
  }

  return {
    async onSent(i) {
      try {
        const now = clock();
        const rec = fresh(i.id, now, { firstName: i.firstName, grade: i.grade, gender: i.gender, nameKey: nameKeyHash(i.firstName, i.lastName),
          createdBy: i.by, sentAt: now.toISOString() });
        await d.repo.upsert(rec); // an early row keeps its created_at / created_by; a matched row is left alone
        await notify(rec, now);
      } catch {
        await d.errorLog.record({ category: 'server', code: 'NEWP_RECORD_FAILED', route: 'new-youth', count: 1 }).catch(() => {});
        return;
      }
      await rematch(); // 5.1: a returning person matches in the same call
    },

    async early(actor, body) {
      assertCan(actor, 'intake:write');
      const mc = await config();
      if (!canUseNewYouth(actor, mc.modules.newYouthForms) || mc.modules.newPersonEarly !== 'on') throw new ModuleDisabledError('New person');
      if (d.limiter.isBlocked(actor.id)) throw new AppError('RATE_LIMITED', 'Too many forms from this login. Try again in an hour.', 429);
      const p = EarlySchema.safeParse(body);
      if (!p.success) throw new BadRequestError(`Check the ${EARLY_LABELS[String(p.error.issues[0]?.path[0])] ?? 'details'}`);
      if (!gradeRange(mc.structure).includes(p.data.grade)) throw new BadRequestError('Check the grade');
      const now = clock(), b = p.data;
      const old = await d.repo.findById(b.requestId);
      if (old && (old.sentAt || old.studentId)) return { id: old.id }; // the Send got there first: it owns the record
      const rec = fresh(b.requestId, now, { firstName: b.firstName, grade: b.grade, gender: b.gender, createdBy: actor.id });
      await d.repo.upsert(rec);
      await notify(rec, now);
      return { id: rec.id };
    },

    async discard(actor, id) {
      const now = clock(), tz = (await config()).structure.timeZone;
      const rec = await d.repo.findById(id);
      if (!rec || rec.createdBy !== actor.id || rec.sentAt !== null || isExpired(rec, now, tz)) throw new NotFoundError();
      await unfinish(rec, now);
    },

    async expireEarly(now) {
      const tz = (await config()).structure.timeZone;
      let n = 0;
      // ponytail: reads every record (at most ~400 days of door sign-ups); add a repo filter if that grows past a few thousand.
      for (const rec of await d.repo.findAll()) if (isExpired(rec, now, tz)) { await unfinish(rec, now); n++; }
      return n;
    },

    async accept(actor, id, body) {
      const { rec, rows, quads, now, structure } = await load(actor, id);
      assertDoorLogin(actor, quads);
      const leader = await leaderOf(body);
      if (!leader?.active || !leaderInScope(actor, leader, structure)) throw new ForbiddenError('This leader is not one of yours');
      if (!liveRow(rows, leader.id)) {
        const row: NewPersonLeader = { newPersonId: id, leaderId: leader.id, how: 'accept', byUser: actor.id, byRole: actor.role,
          createdAt: now.toISOString(), letGoAt: null, connectedAt: null };
        await d.repo.saveLeader(row);
        if (rec.studentId) await handOver(rec.studentId, [row], now); // 5.3: a matched record connects this one row
      }
      return cardOf(rec, quads); // G1-15: no feed row, no push
    },

    async letGo(actor, id, body) {
      const { rec, rows, quads, now, structure } = await load(actor, id);
      assertDoorLogin(actor, quads);
      const leader = await leaderOf(body);
      if (!leader?.active || !leaderInScope(actor, leader, structure)) throw new ForbiddenError('This leader is not one of yours');
      const row = liveRow(rows, leader.id);
      if (!row) throw new NotFoundError('Not on their way');
      await d.repo.patchLeader(id, leader.id, { letGoAt: now.toISOString() });
      if (row.connectedAt && rec.studentId) await d.connections.deleteByStudentAndLeader(rec.studentId, leader.id); // only a pair the hand-over made
      return cardOf(rec, quads);
    },

    async assign(actor, id, body) {
      if (actor.role !== 'admin' && actor.role !== 'oversight') throw new ForbiddenError('Only oversight can assign');
      const { rec, rows, quads, now, structure } = await load(actor, id);
      const leader = await leaderOf(body);
      if (!leader || !assignable(leader, quads, structure)) throw new BadRequestError('Pick a leader of this quad');
      if (liveRow(rows, leader.id)) return cardOf(rec, quads);
      const row: NewPersonLeader = { newPersonId: id, leaderId: leader.id, how: 'assign', byUser: actor.id, byRole: actor.role,
        createdAt: now.toISOString(), letGoAt: null, connectedAt: null };
      await d.repo.saveLeader(row);
      if (rec.studentId) await handOver(rec.studentId, [row], now); // 5.5
      const { gradeLabel } = (await config()).structure;
      await d.notices.add(feedNotice({ kind: 'newp_assign', toLeaderId: leader.id, key: id, ref: id, title: 'New person for you', body: who(rec, gradeLabel) }, now));
      await push(now, 'newp_assign');
      return cardOf(rec, quads);
    },

    rematch,

    async link(actor, id, body) {
      assertCan(actor, 'link:admin');
      const { rec, quads, now, structure } = await load(actor, id);
      const p = LinkBody.safeParse(body);
      if (!p.success) throw new BadRequestError('Check the person');
      if (!rec.sentAt || rec.studentId) throw new ConflictError('This person cannot be linked now.');
      const [roster, students, all] = await Promise.all([d.link.roster(), d.students.findAllWithGraduated(), d.repo.findAll()]);
      const row = roster.find((r) => r.personId === p.data.personId);
      if (!row?.active || row.kind !== 'student') throw new BadRequestError('Pick a youth from the roster');
      if (all.some((r) => r.id !== id && r.personId === row.personId)) throw new ConflictError('This person is linked to another new person.');
      await d.repo.patch(id, { personId: row.personId });
      await applySteps(planMatches([{ ...rec, personId: row.personId }], roster, students, new Set(), structure), now);
      const after = await d.repo.findById(id);
      return cardOf(after ?? rec, quads);
    },

    async closeUnmatched(now) {
      const cut = new Date(now.getTime() - NAME_KEEP_DAYS * 86_400_000).toISOString();
      let n = 0;
      for (const r of await d.repo.findAll()) {
        if (!r.sentAt || r.studentId || r.sentAt >= cut || (r.firstName === null && r.nameKey === null)) continue;
        await d.repo.patch(r.id, { firstName: null, nameKey: null }); n++;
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
      const { structure } = await config(), tz = structure.timeZone, hhmm = brisbaneHHMM(now.toISOString(), tz);
      if (hhmm < NUDGE_FROM || hhmm > NUDGE_TO) return 0;
      const night = addDays(brisbaneToday(now, tz), -1);
      const recs = (await d.repo.findAll()).filter((r) => r.sentAt && !r.nudgedAt && serviceDay(new Date(r.createdAt), tz) === night);
      if (!recs.length) return 0;
      const liveIds = new Set((await d.repo.leadersOf(recs.map((r) => r.id))).filter((r) => r.letGoAt === null).map((r) => r.newPersonId));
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
  };
}
