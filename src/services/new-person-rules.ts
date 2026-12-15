// L5 (G1): pure rules for the new person record. No I/O; every function is a unit-test seam (L5-design 4).
import { createHash } from 'node:crypto';
import { gradeBands, quadLabelFor } from '../core/types/enums';
import type { NoticeQuad } from '../core/entities/notice';
import type { NewPerson, NewPersonGender, NewPersonLeader } from '../core/entities/new-person';
import type { Actor } from '../core/entities/user';
import type { MinistryConfig } from '../core/ministry-config';
import type { Leader } from '../core/entities/leader';
import { cohortScoped, quadGenderOf, quadGradesOf, seesAll, type StructureScope } from './access-control';
import { brisbaneHHMM, brisbaneToday, genderFits, nameKey, peopleFlowNames, serviceDay, addDays, weekdayOf } from './link-rules';
import type { LinkFlowRow, LinkRosterRow } from '../core/link-types';
import { isDnc } from '../core/link-contract';
import { computeTerms, saturdayOf } from './terms';

/** End of night: the Home list opens at this site time on the service day. */
export const NIGHT_FROM = '20:00';
export const NAME_KEEP_DAYS = 30;
export const RECORD_KEEP_DAYS = 400;
export const NUDGE_FROM = '08:00';
export const NUDGE_TO = '11:59';
/** End of night: no follow-up push from this site time (the next day's cut-off takes over). */
export const FOLLOW_TO = '21:00';
export const STATS_PEOPLE_MAX = 100;
export const UNMATCHED_CANDIDATES_MAX = 10;
export const NEWP_PUSH_WAIT_MS = 2000;

export interface NewPersonCard {
  id: string; firstName: string; grade: number; quads: NoticeQuad[];
  state: 'early' | 'sent' | 'matched'; returning: boolean; createdAt: string;
  /** IA-116: an unmatched record whose name a DNC roster row holds (firstName is then ''); a matched one gets it from dnc.forActor. */
  dnc?: boolean;
  onWay: { leaderId: string; name: string; how: NewPersonLeader['how'] }[]; // live rows, oldest first
}
export interface QuadStats { quad: NoticeQuad; label: string; lastWeek: number; term: number; returning: number; notConnected: number }
/** End of night: one line of the Home list. name '' = no name may be shown (never why). */
export interface NightRow { id: string; name: string; grade: number; gender: NewPersonGender; quads: NoticeQuad[]; leaderId: string | null }
export interface NewPeopleSummary { quads: QuadStats[]; tonight: { n: number; names: string[] }; night?: { tonight: boolean; rows: NightRow[] } }
export interface NewPeopleStats { quads: (QuadStats & { people: (NewPersonCard & { flows: { flowName: string; stepName: string }[] })[] })[] }
export interface UnmatchedRow {
  id: string; firstName: string; grade: number; gender: NewPersonGender; sentAt: string;
  candidates: { personId: string; name: string; grade: number | null }[];
}

/** The form's m/f (the HTTP edge) as the stored gender. */
export const longGender = (g: 'm' | 'f' | null): NewPersonGender => (g === 'f' ? 'female' : g === 'm' ? 'male' : null);

/** G1-1: the quads a record belongs to. A gender = one quad; null = both quads of the bracket (b first); outside both bands = []. */
export function newPersonQuads(grade: number, gender: NewPersonGender, structure?: StructureScope): NoticeQuad[] {
  const { junior, senior } = gradeBands(structure);
  const pair: NoticeQuad[] = junior.includes(grade) ? ['b79', 'g79'] : senior.includes(grade) ? ['b1012', 'g1012'] : [];
  return gender == null ? pair : pair.filter((q) => (gender === 'female') === q.startsWith('g'));
}

/** G1-8: an early record (never sent) is dead from midnight site time after the day it was made. */
export function isExpired(rec: Pick<NewPerson, 'sentAt' | 'createdAt'>, now: Date, tz: string): boolean {
  return rec.sentAt === null && brisbaneToday(new Date(rec.createdAt), tz) < brisbaneToday(now, tz);
}

/** L5-1: sha256 hex of the folded first + last name (equality match only). */
export function nameKeyHash(first: string, last: string): string {
  return createHash('sha256').update(nameKey(first, last)).digest('hex');
}

/** L5-design 7.1. myLive = the actor's leaderId holds a live row on the record. */
export function canSeeNewPerson(actor: Actor, quads: readonly NoticeQuad[], myLive: boolean): boolean {
  if (seesAll(actor)) return true;
  if (cohortScoped(actor)) return !!actor.quad && quads.includes(actor.quad as NoticeQuad);
  if (actor.role === 'leader') return myLive;
  return false;
}

