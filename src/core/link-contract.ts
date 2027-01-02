import { z } from 'zod';
import { stripHidden } from './validation/text';

// Step 0 of the YS Connection <-> Elvanto Sync Console link (spec docs/superpowers/specs/2026-10-11-elvanto-link-contract.md).
// Shapes only: no routes, no services. Fixtures: src/tests/fixtures/elvanto-link/ (11.1 keeps a byte copy).
// A shape change bumps LINK_CONTRACT_VERSION, the fixtures and the manifest, and is copied to 11.1 in the same session.
// (v1 was amended in place on 2026-10-12, operator decisions 9-13, before any release: no bump for that.)
export const LINK_CONTRACT_VERSION = 1;
// Each side sends its LINK_REV in the claim. Revs 2-13 (2026-10-12 to 2026-10-20) each added optional fields only; their
// history is in docs/HISTORY.md and the 2026-10-11 contract spec. X-1 (review 2026-10-19): both sides run 12 and the app
// refuses a claim from a console below MIN_CONSOLE_REV with 409 LINK_CONTRACT_MISMATCH, so no field is gated on a rev any
// more. Rev 12 (C01): a claim also re-hands this console's OWN still-leased rows (reclaimed: true), so a claim reply the
// console lost (its 15 s timeout while the app committed the lease) never strands rows for the 600 s lease.
// Rev 13 (Service Visits): a flows row may carry serviceVisits; MIN_CONSOLE_REV stays 12 so a rev-12 console still works.
// Rev 14 (multi-location): claim reply may carry site
// Rev 15 (L7, 2026-10-21): the recheck type: the admin asks the console to re-run an unclear save's own read/confirm check
// (read only, never a write). Optional capability: an older console never lists it, so it is never leased one.
// Rev 15 (round 2026-10-21 L2, multi-name forms): an unlinked consent row may carry formName and linkedIds; a consentLink
// ADDS its person to the form (null unlinks them all). MIN_CONSOLE_REV stays 12.
// A future rev: bump LINK_REV here and in 11.1; raise MIN_CONSOLE_REV only once every console runs it.
// Rev 16 (Connection Audit, 2026-10-22): push kind `audit` (Connection Audit sources). MIN_CONSOLE_REV stays 12: an
// older console simply never pushes it.
// Rev 17 (console module alignment, 2026-10-22): claim reply may carry modules (this app's resolved module switches, values only).
// MIN_CONSOLE_REV stays 12: an older console strips the key; a rev-17 console against a rev-16 app sees no key = modules unknown.
// Rev 18 (bus consent, 2026-10-22): type busConsentCheck (empty payload: "read the bus consent forms now") and push kind
// busConsentForms. MIN_CONSOLE_REV stays 12: an older console never lists the type, so it is never leased one.
// Rev 19 (consent hub, 2026-10-23): push kind consentSnapshot (one consent list, whole, on the console's 30 min timer) and the claim
// reply's consentSnap {ask} (sent only to a rev 19 console). MIN_CONSOLE_REV stays 12: an older console never pushes it and the app
// falls back to the on-demand consentLookup reads.
// Rev 20 (door search, 2026-10-25): type doorSearch (any check-in login; the typed name rides in the encrypted note) and push kind
// doorSearch (the youth the console found, added to the roster as active students). MIN_CONSOLE_REV stays 12: an older console never
// lists the type, so the door never offers the button.
// Rev 21 (round 2026-10-30): a flows push step may carry offered (the Elvanto person ids its Complete modal offers; missing or
// empty = unknown), and the claim reply's consentSnap carries askedAt (sent only to a rev 21 console, which dedupes the Refresh
// by that value). MIN_CONSOLE_REV stays 12: an older app strips offered, an older console strips askedAt.
// Rev 22 (2026-11-06, Tom; reverses the 24 Oct ruling Q3): Reassign also changes the assignee in Elvanto. A flows push step may
// carry admins (the Elvanto person ids its Re-assign modal lists for the CURRENT step; missing or empty = unknown), and type
// reassignStep {rowId, flowId, stepId, personId, assignTo} asks the console to change the row's assignee (never to unassign).
// MIN_CONSOLE_REV stays 12: an older console never lists the type, so it is never leased one; an older app strips admins.
// Rev 23 (2026-11-06, birthday alerts): a roster row may carry dob (Elvanto's birth date, a string; no format check here, so an odd
// value is never a reason to reject the push; a non-string is dropped). dobFixes validates it and Elvanto wins (B13). MIN_CONSOLE_REV
// stays 12: an older console sends none, an older app strips it.
// Rev 24 (2026-11-14, needs-action round 2): type intakeMark {mode, date, row, mark: decline|undo} marks one plan row declined (or
// undoes it) in Elvanto; an intake/consent push row may carry declined: true (the console keeps pushing declined rows, flagged); an
// unclear result item may carry name (the family, for the unclear card). MIN_CONSOLE_REV stays 12: an older console never lists the type.
// Rev 25 (2026-11-21, consent automation): an intake/consent row may carry stuck (the step keys the console saved before and Elvanto
// doesn't show now); intakeSave/consentSave may carry resend: true ("Check and save again": the console re-reads, then sends once, for
// the idempotent writers only); POST /sync/alerts may carry due (the Fri 19:45 / 06:30 prompts). MIN_CONSOLE_REV stays 12: an older
// console sends none of them, an older app strips stuck (its rows are strict: the console only sends it to a rev 25 app).
// Rev 26 (2026-11-24, item 3.6): the claim reads capabilities tolerantly. An unknown type name is dropped before anything is stored
// or served; every key is optional and a missing type means off; a known key still needs a valid value; at most 64 keys. So a
// console older or newer than the app can claim and is leased only the types both know. MIN_CONSOLE_REV stays 12.
// Rev 26 also (C2-2): the claim reply drops consentLink; consentSnap {ask, askedAt} goes to every console while the hub is on.
// A rev-12 console built before console 2ca7360c (released 18-19 Oct 2026) still reads consentLink: against rev 26 it loses only that type.
// Rev 27 (2026-12-02, consent hub round): types unclearMark {ref, landed, sentLogKey, push} (the admin's Landed / Not landed reaches the console's
// own sent-log; built server-side from the unclear row) and consentApprove {subId, block, personId, decision} (approve or decline ONE child block of
// a consent form in Elvanto); a consentPlan row's outcome may be 'Consent on file'; an unlinked-form row may carry blocks; intakeMark's row may
// be <subId>:<block> (mode form) and its mark may be 'later'. Every new claim type is offered only once the console's last claim said linkRev >= 27
// (rule 5). MIN_CONSOLE_REV stays 12. Shapes: 11.1 docs/superpowers/plans/2026-12-02-consent-hub-rev27-shapes.md.
// Rev 28 (2026-12-03, inactive consent buttons): type consentChoice {date, row, choice: visitor|keepInactive|churchMember|addToStep0|assume}
// (one claim type for every consent-row button; INTAKE_TYPES, admin only); a consentPlan row's outcome may be 'Left as Visitor, tap again';
// ConsentRow.steps and consentSave.confirmed take up to 6 (the console slices to 4 for an app below rev 28); a roster row may carry
// consentOn / notReceivedOn (YYYY-MM-DD; a bad value is dropped like dob, so it never rejects the push; a rev-27 app strips them).
// consentChoice is offered only once the console's last claim said linkRev >= 28 (rule 5). MIN_CONSOLE_REV stays 12.
// Rev 29 (2026-12-05, L2 phone edit): type phoneEdit {personId, field: mobile|parentPhone}; the number is the row's encrypted note only
// (normalised 04 + 8 digits, never in the payload or a result). Offered only once the console's last claim said linkRev >= 29 (rule 5).
// MIN_CONSOLE_REV stays 12.
// Rev 30 (2026-12-07, consent buckets): a roster row may carry category (the People Category title; trimmed, 1-80 chars; null = none, clears;
// no key = keep the stored one; a bad value is dropped like dob). No new claim type. MIN_CONSOLE_REV stays 12.
// Rev 31 (2026-12-07, call sheet parent name): a roster row may carry parentName (the parent's full name; trimmed, 1-120 chars, hidden characters
// stripped; null = none, clears; no key = keep the stored one; a bad value is dropped like dob). No new claim type. MIN_CONSOLE_REV stays 12.
// Rev 32 (8 Dec 2026): claim += health; POST /sync/texts. Health {lastFriday, digest, mail, update} (outcomes, codes and times only; each member is dropped alone when malformed, so a bad
// one never rejects the heartbeat); POST /sync/texts (the dates of the app's own sent parent texts, no names). MIN_CONSOLE_REV stays 12.
// Rev 33 (17 Dec 2026): health += backup {ok, at, lastOkAt, code}: the console's daily database backup. null = backups are off there. MIN_CONSOLE_REV stays 12.
// Rev 34 (24 Dec 2026): POST /sync/consents (the contact state the app shows per linked student, for the end-of-year audit; no names). MIN_CONSOLE_REV stays 12.
// Rev 35 (24 Dec 2026): the /sync/consents reply += notLinked (Elvanto people with no YS student on purpose: leader, or marked Not in YS). MIN_CONSOLE_REV stays 12.
// Rev 36 (25 Dec 2026): types rosterRefresh (read people again now; read only) and profileSet (grade or gender on the Elvanto profile, never over an
// unseen value), push kind rosterRows, reason value-differs. Both types are offered only once the console's last claim said linkRev >= 36. MIN_CONSOLE_REV stays 12.
// Rev 37 (25 Dec 2026, hub round 2): a Mismatches row may have no diffs and say how the profile's own answers clash (notReceived + seen, bothDates; the
// console sends such a row only to an app at rev >= 37); type consentClear (blank that assumed date), offered only once the console's last claim said
// linkRev >= 37; claim health += formsShort; the /sync/consents reply += dncOnly (sent to any console: an older reader ignores it). MIN_CONSOLE_REV stays 12.
// Rev 38 (2 Jan 2027): unclearMark also settles the app's own lifegroup, service and flow saves, and its sentLogKey may be null (a save cut off
// by a restart: the console finds the key by ref). Sent, like the automatic re-checks (sync.service), only to a console at rev >= 38.
export const LINK_REV = 38;
/** Rev 25 R3b: the console writers safe to repeat ("Check and save again"); never complete (a second text), note or approveNew.
 *  The SPA's IK_IDEMPOTENT and the console's sent-log IDEMPOTENT are byte-equal copies (spike/verify-ys-link-contract.js). */
