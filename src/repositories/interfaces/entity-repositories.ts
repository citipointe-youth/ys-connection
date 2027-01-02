import type { OnceKind } from '../../services/alert-run.service';
import type { IRepository } from './base.repository';
import type { User, LoginDevice } from '../../core/entities/user';
import type { Student } from '../../core/entities/student';
import type { Leader } from '../../core/entities/leader';
import type { PrayerRequest } from '../../core/entities/prayer';
import type { Notice, NoticePushSub, NoticeKind, NoticeQuad } from '../../core/entities/notice';
import type { Connection } from '../../core/entities/connection';
import type { IdCheckEntry, IdCheckTick } from '../../core/entities/id-check';
import type { QuadPin } from '../../core/entities/quad-pin';
import type { RememberedPhone } from '../../core/entities/remembered-phone';
import type { ID, ISODateString } from '../../core/types/common';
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
import type { GiftPicks } from '../../core/spiritual-gifts';
import type {
  BusVehicle,
  BusLeaderPrefs,
  BusGuest,
  BusAddress,
  BusRun,
  BusRunVehicle,
  BusRunVehicleWrite,
  BusRunRider,
  BusRunEdit,
  BusConsentForm,
  BusConsentSubmit,
  BusUndoEntry,
  BusCarLog,
} from '../../core/entities/bus';

export interface IUserRepository extends IRepository<User> {
  findByEmail(email: string): Promise<User | null>;
  findByRole(role: UserRole): Promise<User[]>;
  /** Active users with role admin. */
  countActiveAdmins(): Promise<number>;
  /** Inserts `user` only if no active admin exists (race-safe). Returns null when one already exists. */
  createFirstAdmin(user: User): Promise<User | null>;
  /** Writes ONLY login_history and login_devices, so a password changed since the account was read stays. */
  recordSignIn(id: ID, history: string[], devices: LoginDevice[]): Promise<void>;
}

export interface IStudentRepository extends IRepository<Student> {
  /** r25: findAll() leaves out graduated students (every list, picker, login scope and chart reads it). */
  findAll(): Promise<Student[]>;
  /** r25: every student, graduated too: imports and roster matching (a graduated student keeps its match, never duplicated). */
  findAllWithGraduated(): Promise<Student[]>;
  saveMany(students: Student[]): Promise<void>;
  deleteAll(): Promise<void>;
  /** r25: writes ONLY graduated_at (null = un-graduate). False when there is no such student. */
  setGraduated(id: string, at: string | null): Promise<boolean>;
  /** The January rollover: graduate many in one write. */
  graduateMany(ids: string[], at: string): Promise<void>;
  /** L2 T20a: writes ONLY one phone field (a phoneEdit that Saved), encrypted at rest like save(). */
  setPhone(id: string, field: 'mobile' | 'parentPhone', value: string): Promise<void>;
  /** Rev 31: writes ONLY parent_name (null clears). save/saveMany keep the stored value when the object carries none. */
  setParentNames(rows: { id: string; parentName: string | null }[]): Promise<void>;
}

export interface ILeaderRepository extends IRepository<Leader> {
  findActive(): Promise<Leader[]>;
  saveMany(leaders: Leader[]): Promise<void>;
  deleteAll(): Promise<void>;
  // Writes ONLY the view-grades filter (null = "use my grades"). save/saveMany
  // never write it, so an edit or an import cannot wipe it.
  setViewGrades(id: string, grades: Grade[] | null): Promise<void>;
}

export interface IPrayerRepository extends IRepository<PrayerRequest> {
  findByStudent(studentId: string): Promise<PrayerRequest[]>;
  // M1 (2026-07-19): cascade-delete a student's prayers when the student
  // itself is deleted, so they don't persist forever invisibly (list() skips
  // an orphan) and undeletably (edit/delete throws NotFound for one). No-op
  // if the student has no prayers.
  deleteByStudent(studentId: string): Promise<void>;
}

