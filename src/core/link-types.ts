// Shared Elvanto link types (spec docs/superpowers/specs/2026-10-12-elvanto-link-app-design.md §3). Copied exactly;
// every lane imports these rather than inventing its own.
import type { z } from 'zod';
import type { ConsoleHealth, ACTION_TYPES, STATUSES, PUSH_KINDS, MIRROR_KINDS, REASONS, CAPABILITIES, CONSENT_FLAGS, ResultItem as ResultItemSchema,
  ResultResponse as ResultResponseSchema, ResultStep as ResultStepSchema, ResultStop as ResultStopSchema } from './link-contract';

export type ActionType = (typeof ACTION_TYPES)[number];
export type Status = (typeof STATUSES)[number];
export type PushKind = (typeof PUSH_KINDS)[number];
/** The four kinds kept in link_mirror_state (X19: the intake pushes are stored per date instead). */
export type MirrorKind = (typeof MIRROR_KINDS)[number];
export type ResultStep = z.infer<typeof ResultStepSchema>;
export type ResultStop = z.infer<typeof ResultStopSchema>;
export type Reason = (typeof REASONS)[number];
export type Capability = (typeof CAPABILITIES)[number];
/** X18: a type the console does not list (an older console) counts as off: never leased, new rows refused. */
export type Capabilities = Partial<Record<ActionType, Capability>>;
export type Consent = (typeof CONSENT_FLAGS)[number];
export const MATCHES = ['auto', 'manual', 'none', 'ambiguous', 'ignored'] as const;
export type Match = (typeof MATCHES)[number];
export type IgnoredWhy = 'unknown-id' | 'not-leased' | 'already-final' | 'bad-transition';
export type ResultItem = z.infer<typeof ResultItemSchema>;
export type ResultReply = z.infer<typeof ResultResponseSchema>;

export interface OutboxRow {
  id: string; type: ActionType; payload: Record<string, unknown>;
  note: string | null;              // plaintext in memory; the Supabase repo encrypts/decrypts
  /** Set by getAction/listActions: a note is stored (note IS NOT NULL), without decrypting or returning it. */
  hasNote?: boolean;
  dedupeKey: string; serviceDate: string; studentId: string | null; personId: string | null;
  createdBy: string; leaderId: string | null; leaderName: string;
  status: Status; reason: string | null; detail: string | null;
  attempts: number; retryAt: string | null; leaseOwner: string | null; leaseUntil: string | null;
  resultAt: string | null; sentLogKey: string | null; reportId: string | null;
  createdAt: string; updatedAt: string;
  /** L2 T16 (RB-B5): when a console first claimed it (null = never); the claimed-1h count reads it. */
  claimedAt?: string | null;
  /** X19: an intake chain's per-step outcomes and why it stopped (null for every other type). */
  steps?: ResultStep[] | null; stop?: ResultStop | null;
  /** Rev 24: the family's name an `unclear` intake result carried (the unclear card); cleared when resolved. */
  resultName?: string | null;
}
export type NewOutboxRow = Pick<OutboxRow, 'id' | 'type' | 'payload' | 'note' | 'dedupeKey' | 'serviceDate' |
  'studentId' | 'personId' | 'createdBy' | 'leaderId' | 'leaderName'> & {
  /** S-4 / D8: in the same transaction, cancel the pending rows of `type` that match every given field, before the insert. */
  supersede?: { type: ActionType; dedupeKey?: string; createdBy?: string; kind?: string } };
export interface ConsoleRow { consoleId: string; label: string; lastSeenAt: string; contractVersion: number;
  consoleVersion: string; inWindow: boolean; pollSeconds: number; capabilities: Capabilities;
  /** T1: the console's LINK_REV from its last claim (X-1: at least MIN_CONSOLE_REV). */
  linkRev: number;
  /** S5 (migration 0030): key -> the console's last progress post for that job (link-contract PROGRESS_KEY). */
  progress?: Record<string, LinkProgress>;
  /** Rev 32 (migration 0070): the console's last health report; kept across claims that carry none. Counts, outcomes, codes and times only. */
  health?: ConsoleHealth | null; }
/** S5: at = when the app stored it (server clock). */
export interface LinkProgress { done: number | null; total: number | null; stage: string; at: string }
export interface ClaimArgs { console: Omit<ConsoleRow, 'lastSeenAt'>; max: number; leaseSeconds: number;
  cutoffDays: number; leaseLostMs: number;
  /** T3: the repo pushes each row its sweep closed (too-old / lease-lost) here, for the admin Error log. */
  swept?: { id: string; type: ActionType; reason: 'too-old' | 'lease-lost' }[];
  /** B3: types left queued (not leased, own claimed ones not re-handed) on this claim: the parent text in quiet hours. */
  hold?: ActionType[]; }
