import { createHash } from 'node:crypto';
import { z } from 'zod';
import { generateId } from '../utils/id';
import { assertCan, cohortScoped, isQuadOversight, leaderInScope, quadAlertLogin, receivesNoticePush, seesAll } from './access-control';
import type { ILeaderRepository, INoticePushRepository, INoticeRepository, IRememberedPhoneRepository, ISettingsRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import { alertModuleOn } from '../core/module-tree';
import { NOTICE_QUADS, type Notice } from '../core/entities/notice';
import type { Actor } from '../core/entities/user';
import { AppError, BadRequestError, ConflictError, ForbiddenError, NotFoundError, ModuleDisabledError, UnauthorizedError } from '../core/errors/app-error';
import type { ErrorLogService } from './error-log.service';
import { readVapid, sendToSubs, webPushSender, type PushSender } from './push-send';

export type { PushSender, Vapid } from './push-send';

export const NOTICE_HISTORY_DAYS = 30;

const SendSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(1000),
  recipients: z.array(z.enum(NOTICE_QUADS)).min(1).max(4),
  requestId: z.string().uuid().optional(), // D3: the phone's id for this send; a resend returns the first notice
});

const SubscribeSchema = z.object({
  endpoint: z.string().url().startsWith('https://').max(1000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  leaderId: z.string().uuid().nullable().optional(),
  prefs: z.object({ bday: z.boolean(), lgrem: z.boolean() }).partial().optional(),
});
const UnsubscribeSchema = z.object({ endpoint: z.string().min(1).max(1000) });

export interface NoticePushDeps {
  subs: INoticePushRepository;
  users: Pick<IUserRepository, 'findAll'>;
  leaders: Pick<ILeaderRepository, 'findAll' | 'findById'>;
  phones?: Pick<IRememberedPhoneRepository, 'find'>;
  errorLog?: Pick<ErrorLogService, 'record'>;
  sender?: PushSender;
  env?: Record<string, string | undefined>;
}

const subId = (endpoint: string) => createHash('sha256').update(endpoint).digest('hex').slice(0, 32);

/** The notification text: first line of the notice (its title), ~120 chars. Nothing else from the notice goes out. */
export function pushPayload(n: Pick<Notice, 'title'>): string {
  const line = n.title.replace(/\s+/g, ' ').trim();
  return JSON.stringify({ title: 'New notice', body: line.length > 120 ? line.slice(0, 119) + '…' : line, screen: 'notices' });
}

export interface NoticeService {
  /** Last 30 days, newest first; the feed read rule (L1 T9, docs/areas/notices-prayers.md). */
  list(actor: Actor, opts?: { leaderId?: string }): Promise<Notice[]>;
  send(actor: Actor, input: unknown): Promise<Notice>;
  remove(actor: Actor, id: string): Promise<void>;
  /** `publicKey` null = VAPID env not set (alerts aren't set up yet). With `endpoint`, also this login's own device state. */
  pushConfig(actor: Actor, endpoint?: string): Promise<{ publicKey: string | null; leaderId?: string | null; prefs?: { bday: boolean; lgrem: boolean };
    modules: { birthdayAlerts: boolean; lifegroupReminders: boolean } }>;
  /** `leaderId` = what was saved (null for a missing, unknown or inactive leader). */
  subscribe(actor: Actor, input: unknown): Promise<{ ok: true; leaderId: string | null }>;
  unsubscribe(actor: Actor, input: unknown): Promise<{ ok: true }>;
}

export function makeNoticeService(
  repo: INoticeRepository, settingsRepo?: ISettingsRepository, now: () => Date = () => new Date(), push?: NoticePushDeps,
): NoticeService {
  const env = push?.env ?? process.env;
  const sender = push?.sender ?? webPushSender;

  // After the insert. Never throws: a failed alert must not fail the send. Logs a fixed code only, never a notice or person.
  async function pushNotice(n: Notice): Promise<void> {
    const v = readVapid(env);
    if (!push || !v) return;
    let failed = 0;
    try {
      const users = new Map((await push.users.findAll()).map((u) => [u.id, u]));
      const targets = (await push.subs.findAll()).filter((s) => { const u = users.get(s.userId); return !!u && receivesNoticePush(u, n.recipients); });
      failed += (await sendToSubs(targets, pushPayload(n), { sender, vapid: v, repo: push.subs })).failed;
    } catch { failed++; }
    if (failed) await push.errorLog?.record({ category: 'server', code: 'PUSH_FAILED', route: 'POST /notices', count: failed });
  }

  // Off by default: compose, delete, admin notices and push answer 404 (ModuleDisabledError); stored notices are kept.
  // System feed rows (kind != 'notice') are listed whatever the module says (L1 decision 4).
  async function moduleOn(): Promise<boolean> {
    return !settingsRepo || (await settingsRepo.getSettings()).ministryConfig.modules.notices === 'on';
  }
  async function assertOn(): Promise<void> {
    if (!(await moduleOn())) throw new ModuleDisabledError('Notices');
  }
  const ownQuadOnly = (actor: Actor, recipients: readonly string[]) => recipients.length === 1 && recipients[0] === actor.quad;
  return {
    async list(actor, opts) {
      if (opts?.leaderId && !z.string().uuid().safeParse(opts.leaderId).success) throw new BadRequestError('leaderId must be a leader id.'); // review S2
      const settings = settingsRepo ? await settingsRepo.getSettings() : null; // review N2: one read
      const on = !settings || settings.ministryConfig.modules.notices === 'on';
      const since = new Date(now().getTime() - NOTICE_HISTORY_DAYS * 86_400_000).toISOString();
      // ponytail: every row of the last 30 days, filtered in JS; push the recipient filter into SQL past a few thousand rows.
      const all = await repo.findSince(since);
      const quad = quadAlertLogin(actor, actor.quad ?? '') ? actor.quad : null; // a quad login, quad oversight, or a Student leader with that quad
      // A leader row for a non-junior login: only the leader it names in ?leaderId, and only one in its scope (no ID-check
      // extras, so never another quad's DNC row). Junior leaders: their own leader; the param is ignored.
      let leaderId: string | null = null;
      if (actor.role === 'leader') leaderId = actor.leaderId ?? null;
      else if (opts?.leaderId && push && cohortScoped(actor)) {
        const l = await push.leaders.findById(opts.leaderId);
        if (l && leaderInScope(actor, l, settings?.ministryConfig.structure)) leaderId = l.id;
      }
      return all.filter((n) => {
        if (n.kind === 'notice') return on && (seesAll(actor) || (!!quad && n.recipients.includes(quad)));
        if (n.toUserId) return n.toUserId === actor.id;
        if (n.toLeaderId) return n.toLeaderId === leaderId;
        return !!quad && n.recipients.includes(quad); // review M1: by quad, never through seesAll
      });
    },
    async send(actor, input) {
      await assertOn();
      assertCan(actor, 'notice:write');
      const d = SendSchema.parse(input);
      if (isQuadOversight(actor) && !ownQuadOnly(actor, [...new Set(d.recipients)])) throw new ForbiddenError('You can send to your own group only.');
      if (d.requestId) {
        const dup = await repo.findById(d.requestId);
        if (dup && dup.senderId !== actor.id) throw new ConflictError('This send id is already used. Send again.'); // never another sender's notice
        if (dup) return dup;
      }
      const saved = await repo.save({
        id: d.requestId ?? generateId(), title: d.title, body: d.body, recipients: [...new Set(d.recipients)],
        senderId: actor.id, senderName: actor.displayName, createdAt: now().toISOString(), kind: 'notice', toLeaderId: null, toUserId: null, key: null, ref: null,
      });
      await pushNotice(saved);
      return saved;
    },
    async remove(actor, id) {
      await assertOn();
      assertCan(actor, 'notice:write');
      const n = await repo.findById(id);
      if (!n || n.kind !== 'notice') throw new NotFoundError('Notice not found');
      if (isQuadOversight(actor) && !ownQuadOnly(actor, n.recipients)) throw new ForbiddenError("You can remove your own group's notices only.");
      if (!(await repo.delete(id))) throw new NotFoundError('Notice not found');
    },
    async pushConfig(actor, endpoint) {
      await assertOn();
      if (actor.role !== 'leader') assertCan(actor, 'notice:alerts'); // L1 (G1-10): a junior leader may push its own assignments
      const publicKey = (push && readVapid(env)?.publicKey) || null;
      const mine = typeof endpoint === 'string' && endpoint && push ? await push.subs.findById(subId(endpoint)) : null;
      const m = settingsRepo ? (await settingsRepo.getSettings()).ministryConfig.modules : null;
      const modules = { birthdayAlerts: !!m && alertModuleOn(m, 'birthdayAlerts'), lifegroupReminders: !!m && alertModuleOn(m, 'lifegroupReminders') };
      return mine?.userId === actor.id ? { publicKey, leaderId: mine.leaderId, prefs: { bday: mine.bdayOn, lgrem: mine.lgremOn }, modules } : { publicKey, modules };
    },
    async subscribe(actor, input) {
      await assertOn();
      if (actor.role !== 'leader') assertCan(actor, 'notice:alerts'); // L1 (G1-10): a junior leader may push its own assignments
      if (!push || !readVapid(env)) throw new AppError('PUSH_OFF', "Alerts aren't set up yet.", 503);
      const d = SubscribeSchema.parse(input);
      const id = subId(d.endpoint);
      const old = await push.subs.findById(id);
      // An unknown or inactive leader saves null; so does a missing one, so a new login never inherits the last pick.
      // L1 (G1-10): a junior leader's device is always on its own leader, whatever the body says.
      const want = actor.role === 'leader' ? actor.leaderId ?? null : d.leaderId;
      const leaderId = want && (await push.leaders.findAll()).some((l) => l.id === want && l.active) ? want : null;
      // 0080: so removing that phone stops its alerts. A removed phone's token still answers for up to a minute: refuse it,
      // or an unlinked row would keep sending names to a lost phone. Its own row that no Remove can find goes too.
      // Null is only for a session that names no phone (Preview, tokens from before 0080).
      const phoneId = actor.phoneId ?? null;
      const refuse = async (): Promise<never> => {
        if (old?.userId === actor.id && (!old.phoneId || old.phoneId === phoneId)) await push.subs.delete(id);
        throw new UnauthorizedError('Please sign in again.');
      };
      if (phoneId && !(await push.phones?.find(phoneId))) await refuse();
      // Same device, new login: the row moves to whoever subscribed last.
      await push.subs.save({
        id, userId: actor.id, endpoint: d.endpoint, p256dh: d.keys.p256dh, auth: d.keys.auth, createdAt: now().toISOString(), leaderId, phoneId,
        bdayOn: d.prefs?.bday ?? old?.bdayOn ?? true, lgremOn: d.prefs?.lgrem ?? old?.lgremOn ?? true,
      }).catch((e: { code?: string; constraint_name?: string }) => {
        // Removed since the check above. Only the phone's own key: a leader deleted meanwhile is not a reason to sign anyone out.
        if (e.code === '23503' && e.constraint_name === 'notice_push_subscriptions_phone_id_fkey') return refuse();
        throw e;
      });
      return { ok: true, leaderId };
    },
    // Not module-gated: turning alerts off always works.
    async unsubscribe(actor, input) {
      if (actor.role !== 'leader') assertCan(actor, 'notice:alerts'); // L1 (G1-10): a junior leader may push its own assignments
      const d = UnsubscribeSchema.parse(input);
      const id = subId(d.endpoint);
      if (push && (await push.subs.findById(id))?.userId === actor.id) await push.subs.delete(id);
      return { ok: true };
    },
  };
}
