// Elvanto link, app side: the leader + admin service (spec 2026-10-12-elvanto-link-app-design.md §2, §6, §8.2, §9.1;
// contract 2026-10-11 §4, §5). Every method starts with gate(): its module (T10: modules.checkin / lifegroupReport /
// flows) + RBAC; the admin routes are the admin login's in every module state (T9).
// Never logs: no note text, phone or address goes into a reply or a link_log row.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Actor } from '../core/entities/user';
import type { Leader } from '../core/entities/leader';
import type { AppSettings } from '../core/entities/settings';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import type {
  ILeaderRepository, IServiceAttendanceRepository, IServiceSessionRepository, ISettingsRepository, IStudentRepository,
  IUserRepository, IConnectionRepository,
} from '../repositories/interfaces/entity-repositories';
import type {
  ActionType, Capabilities, ConsoleRow, LinkFlowRow, LinkFlowStep, LinkGroupRow, LinkLastReport, LinkLogRow, LinkRosterRow,
  LinkServiceRow, LogEvent, Match, MirrorKind, MirrorStateRow, NeedsAdminView, OutboxRow, Status,
} from '../core/link-types';
import { MATCHES } from '../core/link-types';
import { liveHealth, newest, staleLists } from './console-health';
import { ACTION_TYPES, type ConsoleHealth, CONSENT_LOOKUP_KINDS, CONSENT_TYPES, type ConsentLookupKind, LINK_REV, MIRROR_KINDS, NOTE_FAILED_DETAIL, PAYLOAD_SCHEMAS, RECHECK_TYPES, Uuid, isDnc } from '../core/link-contract';
import {
  AppError, BadRequestError, ConflictError, ForbiddenError, ModuleDisabledError, NotFoundError, TooManyRequestsError,
} from '../core/errors/app-error';
import {
  ConsentCheckFirst, LinkAlreadyDone, LinkBusyRow, LinkDnc, LinkEditInElvanto, LinkIdExists, LinkIdReused, LinkNotYours, LinkOpenDuplicate, LinkStale, LinkTextDnc,
  LinkStillSending, LinkTooOld, LinkUnavailable,
  ConsentFlowUnknown,
} from '../core/errors/link-errors';
import { contactState, dncFullyOn, phonesVisible, toMatch, type Dnc } from './dnc';
import { makeStudentService } from './student.service';
import { assertGradesInRange, gradeRange, hiddenStepsOf } from '../core/ministry-config';
import { LINK_FEATURES } from '../core/module-tree';
import { createLogger } from '../utils/logger';
import { isDbError } from '../utils/transient-db';
import type { ErrorLogService } from './error-log.service';
import type { ILinkIntakeRepository } from '../repositories/interfaces/link-intake.repository';
import { cancelWaiting, checkIntakeItem, consentsGate, intakeGate, isIntakeType, liveTexts, newerMark, overlayFormDeclines, revertRefusedMarks } from './link-intake.service';
import { dncTest, textDnc } from './hub-pick';
import { compareNames } from './name-key';
import { canAssignFlow,
  can, canLifegroupReport, isDoor, canAccessGender, canAccessGrade, canAccessQuadGroup, lifegroupNameVisible, canAccessStudent, canEditGroupMembers, canSeeDncPhones, genderScopeOf, isAdminRole, leaderInScope, seesAll, modeAllows, studentRecordVisible, type StructureScope,
} from './access-control';
import { groupScopeOf } from '../core/types/enums';
import {
  LINK_CUTOFF_DAYS, FLOW_CUTOFF_DAYS, FLOW_KEEP_DAYS, FLOW_ACTION_TYPES, DNC_CANCEL, flowHold, flowRowDnc, shownConsent, addDays, auMobile, brisbaneToday, dedupeKey, defaultService, effectiveCheckState, effectiveMembers, lastMeetingDate, meetsWeekday,
  noteRoom, pickList, matchFold, leaderFitsPerson, genderFits, serviceDay, isConsentStep, isStepZero, peopleFlowNames, consentStepAllowed, consentPending, consentFriday,
  instantOf, rosterPersonMatcher, dncKey, linkProposals, type LinkProposal, type SiteTime,
} from './link-rules';
import { checkInEvidence, queueRecheck, saveRosterFixes } from './sync.service';

export const LINK_NOTE_MAX = 1800;
export const LINK_BATCH_MAX = 50;
export const LINK_RATE_MAX = 600;          // new outbox rows per login … (B12 / T-36: replays and duplicates never count)
export const LINK_RATE_WINDOW_MS = 600_000; // … per 10 minutes (container builds the RateLimiter with these)
const LOG_MAX = 2000;
const logger = createLogger('link');
const REPORT_SUBMIT_DAYS = 56; // T3 (2026-10-21): an app rule only (the console has no limit); the 8 weeks the app's week nav shows
const FLOW_BACK_DAYS = 7;       // S-1: a refused flow step is shown back for a week
const TYPE_ONLY_MAX = 100;      // S-1: GET /link/actions?type= alone returns the newest 100
const CONSOLE_RECENT_MS = 600_000;
const SWEEP_EVERY_MS = 5 * 60_000; // S-2: the read-path too-old sweep, per instance

const NOTE_TYPES: ActionType[] = ['submitReport', 'editReport', 'completeStep', 'removeFromFlowStep'];
/** Rev 6: the flow-row types (one open per row between them). */
const FLOW_ROW_TYPES: ActionType[] = ['completeStep', 'removeFromFlowStep'];
const isConsentType = (t: ActionType) => (CONSENT_TYPES as readonly string[]).includes(t);
/** Rev 6 (R2 b): a consentLookup's search text (the encrypted note). Rev 20: a doorSearch's too (at least DOOR_Q_MIN). */
const LOOKUP_Q_MAX = 60;
const DOOR_Q_MIN = 2;
const CHECK_TYPES: ActionType[] = ['checkIn', 'checkOut'];
/** CI-2: the only action types the door login (role `checkin`) may queue; cancel and undo items are also allowed, identity and the rest are not. */
const DOOR_TYPES: ActionType[] = ['checkIn', 'checkOut', 'firstTimerCheckIn', 'doorSearch'];
const MEMBER_TYPES: ActionType[] = ['addGroupMember', 'removeGroupMember']; // T6 (contract X18)
const OPEN: Status[] = ['pending', 'claimed', 'unclear'];
const LOG_EVENTS = [...ACTION_TYPES, 'identity', 'cancel', 'undo', 'resolve'] as const;

const Ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ActionFields = { id: Uuid, type: z.enum(ACTION_TYPES), payload: z.record(z.unknown()),
  note: z.string().nullable().optional(), leaderId: Uuid.nullable().optional() };
const ActionItem = z.object(ActionFields);
/** B8 / T-39: the phone's tap time (its own clock); the envelope's sentAt maps it onto the server clock. */
const QueuedAt = z.string().datetime().optional();
const BatchItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('action'), ...ActionFields, queuedAt: QueuedAt }),
  z.object({ kind: z.literal('cancel'), id: Uuid, leaderId: Uuid.nullable().optional(), queuedAt: QueuedAt }),
  z.object({ kind: z.literal('undo'), id: Uuid, leaderId: Uuid.nullable().optional(), newId: Uuid, queuedAt: QueuedAt }),
  z.object({ kind: z.literal('identity'), id: Uuid, at: z.string().datetime(), from: Uuid.nullable(), to: Uuid.nullable() }),
]);
/** Only the envelope fails the whole call (APP-17); each item is parsed in the loop and a bad one is refused alone. */
const BatchBody = z.object({
  device: z.object({ id: z.string().max(100).nullable().optional(), label: z.string().max(100).nullable().optional() }).optional(),
  sentAt: z.string().datetime().optional(),
  items: z.array(z.unknown()).min(1).max(LINK_BATCH_MAX),
});
const ITEM_KINDS = ['action', 'cancel', 'undo', 'identity'] as const;

// ---------------------------------------------------------------- public shapes

export interface Device { id: string | null; label: string | null }
/** `at` (CI-R5): when the row was stored, for the door's "Signed in tonight" time; absent on a row that has none. */
export interface ActionView { id: string; type: ActionType; status: Status; reason: string | null; at?: string; date?: string } // date: a lifegroup report's
export type ItemKind = 'action' | 'cancel' | 'undo' | 'identity';
export type ItemOutcome = 'saved' | 'replay' | 'duplicate' | 'refused' | 'cancelled' | 'too-late' | 'logged';
/** One item's result in a /link/batch reply (spec §9.1). */
export interface ItemResult {
  id: string; kind: ItemKind; outcome: ItemOutcome;
  existingId?: string; code?: string; message?: string; reason?: string; action?: ActionView;
  /** B6 / APP-50: true when this call stored (or replayed) the row; false on duplicate (someone else's row). */
  mine?: boolean;
  /** B1: on a Decline, the waiting saves / texts it cancelled and the ones already with the console (phone API only). */
  cancelled?: number; inFlight?: number;
}
export type BatchItemResult = ItemResult;

export interface LinkStatus {
  console: { lastSeenAt: string | null; online: boolean; inWindow: boolean; pollSeconds: number | null;
    capabilities: Capabilities | null; consoles: number;
    /** S5: the newest console's fresh progress entries by key (intake:<mode>:<date> is the Refresh ask's). */
    progress: Record<string, ProgressView> };
  mirrors: Record<MirrorKind, { takenAt: string | null; ageSeconds: number | null }>;
  /** T1: the newest console's LINK_REV (null = no console yet) and this app's; the admin page warns when lower. */
  consoleLinkRev: number | null; appLinkRev: number;
  /** Y6c (admin/oversight only): false = DNC is not fully on yet (roster never pushed, or active students unmatched). */
  dncReady?: boolean;
  /** Item 2 (25 Dec 2026, admin only): the people under Matching's Unmatched and Several possible tabs. */
  matching?: { none: number; ambiguous: number };
  /** L6 HC-Q6 (admin/oversight only): the next service start in the services mirror, for "Check-in opens Fri 6:00 pm". */
  nextServiceAt?: string | null;
  /** Rev 32 (admin only): the newest console's health report (null = none yet, or its linkRev < 32) and its version tag. */
  health?: ConsoleHealth | null; consoleVersion?: string | null;
  /** Y4 (admin only): the Elvanto lists over 12 h old while the console is up (console-health staleLists). */
  staleLists?: { kind: MirrorKind; takenAt: string }[];
}
/** `isDefault`: the default service of its own day (spec §2.3; APP-43), so the report form needs no copy of the rule. */
export interface ServiceView { serviceTimeId: string; serviceId: string; name: string; startsAt: string; ymd: string; isDefault: boolean }
export interface CheckinPerson { personId: string; name: string; grade: number | null; /** rev 20: the door search lists several hits by grade and gender. */ gender: 'male' | 'female' | null; leader: boolean; checkedIn: boolean;
  action: ActionView | null; mine: boolean; /** T3: shown from the pushed check-in name only: check out works, check in does not. */ noRoster?: true }
export interface CheckinLeader { leaderId: string; name: string; personId: string | null; checkedIn: boolean;
  action: ActionView | null; mine: boolean }
export interface CheckinView { today: string; services: ServiceView[]; defaultServiceTimeId: string | null;
  people?: CheckinPerson[]; leaders?: CheckinLeader[] }
export interface ActionListRow { id: string; type: ActionType; status: Status; reason: string | null; detail?: string | null;
  createdAt: string; resultAt: string | null; /** Absent for the door login (CI-7). */ leaderName?: string; login?: string; hasNote: boolean;
  /** B3 / T-7, B17: the person (or group / flow row) of an `unclear` row or a first-timer, for link:admin only. */
  name?: string | null;
  /** link:admin only: the day it is for (a report's own date), so two saves for one group read apart. */
  serviceDate?: string | null;
  /** C-1 (F-37): 'failed' = a sent remove whose Elvanto note was not saved; missing otherwise. */
  note?: 'failed';
  /** S-1 / D7 (link:admin only): the consent fix/link screen's key: personId (consentFix), 'cr:'+personId (consentClear), 'cn:'+subId (consentLink). */
  fixKey?: string }
/** T8: `history` newest first (<= 8, the last report included); the list comes sorted grade, girls then boys. */
export interface LifegroupView { groupId: string; name: string; grade: number | null; gender: LinkGroupRow['gender'];
  meets: string; members: LinkGroupRow['members']; thisWeek: LinkGroupRow['thisWeek']; lastReport: LinkLastReport | null;
  history: LinkLastReport[]; defaultDate: string; openAction: ActionView | null; openMore?: ActionView[];
  /** The query's "I am" leads this group (the Home report-due card); absent without one. */
  mine?: boolean;
  /** S-1 / D7: the newest report row of the last 8 weeks (REPORT_SUBMIT_DAYS) when it was refused and nothing is open; else the key is absent. */
  lastRefused?: ActionView }
/** T4/T6: the person's own grade/gender/mobile (decrypted, bare digits) and the app-side assignee. */
export interface FlowView { rowId: string; flowId: string; stepId: string; flowName: string; stepName: string; stepOrder: number;
  personId: string | null; name: string; due: string | null; assignedTo: string; openAction: ActionView | null;
  grade: number | null; gender: LinkFlowRow['gender']; mobile: string | null; mobileIsParent: boolean;
  assignedLeaderId: string | null; assignedLeaderName: string | null;
  /** 2026-10-24: who has this person now: the app assignee, else the one active leader named by Elvanto's assignedTo; else null. */
  currentLeaderId: string | null;
  /** 2026-10-24 (Q9): the current leader has an Elvanto person, so a non-admin Complete hands the next step to them; false = Elvanto picks. */
  currentLeaderLinked: boolean;
  /** Rev 6 (R1): the profile consent flag; dnc = contact|all (mobile is then null for a non-admin/oversight login). */
  consent: 'ok' | 'contact' | 'all' | 'unknown'; dnc: boolean;
  /** Rev 6 (review C1): the New People consent step; Complete there is refused CONSENT_CHECK_FIRST unless the consent check is done. */
  consentStep: boolean;
  /** R4/R6 (rev 9): on the consent step, the consent Friday this row waits for (null elsewhere or with no due date), and whether
   *  Complete is open as "consent not received" (that Friday 9:00 passed, no consent on the profile, a rev 9 console). The batch
   *  still refuses it while a consent row for the person is open. */
  consentFriday: string | null; notReceivedOk: boolean;
  /** Rev 36: on the consent step with consent on the profile (or a done consent row) and no open one: the batch takes a plain Complete. */
  consentDone: boolean;
  /** 24 Dec 2026: the recorded parent-text date, consent step and admin / oversight only ("Mark all not received" needs one). */
  textedOn?: string | null;
  /** Rev 13: distinct service days this term since the student form (form day counts); null = unknown, the line is hidden. */
  serviceVisits: number | null;
  /** S-1 / D7: the newest Complete/Remove of the last 7 days when it was refused and nothing is open; else the key is absent. */
  lastRefused?: ActionView;
  /** C10/C15: a Complete is on its way (updating) or with the admin (withAdmin). Only admin/oversight ever receive a row with a hold. */
  hold?: 'updating' | 'withAdmin' | null }
export interface FlowLeader { id: string; name: string; personId: string | null; gender: string | null; grades: number[] }
/** Rev 6 (R2 b/c): GET /link/consents/lookup. `rows` are ConsentFormRow / ConsentMismatchRow (link-contract.ts). R9: an `other`
 *  row also carries flowId, stepId, dnc, consentFriday, notReceivedOk and marking (otherWait). */
export interface ConsentLookupView { id: string; kind: ConsentLookupKind; status: 'waiting' | 'working' | 'ready' | 'failed';
  reason: string | null; page: number; pageSize: number; total: number | null; takenAt: string | null; rows: unknown[];
  /** S5: while working, how far the console has got (null = not known). */
  progress?: ProgressView | null }
export interface MatchCandidate { studentId: string; name: string; grade: number | null; dob: string | null;
  /** The YS student Create made for this very person before (any name): only Match can bring them back together. */
  made?: true }
/** A roster row the admin may need to act on (APP-40: no unused fields, so fewer minors' details on the wire). */
export interface MatchRow { personId: string; name: string; grade: number | null; gender: LinkRosterRow['gender']; kind: LinkRosterRow['kind'];
  active: boolean; studentId: string | null; match: Match; candidates: MatchCandidate[];
  /** L3 (2026-10-21), `none` rows only: a same-name YS student exists. later = free and the gender fits (pairs at the next
   *  roster push or import); gender = genderFits refuses every free one; held = another roster row holds it. */
  why?: 'later' | 'gender' | 'held';
  /** L3 r2, `none` rows only: the Elvanto-fed YS screens that show this person (they are not a YS student). */
  seenIn?: ('flow' | 'lifegroup')[];
  /** L3 r3: Create (and Create all) may make a YS student for this row. */
  create?: true;
  /** L3 r4: why a no-candidate Unmatched row has no Create: no male/female gender, or no usable grade or name; alreadyMade = the student Create
   *  made for them is held by someone else or graduated (the create claim lets no second one be made). */
  noCreate?: 'noGender' | 'badData' | 'alreadyMade' }
type CreateBlock = 'notUnmatched' | 'candidate' | 'alreadyMade' | 'sameNameInYs' | 'sameNameTwice' | 'noGender' | 'badData';
/** T5: a group member as this login may see them: studentId only when that student is in its scope (canAccessStudent). */
export interface MemberView { personId: string; name: string; leader: boolean; grade: number | null; studentId: string | null }
/** T6: a member change of the last 3 days (not cancelled), newest first. name = the roster's (an add is not a member yet). */
export interface MemberChange { id: string; type: ActionType; personId: string | null; name: string | null; status: Status;
  reason: string | null; createdAt: string; resultAt: string | null }
export interface GroupMembersView { groupId: string; canEdit: boolean; members: MemberView[]; changes: MemberChange[] }
/** T6: the Add student picker: active youth roster rows (not 'other') this login may see. Name + grade only. */
export interface YouthRow { personId: string; name: string; grade: number | null; gender: 'male' | 'female' | null }

