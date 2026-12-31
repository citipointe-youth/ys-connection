import type { IRememberedPhoneRepository } from '../interfaces/entity-repositories';
import { phoneEndsAt, type RememberedPhone } from '../../core/entities/remembered-phone';

// Each change to the rows runs without an await in the middle, so it is atomic here as the single statements are in Postgres.
export class InMemoryRememberedPhoneRepository implements IRememberedPhoneRepository {
  private rows = new Map<string, RememberedPhone>();
  /** `onGone` copies what Postgres does to rows that point at a deleted phone. */
  constructor(private onGone: (ids: string[]) => Promise<void> = async () => {}) {}
  private async drop(gone: (r: RememberedPhone) => boolean): Promise<void> {
    const ids = [...this.rows.values()].filter(gone).map((r) => r.id);
    for (const id of ids) this.rows.delete(id);
    await this.onGone(ids);
  }
  async find(id: string): Promise<RememberedPhone | null> { const r = this.rows.get(id); return r ? { ...r } : null; }
  async findAll(): Promise<RememberedPhone[]> { return [...this.rows.values()].map((r) => ({ ...r })); }
  async add(p: RememberedPhone): Promise<void> { this.rows.set(p.id, { ...p }); }
  async touch(id: string, at: string): Promise<boolean> {
    const r = this.rows.get(id);
    if (r) r.lastUsedAt = at;
    return !!r;
  }
  async setPw(id: string, pw: string): Promise<void> {
    const r = this.rows.get(id);
    if (r) r.pw = pw;
  }
  async remove(id: string): Promise<boolean> {
    const had = this.rows.has(id);
    await this.drop((r) => r.id === id);
    return had;
  }
  async removeForUser(userId: string): Promise<void> { await this.drop((r) => r.userId === userId); }
  async removeEnded(userId: string, now: number): Promise<void> { await this.drop((r) => r.userId === userId && phoneEndsAt(r) <= now); }
}
