import type { SqlClient } from './client';
import { cachedTable } from './table-cache';
import { toIso } from './client';
import type { IStudentRepository } from '../interfaces/entity-repositories';
import type { Student } from '../../core/entities/student';
import type { Quad } from '../../core/types/enums';
import { chunk } from './bulk';
import { maybeEncrypt, maybeDecrypt } from '../../utils/field-crypto';

const aad = (col: string, id: string): string => `students:${col}:${id}`;

/**
 * Encrypts the two sensitive phone fields for a write. Shared by save() and
 * saveMany() so both bind ciphertext to the student id the same way.
 */
export function encryptPhoneFields(s: Pick<Student, 'id' | 'mobile' | 'parentPhone'>): {
  mobile: string | null;
  parent_phone: string | null;
} {
  return {
    mobile: maybeEncrypt(s.mobile, aad('mobile', s.id)),
    parent_phone: maybeEncrypt(s.parentPhone, aad('parent_phone', s.id)),
  };
}

export function toStudent(row: Record<string, unknown>): Student {
  const id = row['id'] as string;
  const dob = row['date_of_birth'];
  let dateOfBirth: string | null = null;
  if (dob instanceof Date) {
    dateOfBirth = dob.toISOString().split('T')[0]!;
  } else if (typeof dob === 'string') {
    dateOfBirth = dob;
  }

  return {
    id,
    firstName: row['first_name'] as string,
    lastName: row['last_name'] as string,
    gender: row['gender'] as Student['gender'],
    grade: (row['grade'] as number | null) ?? null,
    quad: (row['quad'] as Quad | null) ?? null,
    mobile: maybeDecrypt(row['mobile'] as string | null, aad('mobile', id)),
    parentPhone: maybeDecrypt(row['parent_phone'] as string | null, aad('parent_phone', id)),
    parentName: (row['parent_name'] as string | null) ?? null,
    dateOfBirth,
    svcAttended: (row['svc_attended'] as number) ?? 0,
    svcTotal: (row['svc_total'] as number) ?? 0,
    grpAttended: (row['grp_attended'] as number) ?? 0,
    grpTotal: (row['grp_total'] as number) ?? 0,
    grpMetWeeks: (row['grp_met_weeks'] as number) ?? 0,
    prevSvcAttended: (row['prev_svc_attended'] as number) ?? 0,
    prevSvcTotal: (row['prev_svc_total'] as number) ?? 0,
    prevGrpAttended: (row['prev_grp_attended'] as number) ?? 0,
    prevGrpTotal: (row['prev_grp_total'] as number) ?? 0,
    atRiskStatus: (row['at_risk_status'] as Student['atRiskStatus']) ?? null,
    dataSource: (row['data_source'] as string | null) ?? null,
    graduatedAt: row['graduated_at'] == null ? null : toIso(row['graduated_at']),
    createdAt: toIso(row['created_at']),
    updatedAt: toIso(row['updated_at']),
  };
}

export class SupabaseStudentRepository implements IStudentRepository {
  constructor(private sql: SqlClient) {}

  async init(): Promise<void> {
    // No-op: Supabase table already exists
  }

  async findAll(): Promise<Student[]> {
    return (await this.all()).filter((r) => r.graduated_at === null).map(toStudent);
  }

  async findAllWithGraduated(): Promise<Student[]> {
    return (await this.all()).map(toStudent);
  }

  private all() { return cachedTable(this.sql, 'students', this.sql`order by last_name`); }

  async setGraduated(id: string, at: string | null): Promise<boolean> {
    const rows = await this.sql`update students set graduated_at = ${at}, updated_at = now() where id = ${id} returning id`;
    return rows.length > 0;
  }

  async graduateMany(ids: string[], at: string): Promise<void> {
    if (ids.length) await this.sql`update students set graduated_at = ${at}, updated_at = now() where id in ${this.sql(ids)}`;
  }

  async setParentNames(rows: { id: string; parentName: string | null }[]): Promise<void> {
    for (const batch of chunk(rows)) {
      await this.sql`update students s set parent_name = x.parent_name, updated_at = now()
        from jsonb_to_recordset(${this.sql.json(batch.map((r) => ({ id: r.id, parent_name: r.parentName })))}) as x(id uuid, parent_name text) where s.id = x.id`;
    }
  }

  async setPhone(id: string, field: 'mobile' | 'parentPhone', value: string): Promise<void> {
    const enc = encryptPhoneFields({ id, mobile: value, parentPhone: value }); // AAD students:<col>:<id>, as save()
    if (field === 'mobile') await this.sql`update students set mobile = ${enc.mobile}, updated_at = now() where id = ${id}`;
    else await this.sql`update students set parent_phone = ${enc.parent_phone}, updated_at = now() where id = ${id}`;
  }

  async findById(id: string): Promise<Student | null> {
    const rows = await this.sql`select * from students where id = ${id}`;
    return rows[0] ? toStudent(rows[0]) : null;
  }

