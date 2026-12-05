import { z } from 'zod';
import { generateId } from '../utils/id';
import { assertCan, cohortScoped, canAccessStudent, canAccessGender, actorGrades, assertLeaderSelf, assertLeaderInScope, leaderStudentVisible, studentRecordVisible } from './access-control';
import {
  parseAllocationRows,
  planAllocationSync,
  buildAllocationExportRows,
  deriveLeadersToCreate,
  type AllocationExportRow,
  type AllocationImportReport,
} from './connection-allocations';
import type {
  IConnectionRepository,
  IStudentRepository,
  ILeaderRepository,
  ISettingsRepository,
} from '../repositories/interfaces/entity-repositories';
import type { Connection } from '../core/entities/connection';
import type { Leader } from '../core/entities/leader';
import type { Actor } from '../core/entities/user';
import type { Gender, Grade } from '../core/types/enums';
import { NotFoundError, BadRequestError, ConflictError, ForbiddenError } from '../core/errors/app-error';
import { invalidateOverviewCache } from './overview.service';
import { makeDnc, type Dnc } from './dnc';

export interface ConnectionWithNames {
  id: string;
  studentId: string;
  studentName: string;
  leaderId: string;
  leaderName: string;
  assignedByRole: string;
  createdAt: string;
}

export interface ExportRow {
  leaderName: string;
  leaderGrade: string;
  leaderGender: string | null;
  studentName: string;
  studentGrade: number | null;
  studentGender: string;
  health: string | null;
  svcPct: string;
  grpPct: string;
  dateOfBirth: string | null;
  mobile: string | null;
  parentPhone: string | null;
  /** R1: DO NOT CONTACT (phones blank for non-admin/oversight). */
  dnc: boolean;
}

export interface ConnectionService {
  listByStudent(actor: Actor, studentId: string): Promise<ConnectionWithNames[]>;
  listByLeader(actor: Actor, leaderId: string): Promise<ConnectionWithNames[]>;
  listAll(actor: Actor, opts?: { crossGrade?: boolean }): Promise<ConnectionWithNames[]>;
  assign(actor: Actor, input: unknown): Promise<Connection>;
  unassign(actor: Actor, studentId: string, leaderId: string): Promise<void>;
  leaderSummary(actor: Actor, leaderId: string): Promise<{ students: (ReturnType<typeof summariseStudent> & { dnc: boolean })[]; leader: { id: string; fullName: string } }>;
  exportCsv(actor: Actor): Promise<ExportRow[]>;
  exportAllocations(actor: Actor): Promise<AllocationExportRow[]>;
  importAllocations(actor: Actor, rows: unknown, autoCreateLeaders?: boolean): Promise<AllocationImportReport>;
}

function summariseStudent(s: {
  id: string; firstName: string; lastName: string; grade: number | null; gender: string;
  mobile: string | null; parentPhone: string | null; dateOfBirth: string | null;
  svcAttended: number; svcTotal: number;
  grpAttended: number; grpTotal: number;
  prevSvcAttended: number; prevSvcTotal: number; prevGrpAttended: number; prevGrpTotal: number;
}) {
  return {
    id: s.id,
    firstName: s.firstName,
    fullName: `${s.firstName} ${s.lastName}`,
    grade: s.grade,
    gender: s.gender,
    mobile: s.mobile,
    parentPhone: s.parentPhone,
    dateOfBirth: s.dateOfBirth,
    svcAttended: s.svcAttended,
    svcTotal: s.svcTotal,
    grpAttended: s.grpAttended,
    grpTotal: s.grpTotal,
    // Previous-term snapshot so the UI can show this-term vs last-term.
    prevSvcAttended: s.prevSvcAttended,
    prevSvcTotal: s.prevSvcTotal,
    prevGrpAttended: s.prevGrpAttended,
    prevGrpTotal: s.prevGrpTotal,
  };
}

const AssignSchema = z.object({
  studentId: z.string().min(1),
  leaderId: z.string().min(1),
});

