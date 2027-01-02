import { createHash } from 'node:crypto';
import { z } from 'zod';
import { generateId } from '../utils/id';
import { assertCan, quadGenderOf, quadGradesOf } from './access-control';
import { invalidateTrendsCache } from './trends.service';
import { invalidateLgStatsCache } from './lifegroup-stats.service';
import { invalidateOverviewCache } from './overview.service';
import type {
  IStudentRepository,
  ILeaderRepository,
  IServiceSessionRepository,
  IServiceAttendanceRepository,
  ILifegroupRepository,
  ILifegroupWeekRepository,
  ILifegroupAttendanceRepository,
  ILifegroupLeaderAttendanceRepository,
  IImportRepository,
  ISettingsRepository,
} from '../repositories/interfaces/entity-repositories';
import type { Actor } from '../core/entities/user';
import type { Student } from '../core/entities/student';
import type { AppSettings } from '../core/entities/settings';
import { computeQuad, groupQuadOf, groupScopeOf, type Quad } from '../core/types/enums';
import { AppError, BadRequestError } from '../core/errors/app-error';
import { computeStatus } from './atrisk.service';
import { computeStudentAggregates, emptyStudentAggregate, type AggregateResult } from './aggregates';
import { isRealDob, saturdayOf } from './terms';
// Deliberate, narrow exception to "services depend on repo interfaces only":
// atomicity requires a real DB transaction handle, which only the Supabase
// layer can provide. Only used when `sql` is passed (PERSISTENCE=supabase);
// importing this is side-effect-free (no eager connection).
import type { SqlClient } from '../repositories/supabase/client';
import { bindImportRepos } from '../repositories/supabase/with-transaction';
import { nameKey } from './name-key';
import type { LifegroupRollRow, LifegroupLeaderAttendance } from '../core/entities/attendance';

// A "week" runs from the day after the service day through the service day — the
// calendar week that contains that week's service. Map any meeting date to the
// week-start on/before it so lifegroup attendance is bucketed per week (a group
// that meets twice in a week counts as one week). Default service day Friday (5)
// → Sat–Fri weeks, byte-identical to before (structure.serviceDayOfWeek, §5).
// Shares terms.ts's saturdayOf so the anchor can't drift between the two.
function weekStartOf(isoDate: string, serviceDayOfWeek: number = 5): string {
  return saturdayOf(isoDate, serviceDayOfWeek);
}

// Tolerates "Year 7", "Grade 7", "7th", "Yr 7" (design doc 03 §6.2 point 2) —
// extracts the first integer found rather than requiring a bare number.
// Passes non-strings through untouched so the existing coerce/range checks
// still run (and still reject/report anything with no digits at all).
function preprocessGradeText(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const m = v.match(/\d{1,2}/);
  return m ? m[0] : v;
}

// Built per-import from structure.gradeMin/gradeMax (§5.1a) — the grade range is
// now configurable, so a grade outside it is *reported* (row skipped with a
// reason) rather than silently accepted. Defaults yield the old 7–12 bound.
function makeServiceRowSchema(gradeMin: number, gradeMax: number) {
  return z.object({
    first_name: z.string().min(1),
    last_name: z.string().min(1),
    gender: z.string(),
    grade: z.preprocess(preprocessGradeText, z.coerce.number().int().min(gradeMin).max(gradeMax).nullable().optional()),
    mobile: z.string().optional(),
    phone: z.string().optional(),
    parent_phone: z.string().optional(),
    guardian_phone: z.string().optional(),
    date_of_birth: z.string().optional(),
    birthday: z.string().optional(),
  });
}

const GroupMemberSchema = z.object({
  first_name: z.string().min(1),
  last_name: z.string().min(1),
  attendance: z.array(z.boolean().nullable()),
});

const GroupDataSchema = z.object({
  name: z.string().min(1),
  meetings: z.array(z.string()),
  members: z.array(GroupMemberSchema),
});

const GroupImportPayloadSchema = z.object({
  groups: z.array(GroupDataSchema),
});

// No silent drops (design doc 03 §6.1 point 2): every row that fails
// validation, and every same-upload name collision, is counted and sampled
// here instead of just vanishing into a success count. Mirrors the pattern
// connection-allocations.ts already uses for its unmatched/ambiguous report.
const oldestFirst = (a: { createdAt: string; id: string }, b: { createdAt: string; id: string }) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** D6: pick the stored student a row belongs to. DOB match wins; a row whose DOB differs from every
 *  candidate's DOB is a new person when the file holds 2+ DOBs for that name; otherwise merge (the oldest if 2+, flagged ambiguous). */
function pickSameName<T extends { id: string; createdAt: string; dateOfBirth?: string | null }>(
  candidates: T[], dob: string | null, multiDob: boolean,
): { pick: T | null; ambiguous: boolean } {
  if (candidates.length === 0) return { pick: null, ambiguous: false };
  const hit = dob ? candidates.find((c) => c.dateOfBirth === dob) : undefined;
  if (hit) return { pick: hit, ambiguous: false };
  // 2+ distinct DOBs for this name in the file = different people: never a DOB-correcting merge.
  // A stored student with no DOB yet is filled first (oldest), so no orphan duplicate is made.
  if (dob && multiDob) {
    const blank = candidates.filter((c) => !c.dateOfBirth).sort(oldestFirst)[0];
    return { pick: blank ?? null, ambiguous: false };
  }
  // Single DOB in file: a differing stored DOB is a correction, so merge below.
  const oldest = [...candidates].sort(oldestFirst)[0]!;
  return { pick: oldest, ambiguous: candidates.length > 1 };
}

export interface ImportReport {
  skippedRows: Array<{ row: number; reason: string }>;
  nameCollisions: Array<{ name: string; count: number }>;
  warnings: Array<{ name: string; reason: string }>; // imported, but someone should look (QA #26, BRK-14)
}

const NO_GENDER = "no gender recorded (blank or not recognised), so the girls' and guys' logins can't see them. Fix it in the attendance file and import again.";

function emptyImportReport(): ImportReport {
  return { skippedRows: [], nameCollisions: [], warnings: [] };
}

