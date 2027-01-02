// Elvanto link data (spec docs/superpowers/specs/2026-10-12-elvanto-link-app-design.md §4.1). Tables from migration 0017.
import type { ActionType, Status, MirrorKind, Match, OutboxRow, NewOutboxRow, ConsoleRow, LinkProgress, ClaimArgs, ClaimedRow,
  MirrorStateRow, LinkRosterRow, LinkServiceRow, LinkGroupRow, LinkFlowRow, LinkLogRow, LogEvent, ResultItem,
  ResultReply, LinkFlowAssign, LinkFlowStep, Consent } from '../../core/link-types';
import type { ConsentLookupKind } from '../../core/link-contract';

/** Rev 6 (R2 b/c): a consentLookup answer as stored (rows = the pushed ConsentFormRow / ConsentMismatchRow list). */
export interface ConsentLookupStored { requestId: string; kind: ConsentLookupKind; page: number; pageSize: number;
  total: number | null; rows: unknown[]; takenAt: string; /** the stored rows could not be decrypted / parsed */ unreadable?: true }
export const CONSENT_LOOKUP_KEEP_MS = 24 * 3_600_000;
/** Rev 19 (consent hub): the console's standing copy of one consent list. */
export interface ConsentSnapshotStored { kind: ConsentLookupKind; total: number | null; rows: unknown[]; takenAt: string; unreadable?: true }

export interface LinkActionFilter {
  ids?: string[]; createdBy?: string; serviceDateFrom?: string; serviceDateTo?: string;   // service dates inclusive
  types?: ActionType[]; statuses?: Status[]; personId?: string;
  serviceTimeId?: string; groupId?: string;                                              // matched on the payload
  /** Leaves out rows whose retryAt is later than this; no retryAt counts as due. */
  dueBy?: string;
  /** S-1: at most this many rows (newest first). */
  limit?: number;
}

/** A roster push row as the console sends it (contract RosterRow). The app keeps student_id/match itself. */
export interface LinkRosterPushRow { personId: string; firstName: string; lastName: string;
  gender: 'male' | 'female' | null; grade: number | null; kind: 'student' | 'leader' | 'other'; consent?: Consent;
  /** Rev 28: YYYY-MM-DD, absent = the console did not know it (stored null). */ consentOn?: string; notReceivedOn?: string;
  /** Rev 30: People Category title; no key = keep the stored one, null = clear. */ category?: string | null;
  /** Rev 31: the parent's full name. Not stored on link_roster: the push copies it onto the matched student (sync.service). */ parentName?: string | null; }

/**
 * Rows per kind for replaceMirror: roster = LinkRosterPushRow, services = LinkServiceRow,
 * groups = LinkGroupRow (grade/gender already set by the caller via parseGroupName), flows = LinkFlowRow.
 * The UX-batch fields (history, flow grade/gender/mobile/mobileIsParent) may be absent: stored as []/null/false.
 * A flows push also drops each assignment whose (flowId, personId) is no longer in the pushed rows (T6).
 */
