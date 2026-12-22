import type { Student } from '../core/entities/student';
import type {
  IConnectionRepository,
  IStudentRepository,
  ILeaderRepository,
  IServiceSessionRepository,
  IServiceAttendanceRepository,
  ILifegroupWeekRepository,
  ILifegroupAttendanceRepository,
} from '../repositories/interfaces';
import type { Actor } from '../core/entities/user';
import { assertCan, assertLeaderInScope, leaderStudentVisible } from './access-control';
import { NotFoundError, ForbiddenError } from '../core/errors/app-error';
import { makeDnc, type Dnc } from './dnc';

export interface FollowupStudent {
  id: string;
  firstName: string;
  fullName: string;
  grade: number | null;
  gender: string;
  dateOfBirth: string | null;
  mobile: string | null;
  parentPhone: string | null;
  parentName?: string | null; // rev 31
}

// True if the student's birthday (month + day, year ignored) lands in the
// Mon–Sun week containing `today`. Iterating the 7 days of the week makes this
// correct across month/year boundaries.
export function isBirthdayInWeek(dob: string | null, today: Date): boolean {
  if (!dob) return false;
  const parts = String(dob).slice(0, 10).split('-');
  if (parts.length !== 3) return false;
  const bMonth = Number(parts[1]);
  const bDay = Number(parts[2]);
  if (!bMonth || !bDay) return false;
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const mondayOffset = (base.getDay() + 6) % 7; // 0 = Monday
  const monday = new Date(base);
  monday.setDate(base.getDate() - mondayOffset);
  for (let i = 0; i < 7; i++) {
    const day = new Date(monday);
    day.setDate(monday.getDate() + i);
    if (day.getMonth() + 1 === bMonth && day.getDate() === bDay) return true;
  }
  return false;
}

// Eligible for the "Not seen at Friday" list: a normally-attending student —
// attended at least once this term, OR more than 50% of services last term.
export function isServiceEligible(s: { svcAttended: number; prevSvcAttended: number; prevSvcTotal: number }): boolean {
  if (s.svcAttended >= 1) return true;
  return s.prevSvcTotal > 0 && s.prevSvcAttended / s.prevSvcTotal > 0.5;
}

// Eligible for the "Not seen at Lifegroup" list: attended at least one group
// this term, OR more than 50% of groups last term.
export function isGroupEligible(s: { grpAttended: number; prevGrpAttended: number; prevGrpTotal: number }): boolean {
  if (s.grpAttended >= 1) return true;
  return s.prevGrpTotal > 0 && s.prevGrpAttended / s.prevGrpTotal > 0.5;
}

function toFollowup(s: Student): FollowupStudent {
  return {
    id: s.id,
    firstName: s.firstName,
    fullName: `${s.firstName} ${s.lastName}`,
    grade: s.grade,
    gender: s.gender,
    dateOfBirth: s.dateOfBirth,
    mobile: s.mobile,
    parentPhone: s.parentPhone,
    parentName: s.parentName ?? null, // rev 31: nulled with the phone by mark()
  };
}

const byName = (a: FollowupStudent, b: FollowupStudent) => a.fullName.localeCompare(b.fullName);

// Assemble the three follow-up lists from the leader's students plus the
// attendance for the most recent service session and lifegroup week.
// Y10: "not at a lifegroup" = marked away and not present in any group; a group that sent no report lists nobody.
export function buildFollowup(
  students: Student[],
  latestSvcAttendees: Set<string>,
  latestGrp: { attended: Set<string>; absent: Set<string> },
  latestSvcDate: string | null,
  latestGrpDate: string | null,
  today: Date,
): { birthdays: FollowupStudent[]; notSeenService: FollowupStudent[]; notSeenGroup: FollowupStudent[] } {
  const birthdays = students.filter((s) => isBirthdayInWeek(s.dateOfBirth, today)).map(toFollowup).sort(byName);
  const notSeenService = latestSvcDate
    ? students.filter((s) => isServiceEligible(s) && !latestSvcAttendees.has(s.id)).map(toFollowup).sort(byName)
    : [];
  const notSeenGroup = latestGrpDate
    ? students.filter((s) => isGroupEligible(s) && latestGrp.absent.has(s.id) && !latestGrp.attended.has(s.id)).map(toFollowup).sort(byName)
    : [];
  return { birthdays, notSeenService, notSeenGroup };
}

