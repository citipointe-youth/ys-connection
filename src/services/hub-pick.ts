// Auto run (spec 2026-12-07-auto-run-design.md, section 2): the SPA's bulk row picker, on the server. A straight port of
// public/index.html's _hubFamilies / _hubStage / _hubTextNext / _hubStray / _hubBulkRows / _ikReadyRows / _ikTodo / _ikTextStep /
// _ikSaveBlock / _ikTextBlock / _ikSaveAllItems / _ikSkipLabel (keep the two in step), plus the three tightenings of 2.1 in
// `candidates` only. Pure: no clock, no repos. Staleness is `list.stale`, worked out by the intake service. No row names leave
// here except the titles the confirm modal already shows.
import { isDnc } from '../core/link-contract';
import type { ActionType, LinkRosterRow } from '../core/link-types';
import type { IntakeMode, PlanStatus } from '../repositories/interfaces/link-intake.repository';
import type { IntakeActionView } from './link-intake.service';
import { addDays, dncKey, matchFold } from './link-rules';

export type PickKind = 'save' | 'text' | 'consent' | 'approve';

/** One list row as readListRaw returns it (the GET /link/hub shape). Newest action first, none cancelled. */
export interface HubRow { key: string; status: PlanStatus; title: string; reason: string; outcome: string; hasText: boolean;
  declined: boolean; personId: string | null; family: string | null;
  /** 0078: does a family Save still have a step to do, and the parent's Elvanto person. null/absent = pushed before it. */
  stepsLeft?: boolean | null; parentId?: string | null; actions: IntakeActionView[] }
export interface HubList { date: string; takenAt: string | null; stale: boolean; rows: HubRow[] }
export interface Cand { mode: IntakeMode; date: string; row: HubRow }
/** True when the row's person is on the DNC list (roster consent contact/all), by id or by name. */
export type DncTest = (row: HubRow) => boolean;

/** A needs-you row whose hold is the early week's "Waiting for replies until ..." (the console's waitText). */
export const isWaiting = (r: { status: string; reason?: string | null }) => r.status === 'needs-you' && String(r.reason ?? '').startsWith('Waiting for replies until');
const openAct = (a: Pick<IntakeActionView, 'status'>) => a.status === 'pending' || a.status === 'claimed'; // _ikOpenAct
const isText = (s: { key?: string }) => String(s.key ?? '').startsWith('complete:parent:'); // _ikIsText
/** Ready rows a bulk save may take: nothing of theirs open, and no save already sent / unclear (_ikReadyRows). */
const readyRow = (r: HubRow) => {
  if (r.status !== 'ready' || r.actions.some(openAct)) return false;
  const s = r.actions.find((a) => (a.type === 'intakeSave' || a.type === 'consentSave') && a.status !== 'cancelled');
  return !s || s.status === 'refused';
};
/** An existing student's consent form the console matched to ONE profile: ready with no outcome (_hubStray). */
const stray = (r: HubRow) => r.status === 'ready' && !r.outcome;
/** A ready row is waiting on the parent text, not a save, once its latest save went, or when no step is left to save (the student's steps were
 *  done in Elvanto) and no save is open or unclear (_hubTextNext). */
const textNext = (r: HubRow) => {
  if (!r.hasText) return false;
  if (r.status !== 'ready') return true;
  const s = r.actions.find((a) => a.type === 'intakeSave' && a.status !== 'cancelled');
  return s?.status === 'sent' || (r.stepsLeft === false && (!s || s.status === 'refused'));
};