export interface INoticeRepository extends IRepository<Notice> {
  /** Notices created at or after `iso`, newest first. */
  findSince(iso: string): Promise<Notice[]>;
  /** L1 (F-02): insert a feed row; false = a duplicate (same kind + recipient + key), nothing written.
   *  On Postgres it throws on a missing or non-UUID `toLeaderId`/`toUserId` (memory does not): producers catch per row. */
  add(n: Notice): Promise<boolean>;
  /** Rows of these kinds whose whole ref equals `ref`: new title/body (and recipients when given). Returns the count. */
  updateByRef(ref: string, kinds: NoticeKind[], patch: { title: string; body: string; recipients?: NoticeQuad[] }): Promise<number>;
  deleteByRef(ref: string, kinds: NoticeKind[]): Promise<number>;
  /** Every row created before `iso`, any kind. Returns the count. */
  deleteBefore(iso: string): Promise<number>;
  /** Review X3: every row addressed to this login (`to_user_id`); run when its role or quad changes. */
  deleteForUser(userId: string): Promise<number>;
}

/** Notice alert devices. Tiny table (one row per subscribed phone), so findAll is the send-time read. */
export interface INoticePushRepository extends IRepository<NoticePushSub> {
  /** Every device of this login, linked to a remembered phone or not. */
  deleteForUser(userId: ID): Promise<void>;
  /** This login's devices linked to a phone other than `phoneId`. Unlinked ones stay: nobody can tell whose they are. */
  deleteForOtherPhones(userId: ID, phoneId: ID): Promise<void>;
}

/** Alert send ledger. `claim` is true when this caller won the (kind, key, leader) row and may send. */
export interface IAlertSendRepository {
  claim(kind: 'bday' | 'lgrem' | 'dnc' | 'newp_assign', key: string, leaderId: string): Promise<boolean>;
  /** Consent prompts: one claim per (kind, key) for every recipient (prompt_sends, 0058). */
  claimOnce(kind: OnceKind, key: string): Promise<boolean>;
  /** Gives a once-claim back so the next run sends again (health and silent only, after a send that reached nobody). */
  releaseOnce(kind: OnceKind, key: string): Promise<void>;
  prune(before: Date): Promise<void>;
}

export interface IConnectionRepository extends IRepository<Connection> {
  findByStudent(studentId: string): Promise<Connection[]>;
  findByLeader(leaderId: string): Promise<Connection[]>;
  findByStudentAndLeader(studentId: string, leaderId: string): Promise<Connection | null>;
  deleteByStudentAndLeader(studentId: string, leaderId: string): Promise<boolean>;
  deleteAll(): Promise<void>;
}

export interface IServiceSessionRepository extends IRepository<ServiceSession> {
  findValid(): Promise<ServiceSession[]>;
  saveMany(sessions: ServiceSession[]): Promise<void>;
  deleteAll(): Promise<void>;
}

export interface IServiceAttendanceRepository {
  init(): Promise<void>;
  findBySession(sessionId: string): Promise<ServiceAttendance[]>;
  saveMany(records: ServiceAttendance[]): Promise<void>;
  deleteAll(): Promise<void>;
  findAll(): Promise<ServiceAttendance[]>;
  /** Attended sessions dated on or after sinceYmd, per student, over valid sessions (is_regular is not filtered: the importer always sets it).
   *  A student with no attendance row in any valid session is absent from the map (no data, not 0). One query. */
  countAttendedSince(studentIds: string[], sinceYmd: string): Promise<Map<string, number>>;
  /** The newest attended date (YYYY-MM-DD) per student, over valid sessions; a student who never attended is absent. One query. */
  lastAttended(studentIds: string[]): Promise<Map<string, string>>;
}

export interface ILifegroupRepository extends IRepository<Lifegroup> {
  saveMany(lifegroups: Lifegroup[]): Promise<void>;
  deleteAll(): Promise<void>;
  saveRoll(rows: LifegroupRollRow[]): Promise<void>;
  findRoll(): Promise<LifegroupRollRow[]>;
}

