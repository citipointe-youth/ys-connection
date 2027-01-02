// Pure rules for the Elvanto link (spec 2026-10-12-elvanto-link-app-design.md §5.1, §5.2). No I/O and no clock:
// the caller passes `now` / `today`.
import type {
  ActionType, IgnoredWhy, LinkFlowRow, LinkRosterRow, LinkServiceRow, Match, OutboxRow, ResultItem, Status,
} from '../core/link-types';
import { NOTE_FAILED_DETAIL, isDnc } from '../core/link-contract';
import { isRealDob } from './terms';
import type { Leader } from '../core/entities/leader';

export const LINK_CUTOFF_DAYS = 3;
/** Flow steps round (C13): a waiting flow action lives 14 days before "too old"; every other type keeps LINK_CUTOFF_DAYS. */
export const FLOW_CUTOFF_DAYS = 14;
/** When the last full roster push was taken, never later than when it landed (a console clock may run a few minutes fast). null = none. */
export const rosterTakenAt = (m: { takenAt: string; appliedAt: string } | undefined): string | null =>
  (!m ? null : Date.parse(m.takenAt) > Date.parse(m.appliedAt) ? m.appliedAt : m.takenAt);
export const FLOW_ACTION_TYPES: readonly ActionType[] = ['completeStep', 'removeFromFlowStep', 'reassignStep'];
export const LEASE_LOST_MS = 3_600_000;

// ---------------- Time (the location's time zone, structure.timeZone; Brisbane = UTC+10, no DST) ----------------

const DAY_MS = 86_400_000;

/** The location's time facts (ministryConfig.structure): pass the structure itself. */
export interface SiteTime { timeZone: string; serviceDayOfWeek: number; consentCutoff: string }

const FMT = new Map<string, Intl.DateTimeFormat>();
/** The wall clock of an instant in `tz`: { ymd, hhmm }. One cached formatter per tz. */
function wall(ms: number, tz: string): { ymd: string; hhmm: string } {
  if (!tz) throw new Error('time zone required');
  let f = FMT.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    FMT.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  return { ymd: `${p.year}-${p.month}-${p.day}`, hhmm: `${p.hour}:${p.minute}` };
}
/** `tz`'s UTC offset at an instant, in ms. */
const offsetAt = (ms: number, tz: string) => { const w = wall(ms, tz); return Date.parse(`${w.ymd}T${w.hhmm}:00Z`) - (ms - (((ms % 60_000) + 60_000) % 60_000)); };

/** The instant of a wall-clock time `hhmm` on `ymd` in `tz`. In a daylight-saving gap: the instant after the gap
 *  (02:30 -> 03:30 new time). In a repeated hour: the first one. Same rule as the console's zoned.instantOf (C4a). */
export function instantOf(ymd: string, hhmm: string, tz: string): number {
  const g = Date.parse(`${ymd}T${hhmm}:00Z`);
  const before = offsetAt(g - DAY_MS, tz), after = offsetAt(g + DAY_MS, tz);
  for (const o of before >= after ? [before, after] : [after, before]) { // the larger offset is the earlier instant
    const w = wall(g - o, tz);
    if (w.ymd === ymd && w.hhmm === hhmm) return g - o;
  }
  return g - before; // the gap
}

/** B3 (11 Dec 2026): parent texts are held 21:30 to 07:00 site time (queued, never dropped; the claim leases them from 07:00). */
export const QUIET_FROM = '21:30', QUIET_TO = '07:00';
export const inQuietHours = (now: Date, tz: string): boolean => { const h = wall(now.getTime(), tz).hhmm; return h >= QUIET_FROM || h < QUIET_TO; };

/** Today's date in the location's time zone (YYYY-MM-DD). Brisbane: the day flips at 14:00Z. */
export function brisbaneToday(now: Date, tz: string): string {
  return wall(now.getTime(), tz).ymd;
}

/** The service day (D3): the local day, or the previous day before 03:00 local (check-outs after midnight on a Friday). */
export function serviceDay(now: Date, tz: string): string {
  const w = wall(now.getTime(), tz);
  return w.hhmm < '03:00' ? addDays(w.ymd, -1) : w.ymd;
}

export function addDays(ymd: string, n: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(ymd: string): number {
  return new Date(`${ymd}T00:00:00Z`).getUTCDay();
}

/** The local wall-clock time of an instant, "HH:MM". */
export function brisbaneHHMM(iso: string, tz: string): string {
  return wall(Date.parse(iso), tz).hhmm;
}

// ---------------- Which service (spec §2.3) ----------------

/** Mirror services with ymd in today−7 … today, newest first. */
export function pickList(services: LinkServiceRow[], today: string): LinkServiceRow[] {
  const from = addDays(today, -7);
  return services
    .filter((s) => s.ymd >= from && s.ymd <= today)
    .sort((a, b) => (a.ymd === b.ymd ? Date.parse(b.startsAt) - Date.parse(a.startsAt) : a.ymd < b.ymd ? 1 : -1));
}

/** The youth night (structure.serviceDayOfWeek; Brisbane Friday): the day's only service. Sunday (N12): the day's only
 *  service, else the one whose local time of day is nearest `now` (10:15 without `now`). Otherwise none. */
export function defaultService(day: string, services: LinkServiceRow[], now: Date | undefined,
  s: Pick<SiteTime, 'timeZone' | 'serviceDayOfWeek'>): LinkServiceRow | null {
  const wd = weekdayOf(day);
  const candidates = services.filter((s) => s.ymd === day);
  if (wd === 0 && candidates.length > 1) {
    const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
    const at = mins(now ? brisbaneHHMM(now.toISOString(), s.timeZone) : '10:15');
    const gap = (x: LinkServiceRow) => Math.abs(mins(brisbaneHHMM(x.startsAt, s.timeZone)) - at);
    return candidates.reduce((a, b) => (gap(b) < gap(a) ? b : a));
  }
  if (wd !== 0 && wd !== s.serviceDayOfWeek) return null;
  return candidates.length === 1 ? candidates[0]! : null;
}

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** A full day name (or its plural) or the exact 3-letter form (T-49): "Monthly" and "Sunset" are not days. */
const DAY_RE = /\b(?:(sun|mon|tue|wed|thu|fri|sat)|(sun|mon|tues|wednes|thurs|fri|satur)days?)\b/;
const LONG = ['sun', 'mon', 'tues', 'wednes', 'thurs', 'fri', 'satur'];

/** Weekday named in `meets`, 0=Sun..6=Sat, or -1 (same T-49 rule: "Tues" alone is not a day). */
export function meetsWeekday(meets: string): number {
  const m = meets.toLowerCase().match(DAY_RE);
  return !m ? -1 : m[1] ? WEEKDAYS.indexOf(m[1]) : LONG.indexOf(m[2]!);
}

/** The time in `meets` ("Tue 6:30 PM") as minutes after midnight, or null (no readable h:mm AM/PM). */
export function meetsTime(meets: string): number | null {
  const m = meets.match(/\b(\d{1,2}):([0-5]\d)\s*([ap])\.?m\b/i);
  if (!m || +m[1]! < 1 || +m[1]! > 12) return null;
  return ((+m[1]! % 12) + (m[3]!.toLowerCase() === 'p' ? 12 : 0)) * 60 + +m[2]!;
}

/** The latest date ≤ today on the weekday named in `meets` ("Tue 6:30 PM", "Tuesday"); today if none. */
export function lastMeetingDate(meets: string, today: string): string {
  const target = meetsWeekday(meets);
  if (target < 0) return today;
  const back = (weekdayOf(today) - target + 7) % 7;
  return addDays(today, -back);
}

// ---------------- Dedupe (contract §5.1) ----------------

/**
 * The one name fold (contract X8): Unicode NFKD with the accents removed, curly quotes made straight, lower case, no
 * spaces round a hyphen, runs of spaces made one space, trimmed. A short name still does not match a full name.
 */
export function nameFold(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'").replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"')
    .toLowerCase().replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ').trim();
}

