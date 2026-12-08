import { assertCan } from './access-control';
import { BadRequestError } from '../core/errors/app-error';
import { invalidateOverviewCache } from './overview.service';
import { invalidateTrendsCache } from './trends.service';
import { invalidateLgStatsCache } from './lifegroup-stats.service';
import type {
  IStudentRepository,
  ILeaderRepository,
  IConnectionRepository,
  IServiceSessionRepository,
  IServiceAttendanceRepository,
  ILifegroupRepository,
  ILifegroupWeekRepository,
  ILifegroupAttendanceRepository,
  ILifegroupLeaderAttendanceRepository,
  IImportRepository,
  IAuditRepository,
  IConnectionAuditRepository,
  INoticeRepository,
} from '../repositories/interfaces/entity-repositories';
import type { INewPersonRepository } from '../repositories/interfaces/new-person.repository';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import type { Actor } from '../core/entities/user';
import type { AdminAuditEntry } from '../core/entities/settings';
import { generateId } from '../utils/id';

export interface WipeOpts {
  force?: boolean;
  confirmWipe?: string;
}

// Mirrors the camp app's admin.service.ts wipe guard (src/services/admin.service.ts,
// Project 9): a destructive route must be called with force:true AND this exact
// confirmation string, checked BEFORE any data is touched. Unlike the camp's guard,
// CMS has no lastExportedAt escape hatch — force+confirmWipe is always required.
const CONFIRM_WIPE_STRING = 'I understand this cannot be undone';

function assertForceConfirmed(opts?: WipeOpts): void {
  if (!opts?.force || opts.confirmWipe !== CONFIRM_WIPE_STRING) {
    throw new BadRequestError(`force requires confirmWipe: "${CONFIRM_WIPE_STRING}"`);
  }
}

export interface AdminService {
  reset(actor: Actor, opts?: WipeOpts): Promise<void>;
  clearServiceGroupData(actor: Actor, opts?: WipeOpts): Promise<void>;
}

async function writeAudit(
  repo: IAuditRepository,
  actor: Actor,
  action: AdminAuditEntry['action'],
  detail: string,
): Promise<void> {
  await repo.save({
    id: generateId(),
    action,
    performedBy: actor.displayName,
    performedAt: new Date().toISOString(),
    detail,
  });
}

export function makeAdminService(
  students: IStudentRepository,
  leaders: ILeaderRepository,
  connections: IConnectionRepository,
  serviceSessions: IServiceSessionRepository,
  serviceAttendance: IServiceAttendanceRepository,
  lifegroups: ILifegroupRepository,
  lifegroupWeeks: ILifegroupWeekRepository,
  lifegroupAttendance: ILifegroupAttendanceRepository,
  imports: IImportRepository,
  audit: IAuditRepository,
  connectionAudits: IConnectionAuditRepository,
  link: Pick<ILinkRepository, 'roster' | 'setMatches'>,
  /** L5 IA-115: Full Reset also empties the new person tables (memory and Postgres alike) and their named feed rows. */
  newPeople: { repo: Pick<INewPersonRepository, 'findAll' | 'deleteAll'>; notices: Pick<INoticeRepository, 'deleteByRef'> },
  /** Leaders Discipleship: leader marks cascade from lifegroups in Postgres; this empties the in-memory twin (optional so older callers compile). */
  lifegroupLeaderAttendance?: ILifegroupLeaderAttendanceRepository,
): AdminService {
  // Wipe all attendance/connection data in FK-safe order (children before
  // parents). Each call is a single bulk DELETE, so this stays well within the
  // serverless function budget regardless of dataset size. `includeLeaders` is
  // the full-reset path (clears students + leaders); used by reset().
  async function wipeData(opts: { includeLeaders: boolean }): Promise<void> {
    await connections.deleteAll();
    await serviceAttendance.deleteAll();
    await lifegroupAttendance.deleteAll();
    await lifegroupLeaderAttendance?.deleteAll();
    await serviceSessions.deleteAll();
    await lifegroupWeeks.deleteAll();
    await lifegroups.deleteAll();
    await imports.deleteAll();
    await students.deleteAll();
    if (opts.includeLeaders) await leaders.deleteAll();
  }

  return {
    async reset(actor, opts) {
      assertCan(actor, 'admin:manage');
      assertForceConfirmed(opts);
      // IA-115: before wipeData, whose `truncate students cascade` empties new_people on Postgres and would orphan the feed rows.
      for (const r of await newPeople.repo.findAll()) await newPeople.notices.deleteByRef(r.id, ['newp', 'newp_assign', 'newp_unfinished']);
      await newPeople.repo.deleteAll();
      await wipeData({ includeLeaders: true });
      // Full Reset means NO student data left in the app at all: the Connection
      // Audit's server-stored snapshots (connection_audits) and the console's stored
      // source copies (connection_audit_sources, 0043) hold per-student rows too, so
      // they go along with the live tables above. Back the snapshots up first via
      // GET /audits/export-all if they're still needed.
      const savedAudits = await connectionAudits.findAll();
      await Promise.all(savedAudits.map((a) => connectionAudits.delete(a.id)));
      await connectionAudits.deleteAllSources();
      // L6 AD-B1: every student is gone, so release each roster match (Create claims go by FK cascade; a re-import must not inherit an
      // old studentId). A sticky DNC re-attaches by rule on the next push (fails closed), so nothing DNC-specific here.
      const matched = (await link.roster()).filter((r) => r.studentId);
      // ponytail: one UPDATE per matched row in one transaction; a bulk releaseAllMatches() if the roster grows past a few thousand
      if (matched.length) await link.setMatches(matched.map((r) => ({ personId: r.personId, studentId: null, match: 'none' as const })));
      await writeAudit(audit, actor, 'reset', 'Full data reset — students, leaders, connections, services, lifegroup and connection audit data cleared');
      invalidateOverviewCache();
      invalidateTrendsCache();
      invalidateLgStatsCache();
    },

    async clearServiceGroupData(actor, opts) {
      assertCan(actor, 'admin:manage');
      assertForceConfirmed(opts);
      // Clear ALL service + lifegroup data but KEEP students (grade, age, phone),
      // their connections, leaders and accounts. Each student's attendance
      // aggregates are reset to 0 so the cleared data isn't still shown. Deletes
      // are ordered children-before-parents (sessions/weeks before their imports).
      await serviceAttendance.deleteAll();
      await lifegroupAttendance.deleteAll();
      await lifegroupLeaderAttendance?.deleteAll();
      await serviceSessions.deleteAll();
      await lifegroupWeeks.deleteAll();
      await lifegroups.deleteAll();
      await imports.deleteAll();

      const allStudents = await students.findAllWithGraduated(); // r25: graduated students too
      const now = new Date().toISOString();
      const reset = allStudents.map((s) => ({
        ...s,
        svcAttended: 0, svcTotal: 0,
        grpAttended: 0, grpTotal: 0, grpMetWeeks: 0,
        prevSvcAttended: 0, prevSvcTotal: 0,
        prevGrpAttended: 0, prevGrpTotal: 0,
        atRiskStatus: 'new' as const,
        updatedAt: now,
      }));
      if (reset.length > 0) await students.saveMany(reset);

      await writeAudit(audit, actor, 'new-year', 'Cleared all service & lifegroup data; students, connections, leaders and accounts retained');
      invalidateOverviewCache();
      invalidateTrendsCache();
      invalidateLgStatsCache();
    },
  };
}