/** The title's names as roster name keys: the whole title, plus each `Last, First` pair (_ikFormName's split: "Sample, Jo, Sample, Bo"). */
const titleKeys = (title: string) => {
  const p = title.split(',').map((x) => x.trim()), keys = [dncKey(title, '')]; // a title already in First Last form is its own key
  if (p.length >= 2 && p.length % 2 === 0 && p.every(Boolean)) for (let i = 0; i < p.length; i += 2) keys.push(dncKey(p[i + 1]!, p[i]!));
  return keys;
};
export function dncTest(roster: LinkRosterRow[]): DncTest {
  const rows = roster.filter((r) => isDnc(r.consent));
  const ids = new Set(rows.map((r) => r.personId)), names = new Set(rows.map((r) => dncKey(r.firstName, r.lastName)));
  return (row) => (!!row.personId && ids.has(row.personId)) || titleKeys(row.title).some((k) => names.has(k));
}

type TextRow = Pick<HubRow, 'personId' | 'title' | 'family'> & { parentId?: string | null };
/** The same parent form, or the same parent in Elvanto. */
const sameParent = (a: TextRow, b: TextRow) => (!!a.family && a.family === b.family) || (!!a.parentId && a.parentId === b.parentId);
/** A parent text is off when this student, or any listed student (declined and done ones too) with the same parent, is do not contact.
 *  The one test behind Text all / auto run (`candidates`), a single text (link.service) and a waiting one (sync.service). */
export const textDnc = (row: TextRow, all: TextRow[], dnc: DncTest) => dnc(row as HubRow) || all.some((r) => sameParent(r, row) && dnc(r as HubRow));

const modeOf = (k: string): IntakeMode => (k.startsWith('consent|') ? 'consent' : 'intake');
const personOf = (m: IntakeMode, r: HubRow) => r.personId ?? (m === 'consent' ? r.key : null);
/** 2.1(1): people with an open (not done) declined row on any date, either mode. */
function declinedPeople(lists: Record<string, HubList>): Set<string> {
  const out = new Set<string>();
  for (const [k, l] of Object.entries(lists)) for (const r of l?.rows ?? []) {
    const p = personOf(modeOf(k), r);
    if (r.declined && r.status !== 'done' && p) out.add(p);
  }
  return out;
}

interface Kid { intake?: Cand; consent?: Cand }
/** _hubFamilies without the families: one kid per person (intake by personId, else by row key; a newer date wins; the consent row joins on key). */
function kidsOf(lists: Record<string, HubList>): Kid[] {
  const gone = declinedPeople(lists), kids: Kid[] = [], byPerson = new Map<string, Kid>();
  const of = (m: IntakeMode) => Object.entries(lists).filter(([k, l]) => k.startsWith(m + '|') && l).sort(([a], [b]) => a.localeCompare(b)).map(([, l]) => l);
  for (const l of of('intake')) for (const r of l.rows ?? []) {
    if (r.declined || (r.personId && gone.has(r.personId))) continue;
    const pk = r.personId || 'k:' + r.key, was = byPerson.get(pk), c: Cand = { mode: 'intake', date: l.date, row: r };
    if (was) { was.intake = c; continue; }
    const kid: Kid = { intake: c };
    kids.push(kid); byPerson.set(pk, kid);
  }
  for (const l of of('consent')) for (const r of l.rows ?? []) {
    if (r.declined || gone.has(r.key)) continue;
    const c: Cand = { mode: 'consent', date: l.date, row: r }, kid = byPerson.get(r.key);
    if (kid) kid.consent = c; else { const nk: Kid = { consent: c }; kids.push(nk); byPerson.set(r.key, nk); } // later date replaces, as _hubFamilies' add('p:'+key)
  }
  return kids;
}
/** _hubStage, the branches these kinds read: 'elvanto' (save / text), 'decided' (consent / approve); anything else is out. */
function stageOf(ir: HubRow | undefined, cr: HubRow | undefined): 'elvanto' | 'decided' | 'other' {
  if (cr && cr.status === 'done') return 'other';
  if (ir && ir.status === 'needs-you') return 'other';
  if (ir && (ir.status === 'ready' || ir.hasText)) return 'elvanto';
  return (cr && (cr.outcome || stray(cr))) ? 'decided' : 'other';
}

