// Auto run (spec 2026-12-07-auto-run-design.md section 3). Task 5: the schedule on the tick (save look + go pushes,
// missed, prune), Skip, promptHold, state. The save / record / text pass is Task 6 (it extends `tick` and `Ctx` below).
// Pushes and run state carry counts and dates only, never a name, and never a `kind` key (`_navRoute` rejects it).
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Actor, User } from '../core/entities/user';
import type { MinistryConfig } from '../core/ministry-config';
import { BadRequestError, ForbiddenError, NotFoundError } from '../core/errors/app-error';
import type { AutoRun, AutoRunKind, AutoRunState, IAutoRunRepository } from '../repositories/interfaces/auto-run.repository';
import type { ILinkIntakeRepository } from '../repositories/interfaces/link-intake.repository';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import type { INoticePushRepository, ISettingsRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import type { ErrorLogService } from './error-log.service';
import type { IntakeService } from './link-intake.service';
import type { LinkService } from './link.service';
import { adminSubs } from './alert-run.service';
import { can } from './access-control';
import { addDays, brisbaneToday, instantOf, weekdayOf } from './link-rules';
import { readVapid, sendToSubs, webPushSender, type PushSender } from './push-send';

const MIN = 60_000;
const KEEP_MS = 30 * 86_400_000;
const CANCEL_CHUNK = 20;
const DEVICE = { id: 'auto-run', label: 'Auto run' };
/** Kind -> the intake mode its plan lives in (askRefresh, the push's `mode`). */
export const MODE_OF = { save: 'intake', record: 'consent' } as const;
const NAME = { save: 'Auto-save', record: 'Auto-record' } as const;
const TAG = { save: 'autoSave', record: 'autoRecord' } as const;
const KINDS: AutoRunKind[] = ['save', 'record'];

export interface AutoRunDeps {
  runs: IAutoRunRepository;
  settings: Pick<ISettingsRepository, 'getSettings'>;
  users: Pick<IUserRepository, 'findAll' | 'findByRole'>;
  subs: Pick<INoticePushRepository, 'findAll' | 'delete'>;
  intake: Pick<IntakeService, 'pick' | 'counts'>;
  intakeRepo: Pick<ILinkIntakeRepository, 'askRefresh' | 'dates'>;
  link: Pick<LinkService, 'batch'>;
  linkRepo: Pick<ILinkRepository, 'getAction'>;
  errorLog: Pick<ErrorLogService, 'record'>;
  sender?: PushSender;
  env?: Record<string, string | undefined>;
  clock?: () => number;
}
export interface RunView { date: string; state: AutoRunState; counts: AutoRun['counts']; at: string; skippedBy: string | null }
export interface AutoRunService {
  tick(now: Date, deadline: number): Promise<void>;
  skip(actor: Actor, body: unknown): Promise<{ state: AutoRunState; cancelled: number; notStopped: number }>;
  promptHold(kind: AutoRunKind, date: string): Promise<'pass' | 'wait' | 'done'>;
  state(): Promise<{ save: RunView | null; record: RunView | null }>;
}

/** Decision 2: the latest service day D (candidates: 8 days ago to tomorrow) with instantOf(D, at) - 30m <= now. Null = Off. */
export function planOf(cfg: MinistryConfig, kind: AutoRunKind, now: Date): { date: string; T: number } | null {
  const at = cfg.autoRun[kind].at;
  if (!at) return null;
  const tz = cfg.structure.timeZone, today = brisbaneToday(now, tz);
  let best: { date: string; T: number } | null = null;
  for (let i = -8; i <= 1; i++) {
    const date = addDays(today, i);
    if (weekdayOf(date) !== cfg.structure.serviceDayOfWeek) continue;
    const T = instantOf(date, at, tz);
    if (T - 30 * MIN <= now.getTime() && (!best || T > best.T)) best = { date, T };
  }
  return best;
}

/** The deterministic outbox id of one auto item (lower-case uuid from a sha256), so a repeat pass replays instead of doubling. */
export function autoId(kind: AutoRunKind, date: string, phase: 'save' | 'record' | 'text', rowKey: string): string {
  const h = createHash('sha256').update(`auto:${kind}:${date}:${phase}:${rowKey}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** The setting was saved early enough for this plan: before T-30m (save) / T (record). A null stamp is never eligible. */
const eligible = (kind: AutoRunKind, setAt: string | null, T: number) =>
  !!setAt && Date.parse(setAt) < (kind === 'save' ? T - 30 * MIN : T);

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const longDate = (ymd: string) => `${DAYS[weekdayOf(ymd)]} ${Number(ymd.slice(8))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]}`;

const SkipBody = z.object({ kind: z.literal('save'), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

export function makeAutoRun(d: AutoRunDeps): AutoRunService {
  const clock = d.clock ?? Date.now;
  const sender = d.sender ?? webPushSender;
  const env = d.env ?? process.env;
  const chunks = <X>(a: X[], n: number): X[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

  /** One payload to every admin sub. No VAPID = nothing sent (the run still goes, Q1); never depends on the notices module. */
  async function pushAdmins(kind: AutoRunKind, date: string, body: string): Promise<void> {
    const vapid = readVapid(env);
    if (!vapid) return;
    const [subs, users] = await Promise.all([d.subs.findAll(), d.users.findAll()]);
    await sendToSubs(adminSubs(subs, users), JSON.stringify({ title: NAME[kind], body, tag: TAG[kind], screen: 'consentweek', mode: MODE_OF[kind], date }),
      { sender, vapid, repo: d.subs });
  }
  const missedPush = (kind: AutoRunKind, date: string) =>
    pushAdmins(kind, date, `${NAME[kind]} for ${longDate(date)} didn't run (no check-in from the church PC). Open the list to run it.`);

  /** The save kind's look + go pushes and `missed`; the record kind's `missed` only (its run lives in Task 6). */
  async function schedule(kind: AutoRunKind, cfg: MinistryConfig, now: Date): Promise<void> {
    const plan = planOf(cfg, kind, now);
    if (!plan) return;
    const { date, T } = plan, t = now.getTime(), cfgKind = cfg.autoRun[kind];
    if (!eligible(kind, cfgKind.setAt, T)) return;
    const row = await d.runs.get(kind, date), iso = now.toISOString(), hhmm = cfgKind.at!;

    if (t >= T + 120 * MIN) { // missed: no run came in time
      if (row ? !['noticed', 'warned'].includes(row.state) : false) return;
      const won = row ? !!(await d.runs.update(kind, date, { states: ['noticed', 'warned'] }, { state: 'missed' }))
        : await d.runs.insert({ kind, date, state: 'missed', noticedAt: null, warnedAt: null, counts: {} });
      if (won) await missedPush(kind, date);
      return;
    }
    if (kind === 'record') return;

    const text = cfg.autoRun.save.text;
    if (t < T - 15 * MIN) { // look window [T-30m, T-15m)
      if (row) return;
      const c = await d.intake.counts(date);
      if (!(await d.runs.insert({ kind, date, state: 'noticed', noticedAt: iso, warnedAt: null, counts: { needLook: c.needLook } }))) return;
      if (c.needLook > 0) await pushAdmins(kind, date, `${NAME.save} at ${hhmm}: ${c.needLook} need a look first. Tap to open.`);
      await d.intakeRepo.askRefresh(MODE_OF.save, date);
      return;
    }
    // go window [T-15m, T+2h): the first tick warns; the run itself (at >= T, warned 10 minutes) is Task 6
    if (row && row.state !== 'noticed') return;
    const c = await d.intake.counts(date);
    const looked = (row?.counts.needLook ?? 0) > 0; // the look push went only when it had something to say
    const counts = { ...row?.counts, picked: c.save };
    const won = row ? !!(await d.runs.update(kind, date, { states: ['noticed'] }, { state: 'warned', warnedAt: iso, counts }))
      : await d.runs.insert({ kind, date, state: 'warned', noticedAt: null, warnedAt: iso, counts });
    if (!won) return;
    await pushAdmins(kind, date, `${NAME.save} at ${hhmm}: ${c.save} will go${text ? ', then parents texted' : ''}${!looked && c.needLook > 0 ? `, ${c.needLook} need a look` : ''}. Tap to skip.`);
    await d.intakeRepo.askRefresh(MODE_OF.save, date);
  }

  const view = (r: AutoRun, users: User[]): RunView => ({ date: r.date, state: r.state, counts: r.counts, at: r.updatedAt,
    skippedBy: r.state === 'skipped' && r.byUser ? users.find((u) => u.id === r.byUser)?.displayName ?? null : null });

  return {
    async tick(now, _deadline) {
      try {
        await d.runs.prune(new Date(now.getTime() - KEEP_MS).toISOString()); // before anything that needs push config
        const cfg = (await d.settings.getSettings()).ministryConfig;
        for (const kind of KINDS) await schedule(kind, cfg, now);
      } catch {
        await d.errorLog.record({ category: 'server', code: 'auto-run-error', route: 'alerts', count: 1 }).catch(() => {});
      }
    },

    async skip(actor, body) {
      if (!can(actor, 'intake:admin')) throw new ForbiddenError('Only the admin can skip an auto run.');
      const p = SkipBody.safeParse(body);
      if (!p.success) throw new BadRequestError('Only an Auto-save can be skipped.');
      const { kind, date } = p.data;
      const won = await d.runs.update(kind, date, { states: ['noticed', 'warned', 'running', 'saved'] }, { state: 'skipped', byUser: actor.id });
      if (!won) {
        const row = await d.runs.get(kind, date);
        if (!row) throw new NotFoundError('No auto run for that date.');
        return { state: row.state, cancelled: 0, notStopped: 0 };
      }
      // Only ids that reached the outbox can be cancelled (the plan wrote ids before it posted them).
      let cancelled = 0, notStopped = 0;
      const live: string[] = [];
      for (const id of won.ids) if (await d.linkRepo.getAction(id)) live.push(id);
      for (const part of chunks(live, CANCEL_CHUNK)) {
        try {
          const { results } = await d.link.batch(actor, { items: part.map((id) => ({ kind: 'cancel', id })), device: DEVICE });
          for (const r of results) r.outcome === 'cancelled' ? cancelled++ : notStopped++;
        } catch { notStopped += part.length; } // a DB fault: the row is already skipped; say what was not stopped
      }
      return { state: 'skipped', cancelled, notStopped };
    },

    /** Spec 3.6 / Decision 6: what the console's own prompt for this kind and date does while an auto run is due. */
    async promptHold(kind, date) {
      const cfg = (await d.settings.getSettings()).ministryConfig, k = cfg.autoRun[kind];
      if (!k.at || !eligible(kind, k.setAt, instantOf(date, k.at, cfg.structure.timeZone))) return 'pass';
      const row = await d.runs.get(kind, date);
      if (!row || ['noticed', 'warned', 'running', 'saved'].includes(row.state)) return 'wait';
      return row.state === 'done' ? 'done' : 'pass';
    },

    async state() {
      const [save, record, users] = await Promise.all([d.runs.latest('save'), d.runs.latest('record'), d.users.findAll()]);
      return { save: save ? view(save, users) : null, record: record ? view(record, users) : null };
    },
  };
}
