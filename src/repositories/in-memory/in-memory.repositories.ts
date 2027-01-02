import type { OnceKind } from '../../services/alert-run.service';
import { InMemoryBaseRepository } from './in-memory.base.repository';
import type { AutoRun, AutoRunKind, AutoRunState, IAutoRunRepository } from '../interfaces/auto-run.repository';
import type { IRoutingUsageRepository } from '../interfaces/routing-usage.repository';

import type { User, LoginDevice } from '../../core/entities/user';
import type { Student } from '../../core/entities/student';
import type { Leader } from '../../core/entities/leader';
import type { PrayerRequest } from '../../core/entities/prayer';
import type { Notice, NoticePushSub, NoticeKind, NoticeQuad } from '../../core/entities/notice';
import type { Connection } from '../../core/entities/connection';
import type {
  ServiceSession,
  ServiceAttendance,
  Lifegroup,
  LifegroupRollRow,
  LifegroupWeek,
  LifegroupAttendance,
  LifegroupLeaderAttendance,
  ImportRecord,
} from '../../core/entities/attendance';
import type { AppSettings, AdminAuditEntry } from '../../core/entities/settings';
import type { ConnectionAudit, StoredAuditSource } from '../../core/entities/connection-audit';
import type { Grade, UserRole } from '../../core/types/enums';
import { MINISTRY_CONFIG_DEFAULTS } from '../../core/ministry-config';

import type {
  IUserRepository,
  IStudentRepository,
  ILeaderRepository,
  IPrayerRepository,
  INoticeRepository,
  INoticePushRepository,
  IAlertSendRepository,
  IConnectionRepository,
  IServiceSessionRepository,
  IServiceAttendanceRepository,
  ILifegroupRepository,
  ILifegroupWeekRepository,
  ILifegroupAttendanceRepository,
  ILifegroupLeaderAttendanceRepository,
  IImportRepository,
  ISettingsRepository,
  IAuditRepository,
  IConnectionAuditRepository,
  AuditSummary,
} from '../interfaces/entity-repositories';

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------
export class InMemoryUserRepository
  extends InMemoryBaseRepository<User>
  implements IUserRepository
{
  async findByEmail(email: string): Promise<User | null> {
    const lower = email.toLowerCase();
    for (const user of this.store.values()) {
      if (user.email.toLowerCase() === lower) return this.clone(user);
    }
    return null;
  }

  async findByRole(role: UserRole): Promise<User[]> {
    return Array.from(this.store.values())
      .filter((u) => u.role === role)
      .map((u) => this.clone(u));
  }

  async countActiveAdmins(): Promise<number> {
    return Array.from(this.store.values()).filter((u) => u.role === 'admin' && u.status === 'active').length;
  }

  // Synchronous check-and-insert: save() writes the store before its first await, so two
  // concurrent calls cannot both pass the check.
  async createFirstAdmin(user: User): Promise<User | null> {
    const exists = Array.from(this.store.values()).some((u) => (u.role === 'admin' && u.status === 'active') || u.email.toLowerCase() === user.email.toLowerCase());
    if (exists) return null;
    return this.save(user);
  }

  async recordSignIn(id: string, history: string[], devices: LoginDevice[]): Promise<void> {
    const u = this.store.get(id);
    if (u) this.store.set(id, this.clone({ ...u, loginHistory: history, loginDevices: devices }));
  }
}