export interface ILifegroupWeekRepository extends IRepository<LifegroupWeek> {
  saveMany(weeks: LifegroupWeek[]): Promise<void>;
  deleteAll(): Promise<void>;
}

export interface ILifegroupAttendanceRepository {
  init(): Promise<void>;
  saveMany(records: LifegroupAttendance[]): Promise<void>;
  deleteAll(): Promise<void>;
  findAll(): Promise<LifegroupAttendance[]>;
}

export interface IImportRepository extends IRepository<ImportRecord> {
  findByType(type: 'service' | 'lifegroup'): Promise<ImportRecord[]>;
  deleteAll(): Promise<void>;
  /** "<row count>|<newest id or ''>": an added, deleted or cleared record changes it. */
  stamp(): Promise<string>;
  /** One import writes at a time. Supabase: held until the transaction ends; in memory: always true. */
  tryLock(): Promise<boolean>;
}

export interface ISettingsRepository extends IRepository<AppSettings> {
  getSettings(): Promise<AppSettings>;
  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
}

export interface IAuditRepository extends IRepository<AdminAuditEntry> {
}

/** GET /audits: one line per stored year, read without the snapshot (spec 2026-10-22 §5.7). */
export interface AuditSummary { year: number; label: string; uploadedAt: string; termKeys: string[]; }

export interface IConnectionAuditRepository extends IRepository<ConnectionAudit> {
  findByYear(year: number): Promise<ConnectionAudit | null>;
  findAllSummaries(): Promise<AuditSummary[]>;
  /** Upsert the (year, source) copy (spec §8). */
  saveSource(row: StoredAuditSource): Promise<void>;
  sources(year: number): Promise<StoredAuditSource[]>;
  /** Full Reset. */
  deleteAllSources(): Promise<void>;
  /** ONE transaction under pg_advisory_xact_lock(hashtext('audit:' + year)); fn gets a repository bound to it (spec §5.6). */
  withYearLock<T>(year: number, fn: (tx: IConnectionAuditRepository) => Promise<T>): Promise<T>;
}

