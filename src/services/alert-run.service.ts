// Leader alerts scheduler (spec 5.2 d). One run serves POST /sync/alerts (console, every 15 min) and GET /sync/alerts
// (Vercel cron). Each kind plans its items; the run claims each (kind, key, leader) in alert_sends BEFORE sending, so
// overlapping runs send once (at-most-once: a failed push after the claim is lost, a repeat never happens).
// Except the admins' health and silent kinds: a send that failed and reached nobody gives the claim back for the next run.
import type { NoticePushSub } from '../core/entities/notice';
import type { User, Actor } from '../core/entities/user';
import type { Leader } from '../core/entities/leader';
import type { Modules } from '../core/ministry-config';
import type { IAlertSendRepository, ILeaderRepository, INoticePushRepository, ISettingsRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import type { ErrorLogService } from './error-log.service';
import { can, leaderInScope, receivesAlertKind, seesAll, type StructureScope } from './access-control';
import { readVapid, sendToSubs, webPushSender, type PushSender } from './push-send';

// L1 (F-05): every push kind of the round. Lanes do not widen these unions again.
export type AlertKindName = 'bday' | 'lgrem' | 'consentText' | 'consentRecord' | 'dnc' | 'newp_assign' | 'dnc_lift' | 'newp' | 'newp_nudge' | 'newp_follow' | 'silent' | 'health';
/** Claimed per (kind, key, leader) in alert_sends. A key must name the event (a date or event id): the ledgers are pruned
 *  at 30 days, so a standing-state key (a student id alone) re-sends after the prune (review X5). Same for OnceKind. */
export type PerLeaderKind = 'bday' | 'lgrem' | 'dnc' | 'newp_assign';
/** Claimed once per (kind, key) in prompt_sends. */
export type OnceKind = 'consentText' | 'consentRecord' | 'silent' | 'dnc_lift' | 'newp' | 'newp_nudge' | 'newp_follow' | 'health';
/** The kinds POST /sync/alerts runs on every trigger; lanes append theirs in their merge. The cron keeps ['bday']. */
export const ALWAYS_RUN_KINDS: AlertKindName[] = ['bday', 'lgrem', 'dnc', 'dnc_lift', 'newp', 'newp_assign', 'newp_nudge', 'newp_follow', 'health']; // L2 T24: dnc, dnc_lift; L5 T9: newp*; rev 32: health
/** Consent automation: a prompt the console says is due now (Fri 19:45 text, Fri 06:30 record), counts only. */
export interface Due { kind: 'consentText' | 'consentRecord'; date: string; counts: { save: number; text: number; record: number; assume: number; move: number; held: number } }
export type Skip = 'window' | 'push-off' | 'module-off' | 'stale' | null;
export interface Counts { leaders: number; sent: number; failed: number; skipped: Skip; hidden?: number; unlinked?: number }
/** A subscription that may receive leader alerts (S6): leader picked and active, user active with notice:alerts. */
export type EligibleSub = NoticePushSub & { user: User };
export interface AlertCtx { now: Date; tz: string; modules: Modules; structure: StructureScope & { gradeLabel: string; serviceDayOfWeek: number; timeZone: string }; leaders: Leader[]; subs: EligibleSub[]; lgPauseUntil?: string;
  /** Subs of active users with notice:alerts + intake:admin, leader picked or not (the consent prompts). */
  admins: NoticePushSub[]; due: Due[];
  /** L1: subs of active users with notice:alerts, leader picked or not (login-wide kinds). Includes admin and all-quad
   *  oversight; a quad-scoped kind (newp*) filters with `cohortScoped` + quad (review N1). */
  logins: EligibleSub[];
  /** L1: subs of active junior leaders on their own leader (only newp_assign and newp_follow read it; `subs` never holds a junior). */
  juniorSubs: EligibleSub[] }
/** One leader's alert; `subs` already filtered by the kind (its pref, visibility). */
/** `once`: claimed once per (kind, key) for everyone (prompt_sends), not per leader; leaderId is then ''. */
export interface AlertItem { key: string; leaderId: string; subs: NoticePushSub[]; payload: object; once?: true }
export interface AlertKind {
  kind: AlertKindName;
  plan(ctx: AlertCtx): Promise<{ skipped: Skip; items: AlertItem[]; hidden?: number; unlinked?: number }>;
}

export const ALERT_BUDGET_MS = 40_000; // Vercel caps the function at 60 s; stop claiming well before.
const KEEP_MS = 30 * 86_400_000;

export interface AlertRunDeps {
  subs: Pick<INoticePushRepository, 'findAll' | 'delete'>;
  users: Pick<IUserRepository, 'findAll'>;
  leaders: Pick<ILeaderRepository, 'findAll'>;
  settings: Pick<ISettingsRepository, 'getSettings'>;
  claims: IAlertSendRepository;
  sender?: PushSender;
  env?: Record<string, string | undefined>;
  errorLog: Pick<ErrorLogService, 'record'>;
  clock?: () => number;
}

/** Subs of active users with notice:alerts AND intake:admin, leader picked or not (the consent prompts, the auto run's pushes). */
export function adminSubs(subs: NoticePushSub[], users: User[]): NoticePushSub[] {
  const userById = new Map(users.map((u) => [u.id, u]));
  return subs.filter((s) => { const u = userById.get(s.userId);
    return !!u && u.status === 'active' && can(u as unknown as Actor, 'notice:alerts') && can(u as unknown as Actor, 'intake:admin'); });
}

/** Subs the leader alerts may use. Review X2: the "I am" pick must be in the login's scope, checked at send time (a later
 *  quad move drops it out). Shared with Login activity > Leaders, so "On" there means a push would really go. */
export function leaderSubs(subs: NoticePushSub[], users: User[], leaders: Leader[], structure: StructureScope): EligibleSub[] {
  const userById = new Map(users.map((u) => [u.id, u]));
  const active = new Map(leaders.filter((l) => l.active).map((l) => [l.id, l]));
  return subs.flatMap((s) => {
    const l = s.leaderId ? active.get(s.leaderId) : undefined;
    const u = l ? userById.get(s.userId) : undefined;
    if (!l || !u || u.status !== 'active' || !can(u as unknown as Actor, 'notice:alerts')) return [];
    return seesAll(u) || leaderInScope(u as unknown as Actor, l, structure) ? [{ ...s, user: u }] : [];
  });
}
/** Subs of active junior leaders on their own leader. */
export function juniorLeaderSubs(subs: NoticePushSub[], users: User[], leaders: Leader[]): EligibleSub[] {
  const userById = new Map(users.map((u) => [u.id, u]));
  const active = new Set(leaders.filter((l) => l.active).map((l) => l.id));
  return subs.flatMap((s) => {
    const u = userById.get(s.userId);
    return u && u.status === 'active' && u.role === 'leader' && !!s.leaderId && s.leaderId === u.leaderId && active.has(s.leaderId)
      && receivesAlertKind(u, 'newp_assign') ? [{ ...s, user: u }] : [];
  });
}

export type AlertRun = { run(now: Date, which: AlertKindName[], due?: Due[], budgetMs?: number): Promise<Partial<Record<AlertKindName, Counts>>> };

export function makeAlertRun(deps: AlertRunDeps, kinds: AlertKind[]): AlertRun {
  const clock = deps.clock ?? Date.now;
  const sender = deps.sender ?? webPushSender;
  return {
    async run(now, which, due = [], budgetMs = ALERT_BUDGET_MS) {
      const start = clock();
      const todo = kinds.filter((k) => which.includes(k.kind));
      const out: Partial<Record<AlertKindName, Counts>> = {};
      if (!todo.length) return out;
      const vapid = readVapid(deps.env ?? process.env);
      const cfg = (await deps.settings.getSettings()).ministryConfig;
      const off: Skip = !vapid ? 'push-off' : cfg.modules.notices !== 'on' ? 'module-off' : null;
      if (off) {
        for (const k of todo) out[k.kind] = { leaders: 0, sent: 0, failed: 0, skipped: off };
        return out;
      }
      await deps.claims.prune(new Date(now.getTime() - KEEP_MS));
      const [users, leaders, subs] = await Promise.all([deps.users.findAll(), deps.leaders.findAll(), deps.subs.findAll()]);
      const userById = new Map(users.map((u) => [u.id, u]));
      const eligible = leaderSubs(subs, users, leaders, cfg.structure);
      const logins: EligibleSub[] = subs.flatMap((s) => {
        const u = userById.get(s.userId);
        return u && u.status === 'active' && receivesAlertKind(u, 'newp') ? [{ ...s, user: u }] : []; // + a Student leader with a quad
      });
      const juniorSubs = juniorLeaderSubs(subs, users, leaders);
      const admins = adminSubs(subs, users);

      let failedAll = 0;
      for (const k of todo) {
        const p = await k.plan({ now, tz: cfg.structure.timeZone, modules: cfg.modules, structure: cfg.structure, lgPauseUntil: cfg.lifegroupReminders?.pauseUntil, leaders, subs: eligible, admins, due, logins, juniorSubs });
        const c: Counts = { leaders: 0, sent: 0, failed: 0, skipped: p.skipped };
        if (p.hidden !== undefined) c.hidden = p.hidden;
        if (p.unlinked !== undefined) c.unlinked = p.unlinked;
        const reached = new Set<string>();
        for (const it of p.items) {
          if (clock() - start > budgetMs) break; // the rest stay unclaimed for the next run
          const won = it.once ? await deps.claims.claimOnce(k.kind as OnceKind, it.key) : await deps.claims.claim(k.kind as PerLeaderKind, it.key, it.leaderId);
          if (!won) continue;
          const r = await sendToSubs(it.subs, JSON.stringify(it.payload), { sender, vapid: vapid!, repo: deps.subs });
          c.sent += r.sent;
          c.failed += r.failed;
          if (r.sent) reached.add(it.leaderId);
          // ponytail: no retry cap, it ends when a send works or the problem clears. A release that fails leaves the claim.
          else if (r.failed && (k.kind === 'health' || k.kind === 'silent')) await deps.claims.releaseOnce(k.kind, it.key).catch(() => {});
        }
        c.leaders = reached.size;
        failedAll += c.failed;
        out[k.kind] = c;
      }
      // Counts only, never a name.
      if (failedAll) await deps.errorLog.record({ category: 'server', code: 'ALERT_PUSH_FAILED', route: 'alerts', count: failedAll });
      return out;
    },
  };
}