/** Active, and for one of the record's quads: gender fits and the leader's grades meet the quad's bracket ([] fails). */
export function assignable(leader: Pick<Leader, 'active' | 'gender' | 'grades'>, quads: readonly NoticeQuad[], structure?: StructureScope): boolean {
  if (!leader.active) return false;
  return quads.some((q) => leader.gender === quadGenderOf(q) && leader.grades.some((g) => quadGradesOf(q, structure).includes(g)));
}

/** End of night: the service day the list is about: today from NIGHT_FROM, else the last one before today. */
export function listDay(now: Date, tz: string, svcDow: number): string {
  const today = brisbaneToday(now, tz), back = (weekdayOf(today) - svcDow + 7) % 7;
  return addDays(today, back || brisbaneHHMM(now.toISOString(), tz) >= NIGHT_FROM ? -back : -7);
}
/** The person's row in the newest New People flow they are in (this year's before last year's). */
export function newPeopleRow(flows: LinkFlowRow[], personId: string | null, today: string, mc: Pick<MinistryConfig, 'elvanto'>): LinkFlowRow | undefined {
  // `?.`: as peoplePrefix in link.service (a json-mode settings file is never re-parsed)
  for (const name of peopleFlowNames(flows.map((f) => f.flowName), today, mc.elvanto?.peopleFlowPrefix ?? '')) {
    const row = flows.find((f) => !!personId && f.personId === personId && f.flowName === name);
    if (row) return row;
  }
  return undefined;
}

/** A row left from an earlier visit: in the flow of a year before the form, due before the form's service day. The new visit's row is still to
 *  come. Somebody added in December and still in that year's flow in January is due later, so they are not caught. */
export const fromEarlierVisit = (row: LinkFlowRow, came: string) =>
  !!row.due && row.due < came && !row.flowName.includes(came.slice(0, 4));

/** A leader row not let go. */
export const isLive = (r: NewPersonLeader) => r.letGoAt === null;
/** The one pick that counts per record: the newest live one. A second is left by two logins at once, or a crash; settlePicks drops it. */
export function newestPicks(rows: NewPersonLeader[]): Map<string, NewPersonLeader> {
  const out = new Map<string, NewPersonLeader>(), key = (r: NewPersonLeader) => r.createdAt + r.leaderId;
  for (const r of rows) {
    const o = out.get(r.newPersonId);
    if (r.how === 'pick' && isLive(r) && (!o || key(r) > key(o))) out.set(r.newPersonId, r);
  }
  return out;
}

/** The current term's first week (valid service dates, as aggregates.ts); null = no current term (every record counts). */
export function termStart(termDates: string[], termGapDays: number, svcDow: number): string | null {
  return computeTerms(termDates.map((d) => saturdayOf(d, svcDow)), termGapDays).current?.startDate ?? null;
}
/** A record is in the current term when its service week starts on or after the term's first week (the term runs to now). */
export function inTermOf(r: Pick<NewPerson, 'createdAt'>, start: string | null, tz: string, svcDow: number): boolean {
  return !start || saturdayOf(serviceDay(new Date(r.createdAt), tz), svcDow) >= start;
}

/**
 * L5-design 8.1, one entry per quad present in the records. A record counts in each of its quads. Dates are service days
 * (site time, a 00:30 check-in counts to the night before). termDates = the valid service session dates; the current term
 * runs from its first week to now. No current term: every record counts.
 */
export function quadStats(records: NewPerson[], rows: NewPersonLeader[], now: Date, tz: string, termDates: string[], termGapDays: number,
  svcDow: number, structure?: StructureScope): QuadStats[] {
  const liveOf = new Set(rows.filter(isLive).map((r) => r.newPersonId));
  const start = termStart(termDates, termGapDays, svcDow);
  const lastWeek = addDays(saturdayOf(serviceDay(now, tz), svcDow), -7);
  const out = new Map<NoticeQuad, QuadStats>();
  for (const r of records) {
    const wk = saturdayOf(serviceDay(new Date(r.createdAt), tz), svcDow);
    const inTerm = inTermOf(r, start, tz, svcDow), connected = liveOf.has(r.id);
    for (const q of newPersonQuads(r.grade, r.gender, structure)) {
      const s = out.get(q) ?? { quad: q, label: quadLabelFor(q), lastWeek: 0, term: 0, returning: 0, notConnected: 0 };
      out.set(q, s);
      if (connected && wk === lastWeek) s.lastWeek++;
      if (connected && inTerm) { s.term++; if (r.returning) s.returning++; }
      if (!connected && inTerm && r.sentAt) s.notConnected++;
    }
  }
  return [...out.values()];
}

export interface MatchStep { id: string; personId?: string; studentId?: string; returning?: boolean }