// ---------------------------------------------------------------------------
// Students
// ---------------------------------------------------------------------------
export class InMemoryStudentRepository
  extends InMemoryBaseRepository<Student>
  implements IStudentRepository
{
  // r25: like the Supabase upsert, save/saveMany never write graduatedAt (the stored value stays).
  private keepGraduated(s: Student): Student {
    const stored = this.store.get(s.id);
    return { ...s, graduatedAt: stored?.graduatedAt ?? null, parentName: s.parentName ?? stored?.parentName ?? null }; // mirrors the supabase coalesce (rev 31)
  }
  override async findAll(): Promise<Student[]> {
    return (await super.findAll()).filter((s) => !s.graduatedAt);
  }
  async findAllWithGraduated(): Promise<Student[]> {
    return super.findAll();
  }
  override async save(student: Student): Promise<Student> {
    return super.save(this.keepGraduated(student));
  }
  async saveMany(students: Student[]): Promise<void> {
    for (const s of students) this.store.set(s.id, this.clone(this.keepGraduated(s)));
  }
  async setGraduated(id: string, at: string | null): Promise<boolean> {
    const s = this.store.get(id);
    if (!s) return false;
    s.graduatedAt = at;
    return true;
  }
  async graduateMany(ids: string[], at: string): Promise<void> {
    for (const id of ids) await this.setGraduated(id, at);
  }
  async setPhone(id: string, field: 'mobile' | 'parentPhone', value: string): Promise<void> {
    const s = this.store.get(id);
    if (s) s[field] = value;
  }
  async setParentNames(rows: { id: string; parentName: string | null }[]): Promise<void> {
    for (const r of rows) { const s = this.store.get(r.id); if (s) s.parentName = r.parentName; }
  }
}

// ---------------------------------------------------------------------------
// Leaders
// ---------------------------------------------------------------------------
export class InMemoryLeaderRepository
  extends InMemoryBaseRepository<Leader>
  implements ILeaderRepository
{
  // Step 7 AD-X2: container.ts passes the connections FK cascade (Postgres ON DELETE CASCADE) so memory mode matches.
  constructor(private onDelete?: (id: string) => Promise<void>) { super(); }

  override async delete(id: string): Promise<boolean> {
    const ok = await super.delete(id);
    if (ok && this.onDelete) await this.onDelete(id);
    return ok;
  }

  async findActive(): Promise<Leader[]> {
    return Array.from(this.store.values())
      .filter((l) => l.active)
      .sort((a, b) => a.fullName.localeCompare(b.fullName))
      .map((l) => this.clone(l));
  }

  // Mirrors the Supabase upsert, which never lists view_grades: a leader
  // saved without viewGrades keeps the stored value.
  private withStoredViewGrades(l: Leader): Leader {
    if (l.viewGrades !== undefined) return l;
    const stored = this.store.get(l.id)?.viewGrades;
    return stored === undefined ? l : { ...l, viewGrades: stored };
  }

  override async save(leader: Leader): Promise<Leader> {
    return super.save(this.withStoredViewGrades(leader));
  }

  async saveMany(leaders: Leader[]): Promise<void> {
    for (const l of leaders) this.store.set(l.id, this.clone(this.withStoredViewGrades(l)));
  }

  async setViewGrades(id: string, grades: Grade[] | null): Promise<void> {
    const l = this.store.get(id);
    if (!l) return;
    this.store.set(id, this.clone({ ...l, viewGrades: grades ? [...grades] : null }));
  }
}

// ---------------------------------------------------------------------------
// Prayers
// ---------------------------------------------------------------------------
export class InMemoryPrayerRepository
  extends InMemoryBaseRepository<PrayerRequest>
  implements IPrayerRepository
{
  async findByStudent(studentId: string): Promise<PrayerRequest[]> {
    return Array.from(this.store.values())
      .filter((p) => p.studentId === studentId)
      // L1 (2026-07-19): match SupabasePrayerRepository's `order by created_at
      // desc` so behavior is identical across memory and Supabase — in-memory
      // used to return unsorted.
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => this.clone(p));
  }

  async deleteByStudent(studentId: string): Promise<void> {
    const idsToDelete = Array.from(this.store.values())
      .filter((p) => p.studentId === studentId)
      .map((p) => p.id);
    for (const id of idsToDelete) this.store.delete(id);
  }
}