export interface IBusRepository {
  init(): Promise<void>;
  listVehicles(): Promise<BusVehicle[]>;
  getVehicle(id: string): Promise<BusVehicle | null>;
  saveVehicle(v: BusVehicle): Promise<BusVehicle>;
  listLeaderPrefs(): Promise<BusLeaderPrefs[]>;
  getLeaderPrefs(leaderId: string): Promise<BusLeaderPrefs | null>;
  saveLeaderPrefs(p: BusLeaderPrefs): Promise<BusLeaderPrefs>;
  listGuests(): Promise<BusGuest[]>;
  getGuest(id: string): Promise<BusGuest | null>;
  saveGuest(g: BusGuest): Promise<BusGuest>;
  deleteGuest(id: string): Promise<void>;           // also deletes the guest's addresses
  listAddresses(owner: { studentId?: string; guestId?: string }): Promise<BusAddress[]>; // newest lastUsedAt first
  listAllAddresses(): Promise<BusAddress[]>; // every saved address, any order — "Past riders" groups these by owner
  getAddress(id: string): Promise<BusAddress | null>;
  saveAddress(a: BusAddress): Promise<BusAddress>;
  deleteAddress(id: string): Promise<void>;
  // Task C (owner, 2026-10-08): "delete" on a Past riders row — every saved address for this
  // person, student or guest. Never called while they're on tonight's run (service checks first).
  deleteAddressesOf(owner: { studentId?: string; guestId?: string }): Promise<void>;
  reassignGuestAddresses(guestId: string, studentId: string): Promise<void>;
  getRunByDate(serviceDate: string): Promise<BusRun | null>;
  getRun(id: string): Promise<BusRun | null>;
  listRuns(): Promise<BusRun[]>;                    // newest serviceDate first
  insertRunIfAbsent(r: BusRun): Promise<{ run: BusRun; created: boolean }>;
  bumpRun(runId: string, by: string, atIso: string): Promise<BusRun>; // version+1, lastChange*
  listRunVehicles(runId: string): Promise<BusRunVehicle[]>;
  saveRunVehicle(v: BusRunVehicleWrite): Promise<BusRunVehicle>;
  deleteRunVehicle(id: string): Promise<void>;
  listRunRiders(runId: string): Promise<BusRunRider[]>;
  getRunRider(id: string): Promise<BusRunRider | null>;
  saveRunRider(r: BusRunRider): Promise<BusRunRider>;
  /** Y5: writes ONLY stop_order, and only while the row is still in that car and still riding (a re-order must not undo a change made during the solve). */
  setStopOrder(riderId: string, runVehicleId: string, stopOrder: number): Promise<void>;
  deleteRunRider(id: string): Promise<void>;
  /** Batch reads for history (one query, not one per night). Empty ids → []. */
  listRunRidersOf(runIds: string[]): Promise<BusRunRider[]>;
  listRunVehiclesOf(runIds: string[]): Promise<BusRunVehicle[]>;
  listRunEdits(runIds: string[]): Promise<BusRunEdit[]>;   // newest first
  insertRunEdit(e: BusRunEdit): Promise<void>;
  // Bus consent via the Elvanto form (spec 2026-10-22, migration 0044).
  listConsentForms(): Promise<BusConsentForm[]>;
  /** Idempotent on (submissionId, childIndex): an existing row keeps its id, owner, source and createdAt. Returns how many were NEW. */
  upsertConsentForms(rows: BusConsentForm[]): Promise<number>;
  setConsentFormOwners(changes: { id: string; studentId: string | null; guestId: string | null }[]): Promise<void>;
  /** Forms with year < beforeYear; submits with submitted_at < submitsBefore. */
  purgeConsentForms(beforeYear: number, submitsBefore: string): Promise<void>;
  reassignGuestConsentForms(guestId: string, studentId: string): Promise<void>;
  insertConsentSubmit(s: BusConsentSubmit): Promise<void>;
  listConsentSubmits(): Promise<BusConsentSubmit[]>;
  /** Atomic: sets lock_by/lock_until only if the run is unlocked or the lock has expired; null = someone else holds it. */
  tryLock(runId: string, by: string, nowIso: string, untilIso: string): Promise<BusRun | null>;
  /** M1: only clears the lock if `by` still holds it — a generate that overran LOCK_MS must
   *  never clear a lock a second generate has since legitimately taken over. */
  releaseLock(runId: string, by: string): Promise<void>;
  setUndo(runId: string, snapshot: BusUndoEntry[] | null, untilIso: string | null): Promise<void>;
  /** Writes ONLY available_pool_leader_ids — must not clobber a live lock or other run fields. */
  setPoolIds(runId: string, ids: string[]): Promise<void>;
  /** L7: writes ONLY logged_at / logged_by / car_log (saveRunVehicle never touches them). */
  saveCarLog(runVehicleId: string, v: { loggedAt: string; loggedBy: string | null; carLog: BusCarLog }): Promise<void>;
  /** L7 retention: deletes runs with serviceDate < cutoff and (cascade) their cars, riders, edits, lift asks. Returns the run count. */
  deleteRunsBefore(serviceDate: string): Promise<number>;
  listLiftAsks(runId: string): Promise<{ studentId: string; needsLift: boolean }[]>;
  /** true when this call inserted the row (the one claim per student per night). */
  insertLiftAskIfAbsent(runId: string, studentId: string, claim?: string | null): Promise<boolean>; // true: inserted, or this claim's own unanswered row
  /** Upsert: the row ends with needsLift true whether or not an ask existed. */
  setLiftNeeded(runId: string, studentId: string): Promise<void>;
  /** CI-10 undo: needsLift back to false; the ask row stays (the door is not asked again tonight). No row: no-op. */
  clearLiftNeeded(runId: string, studentId: string): Promise<void>;
}


