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
    this.recs.set(rec.id, { ...old, firstName: rec.firstName, grade: rec.grade, gender: rec.gender, nameKey: rec.nameKey, sentAt: rec.sentAt });
  }
  async findById(id: string): Promise<NewPerson | null> { const r = this.recs.get(id); return r ? { ...r } : null; }
  async findSince(iso: string): Promise<NewPerson[]> { return [...this.recs.values()].filter((r) => r.createdAt >= iso).sort(newest).map((r) => ({ ...r })); }
  async findPending(): Promise<NewPerson[]> {
    return [...this.recs.values()].filter((r) => r.sentAt && !r.studentId && (r.nameKey || r.personId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r) => ({ ...r }));
  }
  async findAll(): Promise<NewPerson[]> { return [...this.recs.values()].sort(newest).map((r) => ({ ...r })); }
  async patch(id: string, fields: NewPersonPatch): Promise<void> {
    const r = this.recs.get(id);
    if (r) this.recs.set(id, { ...r, ...fields });
  }
  async remove(id: string): Promise<boolean> {
    for (const k of [...this.rows.keys()]) if (k.startsWith(id + '|')) this.rows.delete(k);
    return this.recs.delete(id);
  }
  async removeBefore(iso: string, keepIds: string[]): Promise<number> {
    const keep = new Set(keepIds);
    let n = 0;
    for (const r of [...this.recs.values()]) if (r.createdAt < iso && !keep.has(r.id)) { await this.remove(r.id); n++; }
    return n;
  }
  async leadersOf(ids: string[]): Promise<NewPersonLeader[]> {
    const want = new Set(ids);
    return [...this.rows.values()].filter((r) => want.has(r.newPersonId)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r) => ({ ...r }));
  }
  async saveLeader(row: NewPersonLeader): Promise<void> { this.rows.set(row.newPersonId + '|' + row.leaderId, { ...row }); }
  async patchLeader(newPersonId: string, leaderId: string, fields: NewPersonLeaderPatch): Promise<void> {
    const k = newPersonId + '|' + leaderId, r = this.rows.get(k);
    if (r) this.rows.set(k, { ...r, ...fields });
  }
  async matchedStudentIds(): Promise<string[]> {
    return [...this.recs.values()].filter((r) => r.studentId && !r.returning).map((r) => r.studentId as string);
  }
}
