import type { IRememberedPhoneRepository } from '../interfaces/entity-repositories';
import { phoneEndsAt, type RememberedPhone } from '../../core/entities/remembered-phone';

// Each change to the rows runs without an await in the middle, so it is atomic here as the single statements are in Postgres.
export class InMemoryRememberedPhoneRepository implements IRememberedPhoneRepository {
  private rows = new Map<string, RememberedPhone>();
  /** `onGone` copies what Postgres does to the alert subscriptions that point at a deleted phone; `alertsToo` = delete them. */
  constructor(private onGone: (ids: string[], alertsToo: boolean) => void = () => {}) {}
  private drop(gone: (r: RememberedPhone) => boolean, alertsToo = false): boolean {
    const ids = [...this.rows.values()].filter(gone).map((r) => r.id);
    for (const id of ids) this.rows.delete(id);
    this.onGone(ids, alertsToo);
    return ids.length > 0;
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
  async remove(id: string): Promise<boolean> { return this.drop((r) => r.id === id); }
  async removeWithAlerts(id: string): Promise<boolean> { return this.drop((r) => r.id === id, true); }
  async removeForUser(userId: string): Promise<void> { this.drop((r) => r.userId === userId); }
  async removeEnded(userId: string, now: number): Promise<void> { this.drop((r) => r.userId === userId && phoneEndsAt(r) <= now); }
}