export const IDEMPOTENT_ACTIONS = ['approve', 'unarchive', 'category', 'familyLink', 'setField', 'formFix', 'consentFix', 'consentNotReceived', 'removeFromStep', 'locDemo', 'youthDemo', 'inactivate'] as const;
export const MIN_CONSOLE_REV = 12;
/** C-1 (F-37): the `detail` stored on a sent removeFromFlowStep row whose Elvanto note was not saved. */
export const NOTE_FAILED_DETAIL = 'Removed; the note was not saved.';

export const ACTION_TYPES = ['checkIn', 'checkOut', 'submitReport', 'editReport', 'completeStep', 'firstTimerCheckIn',
  'addGroupMember', 'removeGroupMember', 'intakeAnswer', 'intakeSave', 'consentSave', 'intakeText',
  'removeFromFlowStep', 'consentLookup', 'consentFix', 'consentLink', 'recheck', 'busConsentCheck', 'doorSearch', 'reassignStep', 'intakeMark', 'unclearMark', 'consentApprove', 'consentChoice', 'phoneEdit', 'rosterRefresh', 'profileSet', 'consentClear'] as const;
/** Rev 15 (L7): the unclear saves the console can re-check (read only). Not the intake chains, lookups or console-local links. */
export const RECHECK_TYPES = ['checkIn', 'checkOut', 'submitReport', 'editReport', 'completeStep', 'firstTimerCheckIn',
  'addGroupMember', 'removeGroupMember', 'removeFromFlowStep', 'consentFix', 'reassignStep'] as const; // rev 22: reassignStep (the row's assignee uuid re-read)
/** The Consents screen's lookups: rev 6 forms + mismatches, L6 unlinked (0031), rev 8 other (0033). */
export const CONSENT_LOOKUP_KINDS = ['forms', 'mismatches', 'unlinked', 'other'] as const;
export type ConsentLookupKind = (typeof CONSENT_LOOKUP_KINDS)[number];
/** Rev 6: the Consents screen's two types (admin only, module intakeAdmin; never leased while it is off). */
export const CONSENT_TYPES = ['consentLookup', 'consentFix', 'consentLink', 'consentApprove', 'consentClear'] as const;
/** Rev 6 (R1): the profile consent flag. contact = the "contact with my child" opt-out; all = TOTAL non-consent date. */
export const CONSENT_FLAGS = ['ok', 'contact', 'all', 'unknown'] as const;
export const isDnc = (c: string | null | undefined) => c === 'contact' || c === 'all';
/** Resilience H3: a known DNC is sticky. Only a readable flag ('ok', 'contact', 'all') replaces it; an 'unknown' or a
 *  missing flag (read blip, older console) keeps the last known DNC, so the phones never reappear on a blip. */
export const stickyConsent = <C extends string>(old: C | null | undefined, next: C | null | undefined): C | null =>
  (next == null || next === 'unknown') && isDnc(old) ? (old as C) : (next ?? null);
/** X19: the four intake types (24 h expiry, admin only, module intakeAdmin). */
export const INTAKE_TYPES = ['intakeAnswer', 'intakeSave', 'consentSave', 'intakeText', 'intakeMark', 'unclearMark', 'consentChoice'] as const;
// PY-P3: 'shadowed' (the retired practice mode) is gone from the contract; the DB CHECK (0017) still allows it for old rows.
export const STATUSES = ['pending', 'claimed', 'sent', 'refused', 'unclear', 'cancelled'] as const;
export const OUTCOMES = ['sent', 'already', 'refused', 'unclear', 'retry', 'resolved', 'planned'] as const; // X19: planned = an intakeAnswer applied, nothing sent
// off (or not listed) = the app refuses new rows of that type and never leases them. X-2: no 'locked' capability any more;
// the refused reason 'locked' (Elvanto's 423) stays.
export const CAPABILITIES = ['live', 'off'] as const;
export const PUSH_KINDS = ['roster', 'services', 'groups', 'flows', 'intakePlan', 'consentPlan', 'consentLookup', 'progress', 'audit', 'busConsentForms', 'consentSnapshot', 'doorSearch', 'rosterRows'] as const;
/** The four mirror kinds (link_mirror_state); intakePlan / consentPlan are stored per (mode, date) instead (X19). */
export const MIRROR_KINDS = ['roster', 'services', 'groups', 'flows'] as const;
export const INTAKE_MODES = ['off', 'on'] as const; // X19 (R3): a plain switch, no shadow
export const RETRY_REASONS = ['console-busy', 'awaiting-approval', 'console-cannot-read'] as const;
// Spec 5.4: every stable code, incl. the non-refusals (already, console-busy, awaiting-approval) the app shows as status.
export const REASONS = ['locked', 'no-room', 'person-unknown', 'report-exists', 'report-not-found', 'report-changed',
  'member-left', 'not-in-group', 'multi-service', 'unkept-notes', 'service-not-offered', 'note-too-long',
  'did-not-meet-conflict', 'step-moved', 'assignee-needed', 'ambiguous-first-timer', 'too-old', 'not-landed',
  'console-cannot-read', 'unknown', 'lease-lost', 'note-unreadable', 'already', 'console-busy', 'awaiting-approval',
  'group-unknown', 'leader-member', // X18 (T6): the group is gone in Elvanto; a leader is removed in Elvanto only
  'needs-you', 'plan-changed', 'saved-before', 'chain-not-done', 'bad-answer', // X19 (T4): intake chains
  'form-unknown', // rev 6: consentFix's form is not that person's newest approved consent form
  'value-differs'] as const; // rev 36: profileSet: Elvanto holds another value than the one shown; detail = Elvanto's own label
// Spec 3.1 (+ the two existing transient 503 codes from error.middleware.ts).
export const SYNC_ERROR_CODES = ['UNAUTHORIZED', 'LINK_OFF', 'LINK_CONTRACT_MISMATCH', 'VALIDATION_ERROR',
  'SERVICE_UNAVAILABLE', 'REQUEST_TIMEOUT'] as const;

export const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'lower-case uuid');
const Ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Iso = z.string().datetime();
const Name = z.string().trim().min(1).max(60).transform(stripHidden); // L1 T1: hidden characters stripped after the checks, never refused
const Text = (max: number) => z.string().max(max);
// Push tolerance: a value over the limit is cut, not a reason to refuse the whole push (optional, additive fields only).
const Cut = (max: number) => z.string().transform((s) => s.slice(0, max));
const Seen16 = z.string().regex(/^[0-9a-f]{16}$/); // rev 37: the console's hash of a profile's consent answers
const Grade = z.number().int().min(6).max(12).nullable(); // T2: grade 6 since LINK_REV 2
const LinkRev = z.number().int().min(1).optional();
const SubBlock = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]$/);
const Gender = z.enum(['male', 'female']);
// A literal: the /sync handler checks the version BEFORE parsing, so a mismatch is 409 LINK_CONTRACT_MISMATCH, not 400.
const Version = z.literal(LINK_CONTRACT_VERSION);