  async save(student: Student): Promise<Student> {
    const enc = encryptPhoneFields(student);
    const rows = await this.sql`
      insert into students (
        id, first_name, last_name, gender, grade, quad, mobile, parent_phone, parent_name, date_of_birth,
        svc_attended, svc_total, grp_attended, grp_total, grp_met_weeks,
        prev_svc_attended, prev_svc_total, prev_grp_attended, prev_grp_total,
        at_risk_status, data_source, created_at, updated_at
      )
      values (
        ${student.id},
        ${student.firstName},
        ${student.lastName},
        ${student.gender},
        ${student.grade ?? null},
        ${student.quad ?? null},
        ${enc.mobile},
        ${enc.parent_phone},
        ${student.parentName ?? null},
        ${student.dateOfBirth ?? null},
        ${student.svcAttended},
        ${student.svcTotal},
        ${student.grpAttended},
        ${student.grpTotal},
        ${student.grpMetWeeks},
        ${student.prevSvcAttended},
        ${student.prevSvcTotal},
        ${student.prevGrpAttended},
        ${student.prevGrpTotal},
        ${student.atRiskStatus ?? null},
        ${student.dataSource ?? null},
        ${student.createdAt},
        ${student.updatedAt}
      )
      on conflict (id) do update set
        first_name        = excluded.first_name,
        last_name         = excluded.last_name,
        gender            = excluded.gender,
        grade             = excluded.grade,
        quad              = excluded.quad,
        mobile            = excluded.mobile,
        parent_phone      = excluded.parent_phone,
        parent_name       = coalesce(excluded.parent_name, students.parent_name), -- rev 31: only setParentNames clears
        date_of_birth     = excluded.date_of_birth,
        svc_attended      = excluded.svc_attended,
        svc_total         = excluded.svc_total,
        grp_attended      = excluded.grp_attended,
        grp_total         = excluded.grp_total,
        grp_met_weeks     = excluded.grp_met_weeks,
        prev_svc_attended = excluded.prev_svc_attended,
        prev_svc_total    = excluded.prev_svc_total,
        prev_grp_attended = excluded.prev_grp_attended,
        prev_grp_total    = excluded.prev_grp_total,
        at_risk_status    = excluded.at_risk_status,
        data_source       = excluded.data_source,
        updated_at        = excluded.updated_at
      returning *
    `;
    return toStudent(rows[0]!);
  }

  async saveMany(students: Student[]): Promise<void> {
    if (students.length === 0) return;
    for (const batch of chunk(students)) {
    await this.sql`
      insert into students ${this.sql(
        batch.map((s) => ({
          id:                s.id,
          first_name:        s.firstName,
          last_name:         s.lastName,
          gender:            s.gender,
          grade:             s.grade ?? null,
          quad:              s.quad ?? null,
          ...encryptPhoneFields(s),
          parent_name:       s.parentName ?? null,
          date_of_birth:     s.dateOfBirth ?? null,
          svc_attended:      s.svcAttended,
          svc_total:         s.svcTotal,
          grp_attended:      s.grpAttended,
          grp_total:         s.grpTotal,
          grp_met_weeks:     s.grpMetWeeks,
          prev_svc_attended: s.prevSvcAttended,
          prev_svc_total:    s.prevSvcTotal,
          prev_grp_attended: s.prevGrpAttended,
          prev_grp_total:    s.prevGrpTotal,
          at_risk_status:    s.atRiskStatus ?? null,
          data_source:       s.dataSource ?? null,
          created_at:        s.createdAt,
          updated_at:        s.updatedAt,
        })),
      )}
      on conflict (id) do update set
        first_name        = excluded.first_name,
        last_name         = excluded.last_name,
        gender            = excluded.gender,
        grade             = excluded.grade,
        quad              = excluded.quad,
        mobile            = excluded.mobile,
        parent_phone      = excluded.parent_phone,
        parent_name       = coalesce(excluded.parent_name, students.parent_name), -- rev 31: only setParentNames clears
        date_of_birth     = excluded.date_of_birth,
        svc_attended      = excluded.svc_attended,
        svc_total         = excluded.svc_total,
        grp_attended      = excluded.grp_attended,
        grp_total         = excluded.grp_total,
        grp_met_weeks     = excluded.grp_met_weeks,
        prev_svc_attended = excluded.prev_svc_attended,
        prev_svc_total    = excluded.prev_svc_total,
        prev_grp_attended = excluded.prev_grp_attended,
        prev_grp_total    = excluded.prev_grp_total,
        at_risk_status    = excluded.at_risk_status,
        data_source       = excluded.data_source,
        updated_at        = excluded.updated_at
    `;
    }
  }

  async delete(id: string): Promise<boolean> {
    const rows = await this.sql`delete from students where id = ${id} returning id`;
    return rows.length > 0;
  }

  async deleteAll(): Promise<void> {
    await this.sql`truncate table students cascade`;
  }
}