/** ID Checks (spec 2026-10-30 §7.1). Archived = leaderId null (leader deleted); archived entries never reach a leader read. */
export interface IIdCheckRepository {
  init(): Promise<void>;
  findEntry(id: string): Promise<IdCheckEntry | null>;
  /** held_on desc, updated_at desc. */
  listByLeader(leaderId: string): Promise<IdCheckEntry[]>;
  /** leaderId -> latest finished check held_on. */
  lastFinished(leaderIds: string[]): Promise<Map<string, string>>;
  /** leaderId -> newest unfinished check. */
  inProgress(leaderIds: string[]): Promise<Map<string, { id: string; authorId: string; authorName: string }>>;
  /** finished = stored.finished OR e.finished; kind/authorId/authorName/createdAt never change on update. */
  upsert(e: IdCheckEntry): Promise<IdCheckEntry>;
  deleteEntry(id: string): Promise<void>;
  ticks(): Promise<IdCheckTick[]>;
  ticksForLeader(leaderId: string): Promise<IdCheckTick[]>;
  setTicks(userId: string, leaderIds: string[], on: boolean): Promise<void>;
  /** Grouped by leader_name; never returns content. */
  archivedGroups(): Promise<{ name: string; count: number; lastOn: string }[]>;
  deleteArchived(name: string): Promise<number>;
  attachArchived(name: string, leaderId: string, leaderName: string): Promise<number>;
  /** Gift picks only (spec 2026-12-08 §5.6-5.7): newest check with picks per leader. The one reader of content for a non-ticked viewer; it can never return a note. */
  giftPicks(leaderIds: string[]): Promise<Map<string, GiftPicks & { checkedOn: string }>>;
}

/** Quad leader PINs (0076), one per shared Junior/Senior login. */
export interface IQuadPinRepository {
  find(userId: string): Promise<QuadPin | null>;
  findAll(): Promise<QuadPin[]>;
  /** A new PIN, or a replacement: unlocks and zeroes the count. */
  set(userId: string, pinHash: string, leaderName: string | null): Promise<void>;
  /** The name alone: PIN and try count stay. false = no PIN set. */
  setName(userId: string, leaderName: string | null): Promise<boolean>;
  clear(userId: string): Promise<void>;
  /** Counts one try BEFORE the PIN is compared, atomically. null = locked, or no PIN: do not compare. */
  countTry(userId: string): Promise<QuadPin | null>;
  /** After a right PIN. Only while pinHash is still the stored one. */
  clearTries(userId: string, pinHash: string): Promise<void>;
  /** Compare and swap: false when the PIN was set again in between. */
  change(userId: string, oldHash: string, newHash: string): Promise<boolean>;
}

/** Remembered phones (0080), one per browser that stays signed in. */
export interface IRememberedPhoneRepository {
  find(id: ID): Promise<RememberedPhone | null>;
  findAll(): Promise<RememberedPhone[]>;
  add(p: RememberedPhone): Promise<void>;
  /** false = already removed; never re-creates. */
  touch(id: ID, at: ISODateString): Promise<boolean>;
  setPw(id: ID, pw: string): Promise<void>;
  remove(id: ID): Promise<boolean>;
  /** The admin's Remove: the phone and the alert subscriptions made on it, in one step. Every other way a phone ends only unlinks
   *  them (0080, on delete set null). false = already gone. */
  removeWithAlerts(id: ID): Promise<boolean>;
  removeForUser(userId: ID): Promise<void>;
  /** This login's phones whose phoneEndsAt() is at or before `now`. */
  removeEnded(userId: ID, now: number): Promise<void>;
}

export interface ILifegroupLeaderAttendanceRepository {
  init(): Promise<void>;
  saveMany(rows: LifegroupLeaderAttendance[]): Promise<void>;
  deleteAll(): Promise<void>;
  findAll(): Promise<LifegroupLeaderAttendance[]>;
}
