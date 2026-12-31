// Remembered phones on Postgres (0080). touch and setPw only update: a removed phone never comes back.
import type { SqlClient } from './client';
import { toIso } from './client';
import type { IRememberedPhoneRepository } from '../interfaces/entity-repositories';
import { PHONE_IDLE_MS, PHONE_MAX_MS, type RememberedPhone } from '../../core/entities/remembered-phone';

const fromRow = (r: Record<string, unknown>): RememberedPhone => ({
  id: r['id'] as string, userId: r['user_id'] as string, secretHash: r['secret_hash'] as string, pw: r['pw'] as string,
  deviceId: (r['device_id'] as string | null) ?? null, label: r['label'] as string,
  createdAt: toIso(r['created_at']), lastUsedAt: toIso(r['last_used_at']),
});

export class SupabaseRememberedPhoneRepository implements IRememberedPhoneRepository {
  constructor(private sql: SqlClient) {}
  async find(id: string): Promise<RememberedPhone | null> {
    const [r] = await this.sql`select * from remembered_phones where id = ${id}`;
    return r ? fromRow(r) : null;
  }
  async findAll(): Promise<RememberedPhone[]> { return (await this.sql`select * from remembered_phones`).map(fromRow); }
  async add(p: RememberedPhone): Promise<void> {
    await this.sql`insert into remembered_phones (id, user_id, secret_hash, pw, device_id, label, created_at, last_used_at)
      values (${p.id}, ${p.userId}, ${p.secretHash}, ${p.pw}, ${p.deviceId}, ${p.label}, ${p.createdAt}, ${p.lastUsedAt})`;
  }
  async touch(id: string, at: string): Promise<boolean> {
    return (await this.sql`update remembered_phones set last_used_at = ${at} where id = ${id} returning id`).length > 0;
  }
  async setPw(id: string, pw: string): Promise<void> {
    await this.sql`update remembered_phones set pw = ${pw} where id = ${id}`;
  }
  async remove(id: string): Promise<boolean> {
    return (await this.sql`delete from remembered_phones where id = ${id} returning id`).length > 0;
  }
  /** `for update` first: a subscribe that crosses this holds a key lock on the phone through its foreign key, so its row either
   *  lands before (and is deleted here) or fails on the key after. */
  async removeWithAlerts(id: string): Promise<boolean> {
    return this.sql.begin(async (tx) => {
      if (!(await tx`select id from remembered_phones where id = ${id} for update`).length) return false;
      await tx`delete from notice_push_subscriptions where phone_id = ${id}`;
      await tx`delete from remembered_phones where id = ${id}`;
      return true;
    });
  }
  async removeForUser(userId: string): Promise<void> { await this.sql`delete from remembered_phones where user_id = ${userId}`; }
  /** The same rule as phoneEndsAt() <= now. */
  async removeEnded(userId: string, now: number): Promise<void> {
    await this.sql`delete from remembered_phones where user_id = ${userId}
      and (last_used_at <= ${new Date(now - PHONE_IDLE_MS).toISOString()} or created_at <= ${new Date(now - PHONE_MAX_MS).toISOString()})`;
  }
}
