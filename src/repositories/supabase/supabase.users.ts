import type { SqlClient } from './client';
import { toIso } from './client';
import type { IUserRepository } from '../interfaces/entity-repositories';
import type { User, LoginDevice } from '../../core/entities/user';
import type { UserRole, Grade, Quad } from '../../core/types/enums';

function toUser(row: Record<string, unknown>): User {
  return {
    id: row['id'] as string,
    displayName: row['display_name'] as string,
    email: row['email'] as string,
    role: row['role'] as UserRole,
    grade: (row['grade'] as Grade | null) ?? null,
    // jsonb column; postgres.js returns it already parsed (array) or null.
    grades: (row['grades'] as Grade[] | null) ?? null,
    gender: (row['gender'] as 'male' | 'female' | null) ?? null,
    quad: (row['quad'] as Quad | null) ?? null,
    leaderId: (row['leader_id'] as string | null) ?? null,
    status: row['status'] as 'active' | 'inactive',
    passwordHash: (row['password_hash'] as string | null) ?? undefined,
    mustChangePassword: (row['must_change_password'] as boolean | null) ?? false,
    // jsonb column; postgres.js returns it already parsed (array).
    loginHistory: (row['login_history'] as string[] | null) ?? [],
    loginDevices: (row['login_devices'] as LoginDevice[] | null) ?? [],
    createdAt: toIso(row['created_at']),
    updatedAt: toIso(row['updated_at']),
  };
}

export class SupabaseUserRepository implements IUserRepository {
  constructor(private sql: SqlClient) {}

  async init(): Promise<void> {
    // No-op: Supabase table already exists
  }

  async findAll(): Promise<User[]> {
    const rows = await this.sql`select * from users order by display_name`;
    return rows.map(toUser);
  }

  async findById(id: string): Promise<User | null> {
    const rows = await this.sql`select * from users where id = ${id}`;
    return rows[0] ? toUser(rows[0]) : null;
  }

  async findByEmail(email: string): Promise<User | null> {
    const rows = await this.sql`select * from users where lower(email) = lower(${email})`;
    return rows[0] ? toUser(rows[0]) : null;
  }

  async findByRole(role: UserRole): Promise<User[]> {
    const rows = await this.sql`select * from users where role = ${role} order by display_name`;
    return rows.map(toUser);
  }

  async save(user: User): Promise<User> {
    // grades is a nullable jsonb column. Write via sql.json() (porsager-native
    // json Parameter) — NOT `${JSON.stringify(arr)}::jsonb`, which double-encodes
    // into a jsonb string because postgres.js re-stringifies a value it has typed
    // as jsonb from the ::jsonb cast (the 2026-07-11 config-lockout bug; grades
    // was the same latent bug, never yet triggered on prod). null stays SQL NULL.
    const gradesParam = user.grades == null
      ? null
      : this.sql.json(user.grades as unknown as Parameters<typeof this.sql.json>[0]);
    // login_history is never null (defaults to []) — same sql.json() jsonb-write rule as grades.
    const loginHistoryParam = this.sql.json(
      (user.loginHistory ?? []) as unknown as Parameters<typeof this.sql.json>[0],
    );
    const loginDevicesParam = this.sql.json(
      (user.loginDevices ?? []) as unknown as Parameters<typeof this.sql.json>[0],
    );
    const rows = await this.sql`
      insert into users (id, display_name, email, role, grade, grades, gender, quad, leader_id, status, password_hash, must_change_password, login_history, login_devices, created_at, updated_at)
      values (
        ${user.id},
        ${user.displayName},
        ${user.email},
        ${user.role},
        ${user.grade ?? null},
        ${gradesParam},
        ${user.gender ?? null},
        ${user.quad ?? null},
        ${user.leaderId ?? null},
        ${user.status},
        ${user.passwordHash ?? null},
        ${user.mustChangePassword ?? false},
        ${loginHistoryParam},
        ${loginDevicesParam},
        ${user.createdAt},
        ${user.updatedAt}
      )
      on conflict (id) do update set
        display_name = excluded.display_name,
        email        = excluded.email,
        role         = excluded.role,
        grade        = excluded.grade,
        grades       = excluded.grades,
        gender       = excluded.gender,
        quad         = excluded.quad,
        leader_id    = excluded.leader_id,
        status       = excluded.status,
        password_hash = excluded.password_hash,
        must_change_password = excluded.must_change_password,
        login_history = excluded.login_history,
        login_devices = excluded.login_devices,
        updated_at   = excluded.updated_at
      returning *
    `;
    return toUser(rows[0]!);
  }

  async countActiveAdmins(): Promise<number> {
    const [r] = await this.sql<{ n: number }[]>`select count(*)::int as n from users where role = 'admin' and status = 'active'`;
    return r?.n ?? 0;
  }

  async createFirstAdmin(user: User): Promise<User | null> {
    // Same sql.json() jsonb-write rule as save() - never JSON.stringify(x)::jsonb.
    const emptyJson = () => this.sql.json([] as unknown as Parameters<typeof this.sql.json>[0]);
    try {
      const rows = await this.sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(7201010002)`;
        return tx`
          insert into users (id, display_name, email, role, grade, grades, gender, quad, leader_id, status, password_hash,
                             must_change_password, login_history, login_devices, created_at, updated_at)
          select ${user.id}, ${user.displayName}, ${user.email}, 'admin', null, null, null, null, null, 'active', ${user.passwordHash ?? null},
                 false, ${emptyJson()}, ${emptyJson()}, ${user.createdAt}, ${user.updatedAt}
          where not exists (select 1 from users where role = 'admin' and status = 'active')
          returning *`;
      });
      return rows[0] ? toUser(rows[0]) : null;
    } catch (err) {
      // users.email is unique: an inactive 'admin' row also means "an admin exists".
      if ((err as { code?: string }).code === '23505') return null;
      throw err;
    }
  }

  async recordSignIn(id: string, history: string[], devices: LoginDevice[]): Promise<void> {
    const json = (v: unknown) => this.sql.json(v as Parameters<typeof this.sql.json>[0]); // same jsonb-write rule as save()
    await this.sql`update users set login_history = ${json(history)}, login_devices = ${json(devices)} where id = ${id}`;
  }

  async delete(id: string): Promise<boolean> {
    const rows = await this.sql`delete from users where id = ${id} returning id`;
    return rows.length > 0;
  }
}
