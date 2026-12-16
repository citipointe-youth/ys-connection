// Login activity > Leaders: which leaders have picked their name on a phone, when it last signed in, and whether alerts reach them.
// Admin only. A pick is self-declared, so this is a "who needs help" list, not proof of who used the app.
import type { Actor, LoginDevice } from '../core/entities/user';
import type { Quad } from '../core/types/enums';
import type { IConnectionRepository, ILeaderRepository, INoticePushRepository, ISettingsRepository, IStudentRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import { juniorLeaderSubs, leaderSubs } from './alert-run.service';
import { assertCan, leaderQuads } from './access-control';

const DAY = 86_400_000;
/** A phone with nobody picked and not seen for this long is left out (reinstalls and cleared browsers leave old entries). */
const LOOSE_DAYS = 60;

/** 'unknown' = alerts are not on and the phone has not signed in since it started saying why. */
export type LeaderAlerts = 'on' | 'wrong-login' | 'home-screen' | 'blocked' | 'unsupported' | 'off' | 'not-set-up' | 'unknown';
export interface ActivityPhone { label: string; login: string; last: string }
export interface LeaderActivityRow { id: string; name: string; quad: Quad | null; students: number;
  /** A phone (or an alerts subscription) currently has this leader picked. */
  picked: boolean; last: string | null; alerts: LeaderAlerts | null; phones: ActivityPhone[] }
export interface LeaderActivity { leaders: LeaderActivityRow[]; loose: ActivityPhone[]; /** Active leaders left out: no students. */ noStudents: number }

type Phone = ActivityPhone & Pick<LoginDevice, 'notif' | 'home'> & { iam: string | null; shared: boolean };

const reason = (p: Phone | undefined): LeaderAlerts =>
  !p?.notif ? 'unknown'
    : p.home === false ? 'home-screen' // first: iPhone Safari can't ask at all
    : ({ denied: 'blocked', none: 'unsupported', granted: 'off', default: 'not-set-up' } as const)[p.notif];

export interface LeaderActivityDeps {
  users: Pick<IUserRepository, 'findAll'>; leaders: Pick<ILeaderRepository, 'findAll'>; students: Pick<IStudentRepository, 'findAll'>;
  connections: Pick<IConnectionRepository, 'findAll'>; settings: Pick<ISettingsRepository, 'getSettings'>;
  link: Pick<ILinkRepository, 'listLog'>; subs: Pick<INoticePushRepository, 'findAll'>; now?: () => Date;
}

export function makeLeaderActivityService(d: LeaderActivityDeps) {
  const now = d.now ?? (() => new Date());
  return {
    async list(actor: Actor): Promise<LeaderActivity> {
      assertCan(actor, 'admin:manage');
      const t = now().getTime();
      const [allUsers, leaders, students, connections, subs, settings, log] = await Promise.all([
        d.users.findAll(), d.leaders.findAll(), d.students.findAll(), d.connections.findAll(), d.subs.findAll(), d.settings.getSettings(),
        // ponytail: no index on event; read only when this screen opens. Add one if it gets slow.
        d.link.listLog({ from: new Date(t - 400 * DAY).toISOString(), to: new Date(t + DAY).toISOString(), event: 'identity', limit: 5000 }),
      ]);
      const structure = settings.ministryConfig.structure;
      const users = allUsers.filter((u) => u.status === 'active' && u.role !== 'checkin');
      const userById = new Map(users.map((u) => [u.id, u]));
      // An admin's phone previewing a login logs picks under that login with no sign-in to it: not a leader's phone.
      const adminPhones = new Set(users.filter((u) => u.role === 'admin').flatMap((u) => (u.loginDevices ?? []).map((x) => x.id)));

      // The current pick per phone + login: the newer of what it said at sign-in and the last logged "I am" change.
      const lastPick = new Map<string, (typeof log)[number]>();
      for (const r of log) { // newest first
        const k = `${r.userId}|${r.deviceId}`;
        if (r.deviceId && r.deviceId !== 'unknown' && !lastPick.has(k)) lastPick.set(k, r);
      }
      const phones = new Map<string, Phone>(); // by phone id: the login used last owns the phone
      const add = (userId: string, id: string, dev: LoginDevice | undefined, pick: (typeof log)[number] | undefined) => {
        const u = userById.get(userId);
        if (!u || (!dev && u.role !== 'admin' && adminPhones.has(id))) return;
        const last = dev && (!pick || dev.last > pick.at) ? dev.last : pick!.at;
        const prev = phones.get(id);
        if (prev && prev.last >= last) return;
        const said = dev && dev.iam !== undefined && (!pick || dev.last > pick.at) ? dev.iam : pick?.leaderId ?? null;
        phones.set(id, { label: dev?.label || pick?.deviceLabel || 'Unknown device', login: u.displayName, last,
          notif: dev?.notif, home: dev?.home, iam: u.role === 'leader' ? u.leaderId ?? null : said, shared: u.role === 'quad' });
      };
      for (const u of users) for (const dev of u.loginDevices ?? []) add(u.id, dev.id, dev, lastPick.get(`${u.id}|${dev.id}`));
      for (const r of lastPick.values()) {
        if (!userById.get(r.userId)?.loginDevices?.some((x) => x.id === r.deviceId)) add(r.userId, r.deviceId!, undefined, r);
      }

      const byLast = [...phones.values()].sort((a, b) => (a.last < b.last ? 1 : -1));
      const out = ({ label, login, last }: Phone): ActivityPhone => ({ label, login, last });
      const on = new Set([...leaderSubs(subs, users, leaders, structure), ...juniorLeaderSubs(subs, users, leaders)].map((s) => s.leaderId));
      const subbed = new Set(subs.filter((s) => userById.has(s.userId)).map((s) => s.leaderId));
      const current = new Set(students.map((s) => s.id));
      const count = new Map<string, number>();
      for (const c of connections) if (current.has(c.studentId)) count.set(c.leaderId, (count.get(c.leaderId) ?? 0) + 1);

      const active = leaders.filter((l) => l.active);
      const rows = active.filter((l) => count.has(l.id)).map((l): LeaderActivityRow => {
        const mine = byLast.filter((p) => p.iam === l.id);
        const picked = mine.length > 0 || subbed.has(l.id);
        return { id: l.id, name: l.fullName, quad: leaderQuads(l, structure)[0] ?? null, students: count.get(l.id)!, picked, last: mine[0]?.last ?? null,
          alerts: !picked ? null : on.has(l.id) ? 'on' : subbed.has(l.id) ? 'wrong-login' : reason(mine[0]), phones: mine.map(out) };
      });
      return { leaders: rows, loose: byLast.filter((p) => p.shared && !p.iam && Date.parse(p.last) > t - LOOSE_DAYS * DAY).map(out), noStudents: active.length - rows.length };
    },
  };
}
export type LeaderActivityService = ReturnType<typeof makeLeaderActivityService>;