export function dedupeKey(type: ActionType, payload: Record<string, unknown>): string {
  const p = payload as Record<string, string>;
  switch (type) {
    case 'checkIn': return `checkIn:${p.serviceTimeId}:${p.personId}`;
    case 'checkOut': return `checkOut:${p.serviceTimeId}:${p.personId}`;
    case 'submitReport':
    case 'editReport': return `report:${p.groupId}:${p.date}`;
    case 'completeStep': return `complete:${p.rowId}`;
    case 'firstTimerCheckIn': return `first:${p.serviceTimeId}:${nameFold(p.firstName ?? '')} ${nameFold(p.lastName ?? '')}`;
    case 'addGroupMember': return `addMember:${p.groupId}:${p.personId}`;
    case 'removeGroupMember': return `removeMember:${p.groupId}:${p.personId}`;
    // X19 (T4): one open row per family / row and kind, per plan date.
    case 'intakeAnswer': return `ia:${p.date}:${(payload.family as string[])[0]}`;
    case 'intakeSave': return `is:${p.date}:${p.row}`;
    case 'consentSave': return `cs:${p.date}:${p.row}`;
    case 'intakeText': return `it:${p.key}`; // 25 Dec 2026: the step key, one per parent, so two week lists cannot both queue one
    // Rev 6: one open removal / fix per row / person; a lookup is its own request (ref = its id).
    case 'removeFromFlowStep': return `rm:${p.rowId}`;
    case 'consentLookup': return `cl:${p.ref}`;
    case 'consentFix': return `cf:${p.personId}`;
    case 'consentClear': return `nr:${p.personId}`; // rev 37: one open Clear per person
    // Rev 15 (L2): one open link per form AND person (a form may name several children); one open unlink per form.
    case 'consentLink': return p.personId ? `cn:${p.subId}:${p.personId}` : `cn:${p.subId}`;
    case 'busConsentCheck': return 'bcc'; // rev 18: one open bus consent check at a time
    case 'recheck': return `rc:${p.ref}`; // rev 15 (L7): one open re-check per unclear row
    case 'doorSearch': return `ds:${p.ref}`; // rev 20: each search its own request (a newer one supersedes, link.service)
    case 'unclearMark': return `um:${p.ref}`; // rev 27: one open mark per unclear row
    case 'consentApprove': return `ca:${p.subId}:${p.block}:${p.decision}`; // rev 27: one open approve and one open decline per child block (the SPA/fixKey stay ca:<sub>:<block>)
    case 'intakeMark': return `im:${p.mode}:${p.date}:${p.row}`; // rev 24: a newer decline/undo of the row supersedes a pending one (link.service)
    case 'consentChoice': return `cc:${p.date}:${p.row}`; // rev 28: one open choice per consent plan row
    case 'phoneEdit': return `phoneEdit:${p.personId}:${p.field}`; // rev 29: a second edit of the same field supersedes the first
    case 'rosterRefresh': return `rr:${p.ref}`; // rev 36: each refresh its own request
    case 'profileSet': return `profileSet:${p.personId}:${p.field}`; // rev 36: as phoneEdit
    case 'reassignStep': return `ra:${p.rowId}`; // rev 22: one open Reassign per row (a newer one supersedes the pending one, link.service)
  }
}

/** L2 T19 (rev 29): an Australian mobile as 04 + 8 digits, or null. The mirror of the console's phoneFix (youth-plan.js):
 *  04xxxxxxxx, 4xxxxxxxx, +614..., 614..., with spaces and dashes. */
export function auMobile(raw: string): string | null {
  const s = raw.replace(/[\s-]/g, '');
  const m = /^(?:\+?61|0)?(4\d{8})$/.exec(s);
  return m ? '0' + m[1] : null;
}

// ---------------- Group members (T6, contract X18) ----------------

export interface GroupMember { personId: string; name: string; leader: boolean }
/**
 * The group's members as Elvanto has them now: the mirror's list, then every member change the console reported sent
 * after that push (oldest first). `rows` = this group's sent addGroupMember / removeGroupMember rows, any order.
 */
export function effectiveMembers(members: GroupMember[], rows: OutboxRow[], groupsTakenAt: string | null,
  nameOf: (personId: string) => string): GroupMember[] {
  let out = members.slice();
  const after = rows.filter((r) => r.status === 'sent' && r.resultAt
    && (!groupsTakenAt || Date.parse(r.resultAt) > Date.parse(groupsTakenAt)))
    .sort((a, b) => Date.parse(a.resultAt!) - Date.parse(b.resultAt!));
  for (const r of after) {
    const pid = (r.payload as { personId?: string }).personId;
    if (!pid) continue;
    if (r.type === 'removeGroupMember') out = out.filter((m) => m.personId !== pid);
    else if (r.type === 'addGroupMember' && !out.some((m) => m.personId === pid)) out.push({ personId: pid, name: nameOf(pid), leader: false });
  }
  return out;
}