export interface ImportResult {
  importId: string;
  type: 'service';
  rowCount: number;
  studentsAdded: number;
  studentsUpdated: number;
  sessionsAdded: number;
  report: ImportReport;
}

export interface GroupImportResult {
  importId: string;
  type: 'lifegroup';
  rowCount: number;
  groupsAdded: number;
  studentsAdded: number;
  studentsUpdated: number;
  weeksAdded: number;
  report: ImportReport;
}

export interface ImportHistoryEntry {
  id: string;
  filename: string;
  rowCount: number;
  studentsAdded: number;
  studentsUpdated: number;
  sessionsAdded: number;
  status: 'ok' | 'error';
  errorMessage: string | null;
  importedAt: string;
}

export interface ImportService {
  /** importId: the id the import record gets; one already used is refused as busy. stamp: imports.stamp() taken before the caller's own checks,
   *  so an import saved since then is refused as busy too. */
  importServiceCsv(actor: Actor, rows: unknown[], filename: string, opts?: { importId?: string; stamp?: string }): Promise<ImportResult>;
  importGroupCsv(actor: Actor, payload: unknown, filename: string, opts?: { importId?: string; stamp?: string }): Promise<GroupImportResult>;
  listHistory(actor: Actor): Promise<ImportHistoryEntry[]>;
  deleteImport(actor: Actor, id: string): Promise<void>;
  clearHistory(actor: Actor): Promise<void>;
}

/** The same data gives the same fingerprint by either route. `data` = the rows, or the groups, as received. */
export function importFingerprint(type: 'service' | 'lifegroup', data: unknown): string {
  return createHash('sha256').update(`${type}\n${JSON.stringify(data)}`).digest('hex');
}

/** Matches "(<tag>)", "(<tag>s)", "(assistant <tag>)", "(assistant <tag>s)" — <tag> defaults to "leader" (import.leaderTag, design
 *  doc 03 §6.2 point 5) but some ministries use a different name-tag word for their group leads. */
export function leaderTagRe(tag: string): RegExp {
  return new RegExp(`\\(\\s*(?:assistant\\s+)?${(tag || 'leader').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\s*\\)`, 'i');
}

/** Run first in the write: no other import is writing, none ran (and no history was removed) since `stamp` was taken, and the id is
 *  free. Each check is its own statement after the lock, so on the database it sees what the import before it saved. */
async function assertAlone(imports: IImportRepository, stamp: string, importId: string): Promise<void> {
  if (!(await imports.tryLock()) || (await imports.stamp()) !== stamp || (await imports.findById(importId))) {
    throw new AppError('IMPORT_BUSY', 'Another import just ran. Choose the file again.', 409);
  }
}

