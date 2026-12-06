// L5 T3: the in-memory new person repository (the Supabase one is checked as SQL text in new-person.repository.supabase.test.ts).
import { describe, it, expect } from 'vitest';
import { InMemoryNewPersonRepository } from '../repositories/in-memory/new-person.repository';
import type { NewPerson, NewPersonLeader } from '../core/entities/new-person';

const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b', C = '00000000-0000-4000-8000-00000000000c';
const rec = (o: Partial<NewPerson> = {}): NewPerson => ({ id: A, firstName: 'Avery', grade: 8, gender: 'female', nameKey: 'k1', createdBy: 'u1',
  createdAt: '2026-12-04T09:00:00.000Z', sentAt: '2026-12-04T09:05:00.000Z', personId: null, studentId: null, matchedAt: null,
  returning: false, nudgedAt: null, ...o });
const row = (o: Partial<NewPersonLeader> = {}): NewPersonLeader => ({ newPersonId: A, leaderId: 'L1', how: 'accept', byUser: 'u2', byRole: 'quad',
  createdAt: '2026-12-04T09:10:00.000Z', letGoAt: null, connectedAt: null, ...o });

describe('InMemoryNewPersonRepository', () => {
  it('upsert keeps created_at, created_by and person_id', async () => {
    const r = new InMemoryNewPersonRepository();
    await r.upsert(rec({ sentAt: null, nameKey: null }));
    await r.patch(A, { personId: 'p1' });
    await r.upsert(rec({ createdAt: '2026-12-05T00:00:00.000Z', createdBy: 'u9', personId: null, firstName: 'Ave', grade: 9 }));
    expect(await r.findById(A)).toMatchObject({ createdAt: '2026-12-04T09:00:00.000Z', createdBy: 'u1', personId: 'p1', firstName: 'Ave', grade: 9, nameKey: 'k1' });
  });
  it('upsert on a matched record changes nothing (first_name, name_key stay null)', async () => {
    const r = new InMemoryNewPersonRepository();
    await r.upsert(rec());
    await r.patch(A, { studentId: 's1', firstName: null, nameKey: null, matchedAt: '2026-12-05T00:00:00.000Z' });
    await r.upsert(rec({ firstName: 'Avery', nameKey: 'k2' }));
    expect(await r.findById(A)).toMatchObject({ firstName: null, nameKey: null, studentId: 's1' });
  });
  it('findPending = sent, no student, name_key set; also a record with person_id and no name_key', async () => {
    const r = new InMemoryNewPersonRepository();
    await r.upsert(rec());
    await r.upsert(rec({ id: B, sentAt: null }));
    await r.upsert(rec({ id: C, nameKey: null }));
    expect((await r.findPending()).map((x) => x.id)).toEqual([A]);
    await r.patch(C, { personId: 'p1' });
    expect((await r.findPending()).map((x) => x.id).sort()).toEqual([A, C]);
    await r.patch(A, { studentId: 's1' });
    expect((await r.findPending()).map((x) => x.id)).toEqual([C]);
  });
  it('deep clones: mutating a returned row changes nothing', async () => {
    const r = new InMemoryNewPersonRepository();
    await r.upsert(rec());
    (await r.findById(A))!.firstName = 'X';
    (await r.findAll())[0]!.grade = 12;
    await r.saveLeader(row());
    (await r.leadersOf([A]))[0]!.letGoAt = 'x';
    expect(await r.findById(A)).toMatchObject({ firstName: 'Avery', grade: 8 });
    expect((await r.leadersOf([A]))[0]!.letGoAt).toBeNull();
  });
  it('saveLeader upserts on the pair; patchLeader sets let_go_at', async () => {
    const r = new InMemoryNewPersonRepository();
    await r.upsert(rec());
    await r.saveLeader(row());
    await r.saveLeader(row({ how: 'assign' })); // M3: a live row is kept as it is
    await r.saveLeader(row({ leaderId: 'L2' }));
    expect((await r.leadersOf([A])).map((x) => x.leaderId + x.how)).toEqual(['L1accept', 'L2accept']);
    await r.patchLeader(A, 'L1', { letGoAt: '2026-12-04T10:00:00.000Z' });
    expect((await r.leadersOf([A]))[0]!.letGoAt).toBe('2026-12-04T10:00:00.000Z');
  });
  it('removeBefore deletes older rows except keepIds, cascades leader rows, returns the count', async () => {
    const r = new InMemoryNewPersonRepository();
    await r.upsert(rec());
    await r.upsert(rec({ id: B }));
    await r.upsert(rec({ id: C, createdAt: '2026-12-06T00:00:00.000Z' }));
    await r.saveLeader(row());
    expect(await r.removeBefore('2026-12-05T00:00:00.000Z', [B])).toBe(1);
    expect((await r.findAll()).map((x) => x.id).sort()).toEqual([B, C]);
    expect(await r.leadersOf([A])).toEqual([]);
  });
  it('matchedStudentIds leaves out returning and unmatched records', async () => {
    const r = new InMemoryNewPersonRepository();
    await r.upsert(rec());
    await r.upsert(rec({ id: B }));
    await r.upsert(rec({ id: C }));
    await r.patch(A, { studentId: 's1' });
    await r.patch(B, { studentId: 's2', returning: true });
    expect(await r.matchedStudentIds()).toEqual(['s1']);
  });
});