export interface ClaimedRow { row: OutboxRow; reclaimed: boolean; noteUnreadable: boolean; }
export interface MirrorStateRow { kind: MirrorKind; takenAt: string; consoleId: string; rowCount: number; appliedAt: string; }
export interface LinkRosterRow { personId: string; firstName: string; lastName: string; gender: 'male' | 'female' | null;
  grade: number | null; kind: 'student' | 'leader' | 'other'; active: boolean; studentId: string | null; match: Match;
  updatedAt: string; /** Rev 6 (R1): null = unknown (an older console, or never read). */ consent?: Consent | null;
  /** Rev 28 (E): the profile's consent date / Consent Not Received date (YYYY-MM-DD); null = not known at the last push. */
  consentOn?: string | null; notReceivedOn?: string | null;
  /** Rev 30 (0067): the Elvanto People Category title; null = none or not known. */ category?: string | null;
  /** L2 (0064): when the flag last went into or out of DNC (contact/all); null = not since 0064. A lift stamps it too (OP-1). */
  dncSince?: string | null; }
export interface LinkServiceRow { serviceTimeId: string; serviceId: string; name: string; startsAt: string; ymd: string;
  rooms: { id: string; name: string }[];
  checkedIn: { personId: string; roomId: string; firstName?: string; lastName?: string }[]; } // T3: names when pushed
export interface LinkLastReport { reportId: string; date: string; time: string; didNotMeet: boolean; attendees: string[];
  guests: number; serviceTimeId: string | null; editable: boolean;
  blocked: 'multi-service' | 'unkept-notes' | 'member-left' | null;
  /** App view only (never pushed): the "I am" leader of the app's submit of this report; null when made in Elvanto. */
  by?: string | null;
  /** App view only: when that submit was made (ISO); null when made in Elvanto. */
  at?: string | null; }
export interface LinkGroupRow { groupId: string; name: string; grade: number | null; gender: 'male' | 'female' | null;
  meets: string; members: { personId: string; name: string; leader: boolean }[];
  thisWeek: 'reported' | 'did-not-meet' | 'none' | 'later' | 'unreadable'; lastReport: LinkLastReport | null;
  /** T8: newest first, at most 8 ([] from an older console). */
  history: LinkLastReport[]; }
/** T4: grade/gender/mobile are the person's own (null/false from an older console); mobile is plaintext here. */
export interface LinkFlowRow { rowId: string; flowId: string; flowName: string; stepId: string; stepName: string;
  stepOrder: number; personId: string | null; name: string; due: string | null; assignedTo: string;
  grade: number | null; gender: 'male' | 'female' | null; mobile: string | null; mobileIsParent: boolean;
  /** Rev 6 (R1): null = unknown (an older console). */ consent?: Consent | null;
  /** Rev 10 (R8): New People step 0, the parent-texted date the consent Friday counts from; null = none (or an older console). */
  textedOn?: string | null;
  /** Rev 13: distinct service days this term since the student form (the form day counts); null = unknown (or an older console). */
  serviceVisits?: number | null; }
/** T12: one step of a pushed flow (the flows push's optional `steps`). */
export interface LinkFlowStep { flowId: string; flowName: string; stepId: string; stepName: string; stepOrder: number; offered?: string[]; admins?: string[]; } // r30: offered = rev 21; admins = rev 22
/** T6: a flow person given to a self-identified leader (app only, never sent to Elvanto). */
export interface LinkFlowAssign { flowId: string; personId: string; leaderId: string; assignedBy: string; assignedAt: string; }
export type LogEvent = ActionType | 'identity' | 'cancel' | 'undo' | 'resolve'; // resolve: CY-A1 admin settles an unclear row
export interface LinkLogRow { id: string; at: string; userId: string; login: string; deviceId: string | null;
  deviceLabel: string | null; event: LogEvent; leaderId: string | null; leaderName: string | null;
  prevLeaderId: string | null; prevLeaderName: string | null;
  targetKind: 'person' | 'group' | 'flowRow' | 'action' | null; targetId: string | null; targetName: string | null;
  outboxId: string | null; outcome: string; }
/** C11 (flow steps round): one item on the admin / oversight "Needs admin" list: a refused Complete or Remove, or a Complete cancelled
 *  because the person turned DO NOT CONTACT (`dnc`, admin only). `note` is the leader's note kept on the refused row (readNote). */
export interface NeedsAdminView { id: string; type: 'completeStep' | 'removeFromFlowStep'; rowId: string; flowId: string; stepId: string;
  personId: string | null; name: string; flowName: string; stepName: string; grade: number | null; gender: LinkFlowRow['gender'];
  leaderName: string | null; at: string; reason: string | null; dnc: boolean; note: string | null; }
