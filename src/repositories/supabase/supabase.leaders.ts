import type { SqlClient } from './client';
import { cachedTable } from './table-cache';
import { toIso } from './client';
import type { ILeaderRepository } from '../interfaces/entity-repositories';
import type { Leader } from '../../core/entities/leader';
import type { Gender, Grade } from '../../core/types/enums';
import { chunk } from './bulk';

function toLeader(row: Record<string, unknown>): Leader {
  return {
    id: row['id'] as string,
    fullName: row['full_name'] as string,
    gender: (row['gender'] as Gender | null) ?? null,
    grades: ((row['grades'] as number[] | null) ?? []) as Grade[],
    active: row['active'] as boolean,
    createdByGrade: (row['created_by_grade'] as number | null) ?? null,
    smsTemplate: (row['sms_template'] as string | null) ?? null,
    studentId: (row['student_id'] as string | null | undefined) ?? null,
    // Column added by 0016; undefined before the migration runs, null = "use my grades".
    viewGrades: (row['view_grades'] as number[] | null | undefined) == null
      ? null
      : ((row['view_grades'] as number[]) as Grade[]),
    createdAt: toIso(row['created_at']),
    updatedAt: toIso(row['updated_at']),
  };
}

export class SupabaseLeaderRepository implements ILeaderRepository {
  constructor(private sql: SqlClient) {}

  async init(): Promise<void> {
    // No-op: Supabase table already exists
  }

  async findAll(): Promise<Leader[]> {
    const rows = await cachedTable(this.sql, 'leaders', this.sql`order by full_name`);
    return rows.map(toLeader);
  }

  async findById(id: string): Promise<Leader | null> {
    const rows = await this.sql`select * from leaders where id = ${id}`;
    return rows[0] ? toLeader(rows[0]) : null;
  }

  async findActive(): Promise<Leader[]> {
    const rows = await cachedTable(this.sql, 'leaders', this.sql`order by full_name`);
    return rows.filter((r) => r.active === true).map(toLeader);
  }

  async save(leader: Leader): Promise<Leader> {
    const rows = await this.sql`
      insert into leaders (id, full_name, gender, grades, active, created_by_grade, sms_template, student_id, created_at, updated_at)
      values (
        ${leader.id},
        ${leader.fullName},
        ${leader.gender ?? null},
        ${leader.grades as number[]},
        ${leader.active},
        ${leader.createdByGrade ?? null},
        ${leader.smsTemplate ?? null},
        ${leader.studentId ?? null},
        ${leader.createdAt},
        ${leader.updatedAt}
      )
      on conflict (id) do update set
        full_name        = excluded.full_name,
        gender           = excluded.gender,
        grades           = excluded.grades,
        active           = excluded.active,
        created_by_grade = excluded.created_by_grade,
        sms_template     = excluded.sms_template,
        student_id       = excluded.student_id,
        updated_at       = excluded.updated_at
      returning *
    `;
    return toLeader(rows[0]!);
  }

  async saveMany(leaders: Leader[]): Promise<void> {
    if (leaders.length === 0) return;
    for (const batch of chunk(leaders)) {
      await this.sql`
        insert into leaders ${this.sql(
          batch.map((l) => ({
            id:                l.id,
            full_name:         l.fullName,
            gender:            l.gender ?? null,
            grades:            l.grades as number[],
            active:            l.active,
            created_by_grade:  l.createdByGrade ?? null,
            sms_template:      l.smsTemplate ?? null,
            student_id:        l.studentId ?? null,
            created_at:        l.createdAt,
            updated_at:        l.updatedAt,
          })),
        )}
        on conflict (id) do update set
          full_name        = excluded.full_name,
          gender           = excluded.gender,
          grades           = excluded.grades,
          active           = excluded.active,
          created_by_grade = excluded.created_by_grade,
          sms_template     = excluded.sms_template,
          student_id       = excluded.student_id,
          updated_at       = excluded.updated_at
      `;
    }
  }

  // Only this method writes view_grades; save/saveMany deliberately never list it.
  async setViewGrades(id: string, grades: Grade[] | null): Promise<void> {
    await this.sql`update leaders set view_grades = ${grades ? (grades as number[]) : null} where id = ${id}`;
  }

  async delete(id: string): Promise<boolean> {
    const rows = await this.sql`delete from leaders where id = ${id} returning id`;
    return rows.length > 0;
  }

  async deleteAll(): Promise<void> {
    // A plain DELETE, not TRUNCATE ... CASCADE: truncate ignores ON DELETE SET NULL and would empty the ID-check entries
    // (spec 2026-10-30 Decision I: ID-check history survives a leader delete). Every other FK to leaders is ON DELETE
    // CASCADE (connections, bus_leader_prefs, link_flow_assign, the ID-check ticks), so their rows still go, as before.
    await this.sql`delete from leaders`;
  }
}