// ---- X19 (T4) building blocks.
const StepKey = z.string().min(1).max(400);         // the console's step key, verbatim (its act caps at 400)
const Word = z.string().regex(/^[a-zA-Z]{1,30}$/);  // an action name
export const FIX_KEYS = ['first', 'last', 'birthday', 'mobile', 'parentName', 'parentPhone'] as const; // console FIX_KEYS minus suburb
const FixKey = z.enum(FIX_KEYS);
const Role = z.enum(['student', 'parent', 'pair', 'consent']);
/** The submission ref the app puts on the student form's host answer (Crockford base32: no I, L, O, U). */
export const APP_REF_RE = /^YS-[0-9A-HJKMNP-TV-Z]{6}$/;
/** X19: the encrypted note of an intakeAnswer row (the PII inputs only); at most 1,900 characters as JSON. */
export const IntakeNote = z.object({
  fixes: z.record(Uuid, z.record(FixKey, z.string().max(80))),
  keeps: z.record(Uuid, z.object({ parentName: z.string().max(200).optional(), parentPhone: z.string().max(200).optional() }).strict()),
}).strict();

// ---- Payloads (spec 5.1). Strict: an outbox payload holds ids and small values only.
// serviceTimeId: the service the report links to, chosen in the app (spec 5.5); null = did not meet or no service.
const reportFields = { groupId: Uuid, date: Ymd, didNotMeet: z.boolean(), attendees: z.array(Uuid).max(300),
  guests: z.number().int().min(0).max(99), notesPrivate: z.boolean(), serviceTimeId: Uuid.nullable() };
const didNotMeetIsEmpty = (p: { didNotMeet: boolean; attendees: string[]; serviceTimeId: string | null }) =>
  !p.didNotMeet || (p.attendees.length === 0 && p.serviceTimeId === null);
const DID_NOT_MEET = 'didNotMeet means no attendees and no service';
export const PAYLOAD_SCHEMAS = {
  checkIn: z.object({ serviceTimeId: Uuid, serviceId: Uuid, personId: Uuid }).strict(),
  checkOut: z.object({ serviceTimeId: Uuid, personId: Uuid }).strict(),
  submitReport: z.object(reportFields).strict().refine(didNotMeetIsEmpty, DID_NOT_MEET),
  editReport: z.object({ ...reportFields, reportId: Uuid,
    base: z.object({ date: Ymd, didNotMeet: z.boolean(), attendees: z.array(Uuid).max(300), guests: z.number().int().min(0).max(999),
      serviceTimeId: Uuid.nullable() }).strict(),
  }).strict().refine(didNotMeetIsEmpty, DID_NOT_MEET),
  completeStep: z.object({ rowId: Uuid, flowId: Uuid, stepId: Uuid, personId: Uuid.nullable(), notePrivate: z.boolean(),
    notReceived: z.literal(true).optional(), // rev 9 (R4): set by the server, never trusted from the phone
    assignTo: Uuid.optional(), // r21 L6b (T4, no rev): the Elvanto person who gets the next step; an older console ignores it
    // 16 Nov 2026 (no rev, optional like assignTo): the Assign-a-category step. The console ticks Elvanto's Change People Category
    // (and, for inactive, Date Inactivated + Reason Other + Reason Comments). An older console ignores it; the app also writes it in the note.
    category: z.enum(['member', 'visitor', 'inactive']).optional(), inactiveOn: Ymd.optional(), reasonComment: Text(200).optional() })
    .strict().refine((x) => (x.category === 'inactive') === (!!x.inactiveOn && !!x.reasonComment) && (x.category === 'inactive' || (!x.inactiveOn && !x.reasonComment)), 'inactive needs a date and a comment; others send neither'),
  firstTimerCheckIn: z.object({ serviceTimeId: Uuid, serviceId: Uuid, firstName: Name, lastName: Name, grade: Grade, gender: Gender }).strict(),
  // X18 (T6): one Elvanto lifegroup membership change. The console answers `already` when Elvanto is already that way.
  addGroupMember: z.object({ groupId: Uuid, personId: Uuid }).strict(),
  removeGroupMember: z.object({ groupId: Uuid, personId: Uuid }).strict(),
  // X19 (T4): ids and choices only; the PII inputs (fixes, keeps) travel in the encrypted note (IntakeNote).
  intakeAnswer: z.object({ date: Ymd, family: z.array(Uuid).min(1).max(2),
    choices: z.record(Uuid, z.union([z.enum(['same', 'new']), Uuid])).refine((r) => Object.keys(r).length <= 2, 'at most 2 choices'),
    pairs: z.record(Uuid, z.union([Uuid, z.literal('none')])).refine((r) => Object.keys(r).length <= 1, 'at most 1 pair'),
    undo: z.boolean() }).strict(),
  intakeSave: z.object({ date: Ymd, row: Uuid, confirmed: z.array(StepKey).min(1).max(20), one: z.boolean(), resend: z.literal(true).optional() }).strict()
    .refine((p) => !p.one || p.confirmed.length === 1, 'one: exactly one key'),
  consentSave: z.object({ date: Ymd, row: Uuid, confirmed: z.array(StepKey).min(1).max(6), resend: z.literal(true).optional() }).strict(),
  intakeText: z.object({ date: Ymd, row: Uuid,
    key: StepKey.refine((k) => k.startsWith('complete:parent:'), 'the parent text step') }).strict(),
  // Rev 6 (R4): admin/oversight; the optional note (encrypted outbox note) goes to the person's Elvanto notes.
  // Rev 36: visitor is set by the SERVER only (never the phone) for a do-not-contact person on step 0: New People goes to Visitors first, then the removal.
  removeFromFlowStep: z.object({ rowId: Uuid, flowId: Uuid, stepId: Uuid, personId: Uuid.nullable(), visitor: z.literal(true).optional() }).strict(),
  // Rev 6 (R2 b/c): a read request; ref = the row's own id (each request its own dedupe key). The search text is the note.
  consentLookup: z.object({ kind: z.enum(CONSENT_LOOKUP_KINDS), page: z.number().int().min(1).max(1000), ref: Uuid,
    since: Iso.optional() }).strict(), // ux18 P4 (LINK_REV 11, optional): only rows NEW since this time; the app sends it only to a console at link_rev >= 11 (console-since-spec.md)
  // Rev 6 (R2 c): make the profile's consent fields match this (newest approved) consent form. The form always wins.
  consentFix: z.object({ personId: Uuid, subId: Uuid }).strict(),
  // rev 37: blank the assumed (Consent Not Received) date; date and seen are the Mismatches row's, and the console refuses when either is no longer so
  consentClear: z.object({ personId: Uuid, date: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/), seen: Seen16 }).strict(),
  // Run 2026-10-15b (L6), console-local (no Elvanto write): link an unlinked consent form to a person (personId), or undo it (null).
  // Rev 15 (L2): a link ADDS that person (a form may name several children); null unlinks every person.
  consentLink: z.object({ subId: Uuid, personId: Uuid.nullable() }).strict(),
  // Rev 15 (L7): re-check one unclear row (ref) by its own type, payload and sent-log key; the claim's note is the ref row's.
  // The console answers already (saved), refused not-landed (not saved) or refused another reason (still unclear), and
  // `resolved` on the ref row itself when it knows.
  recheck: z.object({ ref: Uuid, type: z.enum(RECHECK_TYPES), payload: z.record(z.unknown()), sentLogKey: StepKey.nullable() }).strict(),
  busConsentCheck: z.object({}).strict(), // rev 18: read the bus consent forms now (no input)
  doorSearch: z.object({ ref: Uuid }).strict(), // rev 20: find a youth in Elvanto by the typed name (the note); ref = the row's own id
  // Rev 22: give the row to assignTo in Elvanto (admin/oversight; one of the step's admins). Never an unassign: Nobody stays YS-only.
  reassignStep: z.object({ rowId: Uuid, flowId: Uuid, stepId: Uuid, personId: Uuid.nullable(), assignTo: Uuid }).strict(),
  // Rev 24: decline (or undo declining) one intake/consent plan row; ids and words only, no note.
  // 22 Nov 2026 (Tom): mode 'form' = an unmatched consent form (row = its subId, date = the day it was filled in); the console flags
  // it declined on its unlinked rows. A console without it refuses bad-answer and never sends declined, so the app hides the button.
  // Rev 27: row may be '<subId>:<block>' (a form mark on ONE child block), and mark may be 'later' ("Leave pending, attach later"; one block only).
  intakeMark: z.object({ mode: z.enum(['intake', 'consent', 'form']), date: Ymd, row: z.union([Uuid, SubBlock]), mark: z.enum(['decline', 'undo', 'later']) }).strict()
    .refine((p) => !p.row.includes(':') || p.mode === 'form', 'a block row is a form mark')
    .refine((p) => p.mark !== 'later' || p.row.includes(':'), 'later marks one block'),
  // Rev 27 (2b): the admin's Landed / Not landed on an unclear row, handed to the console's own sent-log. sentLogKey and push are filled by the
  // SERVER from the unclear row (never from the request body): the console accepts the mark only when linkState(ref).key equals sentLogKey.
  unclearMark: z.object({ ref: Uuid, landed: z.boolean(), sentLogKey: StepKey.nullable(),
    push: z.object({ mode: z.enum(['intake', 'consent']), date: Ymd }).strict().nullable() }).strict(),
  // Rev 27 (3b/3c): approve (or decline) ONE child block of a consent form in Elvanto. R7: approval is per child.
  consentApprove: z.object({ subId: Uuid, block: z.number().int().min(0).max(9), personId: Uuid.nullable(), decision: z.enum(['approve', 'decline']) }).strict()
    .refine((p) => p.decision === 'decline' || p.personId !== null, 'approve needs a person'),
  // Rev 28: one button on a consent plan row; the console sets a row mark from choice and runs the consent chain. Ids and a word only.
  consentChoice: z.object({ date: Ymd, row: Uuid, choice: z.enum(['visitor', 'keepInactive', 'churchMember', 'addToStep0', 'assume']) }).strict(),
  // Rev 29: write one phone field on the person's Elvanto profile. The number is the encrypted note (04 + 8 digits), never the payload.
  phoneEdit: z.object({ personId: Uuid, field: z.enum(['mobile', 'parentPhone']) }).strict(),
  // Rev 36: read these people from Elvanto again now (read only; the console pushes rosterRows, then answers). ref = the row's own id.
  rosterRefresh: z.object({ ref: Uuid, personIds: z.array(Uuid).min(1).max(25) }).strict(),
  // Rev 36: set the grade or gender on the Elvanto profile. seen = Elvanto's label the admin was shown (null = blank); another value there is refused.
  profileSet: z.object({ personId: Uuid, field: z.enum(['grade', 'gender']), value: z.string().max(10), seen: z.string().min(1).max(40).nullable() }).strict()
    .refine((p) => (p.field === 'grade' ? /^([6-9]|1[0-2])$/ : /^(male|female)$/).test(p.value), 'not a value of that field'),
} satisfies Record<(typeof ACTION_TYPES)[number], z.ZodTypeAny>;

