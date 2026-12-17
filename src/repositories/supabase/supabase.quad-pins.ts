// Quad leader PINs on Postgres (0076). Every write is one statement: the try counter is the guessing limit.
import type { SqlClient } from './client';
import { toIso } from './client';
import type { IQuadPinRepository } from '../interfaces/entity-repositories';
import { PIN_MAX_TRIES, type QuadPin } from '../../core/entities/quad-pin';

const fromRow = (r: Record<string, unknown>): QuadPin => ({
  userId: r['user_id'] as string, pinHash: r['pin_hash'] as string, failed: Number(r['failed']), updatedAt: toIso(r['updated_at']),
});

export class SupabaseQuadPinRepository implements IQuadPinRepository {
  constructor(private sql: SqlClient) {}
  async init(): Promise<void> {}
  async find(userId: string): Promise<QuadPin | null> {
    const [r] = await this.sql`select * from quad_pins where user_id = ${userId}`;
    return r ? fromRow(r) : null;
  }
  async findAll(): Promise<QuadPin[]> { return (await this.sql`select * from quad_pins`).map(fromRow); }
  async set(userId: string, pinHash: string): Promise<void> {
    await this.sql`insert into quad_pins (user_id, pin_hash) values (${userId}, ${pinHash})
      on conflict (user_id) do update set pin_hash = excluded.pin_hash, failed = 0, updated_at = now()`;
  }
  async clear(userId: string): Promise<void> { await this.sql`delete from quad_pins where user_id = ${userId}`; }
  /** The row lock makes parallel tries queue, and each one re-checks `failed` after the one before it. */
  async countTry(userId: string): Promise<QuadPin | null> {
    const [r] = await this.sql`update quad_pins set failed = failed + 1
      where user_id = ${userId} and failed < ${PIN_MAX_TRIES} returning *`;
    return r ? fromRow(r) : null;
  }
  async clearTries(userId: string, pinHash: string): Promise<void> {
    await this.sql`update quad_pins set failed = 0 where user_id = ${userId} and pin_hash = ${pinHash}`;
  }
  async change(userId: string, oldHash: string, newHash: string): Promise<boolean> {
    return (await this.sql`update quad_pins set pin_hash = ${newHash}, failed = 0, updated_at = now()
      where user_id = ${userId} and pin_hash = ${oldHash} returning user_id`).length > 0;
  }
}