// ---------------------------------------------------------------------------
// Notices
// ---------------------------------------------------------------------------
export class InMemoryNoticeRepository extends InMemoryBaseRepository<Notice> implements INoticeRepository {
  async findSince(iso: string): Promise<Notice[]> {
    return Array.from(this.store.values()).filter((n) => n.createdAt >= iso)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((n) => this.clone(n));
  }
  async add(n: Notice): Promise<boolean> {
    const k = (x: Notice) => `${x.kind}|${x.toLeaderId ?? ''}|${x.toUserId ?? ''}|${x.key}`;
    if (n.key != null && Array.from(this.store.values()).some((x) => x.key != null && k(x) === k(n))) return false;
    this.store.set(n.id, this.clone(n));
    return true;
  }
  private matching(ref: string, kinds: NoticeKind[]): Notice[] {
    return Array.from(this.store.values()).filter((n) => n.ref === ref && kinds.includes(n.kind));
  }
  async updateByRef(ref: string, kinds: NoticeKind[], patch: { title: string; body: string; recipients?: NoticeQuad[] }): Promise<number> {
    const rows = this.matching(ref, kinds);
    for (const n of rows) this.store.set(n.id, { ...n, title: patch.title, body: patch.body, recipients: [...(patch.recipients ?? n.recipients)] });
    return rows.length;
  }
  async deleteByRef(ref: string, kinds: NoticeKind[]): Promise<number> {
    const rows = this.matching(ref, kinds);
    for (const n of rows) this.store.delete(n.id);
    return rows.length;
  }
  async deleteBefore(iso: string): Promise<number> {
    const rows = Array.from(this.store.values()).filter((n) => n.createdAt < iso);
    for (const n of rows) this.store.delete(n.id);
    return rows.length;
  }
  async deleteForUser(userId: string): Promise<number> {
    const rows = Array.from(this.store.values()).filter((n) => n.toUserId === userId);
    for (const n of rows) this.store.delete(n.id);
    return rows.length;
  }
}
export class InMemoryNoticePushRepository extends InMemoryBaseRepository<NoticePushSub> implements INoticePushRepository {
  private drop(gone: (s: NoticePushSub) => boolean): void { for (const s of [...this.store.values()]) if (gone(s)) this.store.delete(s.id); }
  async deleteForUser(userId: string): Promise<void> { this.drop((s) => s.userId === userId); }
  async deleteForOtherPhones(userId: string, phoneId: string): Promise<void> {
    this.drop((s) => s.userId === userId && !!s.phoneId && s.phoneId !== phoneId);
  }
  /** Memory has no foreign key: unlinks the rows of removed phones (0080), or deletes them for Remove. Not async, so it is one step with the caller's. */
  phonesGone(ids: string[], alertsToo: boolean): void {
    const mine = (s: NoticePushSub) => !!s.phoneId && ids.includes(s.phoneId);
    if (alertsToo) this.drop(mine);
    else for (const s of this.store.values()) if (mine(s)) s.phoneId = null;
  }
}
export class InMemoryAlertSendRepository implements IAlertSendRepository {
  private sent = new Set<string>();
  async claim(kind: 'bday' | 'lgrem' | 'dnc' | 'newp_assign', key: string, leaderId: string): Promise<boolean> {
    const k = `${kind}|${key}|${leaderId}`;
    if (this.sent.has(k)) return false;
    this.sent.add(k);
    return true;
  }
  async claimOnce(kind: OnceKind, key: string): Promise<boolean> {
    return this.claim(kind as never, key, '');
  }
  async releaseOnce(kind: OnceKind, key: string): Promise<void> { this.sent.delete(`${kind}|${key}|`); }
  async prune(_before: Date): Promise<void> { /* ponytail: in-memory dev ledger never expires */ }
}