// ---- POST /sync/claim (spec 3.2)
const Cap = z.enum(CAPABILITIES);
// Rev 26: the tolerant reader. Any object of at most 64 keys; only the known action types are kept (own keys only, so __proto__ and
// constructor never pass), each still a valid Cap. Every key is optional: a missing type means off.
const Capabilities = z.record(z.unknown()).refine((o) => Object.keys(o).length <= 64, 'at most 64 capability keys')
  .transform((o) => Object.fromEntries(ACTION_TYPES.filter((t) => Object.hasOwn(o, t)).map((t) => [t, o[t]])))
  .pipe(z.record(z.enum(ACTION_TYPES), Cap));
// Rev 32: the console's own health report. Counts, outcomes, codes and times only; every member optional and nullable, and a bad member is dropped alone.
const Code = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const opt = <T extends z.ZodTypeAny>(s: T) => s.nullable().optional().catch(undefined);
export const ConsoleHealth = z.object({
  lastFriday: opt(z.object({ at: Iso, outcome: z.enum(['done', 'issues', 'failed']), code: Code.nullable() })),
  digest: opt(z.object({ at: Iso, outcome: z.enum(['done', 'failed']), code: Code.nullable() })),
  mail: opt(z.object({ ok: z.boolean(), at: Iso, code: z.enum(['auth', 'sender', 'other']).nullable(), since: Iso.nullable() })),
  update: opt(z.object({ ok: z.boolean(), at: Iso, code: z.enum(['swap-failed', 'rolled-back', 'broken', 'stage-failed']).nullable() })),
  backup: opt(z.object({ ok: z.boolean(), at: Iso.nullable(), lastOkAt: Iso.nullable(), code: Code.nullable() })), // rev 33
  // A form list the console refuses as far too short (a filter left on in Elvanto). Counts only; an older console sends no key.
  formsShort: opt(z.object({ kind: z.enum(['consent', 'child', 'parent']), n: z.number().int().min(0), last: z.number().int().min(0) })),
});
export type ConsoleHealth = z.infer<typeof ConsoleHealth>;
export const ClaimRequest = z.object({
  contractVersion: Version, consoleId: Uuid, consoleLabel: Text(60), consoleVersion: Text(60),
  inWindow: z.boolean(), pollSeconds: z.number().int().min(10).max(3600),
  capabilities: Capabilities,
  max: z.number().int().min(0).max(20).default(3),
  leaseSeconds: z.number().int().min(30).max(600).default(180),
  linkRev: LinkRev,
  health: ConsoleHealth.optional().catch(undefined), // rev 32
});
// Rev 32: POST /sync/texts. One entry per app-sent parent text (an intakeText action with status sent): the step-1 row and its site-time day. No names.
export const TextsRequest = z.object({ contractVersion: Version, consoleId: Uuid });
export const TextsResponse = z.object({ texts: z.array(z.object({ row: z.string().min(1).max(200), ymd: Ymd })).max(200), truncated: z.boolean() });
// Rev 34: POST /sync/consents. One entry per linked student (graduated ones too): its Elvanto person and the contact state shown (dnc.ts ContactState);
// unlinked = how many have no Elvanto person (attended = this or last term). Ids and counts only.
export const ConsentsRequest = TextsRequest;
export const ConsentsResponse = z.object({ people: z.array(z.object({ personId: z.string().min(1).max(100), state: z.enum(['dnc', 'ok', 'assumed', 'waiting', 'unmarked']) })),
  unlinked: z.object({ attended: z.number().int().min(0), other: z.number().int().min(0) }),
  notLinked: z.array(z.object({ personId: z.string().min(1).max(100), why: z.enum(['leader', 'notInYs']) })).optional(), // rev 35
  dncOnly: z.array(z.string().min(1).max(100)).optional() }); // rev 37: do not contact people with no YS student (always sent, even empty: a missing one means "not read")
export const ClaimRow = z.object({
  id: Uuid, type: z.enum(ACTION_TYPES), attempts: z.number().int().min(1), reclaimed: z.boolean(),
  createdAt: Iso, serviceDate: Ymd, by: z.object({ login: z.string(), leaderName: z.string() }),
  payload: z.record(z.unknown()), // parse with PAYLOAD_SCHEMAS[type]
  note: z.string().max(1900).nullable(), // decrypted for the leased row only
});
/** X19: the intake hint, only to a console that sent linkRev >= 4. mode off = push nothing; hurry = claim again in 10 s. */
export const IntakeHint = z.object({ mode: z.enum(INTAKE_MODES), hurry: z.boolean(),
  refresh: z.array(z.object({ mode: z.enum(['intake', 'consent']), date: Ymd })).max(4) });
export const ClaimResponse = z.object({ contractVersion: Version, serverTime: Iso, rows: z.array(ClaimRow).max(20), linkRev: LinkRev,
  intake: IntakeHint.optional(), progress: z.literal(true).optional(), // S5: this app takes POST /sync/push/progress
  consentLink: z.literal(true).optional(), // no longer sent (rev 26); kept optional so older fixtures parse
  // Rev 14 (multisite X1): this app's location facts; the console warns (never refuses) when its own differ.
  site: z.object({ timeZone: z.string(), serviceDay: z.number().int().min(0).max(6), consentCutoff: z.string().regex(/^\d{2}:\d{2}$/), peopleFlowPrefix: z.string(), consentFlowPrefix: z.string() }).optional(),
  // Rev 17: this app's resolved module switches (values only), so the console can mute settings the app does not use.
  modules: z.object({ checkin: z.enum(['off', 'admin', 'on']), lifegroupReport: z.enum(['off', 'admin', 'on']), flows: z.enum(['off', 'admin', 'on']),
    newYouthForms: z.enum(['off', 'admin', 'on']), intakeAdmin: z.enum(['off', 'on']), lifegroups: z.boolean(), connectionAudit: z.boolean() }).optional(),
  consentSnap: z.object({ ask: z.boolean(), askedAt: Iso.optional() }).strict().optional() }); // rev 19: re-read the consent lists now; rev 21: askedAt

// ---- POST /sync/result (spec 3.3)
const Detail = z.string().max(300).optional(); // the console's PII-free sentence
// X19: per chain step (intake types). Both optional, so an older app strips them (z.object default).
export const ResultStep = z.object({ key: StepKey, action: Word, role: Role,
  outcome: z.enum(['confirmed', 'already', 'not-sent', 'unconfirmed', 'locked']), at: Iso.nullable() });
export const ResultStop = z.object({ code: z.enum(['finished', 'sms', 'needs-you', 'not-confirmed', 'stuck', 'locked', 'stalled', 'gone', 'busy']),
  text: Cut(200) });
