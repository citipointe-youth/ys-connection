// R1 (LINK_REV 6): DO NOT CONTACT. A student is DNC when a link_roster row matched to it (studentId) carries consent
// 'contact' or 'all'. An inactive row counts too (resilience H3): a person dropped from one roster push keeps the last
// known flag instead of getting their phones back (kept by autoMatch's DNC hold, I-2 gap 1). Every student-shaped response gets `dnc`, and a
// non-admin/oversight login gets mobile / parentPhone stripped to null for a DNC student.
import { isDnc } from '../core/link-contract';
import { canSeeDncPhones } from './access-control';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import type { Actor } from '../core/entities/user';
import type { Consent, LinkRosterRow } from '../core/link-types';

// Y6c: the DNC flag above only reaches a student through a matched roster row, so DNC is fully on once the roster was
// pushed and no active roster student is still unmatched (none / ambiguous). Not in YS (ignored) is a decision, not a gap.
export function dncFullyOn(rosterPushed: boolean, rows: Pick<LinkRosterRow, 'active' | 'kind' | 'match'>[]): boolean {
  return rosterPushed && !rows.some((r) => r.active && r.kind === 'student' && (r.match === 'none' || r.match === 'ambiguous'));
}

// L2 (design 1.1): one contact state per student, derived at read time, never stored. Precedence dnc > ok > assumed > waiting > unmarked.
// flag = the student's MATCHED roster row's consent ('unknown' when that row has none); null = no matched row, the only case a name hit counts.
export type ContactState = 'dnc' | 'ok' | 'assumed' | 'waiting' | 'unmarked';
export function contactState(i: { flag: Consent | null; nameDnc: boolean; notReceivedOn: string | null; pending: boolean; newWaiting: boolean }): ContactState {
  if (isDnc(i.flag) || (i.flag === null && i.nameDnc)) return 'dnc';
  if (i.flag === 'ok') return 'ok';
  if (i.flag !== null && i.notReceivedOn) return 'assumed';
  return i.pending || i.newWaiting ? 'waiting' : 'unmarked';
}
// Design 1.2: keep = admin/oversight, scoped = any other login with student:read:sensitive in scope, none = no numbers at all.
export type PhoneClass = 'keep' | 'scoped' | 'none';
export function phonesVisible(state: ContactState, cls: PhoneClass, hideUnmarked: boolean): boolean {
  if (cls === 'keep') return true;
  if (cls === 'none') return false;
  return state === 'ok' || state === 'assumed' || (state === 'unmarked' && !hideUnmarked);
}

// Any student-shaped object; only a mobile / parentPhone key that is present is nulled.
export type DncMark = <T extends object>(o: T, studentId: string | null | undefined) => T & { dnc: boolean };
export interface Dnc { forActor(actor: Actor): Promise<DncMark>; /** Every DNC student id (the same cached set forActor uses). */ ids(): Promise<Set<string>> }
/** Rev 28 (E): what the roster last said about a student's consent. asOf = the roster push time (the values can be up to 24 h older, from the console's facts cache). */
export interface ConsentStatus { state: 'on-file' | 'not-received' | 'none' | 'unknown'; consentOn: string | null; notReceivedOn: string | null;
  asOf: string | null; /** asOf is over 27 h old: the 3-hourly roster plus the 24 h facts cache. */ stale: boolean }
const STALE_MS = 27 * 3_600_000;

const TTL_MS = 60_000;

/** No `link` (test constructors) = nobody is DNC. */
/** Rev 28 (E): also the consent status of one student, and the one 60 s cached roster read (reused by the intake service). */
export function makeDnc(link?: Pick<ILinkRepository, 'roster'>): Dnc & { roster(): Promise<LinkRosterRow[]>; consentStatus(studentId: string, now?: number): Promise<ConsentStatus> } {
  // ponytail: per-instance 60 s cache + in-flight dedupe, so a consent change reaches the strip
  // within a minute. Clear it from the roster push if that lag ever matters.
  let cache: { at: number; rows: Promise<LinkRosterRow[]> } | null = null;
  function rows(): Promise<LinkRosterRow[]> {
    if (!link) return Promise.resolve([]);
    const now = Date.now();
    if (!cache || now - cache.at > TTL_MS) {
      const p = link.roster();
      const entry = { at: now, rows: p };
      cache = entry;
      p.catch(() => { if (cache === entry) cache = null; }); // a failed read is not cached
    }
    return cache.rows;
  }
  const ids = async () => new Set((await rows()).filter((r) => r.studentId && isDnc(r.consent)).map((r) => r.studentId as string));
  return {
    ids,
    roster: rows,
    async consentStatus(studentId, now = Date.now()) {
      const r = studentId ? (await rows()).find((x) => x.studentId === studentId) : undefined; // student_id is unique; an inactive row counts, as DNC does
      if (!r) return { state: 'unknown', consentOn: null, notReceivedOn: null, asOf: null, stale: false };
      const consentOn = r.consentOn ?? null, notReceivedOn = r.notReceivedOn ?? null;
      // the flag is read first: all = none whatever the dates; unknown/missing = unknown, unless only a Not Received date exists (seam I1)
      const state: ConsentStatus['state'] = r.consent === 'all' ? 'none' : !r.consent || r.consent === 'unknown' ? (notReceivedOn && !consentOn ? 'not-received' : 'unknown')
        : consentOn ? 'on-file' : notReceivedOn ? 'not-received' : r.consent === 'ok' ? 'unknown' : 'none'; // ok = a consent date exists, so none delivered means unknown
      return { state, consentOn, notReceivedOn, asOf: r.updatedAt, stale: now - Date.parse(r.updatedAt) > STALE_MS };
    },
    async forActor(actor) {
      const set = await ids();
      const keep = canSeeDncPhones(actor);
      return <T extends object>(o: T, studentId: string | null | undefined) => {
        const dnc = !!studentId && set.has(studentId);
        if (!dnc || keep) return { ...o, dnc };
        return { ...o, dnc, ...('mobile' in o && { mobile: null }), ...('parentPhone' in o && { parentPhone: null }) } as T & { dnc: boolean };
      };
    },
  };
}