export interface LinkService {
  /** `head`: the console fields only (a list's header), so nothing counts the roster. */
  status(actor: Actor, head?: boolean): Promise<LinkStatus>;
  checkin(actor: Actor, serviceTimeId?: string): Promise<CheckinView>;
  listActions(actor: Actor, q: unknown): Promise<ActionListRow[]>;
  /** `auto` = the server's own Auto run (never from a request): its Complete needs no "I am" and is signed Auto-record. */
  batch(actor: Actor, body: unknown, o?: { auto?: true }): Promise<{ results: BatchItemResult[] }>;
  /** `q.leaderId` = the device's "I am": each group then says whether that leader leads it (`mine`). */
  lifegroups(actor: Actor, q?: unknown): Promise<{ groups: LifegroupView[] }>;
  /** `steps` (link:admin only): every pushed flow step, hidden ones included, for the Youth Setup hidden-step picker. */
  /** T12: every login gets `steps` (the console's pushed list, else from the rows), minus the hidden step for a non-admin. */
  /** 2026-10-24: `leaders` (admin/oversight only) = the active app leaders for the Assigned to picker; personId null = no Elvanto match. */
  flows(actor: Actor): Promise<{ rows: FlowView[]; leaders?: FlowLeader[]; steps: LinkFlowStep[]; progress: ProgressView | null; needsAdmin?: NeedsAdminView[] }>;
  groupMembers(actor: Actor, groupId: string, q: unknown): Promise<GroupMembersView>;
  youth(actor: Actor, q?: unknown): Promise<{ rows: YouthRow[] }>;
  assignFlow(actor: Actor, body: unknown): Promise<{ ok: true }>;
  /** C11: Dismiss one Needs admin item (admin, oversight in its quad). */
  dismissFlow(actor: Actor, body: unknown): Promise<{ ok: true }>;
  rosterForMatching(actor: Actor, q: unknown): Promise<{ rows: MatchRow[]; /** YS students to link (Needs linking) */ toLink: LinkProposal[] }>;
  setMatch(actor: Actor, personId: string, body: unknown): Promise<{ personId: string; studentId: string | null; match: Match }>;
  createStudents(actor: Actor, body: unknown): Promise<{ created: number; skipped: Record<string, number>; skips: { personId: string; why: string }[] }>;
  /** CY-A1: the admin says whether an unclear row landed in Elvanto (the console's own `resolved` transition). */
  resolveUnclear(actor: Actor, id: string, body: unknown): Promise<{ ok: true; status: 'sent' | 'refused'; marked?: true }>;
  /** L7 (rev 15): ask the console to re-check an unclear row in Elvanto (read only). The open re-check's id if one is queued. */
  recheckUnclear(actor: Actor, id: string): Promise<{ id: string }>;
  /** Rev 36: Matching's "Refresh from Elvanto": the console reads these roster people again now. */
  refreshRoster(actor: Actor, body: unknown): Promise<{ id: string }>;
  /** Rev 36: the admin sets a grade or gender: saved on the YS student, and sent to the Elvanto profile when linked. */
  setProfile(actor: Actor, body: unknown): Promise<{ ys: boolean; elvanto: 'queued' | 'notLinked' | 'off' | 'needsUpdate'; id?: string }>;
  /** L7: what one re-check found, in plain words (admin only). */
  recheckState(actor: Actor, id: string): Promise<RecheckView>;
  log(actor: Actor, q: unknown): Promise<{ rows: LinkLogRow[] }>;
  /** Rev 6 (R2 b/c): the console's answer to one consentLookup row (admin only, the Consents hub: Public consent form or Intakes). */
  consentLookup(actor: Actor, q: unknown): Promise<ConsentLookupView>;
  /** Rev 19: the console's cached consent lists (admin only, the Consents hub: Public consent form or Intakes). live = the newest console is rev 19+. */
  consentSnapshot(actor: Actor): Promise<{ live: boolean; askedAt: string | null; kinds: Record<ConsentLookupKind, { total: number | null; takenAt: string; rows: unknown[] } | null> }>;
  consentSnapshotRefresh(actor: Actor): Promise<{ asked: boolean }>;
  /** L6 CI-X3: tonight's sends to Elvanto in three groups (admin and oversight; quad oversight its quad's rows only). */
  tonight(actor: Actor): Promise<TonightView>;
  /** L6 AD-X4: active Elvanto leaders with no YS leader of the same name (admin only), at most 50. */
  /** `declined` = the ones the admin hid for good (T13), still missing from YS; they are not in `rows`. */
  leadersMissing(actor: Actor): Promise<{ rows: MissingLeader[]; more: number; declined: MissingLeader[] }>;
  /** T13: admin only; hide (`{declined:true}`) or bring back (`false`) an Elvanto leader on the "not in YS" list. */
  declineLeader(actor: Actor, personId: string, body: unknown): Promise<{ personId: string; declined: boolean }>;
}

export interface TonightRow { id: string; type: ActionType; status: Status; name: string | null; reason: string | null; createdAt: string }
/** problems = refused, unclear, or still waiting (pending / claimed) after 15 minutes; at most 50, the rest counted in `more`. */
export interface TonightGroup { n: number; waiting: number; problems: TonightRow[]; more: number }
export interface TonightView { checkins: TonightGroup; reports: TonightGroup; flows: TonightGroup }
/** `seen` = why this person reads as a leader, from what YS holds: no grade, in a pushed Flows row, in a Lifegroup (as leader or member),
 *  the latest check-in in the pushed services window (null = none there; the console keeps the 182-day history), the People Category. */
export interface MissingLeaderSeen { noGrade: boolean; flow: boolean; group: 'leader' | 'member' | null; checkin: string | null; category: string | null }
export interface MissingLeader { personId: string; firstName: string; lastName: string; gender: string | null; grade: number | null; seen: MissingLeaderSeen }
const TONIGHT_TYPES = { checkins: ['checkIn', 'checkOut', 'firstTimerCheckIn'], reports: ['submitReport', 'editReport'],
  flows: ['completeStep', 'reassignStep', 'removeFromFlowStep'] } as const satisfies Record<string, readonly ActionType[]>;
const TONIGHT_WAIT_MS = 15 * 60_000;
const L6_CAP = 50;

/** L7: checking = the console has not answered yet; saved / not-saved resolve the unclear row; unclear = it stays unclear. */
export interface RecheckView { id: string; ref: string; state: 'checking' | 'saved' | 'not-saved' | 'unclear'; text: string }
export const RECHECK_TEXT = { checking: 'Checking Elvanto…', saved: 'Saved in Elvanto.',
  'not-saved': 'Not saved in Elvanto. Send it again from the app if it is still needed.',
  // F1 (2026-10-22): a check-in in no room (see sync.service result): done, never "send it again".
  noRoom: 'Not in a room in Elvanto now. They may have been checked out, so nothing is sent. If they are still here, check them in at the door.',
  noteLost: 'Removed from the step in Elvanto. The note was not saved.',
  later: 'The church PC is busy. It will check by itself, after any service.',
  unclear: (why: string) => `Still unclear: ${why} Check it in Elvanto, then tap It's in Elvanto or Not in Elvanto.` } as const;

export interface LinkServiceDeps {
  link: ILinkRepository; settings: ISettingsRepository; students: IStudentRepository; leaders: ILeaderRepository;
  users: IUserRepository; serviceSessions: IServiceSessionRepository; serviceAttendance: IServiceAttendanceRepository;
  limiter: { isBlocked(key: string): boolean };
  now?: () => Date;
  /** T3 admin Error log; a batch item that crashes is recorded here (kind/type only). */
  errorLog?: Pick<ErrorLogService, 'record'>;
  /** T4 (X19): the pushed intake plans, to check an intake batch item. Without it every intake item is refused. */
  intake?: ILinkIntakeRepository;
  /** L2 T19: the phone gate for a phoneEdit (design 1.2) and a junior leader's own students. Without them every phoneEdit is refused. */
  dnc?: Pick<Dnc, 'phonesFor' | 'contact'> & Partial<Pick<Dnc, 'ids' | 'ncMap'>>; // ids: the student half of the C17 dncGuard (without it the row's own flags only)
  connections?: Pick<IConnectionRepository, 'findByLeader'>;
  /** L5 (5.6): after createStudents and setMatch, match new people. Never throws. */
  newPeople?: { rematch(): Promise<void>; settlePicks?(): Promise<void> };
}

// ---------------------------------------------------------------- helpers

const fullName = (r: { firstName: string; lastName: string }) => `${r.firstName} ${r.lastName}`.trim();
const view = (r: OutboxRow): ActionView => ({ id: r.id, type: r.type, status: r.status, reason: r.reason, ...(r.createdAt ? { at: r.createdAt } : {}) });
/** S-1 / D7: `{lastRefused}` = of one group's / row's final rows (newest first) the newest, when it was refused and no
 *  row is open (a later sent or cancelled one clears it, RV-S-m3); otherwise `{}`, so the key is absent (the SPA hides the line). */
const refusedLast = (open: OutboxRow | undefined, rows: OutboxRow[]): { lastRefused?: ActionView } =>
  (!open && rows[0]?.status === 'refused' ? { lastRefused: view(rows[0]) } : {});
/** S-1 / D7: the key the consent fix/link screen keeps its state under (I.fixes). */
function fixKeyOf(r: OutboxRow): string | null {
  const p = r.payload as { personId?: unknown; subId?: unknown; block?: unknown };
  if (r.type === 'consentFix' && typeof p.personId === 'string') return p.personId;
  if (r.type === 'consentClear' && typeof p.personId === 'string') return `cr:${p.personId}`; // rev 37
  if (r.type === 'consentApprove' && typeof p.subId === 'string') return `ca:${p.subId}:${String(p.block)}`; // rev 27: one key per child block
  // L2 fix round 1: a link is keyed per person (cn:<sub>:<person>, as the SPA keys it and as dedupeKey); an unlink per form.
  if (r.type === 'consentLink' && typeof p.subId === 'string') return typeof p.personId === 'string' ? `cn:${p.subId}:${p.personId}` : `cn:${p.subId}`;
  return null;
}
/** Rev 27 (2b): the unclearMark payload for an unclear row, built from the row itself (key, and mode/date for the re-push). null = no key to hand over. */
function unclearMarkPayload(r: OutboxRow, landed: boolean, rev38: boolean): { ref: string; landed: boolean; sentLogKey: string | null; push: { mode: 'intake' | 'consent'; date: string } | null } | null {
  if (r.sentLogKey ? r.sentLogKey.length > 400 : !rev38) return null; // rev 38: no key (cut off by a restart) = the console finds it by ref
  const date = (r.payload as { date?: unknown }).date;
  const mode = r.type === 'intakeSave' || r.type === 'intakeText' ? 'intake' : r.type === 'consentSave' || r.type === 'consentChoice' ? 'consent' : null; // rev 28: a choice runs the consent chain
  return { ref: r.id, landed, sentLogKey: r.sentLogKey, push: mode && typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? { mode, date } : null };
}
/** S5: how far a long console job has got (POST /sync/push/progress); stale after 2 min, or once `after` (the push it
 *  leads to) has landed. null = nothing known (the SPA slides its bar). */
export interface ProgressView { done: number | null; total: number | null; stage: string }
const PROGRESS_FRESH_MS = 120_000;
export function progressOf(con: ConsoleRow | null, key: string, now: number, after?: string | null): ProgressView | null {
  const p = con?.progress?.[key];
  if (!p || now - Date.parse(p.at) > PROGRESS_FRESH_MS || (after && Date.parse(p.at) <= Date.parse(after))) return null;
  return { done: p.done, total: p.total, stage: p.stage };
}
/** R4/R6 (rev 9): the FlowView consent-wait fields of one flow row (see FlowView): the batch's own verdict, so the phone offers
 *  Complete exactly when the batch takes it. `consent` is the row's shown (sticky) flag. R8 (rev 10): the Friday counts from
 *  the row's textedOn when the console sent one, else its due date (one date for the step list and Consents Other). */
function consentWait(f: LinkFlowRow, consent: string, consentRows: { key: string; status: string }[], now: Date,
  people: string | readonly string[] | null, s: SiteTime): { consentFriday: string | null; notReceivedOk: boolean; consentDone: boolean } {
  if (!isConsentStep(f, people)) return { consentFriday: null, notReceivedOk: false, consentDone: false };
  const fri = consentFriday(f.due, f.textedOn, s.serviceDayOfWeek), v = consentStepAllowed({ personId: f.personId, consent, due: f.due, textedOn: f.textedOn }, consentRows, now, s);
  return { consentFriday: fri, notReceivedOk: !!fri && v === 'notReceived', consentDone: v === 'done' };
}
/** E3: this year's New People flow among the pushed flow rows. */
export const peopleFlowOf = (flows: LinkFlowRow[], now: Date, tz: string, prefix: string) =>
  peopleFlowNames(flows.map((f) => f.flowName), brisbaneToday(now, tz), prefix); // B2: [current, last year?]
/** Y2a: this location's New People flow prefix (Youth Setup). `?.`: a json-mode settings file stored before Y1 is never re-parsed. */
export const peoplePrefix = (s: AppSettings) => s.ministryConfig.elvanto?.peopleFlowPrefix ?? '';
export { shownConsent };
/** Key-order-independent JSON, for the replay check (contract §4.1 "jsonb ="). */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}
/** Local midnight of a date, as an instant. */
const brisbaneStart = (ymd: string, tz: string) => new Date(instantOf(ymd, '00:00', tz)).toISOString();

/** 2026-11-21: who sees a group comes from its name (groupScopeOf); its own leaders (pid = the "I am" leader) always see it. */
export function groupVisible(a: Actor, g: LinkGroupRow, s: StructureScope, pid?: string | null): boolean {
  if (pid && g.members.some((m) => m.leader && m.personId === pid)) return true;
  return lifegroupNameVisible(a, g.name, s);
}
/**
 * T4: a flow row is seen by its own grade/gender first, then the roster's (no grade = admin/oversight only, through
 * canAccessGrade). Step 0, Elvanto's first step (the console numbers every step from 1, empty ones included), is the
 * 7-day wait: it moves on its own (contact consent confirmed, or 6.5 days), so no non-admin login lists, completes or
 * assigns it on the Flow Steps screen (admin / oversight still see it; no intake screen is affected). Operator 2026-10-14b T11.
 */
/** The admin's picks per flow (modules.flowHiddenStep): the flow's list, else the '*' list, else the first step. */
export function stepHidden(a: Actor, f: Pick<LinkFlowRow, 'flowId' | 'stepId' | 'stepOrder'>, picks: Record<string, unknown> | undefined): boolean {
  if (isAdminRole(a)) return false; // T11: the Flow Steps screen hides it from non-admin logins only
  const list = hiddenStepsOf(picks?.[f.flowId]) ?? hiddenStepsOf(picks?.['*']);
  return list ? list.includes(f.stepId) : f.stepOrder <= 1;
}
function flowRowVisible(a: Actor, f: LinkFlowRow, roster: Map<string, LinkRosterRow>, s: StructureScope, hidden: Record<string, unknown> | undefined): boolean {
  if (stepHidden(a, f, hidden)) return false;
  const r = f.personId ? roster.get(f.personId) : undefined;
  const grade = f.grade ?? r?.grade ?? null;
  const gender = f.gender ?? r?.gender ?? null;
  return canAccessGrade(a, grade, s) && (gender ? canAccessGender(a, gender, s) : genderScopeOf(a, s) == null);
}
/** 2026-10-24 (plan Task 2): leaderFitsPerson on the row's own grade/gender first, then the roster's (as flowRowVisible). */
function fitsRow(l: Leader, f: LinkFlowRow, roster: Map<string, LinkRosterRow>): boolean {
  const r = f.personId ? roster.get(f.personId) : undefined;
  return leaderFitsPerson(l, f.grade ?? r?.grade ?? null, f.gender ?? r?.gender ?? null);
}
/** 2026-10-24: who has this row now: the app assignee, else the one active leader whose folded name is Elvanto's assignedTo. */
function currentFields(cur: Leader | null, personOf: (l: Leader) => string | null) {
  return { currentLeaderId: cur?.id ?? null, currentLeaderLinked: cur ? personOf(cur) != null : false };
}
function currentOf(f: LinkFlowRow, assigned: Leader | undefined, leaders: Leader[]): Leader | null {
  if (assigned?.active) return assigned; // review #2: an inactive assignee is no current leader
  const k = matchFold(f.assignedTo || '');
  const hits = k ? leaders.filter((l) => l.active && matchFold(l.fullName) === k) : [];
  return hits.length === 1 ? hits[0]! : null;
}
/** T6: a youth roster person this login may pick (admin/oversight: anyone; else grade, then gender when known). */
// F-50(a): unknown gender is visible only to a login with no gender scope (as flowRowVisible).
export function personVisible(a: Actor, r: LinkRosterRow, s: StructureScope): boolean {
  return seesAll(a) || (canAccessGrade(a, r.grade, s) && (r.gender ? canAccessGender(a, r.gender, s) : genderScopeOf(a, s) == null));
}
/** T10: the three link screens, each its own module mode (ministryConfig.modules). */
type Feature = (typeof LINK_FEATURES)[number];
const FEATURE_OF: Partial<Record<ActionType, Feature>> = { checkIn: 'checkin', checkOut: 'checkin', firstTimerCheckIn: 'checkin',
  submitReport: 'lifegroupReport', editReport: 'lifegroupReport', completeStep: 'flows',
  addGroupMember: 'lifegroupReport', removeGroupMember: 'lifegroupReport', removeFromFlowStep: 'flows',
  doorSearch: 'checkin', reassignStep: 'flows' }; // rev 22: Reassign in Elvanto. rev 20: any login the door is on for, never admin-only. The intake types: module Intakes; the consent types: the Consents hub (X19, rev 6)
const usable = (a: Actor, s: AppSettings, f: Feature) => can(a, 'link:use') && modeAllows(a, s.ministryConfig.modules[f]) && (f !== 'lifegroupReport' || canLifegroupReport(a)); // Student leader: no lifegroup report

const refused = (id: string, kind: ItemKind, e: AppError): ItemResult => ({ id, kind, outcome: 'refused',
  code: e.code, message: e.message, ...(typeof e.extra?.reason === 'string' ? { reason: e.extra.reason } : {}) });

interface Target { kind: LinkLogRow['targetKind']; id: string | null; name: string | null }
/** B8: when the tap happened (server clock) and the ids of the batch it came in (they never make each other stale). */
interface Tap { at: Date; batchIds: Set<string>; deviceId: string | null; auto?: boolean }
interface Who { id: string | null; name: string | null }

// ---------------------------------------------------------------- service

/** Rev 36: the two admin types go only to a console that has said linkRev >= 36 and lists the type live. */
const takesRev36 = (con: ConsoleRow | null | undefined, type: 'rosterRefresh' | 'profileSet'): boolean =>
  !!con && (con.linkRev ?? 1) >= 36 && (con.capabilities[type] ?? 'off') !== 'off';