const chain = { steps: z.array(ResultStep).max(20).optional(), stop: ResultStop.optional() };
// X19: an intake row's sent-log key is the console's step key (up to 400); the other types stay within 200 in practice.
const LogKey = StepKey;
export const ResultItem = z.discriminatedUnion('outcome', [
  z.object({ id: Uuid, outcome: z.literal('sent'), sentLogKey: LogKey, reportId: Uuid.optional(), personId: Uuid.optional(),
    note: z.enum(['sent', 'failed']).optional(), ...chain }), // note: rev 7 (C-1, F-37)
  z.object({ id: Uuid, outcome: z.literal('already'), ...chain }),
  z.object({ id: Uuid, outcome: z.literal('refused'), reason: z.enum(REASONS), detail: Detail, ...chain }),
  z.object({ id: Uuid, outcome: z.literal('unclear'), sentLogKey: LogKey, detail: Detail,
    name: z.string().max(120).optional(), // rev 24: the family's name, for an intake row's unclear card
    ...chain }),
  z.object({ id: Uuid, outcome: z.literal('retry'), retrySeconds: z.number().int().min(60).max(3600), reason: z.enum(RETRY_REASONS) }),
  z.object({ id: Uuid, outcome: z.literal('resolved'), landed: z.boolean() }),
  z.object({ id: Uuid, outcome: z.literal('planned') }), // X19: an intakeAnswer applied and that date re-pushed; nothing sent
]);
export const ResultRequest = z.object({ contractVersion: Version, consoleId: Uuid, results: z.array(ResultItem).min(1).max(20) });
export const ResultResponse = z.object({
  applied: z.array(Uuid),
  ignored: z.array(z.object({ id: Uuid, why: z.enum(['unknown-id', 'not-leased', 'already-final', 'bad-transition']) })),
});

// ---- POST /sync/push/:kind (spec 3.4). One bad row rejects the whole push.
const Consent = z.enum(CONSENT_FLAGS);
const RosterRow = z.object({ personId: Uuid, firstName: Name, lastName: z.string().trim().max(60).transform(stripHidden), gender: Gender.nullable(), grade: Grade.optional(), // no grade key = unknown (Elvanto hid the field): the stored grade is kept; null = a real blank
  kind: z.enum(['student', 'leader', 'other']), consent: Consent.optional(), // rev 6 (R1); missing = unknown
  dob: z.string().optional().catch(undefined), // rev 23: never rejects the push (A6); dobFixes checks it
  consentOn: Ymd.optional().catch(undefined), notReceivedOn: Ymd.optional().catch(undefined), // rev 28: same pattern
  category: z.string().trim().min(1).max(80).nullable().optional().catch(undefined), // rev 30: null clears, no key keeps
  parentName: z.string().max(120).transform((s) => stripHidden(s).trim()).pipe(z.string().min(1)).nullable().optional().catch(undefined) }); // rev 31: same pattern
const ServiceRow = z.object({ serviceTimeId: Uuid, serviceId: Uuid, name: Text(120), startsAt: Iso, ymd: Ymd,
  rooms: z.array(z.object({ id: Uuid, name: Text(120) })),
  // T3: the names, so a checked-in person with no roster row still shows by name.
  checkedIn: z.array(z.object({ personId: Uuid, roomId: Uuid, firstName: Cut(60).optional(), lastName: Cut(60).optional() })) });
const LastReport = z.object({ reportId: Uuid, date: Ymd, time: Text(10), didNotMeet: z.boolean(), attendees: z.array(Uuid).max(300),
  guests: z.number().int().min(0).max(999), serviceTimeId: Uuid.nullable(), editable: z.boolean(),
  blocked: z.enum(['multi-service', 'unkept-notes', 'member-left']).nullable() });
const GroupRow = z.object({ groupId: Uuid, name: Text(120), meets: Text(40),
  members: z.array(z.object({ personId: Uuid, name: Text(120), leader: z.boolean() })).max(300),
  thisWeek: z.enum(['reported', 'did-not-meet', 'none', 'later', 'unreadable']),
  lastReport: LastReport.nullable(),
  history: z.array(LastReport).transform((h) => h.slice(0, 8)).optional() }); // T8: newest first; more than 8 keeps the newest 8
const FlowRow = z.object({ rowId: Uuid, flowId: Uuid, flowName: Text(120), stepId: Uuid, stepName: Text(120),
  stepOrder: z.number().int().min(0), personId: Uuid.nullable(), name: Text(120).transform(stripHidden), due: Ymd.nullable(), assignedTo: Text(120),
  // T4: the person's own grade/gender, and their mobile as bare digits (else the parent's, mobileIsParent true).
  grade: Grade.optional(), gender: Gender.nullable().optional(), mobile: z.string().regex(/^\d{6,15}$/).nullable().optional(),
  mobileIsParent: z.boolean().optional(), consent: Consent.optional(), // rev 6 (R1)
  textedOn: Ymd.nullable().optional(), // rev 10 (R8): New People step 0 only
  serviceVisits: z.number().int().min(0).max(999).nullable().optional() }); // rev 13: distinct service days this term since the student form (form day counts), null = unknown
// T12 (rev 5): one step of a pushed flow, empty or not.
export const FlowStep = z.object({ flowId: Uuid, flowName: Text(120), stepId: Uuid, stepName: Text(120), stepOrder: z.number().int().min(0),
  offered: z.array(Uuid).max(500).optional(), // rev 21: the next-assignee ids Elvanto offers (missing/empty = unknown)
  admins: z.array(Uuid).max(500).optional() }); // rev 22: the ids Elvanto's Re-assign lists for THIS step (missing/empty = unknown)
const push = <T extends z.ZodTypeAny>(row: T) =>
  z.object({ contractVersion: Version, consoleId: Uuid, takenAt: Iso, rows: z.array(row).max(5000) });
// ---- X19 (T4): intakePlan / consentPlan, one (mode, date) per push, a full replace of that date. The console builds the
// rows by whitelist; every object here is strict, so an unknown key (an address, an email, a suburb) rejects the push.
const Hold = z.object({ role: Role, text: Cut(200) }).strict();
const Step = z.object({ key: StepKey, action: Word, role: Role, text: Cut(120), state: z.enum(['todo', 'wait', 'done']),
  alone: z.boolean(), locked: z.boolean(),
  sms: z.object({ name: Cut(120), last3: z.string().regex(/^\d{0,3}$/) }).strict().nullable(),
  alts: z.array(z.object({ key: StepKey, created: z.record(Uuid, Uuid) }).strict()).max(7) }).strict();
const Extra = Step.extend({ field: z.enum(['grade', 'mobile', 'first', 'last']), value: Cut(40) }).strict();
// The form as submitted (the parent form: first/last/mobile/gender only). Never suburb, address or email.
const FormValues = z.object({ first: Cut(80), last: Cut(80), mobile: Cut(80), gender: Cut(80), birthday: Cut(80).optional(),
  parentName: Cut(80).optional(), parentPhone: Cut(80).optional(), school: Cut(80).optional(), grade: Cut(80).optional() }).strict();
const FixMap = z.record(FixKey, Cut(80));
const Form = z.object({ subId: Uuid, status: z.enum(['pending', 'approved']), when: Cut(40), values: FormValues,
  edits: FixMap, caps: FixMap, editable: z.array(FixKey).max(6),
  issues: z.array(z.object({ key: FixKey, msg: Cut(80), suggest: Cut(80), advisory: z.boolean(),
    keep: z.object({ field: z.enum(['parentName', 'parentPhone']), value: Cut(200) }).strict().nullable() }).strict()).max(20) }).strict();
// Spec: a Suburb entry names the field only; its values stay blank (a suburb is an address part, never pushed).
const Diff = z.object({ label: Cut(40), a: Cut(80), b: Cut(80) }).strict()
  .refine((d) => d.label !== 'Suburb' || (d.a === '' && d.b === ''), 'a Suburb entry has blank values');
const VerdictWord = z.enum(['same', 'new', 'unsure', 'different']);
const Choice = z.union([Uuid, z.enum(['same', 'new'])]);
const Verdict = z.object({ role: Role, subId: Uuid, verdict: VerdictWord, chosen: Choice.nullable(), options: z.array(Choice).max(7),
  linked: z.object({ id: Uuid.optional(), name: Cut(120), age: z.number().int().min(0).max(130).nullable(), archived: z.boolean() }).strict().nullable(),
  candidates: z.array(z.object({ id: Uuid, name: Cut(120), age: z.number().int().min(0).max(130).nullable(), archived: z.boolean(),
    verdict: VerdictWord, diff: z.array(Diff).max(5) }).strict()).max(5),
  diff: z.array(Diff).max(5) }).strict();
