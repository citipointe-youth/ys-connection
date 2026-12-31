// Login activity: the admin sees and removes one signed-in phone (0080). Rows are built field by field, so secretHash, pw
// and deviceId never leave the server.
import { z } from 'zod';
import type { Actor } from '../core/entities/user';
import { phoneEndsAt } from '../core/entities/remembered-phone';
import { USER_ROLES } from '../core/types/enums';
import { NotFoundError } from '../core/errors/app-error';
import type { ILeaderRepository, INoticePushRepository, IRememberedPhoneRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import { assertCan, isDoor } from './access-control';
import { passwordFingerprint } from './auth.service';

export interface SignedInPhone {
  id: string; userId: string; login: string;
  /** The leader picked on that phone, or the Student leader login's own. */
  leaderId: string | null; leaderName: string | null;
  label: string; signedInAt: string; lastUsedAt: string;
}

export interface PhoneDeps {
  phones: IRememberedPhoneRepository; users: Pick<IUserRepository, 'findAll'>; leaders: Pick<ILeaderRepository, 'findAll'>;
  subs: Pick<INoticePushRepository, 'findAll' | 'delete'>; now?: () => number;
}

export function makePhoneService(d: PhoneDeps) {
  const now = d.now ?? Date.now;
  return {
    /** Newest use first. A phone that can no longer renew is left out (the same rule as auth.service renew). */
    async list(actor: Actor): Promise<SignedInPhone[]> {
      assertCan(actor, 'admin:manage');
      const [phones, users, leaders] = await Promise.all([d.phones.findAll(), d.users.findAll(), d.leaders.findAll()]);
      const userById = new Map(users.map((u) => [u.id, u]));
      const names = new Map(leaders.map((l) => [l.id, l.fullName]));
      const t = now();
      return phones.flatMap((p): SignedInPhone[] => {
        const u = userById.get(p.userId);
        if (!u || u.status !== 'active' || !(USER_ROLES as readonly string[]).includes(u.role) || isDoor(u)
          || phoneEndsAt(p) <= t || p.pw !== passwordFingerprint(u.passwordHash)) return [];
        const iam = u.role === 'leader' ? u.leaderId : u.loginDevices?.find((x) => x.id === p.deviceId)?.iam;
        const leaderId = iam && names.has(iam) ? iam : null;
        return [{ id: p.id, userId: u.id, login: u.displayName, leaderId, leaderName: leaderId && names.get(leaderId)!,
          label: p.label || 'Unknown device', signedInAt: p.createdAt, lastUsedAt: p.lastUsedAt }];
      }).sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
    },

    async remove(actor: Actor, id: string): Promise<{ ok: true }> {
      assertCan(actor, 'admin:manage');
      // Postgres throws on a non-uuid id.
      if (!z.string().uuid().safeParse(id).success || !(await d.phones.find(id))) throw new NotFoundError('Phone not found');
      // The alerts first: removing the phone empties their phone_id, and they could not be found after it.
      for (const s of await d.subs.findAll()) if (s.phoneId === id) await d.subs.delete(s.id);
      await d.phones.remove(id);
      return { ok: true };
    },
  };
}
export type PhoneService = ReturnType<typeof makePhoneService>;
