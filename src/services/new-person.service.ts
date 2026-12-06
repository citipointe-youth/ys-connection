// L5 (G1): the new person record's lifecycle (L5-design 5). Feed rows are written whatever the Notices module says (decided 8).
import { z } from 'zod';
import type { Actor } from '../core/entities/user';
import type { NewPerson } from '../core/entities/new-person';
import { feedNotice } from '../core/entities/notice';
import { AppError, BadRequestError, ModuleDisabledError, NotFoundError } from '../core/errors/app-error';
import { gradeRange } from '../core/ministry-config';
import { typedName } from '../core/validation/text';
import type { INewPersonRepository } from '../repositories/interfaces/new-person.repository';
import type { IConnectionRepository, ILeaderRepository, INoticeRepository, ISettingsRepository } from '../repositories/interfaces/entity-repositories';
import type { RateLimiter } from '../utils/rate-limiter';
import type { AlertKindName, AlertRun } from './alert-run.service';
import type { ErrorLogService } from './error-log.service';
import { assertCan, canUseNewYouth } from './access-control';
import { NEWP_PUSH_WAIT_MS, isExpired, nameKeyHash, newPersonQuads } from './new-person-rules';

/** What new-youth.service hands over after a Send (5.1). */
export interface NewPersonSent { id: string; firstName: string; lastName: string; grade: number; gender: 'm' | 'f' | null; by: string }

export interface NewPersonDeps {
  repo: INewPersonRepository;
  settings: ISettingsRepository;
  leaders: ILeaderRepository;
  connections: IConnectionRepository;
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
}

const EarlySchema = z.object({
  requestId: z.string().uuid(),
  firstName: typedName(50),
  grade: z.number().int(),
  gender: z.enum(['m', 'f']),
});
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
      }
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
  };
}