export function makeConnectionService(
  connRepo: IConnectionRepository,
  studentRepo: IStudentRepository,
  leaderRepo: ILeaderRepository,
  settingsRepo: ISettingsRepository,
  dnc: Dnc = makeDnc(), // R1: optional; absent = nobody is DNC
): ConnectionService {
  // Load every student + leader once into id-keyed maps. Enriching connections
  // by looking up these maps in memory replaces what used to be 2 DB queries
  // PER connection (an N+1 that made the connect/leaders pages time out).
  async function buildLookups() {
    const [students, leaders] = await Promise.all([studentRepo.findAll(), leaderRepo.findAll()]);
    return {
      studentsById: new Map(students.map((s) => [s.id, s])),
      leadersById: new Map(leaders.map((l) => [l.id, l])),
    };
  }

  function enrichWith(
    conns: Connection[],
    studentsById: Map<string, { firstName: string; lastName: string }>,
    leadersById: Map<string, { fullName: string }>,
  ): ConnectionWithNames[] {
    return conns.map((a) => {
      const student = studentsById.get(a.studentId);
      const leader = leadersById.get(a.leaderId);
      return {
        ...a,
        studentName: student ? `${student.firstName} ${student.lastName}` : 'Unknown',
        leaderName: leader?.fullName ?? 'Unknown',
      };
    });
  }

  // BK-B1: a quad login connects and removes in its own quad only (the student and the leader both).
  const assertQuadPair = async (actor: Actor, student: { grade: number | null; gender: string }, leader: Leader) => {
    const structure = (await settingsRepo.getSettings()).ministryConfig.structure;
    if (!canAccessStudent(actor, student.grade, student.gender, structure)) throw new ForbiddenError('Not in your quad');
    assertLeaderInScope(actor, leader, structure);
  };
  return {
    async listByStudent(actor, studentId) {
      assertCan(actor, 'student:read');
      const [conns, { studentsById, leadersById }, settings] = await Promise.all([
        connRepo.findByStudent(studentId),
        buildLookups(),
        settingsRepo.getSettings(),
      ]);
      if (actor.role === 'leader') {
        // A junior leader may only see a student they are themselves connected to.
        if (!conns.some((c) => c.leaderId === actor.leaderId)) throw new ForbiddenError('Junior leaders can only view their own students');
      } else {
        // F3 (review 2026-10-16): same visibility as GET /students/:id (connect exception kept).
        const s = studentsById.get(studentId);
        if (s && !studentRecordVisible(actor, s, settings.ministryConfig.structure)) throw new ForbiddenError('This student is not one of yours');
      }
      return enrichWith(conns, studentsById, leadersById);
    },

    async listByLeader(actor, leaderId) {
      assertCan(actor, 'leader:read');
      assertLeaderSelf(actor, leaderId); // a junior leader can only list their own connections
      const [conns, { studentsById, leadersById }, settings] = await Promise.all([
        connRepo.findByLeader(leaderId),
        buildLookups(),
        settingsRepo.getSettings(),
      ]);
      const structure = settings.ministryConfig.structure;
      const leader = leadersById.get(leaderId);
      if (leader) assertLeaderInScope(actor, leader, structure); // F-01: same guard as leaderSummary
      const visible = conns.filter((c) => { const s = studentsById.get(c.studentId); return !s || leaderStudentVisible(actor, s, structure); });
      return enrichWith(visible, studentsById, leadersById);
    },

    async listAll(actor, opts) {
      assertCan(actor, 'student:read');
      const [all, { studentsById, leadersById }, settings] = await Promise.all([
        connRepo.findAll(),
        buildLookups(),
        settingsRepo.getSettings(),
      ]);
      const structure = settings.ministryConfig.structure;
      // `crossGrade` mirrors the same widening as student.service.ts's list() —
      // Connect Setup requests it so a leader's cross-grade connections (see the
      // assign() cross-grade exception below) don't silently disappear from their
      // own allocation counts on next fetch.
      const filtered = all.filter((a) => {
        const student = studentsById.get(a.studentId);
        if (!student) return false;
        // Junior leader: only their own connections.
        if (actor.role === 'leader') return a.leaderId === actor.leaderId;
        if (actor.role === 'grade' || cohortScoped(actor)) {
          return opts?.crossGrade
            ? canAccessGender(actor, student.gender, structure)
            : canAccessStudent(actor, student.grade, student.gender, structure);
        }
        return true;
      });
      return enrichWith(filtered, studentsById, leadersById);
    },

    async assign(actor, input) {
      assertCan(actor, 'connection:write');

      const { studentId, leaderId } = AssignSchema.parse(input);
      const student = await studentRepo.findById(studentId);
      if (!student) throw new NotFoundError('Student not found');
      const leader = await leaderRepo.findById(leaderId);
      if (!leader) throw new NotFoundError('Leader not found');
      if (cohortScoped(actor)) await assertQuadPair(actor, student, leader); // BK-B1

      if (actor.role === 'grade') {
        const ownGrade = student.grade != null && actorGrades(actor).includes(student.grade);
        if (!ownGrade) {
          if (!leader.gender || student.gender !== leader.gender) {
            throw new BadRequestError('Cross-grade connection requires student and leader to share gender');
          }
        }
      }

      const existing = await connRepo.findByStudentAndLeader(studentId, leaderId);
      if (existing) throw new ConflictError('Connection already exists');

      const saved = await connRepo.save({
        id: generateId(),
        studentId,
        leaderId,
        assignedByRole: actor.role,
        createdAt: new Date().toISOString(),
      });
      invalidateOverviewCache();
      return saved;
    },

    async unassign(actor, studentId, leaderId) {
      assertCan(actor, 'connection:write');
      if (cohortScoped(actor)) { // BK-B1: load both first; a missing one is today's 404
        const [student, leader] = await Promise.all([studentRepo.findById(studentId), leaderRepo.findById(leaderId)]);
        if (!student) throw new NotFoundError('Student not found');
        if (!leader) throw new NotFoundError('Leader not found');
        await assertQuadPair(actor, student, leader);
      }
      const deleted = await connRepo.deleteByStudentAndLeader(studentId, leaderId);
      if (!deleted) throw new NotFoundError('Connection not found');
      invalidateOverviewCache();
    },

    async leaderSummary(actor, leaderId) {
      assertCan(actor, 'leader:read');
      assertLeaderSelf(actor, leaderId);
      const [leader, conns, allStudents, mark, settings] = await Promise.all([
        leaderRepo.findById(leaderId),
        connRepo.findByLeader(leaderId),
        studentRepo.findAll(),
        dnc.forActor(actor),
        settingsRepo.getSettings(),
      ]);
      if (!leader) throw new NotFoundError('Leader not found');
      const structure = settings.ministryConfig.structure;
      assertLeaderInScope(actor, leader, structure); // F-01
      const studentsById = new Map(allStudents.map((s) => [s.id, s]));
      const students = [];
      for (const a of conns) {
        const s = studentsById.get(a.studentId);
        if (s && leaderStudentVisible(actor, s, structure)) students.push(mark(summariseStudent(s), s.id));
      }
      return { leader: { id: leader.id, fullName: leader.fullName }, students };
    },

    async exportCsv(actor) {
      assertCan(actor, 'student:read');
      const [all, { studentsById, leadersById }, settings, mark] = await Promise.all([
        connRepo.findAll(),
        buildLookups(),
        settingsRepo.getSettings(),
        dnc.forActor(actor),
      ]);
      const structure = settings.ministryConfig.structure;
      const rows: ExportRow[] = [];
      for (const a of all) {
        const student = studentsById.get(a.studentId);
        const leader = leadersById.get(a.leaderId);
        if (!student || !leader) continue;
        // F-10 (FX3): a junior leader exports only its own rows; grade/quad only students they may
        // access (canAccessStudent, the same one rule as leaderSummary).
        if (actor.role === 'leader' && a.leaderId !== actor.leaderId) continue;
        if ((actor.role === 'grade' || cohortScoped(actor)) && !canAccessStudent(actor, student.grade, student.gender, structure)) continue;
        const svcPct = student.svcTotal > 0
          ? Math.round((student.svcAttended / student.svcTotal) * 100) + '%'
          : '—';
        const grpPct = student.grpTotal > 0
          ? Math.round((student.grpAttended / student.grpTotal) * 100) + '%'
          : '—';
        rows.push(mark({
          leaderName: leader.fullName,
          leaderGrade: leader.grades.length ? leader.grades.join('; ') : 'All',
          leaderGender: leader.gender,
          studentName: `${student.firstName} ${student.lastName}`,
          studentGrade: student.grade,
          studentGender: student.gender,
          health: student.atRiskStatus,
          svcPct,
          grpPct,
          dateOfBirth: student.dateOfBirth,
          mobile: student.mobile,
          parentPhone: student.parentPhone,
        }, student.id));
      }
      return rows.sort((a, b) => a.leaderName.localeCompare(b.leaderName) || a.studentName.localeCompare(b.studentName));
    },

    async exportAllocations(actor) {
      assertCan(actor, 'connection:import');
      const [students, leaders, connections] = await Promise.all([
        studentRepo.findAll(),
        leaderRepo.findAll(),
        connRepo.findAll(),
      ]);
      return buildAllocationExportRows(students, leaders, connections);
    },

    async importAllocations(actor, rows, autoCreateLeaders) {
      assertCan(actor, 'connection:import');
      const inputRows = Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
      const parsed = parseAllocationRows(inputRows);
      const [students, existingLeaders, connections] = await Promise.all([
        studentRepo.findAll(),
        leaderRepo.findAll(),
        connRepo.findAll(),
      ]);
      const now = new Date().toISOString();

      // Bug 6 (admin bug list): optionally create a Leader record for any name
      // in the file that doesn't match an existing one, before planning the
      // sync — so those rows resolve as matched leaders instead of landing in
      // the report's unmatchedLeaders. Grade/gender come from whichever
      // already-matched students the file pairs that name with.
      let leaders = existingLeaders;
      let leadersCreated: AllocationImportReport['leadersCreated'];
      if (autoCreateLeaders) {
        const toCreate = deriveLeadersToCreate(parsed, students, leaders);
        if (toCreate.length) {
          const newLeaders: Leader[] = toCreate.map((lc) => ({
            id: generateId(),
            fullName: lc.name,
            gender: lc.gender as Gender | null,
            grades: lc.grades as Grade[],
            active: true,
            createdByGrade: null,
            smsTemplate: null,
            createdAt: now,
            updatedAt: now,
          }));
          await leaderRepo.saveMany(newLeaders);
          leaders = [...leaders, ...newLeaders];
          leadersCreated = toCreate;
        }
      }

      const plan = planAllocationSync(parsed, students, leaders, connections);
      for (const pair of plan.toAdd) {
        await connRepo.save({
          id: generateId(),
          studentId: pair.studentId,
          leaderId: pair.leaderId,
          assignedByRole: actor.role,
          createdAt: now,
        });
      }
      for (const pair of plan.toRemove) {
        await connRepo.deleteByStudentAndLeader(pair.studentId, pair.leaderId);
      }
      invalidateOverviewCache();
      return leadersCreated ? { ...plan.report, leadersCreated } : plan.report;
    },
  };
}