/**
 * L5-design 5.6 + IA-101. For each pending record (sent, no student): 1. find the person (when personId is null) among active
 * student roster rows with the same name key, a fitting gender, a grade in the record's band (or no grade), not the person of
 * another record; one = take it, more = keep those with the record's grade, one left = take it, else no step. 2. find the
 * student (when the person is known): the roster row's student, if it exists; returning = the student is older than the record.
 * `taken` = every record's personId; each step adds its person, so two records with one name key never share a person.
 * A DNC roster row (inactive too) holding the name key, other than the single pick, blocks the person step (fail closed, as
 * autoMatch Y5-S2). The student step band-checks the student's own grade too (a null-grade roster row says nothing).
 * ponytail: a new person with the same folded full name, gender and band as one existing roster student is taken as that
 * student (the risk autoMatch already accepts); a salted or admin-confirmed match if that ever bites. A wrong match has no
 * undo (leaders are removed by hand in student detail); an admin unlink is the upgrade path.
 */
export function planMatches(pending: NewPerson[], roster: LinkRosterRow[], students: { id: string; createdAt: string; grade: number | null }[],
  taken: Set<string>, structure?: StructureScope): MatchStep[] {
  const byPerson = new Map(roster.map((r) => [r.personId, r]));
  const studentById = new Map(students.map((s) => [s.id, s]));
  const keyOf = new Map(roster.map((r) => [r.personId, nameKeyHash(r.firstName, r.lastName)]));
  const out: MatchStep[] = [];
  for (const rec of pending) {
    if (!rec.sentAt || rec.studentId) continue;
    const step: MatchStep = { id: rec.id };
    const quads = newPersonQuads(rec.grade, rec.gender, structure);
    const fits = (grade: number | null) => grade === null || newPersonQuads(grade, rec.gender, structure).some((q) => quads.includes(q));
    let personId = rec.personId;
    if (!personId && rec.nameKey) {
      const hits = roster.filter((r) => r.active && r.kind === 'student' && !taken.has(r.personId) && genderFits(rec.gender, r.gender)
        && fits(r.grade) && keyOf.get(r.personId) === rec.nameKey);
      const pick = hits.length === 1 ? hits : hits.filter((r) => r.grade === rec.grade);
      const dncHeld = pick.length === 1 && roster.some((r) => r.personId !== pick[0]!.personId && isDnc(r.consent) && keyOf.get(r.personId) === rec.nameKey);
      if (pick.length === 1 && !dncHeld) { personId = step.personId = pick[0]!.personId; taken.add(personId); }
    }
    const sid = personId ? byPerson.get(personId)?.studentId : null;
    const student = sid ? studentById.get(sid) : undefined;
    if (student && fits(student.grade)) { step.studentId = student.id; step.returning = student.createdAt < rec.createdAt; }
    if (step.personId || step.studentId) out.push(step);
  }
  return out;
}

/** Repo rule (DNC): a roster row (inactive too) marked Do Not Contact is the record's matched person, whatever its name is now, or
 *  holds its name key: nothing names the record. */
export function dncHolds(roster: RosterName[], rec: Pick<NewPerson, 'nameKey' | 'personId'>): boolean {
  return roster.some((r) => isDnc(r.consent) && ((!!rec.personId && r.personId === rec.personId)
    || (!!rec.nameKey && nameKeyHash(r.firstName, r.lastName) === rec.nameKey)));
}
export type RosterName = Pick<LinkRosterRow, 'personId' | 'firstName' | 'lastName' | 'consent'>;

export interface NameReads {
  roster(): Promise<RosterName[]>;
  dncIds(): Promise<Set<string>>;
  studentFirstName(id: string): Promise<string | null | undefined>;
}
/** The one rule for the name a feed row or push may carry (step-6 thermo #1). '' = not yet: an early record has no
 *  surname, so no DNC check (IA-114). null = no name: a DNC-held person or name key (IA-116), a DNC student (repo rule) or no
 *  name at all; a push skips the item, a feed row shows the grade only. A matched record shows the student's name. */
export async function shownNewPersonName(rec: NewPerson, r: NameReads): Promise<string | null> {
  if (!rec.sentAt) return '';
  if ((rec.nameKey || rec.personId) && dncHolds(await r.roster(), rec)) return null;
  if (rec.studentId && (await r.dncIds()).has(rec.studentId)) return null;
  return (rec.studentId ? await r.studentFirstName(rec.studentId) : rec.firstName) || null;
}
/** A feed or push body: first name + grade, or the grade alone. */
export const newPersonBody = (name: string | null, label: string, grade: number) => (name ? `${name}, ` : '') + `${label} ${grade}`;