export function makeLinkService(d: LinkServiceDeps): LinkService {
  const clock = d.now ?? (() => new Date());

  /**
   * T9/T10: 'admin' = link:admin (the admin login only), in every module state, else 403. A feature list passes when
   * any of those screens is usable (its own mode, then link:use), else 404. 'any' = any link screen, and the admin
   * always (its page reads status and actions, and cancels through the batch).
   */
  /** YS students to link: the Needs linking bucket (dnc.ts, up to 60 s old) against the roster and students as they are now. */
  async function proposals(): Promise<LinkProposal[]> {
    const nc = await d.dnc?.ncMap?.();
    const need = new Set([...(nc ?? [])].filter(([, n]) => n.bucket === 'needsLink').map(([id]) => id));
    return need.size ? linkProposals(need, ...await Promise.all([d.link.roster(), d.students.findAllWithGraduated()])) : [];
  }
  /** The Matching rows (rosterForMatching) with their roster row; `twice` = Elvanto has this folded name on another active student row. */
  async function matchRows(structure: { gradeMin: number; gradeMax: number }, only?: Match) {
      // r25: graduated students too: one still blocks Create for its name (sameNameInYs) but is never a candidate.
      const [roster, students, flows, groups, made] = await Promise.all([d.link.roster(), d.students.findAllWithGraduated(), d.link.flows(), d.link.groups(), d.link.madeStudents()]);
      // L3 r2: a person not in YS Students still shows in YS through the Elvanto mirror (Flows, Lifegroups).
      const inFlow = new Set(flows.map((f) => f.personId)), inGroup = new Set(groups.flatMap((g) => g.members.map((m) => m.personId)));
      const seenOf = (r: LinkRosterRow) => { const x = [inFlow.has(r.personId) && 'flow', inGroup.has(r.personId) && 'lifegroup'].filter(Boolean) as ('flow' | 'lifegroup')[]; return r.match === 'none' && x.length ? x : undefined; };
      // Active students that still need a match (never `auto`), plus any inactive row still holding a student, so the
      // admin can release it (APP-11). Candidates only for none/ambiguous, from one index of folded names.
      const rows = roster.filter((r) => ((r.active && r.kind === 'student' && r.match !== 'auto') || (!r.active && r.studentId))
        && (!only || r.match === only));
      // Candidates: same surname (matchFold), whose first name starts like the person's either way or whose grade is
      // within 1, and not already held by an active roster person. Also the student Create made for them before, whatever its name.
      const heldBy = new Set(roster.filter((r) => r.active && r.studentId).map((r) => r.studentId!));
      const bySurname = new Map<string, typeof students>();
      if (rows.some((r) => r.match === 'none' || r.match === 'ambiguous')) {
        for (const s of students) { const k = matchFold(s.lastName); bySurname.set(k, [...(bySurname.get(k) ?? []), s]); }
      }
      const candidatesOf = (r: LinkRosterRow): MatchCandidate[] => {
        if (r.match !== 'none' && r.match !== 'ambiguous') return [];
        const f = matchFold(r.firstName);
        const mine = made.get(r.personId), same = bySurname.get(matchFold(r.lastName)) ?? [];
        return [...same, ...students.filter((s) => s.id === mine && !same.includes(s))]
          .filter((s) => !s.graduatedAt && !heldBy.has(s.id) && (s.id === mine || f.startsWith(matchFold(s.firstName)) || matchFold(s.firstName).startsWith(f)
            || (r.grade != null && s.grade != null && Math.abs(s.grade - r.grade) <= 1)))
          .map((s) => ({ studentId: s.id, name: fullName(s), grade: s.grade, dob: s.dateOfBirth, ...(s.id === mine ? { made: true as const } : {}) }));
      };
      // L3: why a `none` row with a same-name YS student is still unpaired (the same tests autoMatch applies).
      const holderOf = new Map(roster.filter((r) => r.studentId).map((r) => [r.studentId!, r.personId]));
      const whyOf = (r: LinkRosterRow): MatchRow['why'] => {
        if (r.match !== 'none') return undefined;
        const k = `${matchFold(r.firstName)}|${matchFold(r.lastName)}`;
        const same = (bySurname.get(matchFold(r.lastName)) ?? []).filter((s) => `${matchFold(s.firstName)}|${matchFold(s.lastName)}` === k);
        const free = same.filter((s) => (holderOf.get(s.id) ?? r.personId) === r.personId);
        if (!same.length) return undefined;
        if (free.some((s) => genderFits(r.gender, s.gender))) return 'later';
        return free.length ? 'gender' : 'held';
      };
      const keyOf = (r: LinkRosterRow) => `${matchFold(r.firstName)}|${matchFold(r.lastName)}`;
      const keyCount = new Map<string, number>();
      for (const r of roster) if (r.active && r.kind === 'student') keyCount.set(keyOf(r), (keyCount.get(keyOf(r)) ?? 0) + 1);
      const grades = new Set(gradeRange(structure));
      return rows.map((r) => {
        const candidates = candidatesOf(r), why = whyOf(r), seenIn = seenOf(r);
        // L3 r4: the ONE Create eligibility rule, for the list (create / noCreate) and for createStudents.
        const block: CreateBlock | null = !r.active || r.match !== 'none' || r.studentId ? 'notUnmatched' : candidates.length ? 'candidate' : made.has(r.personId) ? 'alreadyMade'
          : why ? 'sameNameInYs' : (keyCount.get(keyOf(r)) ?? 0) > 1 ? 'sameNameTwice'
          : r.gender !== 'male' && r.gender !== 'female' ? 'noGender' // operator ruling: never created as 'other'
          : !r.firstName.trim() || !r.lastName.trim() || r.grade == null || !grades.has(r.grade) ? 'badData' : null;
        const noCreate = block === 'noGender' || block === 'badData' || block === 'alreadyMade' ? block : undefined;
        const row: MatchRow = { personId: r.personId, name: fullName(r), grade: r.grade, gender: r.gender, kind: r.kind, active: r.active,
          studentId: r.studentId, match: r.match, candidates, ...(why ? { why } : {}), ...(seenIn ? { seenIn } : {}),
          ...(block === null ? { create: true as const } : {}), ...(noCreate ? { noCreate } : {}) };
        return { r, row, block };
      });
  }


  async function gate(actor: Actor, need: Feature[] | 'any' | 'admin' | 'phone'): Promise<AppSettings> {
    const settings = await access(actor, need);
    await sweepIfDue();
    return settings;
  }
  // S-2 / D6: the claim's too-old sweep also runs on link reads, so a row never sits pending forever while the console
  // is off. Thresholds are the claim's (3 days, intake 24 h). Never fails the read; swept rows go to the error log as
  // the claim's do. ponytail: throttled per instance (serverless), a DB-side schedule if that ever bites.
  let lastSweep = -Infinity;
  async function sweepIfDue(): Promise<void> {
    const t = clock().getTime();
    if (t - lastSweep < SWEEP_EVERY_MS) return;
    lastSweep = t;
    try {
      const n = new Map<string, number>();
      const swept = await d.link.sweepTooOld(LINK_CUTOFF_DAYS);
      if (d.intake) await revertRefusedMarks(d.link, d.intake, swept.filter((s) => s.type === 'intakeMark').map((s) => s.id)); // L2 fix X2-2
      for (const s of swept) if (s.type !== 'recheck') n.set(s.type, (n.get(s.type) ?? 0) + 1); // L7: never an Error log line
      await Promise.all([...n].map(([route, count]) => d.errorLog?.record({ category: 'link', code: 'too-old', route, role: 'console', count })));
    } catch (e) {
      logger.warn('too-old sweep failed', { message: e instanceof Error ? e.message : String(e) });
    }
  }
  async function access(actor: Actor, need: Feature[] | 'any' | 'admin' | 'phone'): Promise<AppSettings> {
    const settings = await d.settings.getSettings();
    if (settings.ministryConfig.modules.liveLink === false) throw new ModuleDisabledError('Elvanto link'); // modular setup: Live Elvanto link off = every link read, admin too
    if (need === 'phone') return settings; // L2 T19: a phoneEdit-only batch / read; each item has its own phone gate, no link module needed
    const admin = can(actor, 'link:admin');
    if (need === 'admin') {
      if (!admin) throw new ForbiddenError('Only the admin can do this.');
      return settings;
    }
    if (need === 'any' && admin) return settings;
    if (!(need === 'any' ? LINK_FEATURES : need).some((f) => usable(actor, settings, f))) throw new ModuleDisabledError('Elvanto link');
    return settings;
  }

  type Ctx = ReturnType<typeof context>;
  /** Per call: one clock reading and memoised mirror reads (a batch of 50 reads each table once). */
  function context(actor: Actor, settings: AppSettings) {
    const memo = <T>(f: () => Promise<T>) => { let p: Promise<T> | undefined; return () => (p ??= f()); };
    const t = clock();
    const roster = memo(() => d.link.roster());
    return {
      actor, settings, t, today: brisbaneToday(t, settings.ministryConfig.structure.timeZone), structure: settings.ministryConfig.structure as StructureScope,
      time: settings.ministryConfig.structure satisfies SiteTime, // Y3a: the location's time zone, youth night and consent cut-off
      admin: can(actor, 'link:admin'),
      roster, services: memo(() => d.link.services()), groups: memo(() => d.link.groups()),
      flows: memo(() => d.link.flows()), consoles: memo(() => d.link.listConsoles()), mirror: memo(() => d.link.mirrorState()),
      leaders: memo(() => d.leaders.findAll()), flowAssignments: memo(() => d.link.flowAssignments()), // review #4
      flowSteps: memo(() => d.link.flowSteps()), // r30: offered (rev 21)
      // Rev 6: read once per batch. ponytail: a Complete and a Remove for one row queued in the SAME batch are not seen by each other.
      openFlowRows: memo(() => d.link.listActions({ types: FLOW_ROW_TYPES, statuses: OPEN })),
      intakeRows: memo(async () => (d.intake ? d.intake.rows('intake') : [])),
      consentRows: memo(async () => (d.intake ? d.intake.rows('consent') : [])),
      // C17/C18: the one dncGuard. Admin sees every row; anyone else loses a DO NOT CONTACT row from every path that carries a flow row.
      dncHide: memo(async (): Promise<(f: LinkFlowRow) => boolean> => {
        if (actor.role === 'admin') return () => false; // not isAdminRole: oversight is not admin here
        const [r, ids] = await Promise.all([roster(), d.dnc?.ids?.()]);
        const byId = new Map(r.map((x) => [x.personId, x]));
        return (f) => flowRowDnc(f, byId, ids);
      }),
      login: memo(async () => (await d.users.findById(actor.id))?.email ?? actor.displayName),
    };
  }
  const takenAt = (ms: MirrorStateRow[], k: MirrorKind) => ms.find((m) => m.kind === k)?.takenAt ?? null;

  async function logRow(c: Ctx, device: Device, p: Partial<LinkLogRow> & { event: LogEvent; outcome: string }): Promise<LinkLogRow> {
    return { id: randomUUID(), at: c.t.toISOString(), userId: c.actor.id, login: await c.login(), deviceId: device.id,
      deviceLabel: device.label, leaderId: null, leaderName: null, prevLeaderId: null, prevLeaderName: null, targetKind: null,
      targetId: null, targetName: null, outboxId: null, ...p };
  }
  const leaderName = async (c: Ctx, id: string | null) => (id ? (await c.leaders()).find((l) => l.id === id)?.fullName ?? null : null);
  /** CI-W2: a cancel / undo row names the "I am" leader; the door login has none, so its row carries the door name instead of null. */
  const whoName = async (c: Ctx, id: string | null) => (await leaderName(c, id)) ?? (isDoor(c.actor) ? c.actor.displayName : null);

  /** "I am" (spec §2.2): a junior leader login always uses its bound leader; required for the three note types.
   *  F1 (review 2026-10-16): every other login may only act as a leader inside leaderInScope — the same rule as the
   *  Home / link "I am" pickers (GET /leaders?pick=1). An out-of-scope id is treated exactly like an unknown id:
   *  a plain action is recorded under the login's own name, a note type is refused, cancel/undo compares against null.
   *  Oversight/admin may act as anyone. `identity` log items are not actions and are left alone. */
  async function scopedLeader(c: Ctx, id: string | null): Promise<Leader | null> {
    if (!id) return null;
    const l = (await c.leaders()).find((x) => x.id === id);
    return l && leaderInScope(c.actor, l, c.structure) ? l : null;
  }
  async function resolveLeader(c: Ctx, given: string | null | undefined, required: boolean): Promise<{ id: string | null; name: string }> {
    const l = await scopedLeader(c, c.actor.role === 'leader' ? (c.actor.leaderId ?? null) : (given ?? null));
    if (required && !l) throw new BadRequestError('Answer "Who are you?" first.');
    return l ? { id: l.id, name: l.fullName } : { id: null, name: c.actor.displayName };
  }

  /** R9 (consents run 2026-10-17): each Consents Other row with its step-0 row's consent wait, as GET /link/flows shows it, so
   *  "Mark not received" is offered exactly when the batch takes it. A row whose step-0 row has gone (moved on, a newer flows
   *  push) gets flowId null and no button; `marking` = a Complete for that row is already open. */
  async function otherWait(c: Ctx, rows: { rowId: string }[]) {
    const [flows, roster, open, cRows] = await Promise.all([c.flows(), c.roster(), c.openFlowRows(), c.consentRows()]);
    const now = clock(), byId = new Map(roster.map((r) => [r.personId, r]));
    const people = peopleFlowOf(flows, now, c.time.timeZone, peoplePrefix(c.settings));
    return rows.map((o) => {
      const f = flows.find((x) => x.rowId === o.rowId && isConsentStep(x, people));
      if (!f) return { ...o, flowId: null, stepId: null, dnc: false, consentFriday: null, notReceivedOk: false, consentDone: false, marking: false };
      const consent = shownConsent(f, byId);
      return { ...o, flowId: f.flowId, stepId: f.stepId, dnc: isDnc(consent), ...consentWait(f, consent, cRows, now, people, c.time),
        marking: open.some((r) => r.type === 'completeStep' && (r.payload as { rowId?: string }).rowId === f.rowId) };
    });
  }

  /**
   * The group's last report: the mirror's, or the overlay. T-27 / APP-29: the overlay is the newest sent submitReport
   * or editReport sent after the groups push, by report date then resultAt (an edit carries its reportId in the
   * payload). Editable while the console confirms link-sent reports stay editable (its T-27 test).
   */
  type RP = { groupId?: string; reportId?: string; date: string; didNotMeet: boolean; attendees: string[]; guests: number;
    serviceTimeId: string | null };
  function lastReportOf(g: LinkGroupRow, sentReports: OutboxRow[], groupsTakenAt: string | null): LinkLastReport | null {
    const rid = (r: OutboxRow) => r.reportId ?? (r.payload as RP).reportId ?? null;
    const ov = sentReports
      .filter((r) => (r.payload as RP).groupId === g.groupId && rid(r) && r.resultAt &&
        (!groupsTakenAt || Date.parse(r.resultAt) > Date.parse(groupsTakenAt)))
      .sort((a, b) => ((b.payload as RP).date.localeCompare((a.payload as RP).date))
        || Date.parse(b.resultAt!) - Date.parse(a.resultAt!))[0];
    if (!ov) return g.lastReport;
    const p = ov.payload as RP;
    if (g.lastReport && g.lastReport.date > p.date) return g.lastReport;
    return { reportId: rid(ov)!, date: p.date, time: '', didNotMeet: p.didNotMeet, attendees: p.attendees, guests: p.guests,
      serviceTimeId: p.serviceTimeId, editable: true, blocked: null };
  }
  const REPORT_TYPES: ActionType[] = ['submitReport', 'editReport'];

  /** The log target of a stored row (APP-30): person, group or flow row. */
  async function targetOf(c: Ctx, r: OutboxRow): Promise<Target> {
    const p = r.payload as { personId?: string; firstName?: string; lastName?: string; groupId?: string; rowId?: string };
    if (r.type === 'firstTimerCheckIn') return { kind: 'person', id: r.personId, name: `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() };
    if (r.type === 'checkIn' || r.type === 'checkOut') {
      const x = (await c.roster()).find((y) => y.personId === p.personId);
      return { kind: 'person', id: p.personId ?? null, name: x ? fullName(x) : null };
    }
    if (r.type === 'submitReport' || r.type === 'editReport') {
      const g = (await c.groups()).find((y) => y.groupId === p.groupId);
      return { kind: 'group', id: p.groupId ?? null, name: g?.name ?? null };
    }
    if (isIntakeType(r.type)) return { kind: null, id: null, name: r.resultName ?? null }; // rev 24: the family's name an unclear result carried
    if (r.type === 'doorSearch') return { kind: null, id: null, name: null }; // X19: the family is in the plan, not the roster; rev 20: the typed name stays in the note
    if (p.personId && !p.rowId) { // every person type (L2 F-10 phone edit, consentFix, consentApprove, consentClear, profileSet, the group moves): an unclear one names whose profile to open
      const x = (await c.roster()).find((y) => y.personId === p.personId);
      return { kind: 'person', id: p.personId ?? null, name: x ? fullName(x) : null };
    }
    const f = (await c.flows()).find((y) => y.rowId === p.rowId);
    return { kind: 'flowRow', id: p.rowId ?? null, name: f?.name ?? null };
  }

  /** T6: the "I am" leader is a leader of this group in Elvanto (matched to the roster by name, as on the door). */
  async function leadsGroup(c: Ctx, g: LinkGroupRow, leaderId: string | null): Promise<boolean> {
    const l = await scopedLeader(c, leaderId); // only a leader this login may act as (review 21 Nov)
    const pid = l ? rosterPersonMatcher(await c.roster(), await c.leaders())(l) : null;
    return !!pid && g.members.some((m) => m.leader && m.personId === pid);
  }
  const memberRows = (groupId: string, personId?: string) => d.link.listActions({ groupId, types: MEMBER_TYPES, personId });
  const nameOfPerson = (roster: LinkRosterRow[]) => {
    const by = new Map(roster.map((r) => [r.personId, fullName(r)]));
    return (pid: string) => by.get(pid) ?? '';
  };

  const checkRows = (personId: string, serviceTimeId: string) =>
    d.link.listActions({ personId, serviceTimeId, types: CHECK_TYPES });

  /** C15: the dismissals (link_log 'resolve' / 'dismissed') of the last FLOW_KEEP_DAYS, outbox id -> when. */
  async function dismissals(c: Ctx): Promise<Map<string, string>> {
    const rows = await d.link.listLog({ from: new Date(c.t.getTime() - (FLOW_KEEP_DAYS + 1) * 86_400_000).toISOString(),
      to: new Date(c.t.getTime() + 86_400_000).toISOString(), event: 'resolve', limit: 1000 });
    return new Map(rows.filter((l) => l.outcome === 'dismissed' && l.outboxId).map((l) => [l.outboxId!, l.at]));
  }
  /** The newest Complete among a row's actions (the one flowHold looks at). */
  const newestComplete = (acts: OutboxRow[]) => acts.filter((a) => a.type === 'completeStep').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  /** The newest dismissal among a row's actions made at or after its newest Complete (a dismissed Remove ends the hold too). */
  const dismissedAtOf = (acts: OutboxRow[], n: OutboxRow, dismissed: Map<string, string>) =>
    acts.filter((a) => a.createdAt >= n.createdAt).map((a) => dismissed.get(a.id) ?? '').sort().pop() || null;
  /** C15/C16: one row's hold, read fresh (a batch may have just queued a Complete). */
  async function rowHold(c: Ctx, rowId: string) {
    const acts = (await d.link.listActions({ types: FLOW_ROW_TYPES, serviceDateFrom: addDays(c.today, -FLOW_KEEP_DAYS) }))
      .filter((r) => (r.payload as { rowId?: string }).rowId === rowId);
    const n = newestComplete(acts);
    if (!n) return null;
    return flowHold(acts, n.status === 'refused' ? dismissedAtOf(acts, n, await dismissals(c)) : null, takenAt(await c.mirror(), 'flows'));
  }

  /** C18: a flow row no longer in the mirror: is its person DO NOT CONTACT (roster flag, or the student's dnc id)? */
  async function rowGoneDnc(c: Ctx, personId?: string): Promise<boolean> {
    const r = personId ? (await c.roster()).find((y) => y.personId === personId) : undefined;
    return !!r && (isDnc(r.consent) || !!(r.studentId && (await d.dnc?.ids?.())?.has(r.studentId)));
  }
  /** C11: the newest flow action of a row, refused (or a Complete cancelled by DNC) and not dismissed. */
  const needsAdminOf = (acts: OutboxRow[], dismissed: Map<string, string>) => {
    const n = [...acts].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    const dncCancel = !!n && n.status === 'cancelled' && n.detail === DNC_CANCEL;
    return n && (n.status === 'refused' || dncCancel) && !dismissed.has(n.id) ? { n, dncCancel } : null;
  };
  /** C11: the Needs admin list (admin / oversight; quad oversight its quad's; DNC people and DNC-cancelled items admin only), newest first. */
  async function needsAdmin(c: Ctx, flows: LinkFlowRow[], byRow: Map<string, OutboxRow[]>, dismissed: Map<string, string>,
    byId: Map<string, LinkRosterRow>, dncOf: (f: LinkFlowRow) => boolean): Promise<NeedsAdminView[]> {
    const out: NeedsAdminView[] = [];
    for (const f of flows) {
      const x = needsAdminOf(byRow.get(f.rowId) ?? [], dismissed);
      if (!x) continue;
      const dnc = x.dncCancel || dncOf(f);
      if (dnc && c.actor.role !== 'admin') continue;
      const r = f.personId ? byId.get(f.personId) : undefined;
      if (!seesAll(c.actor) && !(r && personVisible(c.actor, r, c.structure))) continue;
      out.push({ id: x.n.id, type: x.n.type as NeedsAdminView['type'], rowId: f.rowId,
        name: f.name, stepName: f.stepName,
        leaderName: x.n.leaderName || null, at: x.n.resultAt ?? x.n.updatedAt, reason: x.n.reason, dnc, note: await d.link.readNote(x.n.id) });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, L6_CAP * 2);
  }

  // ---- enqueue (spec §8.2 steps 1–6). Throws AppError for a refusal; the caller turns it into a result.
  async function enqueueChecked(c: Ctx, it: z.infer<typeof ActionItem>, tgt: Target, who: Who, tap?: Tap): Promise<ItemResult> {
    const ok = (row: OutboxRow, outcome: 'saved' | 'replay', counts?: { cancelled: number; inFlight: number }): ItemResult =>
      ({ id: it.id, kind: 'action', outcome, action: view(row), mine: true, ...counts });
    const dup = (row: OutboxRow): ItemResult =>
      ({ id: it.id, kind: 'action', outcome: 'duplicate', existingId: row.id, action: view(row), mine: false });

    // Replay (same id, same type + payload + note-or-not + "I am") or id reuse (APP-30). The log target comes from the
    // stored row, so a retried item still names its person.
    const replay = async (prev: OutboxRow): Promise<ItemResult> => {
      const noteGiven = it.note != null && it.note.trim() !== '';
      const me0 = it.type === 'phoneEdit' ? { id: null } : await resolveLeader(c, it.leaderId, false);
      // R4 (rev 9): notReceived is the server's own mark on a stored completeStep, never part of what the phone sent.
      // 2026-10-24: so is assignTo for a non-admin (the server sets it to the current assignee).
      // Rev 36: visitor on a removeFromFlowStep, the same.
      const sent = (x: unknown) => {
        if (it.type === 'removeFromFlowStep' && x && typeof x === 'object') { const { visitor: _v, ...rest } = x as Record<string, unknown>; return rest; }
        if (it.type !== 'completeStep' || !x || typeof x !== 'object') return x;
        const { notReceived: _n, ...rest } = x as Record<string, unknown>;
        if (!isAdminRole(c.actor)) delete rest.assignTo;
        return rest;
      };
      if (prev.type !== it.type || stable(sent(prev.payload)) !== stable(sent(it.payload)) || prev.hasNote !== noteGiven
        || (prev.leaderId ?? null) !== me0.id) throw new LinkIdReused();
      Object.assign(who, { id: prev.leaderId, name: prev.leaderName });
      Object.assign(tgt, await targetOf(c, prev));
      let counts: { cancelled: number; inFlight: number } | undefined;
      if (prev.type === 'intakeMark' && prev.status !== 'refused' && prev.status !== 'cancelled' && !(await newerMark(d.link, prev))) counts = await markDeclined(prev.type, prev.payload, prev.id); // L2 fix X2-5; fix 1: also once answered, so a half-done cancelWaiting is finished (idempotent)
      return ok(prev, 'replay', counts);
    };
    // 1. T10: the item's own screen must be usable (the batch envelope only checks that one is); X19: intake = admin + module
    // Rev 6: the Consents screen's two types = intake's gate; removeFromFlowStep = the flows screen + admin/oversight.
    if (it.type === 'recheck') throw new BadRequestError('Use Check again in Admin > Elvanto link.'); // L7: admin route only
    if (it.type === 'unclearMark') throw new BadRequestError("Use It's in Elvanto or Not in Elvanto, in Admin > Elvanto link."); // rev 27: the server queues it (resolveUnclear), never a phone
    if (it.type === 'rosterRefresh' || it.type === 'profileSet') throw new BadRequestError('Use Matching in Admin > Elvanto link.'); // rev 36: admin routes only
    const intake = isIntakeType(it.type);
    const consentType = isConsentType(it.type);
    if (intake) intakeGate(c.actor, c.settings);
    else if (consentType) consentsGate(c.actor, c.settings); // modular setup: the Consents hub's types follow consentsHubOn
    else if (it.type !== 'phoneEdit' && !usable(c.actor, c.settings, FEATURE_OF[it.type]!)) throw new ModuleDisabledError('Elvanto link'); // L2 T19: phoneEdit = the phone gate (step 4b)
    if (it.type === 'removeFromFlowStep' && !can(c.actor, 'link:flowRemove')) throw new ForbiddenError('Only the admin or an oversight login can remove someone from a step.');
    if (it.type === 'reassignStep' && !isAdminRole(c.actor)) throw new ForbiddenError('Only the admin or an oversight login can reassign.'); // r21 rule (Q4)
    // 2. replay / id reuse
    const prev = await d.link.getAction(it.id);
    if (prev) return replay(prev);
    // 3. capability off on the newest console (none seen yet → allowed)
    const con = newest(await c.consoles());
    if (con && (con.capabilities[it.type] ?? 'off') === 'off') throw new LinkUnavailable(); // X18: unlisted = off
    // Rev 27 (rule 5): a per-block mark or a 'later' mark goes only to a console that has said linkRev >= 27 (an older one's strict schema refuses it).
    if (it.type === 'intakeMark' && ((it.payload.row as string | undefined)?.includes(':') || it.payload.mark === 'later') && con && (con.linkRev ?? 1) < 27) throw new LinkUnavailable();
    // L2 T19 (rule 5): a phone edit only to a console that has said linkRev >= 29 (and none seen yet = nothing to send it).
    if (it.type === 'phoneEdit' && (!con || (con.linkRev ?? 1) < 29)) throw new LinkUnavailable();
    if (it.type === 'consentClear' && (!con || (con.linkRev ?? 1) < 37)) throw new LinkUnavailable(); // rev 37 (rule 5)
    // 3b. the 3-day cut-off (14 for the flow types) counts from the tap, not from when the phone got a signal (B8 / APP-16 A)
    if (tap && tap.at.getTime() < c.t.getTime() - (FLOW_ACTION_TYPES.includes(it.type) ? FLOW_CUTOFF_DAYS : LINK_CUTOFF_DAYS) * 86_400_000) throw new LinkTooOld(); // C13: flow actions wait 14 days
    // 4. type checks, note, "I am"
    const parsed = PAYLOAD_SCHEMAS[it.type].safeParse(it.payload);
    if (!parsed.success) {
      if (it.type === 'checkIn' && it.payload.serviceId === undefined) {
        throw new AppError('VALIDATION_ERROR', 'A check-in needs the service (serviceId).', 400);
      }
      throw new AppError('VALIDATION_ERROR', 'Validation failed', 400);
    }
    const p = parsed.data as Record<string, unknown> & { serviceTimeId?: string; personId?: string | null };
    let note = it.note == null || it.note.trim() === '' ? null : it.note;
    if (it.type === 'phoneEdit') { // L2 T19 check 1: the stored note is the normalised number, never logged
      note = note === null ? null : auMobile(note);
      if (note === null) throw new BadRequestError('Enter an Australian mobile number.');
    }
    const noteType = NOTE_TYPES.includes(it.type);
    const lookup = it.type === 'consentLookup' || it.type === 'doorSearch';
    if (note !== null && !noteType && !intake && !lookup && it.type !== 'phoneEdit') throw new BadRequestError('A note can only go on a lifegroup report or a flow step.');
    if (lookup && note !== null && note.length > LOOKUP_Q_MAX) throw new BadRequestError(`Search for up to ${LOOKUP_Q_MAX} characters.`);
    if (it.type === 'doorSearch' && (note === null || note.trim().length < DOOR_Q_MIN)) throw new BadRequestError(`Type at least ${DOOR_Q_MIN} letters of the name.`);
    const member = MEMBER_TYPES.includes(it.type);
    // Rev 6: a removal needs "I am" only when it carries a note (the note is signed with it).
    const auto = !!tap?.auto && it.type === 'completeStep' && note === null && it.leaderId == null; // Auto-record: nobody tapped, so nobody is named
    const needMe = auto ? false : it.type === 'removeFromFlowStep' ? note !== null : noteType || (member && !isAdminRole(c.actor));
    const me = it.type === 'phoneEdit' ? { id: null, name: c.actor.displayName } : auto ? { id: null, name: 'Auto-record' } : await resolveLeader(c, it.leaderId, needMe); // design 5.3: leader_id null
    Object.assign(who, me);
    // X1: the claim row carries "Self identified leader: <name> — <note>", so the leader's part is capped to fit 1,900.
    const room = Math.min(LINK_NOTE_MAX, noteRoom(me.name));
    if (note !== null && !intake && !lookup && note.length > room) throw new BadRequestError(`A note can be up to ${room} characters.`);

    const [roster, services] = await Promise.all([c.roster(), c.services()]);
    let serviceDate = c.today;
    let personId: string | null = null;
    let svc: LinkServiceRow | undefined;
    if (it.type === 'checkIn' || it.type === 'checkOut' || it.type === 'firstTimerCheckIn') {
      svc = pickList(services, c.today).find((s) => s.serviceTimeId === p.serviceTimeId && (!isDoor(c.actor) || s.ymd === c.today)); // CI-7: the door login writes for tonight only
      if (!svc) throw new BadRequestError('Pick a service from the list.');
      if ('serviceId' in p && p.serviceId !== svc.serviceId) throw new BadRequestError('Pick a service from the list.');
      serviceDate = svc.ymd;
      if (it.type === 'firstTimerCheckIn') {
        Object.assign(tgt, { kind: 'person', name: `${String(p.firstName)} ${String(p.lastName)}` });
      } else {
        const r = roster.find((x) => x.personId === p.personId);
        // T3: someone shown from the pushed check-in names alone (no roster row yet) can still be checked out.
        const pushed = it.type === 'checkOut' && (!r || !r.active) ? svc.checkedIn.find((x) => x.personId === p.personId) : undefined;
        if (r) Object.assign(tgt, { kind: 'person', id: r.personId, name: fullName(r) });
        else if (pushed) Object.assign(tgt, { kind: 'person', id: pushed.personId, name: `${pushed.firstName ?? ''} ${pushed.lastName ?? ''}`.trim() || null });
        if (!pushed && (!r || !r.active)) throw new BadRequestError('This person is not on the list. Reload.');
        // APP-31 (after APP-10): a parent or other adult is never checked in to the youth service; a check-out is
        // still allowed so an existing check-in can be undone.
        if (it.type === 'checkIn' && r!.kind === 'other') throw new BadRequestError('Only youth and leaders can be checked in here.');
        personId = pushed ? pushed.personId : r!.personId;
      }
    } else if (it.type === 'submitReport' || it.type === 'editReport') {
      const rp = p as unknown as { groupId: string; date: string; attendees: string[]; serviceTimeId: string | null;
        didNotMeet: boolean; guests: number; reportId?: string; base?: { date: string; didNotMeet: boolean; attendees: string[];
          guests: number; serviceTimeId: string | null } };
      const g = (await c.groups()).find((x) => x.groupId === rp.groupId);
      if (!g) throw new BadRequestError('This group is not in the list. Reload.');
      Object.assign(tgt, { kind: 'group', id: g.groupId, name: g.name });
      if (!groupVisible(c.actor, g, c.structure) && !(await leadsGroup(c, g, it.leaderId ?? null))) throw new ForbiddenError('This group is not one of yours.');
      // The 8-week window is for a new report only; an edit keeps its own (older) report's date.
      if (rp.date > c.today || (it.type === 'submitReport' && rp.date < addDays(c.today, -REPORT_SUBMIT_DAYS))) {
        throw new BadRequestError('The date must be in the last 8 weeks.');
      }
      // T19 (10 Dec): someone whose add has landed since the last group push counts (the phone sends the report once the add is sent).
      const members = new Set(effectiveMembers(g.members, await memberRows(g.groupId), takenAt(await c.mirror(), 'groups'), nameOfPerson(roster)).map((m) => m.personId));
      // An edit also accepts anyone already on the report (a member removed since it was made); rp.base is checked against the stored report below.
      const onReport = new Set(it.type === 'editReport' ? rp.base?.attendees ?? [] : []);
      if (rp.attendees.some((a) => !members.has(a) && !onReport.has(a))) throw new BadRequestError('Someone ticked is not in this group. Reload.');
      if (rp.serviceTimeId !== null && !services.some((s) => s.serviceTimeId === rp.serviceTimeId)) {
        throw new BadRequestError('Pick a service from the list.');
      }
      if (it.type === 'editReport') {
        const [sent, ms] = await Promise.all([
          d.link.listActions({ groupId: g.groupId, types: REPORT_TYPES, statuses: ['sent'] }), c.mirror()]);
        // Any report in the group's history can be edited (the console reads that report's own form); the app's
        // newest (an overlay) leads, then the mirror's last report and its history.
        const at = lastReportOf(g, sent, takenAt(ms, 'groups'));
        const base0 = [at, g.lastReport, ...g.history].find((x) => x && x.reportId === rp.reportId);
        if (!base0) throw new BadRequestError('This report is not in the list. Reload.');
        if (!base0.editable) throw new LinkEditInElvanto(base0.blocked ?? 'unknown');
        const b = rp.base!;
        const same = b.date === base0.date && b.didNotMeet === base0.didNotMeet && b.guests === base0.guests &&
          b.serviceTimeId === base0.serviceTimeId && stable([...b.attendees].sort()) === stable([...base0.attendees].sort());
        if (!same) throw new BadRequestError('This report changed. Reload and try again.');
        if (rp.date !== b.date) throw new BadRequestError('The date of a report cannot be changed here.');
      }
      serviceDate = rp.date;
    } else if (it.type === 'phoneEdit') { // L2 T19 check 3: an active matched roster row, the student, the phone gate (design 1.2)
      const pp = p as unknown as { personId: string };
      const r = roster.find((x) => x.personId === pp.personId);
      const s = r?.active && r.studentId ? await d.students.findById(r.studentId) : null;
      if (!r || !s || !d.dnc) throw new ForbiddenError('This number cannot be changed here.');
      Object.assign(tgt, { kind: 'person', id: r.personId, name: fullName(r) });
      const mine = c.actor.role !== 'leader' ? studentRecordVisible(c.actor, s, c.structure)
        : !!c.actor.leaderId && !!d.connections && (await d.connections.findByLeader(c.actor.leaderId)).some((x) => x.studentId === s.id);
      if (!mine || !(await d.dnc.phonesFor(c.actor, s))) throw new ForbiddenError('This number cannot be changed here.');
      personId = r.personId;
    } else if (member) { // T6: addGroupMember / removeGroupMember
      const mp = p as unknown as { groupId: string; personId: string };
      const g = (await c.groups()).find((x) => x.groupId === mp.groupId);
      if (!g) throw new BadRequestError('This group is not in the list. Reload.');
      const r = roster.find((x) => x.personId === mp.personId);
      Object.assign(tgt, { kind: 'person', id: mp.personId,
        name: r ? fullName(r) : g.members.find((m) => m.personId === mp.personId)?.name ?? null });
      if (!groupVisible(c.actor, g, c.structure) && !(await leadsGroup(c, g, it.leaderId ?? null))) throw new ForbiddenError('This group is not one of yours.');
      if (!canEditGroupMembers(c.actor, await leadsGroup(c, g, me.id), groupVisible(c.actor, g, c.structure))) {
        throw new ForbiddenError('Only a leader of this group can change who is in it.');
      }
      personId = mp.personId;
      const rows = await memberRows(g.groupId, mp.personId);
      // A re-send after a lost reply: this tap already cancelled the pending opposite change (as the door's check-out).
      const undone = rows.find((x) => x.status === 'cancelled' && x.detail === `cancelled-by:${it.id}`);
      if (undone) {
        if (undone.type === it.type) throw new LinkIdReused();
        return { id: it.id, kind: 'action', outcome: 'cancelled', action: view(undone) };
      }
      // The opposite change has not gone yet: cancel it instead of queueing both (the console could run them in either order).
      const opp = rows.find((x) => x.type !== it.type && OPEN.includes(x.status));
      if (opp) {
        if (opp.status !== 'pending' || !(await d.link.cancelPending(opp.id, it.id))) throw new LinkStillSending();
        return { id: it.id, kind: 'action', outcome: 'cancelled', action: { ...view(opp), status: 'cancelled' } };
      }
      // Same change already waiting: falls through to the insert, which answers `duplicate` (dedupe key).
      const waiting = rows.some((x) => x.type === it.type && OPEN.includes(x.status));
      const cur = effectiveMembers(g.members, rows, takenAt(await c.mirror(), 'groups'), nameOfPerson(roster))
        .find((m) => m.personId === mp.personId);
      if (it.type === 'addGroupMember') {
        if (!r || !r.active || r.kind === 'other') throw new BadRequestError('This person is not on the youth list. Reload.');
        if (!personVisible(c.actor, r, c.structure)) throw new ForbiddenError('This person is not one of yours.');
        if (cur && !waiting) throw new BadRequestError('Already in this group.');
      } else {
        if (!cur && !waiting) throw new BadRequestError('Not in this group now. Reload.');
        if (cur?.leader) throw new BadRequestError('Remove a leader in Elvanto.');
      }
    } else if (intake) { // X19 (T4): date pushed, plan fresh, keys in the stored plan; the console re-plans before each step
      if (!d.intake) throw new LinkUnavailable();
      await checkIntakeItem(d.intake, it.type, p, note, c.t);
      if (it.type === 'intakeText') { // 25 Dec 2026: never the parent of a do-not-contact student, and one text per parent. A failed read refuses.
        const rows = await c.intakeRows(), row = rows.find((r) => r.date === p.date && r.key === p.row);
        if (!row || textDnc(row, rows, dncTest(roster))) throw new LinkTextDnc();
        const twin = (await liveTexts(d.link)).find((a) => a.payload.key === p.key);
        if (twin) return dup(twin); // the same parent, on this row or another week's list; a sent one too (the dedupe key holds the open ones)
      }
      serviceDate = p.date as string;
    } else if (it.type === 'consentLookup' || it.type === 'doorSearch') { // rev 6 (R2 b/c), rev 20: a read request; ref is its own id (one dedupe key per request)
      if ((p as { ref: string }).ref !== it.id) throw new BadRequestError('A lookup ref must be its own id.');
    } else if (it.type === 'consentLink') { // L6: console-local; nothing is checked in Elvanto, the app names the form and the person
      personId = (p as { personId: string | null }).personId;
    } else if (it.type === 'consentFix' || it.type === 'consentClear' || it.type === 'consentApprove') { // consentFix (rev 6), consentClear (rev 37): the console re-checks the form, the app only names the person; consentApprove (rev 27): one child block, personId null for an unlinked one
      personId = (p as { personId: string | null }).personId;
    } else { // completeStep, removeFromFlowStep (rev 6), reassignStep (rev 22)
      const sp = p as unknown as { rowId: string; flowId: string; stepId: string; personId: string | null };
      const hide = await c.dncHide();
      const row0 = (await c.flows()).find((x) => x.rowId === sp.rowId);
      const row = row0 && !hide(row0) ? row0 : undefined; // C18: a DNC row answers exactly like an unknown one
      if (!row) throw new BadRequestError('This step is not in the list. Reload.');
      Object.assign(tgt, { kind: 'flowRow', id: row.rowId, name: row.name });
      if (row.flowId !== sp.flowId || row.stepId !== sp.stepId || row.personId !== sp.personId) {
        throw new BadRequestError('This step changed. Reload.');
      }
      if (stepHidden(c.actor, row, c.settings.ministryConfig.modules.flowHiddenStep)) throw new ForbiddenError('This step moves on its own after contact consent.');
      if (!flowRowVisible(c.actor, row, new Map(roster.map((x) => [x.personId, x])), c.structure, c.settings.ministryConfig.modules.flowHiddenStep)) {
        throw new ForbiddenError('This person is not one of yours.');
      }
      // C16: a row whose Complete is waiting, sent and not yet refreshed (or with the admin, for a non-admin) is done: a second one is refused.
      if (it.type === 'completeStep' || it.type === 'removeFromFlowStep') {
        const h = await rowHold(c, row.rowId);
        if (h === 'updating' || (it.type === 'completeStep' && h && !isAdminRole(c.actor))) throw new LinkAlreadyDone();
      }
      // Rev 6: one open flow-row action per row (a Complete and a Remove would race in Elvanto).
      const other = it.type === 'completeStep' ? 'removeFromFlowStep' : 'completeStep';
      if (it.type !== 'reassignStep' && (await c.openFlowRows()).some((r) => r.type === other && (r.payload as { rowId?: string }).rowId === row.rowId)) {
        throw new LinkBusyRow();
      }
      if (it.type === 'removeFromFlowStep') {
        // Rev 36: a do-not-contact person coming off step 0 goes to Visitors first when they are New People. Set here, never taken from the phone; a
        // console before 36 does not know it. Elvanto's own flag only (the console checks the profile), not YS's name list.
        delete (p as { visitor?: true }).visitor;
        if (row.personId && isDnc(shownConsent(row, new Map(roster.map((x) => [x.personId, x])))) && (newest(await c.consoles())?.linkRev ?? 1) >= 36
          && isConsentStep(row, peopleFlowOf(await c.flows(), clock(), c.time.timeZone, peoplePrefix(c.settings)))) (p as { visitor?: true }).visitor = true;
      }
      if (it.type === 'reassignStep') {
        // Rev 22 (2026-11-06): only one of the step's admins (who Elvanto's Re-assign lists for THIS step; unknown = refused, fail
        // closed), and only an active YS leader matched to that person who fits the row or has it now (assignFlow's rule).
        const [leaders, assigns, steps] = await Promise.all([c.leaders(), c.flowAssignments(), c.flowSteps()]);
        const to = String((p as { assignTo: string }).assignTo).toLowerCase();
        const admins = steps?.find((s) => s.stepId === row.stepId)?.admins;
        if (!admins?.length) throw new BadRequestError("Elvanto's leader list for this step isn't known yet. Try again in a few minutes.");
        if (!admins.some((x) => x.toLowerCase() === to)) throw new BadRequestError("Elvanto doesn't list that leader for this step.");
        const byRoster = new Map(roster.map((x) => [x.personId, x]));
        const a0 = row.personId ? assigns.find((x) => x.flowId === row.flowId && x.personId === row.personId) : undefined;
        const current = currentOf(row, a0 ? leaders.find((l) => l.id === a0.leaderId) : undefined, leaders);
        const personOf = rosterPersonMatcher(roster, leaders);
        if (!leaders.some((l) => l.active && personOf(l) === to && (fitsRow(l, row, byRoster) || l.id === current?.id))) {
          throw new BadRequestError('Pick a leader from the list.');
        }
        // L1 (G1-20): quad oversight hands a row only to a leader of its own quad.
        if (!leaders.some((l) => l.active && personOf(l) === to && leaderInScope(c.actor, l, c.structure))) throw new ForbiddenError('Pick a leader from your group.');
      }
      if (it.type === 'completeStep') {
        // 2026-10-24 (ruling Q4, r21 rule kept): only the admin or an oversight login picks who gets the next step, and only a leader who
        // fits the person or the current assignee. Anyone else hands it to the current assignee (server-set, like notReceived);
        // with no Elvanto match for them, Elvanto's usual pick (Q9).
        const [leaders, assigns, steps] = await Promise.all([c.leaders(), c.flowAssignments(), c.flowSteps()]);
        // r30 (rev 21, ruling Q4): the step's offered next assignees, when the console sent them (missing/empty = unknown = allow).
        const offered = steps?.find((s) => s.stepId === row.stepId)?.offered;
        const offers = (id: string) => !offered?.length || offered.some((o) => o.toLowerCase() === id.toLowerCase());
        const byRoster = new Map(roster.map((x) => [x.personId, x]));
        const a0 = row.personId ? assigns.find((x) => x.flowId === row.flowId && x.personId === row.personId) : undefined;
        const current = currentOf(row, a0 ? leaders.find((l) => l.id === a0.leaderId) : undefined, leaders);
        const personOf = rosterPersonMatcher(roster, leaders);
        const pa = p as { assignTo?: string };
        if (isAdminRole(c.actor)) {
          if (pa.assignTo && !leaders.some((l) => l.active && personOf(l) === pa.assignTo && (fitsRow(l, row, byRoster) || l.id === current?.id))) {
            throw new BadRequestError('Pick a leader from the list.');
          }
          if (pa.assignTo && !offers(pa.assignTo)) throw new BadRequestError("Elvanto doesn't offer that leader for the next step. Pick another, or leave it to Elvanto.");
          // L1 (G1-20): quad oversight hands the next step only to a leader of its own quad.
          if (pa.assignTo && !leaders.some((l) => l.active && personOf(l) === pa.assignTo && leaderInScope(c.actor, l, c.structure))) throw new ForbiddenError('Pick a leader from your group.');
        } else {
          delete pa.assignTo;
          const to = current ? personOf(current) : null;
          if (to && offers(to)) pa.assignTo = to; // not offered: Elvanto's own pick (Q9), never a console assignee-needed refusal
        }
        // R4: DO NOT CONTACT = Remove only. CY-B1: the flag GET /link/flows shows (the roster's sticky DNC when the flow
        // row's own is unreadable), so a Complete queued on a phone before the flag arrived is still refused.
        const consent = shownConsent(row, new Map(roster.map((x) => [x.personId, x])));
        if (isDnc(consent)) throw new LinkDnc();
        // 16 Nov 2026: category fields belong to the Assign-a-category step only (security review): any other step refuses them.
        const cp = p as { category?: string; inactiveOn?: string; reasonComment?: string };
        if ((cp.category || cp.inactiveOn || cp.reasonComment) && !/categor/i.test(row.stepName)) throw new BadRequestError('That step has no category to set.');
        // Review C1: the consent wait moves on through the consent check only (consentSave never comes through here).
        // R4 (consents run 2026-10-17, rev 9): or, past the student's consent Friday with no reply, with consent not received
        // recorded by the console first. The server decides: notReceived is set here, never taken from the phone.
        const people = peopleFlowOf(await c.flows(), clock(), c.time.timeZone, peoplePrefix(c.settings));
        // Y2a (operator ruling, fail closed): with no New People flow known, no step 0 can be told from the consent step.
        if (!people.length && isStepZero(row.stepName)) throw new ConsentFlowUnknown();
        const v = isConsentStep(row, people) ? consentStepAllowed({ ...row, consent }, await c.consentRows(), clock(), c.time) : 'done';
        if (!v) throw new ConsentCheckFirst();
        if (v === 'notReceived') (p as { notReceived?: true }).notReceived = true; else delete (p as { notReceived?: true }).notReceived;
      }
      personId = row.personId;
    }

    // 5. ordering (B4 / T-24), same-action dedupe (decision 18), then the check-out rule (spec §2.4)
    if (it.type === 'checkIn' || it.type === 'checkOut') {
      let rows = await checkRows(personId!, svc!.serviceTimeId);
      // smoke-2: this tap already cancelled the pending opposite row (its id is on that row), so it is a re-send
      // after a lost reply: answer the same, never "Not checked in" or a fresh check-in.
      const undone = rows.find((r) => r.status === 'cancelled' && r.detail === `cancelled-by:${it.id}`);
      if (undone) {
        if (undone.type === it.type) throw new LinkIdReused();
        if (it.type === 'checkOut') return { id: it.id, kind: 'action', outcome: 'cancelled', action: view(undone) };
        const open = rows.filter((r) => r.type === 'checkIn' && r.status !== 'cancelled' && r.status !== 'refused'
          && r.createdAt <= undone.createdAt).sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0]; // open then
        return open ? dup(open) : { id: it.id, kind: 'action', outcome: 'duplicate', mine: false };
      }
      const opposite = rows.find((r) => r.status !== 'cancelled' && r.status !== 'refused');
      // B8 / APP-16 B: someone else changed this person after the tap (a late flush must not undo a newer action).
      // A row this same phone wrote never counts (B8 follow-up): same batch, or same login + same device id. The
      // outbox has no device column; the row's own link_log line (written with each batch) carries the device id.
      const own = async (r: OutboxRow) => {
        if (tap!.batchIds.has(r.id)) return true;
        if (!tap!.deviceId || r.createdBy !== c.actor.id) return false;
        const logs = await d.link.listLog({ from: r.createdAt, to: new Date(Date.parse(r.createdAt) + 86_400_000).toISOString(),
          outboxId: r.id, userId: c.actor.id, limit: 5 });
        return logs.some((l) => l.deviceId === tap!.deviceId && (l.event === r.type || l.event === 'undo'));
      };
      if (tap) {
        for (const r of rows) {
          // R2-G1 G1-2: a newer row of the SAME type (another leader's check-in after a check-in) is not stale; it
          // reaches the same-type dedupe below and answers duplicate. A newer opposite row is still stale (APP-16 B).
          if (r.status === 'cancelled' || r.status === 'refused' || r.type === it.type || Date.parse(r.createdAt) <= tap.at.getTime()) continue;
          if (!(await own(r))) throw new LinkStale();
        }
      }
      if (opposite && opposite.type !== it.type) {
        // M2 (operator ruling 2026-10-24): a check-out (or Undo) over a claimed, mid-send check-in is queued: the claim holds a
        // checkOut behind an older pending/claimed checkIn of that person and service. Unclear, or a claimed check-out, still refuses.
        const queues = it.type === 'checkOut' && opposite.type === 'checkIn' && opposite.status === 'claimed';
        if (!queues && (opposite.status === 'claimed' || opposite.status === 'unclear')) throw new LinkStillSending(opposite.status === 'unclear');
        // The opposite row has not gone yet: cancel it instead of queueing both (the console could run them in the
        // wrong order). A check-out answers `cancelled`; a check-in answers with the open check-in as `duplicate`.
        if (opposite.status === 'pending') {
          if (!(await d.link.cancelPending(opposite.id, it.id))) throw new LinkStillSending(); // picked up meanwhile
          if (it.type === 'checkOut') {
            return { id: it.id, kind: 'action', outcome: 'cancelled', action: { ...view(opposite), status: 'cancelled' } };
          }
          rows = await checkRows(personId!, svc!.serviceTimeId);
          const open = rows.find((r) => r.type === 'checkIn' && r.status !== 'cancelled' && r.status !== 'refused');
          if (open) return dup(open);
          return { id: it.id, kind: 'action', outcome: 'duplicate', mine: false }; // in by the kiosk (the mirror)
        }
      }
      const mirror = { mirrorIn: svc!.checkedIn.some((x) => x.personId === personId), mirrorTakenAt: takenAt(await c.mirror(), 'services') };
      const st = effectiveCheckState({ ...mirror, rows });
      const live = rows.find((r) => r.status !== 'cancelled' && r.status !== 'refused');
      // Same type AND the person is still in that state: a kiosk check-out after a sent check-in allows a new one.
      if (live && live.type === it.type && st.in === (it.type === 'checkIn')) return dup(live);
      if (it.type === 'checkOut' && !st.in) throw new BadRequestError('Not checked in to this service.');
    }

    // 6. rate limit (B12 / T-36), then insert. Only a new row counts: it bounds how many live Elvanto writes a runaway
    // phone can make, and a busy door's retries and duplicates never stall it.
    if (d.limiter.isBlocked(c.actor.id)) throw new TooManyRequestsError('Too many taps. Wait a minute.');
    const studentId = personId ? roster.find((x) => x.personId === personId)?.studentId ?? null : null;
    const key = dedupeKey(it.type, p);
    // S-4 / D5: a new intakeAnswer replaces the family's pending one in the same transaction (no separate cancel item).
    // S-6 / D8: a new consentLookup cancels this login's pending lookups of the same kind (abandoned searches); claimed ones still run.
    // Rev 20: one pending door search per login; a new one cancels the older pending one (a claimed one still runs, and is ignored).
    const supersede = it.type === 'intakeAnswer' ? { type: it.type, dedupeKey: key }
      : it.type === 'consentLookup' ? { type: it.type, createdBy: c.actor.id, kind: String(p.kind) }
      : it.type === 'doorSearch' ? { type: it.type, createdBy: c.actor.id }
      : it.type === 'reassignStep' || it.type === 'intakeMark' || it.type === 'consentChoice' || it.type === 'phoneEdit' ? { type: it.type, dedupeKey: key } : undefined; // rev 22: a newer Reassign of the row replaces a pending one
    // L2 fix X2-3: an unclear phoneEdit of the same person and field would hold the key for good; a new edit settles it as not landed
    // (the console's sent-log is told), then queues. The new write still reads first and confirms.
    if (it.type === 'phoneEdit') {
      for (const u of (await d.link.listActions({ types: ['phoneEdit'], statuses: ['unclear'] })).filter((r) => r.dedupeKey === key)) await settleUnclear(c, u, false);
    }
    try {
      const row = await d.link.insertAction({ id: it.id, type: it.type, payload: p, note, dedupeKey: key,
        serviceDate, studentId, personId, createdBy: c.actor.id, leaderId: me.id, leaderName: me.name, ...(supersede ? { supersede } : {}) });
      return ok(row, 'saved', await markDeclined(it.type, p, it.id));
    } catch (e) {
      if (e instanceof LinkIdExists) { // a concurrent flush stored the same id first (APP-72): re-read, then replay
        const again = await d.link.getAction(it.id);
        if (again) return replay(again);
      }
      if (e instanceof LinkOpenDuplicate) {
        const existingId = String(e.extra?.existingId);
        const row = await d.link.getAction(existingId);
        return row ? dup(row) : { id: it.id, kind: 'action', outcome: 'duplicate', existingId, mine: false };
      }
      throw e;
    }
  }

  /** L2 T17 (CH-X2): YS owns the Decline, set on accept after the outbox insert (the intakeMark stays queued: the console mirrors it, 3.5). */
  async function markDeclined(type: ActionType, p: unknown, by: string): Promise<{ cancelled: number; inFlight: number } | undefined> {
    const mk = p as { mode?: string; date?: string; row?: string; mark?: string };
    if (type === 'intakeMark' && d.intake && (mk.mode === 'intake' || mk.mode === 'consent') && (mk.mark === 'decline' || mk.mark === 'undo')) {
      await d.intake.setDeclined(mk.mode, mk.date!, String(mk.row), mk.mark === 'decline');
      if (mk.mark === 'decline') return cancelWaiting(d.link, mk.mode, mk.date!, String(mk.row), by); // B1: the flag first, then the waiting work
    }
    return undefined;
  }

  /** CY-A1 resolve, shared by resolveUnclear and (L2 fix X2-3) a new phoneEdit over an unclear one: settle the row, then tell the
   *  console's sent-log (rev 27 unclearMark). null = the row was no longer unclear (nothing written). */
  async function settleUnclear(c: Ctx, row: OutboxRow, landed: boolean): Promise<{ marked: boolean } | null> {
    // Rev 38 (owner, 2 Jan 2027; reverses the console's 2 Dec ruling): every save the console can re-check too, so a re-entry is not held.
    const con = newest(await c.consoles()), rev38 = (con?.linkRev ?? 1) >= 38;
    const mark = ['intakeSave', 'intakeText', 'consentSave', 'consentApprove', 'consentChoice', 'phoneEdit', 'consentClear'].includes(row.type)
      || (rev38 && ([...RECHECK_TYPES, 'profileSet'] as readonly string[]).includes(row.type)) ? unclearMarkPayload(row, landed, rev38) : null;
    const res = await d.link.applyResults(row.leaseOwner ?? 'admin', [{ id: row.id, outcome: 'resolved', landed }], c.t);
    if (!res.applied.includes(row.id)) return null;
    let marked = false;
    if (mark && con && (con.linkRev ?? 1) >= 27 && (con.capabilities.unclearMark ?? 'off') !== 'off') {
      try {
        await d.link.insertAction({ id: randomUUID(), type: 'unclearMark', payload: mark, note: null, dedupeKey: dedupeKey('unclearMark', mark),
          serviceDate: row.serviceDate, studentId: null, personId: null, createdBy: c.actor.id, leaderId: row.leaderId, leaderName: row.leaderName,
          supersede: { type: 'unclearMark', dedupeKey: dedupeKey('unclearMark', mark) } });
        marked = true;
      } catch (e) { if (!(e instanceof LinkOpenDuplicate)) throw e; marked = true; }
    }
    return { marked };
  }

  /** One action item: never throws for a refusal; non-AppErrors propagate (the batch turns them into a 503). */
  async function enqueueItem(c: Ctx, raw: unknown, tap?: Tap): Promise<{ res: ItemResult; type: ActionType | null; tgt: Target; who: Who }> {
    const tgt: Target = { kind: null, id: null, name: null };
    const who: Who = { id: null, name: null };
    const it = ActionItem.safeParse(raw);
    if (!it.success) {
      const id = typeof (raw as { id?: unknown } | null)?.id === 'string' ? (raw as { id: string }).id : '';
      return { res: refused(id, 'action', new AppError('VALIDATION_ERROR', 'Validation failed', 400)), type: null, tgt, who };
    }
    who.id = it.data.leaderId ?? null;
    try {
      return { res: await enqueueChecked(c, it.data, tgt, who, tap), type: it.data.type, tgt, who };
    } catch (e) {
      if (e instanceof AppError) return { res: refused(it.data.id, 'action', e), type: it.data.type, tgt, who };
      throw e;
    }
  }
  const outcomeText = (r: ItemResult) => (r.outcome === 'refused' ? `refused:${r.code}` : r.outcome);

  async function doEnqueue(c: Ctx, raw: unknown, device: Device, tap?: Tap): Promise<{ res: ItemResult; log: LinkLogRow | null }> {
    const { res, type, tgt, who } = await enqueueItem(c, raw, tap);
    if (!type) return { res, log: null };
    const outboxId = res.outcome === 'saved' || res.outcome === 'replay' ? res.id : res.existingId ?? null;
    const log = await logRow(c, device, { event: type, leaderId: who.id, leaderName: who.name ?? await leaderName(c, who.id),
      targetKind: tgt.kind, targetId: tgt.id, targetName: tgt.name, outboxId, outcome: outcomeText(res) });
    return { res, log };
  }

  /** Cancel/undo ownership (spec §8.2): same login and same "I am" (null = null), or link:admin. F1: the "I am" is scoped. */
  const iAm = async (c: Ctx, leaderId: string | null): Promise<string | null> =>
    (await scopedLeader(c, c.actor.role === 'leader' ? (c.actor.leaderId ?? null) : leaderId))?.id ?? null;
  async function owns(c: Ctx, row: OutboxRow, leaderId: string | null): Promise<boolean> {
    return c.admin || (row.createdBy === c.actor.id && (row.leaderId ?? null) === await iAm(c, leaderId));
  }

  async function doCancel(c: Ctx, id: string, leaderId: string | null, device: Device): Promise<{ res: ItemResult; log: LinkLogRow }> {
    const res = await (async (): Promise<ItemResult> => {
      const row = await d.link.getAction(id);
      if (!row) return refused(id, 'cancel', new NotFoundError('This action is not on the server.'));
      if (!(await owns(c, row, leaderId))) return refused(id, 'cancel', new LinkNotYours());
      if (row.status === 'cancelled' || await d.link.cancelPending(id)) return { id, kind: 'cancel', outcome: 'cancelled' };
      return { id, kind: 'cancel', outcome: 'too-late', code: 'LINK_TOO_LATE',
        message: 'Too late: this has already been picked up.' };
    })();
    const me = await iAm(c, leaderId);
    const log = await logRow(c, device, { event: 'cancel', leaderId: me, leaderName: await whoName(c, me),
      targetKind: 'action', targetId: id, outboxId: id, outcome: outcomeText(res) });
    return { res, log };
  }

  async function doUndo(c: Ctx, id: string, leaderId: string | null, newId: string, device: Device, tap?: Tap):
    Promise<{ res: ItemResult; log: LinkLogRow }> {
    let outboxId: string | null = id;
    const res = await (async (): Promise<ItemResult> => {
      const row = await d.link.getAction(id);
      if (!row) return refused(id, 'undo', new NotFoundError('This action is not on the server.'));
      if (row.type !== 'checkIn') return refused(id, 'undo', new BadRequestError('Only a check-in can be undone.'));
      if (row.status === 'cancelled') return { id, kind: 'undo', outcome: 'cancelled' };
      // B6 / APP-5: the owner rule applies only to a cancel (the check-in is still pending). Past that, Undo is a
      // plain check-out, which anyone on the door may do (a shared login has several "I am" leaders).
      if (row.status === 'pending') {
        if (!(await owns(c, row, leaderId))) return refused(id, 'undo', new LinkNotYours());
        if (await d.link.cancelPending(id)) return { id, kind: 'undo', outcome: 'cancelled' };
      }
      const p = row.payload as { serviceTimeId: string; personId: string };
      const out = await enqueueItem(c, { id: newId, type: 'checkOut', payload: { serviceTimeId: p.serviceTimeId, personId: p.personId },
        note: null, leaderId }, tap);
      if (out.res.outcome !== 'refused') outboxId = out.res.existingId ?? newId;
      return { ...out.res, id, kind: 'undo' };
    })();
    const me = await iAm(c, leaderId);
    const log = await logRow(c, device, { event: 'undo', leaderId: me, leaderName: await whoName(c, me),
      targetKind: 'action', targetId: id, outboxId, outcome: outcomeText(res) });
    return { res, log };
  }

  const dev = (x: Partial<Device> | undefined): Device => ({ id: x?.id ?? null, label: x?.label ?? null });

  return {
    async status(actor, head) {
      const settings = await gate(actor, 'any');
      const t = clock().getTime();
      // Y6c: the DNC state is for admin/oversight only, and only once a link screen is on (one roster read, in parallel).
      const mods = settings.ministryConfig.modules;
      const boss = !head && isAdminRole(actor) && LINK_FEATURES.some((f) => mods[f] !== 'off');
      const admin = !head && actor.role === 'admin'; // the admin's Needs you counts people to match with every screen off too
      const [consoles, mirrors, roster0, services] = await Promise.all([d.link.listConsoles(), d.link.mirrorState(), boss || admin ? d.link.roster() : null,
        boss ? d.link.services() : null]);
      // L1: quad oversight's DNC state counts its own quad's roster rows only.
      const roster = roster0 && !seesAll(actor) ? roster0.filter((r) => personVisible(actor, r, settings.ministryConfig.structure)) : roster0;
      const n = newest(consoles);
      const console = n
        ? { lastSeenAt: n.lastSeenAt, online: t - Date.parse(n.lastSeenAt) <= (2 * n.pollSeconds + 60) * 1000,
          inWindow: n.inWindow, pollSeconds: n.pollSeconds, capabilities: n.capabilities,
          consoles: consoles.filter((x) => t - Date.parse(x.lastSeenAt) <= CONSOLE_RECENT_MS).length,
          progress: Object.fromEntries(Object.keys(n.progress ?? {}).flatMap((k) => { const p = progressOf(n, k, t); return p ? [[k, p]] : []; })) }
        : { lastSeenAt: null, online: false, inWindow: false, pollSeconds: null, capabilities: null, consoles: 0, progress: {} };
      const m = Object.fromEntries(MIRROR_KINDS.map((k) => {
        const at = takenAt(mirrors, k);
        return [k, { takenAt: at, ageSeconds: at ? Math.round((t - Date.parse(at)) / 1000) : null }];
      })) as LinkStatus['mirrors'];
      return { console, mirrors: m, consoleLinkRev: n?.linkRev ?? null, appLinkRev: LINK_REV,
        ...(boss && roster ? { dncReady: dncFullyOn(m.roster.takenAt !== null, roster) } : {}),
        ...(admin && roster ? { matching: { none: roster.filter((r) => toMatch(r) && r.match === 'none').length,
          ambiguous: roster.filter((r) => toMatch(r) && r.match === 'ambiguous').length } } : {}),
        ...(admin ? { health: liveHealth(n), consoleVersion: n?.consoleVersion ?? null, staleLists: staleLists(mirrors, mods, n, new Date(t)) } : {}),
        ...(services ? { nextServiceAt: services.reduce<string | null>((a, s) => (Date.parse(s.startsAt) >= t && (!a || Date.parse(s.startsAt) < Date.parse(a)) ? s.startsAt : a), null) } : {}) };
    },

    async checkin(actor, serviceTimeId) {
      const c = context(actor, await gate(actor, ['checkin', 'lifegroupReport'])); // T10: the report form picks its service here
      const one = typeof serviceTimeId === 'string' && serviceTimeId !== '';
      // CI-7: the door login sees tonight's service only, so every other id (last week's, an unknown one) is the same 403.
      const doorLogin = isDoor(actor);
      const services = (await c.services()).filter((s) => !doorLogin || s.ymd === c.today);
      const svc = one ? services.find((s) => s.serviceTimeId === serviceTimeId) : undefined;
      if (one && !svc) throw doorLogin ? new ForbiddenError('Check-in is for tonight only.') : new BadRequestError('Pick a service from the list.');
      // APP-77: the service's own day narrows the outbox read to one day's rows (link_outbox_date_idx).
      const [roster, mirrors, rows, leaders] = await Promise.all([svc ? c.roster() : [], c.mirror(),
        svc ? d.link.listActions({ serviceTimeId, types: CHECK_TYPES, serviceDateFrom: svc.ymd, serviceDateTo: svc.ymd }) : [],
        svc ? c.leaders() : []]);
      const list = pickList(services, c.today);
      const out: CheckinView = { today: c.today,
        services: list.map((s) => ({ serviceTimeId: s.serviceTimeId, serviceId: s.serviceId, name: s.name, startsAt: s.startsAt, ymd: s.ymd,
          isDefault: defaultService(s.ymd, services, s.ymd === serviceDay(c.t, c.time.timeZone) ? c.t : undefined, c.time)?.serviceTimeId === s.serviceTimeId })),
        defaultServiceTimeId: defaultService(serviceDay(c.t, c.time.timeZone), services, c.t, c.time)?.serviceTimeId ?? null }; // D3: before 03:00, yesterday
      if (!svc) return out;
      const svcAt = takenAt(mirrors, 'services');
      const byPerson = new Map<string, OutboxRow[]>();
      for (const r of rows) if (r.personId) byPerson.set(r.personId, [...(byPerson.get(r.personId) ?? []), r]);
      const state = (personId: string) => {
        const pr = byPerson.get(personId) ?? [];
        const st = effectiveCheckState({ mirrorIn: svc.checkedIn.some((x) => x.personId === personId), mirrorTakenAt: svcAt, rows: pr });
        const top = pr[0] ?? null;
        return { checkedIn: st.in, action: top ? view(top) : null, mine: top?.createdBy === actor.id };
      };
      const listed: { first: string; last: string; grade: number | null; gender: 'male' | 'female' | null; leader: boolean; personId: string; noRoster?: true }[] = roster.filter((r) => r.active && (r.kind === 'student' || r.kind === 'leader'))
        .map((r) => ({ first: r.firstName, last: r.lastName, grade: r.grade, gender: r.gender, leader: r.kind === 'leader', personId: r.personId }));
      // T3: a checked-in person the roster does not list (not pushed yet, inactive, other) still shows, by the name the
      // console pushed with the check-in; a leader when the room's name says so. No name (an older console): not shown.
      const seen = new Set(listed.map((p) => p.personId));
      const byId = new Map(roster.map((r) => [r.personId, r]));
      const roomName = new Map(svc.rooms.map((r) => [r.id, r.name]));
      for (const x of svc.checkedIn) {
        if (seen.has(x.personId) || !`${x.firstName ?? ''}${x.lastName ?? ''}`.trim() || (doorLogin && byId.get(x.personId)?.kind === 'other')) continue; // CI-7: students only
        seen.add(x.personId);
        listed.push({ first: x.firstName ?? '', last: x.lastName ?? '', grade: byId.get(x.personId)?.grade ?? null, gender: byId.get(x.personId)?.gender ?? null,
          leader: /leader/i.test(roomName.get(x.roomId) ?? ''), personId: x.personId, noRoster: true });
      }
      // CI-7: the door login gets students only (a leader row, or a checked-in leader pushed by name alone, is left out)
      out.people = (doorLogin ? listed.filter((p) => !p.leader) : listed).sort((a, b) => compareNames(a.last, b.last) || compareNames(a.first, b.first))
        .map((p) => ({ personId: p.personId, name: `${p.first} ${p.last}`.trim(), grade: p.grade, gender: p.gender, leader: p.leader, ...(p.noRoster ? { noRoster: true as const } : {}), ...state(p.personId) }));
      const personOf = rosterPersonMatcher(roster, leaders);
      out.leaders = leaders.filter((l) => l.active).sort((a, b) => compareNames(a.fullName, b.fullName)).map((l) => {
        const personId = personOf(l);
        return { leaderId: l.id, name: l.fullName, personId,
          ...(personId ? (doorLogin ? { ...state(personId), action: null, mine: false } : state(personId)) : { checkedIn: false, action: null, mine: false }) }; // the door: name and in-or-not only
      });
      return out;
    },

    async listActions(actor, q) {
      const c = context(actor, await gate(actor, (q as { type?: unknown } | undefined)?.type === 'phoneEdit' && !isDoor(actor) ? 'phone' : 'any')); // L2 T19: own phone edits (createdBy below)
      const Q = z.object({ ids: z.union([z.string(), z.array(z.string())]).optional(), serviceDate: Ymd.optional(),
        type: z.enum(ACTION_TYPES).optional(), status: z.literal('unclear').optional() }); // CY-A1: the admin card's unclear rows, any date
      const f = Q.parse(q ?? {});
      const ids = f.ids === undefined ? undefined
        : z.array(Uuid).max(200).parse((Array.isArray(f.ids) ? f.ids : f.ids.split(',')).map((s) => s.trim()).filter(Boolean));
      if (!ids && !f.serviceDate && !f.type && !f.status) throw new BadRequestError('Give ids, or a serviceDate, type or status.');
      const rows = await d.link.listActions({ ids, serviceDateFrom: f.serviceDate, serviceDateTo: f.serviceDate,
        types: f.type ? [f.type] : undefined, statuses: f.status ? [f.status] : undefined, createdBy: c.admin ? undefined : actor.id,
        ...(!ids && !f.serviceDate ? { limit: TYPE_ONLY_MAX } : {}) }); // S-1: a type/status-only read is the newest 100
      const logins = new Map<string, string>();
      await Promise.all([...new Set(rows.map((r) => r.createdBy))].map(async (id) =>
        logins.set(id, (await d.users.findById(id))?.email ?? '')));
      // The admin checks an unclear row in Elvanto, so it needs the person; the console must not log names (B3 / T-7).
      const names = new Map<string, string | null>();
      if (c.admin) {
        // B17: and every first-timer, for the "waiting over 1 hour" list (the name is the payload's own).
        for (const r of rows) if (r.status === 'unclear' || r.type === 'firstTimerCheckIn') names.set(r.id, (await targetOf(c, r)).name);
      }
      const doorLogin = isDoor(actor); // CI-7: tonight's rows only, and no names of who did what
      // Rev 36: a refresh that lost its lease wrote nothing, so it never asks "It's in Elvanto?" (the ids read still shows it).
      return rows.filter((r) => r.type !== 'recheck' && !(f.status === 'unclear' && r.type === 'rosterRefresh') && (!doorLogin || r.serviceDate === c.today)).map((r) => ({ id: r.id, type: r.type, status: r.status, reason: r.reason, // L7: a re-check shows on its own row
        ...(c.admin ? { detail: r.detail, serviceDate: r.serviceDate } : {}), createdAt: r.createdAt, resultAt: r.resultAt,
        ...(doorLogin ? {} : { leaderName: r.leaderName, login: logins.get(r.createdBy) ?? '' }), hasNote: r.hasNote === true, ...(names.has(r.id) ? { name: names.get(r.id) } : {}),
        ...(r.status === 'sent' && r.detail === NOTE_FAILED_DETAIL ? { note: 'failed' as const } : {}),
        ...(c.admin && fixKeyOf(r) ? { fixKey: fixKeyOf(r)! } : {}) }));
    },

    async batch(actor, body, o) {
      // T10: each action item is checked against its own module; L2 T19: a batch of phone edits only needs no link module.
      const items0 = (body as { items?: unknown } | null)?.items;
      const phoneOnly = !isDoor(actor) && Array.isArray(items0) && items0.length > 0 && items0.every((x) => (x as { type?: unknown } | null)?.type === 'phoneEdit');
      const c = context(actor, await gate(actor, phoneOnly ? 'phone' : 'any'));
      const parsed = BatchBody.safeParse(body); // only a bad envelope fails the whole call
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Validation failed', 400, { details: parsed.error.errors });
      const b = parsed.data;
      const device = dev(b.device ?? undefined);
      const results: BatchItemResult[] = [];
      const logs: LinkLogRow[] = [];
      // B8 / T-39: tapAt = queuedAt + (serverNow - sentAt), never in the future; no queuedAt = now.
      const skew = b.sentAt ? c.t.getTime() - Date.parse(b.sentAt) : 0;
      const batchIds = new Set<string>();
      for (const x of b.items) {
        const o = (x && typeof x === 'object' ? x : {}) as { id?: unknown; newId?: unknown };
        for (const v of [o.id, o.newId]) if (typeof v === 'string') batchIds.add(v);
      }
      // A real per-phone id only (the SPA sends 'unknown' when it has none): that never exempts anything.
      const deviceId = device.id && device.id !== 'unknown' ? device.id : null;
      const tapOf = (queuedAt: string | undefined): Tap => ({ batchIds, deviceId, auto: o?.auto,
        at: new Date(queuedAt ? Math.min(c.t.getTime(), Date.parse(queuedAt) + skew) : c.t.getTime()) });
      for (const rawItem of b.items) {
        const pi = BatchItem.safeParse(rawItem);
        if (!pi.success) {
          const o = (rawItem && typeof rawItem === 'object' ? rawItem : {}) as { id?: unknown; kind?: unknown };
          const kind = (ITEM_KINDS as readonly unknown[]).includes(o.kind) ? o.kind as ItemKind : 'action';
          results.push(refused(typeof o.id === 'string' ? o.id : '', kind, new AppError('VALIDATION_ERROR', 'Validation failed', 400)));
          continue;
        }
        const it = pi.data;
        // CI-2: the door login's fence, before anything is read or written (an identity item carries leader ids).
        if (isDoor(c.actor) && (it.kind === 'identity' || (it.kind === 'action' && !DOOR_TYPES.includes(it.type)))) {
          results.push(refused(it.id, it.kind, new ForbiddenError('This login cannot do that.')));
          continue;
        }
        try {
          let out: { res: ItemResult; log: LinkLogRow | null };
          if (it.kind === 'action') {
            const { kind: _k, queuedAt, ...raw } = it;
            out = await doEnqueue(c, raw, device, tapOf(queuedAt));
          } else if (it.kind === 'cancel') out = await doCancel(c, it.id, it.leaderId ?? null, device);
          else if (it.kind === 'undo') out = await doUndo(c, it.id, it.leaderId ?? null, it.newId, device, tapOf(it.queuedAt));
          else {
            const atMs = Date.parse(it.at);
            const at = atMs <= c.t.getTime() && atMs >= c.t.getTime() - 3 * 86_400_000 ? new Date(atMs).toISOString() : c.t.toISOString();
            out = { res: { id: it.id, kind: 'identity', outcome: 'logged' },
              // The item id is the log id, so a retried identity item is written once (APP-71).
              log: await logRow(c, device, { id: it.id, at, event: 'identity', prevLeaderId: it.from, prevLeaderName: await leaderName(c, it.from),
                leaderId: it.to, leaderName: await leaderName(c, it.to), outcome: 'logged' }) };
          }
          results.push(out.res);
          if (out.log) logs.push(out.log);
        } catch (e) {
          if (e instanceof AppError) { results.push(refused(it.id, it.kind, e)); continue; }
          const er = e instanceof Error ? e : new Error(String(e));
          logger.error('batch item failed', { kind: it.kind, name: er.name, message: er.message, stack: er.stack }); // never the body
          if (isDbError(e)) {
            // A DB fault: keep the log rows so far, then fail the whole call so the phone retries it (ids make that
            // safe; done items come back `replay`).
            if (logs.length > 0) await d.link.addLog(logs).catch(() => {});
            throw new AppError('SERVICE_UNAVAILABLE', 'The service is temporarily unavailable. Please try again.', 503);
          }
          // Any other fault refuses this item alone (APP-7).
          const res = refused(it.id, it.kind, new AppError('INTERNAL', 'Something went wrong. Do it in Elvanto.', 500));
          await d.errorLog?.record({ category: 'server', code: 'INTERNAL', route: `POST /link/batch ${it.kind === 'action' ? it.type : it.kind}`,
            status: 500, role: c.actor.role });
          results.push(res);
          try {
            logs.push(await logRow(c, device, { event: it.kind === 'action' ? it.type : it.kind,
              outboxId: it.kind === 'identity' ? null : it.id, outcome: outcomeText(res) }));
          } catch { /* the log row is best effort */ }
        }
      }
      if (logs.length > 0) await d.link.addLog(logs);
      return { results };
    },

    async lifegroups(actor, q) {
      const c = context(actor, await gate(actor, ['lifegroupReport']));
      const lid = z.object({ leaderId: Uuid.optional() }).parse(q ?? {}).leaderId;
      const [groups, mirrors, sent, open, done] = await Promise.all([c.groups(), c.mirror(),
        d.link.listActions({ types: REPORT_TYPES, statuses: ['sent'] }),
        d.link.listActions({ types: ['submitReport', 'editReport'], statuses: OPEN }),
        d.link.listActions({ types: REPORT_TYPES, statuses: ['sent', 'refused', 'cancelled'], serviceDateFrom: addDays(c.today, -REPORT_SUBMIT_DAYS) })]); // T3: refusals show back as far as a submit can go
      const gAt = takenAt(mirrors, 'groups');
      // 2026-10-14: who sent each report from the app (the submit's "I am" leader), so same-day duplicates can be told apart.
      const byId = new Map(sent.filter((r) => r.type === 'submitReport' && r.reportId).map((r) => [r.reportId!, r]));
      const withBy = (x: LinkLastReport): LinkLastReport => ({ ...x, by: byId.get(x.reportId)?.leaderName ?? null, at: byId.get(x.reportId)?.createdAt ?? null });
      let myPid: string | null = null;
      if (lid) {
        const me = await scopedLeader(c, lid); // only a leader this login may act as (review 21 Nov)
        myPid = me ? rosterPersonMatcher(await c.roster(), await c.leaders())(me) : null;
      }
      // T8 + R2 (2026-10-17): grade 6..12, girls then boys, then Mon..Sun (no day last), then name; no grade last.
      // A Junior group sorts after grade 9, a Senior one after grade 12 (2026-10-24).
      const rank = (g: LinkGroupRow) => {
        // A Junior-only name after grade 9, a Senior-only one after 12; a name spanning both bands last (as no grade).
        const wd = meetsWeekday(g.meets || ''), qs = g.grade == null ? groupScopeOf(g.name).quads : [];
        const band = qs.length && qs.every((q) => q.endsWith('79')) ? 9.5 : qs.length && qs.every((q) => q.endsWith('1012')) ? 12.5 : 99;
        return [g.grade ?? band, g.gender === 'female' ? 0 : g.gender === 'male' ? 1 : 2, wd < 0 ? 7 : (wd + 6) % 7] as const;
      };
      const order = (a: LinkGroupRow, b: LinkGroupRow) => {
        const x = rank(a), y = rank(b);
        return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || a.name.localeCompare(b.name);
      };
      return { groups: groups.filter((g) => groupVisible(actor, g, c.structure, myPid)).sort(order).map((g) => {
        const [o, ...more] = open.filter((r) => (r.payload as { groupId?: string }).groupId === g.groupId);
        const last0 = lastReportOf(g, sent, gAt), last = last0 && withBy(last0);
        // The last report (an app overlay included) leads the history; an edit replaces its own entry.
        const history = [...(last ? [last] : []), ...g.history.filter((h) => h.reportId !== last?.reportId).map(withBy)]
          .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);
        // The app shows a report only on the week it is dated, so the open row and the refusal carry that date.
        const dated = (r: OutboxRow, v: ActionView): ActionView => ({ ...v, date: (r.payload as RP).date });
        const mine = done.filter((r) => (r.payload as { groupId?: string }).groupId === g.groupId);
        const refused = refusedLast(o, mine).lastRefused;
        return { groupId: g.groupId, name: g.name, grade: g.grade, gender: g.gender, meets: g.meets, members: g.members,
          thisWeek: g.thisWeek, lastReport: last, history, defaultDate: lastMeetingDate(g.meets, c.today), openAction: o ? dated(o, view(o)) : null,
          ...(more.length ? { openMore: more.map((r) => dated(r, view(r))) } : {}), // another week's open report
          ...(lid ? { mine: !!myPid && g.members.some((m) => m.leader && m.personId === myPid) } : {}),
          ...(refused ? { lastRefused: dated(mine[0]!, refused) } : {}) };
      }) };
    },

    async flows(actor) {
      const c = context(actor, await gate(actor, ['flows']));
      const [flows, roster, open, assigns, leaders, pushed, consoles, mirrors] = await Promise.all([c.flows(), c.roster(),
        d.link.listActions({ types: FLOW_ROW_TYPES, statuses: OPEN }), d.link.flowAssignments(), c.leaders(), d.link.flowSteps(), c.consoles(), c.mirror()]);
      // C15: the done read looks FLOW_KEEP_DAYS back (hold, Needs admin); lastRefused keeps its own FLOW_BACK_DAYS filter below.
      const done = await d.link.listActions({ types: FLOW_ROW_TYPES, statuses: ['sent', 'refused', 'cancelled'], serviceDateFrom: addDays(c.today, -FLOW_KEEP_DAYS) });
      const backFrom = addDays(c.today, -FLOW_BACK_DAYS);
      const isAdmin = isAdminRole(actor);
      const hide = await c.dncHide();
      const dncIds = await d.dnc?.ids?.(); // admin still sees a DNC row in place, flagged
      const flowsAt = takenAt(mirrors, 'flows');
      const byRow = new Map<string, OutboxRow[]>(); // every flow-row action of the window, per row
      for (const a of [...open, ...done]) { const k = (a.payload as { rowId?: string }).rowId; if (k) byRow.set(k, [...(byRow.get(k) ?? []), a]); }
      const settled = [...byRow.values()].some((v) => v.some((a) => a.status === 'refused' || a.status === 'cancelled'));
      const dismissed = settled ? await dismissals(c) : new Map<string, string>();
      // R1: admin/oversight keep a DO NOT CONTACT person's number (and see the banner); L1: quad oversight per row, its quad's only.
      const seesDnc = (f: LinkFlowRow) => { const r = f.personId ? byId.get(f.personId) : undefined;
        return canSeeDncPhones(actor, { grade: f.grade ?? r?.grade ?? null, gender: f.gender ?? r?.gender ?? null }, c.structure); };
      const hideUnmarked = c.settings.ministryConfig.hideUnmarkedPhones; // L2: the same phone gate as the Students list (phonesVisible)
      const now = clock();
      const people = peopleFlowOf(flows, now, c.time.timeZone, peoplePrefix(c.settings));
      const cRows = flows.some((f) => isConsentStep(f, people)) ? await c.consentRows() : []; // R4: one light read, only with a step 0
      const byId = new Map(roster.map((r) => [r.personId, r]));
      const assigned = new Map(assigns.map((x) => [`${x.flowId}:${x.personId}`, leaders.find((l) => l.id === x.leaderId)]));
      const personOf = rosterPersonMatcher(roster, leaders);
      // T20a: the same waiting rule as dnc.forActor. A new person (L5 record) inside the consent week reads waiting there; the
      // consent-step rule is worked out below from the row itself (no dnc needed).
      const waitingStudents = new Set<string>();
      if (d.dnc) for (const sid of new Set(flows.map((f) => (f.personId ? byId.get(f.personId)?.studentId : null)).filter((x): x is string => !!x))) {
        if ((await d.dnc.contact(sid, now.getTime())).state === 'waiting') waitingStudents.add(sid);
      }
      const holdOf = (rowId: string) => {
        const acts = byRow.get(rowId) ?? [], n = newestComplete(acts);
        return n ? flowHold(acts, dismissedAtOf(acts, n, dismissed), flowsAt) : null;
      };
      const rows = flows.filter((f) => flowRowVisible(actor, f, byId, c.structure, c.settings.ministryConfig.modules.flowHiddenStep) && !hide(f))
        .filter((f) => isAdmin || !holdOf(f.rowId)) // C10/C15: a quad login never gets an updating or with-admin row
        .sort((a, b) => a.flowName.localeCompare(b.flowName) || a.stepOrder - b.stepOrder)
        .map((f: LinkFlowRow): FlowView => {
          const o = open.find((r) => (r.payload as { rowId?: string }).rowId === f.rowId);
          const l = f.personId ? assigned.get(`${f.flowId}:${f.personId}`) : undefined; // a deleted leader reads as none
          // Ultra #2: a DNC roster row also hides the number when the flow row's own flag still reads ok (mirrors out of step / sticky).
          const consent = shownConsent(f, byId), dnc = flowRowDnc(f, byId, dncIds);
          const sid = f.personId ? byId.get(f.personId)?.studentId : null;
          const pending = isConsentStep(f, people) && consentPending({ personId: f.personId, consent, due: f.due, textedOn: f.textedOn }, cRows, now, c.time);
          return { rowId: f.rowId, flowId: f.flowId, stepId: f.stepId, flowName: f.flowName, stepName: f.stepName,
            stepOrder: f.stepOrder, personId: f.personId, name: f.name, due: f.due, assignedTo: f.assignedTo, openAction: o ? view(o) : null,
            grade: f.grade, gender: f.gender, mobile: phonesVisible(dnc ? 'dnc' : contactState({ flag: consent, nameDnc: false, notReceivedOn: (f.personId ? byId.get(f.personId)?.notReceivedOn : null) ?? null, pending, newWaiting: !!sid && waitingStudents.has(sid) }),
              seesDnc(f) ? 'keep' : 'scoped', hideUnmarked) ? f.mobile : null, mobileIsParent: f.mobileIsParent, serviceVisits: f.serviceVisits ?? null,
            assignedLeaderId: l?.id ?? null, assignedLeaderName: l?.fullName ?? null, ...currentFields(currentOf(f, l, leaders), personOf),
            consent, dnc, consentStep: isConsentStep(f, people), ...consentWait(f, consent, cRows, now, people, c.time),
            ...(isAdmin && isConsentStep(f, people) ? { textedOn: f.textedOn ?? null } : {}),
            ...refusedLast(o, (byRow.get(f.rowId) ?? []).filter((r) => r.status !== 'pending' && r.status !== 'claimed' && r.status !== 'unclear' && r.serviceDate >= backFrom)),
            ...(isAdmin ? { hold: holdOf(f.rowId) } : {}) };
        });
      // T12: the pushed list (empty steps included); an older console sends none, so the rows' steps. Admin: every step (the picker).
      // r30 (rev 21): a known offered (non-empty) goes to admin/oversight only, for the picker; a leader's assignTo is server-set.
      const steps = new Map((pushed ?? flows.filter((f) => !hide(f))).map((f) => { const o = (f as LinkFlowStep).offered, ad = (f as LinkFlowStep).admins; return [f.stepId, { flowId: f.flowId, flowName: f.flowName,
        stepId: f.stepId, stepName: f.stepName, stepOrder: f.stepOrder, ...(o?.length && isAdminRole(actor) ? { offered: o } : {}),
        ...(ad?.length && isAdminRole(actor) ? { admins: ad } : {}) }]; })); // rev 22: admins, the same way
      const hidden = c.settings.ministryConfig.modules.flowHiddenStep;
      // S5: the console is reading the flows now (progress posted after the last flows push landed)
      const progress = progressOf(newest(consoles), 'flows', clock().getTime(), mirrors.find((m) => m.kind === 'flows')?.appliedAt ?? null);
      // 2026-10-24 (replaces r21 assignees): the Assigned to picker's leaders, for whoever may change it (canAssignFlow).
      const pick = (): FlowLeader[] => leaders.filter((l) => l.active && leaderInScope(actor, l, c.structure)).sort((a, b) => a.fullName.localeCompare(b.fullName))
        .map((l) => ({ id: l.id, name: l.fullName, personId: personOf(l), gender: l.gender, grades: [...l.grades] }));
      return { rows, ...(canAssignFlow(actor, c.settings.ministryConfig.modules) ? { leaders: pick() } : {}), steps: [...steps.values()].filter((s) => !stepHidden(actor, s, hidden)) // T11: admin/oversight see every step
        .sort((a, b) => a.flowName.localeCompare(b.flowName) || a.stepOrder - b.stepOrder), progress,
        ...(isAdmin ? { needsAdmin: await needsAdmin(c, flows, byRow, dismissed, byId, (f) => flowRowDnc(f, byId, dncIds)) } : {}) };
    },

    /**
     * T5/T6: one group's members for the collapsed list. A member opens the app profile only when matched to a student
     * this login may see (canAccessStudent); anyone else is name + roster grade. Never a phone. `?leaderId=` = "I am".
     */
    async consentLookup(actor, q) {
      const settings = await d.settings.getSettings();
      consentsGate(actor, settings);
      const { id } = z.object({ id: Uuid }).parse(q ?? {});
      const row = await d.link.getAction(id);
      if (!row || row.type !== 'consentLookup') throw new NotFoundError('That lookup is not known.');
      const p = row.payload as { kind: ConsentLookupKind; page: number };
      const base = { id, kind: p.kind, page: p.page, pageSize: 25, total: null, takenAt: null, rows: [] as unknown[] };
      if (row.status === 'pending') return { ...base, status: 'waiting', reason: row.reason ?? null }; // a retry carries why (resilience M5)
      if (row.status === 'claimed') return { ...base, status: 'working', reason: null,
        progress: progressOf(newest(await d.link.listConsoles()), `lookup:${id}`, clock().getTime()) };
      if (row.status !== 'sent') return { ...base, status: 'failed', reason: row.reason ?? row.status };
      const got = await d.link.consentLookup(id);
      if (!got) return { ...base, status: 'failed', reason: 'expired' };
      if (got.unreadable) return { ...base, status: 'failed', reason: 'unreadable' }; // never an empty 'all clear' (resilience M3)
      const ready = { id, kind: got.kind, status: 'ready' as const, reason: null, page: got.page, pageSize: got.pageSize, total: got.total, takenAt: got.takenAt, rows: got.rows };
      return got.kind === 'other' ? { ...ready, rows: await otherWait(context(actor, settings), got.rows as { rowId: string }[]) }
        : got.kind === 'unlinked' ? { ...ready, rows: await overlayFormDeclines(d.link, got.rows as { subId?: string }[]) } : ready; // B5
    },

    async consentSnapshot(actor) {
      const settings = await d.settings.getSettings();
      consentsGate(actor, settings);
      const [snaps, meta, consoles] = await Promise.all([d.link.consentSnapshots(), d.link.consentSnapshotMeta(), d.link.listConsoles()]);
      const kinds = {} as Record<ConsentLookupKind, { total: number | null; takenAt: string; rows: unknown[] } | null>;
      for (const k of CONSENT_LOOKUP_KINDS) {
        const s = snaps.find((x) => x.kind === k);
        kinds[k] = !s || s.unreadable ? null // never an empty "all clear" (resilience M3)
          : { total: s.total, takenAt: s.takenAt, rows: k === 'other' ? await otherWait(context(actor, settings), s.rows as { rowId: string }[])
            : k === 'unlinked' ? await overlayFormDeclines(d.link, s.rows as { subId?: string }[]) : s.rows }; // B5
      }
      return { live: (newest(consoles)?.linkRev ?? 0) >= 19, askedAt: meta.askedAt, kinds };
    },
    async consentSnapshotRefresh(actor) {
      consentsGate(actor, await d.settings.getSettings());
      return { asked: await d.link.askConsentSnapshot() };
    },

    async groupMembers(actor, groupId, q) {
      const c = context(actor, await gate(actor, ['lifegroupReport']));
      const f = z.object({ leaderId: Uuid.optional() }).parse(q ?? {});
      const g = (await c.groups()).find((x) => x.groupId === groupId);
      if (!g) throw new NotFoundError('This group is not in the list. Reload.');
      if (!groupVisible(actor, g, c.structure) && !(await leadsGroup(c, g, f.leaderId ?? null))) throw new ForbiddenError('This group is not one of yours.');
      const [roster, rows, mirrors, students, me] = await Promise.all([c.roster(), memberRows(g.groupId), c.mirror(),
        d.students.findAll(), resolveLeader(c, f.leaderId, false)]);
      const byPerson = new Map(roster.map((r) => [r.personId, r]));
      const byStudent = new Map(students.map((s) => [s.id, s]));
      const members = effectiveMembers(g.members, rows, takenAt(mirrors, 'groups'), nameOfPerson(roster)).map((m): MemberView => {
        const r = byPerson.get(m.personId);
        const s = r?.studentId ? byStudent.get(r.studentId) : undefined;
        return { personId: m.personId, name: m.name, leader: m.leader, grade: r?.grade ?? null,
          studentId: s && canAccessStudent(actor, s.grade, s.gender, c.structure) ? s.id : null };
      });
      const from = c.t.getTime() - LINK_CUTOFF_DAYS * 86_400_000;
      const changes = rows.filter((r) => r.status !== 'cancelled' && Date.parse(r.createdAt) >= from).map((r): MemberChange => {
        const pid = (r.payload as { personId?: string }).personId ?? null;
        const x = pid ? byPerson.get(pid) : undefined;
        return { id: r.id, type: r.type, personId: pid, name: x ? fullName(x) : null, status: r.status, reason: r.reason,
          createdAt: r.createdAt, resultAt: r.resultAt };
      });
      return { groupId: g.groupId, canEdit: canEditGroupMembers(actor, await leadsGroup(c, g, me.id), groupVisible(actor, g, c.structure)), members, changes };
    },

    async youth(actor, q) {
      // L6: ?scope=consents = the Consents screen's person search (intake gate: admin + module), not the lifegroup one.
      let c;
      if ((q as { scope?: string } | undefined)?.scope === 'consents') { const s = await d.settings.getSettings(); consentsGate(actor, s); c = context(actor, s); }
      else c = context(actor, await gate(actor, ['lifegroupReport']));
      const rows = (await c.roster()).filter((r) => r.active && r.kind !== 'other' && personVisible(actor, r, c.structure))
        .sort((a, b) => compareNames(a.lastName, b.lastName) || compareNames(a.firstName, b.firstName))
        .map((r) => ({ personId: r.personId, name: fullName(r), grade: r.grade, gender: r.gender }));
      return { rows };
    },

    /** T6: give a flow person to a leader in YS (the instant view). 2026-10-24 (Q4): admin/oversight only, and quad logins in End of night (canAssignFlow). Rev 22: the phone also
     *  queues reassignStep for a leader Elvanto lists for the step, which changes Elvanto's assignee; this stays YS-only. */
    async assignFlow(actor, body) {
      const c = context(actor, await gate(actor, ['flows']));
      if (!canAssignFlow(actor, c.settings.ministryConfig.modules)) throw new ForbiddenError('Only the admin or an oversight login can reassign.');
      const parsed = z.object({ flowId: Uuid, personId: Uuid, leaderId: Uuid.nullable() }).safeParse(body ?? {});
      if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Validation failed', 400);
      const b = parsed.data;
      const [flows, roster] = await Promise.all([c.flows(), c.roster()]);
      const hide = await c.dncHide();
      const rows = flows.filter((f) => f.flowId === b.flowId && f.personId === b.personId && !hide(f)); // C18: a DNC row answers like an unknown one
      if (!rows.length) throw new BadRequestError('This person is not in this flow any more. Reload.');
      const byId = new Map(roster.map((r) => [r.personId, r]));
      if (!rows.some((f) => flowRowVisible(actor, f, byId, c.structure, c.settings.ministryConfig.modules.flowHiddenStep))) {
        throw new ForbiddenError('This person is not one of yours.');
      }
      // 2026-10-24: only a leader who fits the person (leaderFitsPerson), or the one who has them now.
      if (b.leaderId !== null) {
        const [leaders, assigns] = await Promise.all([c.leaders(), c.flowAssignments()]);
        const a0 = assigns.find((x) => x.flowId === b.flowId && x.personId === b.personId);
        const assigned = a0 ? leaders.find((l) => l.id === a0.leaderId) : undefined;
        const l = leaders.find((x) => x.id === b.leaderId && x.active);
        if (!l || !rows.some((f) => fitsRow(l, f, byId) || currentOf(f, assigned, leaders)?.id === l.id)) {
          throw new BadRequestError('Pick a leader from the list.');
        }
        if (!leaderInScope(actor, l, c.structure)) throw new ForbiddenError('Pick a leader from your group.'); // L1 (G1-20)
      }
      await d.link.setFlowAssign({ ...b, assignedBy: await c.login() });
      await d.newPeople?.settlePicks?.(); // End of night: a hand change closes the Friday pick at once, before a push can miss the person (never throws)
      return { ok: true };
    },

    /** C11: Dismiss one Needs admin item: a 'resolve' log row (outcome dismissed) is the "handled" mark, and the kept note goes. */
    async dismissFlow(actor, body) {
      const c = context(actor, await gate(actor, ['flows']));
      if (!isAdminRole(actor)) throw new ForbiddenError('Only the admin or an oversight login can do this.');
      const b = z.object({ id: Uuid }).safeParse(body ?? {});
      if (!b.success) throw new AppError('VALIDATION_ERROR', 'Validation failed', 400);
      const row = await d.link.getAction(b.data.id);
      const rowId = row && FLOW_ROW_TYPES.includes(row.type) ? (row.payload as { rowId?: string }).rowId : undefined;
      if (!row || !rowId) throw new NotFoundError('This action is not on the server.');
      const [flows, roster, acts, dismissed] = await Promise.all([c.flows(), c.roster(), d.link.listActions({ types: FLOW_ROW_TYPES, serviceDateFrom: addDays(c.today, -FLOW_KEEP_DAYS) }), dismissals(c)]);
      const f = flows.find((y) => y.rowId === rowId), byId = new Map(roster.map((r) => [r.personId, r]));
      const dnc = !!f && flowRowDnc(f, byId, await d.dnc?.ids?.());
      if (actor.role !== 'admin' && (dnc || (row.status === 'cancelled' && row.detail === DNC_CANCEL))) throw new NotFoundError('This action is not on the server.'); // like an unknown id
      const r = f?.personId ? byId.get(f.personId) : undefined;
      if (!seesAll(actor) && !(r && personVisible(actor, r, c.structure))) throw new ForbiddenError('This person is not one of yours.');
      if (dismissed.has(row.id)) return { ok: true };
      if (needsAdminOf(acts.filter((a) => (a.payload as { rowId?: string }).rowId === rowId), dismissed)?.n.id !== row.id) throw new ConflictError('This is already handled.');
      await d.link.addLog([await logRow(c, { id: null, label: null }, { event: 'resolve', targetKind: 'flowRow', targetId: rowId,
        targetName: f?.name ?? null, outboxId: row.id, outcome: 'dismissed' })]);
      await d.link.takeNote(row.id);
      return { ok: true };
    },

    async tonight(actor) {
      if (!can(actor, 'link:admin') && actor.role !== 'oversight') throw new ForbiddenError('Only the admin and oversight can see Tonight.');
      const c = context(actor, await gate(actor, 'any'));
      const all = seesAll(actor);
      const hide = await c.dncHide();
      // A quad oversight keeps a row only when its target (roster person, group, flow row) is in its quad.
      const inScope = async (r: OutboxRow): Promise<boolean> => {
        // C18: a flow row of a DO NOT CONTACT person is admin's alone, so oversight neither counts nor names it.
        if ((TONIGHT_TYPES.flows as readonly ActionType[]).includes(r.type)) {
          const rid = (r.payload as { rowId?: string; personId?: string });
          const f = (await c.flows()).find((y) => y.rowId === rid.rowId);
          if (f ? hide(f) : actor.role !== 'admin' && await rowGoneDnc(c, rid.personId)) return false; // a row that left the mirror: test the person
        }
        if (all) return true;
        const p = r.payload as { personId?: string; groupId?: string; rowId?: string };
        if (r.type === 'firstTimerCheckIn') return false; // no grade yet: admin and all-quad oversight only
        if (r.type === 'submitReport' || r.type === 'editReport') {
          const g = (await c.groups()).find((y) => y.groupId === p.groupId);
          if (!g) return false;
          return g.grade != null && g.gender ? canAccessStudent(actor, g.grade, g.gender, c.structure) : lifegroupNameVisible(actor, g.name, c.structure);
        }
        const x = r.type === 'checkIn' || r.type === 'checkOut' ? (await c.roster()).find((y) => y.personId === p.personId)
          : (await c.flows()).find((y) => y.rowId === p.rowId);
        return !!x && x.gender != null && canAccessStudent(actor, x.grade, x.gender, c.structure);
      };
      const group = async (types: readonly ActionType[]): Promise<TonightGroup> => {
        const rows0 = (await d.link.listActions({ serviceDateFrom: c.today, serviceDateTo: c.today, types: [...types] }))
          .filter((r) => r.status !== 'cancelled');
        const rows: OutboxRow[] = [];
        for (const r of rows0) if (await inScope(r)) rows.push(r);
        const late = c.t.getTime() - TONIGHT_WAIT_MS;
        const bad = rows.filter((r) => r.status === 'refused' || r.status === 'unclear'
          || ((r.status === 'pending' || r.status === 'claimed') && Date.parse(r.createdAt) < late));
        const problems: TonightRow[] = [];
        for (const r of bad.slice(0, L6_CAP)) problems.push({ id: r.id, type: r.type, status: r.status, name: (await targetOf(c, r)).name,
          reason: r.reason, createdAt: r.createdAt });
        const waiting = rows.filter((r) => r.status === 'pending' || r.status === 'claimed').length;
        return { n: rows.length, waiting, problems, more: Math.max(0, bad.length - L6_CAP) };
      };
      const [checkins, reports, flows] = await Promise.all([group(TONIGHT_TYPES.checkins), group(TONIGHT_TYPES.reports), group(TONIGHT_TYPES.flows)]);
      return { checkins, reports, flows };
    },

    async leadersMissing(actor) {
      await gate(actor, 'admin');
      const [roster, leaders] = await Promise.all([d.link.roster(), d.leaders.findAll()]);
      // By folded name against every YS leader, active or not (an inactive one is not "missing", it is archived).
      const have = new Set(leaders.map((l) => matchFold(l.fullName)));
      const all = roster.filter((r) => r.active && r.kind === 'leader' && !have.has(matchFold(`${r.firstName} ${r.lastName}`.trim())))
        .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
      const hidden = new Set(await d.link.declinedLeaders()); // T13: Decline = hidden for good, kept server-side
      const miss = all.filter((r) => !hidden.has(r.personId));
      const [flows, groups, services] = await Promise.all([d.link.flows(), d.link.groups(), d.link.services()]);
      const inFlow = new Set(flows.map((f) => f.personId));
      const grp = new Map<string, 'leader' | 'member'>();
      for (const g of groups) for (const m of g.members) if (m.leader || !grp.has(m.personId)) grp.set(m.personId, m.leader ? 'leader' : 'member');
      const lastIn = new Map<string, string>();
      for (const sv of services) for (const c of sv.checkedIn) if (sv.ymd > (lastIn.get(c.personId) ?? '')) lastIn.set(c.personId, sv.ymd);
      const row = (r: (typeof all)[number]): MissingLeader => ({ personId: r.personId, firstName: r.firstName, lastName: r.lastName, gender: r.gender, grade: r.grade,
        seen: { noGrade: r.grade == null, flow: inFlow.has(r.personId), group: grp.get(r.personId) ?? null, checkin: lastIn.get(r.personId) ?? null, category: r.category ?? null } });
      return { rows: miss.slice(0, L6_CAP).map(row), more: Math.max(0, miss.length - L6_CAP),
        declined: all.filter((r) => hidden.has(r.personId)).slice(0, L6_CAP).map(row) };
    },

    async declineLeader(actor, personId, body) {
      await gate(actor, 'admin');
      const p = z.object({ declined: z.boolean() }).safeParse(body);
      if (!p.success) throw new BadRequestError('Check the request');
      if (!(await d.link.roster()).some((r) => r.personId === personId && r.kind === 'leader')) throw new NotFoundError();
      await d.link.setLeaderDeclined(personId, p.data.declined, actor.id);
      return { personId, declined: p.data.declined };
    },

    async rosterForMatching(actor, q) {
      const st = (await gate(actor, 'admin')).ministryConfig.structure;
      const f = z.object({ match: z.enum(MATCHES).optional() }).parse(q ?? {});
      const [rows, toLink] = await Promise.all([matchRows(st, f.match), proposals()]);
      return { rows: rows.map((x) => x.row), toLink };
    },

    /** L3 r3 (operator 2026-10-21): a YS student for each Unmatched row with nothing to pair with (no candidate, no
     *  same-name YS student, a name Elvanto has once), made by the student create service and linked as a manual Match.
     *  Idempotent: a linked row is no longer `none`. Per row, so one bad row never blocks the rest.
   *  F1 (2026-10-22): two admins at once: the create claim (link_created_students, keyed on the person id) lets one make it;
   *  the other is skipped as notUnmatched (it is linked a moment later). */
    async createStudents(actor, body) {
      const st = (await gate(actor, 'admin')).ministryConfig.structure;
      // L3 r4: at most 25 ids a call (the SPA sends 10), so a call ends well inside the 20 s route limit.
      const b = z.object({ personIds: z.array(Uuid).min(1).max(25) }).parse(body ?? {});
      const ids = [...new Set(b.personIds)];
      const students = makeStudentService(d.students, d.settings);
      const skipped: Record<string, number> = {};
      const skips: { personId: string; why: string }[] = [];
      const skip = (k: string, id: string) => { skipped[k] = (skipped[k] ?? 0) + 1; skips.push({ personId: id, why: k }); };
      let created = 0;
      for (const id of ids) {
        // Re-read right before each create: a row another call (or this one) has just linked is no longer eligible.
        const x = (await matchRows(st)).find((m) => m.r.personId === id);
        const block = x ? x.block : 'notUnmatched';
        if (block || !x) { skip(block ?? 'notUnmatched', id); continue; }
        if (!(await d.link.claimCreate(id))) { skip('notUnmatched', id); continue; } // F1: another create has it
        let s;
        try {
          s = await students.create(actor, { firstName: x.r.firstName, lastName: x.r.lastName, gender: x.r.gender as 'male' | 'female',
            grade: x.r.grade, dataSource: 'Elvanto link' }); // never a birthday: the roster has none
        } catch (e) { await d.link.settleCreate(id, null); if (isDbError(e)) throw e; skip('badData', id); continue; }
        await d.link.settleCreate(id, s.id);
        await d.link.setMatches([{ personId: id, studentId: s.id, match: 'manual' }]); // the same record a manual Match writes
        created++;
      }
      if (created) await d.newPeople?.rematch();
      return { created, skipped, skips };
    },

    async setMatch(actor, personId, body) {
      await gate(actor, 'admin');
      const b = z.object({ studentId: Uuid.nullable(), ignore: z.literal(true).optional(), proposed: z.literal(true).optional() }).parse(body ?? {});
      if (b.ignore && b.studentId) throw new BadRequestError('Ignore or match, not both.'); // L2 fix guard-bypass
      const target = b.ignore ? null : b.studentId;
      // Link all: the pair must still be on offer (a DO NOT CONTACT row or another link may have arrived since the list was read).
      if (b.proposed && !(await proposals()).some((p) => p.personId === personId && p.studentId === target)) throw new ConflictError('This changed since the list was read. Check it again.');
      const roster = await d.link.roster();
      if (!roster.some((r) => r.personId === personId)) throw new NotFoundError('This person is not in the roster.');
      let change: { personId: string; studentId: string | null; match: Match };
      const release: { personId: string; studentId: null; match: Match }[] = [];
      // L2 fix L2D-1/L2D-2 (IA-77 refuse, IA-73): a DNC row never lets go of its student here (ignore, release or move). An
      // ignored or released row lets a same-name profile auto-match, and a differing-name match has no name key, so either
      // would lift the flag silently. The way out: match the student to a profile with the flag set, or lift it in Elvanto.
      const self = roster.find((r) => r.personId === personId)!;
      if (self.studentId && isDnc(self.consent) && self.studentId !== target) {
        throw new ConflictError('This student is Do Not Contact through this Elvanto profile. Match the student to a profile with the flag set, or clear the flag in Elvanto, first.');
      }
      // L2 fix (residual): an unmatched DNC row holds its namesake students by name (autoMatch's key; findAll skips graduated, as autoMatch does). An
      // ignore, or a match to another student, would let a same-name profile take one and drop the flag silently. Refuse both.
      if (isDnc(self.consent) && !self.studentId && (b.ignore || target)) {
        const k = dncKey(self.firstName, self.lastName);
        const names = (await d.students.findAll()).filter((s) => dncKey(s.firstName, s.lastName) === k);
        if (names.length && !names.some((s) => s.id === target)) {
          throw new ConflictError('A student with this name is Do Not Contact through this Elvanto profile. Match the student to it, or clear the flag in Elvanto, first.');
        }
      }
      if (b.ignore) change = { personId, studentId: null, match: 'ignored' };
      else if (b.studentId) {
        if (!(await d.students.findById(b.studentId))) throw new NotFoundError('No such student.');
        const holder = roster.find((r) => r.personId !== personId && r.studentId === b.studentId);
        if (holder?.active) throw new ConflictError('This student is already matched to someone else.');
        // L2 T22 (IA-73, F-15): an inactive DNC holder hands the student only to a DNC profile, so a match never drops the flag.
        if (holder && isDnc(holder.consent) && !isDnc(self.consent)) {
          throw new ConflictError('This student was Do Not Contact on an older Elvanto profile. Set the flag on the new profile first.');
        }
        // An inactive holder (a merged or removed Elvanto profile) is released first (APP-11 B).
        if (holder) release.push({ personId: holder.personId, studentId: null, match: 'none' });
        change = { personId, studentId: b.studentId, match: 'manual' };
      } else change = { personId, studentId: null, match: 'none' };
      await d.link.setMatches([...release, change]);
      if (change.studentId) { // r25: Elvanto's grade wins; then (operator 2026-10-14) its gender when name + grade agree
        const s = await d.students.findById(change.studentId);
        if (s) await saveRosterFixes(d.students, roster, [s], [change]);
        await d.newPeople?.rematch();
      }
      return change;
    },

    /** CY-A1: an unclear row (lease-lost, or a write the console could not confirm) blocks its dedupe key until resolved.
     *  The console resolves only keys in its own sent-log; this is the admin's way out. landed -> sent; not landed ->
     *  refused 'not-landed' (both final, so the key is free again). Same applyOutcome transition as the console's. */
    async resolveUnclear(actor, id, body) {
      const c = context(actor, await gate(actor, 'admin'));
      const b = z.object({ landed: z.boolean() }).safeParse(body ?? {});
      if (!b.success) throw new BadRequestError('Say whether it landed in Elvanto.');
      const row = Uuid.safeParse(id).success ? await d.link.getAction(id) : null;
      if (!row) throw new NotFoundError('This action is not on the server.');
      if (row.status !== 'unclear') throw new ConflictError('This is no longer waiting for a check.');
      // Rev 27 (2b): tell the console's own sent-log too, so its hold clears and the day re-pushes. The key and the push come from THIS row,
      // never from the request. Only a console that lists unclearMark; a row with no key (a lease-lost one) is marked by its ref, rev 38 on.
      const r = await settleUnclear(c, row, b.data.landed);
      if (!r) throw new ConflictError('This is no longer waiting for a check.'); // a 409 leaves no stray mark
      const marked = r.marked;
      const status = b.data.landed ? 'sent' as const : 'refused' as const;
      await d.link.addLog([await logRow(c, { id: null, label: null }, { event: 'resolve', targetKind: 'action', targetId: id,
        targetName: null, outboxId: id, outcome: b.data.landed ? 'sent' : 'refused:not-landed' })]);
      return { ok: true, status, ...(marked ? { marked: true as const } : {}) };
    },

    async setProfile(actor, body) {
      // Not gate(): with the link off the YS student still saves.
      const settings = await d.settings.getSettings();
      if (!can(actor, 'link:admin')) throw new ForbiddenError('Only the admin can do this.');
      const parsed = z.object({ studentId: z.string().min(1).max(100).optional(), personId: Uuid.optional(),
        field: z.enum(['grade', 'gender']), value: z.string(), seen: z.string().min(1).max(40).nullable().optional() }).strict().safeParse(body);
      const b = parsed.success ? parsed.data : null;
      if (!b || !b.studentId === !b.personId || !(b.field === 'grade' ? /^([6-9]|1[0-2])$/ : /^(male|female)$/).test(b.value)) throw new BadRequestError('Choose a grade or a gender.');
      const roster = await d.link.roster();
      const person = b.personId ? roster.find((r) => r.personId === b.personId) : roster.find((r) => r.active && r.studentId === b.studentId);
      if (b.personId && !person) throw new BadRequestError('That person is not on the Elvanto list.');
      const studentId = b.studentId ?? (person && (person.match === 'auto' || person.match === 'manual') ? person.studentId : null);
      if (b.field === 'grade') assertGradesInRange(settings.ministryConfig.structure, [Number(b.value)]);
      const m = settings.ministryConfig.modules, c = context(actor, settings);
      const con = person ? newest(await c.consoles()) : null;
      const no = !person ? 'notLinked' as const : m.liveLink === false || LINK_FEATURES.every((f) => m[f] === 'off') ? 'off' as const
        : !takesRev36(con, 'profileSet') ? 'needsUpdate' as const : null;
      if (!studentId && no) {
        throw new ConflictError(no === 'off' ? 'The Elvanto link is off, so nothing was saved.' : 'The church PC needs an update, so nothing was saved.');
      }
      const payload = no || !person ? null : { personId: person.personId, field: b.field, value: b.value, seen: b.seen ?? null };
      const key = payload ? dedupeKey('profileSet', payload) : null;
      const open = key ? (await d.link.listActions({ types: ['profileSet'], statuses: OPEN })).filter((r) => r.dedupeKey === key) : [];
      // Before anything is saved: never report a row already on its way as this value being saved.
      if (open.some((r) => r.status === 'claimed')) throw new ConflictError('Still sending the last change.');
      if (studentId) {
        await makeStudentService(d.students, d.settings).update(actor, studentId, b.field === 'grade' ? { grade: Number(b.value) } : { gender: b.value as 'male' | 'female' });
      }
      if (!payload) return { ys: !!studentId, elvanto: no! };
      for (const u of open.filter((r) => r.status === 'unclear')) await settleUnclear(c, u, false);
      const id = randomUUID();
      await d.link.insertAction({ id, type: 'profileSet', payload, note: null, dedupeKey: key!, serviceDate: c.today,
        studentId: studentId ?? null, personId: payload.personId, createdBy: actor.id, leaderId: null, leaderName: actor.displayName,
        supersede: { type: 'profileSet', dedupeKey: key! } }).catch((e: unknown) => { // the waiting one was claimed since the check above
        throw e instanceof LinkOpenDuplicate ? new ConflictError(`${studentId ? 'Saved in YS. ' : ''}Not sent to Elvanto: it is still getting the last change. Choose again soon.`) : e;
      });
      return { ys: !!studentId, elvanto: 'queued', id };
    },

    async refreshRoster(actor, body) {
      const c = context(actor, await gate(actor, 'admin'));
      const b = z.object({ personIds: z.array(Uuid).min(1).max(25) }).strict().safeParse(body);
      if (!b.success) throw new BadRequestError('Choose 1 to 25 people.');
      const known = new Set((await c.roster()).map((r) => r.personId));
      if (!b.data.personIds.every((id) => known.has(id))) throw new BadRequestError('Someone there is not on the Elvanto list.');
      const con = newest(await c.consoles());
      if (!takesRev36(con, 'rosterRefresh')) throw new LinkUnavailable();
      // Repeated taps never pile up on the church PC: the same people still waiting are that request, and 100 people at most are open.
      const idsOf = (r: OutboxRow) => (r.payload as { personIds: string[] }).personIds, setOf = (ids: string[]) => [...new Set(ids)].sort().join();
      const open = await d.link.listActions({ types: ['rosterRefresh'], statuses: ['pending', 'claimed'] });
      const same = open.find((r) => r.status === 'pending' && setOf(idsOf(r)) === setOf(b.data.personIds));
      if (same) return { id: same.id };
      if (open.reduce((n, r) => n + idsOf(r).length, b.data.personIds.length) > 100) throw new ConflictError('The church PC still has earlier refreshes to do. Try again soon.');
      const id = randomUUID(), payload = { ref: id, personIds: b.data.personIds };
      await d.link.insertAction({ id, type: 'rosterRefresh', payload, note: null, dedupeKey: dedupeKey('rosterRefresh', payload),
        serviceDate: c.today, studentId: null, personId: null, createdBy: actor.id, leaderId: null, leaderName: actor.displayName });
      return { id };
    },

    /** L7 (rev 15): Check again. The row must be unclear and of a type the console can re-check; the newest console must list
     *  recheck (an older one never gets one). The recheck row carries the row's own type, payload and sent-log key, and the
     *  claim hands it the row's own note (repository claim), so the console compares what it first sent. Read only. */
    async recheckUnclear(actor, id) {
      const c = context(actor, await gate(actor, 'admin'));
      const row = Uuid.safeParse(id).success ? await d.link.getAction(id) : null;
      if (!row || row.type === 'recheck') throw new NotFoundError('This action is not on the server.');
      if (row.status !== 'unclear') throw new ConflictError('This is no longer waiting for a check.');
      if (!(RECHECK_TYPES as readonly string[]).includes(row.type)) throw new BadRequestError("The console can't check this kind of save. Check it in Elvanto.");
      const con = newest(await c.consoles());
      if (!con || (con.capabilities.recheck ?? 'off') === 'off') throw new LinkUnavailable();
      return { id: await queueRecheck(d.link, row, await d.link.listActions({ types: ['recheck'], statuses: ['pending', 'claimed', 'unclear'] }), c.actor.id) };
    },

    async recheckState(actor, id) {
      await gate(actor, 'admin');
      const r = Uuid.safeParse(id).success ? await d.link.getAction(id) : null;
      if (!r || r.type !== 'recheck') throw new NotFoundError('That check is not known.');
      const ref = String((r.payload as { ref?: unknown }).ref);
      const out = (state: RecheckView['state'], text: string): RecheckView => ({ id: r.id, ref, state, text });
      if (r.status === 'sent') return out('saved', RECHECK_TEXT.saved);
      if (r.status === 'refused' && r.reason === 'not-landed') {
        const t = (r.payload as { type?: unknown }).type, refRow = t === 'checkIn' || t === 'firstTimerCheckIn' || t === 'removeFromFlowStep' ? await d.link.getAction(ref) : null;
        if (t === 'removeFromFlowStep' && refRow?.status === 'sent') return out('saved', RECHECK_TEXT.noteLost);
        // M1 (operator ruling 2026-10-24): "in no room" is Saved only with YS evidence (a later check-out, the mirror saw them in).
        return refRow && await checkInEvidence(d.link, refRow) ? out('saved', RECHECK_TEXT.noRoom) : out('not-saved', RECHECK_TEXT['not-saved']);
      }
      if (r.status === 'refused' || r.status === 'cancelled' || r.status === 'unclear') {
        return out('unclear', RECHECK_TEXT.unclear(r.detail || "The console couldn't tell."));
      }
      // The console put it back for 10 min (a service is on): say so, rather than spin. The row stays queued and answers by itself.
      if (r.status === 'pending' && r.retryAt && Date.parse(r.retryAt) - clock().getTime() > 120_000) return out('unclear', RECHECK_TEXT.later);
      return out('checking', RECHECK_TEXT.checking);
    },

    async log(actor, q) {
      const tz = (await gate(actor, 'admin')).ministryConfig.structure.timeZone;
      const f = z.object({ from: Ymd.optional(), to: Ymd.optional(), login: z.string().max(200).optional(),
        event: z.enum(LOG_EVENTS).optional() }).parse(q ?? {});
      const to = f.to ?? brisbaneToday(clock(), tz);
      const from = f.from ?? addDays(to, -6);
      let userId: string | undefined;
      if (f.login) {
        const u = await d.users.findByEmail(f.login);
        if (!u) return { rows: [] };
        userId = u.id;
      }
      return { rows: await d.link.listLog({ from: brisbaneStart(from, tz), to: brisbaneStart(addDays(to, 1), tz), userId,
        event: f.event, limit: LOG_MAX }) };
    },
  };
}