/** The rows a bulk of this kind would take, list level (= _hubBulkRows). `lists` is keyed '<mode>|<date>' as hub().lists. */
export function candidates(lists: Record<string, HubList>, kind: PickKind, dnc: DncTest): Cand[] {
  const out: Cand[] = [], intakeRows = Object.entries(lists).flatMap(([k, l]) => (modeOf(k) === 'intake' ? l?.rows ?? [] : []));
  for (const k of kidsOf(lists)) {
    const ir = k.intake?.row, cr = k.consent?.row, st = stageOf(ir, cr);
    if (kind === 'save' && st === 'elvanto' && ir && readyRow(ir) && ir.stepsLeft !== false) out.push(k.intake!);
    // 2.1(2): a text already sent or unclear never goes again (only an open one blocked it). 2.1(3): never a DNC person's parents.
    if (kind === 'text' && st === 'elvanto' && ir && textNext(ir) && !ir.actions.some(openAct)
      && !ir.actions.some((a) => a.type === 'intakeText' && (a.status === 'sent' || a.status === 'unclear')) && !textDnc(ir, intakeRows, dnc)) out.push(k.intake!);
    if (kind === 'consent' && st === 'decided' && cr && !stray(cr) && readyRow(cr)) out.push(k.consent!); // a stray approve: Approve all, not Save all
    if (kind === 'approve' && st === 'decided' && cr && stray(cr) && readyRow(cr)) out.push(k.consent!);
  }
  if (kind === 'text') { // one per parent, so the button's number is what goes: the newest list that is not stale gives the row
    const of = (c: Cand) => lists[`${c.mode}|${c.date}`]!;
    // Texted from another week's row: open or unclear, or sent after this list was read (a text still to do on a later read is a new step).
    const texted = (c: Cand) => intakeRows.some((r) => r !== c.row && sameParent(r, c.row) && r.actions.some((a) => a.type === 'intakeText'
      && (openAct(a) || a.status === 'unclear' || (a.status === 'sent' && Date.parse(a.resultAt ?? '') >= Date.parse(of(c).takenAt ?? '')))));
    const order = out.filter((c) => !texted(c)).sort((a, b) => Number(of(a).stale) - Number(of(b).stale) || b.date.localeCompare(a.date));
    const keep = new Set(order.filter((c, i) => !order.slice(0, i).some((o) => sameParent(o.row, c.row))));
    out.splice(0, out.length, ...out.filter((c) => keep.has(c)));
  }
  return out.sort((a, b) => a.row.title.localeCompare(b.row.title) || a.row.key.localeCompare(b.row.key));
}

/** Intake rows of this date the picker skips but an admin can fix: held (not Waiting), or an unclear save / text. Never declined, DNC or done. */
export function needALook(lists: Record<string, HubList>, date: string, dnc: DncTest): number {
  const gone = declinedPeople(lists);
  return (lists['intake|' + date]?.rows ?? []).filter((r) => {
    if (r.declined || r.status === 'done' || (r.personId && gone.has(r.personId)) || dnc(r)) return false;
    const last = r.actions.find((a) => a.type === 'intakeSave' || a.type === 'intakeText');
    // ponytail: a "Same person?" hold is a needs-you row, so it is counted here; the console's separate mismatch list is not in `lists`.
    return (r.status === 'needs-you' && !isWaiting(r)) || last?.status === 'unclear';
  }).length;
}

/** The FlowView fields "Mark all not received" reads (GET /link/flows as the admin). */
export interface NrFlow { rowId: string; flowId: string; stepId: string; personId: string | null; name: string; dnc: boolean; notReceivedOk: boolean;
  consentFriday: string | null; textedOn?: string | null; openAction: unknown; hold?: string | null }
