// L5 (G1): in-memory new person records (dev/test only). Deep clones on every read and write.
import type { NewPerson, NewPersonLeader, NewPersonLeaderPatch, NewPersonPatch } from '../../core/entities/new-person';
import type { INewPersonRepository } from '../interfaces/new-person.repository';

const newest = (a: NewPerson, b: NewPerson) => b.createdAt.localeCompare(a.createdAt);

export class InMemoryNewPersonRepository implements INewPersonRepository {
  readonly recs = new Map<string, NewPerson>();
  readonly rows = new Map<string, NewPersonLeader>(); // key = newPersonId|leaderId
  async init(): Promise<void> {}
  async upsert(rec: NewPerson): Promise<void> {
    const old = this.recs.get(rec.id);
    if (!old) { this.recs.set(rec.id, { ...rec }); return; }
    if (old.studentId) return;
    this.recs.set(rec.id, { ...old, firstName: rec.firstName, lastName: rec.lastName ?? null, grade: rec.grade, gender: rec.gender, nameKey: rec.nameKey, sentAt: rec.sentAt });
  }
  async findById(id: string): Promise<NewPerson | null> { const r = this.recs.get(id); return r ? { ...r } : null; }
  async findSince(iso: string): Promise<NewPerson[]> { return [...this.recs.values()].filter((r) => r.createdAt >= iso).sort(newest).map((r) => ({ ...r })); }
  async findPending(): Promise<NewPerson[]> {
    return [...this.recs.values()].filter((r) => r.sentAt && !r.studentId && (r.nameKey || r.personId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r) => ({ ...r }));
  }
  async findAll(): Promise<NewPerson[]> { return [...this.recs.values()].sort(newest).map((r) => ({ ...r })); }
  async patch(id: string, fields: NewPersonPatch): Promise<void> {
    const r = this.recs.get(id);
    if (!r) return;
    const next = { ...r, ...fields };
    if (next.personId && !next.studentId && [...this.recs.values()].some((o) => o.id !== id && !o.studentId && o.personId === next.personId)) {
      throw Object.assign(new Error('new_people_person_id'), { code: '23505' }); // the 0065 partial unique index
    }
    this.recs.set(id, next);
  }
  private drop(id: string): boolean {
    for (const k of [...this.rows.keys()]) if (k.startsWith(id + '|')) this.rows.delete(k);
    return this.recs.delete(id);
  }
  async removeEarly(id: string): Promise<boolean> { return this.recs.get(id)?.sentAt === null && this.drop(id); }
  async deleteAll(): Promise<void> { this.recs.clear(); this.rows.clear(); }
  async removeBefore(iso: string, keepIds: string[]): Promise<number> {
    const keep = new Set(keepIds);
    let n = 0;
    for (const r of [...this.recs.values()]) if (r.createdAt < iso && !keep.has(r.id)) { this.drop(r.id); n++; }
    return n;
  }
  async leadersOf(ids: string[]): Promise<NewPersonLeader[]> {
    const want = new Set(ids);
    return [...this.rows.values()].filter((r) => want.has(r.newPersonId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r) => ({ ...r }));
  }
  async saveLeader(row: NewPersonLeader): Promise<void> {
    const k = row.newPersonId + '|' + row.leaderId;
    if (this.rows.get(k)?.letGoAt === null) return; // M3: a live row is never overwritten
    this.rows.set(k, { ...row });
  }
  async patchLeader(newPersonId: string, leaderId: string, fields: NewPersonLeaderPatch): Promise<void> {
    const k = newPersonId + '|' + leaderId, r = this.rows.get(k);
    if (r) this.rows.set(k, { ...r, ...fields });
  }
  async matchedStudentIds(): Promise<string[]> {
    return [...this.recs.values()].filter((r) => r.studentId && !r.returning).map((r) => r.studentId as string);
  }
}