// ---------------- Attribution (contract X1, ledger 25 D2) ----------------

/** The ClaimRow `note` cap (contract §3.2). The prefixed text must fit it. */
export const CLAIM_NOTE_MAX = 1900;
export const ATTRIBUTED_TYPES: readonly ActionType[] = ['submitReport', 'editReport', 'completeStep', 'removeFromFlowStep'];

// ---------------- Rev 6: the New People consent step (review C1) ----------------

// Prefix match like the old rule and the console: a suffix on the Elvanto name must not switch the step-0 gate off.
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** E3: this year's New People flow among the pushed flow names: the highest year <= today's site year, else the highest
 *  (January before the new flow exists keeps last year's). Same rule as 11.1 youth-gather.js FLOW.people. null = none.
 *  Y2a: `prefix` = ministryConfig.elvanto.peopleFlowPrefix (Brisbane "Brisbane - Youth - New People"); blank = null. */
export const peopleFlowName = (names: Iterable<string>, today: string, prefix: string): string | null => peopleFlowNames(names, today, prefix)[0] ?? null;
/** B2 (11 Dec 2026): [this year's flow, last year's flow if pushed]. Last year = the highest year strictly below the current one's (same-year
 *  tie = the shortest name). Last year's step 0 stays a consent step until it is empty: with no rows there nothing changes. Blank prefix = []. */
export function peopleFlowNames(names: Iterable<string>, today: string, prefix: string): string[] {
  if (!prefix.trim()) return [];
  const re = new RegExp('^' + esc(prefix) + ' (\\d{4})\\b', 'i');
  const year = Number(today.slice(0, 4));
  const found = [...new Set(names)].map((n) => [Number(re.exec(n.trim())?.[1]), n] as const)
    .filter(([y]) => y > 0).sort((a, b) => b[0] - a[0] || a[1].length - b[1].length); // same year: the exact (shortest) name first
  const cur = found.find(([y]) => y <= year) ?? found[0];
  const last = cur && found.find(([y]) => y < cur[0]);
  return cur ? [cur[1], ...(last ? [last[1]] : [])] : [];
}
/** Step "0" / "Step 0 ..." of any flow (Y2a: every one refuses while the New People flow is unknown). */
export const isStepZero = (stepName: string) => /^(step\s*)?0\b/i.test(stepName.trim());
/** The 7-day consent wait: step "0" / "Step 0 ..." of `peopleFlow` (peopleFlowName; youth-gather.js STEP.people0). */
export const isConsentStep = (r: { flowName: string; stepName: string }, peopleFlow: string | readonly string[] | null) =>
  (peopleFlow === null ? false : typeof peopleFlow === 'string' ? r.flowName === peopleFlow : peopleFlow.includes(r.flowName)) && isStepZero(r.stepName);
/**
 * R4/R6: the consent Friday a step-0 row waits for: the first youth night (`serviceDayOfWeek`, Brisbane Friday) after its
 * date (a row due Fri 16 Oct is that week's new person, so its consent window closes Fri 23 Oct 9:00 Brisbane). R8 (rev 10):
 * the date is the parent-texted date (`textedOn`, the Consents Other date) when the console sent one, else the due date.
 * null with neither.
 */
export function consentFriday(due: string | null | undefined, textedOn: string | null | undefined, serviceDayOfWeek: number): string | null {
  const d = textedOn && /^\d{4}-\d{2}-\d{2}$/.test(textedOn) ? textedOn : due;
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  return addDays(d, ((serviceDayOfWeek - weekdayOf(d) + 6) % 7) + 1);
}
/** That night's consent cut-off (structure.consentCutoff, local time; Brisbane 9:00) has passed. */
export const consentFridayPassed = (friday: string, now: Date, cutoff: string, tz: string) => now.getTime() >= instantOf(friday, cutoff, tz);
/**
 * Complete on the consent step (step 0). 'done': that person's consent row (New youth & consent) is done, or
 * their profile consent is 'ok' and no consent row for them is open. 'notReceived' (R4): no consent row at all, no consent
 * on the profile, not DO NOT CONTACT, and their consent Friday 9:00 has passed: allowed, and the console records consent
 * not received first. null: refused (CONSENT_CHECK_FIRST).
 * consentSave (the consent path) never comes here.
 */
export function consentStepAllowed(row: { personId: string | null; consent?: string | null; due?: string | null; textedOn?: string | null },
  consentRows: { key: string; status: string }[], now: Date, s: SiteTime): 'done' | 'notReceived' | null {
  if (!row.personId || isDnc(row.consent)) return null; // CY-B1: DO NOT CONTACT first, even over a done consent row
  const mine = consentRows.filter((r) => r.key === row.personId);
  if (mine.some((r) => r.status === 'done')) return 'done';
  if (mine.length) return null; // an open consent row: the Consents screen saves it
  if (row.consent === 'ok') return 'done';
  const f = consentFriday(row.due, row.textedOn, s.serviceDayOfWeek);
  return f && consentFridayPassed(f, now, s.consentCutoff, s.timeZone) ? 'notReceived' : null;
}
/** Connection Audit (consent audit B): still inside the consent week, so not offered for contact. DNC = decided (the row stays
 *  and reads "Do not contact"). No date to count from (a regular, not a new person) = decided. Matched: Complete on step 0's
 *  own verdict (consentStepAllowed); unmatched: the consent Friday's cut-off has not passed. */
export function consentPending(p: { personId: string | null; consent?: string | null; due?: string | null; textedOn?: string | null },
  rows: { key: string; status: string }[], now: Date, s: SiteTime): boolean {
  if (isDnc(p.consent) || (!p.due && !p.textedOn)) return false;
  if (p.personId) return consentStepAllowed(p, rows, now, s) === null;
  const f = consentFriday(p.due, p.textedOn, s.serviceDayOfWeek);
  return !!f && !consentFridayPassed(f, now, s.consentCutoff, s.timeZone);
}

/** `Self identified leader: <name> — <note>`, or the name alone when the leader wrote no note. */
export function attributedNote(leaderName: string, note: string | null): string {
  const head = `Self identified leader: ${leaderName}`;
  return note ? `${head} — ${note}` : head;
}

const FLOW_NOTE: readonly ActionType[] = ['completeStep', 'removeFromFlowStep'];
/** Flows (2026-10-24, ruling Q2): `<name>: "<note>"`, or the name alone; reports keep attributedNote. */
export function claimNote(type: ActionType, leaderName: string, note: string | null): string {
  if (!FLOW_NOTE.includes(type)) return attributedNote(leaderName, note);
  return note ? `${leaderName}: "${note}"` : leaderName;
}

/** The longest leader note that still fits CLAIM_NOTE_MAX once prefixed. */
export function noteRoom(leaderName: string): number {
  return CLAIM_NOTE_MAX - attributedNote(leaderName, 'x').length + 1;
}

/** Flows (2026-10-24, ruling Q1): may this leader hold this flow person? No grades = oversight/admin level (anyone, any gender);
 *  else the person's grade, and the leader's gender unset or the person's (sdEligibleLeaders' shape). Unknown grade = only
 *  no-grade leaders; unknown gender = ungendered leaders (or no-grade). */
export function leaderFitsPerson(l: { active: boolean; grades: readonly number[]; gender: string | null },
  grade: number | null, gender: string | null): boolean {
  if (!l.active) return false;
  if (l.grades.length === 0) return true;
  return grade != null && l.grades.includes(grade) && (!l.gender || l.gender === gender);
}

// ---------------- Outbox state machine (contract §3.3 / §5.3) ----------------

const FINAL: Status[] = ['sent', 'refused', 'cancelled', 'unclear'];

function targetStatus(item: ResultItem): Status {
  switch (item.outcome) {
    case 'sent':
    case 'already': return 'sent';
    case 'retry': return 'pending';
    case 'resolved': return item.landed ? 'sent' : 'refused';
    case 'planned': return 'sent';
    default: return item.outcome;
  }
}

export function applyOutcome(row: OutboxRow | null, item: ResultItem, consoleId: string, now: Date):
  { next: Partial<OutboxRow> } | { ignored: IgnoredWhy } {
  if (!row) return { ignored: 'unknown-id' };
  const at = now.toISOString();
  const target = targetStatus(item);

  if (item.outcome === 'resolved') {
    if (row.status === 'unclear') {
      // X5 (B2): resolved clears the unclear row's detail; landed also clears the reason. No ids on resolved.
      return { next: item.landed
        ? { status: 'sent', reason: null, detail: null, resultAt: at, updatedAt: at }
        // 2 Jan 2027: only the note of a removal was in doubt (its key says so). The person IS off the step, so never "send it again".
        : row.type === 'removeFromFlowStep' && row.sentLogKey?.startsWith('personNote:')
        ? { status: 'sent', reason: null, detail: NOTE_FAILED_DETAIL, resultAt: at, updatedAt: at }
        : { status: 'refused', reason: 'not-landed', detail: null, resultAt: at, updatedAt: at } };
    }
    // An unclear row that was already resolved the same way: idempotent.
    if ((row.status === 'sent' || row.status === 'refused') && row.status === target) return { ignored: 'already-final' };
    return { ignored: 'bad-transition' };
  }

  if (row.status === 'claimed') {
    if (row.leaseOwner !== consoleId) return { ignored: 'not-leased' };
    // X19: an intake chain's steps/stop are kept with the row when the console sends them.
    const chain = 'steps' in item || 'stop' in item
      ? { ...(item.steps ? { steps: item.steps } : {}), ...(item.stop ? { stop: item.stop } : {}) } : {};
    const base = { updatedAt: at, ...chain };
    switch (item.outcome) {
      case 'sent': return { next: { ...base, status: 'sent', reason: null, detail: item.note === 'failed' ? NOTE_FAILED_DETAIL : null, resultAt: at,
        sentLogKey: item.sentLogKey, reportId: item.reportId ?? row.reportId, personId: item.personId ?? row.personId } };
      case 'already': return { next: { ...base, status: 'sent', reason: 'already', detail: null, resultAt: at } };
      case 'planned': return { next: { ...base, status: 'sent', reason: 'planned', detail: null, resultAt: at } };
      case 'refused': return { next: { ...base, status: 'refused', reason: item.reason, detail: item.detail ?? null, resultAt: at } };
      case 'unclear': return { next: { ...base, status: 'unclear', sentLogKey: item.sentLogKey, detail: item.detail ?? null, resultAt: at,
        ...(item.name ? { resultName: item.name } : {}) } };
      case 'retry': return { next: { ...base, status: 'pending', reason: item.reason,
        retryAt: new Date(now.getTime() + item.retrySeconds * 1000).toISOString(), leaseOwner: null, leaseUntil: null } };
    }
  }

  if (FINAL.includes(row.status)) return { ignored: row.status === target ? 'already-final' : 'bad-transition' };
  return { ignored: 'not-leased' }; // pending: nobody holds a lease on it
}

// ---------------- Auto-match (contract §6) ----------------

export interface MatchStudent { id: string; firstName: string; lastName: string; gender: string; grade?: number | null; graduatedAt?: string | null; }
export interface MatchChange { personId: string; studentId: string | null; match: Match; }

/** Matching only (not dedupe): the X8 fold with spaces, hyphens, apostrophes and dots dropped, so "Faux Cook",
 *  "Faux-Cook" and "FauxCook" agree. First and last stay separate; a surname alone never matches. */
export const matchFold = (s: string) => nameFold(s).replace(/[\s'.-]/g, '');
export const nameKey = (first: string, last: string) => `${matchFold(first)}|${matchFold(last)}`;
/** The one key for "does a DO NOT CONTACT person have this name": letters and digits only (after matchFold), first and last joined, so neither
 *  spelling nor where the name is split hides a flag. Wider than nameKey on purpose (fail closed). */
export const dncKey = (first: string, last: string) => matchFold(`${first} ${last}`).replace(/[^\p{L}\p{M}\p{N}]|\p{Lm}/gu, '');

/** Matching, "YS students to link" (operator 2026-12-24): a Needs linking student (`need`) beside each free same-name Elvanto student
 *  row. `why` = the admin has to look, so it is never pre-ticked. A name with a DO NOT CONTACT row is never listed (linking the student
 *  to another row would drop the flag), nor a student any row already holds. `students` = graduated ones too: they count as a namesake.
 *  Clear ones first, then by name. */
export interface LinkProposal { studentId: string; name: string; grade: number | null; personId: string; elvantoName: string; elvantoGrade: number | null; why?: 'several' | 'gender' | 'grade' }
export function linkProposals(need: ReadonlySet<string>, roster: LinkRosterRow[], students: MatchStudent[]): LinkProposal[] {
  const group = <T extends { firstName: string; lastName: string }>(xs: T[]) => { const m = new Map<string, T[]>(); for (const x of xs) { const k = nameKey(x.firstName, x.lastName); m.set(k, [...(m.get(k) ?? []), x]); } return m; };
  const held = new Set(roster.map((r) => r.studentId)), inYs = group(students), inElv = group(roster), flagged = new Set(roster.filter((r) => isDnc(r.consent)).map((r) => dncKey(r.firstName, r.lastName))), full = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();
  return students.filter((s) => need.has(s.id) && !s.graduatedAt && !held.has(s.id)).flatMap((s) => {
    const k = nameKey(s.firstName, s.lastName), same = inElv.get(k) ?? [];
    if (flagged.has(dncKey(s.firstName, s.lastName))) return [];
    return same.filter((r) => r.kind === 'student' && !r.studentId && r.match !== 'ignored').map((r): LinkProposal => {
      const why = same.length > 1 || inYs.get(k)!.length > 1 ? 'several' : !genderFits(r.gender, s.gender) ? 'gender'
        : r.grade != null && s.grade != null && r.grade !== s.grade ? 'grade' : undefined;
      return { studentId: s.id, name: full(s), grade: s.grade ?? null, personId: r.personId, elvantoName: full(r), elvantoGrade: r.grade, ...(why ? { why } : {}) };
    });
  }).sort((a, b) => Number(!!a.why) - Number(!!b.why) || a.name.localeCompare(b.name));
}

/**
 * Read-time name match (decision 20; B11): one active roster row of kind leader with the X8-folded name. No leader row
 * means Not linked (never a same-name student or other, APP-10). Two active app leaders with the same folded name are
 * both Not linked (APP-55). APP-79: the folded names are indexed once per call, not once per leader.
 * T8 (2026-10-14b): keyed on matchFold (case, spaces, hyphens, apostrophes, dots), as students are; the console adds a leader
 * found in Elvanto by exactly one non-archived person of that name. Shared by link.service and the lifegroup reminders.
 */
export function rosterPersonMatcher(roster: LinkRosterRow[], appLeaders: Leader[]): (l: Leader) => string | null {
  const appCount = new Map<string, number>();
  for (const x of appLeaders) if (x.active) { const k = matchFold(x.fullName); appCount.set(k, (appCount.get(k) ?? 0) + 1); }
  const byName = new Map<string, LinkRosterRow[]>();
  for (const r of roster) {
    if (!r.active || r.kind !== 'leader') continue;
    const k = matchFold(`${r.firstName} ${r.lastName}`.trim());
    byName.set(k, [...(byName.get(k) ?? []), r]);
  }
  return (l) => {
    const key = matchFold(l.fullName);
    if ((appCount.get(key) ?? 0) > 1) return null;
    const g = l.gender === 'male' || l.gender === 'female' ? l.gender : null;
    const hits = (byName.get(key) ?? []).filter((r) => !g || !r.gender || r.gender === g);
    return hits.length === 1 ? hits[0]!.personId : null;
  };
}
/** Gender only blocks a match when both sides say male/female and differ; blank, null or YS 'other' is unknown. */
export const genderFits = (a: string | null | undefined, b: string | null | undefined) => {
  const k = (g: string | null | undefined) => (g === 'male' || g === 'female' ? g : null);
  return !k(a) || !k(b) || k(a) === k(b);
};

/** The student a roster row is matched to (auto or manual, after `changes`), else undefined. */
function matchedStudent<S extends MatchStudent>(r: LinkRosterRow, byId: Map<string, S>, now: Map<string, MatchChange>): S | undefined {
  const { studentId, match } = now.get(r.personId) ?? r;
  return studentId && (match === 'auto' || match === 'manual') ? byId.get(studentId) : undefined;
}

/**
 * r25: a YS student's grade follows Elvanto. An active `student` roster row matched (auto or manual, after `changes`)
 * whose grade is a whole number 6-12 and differs gives the student that grade. Never null, never leaders/other rows,
 * never unmatched or ignored rows. Run BEFORE genderFixes (it needs the grades to agree).
 */
export function gradeFixes<S extends MatchStudent>(roster: LinkRosterRow[], students: S[], changes: MatchChange[] = []):
  { student: S; grade: number }[] {
  const byId = new Map(students.map((s) => [s.id, s]));
  const now = new Map(changes.map((c) => [c.personId, c]));
  return roster.flatMap((r) => {
    const s = matchedStudent(r, byId, now), g = r.grade;
    if (!s || !r.active || r.kind !== 'student' || g == null || !Number.isInteger(g) || g < 6 || g > 12 || s.grade === g) return [];
    return [{ student: s, grade: g }];
  });
}

/** A5: over this many changes of a stored DOB in one push (and over half of them) = an Elvanto read glitch, held. */
export const DOB_CHANGE_LIMIT = 20;

/**
 * LINK_REV 23: a YS student's DOB follows Elvanto (B13). An active `student` roster row matched auto/manual whose incoming
 * DOB passes isRealDob and differs gives the student that date; blank or absent never clears. A5 guard: over
 * DOB_CHANGE_LIMIT changes of an already-stored DOB AND over half of the matched students with a stored DOB = the changes
 * are held (`held`), first fills still apply. Run on the roster and students re-read after rematchRoster.
 */
export function dobFixes<S extends MatchStudent & { dateOfBirth: string | null }>(roster: LinkRosterRow[],
  dobByPerson: Map<string, string>, students: S[], now: Date = new Date()): { rows: S[]; held: boolean } {
  const byId = new Map(students.map((s) => [s.id, s]));
  const fills: S[] = [], changes: S[] = [], stored = new Set<string>();
  for (const r of roster) {
    const s = matchedStudent(r, byId, new Map());
    if (!s || !r.active || r.kind !== 'student') continue;
    if (s.dateOfBirth) stored.add(s.id);
    const v = dobByPerson.get(r.personId);
    if (!v || !isRealDob(v, now) || v.slice(0, 10) === s.dateOfBirth?.slice(0, 10)) continue;
    (s.dateOfBirth ? changes : fills).push({ ...s, dateOfBirth: v.slice(0, 10) });
  }
  const held = changes.length > DOB_CHANGE_LIMIT && changes.length * 2 > stored.size;
  return { rows: held ? fills : [...fills, ...changes], held };
}

/**
 * Rev 31: the parent's name follows the roster push onto each matched, active student row. `byPerson` holds only pushed keys
 * (no key = keep; null = clear), so an absent key never reaches here. Returns just the students whose value changes.
 */
export function parentNameFixes<S extends MatchStudent & { parentName?: string | null }>(roster: LinkRosterRow[],
  byPerson: Map<string, string | null>, students: S[]): { id: string; parentName: string | null }[] {
  const byId = new Map(students.map((s) => [s.id, s]));
  const out = new Map<string, string | null>();
  for (const r of roster) {
    const s = matchedStudent(r, byId, new Map());
    if (!s || !r.active || r.kind !== 'student' || !byPerson.has(r.personId)) continue;
    const v = byPerson.get(r.personId) || null; // stripHidden can leave ''
    if (v !== (s.parentName ?? null)) out.set(s.id, v);
  }
  return [...out].map(([id, parentName]) => ({ id, parentName }));
}

/**
 * r25 (operator 2026-10-25): Elvanto's yearly update blanks a Year 12's grade. A pushed row with grade null whose
 * stored row (`before`, the roster before this push) had grade 12, matched to a YS student of grade 12 who is not yet
 * graduated, = that student graduated. A grade that was already null before is never a graduation.
 */
type GradeIn = { personId: string; grade?: number | null; kind?: string }; // grade undefined (no key) = unknown, never a blank

/** r25 guard: more than half of the pushed student rows with a blank grade = a field-read glitch, not a graduation. Never a count cap (January graduates ~90 at ~14% null). */
export function gradeGlitch(incoming: GradeIn[]): boolean {
  const stu = incoming.filter((x) => (x.kind ?? 'student') === 'student' && x.grade !== undefined);
  return stu.length > 0 && stu.filter((x) => x.grade == null).length / stu.length > 0.5;
}

export function graduations<S extends MatchStudent>(before: LinkRosterRow[], incoming: GradeIn[],
  students: S[]): S[] {
  if (gradeGlitch(incoming)) return [];
  const byId = new Map(students.map((s) => [s.id, s]));
  const prev = new Map(before.map((r) => [r.personId, r]));
  const out = new Map<string, S>();
  for (const x of incoming) {
    const r = prev.get(x.personId);
    if (x.grade !== null || !r || r.grade !== 12) continue; // only a real blank; unknown (undefined) is skipped
    const s = matchedStudent(r, byId, new Map());
    if (s && s.grade === 12 && !s.graduatedAt) out.set(s.id, s);
  }
  return [...out.values()];
}

/**
 * Y7: the graduated students Elvanto shows in a grade again: matched (auto or manual) to an active `student` row that this
 * push sent with a whole-number grade 6 to 12. The grade is read from the push, never from the stored row. autoMatch never
 * offers a graduated student as a new match, so only the link from before counts: a released or ambiguous row brings nobody back.
 */
export function returns<S extends MatchStudent>(roster: LinkRosterRow[], incoming: GradeIn[], students: S[]): S[] {
  if (gradeGlitch(incoming)) return [];
  const byId = new Map(students.map((s) => [s.id, s]));
  const grades = new Map(incoming.map((x) => [x.personId, x.grade]));
  return roster.flatMap((r) => {
    const s = matchedStudent(r, byId, new Map()), g = grades.get(r.personId);
    return s?.graduatedAt && r.active && r.kind === 'student' && g != null && Number.isInteger(g) && g >= 6 && g <= 12 ? [s] : [];
  });
}

/** Below this many active student rows the stored roster is not a real one (same floor as the D3 shrink guard). */
export const OFF_ROSTER_MIN_ACTIVE = 20;

/**
 * Import > Not on the Elvanto roster: not graduated, no roster row holds the student, and no active row (any kind) has
 * that name. `held` = nothing to trust yet, so nobody is listed: no roster push, a small roster, or over half of the
 * students would count (the same "this looks like a glitch" rule as gradeGlitch), because a bad roster makes everyone look off it.
 */
export function offRoster<S extends MatchStudent>(pushed: boolean, roster: LinkRosterRow[], students: S[]): { rows: S[]; held: boolean } {
  if (!pushed || roster.filter((r) => r.active && r.kind === 'student').length < OFF_ROSTER_MIN_ACTIVE) return { rows: [], held: true };
  // Tom 2026-12-07: an inactive non-DNC auto row (autoMatch's off-roster link) does not count as on the roster.
  const linked = new Set(roster.filter((r) => r.active || r.match !== 'auto' || isDnc(r.consent)).map((r) => r.studentId));
  const named = new Set(roster.filter((r) => r.active).map((r) => nameKey(r.firstName, r.lastName)));
  const current = students.filter((s) => !s.graduatedAt);
  const rows = current.filter((s) => !linked.has(s.id) && !named.has(nameKey(s.firstName, s.lastName)));
  return rows.length * 2 > current.length ? { rows: [], held: true } : { rows, held: false };
}

/**
 * Operator 2026-10-14: a matched pair (auto or manual, after `changes`) whose folded first + last name and grade agree
 * takes Elvanto's gender, only when Elvanto says male/female and the YS student differs. Nothing to write = empty.
 */
export function genderFixes<S extends MatchStudent>(roster: LinkRosterRow[], students: S[], changes: MatchChange[] = []):
  { student: S; gender: 'male' | 'female' }[] {
  const byId = new Map(students.map((s) => [s.id, s]));
  const now = new Map(changes.map((c) => [c.personId, c]));
  return roster.flatMap((r) => {
    const s = matchedStudent(r, byId, now);
    if (!s || !r.active || (r.gender !== 'male' && r.gender !== 'female') || s.gender === r.gender) return [];
    return r.grade != null && r.grade === s.grade && nameKey(r.firstName, r.lastName) === nameKey(s.firstName, s.lastName)
      ? [{ student: s, gender: r.gender }] : [];
  });
}

/**
 * The changes to write after a roster push. Resets a dead studentId to none and releases an `auto` row that is no
 * longer an active student (APP-11), then matches `none` (and re-checks `ambiguous`) active student rows by the
 * import's name key (matchFold) with a gender that fits (genderFits); grade breaks a tie. Inactive rows do not count towards a same-name clash. Never changes a live
 * manual/ignored row, or an auto row that is still an active student.
 * I-2 gap 1 (DNC hold): an inactive student row with consent contact/all keeps its auto/ambiguous student (the sticky DNC flag
 * stays on the student, fail closed: a new active same-name row stays unmatched). A released one (none/ambiguous) is re-found by
 * name + gender only (not grade: an inactive row's grade is stale) when exactly one free student fits, even if an active roster row
 * has the same name key (IA-88: the student stays held by a DNC row); while a none/ambiguous DNC row has the name key, an active
 * row with that key is never auto-matched (Y5-S2, fail closed).
 * Tom 2026-12-07 (no consent mark): a non-DNC inactive student row (off the console's roster: not seen in 182 days, or no
 * Youth demographic) keeps its auto student while no ACTIVE row has the name key, and a none/ambiguous one links, after
 * the active rows, when it is the only inactive student row with the key and exactly one free student fits name, gender
 * and grade. An active same-name row releases it (APP-11 B); an admin's manual match of another row releases it too.
 * 2026-12-24 (Link all makes manual matches of inactive rows): the one time a live manual row changes: a non-DNC INACTIVE student row (auto too) lets
 * go of its student once a DNC row has the student's YS name, so the flag reaches the student (that row, or the dnc.ts name check).
 */
export function autoMatch(roster: LinkRosterRow[], students: MatchStudent[]): MatchChange[] {
  const studentIds = new Set(students.map((s) => s.id)), keyById = new Map(students.map((s) => [s.id, dncKey(s.firstName, s.lastName)]));
  const byKey = new Map<string, MatchStudent[]>();
  for (const s of students) {
    if (s.graduatedAt) continue; // r25: a graduated student keeps its match (studentIds) but is never a new candidate
    const k = nameKey(s.firstName, s.lastName);
    byKey.set(k, [...(byKey.get(k) ?? []), s]);
  }
  const eligible = (r: LinkRosterRow) => r.active && r.kind === 'student';
  const dncHold = (r: LinkRosterRow) => !r.active && r.kind === 'student' && isDnc(r.consent);
  const rosterKeyCount = new Map<string, number>();
  const rosterKeyGrade = new Map<string, number>(); // same name AND same grade (the grade tie-break needs it unique)
  for (const r of roster) {
    if (!r.active) continue;
    const k = nameKey(r.firstName, r.lastName);
    rosterKeyCount.set(k, (rosterKeyCount.get(k) ?? 0) + 1);
    rosterKeyGrade.set(`${k}|${r.grade}`, (rosterKeyGrade.get(`${k}|${r.grade}`) ?? 0) + 1);
  }
  const offKeyCount = new Map<string, number>(); // inactive student rows per name key
  for (const r of roster) if (!r.active && r.kind === 'student') { const k = nameKey(r.firstName, r.lastName); offKeyCount.set(k, (offKeyCount.get(k) ?? 0) + 1); }
  // Fail closed: dnc.ts marks an UNLINKED student DNC when any roster row (any kind, active or not) with its name key is DNC;
  // linking it to a non-DNC inactive row would drop that, so such a key never links (security review 7 Dec).
  const dncNameKeys = new Set(roster.filter((r) => isDnc(r.consent)).map((r) => dncKey(r.firstName, r.lastName)));
  const offStudent = (r: LinkRosterRow) => { const k = nameKey(r.firstName, r.lastName);
    return !r.active && r.kind === 'student' && !dncHold(r) && !rosterKeyCount.has(k) && !dncNameKeys.has(dncKey(r.firstName, r.lastName)); };
  const state = roster.map((r) => {
    let studentId = r.studentId;
    let match = r.match;
    if (studentId && !studentIds.has(studentId)) { studentId = null; match = 'none'; }
    if ((match === 'manual' || match === 'auto') && studentId && !r.active && r.kind === 'student' && !isDnc(r.consent) && dncNameKeys.has(keyById.get(studentId)!)) { studentId = null; match = 'none'; }
    if (!eligible(r) && !dncHold(r) && (match === 'auto' || match === 'ambiguous') && !(offStudent(r) && match === 'auto' && studentId)) { studentId = null; match = 'none'; }
    return { r, studentId, match };
  });
  // Students another row still points at (the unique index allows one person per student).
  const taken = new Set(state.filter((x) => x.studentId).map((x) => x.studentId!));
  // Y5-S2: a name key with a released (none/ambiguous) DNC row: an active same-name row never auto-matches (fail closed, IA-5;
  // the admin matches by hand). An `ignored` DNC row does not block.
  const dncKeys = new Set(state.filter((x) => dncHold(x.r) && !x.studentId && (x.match === 'none' || x.match === 'ambiguous'))
    .map((x) => dncKey(x.r.firstName, x.r.lastName)));

  const changes: MatchChange[] = [];
  for (const x of state) {
    const r = x.r;
    let { studentId, match } = x;
    if (dncHold(r) && !studentId && (match === 'none' || match === 'ambiguous')) {
      const k = nameKey(r.firstName, r.lastName); // re-find only: never a tie-break, never a new 'ambiguous'
      const hits = (byKey.get(k) ?? []).filter((s) => genderFits(r.gender, s.gender) && !taken.has(s.id));
      if (hits.length === 1) { studentId = hits[0]!.id; match = 'auto'; taken.add(studentId); }
    } else if (eligible(r) && (match === 'none' || match === 'ambiguous')) {
      const k = nameKey(r.firstName, r.lastName);
      const fits = (byKey.get(k) ?? []).filter((s) => genderFits(r.gender, s.gender));
      const hits = dncKeys.has(dncKey(r.firstName, r.lastName)) ? [] : fits.filter((s) => !taken.has(s.id));
      // B16: grade breaks an ambiguous tie only when exactly one candidate's grade matches (and no other roster row
      // has the same name and grade).
      const sameGrade = fits.filter((s) => r.grade != null && s.grade === r.grade);
      const tie = (rosterKeyCount.get(k) ?? 0) > 1 ? hits.length > 0 : hits.length > 1;
      if (tie && sameGrade.length === 1 && !taken.has(sameGrade[0]!.id) && rosterKeyGrade.get(`${k}|${r.grade}`) === 1) {
        studentId = sameGrade[0]!.id; match = 'auto'; taken.add(studentId);
      } else if (tie) { studentId = null; match = 'ambiguous'; }
      else if (hits.length === 1) { studentId = hits[0]!.id; match = 'auto'; taken.add(studentId); }
      else { studentId = null; match = 'none'; }
    }
    x.studentId = studentId; x.match = match;
  }
  for (const x of state) { // Tom 2026-12-07: inactive student rows, after every active row has had its pick
    const r = x.r, k = nameKey(r.firstName, r.lastName);
    if (!offStudent(r) || x.studentId || x.match !== 'none' || dncKeys.has(dncKey(r.firstName, r.lastName)) || offKeyCount.get(k) !== 1 || r.grade == null) continue;
    const hits = (byKey.get(k) ?? []).filter((s) => genderFits(r.gender, s.gender) && s.grade === r.grade);
    if (hits.length === 1 && !taken.has(hits[0]!.id)) { x.studentId = hits[0]!.id; x.match = 'auto'; taken.add(x.studentId); }
  }
  for (const { r, studentId, match } of state) {
    if (studentId !== r.studentId || match !== r.match) changes.push({ personId: r.personId, studentId, match });
  }
  return changes;
}

// ---------------- Effective check state (spec §5.2) ----------------

export interface CheckState { in: boolean }

/** M1 (operator ruling 2026-10-24): a re-check found an unclear check-in in no room. It counts as landed only with YS evidence:
 *  a later check-out of that person and service (not cancelled/refused), or a services mirror taken after the tap that had
 *  them in. Otherwise it is Not saved and goes again (the open-row unique index stops a duplicate). `outs` = checkOut rows. */
export function checkInLanded(row: OutboxRow, outs: OutboxRow[], services: LinkServiceRow[], servicesTakenAt: string | null): boolean {
  if (!row.personId) return false; // an unsent first-timer has no person yet: nothing to match evidence against
  const st = (row.payload as { serviceTimeId?: unknown }).serviceTimeId;
  if (outs.some((r) => r.type === 'checkOut' && r.personId === row.personId && r.status !== 'cancelled' && r.status !== 'refused'
    && (r.payload as { serviceTimeId?: unknown }).serviceTimeId === st && r.createdAt > row.createdAt)) return true;
  return !!servicesTakenAt && servicesTakenAt > row.createdAt
    && services.some((x) => x.serviceTimeId === st && x.checkedIn.some((p) => p.personId === row.personId));
}

/** X11 (T-21): a sent row still decides for this long after the mirror's takenAt (the two clocks can disagree). */
export const SENT_GRACE_MS = 120_000;

/** One person and one service. `rows` = their checkIn/checkOut rows, newest first. */
export function effectiveCheckState(a: { mirrorIn: boolean; mirrorTakenAt: string | null; rows: OutboxRow[] }): CheckState {
  const newest = a.rows.find((r) => r.status !== 'cancelled' && r.status !== 'refused') ?? null;
  if (newest) {
    const s = newest.status;
    const decides = s === 'pending' || s === 'claimed' || s === 'unclear'
      || (s === 'sent' && (a.mirrorTakenAt == null
        || (newest.resultAt != null && Date.parse(newest.resultAt) + SENT_GRACE_MS > Date.parse(a.mirrorTakenAt))));
    if (decides) return { in: newest.type === 'checkIn' };
  }
  return { in: a.mirrorIn };
}

// ---------------- Flow steps round (lane C): who sees a flow row, and the row's hold state ----------------

/** Resilience H3: a flow row's shown consent flag; an unreadable flow profile (unknown) falls back to the roster's sticky flag. */
export function shownConsent(f: LinkFlowRow, byId: Map<string, LinkRosterRow>): 'ok' | 'contact' | 'all' | 'unknown' {
  if (f.consent === 'ok' || f.consent === 'contact' || f.consent === 'all') return f.consent;
  const r = f.personId ? byId.get(f.personId) : undefined;
  return isDnc(r?.consent) ? r!.consent! as 'contact' | 'all' : f.consent ?? 'unknown';
}
/** C17: a flow row is DO NOT CONTACT when its own flag, its roster row's flag, or its matched student (dnc.ids(): the same student rule
 *  every other screen uses) says so. The one test behind the dncGuard, the sync push and the claim. */
export function flowRowDnc(f: LinkFlowRow, byId: Map<string, LinkRosterRow>, dncStudents?: ReadonlySet<string>): boolean {
  const r = f.personId ? byId.get(f.personId) : undefined;
  return isDnc(shownConsent(f, byId)) || isDnc(r?.consent) || !!(r?.studentId && dncStudents?.has(r.studentId));
}

/** C15/C16: how far back a Complete's hold and the Needs admin list look. */
export const FLOW_KEEP_DAYS = 14;
export const DNC_CANCEL = 'cancelled-by:dnc';
/**
 * The hold on one flow row, from its actions (any types; only completeStep counts), newest first wins.
 * updating = a Complete is waiting, or sent and no flows push since; withAdmin = refused, until the next flows push after its dismissal;
 * null = free. `dismissedAt` = the newest dismissal among the row's actions at or after that Complete. A Complete cancelled by DNC is
 * not a hold (dncHide hides the row while DNC; once lifted the row is free again; only Needs admin keeps the item).
 */
export function flowHold(actions: Pick<OutboxRow, 'type' | 'status' | 'detail' | 'resultAt' | 'createdAt'>[],
  dismissedAt: string | null, pushAt: string | null): 'updating' | 'withAdmin' | null {
  const n = actions.filter((a) => a.type === 'completeStep').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!n) return null;
  const pushedAfter = (t: string | null) => !!pushAt && !!t && Date.parse(pushAt) >= Date.parse(t);
  if (n.status === 'pending' || n.status === 'claimed' || n.status === 'unclear') return 'updating';
  if (n.status === 'sent') return pushedAfter(n.resultAt) ? null : 'updating';
  if (n.status === 'refused') return dismissedAt && pushedAfter(dismissedAt) ? null : 'withAdmin';
  return null;
}