const Profile = z.object({ id: Uuid, name: Cut(120), archived: z.boolean() }).strict();
const Advice = z.object({ form: Cut(20), profile: Cut(20), state: Cut(20) }).strict();
const Links = z.array(z.tuple([Cut(40), z.string().regex(/^https:\/\//).max(300)])).max(4);
const PlanStatus = z.enum(['needs-you', 'ready', 'done']);
export const IntakeRow = z.object({ key: Uuid, status: PlanStatus, declined: z.literal(true).optional(), // rev 24
  title: Cut(120), holds: z.array(Hold).max(10), fromApp: z.boolean(), stuck: z.array(StepKey).max(20).optional(), // rev 25
  siblings: z.array(Cut(60)).max(6),
  match: z.object({ kind: z.enum(['exact', 'near', 'manual', 'app']).nullable(), parentSub: Uuid.nullable(),
    options: z.array(z.object({ subId: Uuid, name: Cut(120), when: Cut(40) }).strict()).max(10) }).strict(),
  forms: z.object({ student: Form.nullable(), parent: Form.nullable() }).strict(),
  verdicts: z.array(Verdict).max(2),
  profiles: z.object({ student: Profile.nullable(), parent: Profile.nullable() }).strict(),
  grade: Advice.nullable(), gender: Advice.nullable(),
  age: Advice.extend({ birthday: Cut(20).nullable() }).strict().nullable(),
  steps: z.array(Step).max(15), extras: z.array(Extra).max(6),
  kept: z.array(z.enum(['parentName', 'parentPhone'])).max(2),
  dropped: z.array(z.object({ role: Role, key: FixKey }).strict()).max(14),
  links: Links }).strict();
export const ConsentRow = z.object({ key: Uuid, status: PlanStatus, declined: z.literal(true).optional(), // rev 24
  title: Cut(120), holds: z.array(Hold).max(10), stuck: z.array(StepKey).max(20).optional(), // rev 25
  outcome: z.enum(['Contact allowed', 'No contact', 'No reply: assume consent', 'Consent on file', 'Left as Visitor, tap again', '']), // rev 27: Consent on file (R4-R6); rev 28: Left as Visitor
  consent: z.object({ ymd: Ymd.nullable(), contact: z.boolean(), total: Cut(40) }).strict().nullable(),
  consentNote: Cut(40), textedOn: Ymd.nullable(),
  profiles: z.object({ student: Profile.nullable() }).strict(),
  steps: z.array(Step).max(6), links: Links }).strict(); // rev 28: 6 (was 4)
const intakeEnvelope = { contractVersion: Version, consoleId: Uuid, takenAt: Iso, date: Ymd, cut: z.boolean(),
  listsOk: z.boolean().optional() }; // rev 36: true (on an empty push only) = the console proved its form lists whole, so the week really is empty; false = not proved yet; absent on a push with rows = proved, or an older console
const uniqueKeys = (p: { rows: { key: string }[] }) => new Set(p.rows.map((r) => r.key)).size === p.rows.length;
const UNIQUE = 'row keys must be unique within a push';
export const IntakePush = z.object({ ...intakeEnvelope,
  inputs: z.object({ from: z.enum(['console', 'app']), at: Iso }).strict().nullable(), rows: z.array(IntakeRow).max(100) })
  .refine(uniqueKeys, UNIQUE);
export const ConsentPush = z.object({ ...intakeEnvelope, rows: z.array(ConsentRow).max(100) }).refine(uniqueKeys, UNIQUE);

// ---- Rev 6 (R2 b/c): the answer to one consentLookup row (requestId = its outbox id); one page (25 rows by default).
const Dmy40 = Cut(40);
const OptOuts = z.array(Cut(80)).max(10);
export const ConsentFormRow = z.object({ subId: Uuid, personId: Uuid.nullable(), name: Cut(120), submitted: Ymd.nullable(),
  status: z.enum(['approved', 'pending']), consentDate: Dmy40, contactOptOut: z.boolean(), total: Dmy40, otherOptOuts: OptOuts }).strict();
const ConsentSide = z.object({ consentDate: Dmy40, total: Dmy40, optOuts: OptOuts }).strict();
export const CONSENT_DIFFS = ['consent date', 'TOTAL non-consent date', 'opt-outs'] as const;
export const ConsentMismatchRow = z.object({ subId: Uuid, personId: Uuid, name: Cut(120), submitted: Ymd.nullable(),
  diffs: z.array(z.enum(CONSENT_DIFFS)).max(3), form: ConsentSide, profile: ConsentSide,
  linked: z.boolean().optional(), // rev 7 (C-1, F-36)
  // Rev 37: the profile matches its form (no diffs) but its own answers clash. notReceived = an assumed date beside a real answer, a refusal
  // included (seen = the console's hash of those answers, absent when it cannot read the date: no Clear); bothDates = a consent date beside a total refusal.
  notReceived: Cut(40).pipe(z.string().min(1)).optional(), seen: Seen16.optional(), bothDates: z.literal(true).optional() }).strict()
  .refine((r) => r.diffs.length > 0 || !!r.notReceived || !!r.bothDates, 'a mismatch needs a difference or a clash')
  .refine((r) => !r.seen || /^\d{2}\/\d{2}\/\d{4}$/.test(r.notReceived ?? ''), 'seen needs its date');
// Rev 27 (3c): one child block of an unlinked consent form. personId = Elvanto's own link (null = "No Person Linked"); linkedId = the console link
// naming this block; status = this block's Elvanto status; later = the admin's "Leave pending (attach later)" mark.
const ConsentBlock = z.object({ i: z.number().int().min(0).max(9), name: Cut(80), personId: Uuid.nullable(), linkedId: Uuid.nullable(),
  status: z.enum(['pending', 'approved', 'declined']), later: z.literal(true).optional() }).strict();
// Run 2026-10-15b (L6): a consent form with no person in Elvanto, or one the console linked (linked = that person).
export const ConsentUnlinkedRow = ConsentFormRow.omit({ personId: true }).extend({ names: z.array(Cut(80)).max(4),
  linked: z.object({ personId: Uuid, name: Cut(120) }).strict().nullable(),
  // Rev 15 (L2): formName = the form's own first + last name fields ("Jamie, Riley & Morgan Sample"); linkedIds = every linked
  // person when the console linked 2+ (linked then names the first and linked.name lists them all).
  formName: Cut(120).optional(), linkedIds: z.array(Uuid).min(2).max(10).optional(),
  declined: z.boolean().optional(), // 22 Nov 2026: the admin's Decline (intakeMark mode 'form'); sent by a console that has it
  blocks: z.array(ConsentBlock).min(1).max(10).optional() }).strict(); // rev 27: one entry per child block; sent only to an app at rev >= 27
// Rev 8 (Consents Other): a step-0 student in no pushed consent week. date = the earliest sign a parent was texted (Parent Consent
// step 1 Complete): a confirmed console send ('console text') or a parent note naming the student ('parent note'); null = none, and
// why says so. The row itself is never an input to a consent save or check; R8 (rev 10): the same date reaches the app as the
// step-0 flow row's `textedOn`, which the consent Friday counts from.
export const ConsentOtherRow = z.object({ personId: Uuid, rowId: Uuid, name: Cut(120), date: Ymd.nullable(),
  source: z.enum(['console text', 'parent note']).nullable(), why: Cut(120), link: z.string().regex(/^https:\/\/\S+$/).max(300).nullable() }).strict()
  .refine((r) => (r.date === null) === (r.source === null), 'a date needs its source');
const lookupEnvelope = { contractVersion: Version, consoleId: Uuid, takenAt: Iso, requestId: Uuid,
  page: z.number().int().min(1).max(1000), pageSize: z.number().int().min(1).max(100), total: z.number().int().min(0).nullable() };
export const ConsentLookupPush = z.discriminatedUnion('kind', [
  z.object({ ...lookupEnvelope, kind: z.literal('forms'), rows: z.array(ConsentFormRow).max(100) }).strict(),
  z.object({ ...lookupEnvelope, kind: z.literal('mismatches'), rows: z.array(ConsentMismatchRow).max(100) }).strict(),
  z.object({ ...lookupEnvelope, kind: z.literal('unlinked'), rows: z.array(ConsentUnlinkedRow).max(100) }).strict(),
  z.object({ ...lookupEnvelope, kind: z.literal('other'), rows: z.array(ConsentOtherRow).max(100) }).strict(),
]);

// ---- Rev 19 (consent hub): one consent list, whole (no paging), the console's standing copy. Same row shapes as the lookups.
const snapEnvelope = { contractVersion: Version, consoleId: Uuid, takenAt: Iso, total: z.number().int().min(0).nullable() };
export const ConsentSnapshotPush = z.discriminatedUnion('kind', [
  z.object({ ...snapEnvelope, kind: z.literal('forms'), rows: z.array(ConsentFormRow).max(2000) }).strict(),
  z.object({ ...snapEnvelope, kind: z.literal('mismatches'), rows: z.array(ConsentMismatchRow).max(2000) }).strict(),
  z.object({ ...snapEnvelope, kind: z.literal('unlinked'), rows: z.array(ConsentUnlinkedRow).max(2000) }).strict(),
  z.object({ ...snapEnvelope, kind: z.literal('other'), rows: z.array(ConsentOtherRow).max(2000) }).strict(),
]);

// ---- S5 (run 2026-10-15b): progress of one long console job. key: flows (the flows read), lookup:<consentLookup row id>,
// intake:<mode>:<date> (an intake / consent push). done/total null = not known (the app shows a sliding bar). Never a name.
export const PROGRESS_KEY = /^(flows|lookup:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|intake:(intake|consent):\d{4}-\d{2}-\d{2})$/;
export const ProgressPush = z.object({ contractVersion: Version, consoleId: Uuid, takenAt: Iso, key: z.string().regex(PROGRESS_KEY),
  done: z.number().int().min(0).max(100000).nullable(), total: z.number().int().min(1).max(100000).nullable(), stage: Cut(60) }).strict();

// ---- Rev 16 (Connection Audit, spec ys-connection/2026-10-22-connection-audit §3): one Elvanto source per body, as a
// cell table. The console only splits the CSV and keeps the allowed columns; YS parses the cells (audit-parse.ts).
export const AUDIT_SOURCES = ['service', 'group', 'team', 'connect', 'decision'] as const;
export const AUDIT_FAIL = ['read', 'timeout', 'budget', 'empty'] as const;
/** The only form columns that leave the PC (connect + decision). 11.1 keeps a byte copy: audit-form-headers.json.
 *  No phone column: the follow-up phone comes from the service list only (bug 5). `What grade are you in?` is the
 *  Decision form's grade question (Brisbane - Youth - Decision Form, operator sample 2026-10-22). */
export const AUDIT_FORM_HEADERS = ['First Name', 'Last Name', 'Preferred Name', 'Date Submitted', 'Submitted', 'Grade',
  'School Grade', 'Year', 'Gender', 'What grade are you in?'] as const;
const AuditCell = Cut(200);                  // an over-long cell is cut, not refused (push tolerance)
const AuditHeader = z.string().max(120);     // may be empty (Elvanto group/matrix exports)
const FormHeader = z.enum(AUDIT_FORM_HEADERS); // an unexpected form column (prayer, health text) refuses the push
const auditBase = { contractVersion: Version, consoleId: Uuid, takenAt: Iso, exportedAt: Iso };
const auditOk = <S extends (typeof AUDIT_SOURCES)[number], H extends z.ZodType<string>>(source: S, maxRows: number, header: H) =>
  z.object({ ...auditBase, source: z.literal(source), status: z.literal('ok'),
    headers: z.array(header).min(1).max(400), rows: z.array(z.array(AuditCell).max(400)).max(maxRows) }).strict();
export const AuditPush = z.union([
  auditOk('service', 3000, AuditHeader), auditOk('group', 8000, AuditHeader), auditOk('team', 1500, AuditHeader),
  auditOk('connect', 3000, FormHeader), auditOk('decision', 3000, FormHeader),
  z.object({ ...auditBase, source: z.enum(AUDIT_SOURCES), status: z.literal('failed'), reason: z.enum(AUDIT_FAIL) }).strict(),
]).superRefine((b, ctx) => { // every row has exactly headers.length cells
  if (b.status === 'ok') b.rows.forEach((r, i) => {
    if (r.length !== b.headers.length) ctx.addIssue({ code: 'custom', path: ['rows', i], message: 'row length != headers length' });
  });
});
export type AuditPushBody = z.infer<typeof AuditPush>;
export const AuditPushResponse = z.object({ applied: z.boolean(), source: z.enum(AUDIT_SOURCES),
  status: z.enum(['stored', 'stale', 'shape', 'failed-recorded']) }).strict();

// ---- Rev 18 (bus consent, spec 2026-10-22 §5.2/§7): one row per child of an Elvanto bus consent submission. PII-allowlisted:
// exactly these fields leave the console PC. Over-long text is cut (push tolerance); anything else unknown refuses the push.
export const BusConsentFormRow = z.object({
  submissionId: Uuid, childIndex: z.number().int().min(0).max(9), submittedAt: Iso,
  first: Name, last: Name,
  grade: Grade, gender: Gender.nullable(), mobile: Cut(20), school: Cut(80),
  address: z.object({ line1: Cut(120), line2: Cut(120), postcode: Cut(10), city: Cut(60), state: Cut(20) }).strict(),
  parentName: Cut(120), parentPhone: Cut(20), pickup: z.boolean().nullable(), pickupBy: Cut(120),
}).strict();
export const BusConsentFormsPush = z.object({ contractVersion: Version, consoleId: Uuid, takenAt: Iso, checkedAt: Iso,
  rows: z.array(BusConsentFormRow).max(2000) }).strict();
export type BusConsentFormsPushBody = z.infer<typeof BusConsentFormsPush>;
export const BusConsentFormsResponse = z.object({ applied: z.boolean(), rows: z.number().int().min(0),
  new: z.number().int().min(0), unmatched: z.number().int().min(0) }).strict();

// ---- Rev 20 (door search): the youth one doorSearch row found (not archived, Youth Demographic, this location). Names, grade and
// gender only: never a phone, address or birthday. No hit never pushes (the console answers refused person-unknown instead).
export const DoorSearchRow = z.object({ personId: Uuid, firstName: Name, lastName: z.string().trim().max(60).transform(stripHidden), gender: Gender.nullable(), grade: Grade }).strict();
export const DoorSearchPush = z.object({ contractVersion: Version, consoleId: Uuid, takenAt: Iso, requestId: Uuid,
  rows: z.array(DoorSearchRow).min(1).max(10) }).strict();

/** Rev 36: the people one claimed rosterRefresh or profileSet row named, read just now. gone = archived or not a youth: made inactive. Nobody else is touched. */
export const RosterRowsPush = z.object({ contractVersion: Version, consoleId: Uuid, takenAt: Iso, requestId: Uuid,
  rows: z.array(RosterRow).max(25), gone: z.array(Uuid).max(25) }).strict();

export const PUSH_SCHEMAS = { roster: push(RosterRow), services: push(ServiceRow), groups: push(GroupRow),
  flows: push(FlowRow).extend({ steps: z.array(FlowStep).max(2000).optional() }), // T12: optional (rev 5)
  intakePlan: IntakePush, consentPlan: ConsentPush, consentLookup: ConsentLookupPush, progress: ProgressPush, audit: AuditPush, busConsentForms: BusConsentFormsPush, consentSnapshot: ConsentSnapshotPush, doorSearch: DoorSearchPush, rosterRows: RosterRowsPush } satisfies Record<(typeof PUSH_KINDS)[number], z.ZodTypeAny>;
export const PushResponse = z.object({ applied: z.boolean(), rows: z.number().int().min(0).optional(),
  matched: z.object({ auto: z.number().int().min(0), ambiguous: z.number().int().min(0) }).optional() });

// ---- POST /sync/leaders (T8, rev 5): the envelope only; the reply is every active app leader's full name.
export const LeadersRequest = z.object({ contractVersion: Version, consoleId: Uuid });
// Consent automation (rev 25): the alerts call may name the consent prompts due now (counts only). Optional; an older console sends none.
const DueN = z.number().int().min(0).max(10000);
export const AlertsRequest = LeadersRequest.extend({ due: z.array(z.object({ kind: z.enum(['consentText', 'consentRecord']),
  date: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/),
  counts: z.object({ save: DueN, text: DueN, record: DueN, assume: DueN, move: DueN, held: DueN }).strict() }).strict()).max(2).optional() });
export const LeadersResponse = z.object({ contractVersion: Version, names: z.array(z.string().max(200)).max(2000) });

// ---- POST /sync/import and /sync/import/status (X2, 2 Jan 2027): an attendance file as its CSV text, and whether one landed.
// Additive; an older console never calls them. No LINK_REV change. The type's message is fixed: zod's own quotes what was sent.
export const DirectImportStatusRequest = z.object({ contractVersion: Version, consoleId: Uuid, uploadId: Uuid });
export const DirectImportRequest = DirectImportStatusRequest.extend({ type: z.enum(['service', 'groups'], { errorMap: () => ({ message: 'service or groups' }) }),
  filename: Text(200).min(1), csv: z.string(), byHand: z.boolean() });

// Part 2 reconciliation (spec 2026-10-17 s5.8). Additive; no contract version bump (an older console never calls it).
export const ReconcileLatestRequest = z.object({ contractVersion: Version, consoleId: Uuid });
const CheckState = z.union([z.object({ count: z.number().int().min(0), noId: z.number().int().min(0).optional() }).strict(),
  z.object({ error: z.literal(true) }).strict()]);
export const ReconcileLatestResponse = z.object({
  contractVersion: Version,
  run: z.object({ ranAt: z.string(), ok: z.boolean(),
    checks: z.object({ checkins: CheckState, unmatched: CheckState, lifegroups: CheckState, members: CheckState }) }).nullable(),
  entries: z.array(z.object({ tier: z.enum(['now', 'later']), code: z.string().max(80), line1: z.string().max(300),
    count: z.number().int().min(0), counted: z.boolean(), lastSeen: z.string() })).max(200),
});

// ---- POST /sync/night-summary (Friday night check, 2026-11-05): read only, counts and closed values only, never a name or text.
// Additive; an older console never calls it. No LINK_REV change.
export const NIGHT_SECTIONS = ['outbox', 'taps', 'errors', 'imports', 'reconcile', 'console', 'services', 'roster', 'people'] as const;
const NIGHT_MAX_MS = 48 * 3_600_000;
export const NightSummaryRequest = z.object({ contractVersion: Version, consoleId: Uuid, section: z.enum(NIGHT_SECTIONS), from: Iso, to: Iso }).strict()
  .refine((r) => Date.parse(r.from) < Date.parse(r.to), 'from must be before to')
  .refine((r) => Date.parse(r.to) - Date.parse(r.from) <= NIGHT_MAX_MS, 'window is at most 48 h');
/** Every refusal code a link_log `refused:CODE` outcome can carry: each super('X') in src/core/errors, plus INTERNAL and not-landed (link.service). */
export const REFUSAL_CODES = ['NOT_FOUND', 'FORBIDDEN', 'UNAUTHORIZED', 'BAD_REQUEST', 'CONFLICT', 'MUST_CHANGE_PASSWORD', 'MODULE_DISABLED',
  'SETUP_INCOMPLETE', 'RATE_LIMITED', 'LINK_UNAVAILABLE', 'LINK_DNC', 'CONSENT_CHECK_FIRST', 'CONSENT_FLOW_UNKNOWN', 'LINK_BUSY_ROW',
  'LINK_ALREADY_DONE', 'LINK_ID_REUSED', 'LINK_EDIT_IN_ELVANTO', 'LINK_DUPLICATE', 'LINK_STILL_SENDING', 'LINK_TOO_OLD', 'LINK_STALE', 'INTAKE_STALE',
  'LINK_NOT_YOURS', 'LINK_OFF', 'LINK_CONTRACT_MISMATCH', 'VALIDATION_ERROR', 'INTERNAL', 'not-landed'] as const;
/** The retired 'shadowed' status (PY-P3) may still sit on old rows, so the night summary's status enum adds it. */
export const NIGHT_STATUSES = [...STATUSES, 'shadowed'] as const;
const N = z.number().int().min(0);
const Lat = z.object({ n: N, p50S: N, p95S: N, maxS: N }).strict();
const Att = z.object({ a1: N, a2to4: N, a5plus: N, max: N }).strict();
const PerBucket = <T extends z.ZodTypeAny>(t: T) => z.object({ door: t, intake: t, other: t }).strict();
export const NightOutbox = z.object({
  groups: z.array(z.object({ type: z.enum(ACTION_TYPES), status: z.enum(NIGHT_STATUSES), reason: z.enum([...REASONS, 'other']).nullable(), n: N }).strict()),
  latency: PerBucket(Lat), attempts: PerBucket(Att),
  openTotals: z.object({ unclear: N, pending: N, claimed: N }).strict(),
  oldestPendingAgeS: N.nullable(),
}).strict();
export const NightTaps = z.object({ tapCount: N, peakPerMinute: N, distinctDevices: N, replay: N,
  refused: z.record(z.enum([...REFUSAL_CODES, 'other']), N), truncated: z.boolean() }).strict();
export const ERROR_CODE_RE = /^[A-Za-z0-9_-]{1,80}$/;
export const NightErrors = z.object({ ignored: N, capped: z.boolean(),
  groups: z.array(z.object({ category: z.enum(['server', 'link', 'elvanto-form', 'client', 'reconcile', 'audit']), tier: z.enum(['now', 'later', 'fyi']),
    status: z.number().int().min(0).max(599).nullable(), code: z.string().regex(ERROR_CODE_RE), n: N,
    oldestFirstSeen: Iso, inWindow: z.boolean() }).strict()) }).strict();
const ImportOne = z.object({ rowCount: N, sessionsAdded: N, importedAt: Iso }).strict();
export const NightImports = z.object({
  rows: z.array(z.object({ type: z.enum(['service', 'lifegroup']), status: z.enum(['ok', 'error']), rowCount: N, sessionsAdded: N, importedAt: Iso }).strict()),
  previous: z.object({ service: ImportOne.nullable(), lifegroup: ImportOne.nullable() }).strict() }).strict();
export const NightReconcile = z.object({ ranAt: Iso, ok: z.boolean(),
  checks: z.object({ checkins: CheckState, unmatched: CheckState, lifegroups: CheckState, members: CheckState }).strict() }).strict().nullable();
export const NightConsole = z.object({
  consoles: z.array(z.object({ self: z.boolean(), lastSeenAt: Iso, contractVersion: N, consoleVersion: z.string().regex(/^[\w.@-]{1,40}$/), linkRev: N,
    inWindow: z.boolean(), pollSeconds: N }).strict()),
  mirror: z.array(z.object({ kind: z.enum(MIRROR_KINDS), takenAt: Iso, appliedAt: Iso, rowCount: N }).strict()),
  appLinkRev: N }).strict();
export const NightServices = z.object({ rows: z.array(z.object({ ymd: Ymd, startsAt: Iso, rooms: N, checkedIn: N }).strict()) }).strict();
export type NightOutbox = z.infer<typeof NightOutbox>;
export type NightTaps = z.infer<typeof NightTaps>;
export type NightErrors = z.infer<typeof NightErrors>;
export type NightImports = z.infer<typeof NightImports>;
export type NightReconcile = z.infer<typeof NightReconcile>;
export type NightConsole = z.infer<typeof NightConsole>;
export type NightServices = z.infer<typeof NightServices>;

/** Appendix H: the codes the classifier (services/night-summary-holds) may return for a plan row's first hold, plus 'other' in the schema. */
export const HOLD_CODES = ['waiting-parent-form', 'possible-existing', 'same-person', 'flagged-items', 'check-match', 'siblings', 'unreadable-date', 'both-forms',
  'two-student-forms', 'unclear-save', 'saved-not-in-elvanto', 'form-list-long', 'profile-archived', 'approved-not-linked', 'approved-elsewhere', 'linked-unclear',
  'linked-unreadable', 'linked-differs', 'linked-unconfirmed', 'duplicate-search-failed', 'too-many-profiles', 'picked-no-match', 'profile-unreadable',
  'parent-category-unknown', 'location-not-on-form', 'location-not-set', 'notes-unreadable', 'parent-mobile', 'step-list-long', 'not-in-step-1', 'no-student-form',
  'not-in-consent-step', 'two-consent-forms', 'unsure-consent-form', 'late-consent-form', 'consent-unreadable', 'unmatched-consent-form', 'parent-not-texted',
  'parent-texted-unreadable', 'parent-texted-no-record', 'parent-texted-late', 'cannot-edit', 'waiting-replies', 'profile-in', 'first-child-pending'] as const;
export type HoldCode = (typeof HOLD_CODES)[number];
export const NightRoster = z.object({ groups: z.array(z.object({ kind: z.enum(['student', 'leader', 'other']), match: z.enum(['auto', 'manual', 'none', 'ambiguous', 'ignored']),
  active: z.boolean(), hasGrade: z.boolean(), n: N }).strict()) }).strict();
const PlanMode = z.enum(['intake', 'consent']);
export const NightPeople = z.object({ siteToday: Ymd,
  rows: z.array(z.object({ mode: PlanMode, date: Ymd, status: z.enum(['needs-you', 'ready', 'done']), code: z.enum([...HOLD_CODES, 'other']), n: N }).strict()),
  dates: z.array(z.object({ mode: PlanMode, date: Ymd, takenAt: Iso.nullable(), rowCount: N, cut: z.boolean(), refreshAsked: z.boolean() }).strict()),
  notFoundHeldInIntake: N,
  unsent: z.array(z.object({ reason: z.enum(['unreachable', 'form-changed', 'failed', 'unconfirmed']), n: N, nearPurge: N, oldestS: N }).strict()) }).strict();
export type NightRoster = z.infer<typeof NightRoster>;
export type NightPeople = z.infer<typeof NightPeople>;

// ---- Error bodies (spec 3.1); extra fields (expected, details) pass through.
export const ErrorBody = z.object({ code: z.enum(SYNC_ERROR_CODES), message: z.string() }).passthrough();
