// Step 7 AD-X2: memory mode mirrors the connections FK cascade (ON DELETE CASCADE in Postgres), so removing a leader
// drops their connections and the Undo (same id, then reconnect each student) reconnects all of them (lost = 0).
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildContainer } from '../container';
import { actor, student } from './helpers/bus-setup';

describe('step 7 AD-X2 memory-mode leader remove and Undo', () => {
  it('Remove drops the connections; Undo reconnects every student', async () => {
    const { services, repos } = await buildContainer();
    const admin = actor('admin');
    await repos.students.save(student('s1', 'Ava', 'Sample', 9, 'female'));
    await repos.students.save(student('s2', 'Bea', 'Dummyton', 9, 'female'));
    const id = randomUUID();
    const l = await services.leader.create(admin, { requestId: id, fullName: 'Lee Codeman', gender: 'female', grades: [9] } as any);
    for (const sid of ['s1', 's2']) await services.connection.assign(admin, { studentId: sid, leaderId: l.id });
    await services.leader.remove(admin, l.id);
    expect(await repos.connections.findByStudent('s1')).toEqual([]);
    const back = await services.leader.create(admin, { requestId: id, fullName: 'Lee Codeman', gender: 'female', grades: [9] } as any);
    let lost = 0;
    for (const sid of ['s1', 's2']) { try { await services.connection.assign(admin, { studentId: sid, leaderId: back.id }); } catch { lost++; } }
    expect(lost).toBe(0);
  });
});
