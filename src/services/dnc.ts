// R1 (LINK_REV 6): DO NOT CONTACT. A student is DNC when a link_roster row matched to it (studentId) carries consent
// 'contact' or 'all', or (L2, design 1.4, fail closed) has no matched row and a namesake roster row (inactive/ignored too) is DNC. An inactive row counts too (resilience H3): a person dropped from one roster push keeps the last
// known flag instead of getting their phones back (kept by autoMatch's DNC hold, I-2 gap 1). Every student-shaped response gets `dnc`, and a
// non-admin/oversight login gets mobile / parentPhone stripped to null for a DNC student.
import { isDnc } from '../core/link-contract';
import { can, canAccessGrade, canSeeDncPhones, cohortScoped, type StructureScope } from './access-control';
import { brisbaneToday, consentFriday, consentPending, dncKey, isConsentStep, peopleFlowNames } from './link-rules';
import { nameKey } from './name-key';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import type { ILinkIntakeRepository } from '../repositories/interfaces/link-intake.repository';
import type { ISettingsRepository, IStudentRepository } from '../repositories/interfaces/entity-repositories';
import type { Actor } from '../core/entities/user';
import type { Consent, LinkRosterRow } from '../core/link-types';

// Y6c: the DNC flag above only reaches a student through a matched roster row, so DNC is fully on once the roster was
// pushed and no active roster student is still unmatched (none / ambiguous). Not in YS (ignored) is a decision, not a gap.
export const toMatch = (r: Pick<LinkRosterRow, 'active' | 'kind' | 'match'>) => r.active && r.kind === 'student' && (r.match === 'none' || r.match === 'ambiguous');
export function dncFullyOn(rosterPushed: boolean, rows: Pick<LinkRosterRow, 'active' | 'kind' | 'match'>[]): boolean {
  return rosterPushed && !rows.some(toMatch);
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

// Rev 30 (consent buckets, spec 2026-12-07): display only. Where an unmarked student's No consent mark tile belongs; first match wins.
export type NcBucket = 'needsConsent' | 'needsLink' | 'inactive' | 'notSeen' | 'leader';
export interface Nc { bucket: NcBucket; nsId?: string }
export function noConsentBucket(i: { m: Pick<LinkRosterRow, 'kind' | 'active' | 'category'> | null; att: number;
  namesakes: Pick<LinkRosterRow, 'personId' | 'kind' | 'active'>[] }): Nc {
  const { m, att, namesakes } = i;
  const nsId = !m && namesakes.length === 1 ? namesakes[0]!.personId : undefined; // the ONE namesake, for the by-name Elvanto button
  const out = (bucket: NcBucket): Nc => (nsId ? { bucket, nsId } : { bucket });
  if (m ? m.kind === 'leader' : namesakes.some((n) => n.kind === 'leader') && !namesakes.some((n) => n.kind === 'student')) return out('leader');
  if (m?.active && /^inactive$/i.test((m.category ?? '').trim()) && att === 0) return out('inactive');
  if (m?.active) return out('needsConsent');
  if (!m && namesakes.some((n) => n.kind === 'student' && n.active)) return out('needsLink');
  if (att === 0) return out('notSeen');
  return out(m ? 'needsConsent' : 'needsLink');
}
// Design 1.2: keep = admin/oversight, scoped = any other login with student:read:sensitive in scope, none = no numbers at all.
export type PhoneClass = 'keep' | 'scoped' | 'none';
export function phonesVisible(state: ContactState, cls: PhoneClass, hideUnmarked: boolean): boolean {
  if (cls === 'keep') return true;
  if (cls === 'none') return false;
  return state === 'ok' || state === 'assumed' || (state === 'unmarked' && !hideUnmarked);
}

// L2 (design 1.3): a student's contact state with what the profile line shows. Derived at read time, never stored.
export interface Contact { state: ContactState; /** waiting (a): the consent Friday YYYY-MM-DD; else null */ until: string | null;
  consentOn: string | null; notReceivedOn: string | null; dncSince: string | null;
  /** when the row it came from was last confirmed by a roster push (confirmedAt); stale = over 27 h old (the 3-hourly roster plus the 24 h facts cache) */ asOf: string | null; stale: boolean;
  /** dnc came from the name-key rule (1.4): no matched row, a namesake roster row is DNC */ byName: boolean }
export interface DncScope { grade: number | null; gender?: string | null }
// Any student-shaped object; only a mobile / parentPhone key that is present is nulled. `scope` (the Students list and get) switches on
// the `none` rule (design 1.2: no student:read:sensitive, or a grade/quad login outside its grades); every other caller passes none.
export type DncMark = <T extends object>(o: T, studentId: string | null | undefined, scope?: DncScope) => T & { dnc: boolean; contact: ContactState; elvantoId?: string | null };
export interface Dnc {
  forActor(actor: Actor): Promise<DncMark>;
  /** Every student id in state dnc (matched DNC rows and the name-key hits). */ ids(): Promise<Set<string>>;
  contact(studentId: string, now?: number): Promise<Contact>;
  /** The design 1.2 cell for this login and student: the numbers show (and may be edited, T-1). */
  phonesFor(actor: Actor, student: { id: string; grade: number | null; gender?: string | null }): Promise<boolean>;
  /** Rev 30: the bucket of every unmarked, non-graduated student (display only). */ ncMap(): Promise<Map<string, Nc>>;
  /** Rev 34: the state of every linked student by Elvanto person (graduated ones too), and how many current students are not linked. No names. */
  linkedStates(): Promise<{ people: { personId: string; state: ContactState }[]; unlinked: { attended: number; other: number };
    /** Rev 35: Elvanto people with no YS student on purpose: a leader, or marked Not in YS on Matching. */
    notLinked: { personId: string; why: 'leader' | 'notInYs' }[];
    /** Rev 37: Elvanto people held as do not contact ('contact' or 'all') who have no YS student: any kind, active or not (archived in Elvanto = not active). */
    dncOnly: string[] }>;
  /** Rev 30: the matched roster row's category (active or not), null = none. */ category(studentId: string): Promise<string | null>;
}
export interface DncDeps {
  /** Without rosterAsOf a row's own updatedAt is its age: older than the truth, never fresher. */
  link?: Pick<ILinkRepository, 'roster'> & Partial<Pick<ILinkRepository, 'flows' | 'rosterAsOf'>>;
  intake?: Pick<ILinkIntakeRepository, 'rows'>;
  students?: Pick<IStudentRepository, 'findAll'>;
  settings?: Pick<ISettingsRepository, 'getSettings'>;
  /** L5 seam (design 1.6): the students of matched new-person records; unset here (empty). */
  newPeople?: { waitingStudentIds(): Promise<Set<string>> };
}
// A full push stamps only the rows it changes, but it carried every row that is still active, so those were confirmed when it was taken.
// An inactive row was not in it: its own stamp (the drop) stands.
const confirmedAt = (r: LinkRosterRow, takenAt: string | null) =>
  (r.active && takenAt && Date.parse(takenAt) > Date.parse(r.updatedAt) ? takenAt : r.updatedAt);
const STALE_MS = 27 * 3_600_000;
const TTL_MS = 60_000;

interface Entry { attended: boolean; contact: Omit<Contact, 'stale'>; elvantoId: string | null; /** rev 30 */ category: string | null; nc: Nc | null; /** L2 T23: the student's own grade and gender (null = not a known student) */ who: { grade: number | null; gender: string | null } | null }
interface Loaded { byId: Map<string, Entry>; dncIds: Set<string>; hideUnmarked: boolean; structure: StructureScope; studentsWired: boolean;
  /** a student findAll did not return (graduated): its matched row only */ other(id: string): Entry }

/** Every dep is optional for test constructors: no link = nobody is DNC; no students = no name-key hits and every id is known. */
export function makeDnc(d: DncDeps = {}): Dnc & { roster(): Promise<LinkRosterRow[]> } {
  // ponytail: per-instance 60 s cache + in-flight dedupe, four reads per 60 s; fold into the W0 hub read if pool pressure returns.
  const cached = <T>(read: () => Promise<T>) => {
    let cache: { at: number; p: Promise<T> } | null = null;
    return () => {
      const now = Date.now();
      if (!cache || now - cache.at > TTL_MS) {
        const entry = { at: now, p: read() };
        cache = entry;
        entry.p.catch(() => { if (cache === entry) cache = null; }); // a failed read is not cached (fail closed: the caller's request fails)
      }
      return cache.p;
    };
  };
  const read = cached(async () => (d.link?.rosterAsOf ? d.link.rosterAsOf() : { rows: d.link ? await d.link.roster() : [], takenAt: null }));
  const rows = async () => (await read()).rows;
  const load = cached(async (): Promise<Loaded> => {
    // F-08: no read here is caught and treated as empty; any failure rejects the whole load.
    const [{ rows: roster, takenAt }, flows, consentRows, students, settings, newWaiting] = await Promise.all([read(), d.link?.flows ? d.link.flows() : [],
      d.intake ? d.intake.rows('consent') : [], d.students ? d.students.findAll() : [], d.settings ? d.settings.getSettings() : null,
      d.newPeople ? d.newPeople.waitingStudentIds() : new Set<string>()]);
    const cfg = settings?.ministryConfig ?? MINISTRY_CONFIG_DEFAULTS, site = cfg.structure, t = new Date();
    const people = peopleFlowNames(flows.map((f) => f.flowName), brisbaneToday(t, site.timeZone), cfg.elvanto?.peopleFlowPrefix ?? '');
    const byStudent = new Map(roster.filter((r) => r.studentId).map((r) => [r.studentId!, r]));
    const dncByKey = new Map(roster.filter((r) => isDnc(r.consent)).map((r) => [dncKey(r.firstName, r.lastName), r]));
    const namesakes = new Map<string, LinkRosterRow[]>(); // rev 30: unmatched roster rows by name key, any kind, active or not
    for (const r of roster) if (!r.studentId) { const k = nameKey(r.firstName, r.lastName); namesakes.set(k, [...(namesakes.get(k) ?? []), r]); }
    const entry = (id: string, names: { firstName: string; lastName: string; grade: number | null; gender: string | null;
      svcAttended?: number; grpAttended?: number; prevSvcAttended?: number; prevGrpAttended?: number } | null): Entry => {
      const m = byStudent.get(id), flag = m ? m.consent ?? 'unknown' : null;
      const hit = !m && names ? dncByKey.get(dncKey(names.firstName, names.lastName)) : undefined;
      // waiting (a): a New People consent-step row of the matched person still inside its consent week
      const f = m ? flows.find((x) => x.personId === m.personId && isConsentStep(x, people)
        && consentPending({ personId: x.personId, consent: flag, due: x.due, textedOn: x.textedOn }, consentRows, t, site)) : undefined;
      const state = contactState({ flag, nameDnc: !!hit, notReceivedOn: m?.notReceivedOn ?? null, pending: !!f, newWaiting: newWaiting.has(id) });
      const src = m ?? hit;
      const att = (names?.svcAttended ?? 0) + (names?.grpAttended ?? 0) + (names?.prevSvcAttended ?? 0) + (names?.prevGrpAttended ?? 0);
      const nc = names && state === 'unmarked' ? noConsentBucket({ m: m ?? null, att, namesakes: m ? [] : namesakes.get(nameKey(names.firstName, names.lastName)) ?? [] }) : null;
      return { attended: att > 0, nc, category: m?.category ?? null, who: names ? { grade: names.grade, gender: names.gender } : null, elvantoId: m?.personId ?? null, contact: { state, until: state === 'waiting' && f ? consentFriday(f.due, f.textedOn, site.serviceDayOfWeek) : null,
        consentOn: m?.consentOn ?? null, notReceivedOn: m?.notReceivedOn ?? null, dncSince: src?.dncSince ?? null, asOf: src ? confirmedAt(src, takenAt) : null, byName: !!hit } };
    };
    const byId = new Map(students.map((s) => [s.id, entry(s.id, s)]));
    const dncIds = new Set([...byId].filter(([, e]) => e.contact.state === 'dnc').map(([id]) => id));
    for (const [id, r] of byStudent) if (!byId.has(id) && isDnc(r.consent)) dncIds.add(id);
    return { byId, dncIds, hideUnmarked: cfg.hideUnmarkedPhones ?? false, structure: site, studentsWired: !!d.students, other: (id) => entry(id, null) };
  });
  const entryOf = (L: Loaded, id: string) => L.byId.get(id) ?? L.other(id);
  // Design 1.2/1.3: keep (L2 T23: L1's per-student canSeeDncPhones on the grade and gender load() holds, never scope's; never for a
  // student load() does not know) > none (scope passed and today's phonesHidden rule) > scoped. No students wired (test constructors): seesAll only.
  const keepOf = (L: Loaded, actor: Actor, id: string) => {
    if (!L.studentsWired) return canSeeDncPhones(actor);
    const who = L.byId.get(id)?.who;
    return !!who && canSeeDncPhones(actor, who, L.structure);
  };
  const classOf = (L: Loaded, actor: Actor, id: string, scope?: DncScope): PhoneClass =>
    keepOf(L, actor, id) ? 'keep'
      : scope && (!can(actor, 'student:read:sensitive') || (cohortScoped(actor) && !canAccessGrade(actor, scope.grade, L.structure))) ? 'none'
        : 'scoped';
  return {
    roster: rows,
    async ncMap() { return new Map([...(await load()).byId].flatMap(([id, e]) => (e.nc ? [[id, e.nc] as const] : []))); },
    async linkedStates() {
      const L = await load(), all = await rows(), un = [...L.byId.values()].filter((e) => !e.elvantoId), attended = un.filter((e) => e.attended).length;
      return { people: all.flatMap((r) => (r.studentId ? [{ personId: r.personId, state: entryOf(L, r.studentId).contact.state }] : [])), unlinked: { attended, other: un.length - attended },
        notLinked: all.flatMap((r): { personId: string; why: 'leader' | 'notInYs' }[] => (r.studentId ? [] : r.match === 'ignored' ? [{ personId: r.personId, why: 'notInYs' }] : r.active && r.kind === 'leader' ? [{ personId: r.personId, why: 'leader' }] : [])),
        dncOnly: all.filter((r) => !r.studentId && isDnc(r.consent)).map((r) => r.personId) };
    },
    async category(studentId) { return entryOf(await load(), studentId).category; },
    async ids() { return new Set((await load()).dncIds); },
    async contact(studentId, now = Date.now()) {
      const c = entryOf(await load(), studentId).contact;
      return { ...c, stale: !!c.asOf && now - Date.parse(c.asOf) > STALE_MS };
    },
    async phonesFor(actor, s) {
      const L = await load();
      return phonesVisible(entryOf(L, s.id).contact.state, classOf(L, actor, s.id, s), L.hideUnmarked);
    },
    async forActor(actor) {
      const L = await load();
      return <T extends object>(o: T, studentId: string | null | undefined, scope?: DncScope) => {
        const e = studentId ? entryOf(L, studentId) : null, state: ContactState = e ? e.contact.state : 'unmarked';
        const cls = studentId ? classOf(L, actor, studentId, scope) : 'scoped';
        const out = { ...o, dnc: state === 'dnc', contact: state, ...(cls === 'keep' ? { elvantoId: e?.elvantoId ?? null } : {}) };
        if (phonesVisible(state, cls, L.hideUnmarked)) return out;
        return { ...out, ...('mobile' in o && { mobile: null }), ...('parentPhone' in o && { parentPhone: null }), ...('parentName' in o && { parentName: null }) } as T & { dnc: boolean; contact: ContactState };
      };
    },
  };
}