export interface ILinkRepository {
  /** Throws LinkOpenDuplicate(existingId) when an open row (pending/claimed/unclear) has the same dedupeKey. */
  insertAction(row: NewOutboxRow): Promise<OutboxRow>;
  /** note is always null here (never decrypted outside claim); hasNote says whether one is stored. */
  getAction(id: string): Promise<OutboxRow | null>;
  /** Newest first. note is always null; hasNote says whether one is stored. */
  listActions(f: LinkActionFilter): Promise<OutboxRow[]>;
  /** true only when the row was pending (now cancelled). */
  /** `by`: the id of the opposite check tap that cancelled it, kept in `detail` as `cancelled-by:<id>` (a re-send replays). */
  cancelPending(id: string, by?: string): Promise<boolean>;
  /** L7: close a recheck row left unclear (a lease-lost sweep) as cancelled, so its dedupe key is free. false if it is not one. */
  cancelDeadRecheck(id: string): Promise<boolean>;
  /** ONE transaction, DB clock: console upsert + sweep + lease. The purges moved to housekeep() (RB-Q1). */
  claim(a: ClaimArgs): Promise<ClaimedRow[]>;
  /** RB-Q1 (§4.3 purges): inactive roster rows (none/ignored) after 90 days; final-row notes after 30 days; link_log after 400 days;
   *  final intake-type notes at the next run; final intake-type rows after 14 days. Run by /sync/alerts (today the console POST only;
   *  the cron once CRON_SECRET is set). Idempotent; every statement runs, then it throws once if any failed. */
  housekeep(): Promise<void>;
  /** S-2 / D6: pending rows past the cut-off (cutoffDays; flow types flowDays, default FLOW_CUTOFF_DAYS (C13); intake types 24 h) -> refused too-old. Also run inside claim. */
  sweepTooOld(cutoffDays: number, flowDays?: number): Promise<{ id: string; type: ActionType; reason: 'too-old' }[]>;
  applyResults(consoleId: string, items: ResultItem[], now: Date): Promise<ResultReply>;
  /** L2 T20a: one-shot read-and-clear of a row's note (a phoneEdit's number), decrypted. null = none, or undecryptable (logged by id). */
  takeNote(id: string): Promise<string | null>;
  /** C9: read-only twin of takeNote: the kept note of a refused flow action (the Needs admin list). null = none, or undecryptable (logged by id). */
  readNote(id: string): Promise<string | null>;
  listConsoles(): Promise<ConsoleRow[]>;
  /** The newest console lastSeenAt alone, or null with no console: GET /health shows it. */
  lastSeen(): Promise<string | null>;
  /** S5: store one progress entry on that console (stamped now); entries over 10 min old are dropped. Unknown console: no-op. */
  setProgress(consoleId: string, key: string, p: Omit<LinkProgress, 'at'>): Promise<void>;
  /** T12: meta.steps (flows only) is stored with the mirror state; absent = null (an older console). */
  replaceMirror(kind: MirrorKind, rows: unknown[], meta: { takenAt: string; consoleId: string; steps?: LinkFlowStep[] }):
    Promise<{ applied: boolean; rows: number }>;
  mirrorState(): Promise<MirrorStateRow[]>;
  roster(): Promise<LinkRosterRow[]>;
  /** The roster and when its last full push was taken (null = none landed). The rows are never older than that push. A full push does not
   *  rewrite a row it leaves the same, so `updatedAt` alone is the last CHANGE; an active row was last CONFIRMED at the later of the two. */
  rosterAsOf(): Promise<{ rows: LinkRosterRow[]; takenAt: string | null }>;
  /** Rev 20 (door search): add or re-activate these roster rows; never deactivates anyone, never moves the mirror's takenAt.
   *  An existing row keeps its kind while active, its consent and its student match. Returns how many rows it wrote. */
  addRoster(rows: LinkRosterPushRow[]): Promise<number>;
  /** Rev 36 (rosterRows): upsert these people as replaceMirror would, make `gone` inactive; nobody else and no mirror state. Returns rows upserted. */
  mergeRoster(rows: LinkRosterPushRow[], gone: string[]): Promise<number>;
  services(): Promise<LinkServiceRow[]>;
  groups(): Promise<LinkGroupRow[]>;
  flows(): Promise<LinkFlowRow[]>;
  /** T12: the last flows push's step list; null when that push carried none. */
  flowSteps(): Promise<LinkFlowStep[] | null>;
  setMatches(changes: { personId: string; studentId: string | null; match: Match }[]): Promise<void>;
  /** F1 (2026-10-22): Create's claim on an Elvanto person (link_created_students, the person id is the key). true = this caller
   *  makes the student; false = someone already did (or is), so a second create is a no-op. */
  claimCreate(personId: string): Promise<boolean>;
  /** person id -> the YS student Create made for them (finished claims). The claim never lets a second one be made. */
  madeStudents(): Promise<Map<string, string>>;
  /** F1: the student the claim made, or null to release the claim (the create failed). */
  settleCreate(personId: string, studentId: string | null): Promise<void>;
  /** T13 (migration 0073): the Elvanto leaders the admin hid for good (link_declined_leaders, keyed on the person id). */
  declinedLeaders(): Promise<string[]>;
  /** T13: hide (declined true) or bring back (false) one Elvanto leader; hiding twice is a no-op. */
  setLeaderDeclined(personId: string, declined: boolean, byUser: string | null): Promise<void>;
  /** T6: every flow assignment. */
  flowAssignments(): Promise<LinkFlowAssign[]>;
  /** T6: upsert by (flowId, personId); leaderId null deletes it. */
  setFlowAssign(a: { flowId: string; personId: string; leaderId: string | null; assignedBy: string }): Promise<void>;
  addLog(rows: LinkLogRow[]): Promise<void>;
  /** Rev 6 (R2 b/c): store one consentLookup answer (replaces the same request; purges answers over 24 h old). */
  putConsentLookup(r: ConsentLookupStored & { consoleId: string }): Promise<void>;
  /** Rev 6: one answer, rows decrypted; null when unknown or over 24 h old. */
  consentLookup(requestId: string): Promise<ConsentLookupStored | null>;
  /** Rev 19: replace the kind's copy; false (nothing stored) when the stored one is as new or newer. */
  putConsentSnapshot(r: ConsentSnapshotStored & { consoleId: string }): Promise<boolean>;
  consentSnapshots(): Promise<ConsentSnapshotStored[]>;
  /** Cheap (no rows, no decrypt): for the claim hint. */
  consentSnapshotMeta(): Promise<{ askedAt: string | null; taken: { kind: ConsentLookupKind; takenAt: string }[] }>;
  /** The admin's Refresh; false when asked under 60 s ago. */
  askConsentSnapshot(): Promise<boolean>;
  clearConsentSnapshots(): Promise<void>;
  /** from inclusive, to exclusive (ISO instants); newest first; at most `limit` rows. */
  listLog(f: { from: string; to: string; userId?: string; event?: LogEvent; outboxId?: string; limit: number }): Promise<LinkLogRow[]>;
}