// dateOrder ('DMY' default = current behaviour) drives which of a slash-
// separated date's two leading groups is the day vs the month — but only
// when it's actually ambiguous. A group > 12 can only be a day, so it
// auto-resolves regardless of the configured order (design doc 03 §6.2
// point 3) — this is what lets a file mixing a few unambiguous dates not
// misparse even under the "wrong" setting.
function normalizeDob(raw: string | null | undefined, dateOrder: 'DMY' | 'MDY' = 'DMY'): string | null {
  const d = parseDob(raw, dateOrder);
  return d && isRealDob(d) ? d : null; // BRK-14: "32/13/2099" is no date; the existing value (or blank) stands
}
function parseDob(raw: string | null | undefined, dateOrder: 'DMY' | 'MDY'): string | null {
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const slash = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) {
    const a = parseInt(slash[1]!, 10);
    const b = parseInt(slash[2]!, 10);
    // First group > 12 can only be a day (so the format is D*/M*, regardless
    // of dateOrder); second group > 12 can only be a day (so format is M*/D*).
    const isDayFirst = a > 12 ? true : b > 12 ? false : dateOrder === 'DMY';
    const day = isDayFirst ? slash[1]! : slash[2]!;
    const month = isDayFirst ? slash[2]! : slash[1]!;
    return `${slash[3]}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }
  // Dash-separated fallback (rare) — kept as the pre-existing MM-DD-YYYY reading.
  const mmdd = raw.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (mmdd) return `${mmdd[3]}-${mmdd[1]!.padStart(2, '0')}-${mmdd[2]!.padStart(2, '0')}`;
  const d = new Date(raw);
  if (!isNaN(d.getTime())) return d.toISOString().split('T')[0]!;
  return null;
}

/** 2026-11-21: an import's group name -> its Elvanto group id, only for a name no other group shares (else no id: Reconcile lists it). */
export function groupIdsByName(groups: { name: string; groupId: string }[]): Map<string, string> {
  const m = new Map<string, string>(), dup = new Set<string>();
  for (const g of groups) { const k = g.name.trim().toLowerCase(); if (m.has(k)) dup.add(k); m.set(k, g.groupId); }
  for (const k of dup) m.delete(k);
  return m;
}

export function parseGroupName(name: string): { grade: number | null; gender: 'male' | 'female' | null; quad: Quad | null } {
  const s = groupScopeOf(name); // who sees it: groupVisible (link.service) reads the whole scope from the name
  return { grade: s.grades[0] ?? null, gender: s.genders.length === 1 ? s.genders[0]! : null, quad: groupQuadOf(name) };
}

// Apply a recomputed term split to every student. Both import paths call this
// after writing their stream's raw rows, so service AND lifegroup current/
// previous-term counts stay consistent regardless of which stream was imported
// or in what order. At-risk is computed from the CURRENT term (the default
// everywhere). svcTotal/prevSvcTotal are global valid-session counts; grp totals
// are per-student weeks-the-group-ran in each term.
function applyAggregatesToStudents(
  base: Student[],
  agg: AggregateResult,
  settings: AppSettings,
  now: string,
): Student[] {
  return base.map((s) => {
    const a = agg.byStudent.get(s.id) ?? emptyStudentAggregate();
    return {
      ...s,
      svcAttended: a.svcAttended,
      svcTotal: agg.svcTotal,
      prevSvcAttended: a.prevSvcAttended,
      prevSvcTotal: agg.prevSvcTotal,
      grpAttended: a.grpAttended,
      grpTotal: a.grpTotal,
      grpMetWeeks: a.grpMetWeeks,
      prevGrpAttended: a.prevGrpAttended,
      prevGrpTotal: a.prevGrpTotal,
      atRiskStatus: computeStatus(
        a.svcAttended, agg.svcTotal, a.grpAttended, a.grpTotal,
        a.prevSvcAttended, agg.prevSvcTotal, a.prevGrpAttended, a.prevGrpTotal,
      ),
      updatedAt: now,
    };
  });
}

export function makeImportService(
  studentRepo: IStudentRepository,
  sessionRepo: IServiceSessionRepository,
  attendanceRepo: IServiceAttendanceRepository,
  importRepo: IImportRepository,
  settingsRepo: ISettingsRepository,
  lifegroupRepo: ILifegroupRepository,
  lifegroupWeekRepo: ILifegroupWeekRepository,
  lifegroupAttendanceRepo: ILifegroupAttendanceRepository,
  leaderRepo: ILeaderRepository,
  // Non-null only when PERSISTENCE=supabase — enables wrapping each import's
  // delete+repopulate in a real DB transaction (see writeServiceImport/
  // writeGroupImport below). In-memory/JSON mode has no transaction primitive
  // and doesn't need one (single process, no partial-crash story to model).
  sql: SqlClient | null = null,
  // Bus Ministry walk-in guest linking (optional — no-op if omitted). Called
  // after a successful import; a failure here never fails the import itself.
  onImported?: (kind: 'service' | 'lifegroup') => Promise<unknown>,
  // Elvanto group id keyed by `name.trim().toLowerCase()` (from link_groups).
  // A failure gives every group a null id; it never fails the import.
  groupIds?: () => Promise<Map<string, string>>,
  // Leaders Discipleship: the leader marks of a group report (spec §6.2). Optional so every older call site compiles; no repo = no leader rows.
  lifegroupLeaderAttendance?: ILifegroupLeaderAttendanceRepository,
): ImportService {
  return {
    async listHistory(actor) {
      assertCan(actor, 'import:run');
      const records = await importRepo.findAll();
      records.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
      return records.map((r) => ({
        id: r.id,
        filename: r.filename,
        rowCount: r.rowCount,
        studentsAdded: r.studentsAdded,
        studentsUpdated: r.studentsUpdated,
        sessionsAdded: r.sessionsAdded,
        status: r.status,
        errorMessage: r.errorMessage,
        importedAt: r.importedAt,
      }));
    },

    async importServiceCsv(actor, rows, filename, opts) {
      assertCan(actor, 'import:run');
      if (!Array.isArray(rows) || rows.length === 0) {
        throw new BadRequestError('No data rows provided');
      }

      const stamp = opts?.stamp ?? await importRepo.stamp(); // before every other read: assertAlone compares it
      // Two reads upfront — parallel
      const [settings, allStudents] = await Promise.all([
        settingsRepo.getSettings(),
        studentRepo.findAllWithGraduated(), // r25: a graduated student is updated, never made again
      ]);

      const importId = opts?.importId ?? generateId();
      const now = new Date().toISOString();

      // Detect session date columns — ISO (YYYY-MM-DD) or Excel short-date (DD-MMM / D-MMM-YY)
      const sampleRow = rows[0] as Record<string, unknown>;
      const MONTH_MAP: Record<string, string> = {
        jan:'01',feb:'02',mar:'03',apr:'04',may:'05',jun:'06',
        jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12',
      };
      function normaliseDate(key: string): string | null {
        if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return key;
        const m = key.match(/^(\d{1,2})-([A-Za-z]{3})(?:-(\d{2,4}))?$/);
        if (!m) return null;
        const day = m[1]!.padStart(2, '0');
        const mon = MONTH_MAP[m[2]!.toLowerCase()];
        if (!mon) return null;
        let year: number;
        if (m[3]) {
          year = m[3].length === 2 ? 2000 + parseInt(m[3], 10) : parseInt(m[3], 10);
        } else {
          const nowDate = new Date();
          year = nowDate.getFullYear();
          const parsed = new Date(`${year}-${mon}-${day}`);
          if (parsed.getTime() - nowDate.getTime() > 60 * 24 * 3600 * 1000) year--;
        }
        return `${year}-${mon}-${day}`;
      }
      const allDateKeys = Object.keys(sampleRow).filter((k) => normaliseDate(k) !== null);
      const normalisedDates = new Map<string, string>(allDateKeys.map((k) => [k, normaliseDate(k)!]));
      const dateKeys = [...normalisedDates.values()];

      // Build session objects in memory
      const sessionMap = new Map<string, string>(); // isoDate -> sessionId
      const sessionsToCreate: Parameters<typeof sessionRepo.save>[0][] = [];
      for (let i = 0; i < allDateKeys.length; i++) {
        const origKey = allDateKeys[i];
        if (!origKey) continue;
        const dateKey = normalisedDates.get(origKey)!;
        const sessionId = generateId();
        sessionMap.set(dateKey, sessionId);
        sessionsToCreate.push({
          id: sessionId,
          importId,
          sessionDate: dateKey,
          sessionName: dateKey,
          isRegular: true,
          isValid: true,
          totalAttendance: 0,
          sortOrder: i,
          createdAt: now,
        });
      }

      // Build student lookup from preloaded list
      // name -> every student with that name (D6: DOB tells same-name people apart).
      const studentByName = new Map<string, typeof allStudents>();
      for (const s of allStudents) {
        const k = `${s.firstName.toLowerCase()} ${s.lastName.toLowerCase()}`;
        studentByName.set(k, [...(studentByName.get(k) ?? []), s]);
      }

      let studentsAdded = 0;
      let studentsUpdated = 0;
      const report = emptyImportReport();
      // Same-upload name-collision counter (design §6.1 point 3) — two rows in
      // THIS file sharing a name key silently merge into one student today;
      // now at least surfaced as a warning (not blocked — DOB, when present on
      // both sides, is what actually disambiguates two same-named people).
      const nameMerges = new Map<string, number>(); // rows that could NOT be told apart and merged (D6)
      const nameRows = new Map<string, number>(); // all rows per name; reported as the count for a collided name
      // Map keyed by student ID — prevents duplicate-row errors when the CSV has the same
      // student appearing more than once (ON CONFLICT cannot affect same row twice)
      const studentsToSaveMap = new Map<string, Parameters<typeof studentRepo.save>[0]>();
      // Map keyed by "studentId:sessionId" — same student in multiple CSV rows could produce
      // duplicate (student_id, session_id) pairs that break the bulk ON CONFLICT INSERT
      const attendanceMap = new Map<string, Parameters<typeof attendanceRepo.saveMany>[0][number]>();

      // Process all rows in memory — compute final svcAttended/svcTotal/atRiskStatus here
      // so the final student save pass is eliminated entirely.
      const ServiceRowSchema = makeServiceRowSchema(
        settings.ministryConfig.structure.gradeMin,
        settings.ministryConfig.structure.gradeMax,
      );
      // Pre-scan: distinct DOBs per name in this file (order-independent "different people" test).
      const dobsByName = new Map<string, Set<string>>();
      for (const rr of rows) {
        const p0 = ServiceRowSchema.safeParse(rr);
        if (!p0.success) continue;
        const d = normalizeDob(p0.data.date_of_birth ?? p0.data.birthday ?? null, settings.ministryConfig.import.dateOrder);
        const k = `${p0.data.first_name.toLowerCase()} ${p0.data.last_name.toLowerCase()}`;
        if (d) dobsByName.set(k, (dobsByName.get(k) ?? new Set<string>()).add(d));
      }
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const rawRow = rows[rowIndex];
        const parsed = ServiceRowSchema.safeParse(rawRow);
        if (!parsed.success) {
          const reason = parsed.error.issues.map((i) => `${i.path.join('.') || 'row'}: ${i.message}`).join('; ');
          report.skippedRows.push({ row: rowIndex, reason });
          continue;
        }
        const row = parsed.data;
        const genderLower = row.gender.toLowerCase();
        const normalGender: 'male' | 'female' | 'other' =
          genderLower === 'f' || genderLower === 'female' ? 'female' :
          genderLower === 'm' || genderLower === 'male' ? 'male' : 'other';

        const nameKey = `${row.first_name.toLowerCase()} ${row.last_name.toLowerCase()}`;
        const rowDob = normalizeDob(row.date_of_birth ?? row.birthday ?? null, settings.ministryConfig.import.dateOrder);
        const rawDob = row.date_of_birth ?? row.birthday;
        if (rawDob && !rowDob) report.warnings.push({ name: `${row.first_name} ${row.last_name}`, reason: `date of birth "${rawDob.slice(0, 20)}" is not a real date, so it was not saved.` });
        nameRows.set(nameKey, (nameRows.get(nameKey) ?? 0) + 1);
        const candidates = studentByName.get(nameKey) ?? [];
        const { pick: existing, ambiguous } = pickSameName(candidates, rowDob, (dobsByName.get(nameKey)?.size ?? 0) > 1);
        if (existing && (ambiguous || studentsToSaveMap.has(existing.id))) nameMerges.set(nameKey, (nameMerges.get(nameKey) ?? 0) + 1);

        let studentId: string;
        let baseStudent: Parameters<typeof studentRepo.save>[0];

        if (existing) {
          studentId = existing.id;
          // Non-destructive merge: contact fields and date of birth fall back to
          // the EXISTING value when the upload omits them (no column) or leaves
          // the cell blank — so a service export without a birthday column never
          // wipes a birthday we already hold. A *present* value still updates it.
          const incomingMobile = row.mobile ?? row.phone ?? null;
          const incomingParentPhone = row.parent_phone ?? row.guardian_phone ?? null;
          const incomingDob = normalizeDob(row.date_of_birth ?? row.birthday ?? null, settings.ministryConfig.import.dateOrder);
          // QA #26: a known gender in the file fills an unknown one; a blank cell never clears a known one.
          const gender = existing.gender === 'other' ? normalGender : existing.gender;
          baseStudent = {
            ...existing,
            gender,
            grade: row.grade ?? existing.grade,
            mobile: incomingMobile ?? existing.mobile ?? null,
            parentPhone: incomingParentPhone ?? existing.parentPhone ?? null,
            dateOfBirth: incomingDob ?? existing.dateOfBirth ?? null,
            quad: computeQuad(row.grade ?? existing.grade, gender),
            updatedAt: now,
          };
          if (!studentsToSaveMap.has(studentId)) studentsUpdated++;
        } else {
          const grade = row.grade ?? null;
          studentId = generateId();
          baseStudent = {
            id: studentId,
            firstName: row.first_name,
            lastName: row.last_name,
            gender: normalGender,
            grade,
            quad: computeQuad(grade, normalGender),
            mobile: row.mobile ?? row.phone ?? null,
            parentPhone: row.parent_phone ?? row.guardian_phone ?? null,
            dateOfBirth: normalizeDob(row.date_of_birth ?? row.birthday ?? null, settings.ministryConfig.import.dateOrder),
            svcAttended: 0,
            svcTotal: 0,
            grpAttended: 0,
            grpTotal: 0,
            grpMetWeeks: 0,
            prevSvcAttended: 0,
            prevSvcTotal: 0,
            prevGrpAttended: 0,
            prevGrpTotal: 0,
            atRiskStatus: null,
            dataSource: filename,
            createdAt: now,
            updatedAt: now,
          };
          studentsAdded++;
        }

        // Record attendance for this row's date columns. Session validity
        // (>= floor) and per-student svc counts are computed in a second pass
        // below, once attendance for every session has been tallied.
        for (const [origKey, isoDate] of normalisedDates.entries()) {
          const sessionId = sessionMap.get(isoDate);
          if (!sessionId) continue;
          const val = (rawRow as Record<string, unknown>)[origKey];
          const attended = val === true || val === 'true' || val === '1' ||
            String(val).toLowerCase() === 'yes' || String(val) === 'Y';
          // r22 U1: same-name rows merge into one student (nameCollisions); OR the marks so a later N never wipes a Y.
          const key = `${studentId}:${sessionId}`;
          attendanceMap.set(key, { studentId, sessionId, attended: attended || !!attendanceMap.get(key)?.attended });
        }

        studentsToSaveMap.set(studentId, baseStudent);
        studentByName.set(nameKey, [...candidates.filter((c) => c.id !== studentId), baseStudent]);
      }

      // QA #26: only a strict gender policy hides them.
      if (settings.ministryConfig.structure.genderPolicy === 'strict') {
        for (const s of studentsToSaveMap.values()) if (s.gender === 'other') report.warnings.push({ name: `${s.firstName} ${s.lastName}`, reason: NO_GENDER });
      }

      // ── Second pass: which Fridays count as "valid services"? ──
      // A session counts only if the WHOLE-ministry attendance that week meets
      // the floor (default 100). Everything below — holidays, term breaks,
      // future-dated columns — is disregarded entirely.
      const minAttendance = settings.serviceMinAttendance;
      const sessionAttendedCount = new Map<string, number>();
      for (const rec of attendanceMap.values()) {
        if (rec.attended) sessionAttendedCount.set(rec.sessionId, (sessionAttendedCount.get(rec.sessionId) ?? 0) + 1);
      }
      for (const s of sessionsToCreate) {
        const cnt = sessionAttendedCount.get(s.id) ?? 0;
        s.totalAttendance = cnt;
        s.isValid = cnt >= minAttendance;
      }
      const attendanceRecords = [...attendanceMap.values()];

      // QA #18: this import REPLACES all service attendance, so a file holding none (a roster, or dated columns nobody is
      // marked in) would erase it. Refused only when there is attendance to lose; a first import with no dates still works.
      if (sessionAttendedCount.size === 0 && (await attendanceRepo.findAll()).some((a) => a.attended)) {
        throw new BadRequestError("Nothing was changed. This file has no attendance in it, and importing it would erase the attendance already saved. To update attendance, import the full Service Individual Attendance export, with its dated columns.");
      }

      // ── Term split (this term vs previous) over BOTH streams. ──
      // Service-date gaps > termGapDays set the boundaries; the SAME boundaries
      // are applied to the stored lifegroup weeks so service and group numbers
      // agree on where the term break falls. Group data is read fresh from the
      // repos (it isn't part of this service import) and re-split here.
      const [allWeeks, allLgAtt] = await Promise.all([
        lifegroupWeekRepo.findAll(),
        lifegroupAttendanceRepo.findAll(),
      ]);
      const weekStartById = new Map(allWeeks.map((w) => [w.id, w.weekStart]));
      const agg = computeStudentAggregates({
        termGapDays: settings.termGapDays,
        serviceDayOfWeek: settings.ministryConfig.structure.serviceDayOfWeek,
        serviceSessions: sessionsToCreate.map((s) => ({ id: s.id, date: s.sessionDate, valid: s.isValid })),
        serviceAttendance: attendanceRecords,
        weekStartById,
        lifegroupAttendance: allLgAtt.map((r) => ({ studentId: r.studentId, weekId: r.weekId, attended: r.attended })),
      });

      // Full student save set: CSV students (identity/contact updates + any new)
      // overlaid on existing students; everyone gets the recomputed split. This is
      // the replace semantics — students absent from the CSV keep their row and
      // connections, their service counts simply fall to 0 for this term.
      const baseById = new Map<string, Student>();
      for (const s of allStudents) baseById.set(s.id, s);
      for (const [id, s] of studentsToSaveMap) baseById.set(id, s);
      const studentsToSave = applyAggregatesToStudents([...baseById.values()], agg, settings, now);

      // Replace prior service data (sessions + attendance cascade). Students and
      // connections are NOT touched. Wrapped in a single DB transaction when
      // running against Supabase — a crash/kill between the delete and the
      // repopulate previously left the tables truncated-but-empty (the
      // documented data-loss gap); sql.begin() rolls the whole block back on
      // any thrown error, matching the in-memory path's effectively-atomic
      // single-process behaviour.
      const writeServiceImport = async (repos: {
        attendance: IServiceAttendanceRepository; sessions: IServiceSessionRepository;
        imports: IImportRepository; students: IStudentRepository;
      }) => {
        await assertAlone(repos.imports, stamp, importId);
        await repos.attendance.deleteAll();
        await repos.sessions.deleteAll();

        // All writes — ordered to satisfy FKs, each step a single bulk SQL statement
        // 1. Import record first (service_sessions.import_id FK)
        await repos.imports.save({
          id: importId, type: 'service', filename, fileHash: '',
          rowCount: rows.length, sessionsAdded: 0, studentsAdded: 0, studentsUpdated: 0,
          status: 'ok', errorMessage: null, importedAt: now, importedBy: actor.id,
        });

        // 2. Sessions + students — each a single bulk INSERT ... ON CONFLICT DO UPDATE
        await repos.sessions.saveMany(sessionsToCreate);
        await repos.students.saveMany(studentsToSave);

        // 3. Attendance (depends on sessions + students)
        await repos.attendance.saveMany(attendanceRecords);

        // 4. Update import record with final counts
        await repos.imports.save({
          id: importId, type: 'service', filename, fileHash: importFingerprint('service', rows),
          rowCount: rows.length, sessionsAdded: dateKeys.length, studentsAdded, studentsUpdated,
          status: 'ok', errorMessage: null, importedAt: now, importedBy: actor.id,
          result: { counts: { studentsAdded, studentsUpdated, sessionsAdded: dateKeys.length }, skipped: report.skippedRows.length, collisions: nameMerges.size },
        });
      };

      if (sql) {
        await sql.begin(async (tx) => {
          const r = bindImportRepos(tx as unknown as SqlClient); // TransactionSql structurally supports every tagged-template call the repos make; postgres.js just types it separately from Sql
          await writeServiceImport({ attendance: r.attendance, sessions: r.sessions, imports: r.imports, students: r.students });
        });
      } else {
        // In-memory persistence: single process, no partial-crash story
        // worth modelling — no transaction primitive to wrap with anyway.
        await writeServiceImport({ attendance: attendanceRepo, sessions: sessionRepo, imports: importRepo, students: studentRepo });
      }

      for (const name of nameMerges.keys()) report.nameCollisions.push({ name, count: nameRows.get(name)! });

      invalidateTrendsCache();
      invalidateLgStatsCache();
      invalidateOverviewCache();
      if (onImported) await onImported('service').catch(() => undefined); // bus walk-in linking; never fails an import
      return { importId, type: 'service', rowCount: rows.length, studentsAdded, studentsUpdated, sessionsAdded: dateKeys.length, report };
    },

    async importGroupCsv(actor, payload, filename, opts) {
      assertCan(actor, 'import:run');

      const parsed = GroupImportPayloadSchema.safeParse(payload);
      if (!parsed.success) throw new BadRequestError('Invalid group import data');

      const { groups } = parsed.data;
      if (groups.length === 0) throw new BadRequestError('No groups found in upload');

      const stamp = opts?.stamp ?? await importRepo.stamp(); // before every other read: assertAlone compares it
      // Everything this import needs to read, in one round-trip instead of two
      // separate sequential batches (sessions/attendance used later for the term
      // split). Read BEFORE the delete+write phase below — none of these tables
      // are touched by this import, so there's no ordering dependency, and
      // reading first keeps the delete/repopulate as one tight transactional
      // block (see writeGroupImport below).
      const [allStudents, settings, existingLeaders, allSessions, allSvcAtt, gIds] = await Promise.all([
        studentRepo.findAllWithGraduated(), // r25: a graduated student is updated, never made again
        settingsRepo.getSettings(),
        leaderRepo.findAll(),
        sessionRepo.findAll(),
        attendanceRepo.findAll(),
        groupIds ? groupIds().catch(() => new Map<string, string>()) : Promise.resolve(new Map<string, string>()),
      ]);

      const importId = opts?.importId ?? generateId();
      const now = new Date().toISOString();
      let groupsAdded = 0, studentsAdded = 0, studentsUpdated = 0, rowCount = 0;

      // Same-name students: the group export has no DOB, so attendance goes to the oldest (D6).
      const studentByName = new Map<string, typeof allStudents[0]>();
      for (const s of [...allStudents].sort(oldestFirst).reverse()) studentByName.set(`${s.firstName.toLowerCase()} ${s.lastName.toLowerCase()}`, s);

      // Leaders touched by this import (created OR existing ones we augment with
      // an extra grade focus). Keyed by lowercase full name.
      const existingLeaderByName = new Map<string, typeof existingLeaders[0]>();
      for (const l of existingLeaders) existingLeaderByName.set(l.fullName.toLowerCase(), l);
      const leadersToWrite = new Map<string, Parameters<typeof leaderRepo.save>[0]>();

      // Monday-week registry, keyed PER GROUP. lifegroup_attendance's PK is
      // (student_id, week_id), so a student in two groups must get a DISTINCT
      // week_id per group — otherwise the same (student_id, week_id) appears
      // twice in one bulk insert and Postgres rejects the ON CONFLICT.
      const weekByKey = new Map<string, { id: string; weekStart: string }>();
      const ensureWeek = (lifegroupId: string, weekStart: string): string => {
        const k = `${lifegroupId}|${weekStart}`;
        let e = weekByKey.get(k);
        if (!e) { e = { id: generateId(), weekStart }; weekByKey.set(k, e); }
        return e.id;
      };

      const newLifegroups: Parameters<typeof lifegroupRepo.save>[0][] = [];
      const rollRows: LifegroupRollRow[] = []; // full youth roll (incl. zero-attendance members), for reconciliation
      const attendanceRecords: Parameters<typeof lifegroupAttendanceRepo.saveMany>[0] = [];
      // Leader marks (Leaders Discipleship): key leaderId|lifegroupId|weekStart. Names never stored or logged.
      const leaderMarkRows = new Map<string, LifegroupLeaderAttendance>();
      // studentId -> running grp totals (a student can be in more than one group)
      const grpByStudent = new Map<string, { obj: Parameters<typeof studentRepo.save>[0]; attended: number; total: number }>();

      const LEADER_RE = leaderTagRe(settings.ministryConfig.import.leaderTag);
      const LEADER_RE_G = new RegExp(LEADER_RE, 'ig');

      for (const group of groups) {
        const { grade: gGrade, gender: gGender, quad: gQuad } = parseGroupName(group.name);
        // Lifegroup is always created fresh (we cleared above).
        const lifegroup = {
          id: generateId(),
          fullName: group.name,
          shortName: group.name.replace(/^[^-]+-\s*/u, '').slice(0, 40).trim(),
          grade: gGrade,
          gender: gGender,
          quad: gQuad,
          createdAt: now,
          elvantoGroupId: gIds.get(group.name.trim().toLowerCase()) ?? null,
        };
        newLifegroups.push(lifegroup);
        groupsAdded++;

        const weekOfIdx = group.meetings.map((d) => weekStartOf(d, settings.ministryConfig.structure.serviceDayOfWeek));

        // Split roll into leaders ("(leader)" in the name) vs youth members.
        const youthMembers: typeof group.members = [];
        const leaderMembers: { lead: { id: string }; member: typeof group.members[number] }[] = [];
        for (const member of group.members) {
          if (LEADER_RE.test(`${member.first_name} ${member.last_name}`)) {
            const cleanFirst = member.first_name.replace(LEADER_RE_G, ' ').replace(/\s+/g, ' ').trim();
            const cleanLast = member.last_name.replace(LEADER_RE_G, ' ').replace(/\s+/g, ' ').trim();
            const fullName = `${cleanFirst} ${cleanLast}`.replace(/\s+/g, ' ').trim();
            if (!fullName) continue;
            const key = fullName.toLowerCase();
            let lead = leadersToWrite.get(key);
            if (!lead) {
              const existing = existingLeaderByName.get(key);
              lead = existing
                ? { ...existing, grades: [...existing.grades], gender: existing.gender ?? gGender, updatedAt: now }
                : { id: generateId(), fullName, gender: gGender, grades: [] as unknown as Parameters<typeof leaderRepo.save>[0]['grades'], active: true, createdByGrade: null, smsTemplate: null, createdAt: now, updatedAt: now };
              leadersToWrite.set(key, lead);
            }
            // Accumulate grade focus: a leader appearing in more than one grade's
            // lifegroup gets every grade assigned.
            const grades = lead.grades as unknown as number[];
            // A "Junior/Senior Girls" group name has no grade: the quad's bracket stands in so quad oversight still sees the leader (CR1).
            const add = gGrade != null ? [gGrade] : gQuad ? quadGradesOf(gQuad, settings.ministryConfig.structure) : [];
            for (const g of add) if (!grades.includes(g)) grades.push(g);
            grades.sort((a, b) => a - b);
            if (!lead.gender && gGender) lead.gender = gGender;
            leaderMembers.push({ lead, member });
            continue; // leaders are not youth attendees
          }
          youthMembers.push(member);
        }

        const rollSeen = new Set<string>();
        for (const m of youthMembers) {
          const k = nameKey(m.first_name, m.last_name);
          if (k && !rollSeen.has(k)) { rollSeen.add(k); rollRows.push({ lifegroupId: lifegroup.id, nameKey: k }); }
        }

        // Weeks the GROUP ran = weeks where >=1 youth member has a non-null mark.
        const weeksRan = new Set<string>();
        for (const member of youthMembers) {
          for (let i = 0; i < member.attendance.length; i++) {
            const a = member.attendance[i];
            if (a === null || a === undefined) continue;
            const w = weekOfIdx[i];
            if (w) weeksRan.add(w);
          }
        }
        const weeksRanList = [...weeksRan];
        const totalWeeksRan = weeksRanList.length;

        // Leader marks: only weeks a youth made the group run, and only if some youth attended at all (the condition under which
        // the youth path writes week rows). null/missing = not on the roll that week (STATUS D2/D5): skipped, never a miss.
        const groupRan = youthMembers.some((m) => m.attendance.some((a) => a === true));
        if (groupRan) {
          for (const { lead, member } of leaderMembers) {
            for (let i = 0; i < member.attendance.length; i++) {
              const w = weekOfIdx[i];
              const a = member.attendance[i];
              if (!w || a === null || a === undefined || !weeksRan.has(w)) continue;
              const k = `${lead.id}|${lifegroup.id}|${w}`; // two meetings in one week bucket, or the same person tagged twice: attended if any
              leaderMarkRows.set(k, { leaderId: lead.id, lifegroupId: lifegroup.id, weekStart: w, attended: (leaderMarkRows.get(k)?.attended ?? false) || a === true });
            }
          }
        }

        for (const member of youthMembers) {
          // Weeks this member actually attended (>=1 "true" that week). A member
          // listed on the roll but who attended 0 weeks is NOT part of the group
          // — skip them entirely (no student created, no grp counts).
          const attendedWeeks = new Set<string>();
          for (let i = 0; i < member.attendance.length; i++) {
            if (member.attendance[i] === true) { const w = weekOfIdx[i]; if (w) attendedWeeks.add(w); }
          }
          if (attendedWeeks.size === 0) continue;

          rowCount++;
          const nameKey = `${member.first_name.toLowerCase()} ${member.last_name.toLowerCase()}`;
          let student = studentByName.get(nameKey) ?? null;
          if (!student) {
            student = {
              id: generateId(),
              firstName: member.first_name,
              lastName: member.last_name,
              gender: 'other',
              grade: null,
              quad: null,
              mobile: null,
              parentPhone: null,
              dateOfBirth: null,
              svcAttended: 0,
              svcTotal: 0,
              grpAttended: 0,
              grpTotal: 0,
              grpMetWeeks: 0,
              prevSvcAttended: 0,
              prevSvcTotal: 0,
              prevGrpAttended: 0,
              prevGrpTotal: 0,
              atRiskStatus: null,
              dataSource: filename,
              createdAt: now,
              updatedAt: now,
            };
            studentByName.set(nameKey, student);
            studentsAdded++;
          } else {
            studentsUpdated++;
          }
          const studentId = student.id;

          // One attendance row per week the group ran (binary attended-that-week).
          for (const w of weeksRanList) {
            attendanceRecords.push({
              studentId,
              weekId: ensureWeek(lifegroup.id, w),
              lifegroupId: lifegroup.id,
              groupMet: true,
              attended: attendedWeeks.has(w),
            });
          }

          const prev = grpByStudent.get(studentId);
          const attendedCount = weeksRanList.filter((w) => attendedWeeks.has(w)).length;
          grpByStudent.set(studentId, {
            obj: student,
            attended: (prev?.attended ?? 0) + attendedCount,
            total: (prev?.total ?? 0) + totalWeeksRan,
          });
        }
      }

      // C4: nobody ticked (rowCount = youth with a tick; leaders are left out) would replace saved attendance with nothing. Nothing is written yet.
      if (rowCount === 0 && (await lifegroupAttendanceRepo.findAll()).some((a) => a.attended)) {
        throw new BadRequestError('Nothing was changed. This file has nobody ticked in it, and importing it would erase the lifegroup attendance '
          + 'already saved. Export the lifegroup report again with its attendance.');
      }

      // Week rows from the per-group registry (chronological week numbers).
      let weekNum = 0;
      const weeksToCreate = [...weekByKey.values()]
        .sort((a, b) => a.weekStart.localeCompare(b.weekStart))
        .map(({ id, weekStart }) => ({ id, importId, weekNum: ++weekNum, weekKey: weekStart, weekStart, weekEnd: null }));
      const weeksAdded = weeksToCreate.length;

      // Final guard: one row per (student, week_id) — protects the PK against a
      // duplicate name within a single group's roll.
      const seenAtt = new Set<string>();
      const dedupedAttendance = attendanceRecords.filter((r) => {
        const k = `${r.studentId}:${r.weekId}`;
        if (seenAtt.has(k)) return false;
        seenAtt.add(k);
        return true;
      });

      // ── Term split over BOTH streams. Lifegroup weeks split by the SAME
      // boundaries the service dates define; service data (allSessions/allSvcAtt,
      // fetched upfront alongside the other reads) is re-split so its current/
      // previous counts stay consistent with this group import. Members get their
      // group counts; everyone else falls to 0 group (replace semantics) — all via
      // one uniform recompute. ──
      const weekStartById = new Map(weeksToCreate.map((w) => [w.id, w.weekStart]));
      const agg = computeStudentAggregates({
        termGapDays: settings.termGapDays,
        serviceDayOfWeek: settings.ministryConfig.structure.serviceDayOfWeek,
        serviceSessions: allSessions.map((s) => ({ id: s.id, date: s.sessionDate, valid: s.isValid })),
        serviceAttendance: allSvcAtt.map((r) => ({ studentId: r.studentId, sessionId: r.sessionId, attended: r.attended })),
        weekStartById,
        lifegroupAttendance: dedupedAttendance.map((r) => ({ studentId: r.studentId, weekId: r.weekId, attended: r.attended })),
      });
      const baseById = new Map<string, Student>();
      for (const s of allStudents) baseById.set(s.id, s);
      for (const { obj } of grpByStudent.values()) baseById.set(obj.id, obj);
      const studentsToSave = applyAggregatesToStudents([...baseById.values()], agg, settings, now);

      // Replace semantics: a group import is the authoritative lifegroup dataset.
      // lifegroup_attendance cascades from BOTH lifegroups (lifegroup_id FK) and
      // lifegroup_weeks (week_id FK), on delete cascade — truncating these two
      // (no FK dependency between them, so safe to run concurrently) already
      // clears attendance; an explicit separate attendance truncate is redundant.
      // Students + connections are NOT touched. The delete AND every write below
      // run in a single DB transaction (Supabase) — a crash/kill between the
      // truncate and the repopulate previously left the group tables
      // truncated-but-empty (the same data-loss gap as the service importer).
      const writeGroupImport = async (repos: {
        lifegroupWeeks: ILifegroupWeekRepository; lifegroups: ILifegroupRepository;
        imports: IImportRepository; leaders: ILeaderRepository; students: IStudentRepository;
        lifegroupAttendance: ILifegroupAttendanceRepository;
        lifegroupLeaderAttendance?: ILifegroupLeaderAttendanceRepository;
      }) => {
        await assertAlone(repos.imports, stamp, importId);
        await Promise.all([
          repos.lifegroupWeeks.deleteAll(),
          repos.lifegroups.deleteAll(),
          repos.lifegroupLeaderAttendance?.deleteAll(), // Postgres also cascades from lifegroups; this serves the in-memory twin
        ]);
        await repos.imports.save({ id: importId, type: 'lifegroup', filename, fileHash: '', rowCount: 0, sessionsAdded: 0, studentsAdded: 0, studentsUpdated: 0, status: 'ok', errorMessage: null, importedAt: now, importedBy: actor.id });
        await repos.leaders.saveMany([...leadersToWrite.values()]);
        await repos.lifegroups.saveMany(newLifegroups);
        if (repos.lifegroupLeaderAttendance && leaderMarkRows.size) await repos.lifegroupLeaderAttendance.saveMany([...leaderMarkRows.values()]);
        if (rollRows.length) await repos.lifegroups.saveRoll(rollRows);
        await repos.lifegroupWeeks.saveMany(weeksToCreate);
        await repos.students.saveMany(studentsToSave);
        if (dedupedAttendance.length > 0) await repos.lifegroupAttendance.saveMany(dedupedAttendance);
        await repos.imports.save({ id: importId, type: 'lifegroup', filename, fileHash: importFingerprint('lifegroup', (payload as { groups: unknown }).groups), rowCount, sessionsAdded: weeksAdded, studentsAdded, studentsUpdated, status: 'ok', errorMessage: null, importedAt: now, importedBy: actor.id,
          result: { counts: { groupsAdded, studentsAdded, studentsUpdated, weeksAdded }, skipped: 0, collisions: 0 } }); // a group report skips and merges nobody
      };

      if (sql) {
        await sql.begin(async (tx) => {
          const r = bindImportRepos(tx as unknown as SqlClient); // TransactionSql structurally supports every tagged-template call the repos make; postgres.js just types it separately from Sql
          await writeGroupImport({
            lifegroupWeeks: r.lifegroupWeeks, lifegroups: r.lifegroups, imports: r.imports,
            leaders: r.leaders, students: r.students, lifegroupAttendance: r.lifegroupAttendance,
            lifegroupLeaderAttendance: lifegroupLeaderAttendance ? r.lifegroupLeaderAttendance : undefined,
          });
        });
      } else {
        await writeGroupImport({
          lifegroupWeeks: lifegroupWeekRepo, lifegroups: lifegroupRepo, imports: importRepo,
          leaders: leaderRepo, students: studentRepo, lifegroupAttendance: lifegroupAttendanceRepo,
          lifegroupLeaderAttendance,
        });
      }

      invalidateTrendsCache();
      invalidateLgStatsCache();
      invalidateOverviewCache();
      if (onImported) await onImported('lifegroup').catch(() => undefined); // bus walk-in linking; never fails an import
      // Group import has no per-row Zod validation step to fail (the payload
      // is pre-structured by the SPA, not raw CSV rows) and a member appearing
      // in more than one group is a legitimate, common case — not a collision
      // — so there's no reliable same-upload duplicate-name signal here the
      // way there is for the service importer. Report shape kept consistent
      // with importServiceCsv for the SPA's report renderer either way.
      const report = emptyImportReport();
      if (settings.ministryConfig.structure.genderPolicy === 'strict') { // QA #26: someone only on a group roll has no gender yet
        for (const { obj } of grpByStudent.values()) if (obj.gender === 'other') report.warnings.push({ name: `${obj.firstName} ${obj.lastName}`, reason: NO_GENDER });
      }
      return { importId, type: 'lifegroup', rowCount, groupsAdded, studentsAdded, studentsUpdated, weeksAdded, report };
    },

    async deleteImport(actor, id) {
      assertCan(actor, 'import:run');
      await importRepo.delete(id);
    },

    async clearHistory(actor) {
      assertCan(actor, 'admin:manage');
      const all = await importRepo.findAll();
      for (const r of all) await importRepo.delete(r.id);
    },
  };
}