const NR_FRESH_MS = 2 * 3_600_000; // the console re-reads the form copy every 30 min
const NR_BACK_DAYS = 35; // a Decline goes with its list row after 56 days, and the row can be three weeks older than the consent Friday
/** 24 Dec 2026: the step-0 students the hub's "Mark all not received" and Auto-record take in one go. notReceivedOk is the batch's own verdict
 *  (Friday passed, no consent, no consent row, not do not contact); on top: a recorded parent text, nothing on its way, no consent form of theirs or
 *  with their surname on file (a sibling's form may name them; an unmatched one has no person), no unfinished intake, that Friday within NR_BACK_DAYS,
 *  and its list and the form copy both read after its cut-off. `left` = markable one by one only. null = the form copy is missing, over 2 h old or
 *  has forms the console could not read, so nobody can be called "no reply". `snap` = link.consentSnapshot(); its rows are the console's. */
export function notReceivedAll(flows: NrFlow[], lists: Record<string, HubList>, snap: unknown,
  o: { cut: (friday: string) => number; now: number; today: string; dnc: DncTest }): { rows: NrFlow[]; left: string[] } | null {
  type Form = { name?: string; formName?: string; names?: string[]; personId?: string | null; linked?: { personId?: string } | null; linkedIds?: string[]; blocks?: { name?: string; personId?: string | null; linkedId?: string | null }[] };
  const kinds = (snap as { kinds?: Record<string, { rows?: unknown[]; total?: number | null; takenAt?: string } | null> } | null)?.kinds;
  const letters = (s = '') => matchFold(s).replace(/[^\p{L}]/gu, ''), replied = new Set<string>(), names: string[] = []; // every name on a form, letters only: "Mc Sample" = "McSample"
  let read = Infinity; // the oldest of the three copies
  for (const k of ['forms', 'mismatches', 'unlinked']) {
    const c = kinds?.[k], rows = c?.rows as Form[] | undefined;
    if (!c || !rows || c.total == null || c.total > rows.length) return null;
    read = Math.min(read, Date.parse(c.takenAt ?? ''));
    for (const r of rows) for (const s of [r.name, r.formName, ...(r.names ?? []), ...(r.blocks ?? []).map((b) => b.name)]) names.push(letters(s));
    for (const r of rows) for (const id of [r.personId, r.linked?.personId, ...(r.linkedIds ?? []), ...(r.blocks ?? []).flatMap((b) => [b.personId, b.linkedId])]) if (id) replied.add(id.toLowerCase());
  }
  if (!(read >= o.now - NR_FRESH_MS)) return null; // NaN too
  const busy = new Set<string>(), gone = new Set<string>();
  for (const [k, l] of Object.entries(lists)) for (const r of l.rows) {
    const p = personOf(modeOf(k), r);
    if (p && r.declined) gone.add(p); // _hubFamilies hides a declined person's step-0 row
    else if (p && modeOf(k) === 'intake' && (r.status !== 'done' || r.hasText)) busy.add(p);
  }
  const readSince = (fri: string) => {
    if (read < o.cut(fri) + 5 * 60_000 || // the console may reuse a form list up to 5 min old
      fri < addDays(o.today, -NR_BACK_DAYS)) return false;
    const l = lists['consent|' + fri];
    return l ? l.rows.length > 0 && !!l.takenAt && Date.parse(l.takenAt) >= o.cut(fri) : fri < addDays(o.today, -28); // no rows = maybe emptied (a filter in Elvanto); no list = cleared out (INTAKE_KEEP_DAYS), else never read
  };
  // Their surname, or any part of it over 2 letters, anywhere in a form's name. Too wide on purpose: a false hit only means one at a time.
  const onForm = (n: string) => {
    const last = n.includes(',') ? n.split(',')[0]! : n.trim().split(/\s+/).pop()!, parts = last.split(/[^\p{L}'’]+/u).map(letters).filter((w) => w.length > 2);
    return [letters(last), ...parts].some((w) => !w || names.some((x) => x.includes(w)));
  };
  const rows: NrFlow[] = [], left: string[] = [];
  for (const f of flows) {
    if (!f.notReceivedOk || !f.personId || !f.consentFriday || f.dnc || f.openAction || f.hold || gone.has(f.personId)) continue;
    const ok = !!f.textedOn && !replied.has(f.personId.toLowerCase()) && !onForm(f.name) && !busy.has(f.personId) && readSince(f.consentFriday)
      && !o.dnc({ personId: f.personId, title: f.name } as HubRow);
    if (ok) rows.push(f); else left.push(f.rowId);
  }
  return { rows, left };
}

export interface PickItem { key: string; title: string; outcome: string; assume?: boolean; sendTo?: string; stepText?: string; payload: Record<string, unknown> }
interface Step { key: string; state: string; role?: string; text?: string; sms?: { name?: string; last3?: string } | null }
interface Plan { holds?: { text: string }[]; steps?: Step[]; outcome?: string }
/** The GET /link/intake/row reply shape (intake.row). */
export interface RowDetail { row: { key: string; status: PlanStatus; title: string }; detail: unknown; unreadable: boolean; actions: IntakeActionView[] }

/** Steps a family Save confirms: not done, not the parent text; held only by "Waiting for parent form" = the student's own steps (_ikTodo). */
export const todoOf = (d: Plan | null) => {
  const hs = d?.holds ?? [], wait = hs.length > 0 && hs.every((h) => h.text === 'Waiting for parent form');
  return (d?.steps ?? []).filter((s) => s.state !== 'done' && !isText(s) && (!wait || s.role === 'student'));
};
const STALE = 'over 2 hours old (tap Refresh)'; // _ikSkipLabel's wording

/** Detail level: _ikSaveBlock / _ikTextBlock + the item _ikSaveAllItems / _hubBulkOpen build. Labels are _ikSkipLabel's, counts only. */
export function gate(det: RowDetail, list: HubList, kind: PickKind): { item: PickItem } | { skip: { title: string; why: string } } {
  const { row, actions } = det, title = row.title, d = det.detail as Plan | null, date = list.date;
  const skip = (why: string) => ({ skip: { title, why } });
  const open = (...types: ActionType[]) => actions.some((a) => types.includes(a.type) && openAct(a));
  const stale = !list.takenAt || list.stale;
  if (kind === 'text') {
    const s = (d?.steps ?? []).find((x) => x.state !== 'done' && isText(x));
    if (!s) return skip('no text to send');
    if (actions.some((a) => a.type === 'intakeText' && (a.status === 'sent' || a.status === 'unclear'))) return skip('done'); // 2.1(2) at detail depth: the list sees only 3 actions
    if (todoOf(d).length) return skip('save first');
    if (stale) return skip(STALE);
    if (open('intakeAnswer')) return skip('updating plan');
    if (open('intakeSave', 'intakeText')) return skip('waiting for the console');
    return { item: { key: row.key, title, outcome: '', stepText: s.text, sendTo: s.sms ? `Text ${s.sms.name} (…${s.sms.last3})` : s.text, payload: { date, row: row.key, key: s.key } } };
  }
  if (!d) return skip(det.unreadable ? 'unreadable: refresh' : 'nothing to save');
  if (row.status === 'done') return skip('done');
  if (stale) return skip(STALE);
  const hs = d.holds ?? [], wait = hs.length > 0 && hs.every((h) => h.text === 'Waiting for parent form'); // the student may go
  if (row.status === 'needs-you' && !wait) return skip('need a choice');
  if (open('intakeAnswer')) return skip(hs.some((h) => h.text === 'Unclear save — check in Elvanto') ? 'check the unclear save first' : 'updating plan');
  if (open('intakeSave', 'consentSave', 'intakeText', 'consentChoice')) return skip('waiting for the console');
  const keys = todoOf(d).map((s) => s.key);
  if (!keys.length) return skip('nothing to save');
  const was = d.outcome ?? '';
  return { item: { key: row.key, title, outcome: kind === 'approve' ? 'Approve to profile' : was, assume: was === 'No reply: assume consent',
    payload: kind === 'save' ? { date, row: row.key, confirmed: keys, one: false } : { date, row: row.key, confirmed: keys } } };
}