export interface LeaderFollowup {
  leader: { id: string; fullName: string; smsTemplate: string | null };
  latestSvcDate: string | null;
  latestGrpDate: string | null;
  birthdays: DncFollowup[];
  notSeenService: DncFollowup[];
  notSeenGroup: DncFollowup[];
}
/** R1: phones null for a DO NOT CONTACT student unless admin/oversight. */
export type DncFollowup = FollowupStudent & { dnc: boolean };

export interface FollowupService {
  leaderFollowup(actor: Actor, leaderId: string): Promise<LeaderFollowup>;
}

export function makeFollowupService(
  connRepo: IConnectionRepository,
  studentRepo: IStudentRepository,
  leaderRepo: ILeaderRepository,
  sessionRepo: IServiceSessionRepository,
  svcAttRepo: IServiceAttendanceRepository,
  weekRepo: ILifegroupWeekRepository,
  grpAttRepo: ILifegroupAttendanceRepository,
  dnc: Dnc = makeDnc(), // R1: optional; absent = nobody is DNC
): FollowupService {
  return {
    async leaderFollowup(actor, leaderId) {
      assertCan(actor, 'leader:read');
      // A junior leader may only pull their OWN follow-up list.
      if (actor.role === 'leader') {
        if (!actor.leaderId) throw new ForbiddenError('No leader record is linked to this account');
        leaderId = actor.leaderId;
      }
      // These six reads are mutually independent, so fetch them concurrently instead
      // of chaining round-trips one after another — a sequential chain was holding a
      // DB connection open for the sum of all six latencies instead of the max.
      const [leader, conns, allStudents, validSessions, weeks, grpAttRecords, mark, dncIds] = await Promise.all([
        leaderRepo.findById(leaderId),
        connRepo.findByLeader(leaderId),
        studentRepo.findAll(),
        sessionRepo.findValid(),
        weekRepo.findAll(),
        grpAttRepo.findAll(),
        dnc.forActor(actor),
        dnc.ids(),
      ]);
      if (!leader) throw new NotFoundError('Leader not found');
      const connectedIds = new Set(conns.map((c) => c.studentId));
      // F-01: a grade/quad login may read only an in-scope leader, and only students it may access.
      // ponytail: no settings repo here, so the default (strict) structure; pass structure if a soft-gender deployment needs it.
      assertLeaderInScope(actor, leader);
      // L2 T18 (gap 7): a DNC student is never a follow-up (they stay in My students, marked).
      const myStudents = allStudents.filter((s) => connectedIds.has(s.id) && !dncIds.has(s.id) && leaderStudentVisible(actor, s));

      // Most recent VALID service session (ignores holiday/low-attendance Fridays).
      const latestSession = validSessions.reduce<(typeof validSessions)[number] | null>(
        (max, s) => (!max || s.sessionDate > max.sessionDate ? s : max),
        null,
      );
      let latestSvcAttendees = new Set<string>();
      if (latestSession) {
        const recs = await svcAttRepo.findBySession(latestSession.id);
        latestSvcAttendees = new Set(recs.filter((r) => r.attended).map((r) => r.studentId));
      }

      // Most recent lifegroup week. Week records are keyed PER (lifegroup,
      // weekStart), so one calendar week yields several rows. A student is "seen"
      // if they attended ANY of their groups that week — so union the records
      // across every week record sharing the latest weekStart, not just one row.
      const latestGrpDate = weeks.reduce<string | null>(
        (max, w) => (!max || w.weekStart > max ? w.weekStart : max),
        null,
      );
      const latestGrp = { attended: new Set<string>(), absent: new Set<string>() };
      const latestWeekIds = new Set(weeks.filter((w) => w.weekStart === latestGrpDate).map((w) => w.id));
      for (const r of grpAttRecords) {
        if (latestWeekIds.has(r.weekId)) (r.attended ? latestGrp.attended : latestGrp.absent).add(r.studentId);
      }

      const lists = buildFollowup(
        myStudents,
        latestSvcAttendees,
        latestGrp,
        latestSession ? latestSession.sessionDate : null,
        latestGrpDate,
        new Date(),
      );
      return {
        leader: { id: leader.id, fullName: leader.fullName, smsTemplate: leader.smsTemplate },
        latestSvcDate: latestSession ? latestSession.sessionDate : null,
        latestGrpDate,
        birthdays: lists.birthdays.map((s) => mark(s, s.id)),
        notSeenService: lists.notSeenService.map((s) => mark(s, s.id)),
        notSeenGroup: lists.notSeenGroup.map((s) => mark(s, s.id)),
      };
    },
  };
}
