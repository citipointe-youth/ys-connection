import type { IQuadPinRepository } from '../interfaces/entity-repositories';
import { PIN_MAX_TRIES, type QuadPin } from '../../core/entities/quad-pin';

// Each method runs without an await in the middle, so it is atomic here as the single statements are in Postgres.
export class InMemoryQuadPinRepository implements IQuadPinRepository {
  private rows = new Map<string, QuadPin>();
  async init(): Promise<void> { this.rows.clear(); }
  async find(userId: string): Promise<QuadPin | null> { const r = this.rows.get(userId); return r ? { ...r } : null; }
  async findAll(): Promise<QuadPin[]> { return [...this.rows.values()].map((r) => ({ ...r })); }
  async set(userId: string, pinHash: string): Promise<void> {
    this.rows.set(userId, { userId, pinHash, failed: 0, updatedAt: new Date().toISOString() });
  }
  async clear(userId: string): Promise<void> { this.rows.delete(userId); }
  async countTry(userId: string): Promise<QuadPin | null> {
    const r = this.rows.get(userId);
    if (!r || r.failed >= PIN_MAX_TRIES) return null;
    r.failed++;
    return { ...r };
  }
  async clearTries(userId: string, pinHash: string): Promise<void> {
    const r = this.rows.get(userId);
    if (r && r.pinHash === pinHash) r.failed = 0;
  }
  async change(userId: string, oldHash: string, newHash: string): Promise<boolean> {
    if (this.rows.get(userId)?.pinHash !== oldHash) return false;
    await this.set(userId, newHash);
    return true;
  }
}
