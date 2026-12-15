// L5 (G1): Supabase new person records (migration 0065; RLS on, the API is the superuser).
import type { SqlClient } from './client';
import { isoOrNull, toIso } from './client';
import type { NewPerson, NewPersonLeader, NewPersonLeaderPatch, NewPersonPatch } from '../../core/entities/new-person';
import type { INewPersonRepository } from '../interfaces/new-person.repository';

type Row = Record<string, any>;
const rec = (r: Row): NewPerson => ({
  id: r.id, firstName: r.first_name ?? null, lastName: r.last_name ?? null, grade: Number(r.grade), gender: r.gender ?? null, nameKey: r.name_key ?? null,
  createdBy: r.created_by, createdAt: toIso(r.created_at), sentAt: isoOrNull(r.sent_at), personId: r.person_id ?? null,
  studentId: r.student_id ?? null, matchedAt: isoOrNull(r.matched_at), returning: !!r.is_returning, nudgedAt: isoOrNull(r.nudged_at),
});
const ldr = (r: Row): NewPersonLeader => ({
  newPersonId: r.new_person_id, leaderId: r.leader_id, how: r.how, byUser: r.by_user, byRole: r.by_role,
  createdAt: toIso(r.created_at), letGoAt: isoOrNull(r.let_go_at), connectedAt: isoOrNull(r.connected_at), flowAt: isoOrNull(r.flow_at),
});
const COLS: Record<string, string> = { personId: 'person_id', studentId: 'student_id', matchedAt: 'matched_at', returning: 'is_returning',
  firstName: 'first_name', lastName: 'last_name', flowAt: 'flow_at', nameKey: 'name_key', nudgedAt: 'nudged_at', letGoAt: 'let_go_at', connectedAt: 'connected_at' };
const snake = (fields: Record<string, unknown>) => {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && COLS[k]) o[COLS[k]!] = v;
  return o;
};

export class SupabaseNewPersonRepository implements INewPersonRepository {
  constructor(private readonly sql: SqlClient) {}
  async init(): Promise<void> {}
  async upsert(r: NewPerson): Promise<void> {
    await this.sql`
      insert into new_people (id, first_name, last_name, grade, gender, name_key, created_by, created_at, sent_at, person_id, student_id, matched_at, is_returning, nudged_at)
      values (${r.id}, ${r.firstName}, ${r.lastName ?? null}, ${r.grade}, ${r.gender}, ${r.nameKey}, ${r.createdBy}, ${r.createdAt}, ${r.sentAt}, ${r.personId},
        ${r.studentId}, ${r.matchedAt}, ${r.returning}, ${r.nudgedAt})
      on conflict (id) do update set first_name = excluded.first_name, last_name = excluded.last_name, grade = excluded.grade, gender = excluded.gender,
        name_key = excluded.name_key, sent_at = excluded.sent_at
      where new_people.student_id is null`;
  }
  async findById(id: string): Promise<NewPerson | null> {
    const [r] = await this.sql`select * from new_people where id = ${id}`;
    return r ? rec(r as Row) : null;
  }
  async findSince(iso: string): Promise<NewPerson[]> {
    return (await this.sql`select * from new_people where created_at >= ${iso} order by created_at desc`).map((r) => rec(r as Row));
  }
  async findPending(): Promise<NewPerson[]> {
    return (await this.sql`select * from new_people where sent_at is not null and student_id is null and (name_key is not null or person_id is not null) order by created_at`)
      .map((r) => rec(r as Row));
  }
  async findAll(): Promise<NewPerson[]> {
    return (await this.sql`select * from new_people order by created_at desc`).map((r) => rec(r as Row));
  }
  async patch(id: string, fields: NewPersonPatch): Promise<void> {
    const o = snake(fields);
    if (Object.keys(o).length) await this.sql`update new_people set ${this.sql(o as Record<string, any>, ...Object.keys(o))} where id = ${id}`;
  }
  async removeEarly(id: string): Promise<boolean> {
    return (await this.sql`delete from new_people where id = ${id} and sent_at is null returning id`).length > 0;
  }
  async deleteAll(): Promise<void> {
    await this.sql`delete from new_people`; // new_person_leaders cascade
  }
  async removeBefore(iso: string, keepIds: string[]): Promise<number> {
    return (await this.sql`delete from new_people where created_at < ${iso} and id <> all(${keepIds}::uuid[]) returning id`).length;
  }
  async leadersOf(ids: string[]): Promise<NewPersonLeader[]> {
    if (!ids.length) return [];
    return (await this.sql`select * from new_person_leaders where new_person_id = any(${ids}::uuid[]) order by created_at`).map((r) => ldr(r as Row));
  }
  async saveLeader(r: NewPersonLeader): Promise<void> {
    await this.sql`
      insert into new_person_leaders (new_person_id, leader_id, how, by_user, by_role, created_at, let_go_at, connected_at, flow_at)
      values (${r.newPersonId}, ${r.leaderId}, ${r.how}, ${r.byUser}, ${r.byRole}, ${r.createdAt}, ${r.letGoAt}, ${r.connectedAt}, ${r.flowAt ?? null})
      on conflict (new_person_id, leader_id) do update set how = excluded.how, by_user = excluded.by_user, by_role = excluded.by_role,
        created_at = excluded.created_at, let_go_at = excluded.let_go_at, connected_at = excluded.connected_at, flow_at = excluded.flow_at
      where new_person_leaders.let_go_at is not null`;
  }
  async patchLeader(newPersonId: string, leaderId: string, fields: NewPersonLeaderPatch): Promise<void> {
    const o = snake(fields);
    if (Object.keys(o).length) await this.sql`update new_person_leaders set ${this.sql(o as Record<string, any>, ...Object.keys(o))} where new_person_id = ${newPersonId} and leader_id = ${leaderId}`;
  }
  async matchedStudentIds(): Promise<string[]> {
    return (await this.sql`select student_id from new_people where student_id is not null and is_returning = false`).map((r) => (r as Row).student_id as string);
  }
}