// ---------------------------------------------------------------------------
// Connections
// ---------------------------------------------------------------------------
export class InMemoryConnectionRepository
  extends InMemoryBaseRepository<Connection>
  implements IConnectionRepository
{
  async findByStudent(studentId: string): Promise<Connection[]> {
    return Array.from(this.store.values())
      .filter((a) => a.studentId === studentId)
      .map((a) => this.clone(a));
  }

  async findByLeader(leaderId: string): Promise<Connection[]> {
    return Array.from(this.store.values())
      .filter((a) => a.leaderId === leaderId)
      .map((a) => this.clone(a));
  }

  async findByStudentAndLeader(studentId: string, leaderId: string): Promise<Connection | null> {
    for (const a of this.store.values()) {
      if (a.studentId === studentId && a.leaderId === leaderId) return this.clone(a);
    }
    return null;
  }

  async deleteByStudentAndLeader(studentId: string, leaderId: string): Promise<boolean> {
    for (const [id, a] of this.store.entries()) {
      if (a.studentId === studentId && a.leaderId === leaderId) {
        this.store.delete(id);
        return true;
      }
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// Service Sessions
// ---------------------------------------------------------------------------
export class InMemoryServiceSessionRepository
  extends InMemoryBaseRepository<ServiceSession>
  implements IServiceSessionRepository
{
  async findValid(): Promise<ServiceSession[]> {
    return Array.from(this.store.values())
      .filter((s) => s.isValid && s.isRegular)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((s) => this.clone(s));
  }

  async saveMany(sessions: ServiceSession[]): Promise<void> {
    for (const s of sessions) this.store.set(s.id, this.clone(s));
  }
}

// ---------------------------------------------------------------------------
// Service Attendance
// ---------------------------------------------------------------------------
export class InMemoryServiceAttendanceRepository
  implements IServiceAttendanceRepository
{
  private store: ServiceAttendance[] = [];

  /** `sessions` is required by countAttendedSince (session dates live there); every other method works without it. */
  constructor(private sessions?: IServiceSessionRepository) {}

  async init(): Promise<void> {
    this.store = [];
  }

  async findAll(): Promise<ServiceAttendance[]> {
    return [...this.store];
  }

  async countAttendedSince(studentIds: string[], sinceYmd: string): Promise<Map<string, number>> {
    if (!this.sessions) throw new Error('countAttendedSince needs the sessions repository');
    const ids = new Set(studentIds);
    const dateOf = new Map((await this.sessions.findAll()).filter((s) => s.isValid).map((s) => [s.id, s.sessionDate]));
    const out = new Map<string, number>();
    for (const r of this.store) {
      const d = dateOf.get(r.sessionId);
      if (d !== undefined && ids.has(r.studentId)) out.set(r.studentId, (out.get(r.studentId) ?? 0) + (r.attended && d >= sinceYmd ? 1 : 0));
    }
    return out;
  }

  async lastAttended(studentIds: string[]): Promise<Map<string, string>> {
    if (!this.sessions) throw new Error('lastAttended needs the sessions repository');
    const ids = new Set(studentIds), out = new Map<string, string>();
    const dateOf = new Map((await this.sessions.findAll()).filter((s) => s.isValid).map((s) => [s.id, s.sessionDate.slice(0, 10)]));
    for (const r of this.store) {
      const d = dateOf.get(r.sessionId);
      if (d && r.attended && ids.has(r.studentId) && d > (out.get(r.studentId) ?? '')) out.set(r.studentId, d);
    }
    return out;
  }

  async findBySession(sessionId: string): Promise<ServiceAttendance[]> {
    return this.store.filter((r) => r.sessionId === sessionId);
  }

  async saveMany(records: ServiceAttendance[]): Promise<void> {
    for (const r of records) {
      const idx = this.store.findIndex(
        (x) => x.studentId === r.studentId && x.sessionId === r.sessionId,
      );
      if (idx >= 0) this.store[idx] = r;
      else this.store.push(r);
    }
  }

  async deleteAll(): Promise<void> {
    this.store = [];
  }
}

// ---------------------------------------------------------------------------
// Lifegroups
// ---------------------------------------------------------------------------
export class InMemoryLifegroupRepository
  extends InMemoryBaseRepository<Lifegroup>
  implements ILifegroupRepository
{
  async saveMany(lifegroups: Lifegroup[]): Promise<void> {
    for (const g of lifegroups) this.store.set(g.id, this.clone(g));
  }

  private roll = new Map<string, LifegroupRollRow>();
  async saveRoll(rows: LifegroupRollRow[]): Promise<void> { for (const r of rows) this.roll.set(`${r.lifegroupId}|${r.nameKey}`, { ...r }); }
  async findRoll(): Promise<LifegroupRollRow[]> { return [...this.roll.values()].map((r) => ({ ...r })); }
  override async deleteAll(): Promise<void> { this.roll.clear(); await super.deleteAll(); }   // mirrors truncate ... cascade
}

// ---------------------------------------------------------------------------
// Lifegroup Weeks
// ---------------------------------------------------------------------------
export class InMemoryLifegroupWeekRepository
  extends InMemoryBaseRepository<LifegroupWeek>
  implements ILifegroupWeekRepository
{
  async saveMany(weeks: LifegroupWeek[]): Promise<void> {
    for (const w of weeks) this.store.set(w.id, this.clone(w));
  }
}

// ---------------------------------------------------------------------------
// Lifegroup Attendance
// ---------------------------------------------------------------------------
export class InMemoryLifegroupAttendanceRepository
  implements ILifegroupAttendanceRepository
{
  private store: LifegroupAttendance[] = [];

  async init(): Promise<void> {
    this.store = [];
  }

  async findAll(): Promise<LifegroupAttendance[]> {
    return [...this.store];
  }

  async saveMany(records: LifegroupAttendance[]): Promise<void> {
    for (const r of records) {
      const idx = this.store.findIndex(
        (x) => x.studentId === r.studentId && x.weekId === r.weekId && x.lifegroupId === r.lifegroupId,
      );
      if (idx >= 0) this.store[idx] = r;
      else this.store.push(r);
    }
  }

  async deleteAll(): Promise<void> {
    this.store = [];
  }
}

// ---------------------------------------------------------------------------
// Lifegroup leader attendance (Leaders Discipleship)
// ---------------------------------------------------------------------------
export class InMemoryLifegroupLeaderAttendanceRepository implements ILifegroupLeaderAttendanceRepository {
  private store = new Map<string, LifegroupLeaderAttendance>();

  async init(): Promise<void> {
    this.store = new Map();
  }

  async findAll(): Promise<LifegroupLeaderAttendance[]> {
    return [...this.store.values()].map((r) => ({ ...r }));
  }

  async saveMany(rows: LifegroupLeaderAttendance[]): Promise<void> {
    for (const r of rows) this.store.set(`${r.leaderId}|${r.lifegroupId}|${r.weekStart}`, { ...r });
  }

  async deleteAll(): Promise<void> {
    this.store = new Map();
  }
}

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------
export class InMemoryImportRepository
  extends InMemoryBaseRepository<ImportRecord>
  implements IImportRepository
{
  async findByType(type: 'service' | 'lifegroup'): Promise<ImportRecord[]> {
    return Array.from(this.store.values())
      .filter((r) => r.type === type)
      .sort((a, b) => b.importedAt.localeCompare(a.importedAt))
      .map((r) => this.clone(r));
  }
  async stamp(): Promise<string> {
    const newest = [...this.store.values()].sort((a, b) => b.importedAt.localeCompare(a.importedAt) || b.id.localeCompare(a.id))[0];
    return `${this.store.size}|${newest?.id ?? ''}`;
  }
  async tryLock(): Promise<boolean> {
    return true;
  }
}

// ---------------------------------------------------------------------------
// Settings (singleton-style)
// ---------------------------------------------------------------------------
export class InMemorySettingsRepository
  extends InMemoryBaseRepository<AppSettings>
  implements ISettingsRepository
{
  private static readonly SETTINGS_ID = 'global';


  async getSettings(): Promise<AppSettings> {
    let s = await this.findById(InMemorySettingsRepository.SETTINGS_ID);
    if (!s) {
      s = this.defaultSettings();
      await this.save(s);
    }
    return s;
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.getSettings();
    const updated: AppSettings = { ...current, ...patch, id: InMemorySettingsRepository.SETTINGS_ID };
    return this.save(updated);
  }

  private defaultSettings(): AppSettings {
    return {
      id: InMemorySettingsRepository.SETTINGS_ID,
      termGapDays: 14,
      validThresholdPct: 25,
      serviceMinAttendance: 100,
      ministryConfig: MINISTRY_CONFIG_DEFAULTS,
      updatedAt: new Date().toISOString(),
    };
  }
}

// ---------------------------------------------------------------------------
// Admin Audit Log
// ---------------------------------------------------------------------------
export class InMemoryAuditRepository
  extends InMemoryBaseRepository<AdminAuditEntry>
  implements IAuditRepository
{
}

// ---------------------------------------------------------------------------
// Connection Audits (year-keyed snapshots)
// ---------------------------------------------------------------------------
export class InMemoryConnectionAuditRepository
  extends InMemoryBaseRepository<ConnectionAudit>
  implements IConnectionAuditRepository
{
  private src = new Map<string, StoredAuditSource>();

  override async init(): Promise<void> { await super.init(); this.src.clear(); }

  async findByYear(year: number): Promise<ConnectionAudit | null> {
    for (const a of this.store.values()) if (a.year === year) return this.clone(a);
    return null;
  }

  async findAllSummaries(): Promise<AuditSummary[]> {
    return [...this.store.values()].sort((a, b) => b.year - a.year).map((a) => ({ year: a.year, label: a.label, uploadedAt: a.uploadedAt,
      termKeys: ((a.snapshot as { terms?: { key: string }[] } | null)?.terms ?? []).map((t) => t.key) }));
  }

  async saveSource(row: StoredAuditSource): Promise<void> { this.src.set(`${row.year}|${row.source}`, JSON.parse(JSON.stringify(row))); }

  async sources(year: number): Promise<StoredAuditSource[]> {
    return [...this.src.values()].filter((s) => s.year === year).map((s) => JSON.parse(JSON.stringify(s)) as StoredAuditSource);
  }

  async deleteAllSources(): Promise<void> { this.src.clear(); }

  // ponytail: memory mode (dev/test) has no rollback and no lock; Supabase does both (withYearLock above).
  async withYearLock<T>(_year: number, fn: (tx: IConnectionAuditRepository) => Promise<T>): Promise<T> { return fn(this); }
}


// ---------------------------------------------------------------------------
// Auto-run state (0069). Dev/test only; each method body is synchronous, so the conditional update is atomic.
// ---------------------------------------------------------------------------
export class InMemoryAutoRunRepository implements IAutoRunRepository {
  private rows = new Map<string, AutoRun>();
  private key = (kind: AutoRunKind, date: string) => `${kind}|${date}`;
  async get(kind: AutoRunKind, date: string): Promise<AutoRun | null> {
    const r = this.rows.get(this.key(kind, date));
    return r ? structuredClone(r) : null;
  }
  async latest(kind: AutoRunKind): Promise<AutoRun | null> {
    const rows = [...this.rows.values()].filter((r) => r.kind === kind).sort((a, b) => b.date.localeCompare(a.date));
    return rows[0] ? structuredClone(rows[0]) : null;
  }
  async insert(r: Pick<AutoRun, 'kind' | 'date' | 'state' | 'noticedAt' | 'warnedAt' | 'counts'> & { leaseUntil?: string | null }): Promise<boolean> {
    const k = this.key(r.kind, r.date);
    if (this.rows.has(k)) return false;
    this.rows.set(k, structuredClone({ ...r, leaseUntil: r.leaseUntil ?? null, ids: [], byUser: null, updatedAt: new Date().toISOString() }));
    return true;
  }
  async update(kind: AutoRunKind, date: string, where: { states: AutoRunState[]; leaseBefore?: string },
    set: Partial<Pick<AutoRun, 'state' | 'warnedAt' | 'leaseUntil' | 'ids' | 'counts' | 'byUser'>>): Promise<AutoRun | null> {
    const cur = this.rows.get(this.key(kind, date));
    if (!cur || !where.states.includes(cur.state)) return null;
    if (where.leaseBefore !== undefined && cur.leaseUntil !== null && Date.parse(cur.leaseUntil) >= Date.parse(where.leaseBefore)) return null;
    const next: AutoRun = { ...cur, updatedAt: new Date().toISOString() };
    for (const [k, v] of Object.entries(set)) if (v !== undefined) (next as unknown as Record<string, unknown>)[k] = v;
    this.rows.set(this.key(kind, date), structuredClone(next));
    return structuredClone(next);
  }
  async prune(before: string): Promise<void> {
    for (const [k, r] of this.rows) if (Date.parse(r.updatedAt) < Date.parse(before)) this.rows.delete(k);
  }
}

// ---------------------------------------------------------------------------
// Google routing usage (0072). Dev/test only.
// ---------------------------------------------------------------------------
export class InMemoryRoutingUsageRepository implements IRoutingUsageRepository {
  private rows = new Map<string, number>();
  async get(month: string): Promise<number> { return this.rows.get(month) ?? 0; }
  async add(month: string, n: number): Promise<void> { this.rows.set(month, (this.rows.get(month) ?? 0) + n); }
}
