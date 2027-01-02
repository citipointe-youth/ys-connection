// T4 (contract X19): youth intake + consents in the app, admin only (spec 2026-10-13-intake-consent-app-spec.md §3, §5,
// §6). The console plans and writes Elvanto; this app stores its pushed plans per (mode, date), shows them, and queues the
// admin's decisions as outbox rows (intakeAnswer / intakeSave / consentSave / intakeText via /link/batch).
// Never logs a value: the error log gets codes, routes and roles only.
import { z } from 'zod';
import type { Actor } from '../core/entities/user';
import type { AppSettings } from '../core/entities/settings';
import type { ActionType, Capabilities, LinkRosterRow, OutboxRow } from '../core/link-types';
import { ConsentPush, IDEMPOTENT_ACTIONS, INTAKE_TYPES, IntakeNote, IntakePush, Uuid } from '../core/link-contract';
import { BadRequestError, ForbiddenError, ModuleDisabledError } from '../core/errors/app-error';
import { IntakeStale } from '../core/errors/link-errors';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { consentsHubOn } from '../core/module-tree';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import type { ILinkIntakeRepository, IntakeMode, IntakeRowWrite } from '../repositories/interfaces/link-intake.repository';
import type { IServiceAttendanceRepository, ISettingsRepository } from '../repositories/interfaces/entity-repositories';
import type { ErrorLogService } from './error-log.service';
import type { LinkStatus } from './link.service';
import { canUseIntakeAdmin } from './access-control';
import { addDays, brisbaneToday, instantOf, weekdayOf } from './link-rules';
import { candidates, dncTest, gate as gatePick, isWaiting, needALook, notReceivedAll, todoOf, type HubList, type NrFlow, type PickItem, type PickKind } from './hub-pick';

export const INTAKE_STALE_MS = 2 * 3_600_000;  // a plan older than this greys out; Save / Text refuse
export const INTAKE_KEEP_DAYS = 28;           // done rows older than this are deleted, and a date once it has no rows left (8 weeks when its last push was empty); unprocessed rows stay until REFRESH_BACK_DAYS (consent hub: Done shows the last 4 weeks; was 14)
export const INTAKE_NOTE_MAX = 1900;
const HURRY_LOOKUP_MS = 5 * 60_000;           // L8: a consentLookup made in the last 5 min (any status: its own claim leased it)
const HURRY_VIEW_MS = 30 * 60_000;             // R1: an admin opened Intake in the last 30 min
const REFRESH_ASK_MS = 20 * 60_000;            // R2: a refresh ask is offered to the console for 20 min only (All can ask up to 16 dates, about 2 min each, so the last ones may expire unread); both repos restart it after the same time
const EMPTY_ASK_MS = 86_400_000;               // a past week with no rows at all is asked for again once a day
const REFRESH_BACK_DAYS = 56;                  // a Refresh may ask for a date up to 8 weeks back
const NEAR_PURGE_DAYS = REFRESH_BACK_DAYS - 14;  // F4 (2026-11-21): an unprocessed row this old is listed as near the clear-out
const INACTIVE_HOLD = 'Profile is Inactive';  // the console's hold text (rev 27, 4a). Inactive profiles show their consent fields: this is the fallback for a page with none
// L2 T21 (CH-Q9): the server no longer infers a Leave-inactive default from step keys; the console's choice step says what it does.
// 3 Dec hotfix 2 (Tom): the console holds an Inactive student (no mark, no consent fields on the page) with no parent in the consent flow under this text (no buttons). At ingest
// one with no service in 6 months (svc6m 0) is stored done, so only those who came to services stay in Needs action. Not known (null) stays.
export const INACTIVE_FLAG = 'Inactive: no parent in the consent flow';
const SVC_WINDOW_DAYS = 182;                  // "services in 6 months"
const INTAKE: readonly string[] = INTAKE_TYPES;
export const isIntakeType = (t: ActionType) => INTAKE.includes(t);
// A form mark ('form': an unmatched consent form) is in no plan list, so it never matches an intake/consent mode.
const modeOf = (t: ActionType, p?: Record<string, unknown>): IntakeMode | 'form' =>
  (t === 'intakeMark' ? (p as { mode: IntakeMode | 'form' }).mode : t === 'unclearMark' ? 'form' : t === 'consentSave' || t === 'consentChoice' ? 'consent' : 'intake'); // rev 27: an unclear mark is in no plan row either

const Ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Mode = z.enum(['intake', 'consent']);

/** The module + RBAC check (Off = 404 for everyone, On = the admin login only, else 403). */
export function intakeGate(actor: Actor, s: AppSettings): void {
  if (s.ministryConfig.modules.intakeAdmin !== 'on') throw new ModuleDisabledError('Intake');
  if (!canUseIntakeAdmin(actor, 'on')) throw new ForbiddenError('Only the admin can do this.');
}
/** Modular setup: the Consents hub (consent types, lookups, snapshot) is on with the Public consent form or Intakes. Admin only, as intake. */
export function consentsGate(actor: Actor, s: AppSettings): void {
  if (!consentsHubOn(s.ministryConfig.modules)) throw new ModuleDisabledError('Consents');
  if (!canUseIntakeAdmin(actor, 'on')) throw new ForbiddenError('Only the admin can do this.');
}

interface StepLike { key: string; action?: string; alone?: boolean; alts?: { key: string }[] }
/**
 * One intake batch item, after its payload parsed (§6): the date was pushed, the plan is under 2 h old (Save / Text),
 * every confirmed key is in the stored plan of that row, and an intakeAnswer note is an IntakeNote within 1,900.
 * Throws an AppError; the batch turns it into a per-item refusal.
 */
export async function checkIntakeItem(repo: ILinkIntakeRepository, type: ActionType, p: Record<string, unknown>,
  note: string | null, now: Date): Promise<void> {
  const mode = modeOf(type, p);
  const date = p.date as string;
  if (mode === 'form') { if (note !== null) throw new BadRequestError('A note can only go on an answer.'); return; } // an unmatched consent form's Decline / Undo: ids only, the console keeps the mark (nothing in a plan to check)
  const d = (await repo.dates(mode)).find((x) => x.date === date && x.takenAt);
  if (!d) throw new BadRequestError('This date is not in the plan. Refresh.');
  if (type === 'intakeAnswer') {
    if (note !== null) {
      let ok = note.length <= INTAKE_NOTE_MAX;
      try { ok = ok && IntakeNote.safeParse(JSON.parse(note)).success; } catch { ok = false; }
      if (!ok) throw new BadRequestError('These answers are too long or not readable.');
    }
    const family = p.family as string[];
    if (!(await repo.rows(mode, date)).some((r) => r.key === family[0])) throw new BadRequestError('This family is not in the plan. Refresh.');
    return;
  }
  if (note !== null) throw new BadRequestError('A note can only go on an answer.');
  if (type === 'intakeMark') { // rev 24: decline / undo needs only the row in the plan; no staleness check (a stale plan can still be declined)
    if (!(await repo.rows(mode, date)).some((r) => r.key === p.row)) throw new BadRequestError('This family is not in the plan. Refresh.');
    return;
  }
  // L2 T17 (CH-X2): YS owns the Decline; a save on a declined row is refused (consentApprove targets a form, not a plan row).
  if ((await repo.rows(mode, date)).some((r) => r.key === p.row && r.declined)) throw new BadRequestError(DECLINED_REFUSAL);
  if (now.getTime() - Date.parse(d.takenAt!) > INTAKE_STALE_MS) throw new IntakeStale();
  if (type === 'consentChoice') { // rev 28: a button on one consent plan row; no step keys to check (the console plans the steps from the mark)
    if (!(await repo.rows(mode, date)).some((r) => r.key === p.row)) throw new BadRequestError('This family is not in the plan. Refresh.');
    return;
  }
  const x = await repo.detail(mode, date, p.row as string);
  const plan = x?.detail as { steps?: StepLike[]; extras?: StepLike[] } | null | undefined;
  if (!plan || !Array.isArray(plan.steps)) throw new BadRequestError('This family is not in the plan. Refresh.');
  const extras = plan.extras ?? [];
  const all = [...plan.steps, ...extras];
  const known = new Set(all.flatMap((s) => [s.key, ...(s.alts ?? []).map((a) => a.key)]));
  const keys = type === 'intakeText' ? [p.key as string] : (p.confirmed as string[]);
  if (keys.some((k) => !known.has(k))) throw new BadRequestError('This plan changed. Refresh and check again.');
  if (p.resend === true) { // rev 25 R3b: only keys the console named stuck, and only the writers safe to repeat
    const stuck = new Set(((x!.detail as { stuck?: string[] }).stuck) ?? []);
    const safe = new Set<string>(IDEMPOTENT_ACTIONS);
    if (keys.some((k) => !stuck.has(k) || !safe.has(all.find((y) => y.key === k)?.action ?? ''))) throw new BadRequestError('This step cannot be saved again from here. Check it in Elvanto.');
  }
  if (type === 'intakeSave') {
    // The parent text is its own row with its own confirm (D16 / B6), never part of a Save.
    if (keys.some((k) => k.startsWith('complete:parent:'))) throw new BadRequestError('The parent text is sent on its own.');
    if (p.one === true) {
      const s = all.find((y) => y.key === keys[0] || (y.alts ?? []).some((a) => a.key === keys[0]));
      if (!s || !(s.alone || extras.includes(s))) throw new BadRequestError('This step is saved with the family.');
    }
  }
}

/** A list row's outbox action, for the chips and the per-step results (admin only: step keys hold value hashes). */
export interface IntakeActionView { id: string; type: ActionType; status: OutboxRow['status']; reason: string | null;
  detail: string | null; steps: OutboxRow['steps']; stop: OutboxRow['stop']; createdAt: string; resultAt: string | null }
export { isWaiting };
const actionView = (r: OutboxRow): IntakeActionView => ({ id: r.id, type: r.type, status: r.status, reason: r.reason,
  detail: r.detail, steps: r.steps ?? null, stop: r.stop ?? null, createdAt: r.createdAt, resultAt: r.resultAt });
/** The row key an intake outbox row is about (the student form for an answer, else payload.row). */
const rowKeyOf = (r: OutboxRow) => {
  const p = r.payload as { row?: string; family?: string[] };
  return p.row ?? p.family?.[0] ?? null;
};

export interface IntakeServiceDeps {
  intake: ILinkIntakeRepository; link: ILinkRepository; settings: ISettingsRepository;
  /** GET /link/status, for the console banner (online, last seen, capabilities, consoleLinkRev). */
  status: (actor: Actor, head?: boolean) => Promise<LinkStatus>;
  /** Rev 28: the attended-services count for Inactive-held consent rows (svc6m). Absent = the key is never added. */
  attendance?: Pick<IServiceAttendanceRepository, 'countAttendedSince'>;
  /** The one 60 s cached roster read (makeDnc's). Absent = an uncached `link.roster()`. */
  roster?: () => Promise<LinkRosterRow[]>;
  now?: () => Date;
  errorLog?: Pick<ErrorLogService, 'record'>;
  /** Auto run: the last run state per kind, for GET /link/hub (the auto-run service, wired in Task 7). Absent = `autoRun: null`. */
  autoRunState?: () => Promise<unknown>;
}

/** The SPA matches this text to name the declined rows in a Save all refusal (pinned by l2-hub.spa.test.ts). */
export const DECLINED_REFUSAL = 'This one is declined. Undo the decline first.';
type Mark = { mode?: string; date?: string; row?: string; mark?: string };
/** A live (not cancelled) Decline/Undo of the same row (mode, date, row) as x. */
const sameRowMark = (x: Mark) => (a: Pick<OutboxRow, 'status' | 'payload'>) => {
  const y = a.payload as Mark;
  return a.status !== 'cancelled' && y.mode === x.mode && y.date === x.date && String(y.row) === String(x.row) && (y.mark === 'decline' || y.mark === 'undo');
};
/** L2 fix X2-2: an accepted Decline / Undo sets YS's flag at once (T17). When that mark ends refused (the console's answer, or the
 *  too-old sweep) and no newer mark of the row is live, the flag goes back, so YS and the console agree again. Idempotent. */
export async function revertRefusedMarks(link: Pick<ILinkRepository, 'getAction' | 'listActions'>, intake: Pick<ILinkIntakeRepository, 'setDeclined'>, ids: string[]) {
  let all: OutboxRow[] | undefined; // read once, only when a refused mark needs it
  for (const id of ids) {
    const row = await link.getAction(id), x = (row?.payload ?? {}) as Mark;
    if (row?.type !== 'intakeMark' || row.status !== 'refused' || (x.mode !== 'intake' && x.mode !== 'consent') || (x.mark !== 'decline' && x.mark !== 'undo')) continue;
    // IA-102 (X2-1's rule): this row's live Decline/Undo marks, newest first. The newest one not refused owns the flag; when
    // every mark is refused, none reached the console, so the row goes back to before the oldest one (an Undo was on a declined row).
    const marks = (all ??= await link.listActions({ types: ['intakeMark'] })).filter(sameRowMark(x));
    if (marks[0] && marks[0].status !== 'refused') continue; // a live mark owns it
    const m = marks.find((a) => a.status !== 'refused'), r = marks[marks.length - 1] ?? row;
    await intake.setDeclined(x.mode, x.date!, String(x.row), m ? (m.payload as Mark).mark === 'decline' : (r.payload as Mark).mark === 'undo');
  }
}
/** L2 fix X2-2/X2-5: a Decline/Undo of the same row (mode, date) queued after this intakeMark and not cancelled. */
export async function newerMark(link: Pick<ILinkRepository, 'listActions'>, row: Pick<OutboxRow, 'id' | 'payload'>) {
  const marks = await link.listActions({ types: ['intakeMark'] }); // newest first
  return marks.slice(0, Math.max(0, marks.findIndex((a) => a.id === row.id))).some(sameRowMark(row.payload as Mark));
}

/** B5: an unmatched form's whole-form Decline / Undo (intakeMark mode 'form', row = the form's subId) is kept by the app: the newest
 *  mark that is not refused or cancelled decides, and wins over the flag the console pushed. Limit: the outbox keeps answered rows 14 days;
 *  after that the console's own mark (sent as `declined` on every unlinked row) is the record. A per-block mark (row 'sub:i') is the console's. */
export async function overlayFormDeclines<T extends { subId?: unknown; declined?: boolean }>(link: Pick<ILinkRepository, 'listActions'>, rows: T[]): Promise<T[]> {
  const seen = new Map<string, boolean>();
  for (const a of await link.listActions({ types: ['intakeMark'] })) { // newest first
    const m = a.payload as Mark;
    if (m.mode !== 'form' || a.status === 'refused' || a.status === 'cancelled' || (m.mark !== 'decline' && m.mark !== 'undo') || seen.has(String(m.row))) continue;
    seen.set(String(m.row), m.mark === 'decline');
  }
  return seen.size ? rows.map((r) => (seen.has(String(r.subId)) ? { ...r, declined: seen.get(String(r.subId))! } : r)) : rows;
}

/** B1 (11 Dec 2026): a Decline cancels the row's waiting saves, texts and choices (same mode, date, row) so none goes out after the tap.
 *  A claimed one is already with the console: it cannot be stopped from here, only counted (the console refuses a declined row too). */
export async function cancelWaiting(link: Pick<ILinkRepository, 'listActions' | 'cancelPending'>, mode: IntakeMode, date: string, row: string, by: string) {
  let cancelled = 0, inFlight = 0;
  const types = ['intakeSave', 'consentSave', 'intakeText', 'consentChoice'] as ActionType[];
  for (const a of await link.listActions({ types, statuses: ['pending', 'claimed'], serviceDateFrom: date, serviceDateTo: date })) {
    const p = a.payload as Mark;
    if (modeOf(a.type) !== mode || p.date !== date || String(p.row) !== row) continue;
    if (a.status === 'pending' && await link.cancelPending(a.id, by)) cancelled++; else inFlight++; // false = picked up just now
  }
  // IA-2: a consent Decline also stops that person's form approve and form fix (keyed by personId, not by week; an unlinked approve has none).
  if (mode === 'consent') {
    for (const a of await link.listActions({ types: ['consentApprove', 'consentFix'], statuses: ['pending', 'claimed'] })) {
      if (String((a.payload as { personId?: unknown }).personId ?? '').toLowerCase() !== row.toLowerCase()) continue;
      if (a.status === 'pending' && await link.cancelPending(a.id, by)) cancelled++; else inFlight++;
    }
  }
  return { cancelled, inFlight };
}

/** The parent texts that are waiting, with the console, sent or unclear. Their step key (payload.key) is one per parent, not per week list. */
export const liveTexts = (link: Pick<ILinkRepository, 'listActions'>) => link.listActions({ types: ['intakeText'], statuses: ['pending', 'claimed', 'sent', 'unclear'] });

export function makeIntakeService(d: IntakeServiceDeps) {
  const clock = d.now ?? (() => new Date());
  const gate = async (actor: Actor) => { const s = await d.settings.getSettings(); intakeGate(actor, s); return s; };
  // ponytail: per instance (serverless), so at worst one purge per warm instance per hour; a DB-side schedule if that bites.
  let lastPurge = 0;
  const purgeIfDue = async (t: Date, tz: string) => {
    if (t.getTime() - lastPurge < 3_600_000) return;
    lastPurge = t.getTime();
    const today = brisbaneToday(t, tz);
    // An unprocessed row stays until a Refresh can no longer reach its date (8 weeks); then it can never be saved, so it goes too.
    const open = await d.intake.purge(addDays(today, -INTAKE_KEEP_DAYS), addDays(today, -REFRESH_BACK_DAYS));
    if (open) await d.errorLog?.record({ category: 'link', code: 'intake-purge-open', route: 'intake purge', count: open }); // F4: counts only
  };
  // the hub polls every 5 s: the roster read is makeDnc's 60 s cache (container passes it in).
  const roster = d.roster ?? (() => d.link.roster());
  const stale = (takenAt: string | null, t: Date) => !takenAt || t.getTime() - Date.parse(takenAt) > INTAKE_STALE_MS;
  const ofDate = (acts: OutboxRow[], mode: IntakeMode, date: string) =>
    acts.filter((r) => r.serviceDate === date && r.status !== 'cancelled' && modeOf(r.type, r.payload) === mode);
  /** Read now, never from the short cache: the auto run's picker and the family page. */
  const actionsOf = async (mode: IntakeMode, date: string) =>
    ofDate(await d.link.listActions({ types: [...INTAKE_TYPES], serviceDateFrom: date, serviceDateTo: date }), mode, date);

  // One mode's dates view (no date) or one date's list, without gate or status: the shared read behind list() and hub().
  // Worked out from three short-lived reads (dates and rows per mode, one of the outbox), so a hub poll costs the same however many dates it has.
  const readList = async (mode: IntakeMode, date: string | undefined, tz: string) => {
    const t = clock();
    const [dates, all] = await Promise.all([memo(`${mode}|#dates`, () => d.intake.dates(mode)), memo(`${mode}|#rows`, () => d.intake.rows(mode))]); // W0-2-09: once per mode per hub
    const rows = date ? all.filter((r) => r.date === date) : all;
    const dateView = (x: (typeof dates)[number]) => ({ date: x.date, takenAt: x.takenAt, stale: stale(x.takenAt, t), cut: x.cut,
      inputs: x.inputsFrom ? { from: x.inputsFrom, at: x.inputsAt } : null, refreshAskedAt: x.refreshAskedAt });
    if (!date) {
      const near = addDays(brisbaneToday(t, tz), -NEAR_PURGE_DAYS);
      return { nearPurge: rows.filter((r) => r.status !== 'done' && !r.declined && r.date <= near).length, dates: dates.map((x) => {
        const declined = rows.filter((r) => r.date === x.date && r.declined).length; // rev 24: counted apart, never in needs-you / ready / done
        const mine = rows.filter((r) => r.date === x.date && !r.declined);
        const n = (s: string) => mine.filter((r) => r.status === s).length;
        // 13 Nov 2026: a row held only for parent replies (the early consent week) is Waiting: nothing to do yet, so not a family that needs you.
        const waiting = mine.filter((r) => isWaiting(r)).length;
        return { ...dateView(x), counts: { needsYou: n('needs-you') - waiting, waiting, ready: n('ready'), done: n('done'), declined } };
      }) };
    }
    const x = dates.find((y) => y.date === date);
    const acts = ofDate(await memo('#acts', () => d.link.listActions({ types: [...INTAKE_TYPES] })), mode, date);
    // Rev 28: services attended in the last 182 days on a row held "Profile is Inactive" (or the no-parent flag). One query, none
    // without such a row. 3 Dec: no roster row, or a matched student with no attendance rows, is 0 (the roster is everyone seen in the same 182
    // days); review I3: a roster row with no matched student, or an empty roster, is null ("not known").
    // 3 Dec (503 bursts): worked out once at ingest (push below) and stored on the row; the GET only reads it.
    const heldSet = new Set(mode === 'consent' && d.attendance ? rows.filter((r) => r.reason.startsWith(INACTIVE_HOLD) || r.reason === INACTIVE_FLAG) : []);
    return { ...(x ? dateView(x) : { date: date, takenAt: null, stale: true, cut: false, inputs: null, refreshAskedAt: null }),
      rows: rows.map((r) => ({ key: r.key, status: r.status, title: r.title, reason: r.reason, outcome: r.outcome, fromApp: r.fromApp, hasText: r.hasText, declined: r.declined,
        personId: r.personId, family: r.family, stepsLeft: r.stepsLeft ?? null, parentId: r.parentId ?? null,
        ...(heldSet.has(r) ? { svc6m: r.svc6m ?? null } : {}),
        actions: acts.filter((a) => rowKeyOf(a) === r.key).slice(0, 3).map(actionView) })) };
  };
  type DateList = Awaited<ReturnType<typeof readList>>;
  // I-1 fix 4: the reads behind readList, cached with in-flight dedupe; a rejected read is not cached; a push clears it.
  // ponytail: per instance, 2.5 s; a shared cache only if pool refusals continue after Ship A.
  const HUB_CACHE_MS = 2500;
  const cache = new Map<string, { at: number; p: Promise<unknown> }>();
  function memo<T>(k: string, read: () => Promise<T>): Promise<T> {
    const now = clock().getTime(), hit = cache.get(k);
    if (hit && now - hit.at >= 0 && now - hit.at < HUB_CACHE_MS) return hit.p as Promise<T>;
    const entry = { at: now, p: read() };
    cache.set(k, entry);
    entry.p.catch(() => { if (cache.get(k) === entry) cache.delete(k); });
    return entry.p;
  }
  const headOf = async (actor: Actor) => {
    const st = await d.status(actor, true);
    return { console: st.console, consoleLinkRev: st.consoleLinkRev, appLinkRev: st.appLinkRev };
  };

  // ---- Auto run (spec 2026-12-07 section 2): the server row picker (hub-pick.ts) on the cached list reads.
  type Lists = Record<string, HubList>;
  const KINDS: PickKind[] = ['save', 'text', 'consent', 'approve'];
  const PICK_CAP = 50; // every bulk path caps at 50
  /** Every date's list of both modes (consent only when Intakes is off), one read at a time (the pool). A failed read throws: the picker fails closed. */
  const allLists = async (tz: string, ikOn: boolean): Promise<Lists> => {
    const lists: Record<string, DateList> = {};
    for (const m of ikOn ? (['intake', 'consent'] as const) : (['consent'] as const))
      for (const x of (await readList(m, undefined, tz)).dates!) lists[`${m}|${x.date}`] = await readList(m, x.date, tz);
    return lists as unknown as Lists; // the dated branch of readList: rows are always there
  };
  /** List-level counts of each kind's picker rows per date (hub().bulk). Only dates with a row appear. */
  const bulkCounts = (lists: Lists, rosterRows: LinkRosterRow[]) => {
    const dnc = dncTest(rosterRows), out = {} as Record<PickKind, Record<string, { n: number; assume: number }>>;
    for (const k of KINDS) {
      out[k] = {};
      for (const c of candidates(lists, k, dnc)) {
        const e = (out[k][c.date] ??= { n: 0, assume: 0 });
        e.n++;
        if (c.row.outcome === 'No reply: assume consent') e.assume++;
      }
    }
    return out;
  };
  /** The auto run's picker: no actor, no gate. Items are what the confirm modal lists; skipped carry the _ikSkipLabel wording. */
  const pick = async (kind: PickKind, scope: { date?: string; wk?: 'cur' | 'last' | 'all' } = {}) => {
    const s = await d.settings.getSettings(), tz = s.ministryConfig.structure.timeZone;
    const lists = await allLists(tz, s.ministryConfig.modules.intakeAdmin === 'on');
    let cs = candidates(lists, kind, dncTest(await roster()));
    if (scope.date) cs = cs.filter((c) => c.date === scope.date);
    if (scope.wk === 'cur' || scope.wk === 'last') { // Monday to Sunday, by the row's own date (the SPA goes by the family's newest date)
      const today = brisbaneToday(clock(), tz), from = addDays(today, -((weekdayOf(today) + 6) % 7) - (scope.wk === 'last' ? 7 : 0));
      cs = cs.filter((c) => c.date >= from && c.date <= addDays(from, 6));
    }
    const items: PickItem[] = [], skipped: { title: string; why: string }[] = [], acts = new Map<string, OutboxRow[]>();
    const texted = new Set(kind === 'text' ? (await liveTexts(d.link)).map((a) => String(a.payload.key)) : []); // one parent can be on two week lists: one text
    for (const c of cs.slice(0, PICK_CAP)) { // one at a time, never Promise.all (the Supavisor pool)
      const x = await d.intake.detail(c.mode, c.date, c.row.key);
      if (!x) { skipped.push({ title: c.row.title, why: "couldn't load" }); continue; }
      const ak = `${c.mode}|${c.date}`;
      if (!acts.has(ak)) acts.set(ak, await actionsOf(c.mode, c.date));
      const actions = acts.get(ak)!.filter((a) => rowKeyOf(a) === c.row.key).slice(0, 5).map(actionView);
      const r = gatePick({ row: x.row, detail: x.detail, unreadable: x.unreadable, actions }, lists[ak]!, kind);
      if ('skip' in r) { skipped.push(r.skip); continue; }
      const key = kind === 'text' ? String(r.item.payload.key) : null;
      if (key && texted.has(key)) { skipped.push({ title: c.row.title, why: 'same parent, one text only' }); continue; }
      if (key) texted.add(key);
      items.push(r.item);
    }
    return { items, skipped };
  };

  type More = { snapshot: () => Promise<unknown>; flows: () => Promise<unknown> };
  const nrOf = (s: AppSettings, flows: unknown, lists: Lists, snap: unknown, rows: LinkRosterRow[]) => {
    const st = s.ministryConfig.structure;
    return notReceivedAll((flows as { rows: NrFlow[] }).rows, lists, snap, { cut: (d) => instantOf(d, st.consentCutoff, st.timeZone), now: clock().getTime(), today: brisbaneToday(clock(), st.timeZone), dnc: dncTest(rows) });
  };
  /** Auto-record's older students (24 Dec 2026): the same rows as the hub's "Mark all not received", as completeStep items. A failed read throws. */
  const notReceived = async (more: More): Promise<PickItem[]> => {
    const s = await d.settings.getSettings(), lists = await allLists(s.ministryConfig.structure.timeZone, s.ministryConfig.modules.intakeAdmin === 'on');
    return (nrOf(s, await more.flows(), lists, await more.snapshot(), await roster())?.rows ?? []).map((f) => ({ key: f.rowId, title: f.name, outcome: '',
      payload: { rowId: f.rowId, flowId: f.flowId, stepId: f.stepId, personId: f.personId, notePrivate: false } }));
  };

  return {
    /** GET /link/intake?mode=[&date=]: the dates (counts), or one date's rows with their latest outbox actions. */
    async list(actor: Actor, q: unknown) {
      const s = await gate(actor);
      const f = z.object({ mode: Mode, date: Ymd.optional(), view: z.string().optional() }).parse(q ?? {});
      const tz = s.ministryConfig.structure.timeZone;
      await purgeIfDue(clock(), tz);
      if (f.view === '1') await d.intake.markViewed(); // B18: page entry only (the SPA's quiet 5 s reloads send no view)
      const [head, body] = await Promise.all([headOf(actor), readList(f.mode, f.date, tz)]);
      return { ...head, ...body };
    },

    /** CH-X4: GET /link/hub, the whole consent hub in one call: both modes' dates, every date's list, the snapshot and flows.
     *  A date whose read fails is named in `failed` (the SPA keeps its last copy); a mode's dates read failing throws (503: the SPA backs off). */
    async hub(actor: Actor, q: { view?: string }, more: More) {
      const s = await d.settings.getSettings();
      consentsGate(actor, s);
      const tz = s.ministryConfig.structure.timeZone;
      await purgeIfDue(clock(), tz);
      if (q.view === '1') await d.intake.markViewed(); // B18
      const ikOn = s.ministryConfig.modules.intakeAdmin === 'on';
      const [head, ik, cs, snap, flows] = await Promise.all([headOf(actor),
        ikOn ? readList('intake', undefined, tz) : null, readList('consent', undefined, tz),
        more.snapshot().catch(() => null), more.flows().catch(() => null)]);
      const intake = ik && { dates: ik.dates!, nearPurge: ik.nearPurge! }, consent = { dates: cs.dates!, nearPurge: cs.nearPurge! };
      const want = ([['intake', intake], ['consent', consent]] as const).flatMap(([m, v]) => (v ? v.dates.map((x) => [m, x.date] as const) : []));
      const got = await Promise.all(want.map(([m, dt]) => readList(m, dt, tz).catch(() => null)));
      const lists: Record<string, DateList> = {}, failed: string[] = [];
      want.forEach(([m, dt], i) => { const l = got[i], k = `${m}|${dt}`; if (l) lists[k] = l; else failed.push(k); });
      // Auto run: list-level counts of the picker's rows (the 5 s poll reads nothing new but the roster, cached 60 s) and the last run per kind.
      const [rost, autoRun] = await Promise.all([roster().catch(() => null), d.autoRunState ? d.autoRunState().catch(() => null) : null]);
      const bulk = rost ? bulkCounts(lists as unknown as Lists, rost) : null;
      // "Mark all not received": null (no button) unless every list, the form copy, the flows and the roster were read.
      const nr = flows && rost && !failed.length ? nrOf(s, flows, lists as unknown as Lists, snap, rost) : null;
      return { head, intake, consent, lists, failed, snap, flows, bulk, notReceived: nr && { ids: nr.rows.map((f) => f.rowId), left: nr.left }, autoRun: autoRun ?? null };
    },

    pick,
    notReceived,
    /** GET /link/hub/pick?kind=&date=|wk=: admin only; the module gates as the batch types need. */
    async pickFor(actor: Actor, q: unknown) {
      const s = await d.settings.getSettings();
      consentsGate(actor, s);
      const f = z.object({ kind: z.enum(['save', 'text', 'consent', 'approve']), date: Ymd.optional(), wk: z.enum(['cur', 'last', 'all']).optional() }).parse(q ?? {});
      if (f.kind === 'save' || f.kind === 'text') intakeGate(actor, s);
      return pick(f.kind, { date: f.date, wk: f.wk });
    },
    /** The save look / go pushes: this intake date's picker rows and need-a-look, list level only. */
    async counts(date: string): Promise<{ save: number; text: number; needLook: number }> {
      const s = await d.settings.getSettings(), lists = await allLists(s.ministryConfig.structure.timeZone, s.ministryConfig.modules.intakeAdmin === 'on');
      const rows = await roster(), b = bulkCounts(lists, rows);
      return { save: b.save[date]?.n ?? 0, text: b.text[date]?.n ?? 0, needLook: needALook(lists, date, dncTest(rows)) };
    },

    /** GET /link/intake/row?mode=&date=&key=: the decrypted plan row + its last 5 outbox rows. */
    async row(actor: Actor, q: unknown) {
      await gate(actor);
      const f = z.object({ mode: Mode, date: Ymd, key: Uuid }).parse(q ?? {});
      const x = await d.intake.detail(f.mode, f.date, f.key);
      if (!x) throw new BadRequestError('This family is not in the plan. Refresh.');
      if (x.unreadable) {
        await d.errorLog?.record({ category: 'link', code: 'intake-unreadable', route: 'GET /link/intake/row', role: actor.role });
      }
      const mine = (await actionsOf(f.mode, f.date)).filter((a) => rowKeyOf(a) === f.key), acts = mine.slice(0, 5).map(actionView);
      return { row: { key: x.row.key, status: x.row.status, title: x.row.title, reason: x.row.reason, fromApp: x.row.fromApp,
        hasText: x.row.hasText, declined: x.row.declined, takenAt: x.row.takenAt }, detail: x.detail, unreadable: x.unreadable, actions: acts };
    },

    /** POST /link/intake/refresh {mode, date}: asks the console to push that date now (an open ask keeps its first time). */
    async refresh(actor: Actor, body: unknown) {
      const s = await gate(actor);
      const f = z.object({ mode: Mode, date: Ymd }).parse(body ?? {});
      const today = brisbaneToday(clock(), s.ministryConfig.structure.timeZone);
      // T14: a consent date may be the coming Friday (its repliers are pushed early)
      if (f.date > (f.mode === 'consent' ? addDays(today, 7) : today) || f.date < addDays(today, -REFRESH_BACK_DAYS)) throw new BadRequestError('Pick a date in the last 8 weeks.');
      return d.intake.askRefresh(f.mode, f.date); // { asked, at }: the hub knows a list landed once its takenAt is at or after `at`
    },

    /** Module turned Off (settings save): drop every stored plan and cancel the intake rows nobody has leased yet. */
    async off(): Promise<void> {
      await d.link.clearConsentSnapshots(); // rev 19: names and consent dates go with the module
      await d.intake.clear();
      for (const r of await d.link.listActions({ types: [...INTAKE_TYPES], statuses: ['pending'] })) await d.link.cancelPending(r.id);
    },

    /** The claim reply's intake hint (§3.2), for a console at rev >= 4. Also runs the 28-day purge, at most hourly. Off clears nothing: the Off save does (off()). */
    async hint(settings: AppSettings, caps?: Capabilities, inWindow = false): Promise<{ mode: 'off' | 'on'; hurry: boolean; refresh: { mode: IntakeMode; date: string }[] }> {
      const t = clock();
      const mode = settings.ministryConfig.modules.intakeAdmin === 'on' ? 'on' : 'off';
      // GAP-3: any pending link row (a check-in, a report, not only intake) asks the console to claim again in 10 s,
      // except awaiting-approval rows, which can wait days (review r1: no 10 s polling for 3 days).
      // B03: and only rows the claim could lease now: no future retryAt, and a type the console (caps = the claim's own
      // capabilities, intake keys stripped when off) has not switched off. No caps: every type counts.
      const soon = (rows: Pick<OutboxRow, 'type' | 'reason' | 'retryAt'>[]) => rows.some((r) => r.reason !== 'awaiting-approval'
        && (!r.retryAt || Date.parse(r.retryAt) <= t.getTime()) && (!caps || (caps[r.type] ?? 'off') !== 'off'));
      // L8 (2026-10-21): the hint is worked out after the claim leased its rows, so a lookup just handed out is no longer pending;
      // the admin's next search or second pass follows within seconds. A console with lookups off is not hurried by them, nor one
      // in its service window (the window cadence is the console's own; review L8 #3).
      const lookedUp = async () => !inWindow && (!caps || (caps.consentLookup ?? 'off') !== 'off')
        && (await d.link.listActions({ types: ['consentLookup'], limit: 1 })).some((r) => t.getTime() - Date.parse(r.createdAt) < HURRY_LOOKUP_MS);
      // A bus-only hub (Public consent form on, Intakes off) still gets the consent follow-up below; with no hub either, nothing more to work out.
      const hub = consentsHubOn(settings.ministryConfig.modules);
      // A stuck door check-in waits up to 12 h with a retryAt: the query leaves those out, so a claim does not re-read them.
      const due = () => d.link.listActions({ statuses: ['pending'], dueBy: t.toISOString() });
      if (mode === 'off' && !hub) return { mode, hurry: soon(await due()), refresh: [] };
      // Live settings always carry structure (parseMinistryConfig); this fallback is for test fixtures that pass a partial
      // { ministryConfig: { modules } }. The default zone is a harmless default (SPEC §0.2).
      const tz = settings.ministryConfig.structure?.timeZone ?? MINISTRY_CONFIG_DEFAULTS.structure.timeZone;
      const today = brisbaneToday(t, tz);
      await purgeIfDue(t, tz);
      // In turn, not Promise.all: the claim comes when the last connection has just idled out, and two reads at once open two new ones.
      const pending = await due(), viewed = await d.intake.viewedAt(), dates = await d.intake.dates();
      const hurry = soon(pending) || (!!viewed && t.getTime() - Date.parse(viewed) < HURRY_VIEW_MS) || await lookedUp();
      // A past week whose last push was empty may have been emptied by a filter Elvanto remembered: ask for it again, one a claim, each once a day (goes
      // out with the next claim). A finished week has rowCount > 0, its done rows purged or not.
      const cutoff = (settings.ministryConfig.structure ?? MINISTRY_CONFIG_DEFAULTS.structure).consentCutoff;
      const empty = mode === 'off' || inWindow ? undefined : dates.find((x) => x.takenAt && x.rowCount === 0 && x.date >= addDays(today, -REFRESH_BACK_DAYS)
        && t.getTime() >= instantOf(x.date, cutoff, tz) && t.getTime() - Math.max(Date.parse(x.takenAt), Date.parse(x.refreshAskedAt ?? '') || 0) >= EMPTY_ASK_MS);
      if (empty) await d.intake.askRefresh(empty.mode, empty.date);
      const refresh = dates.filter((x) => (mode === 'on' || x.mode === 'consent') && x.refreshAskedAt && t.getTime() - Date.parse(x.refreshAskedAt) < REFRESH_ASK_MS && x.date >= addDays(today, -REFRESH_BACK_DAYS) && x.date <= (x.mode === 'consent' ? addDays(today, 7) : today))
        .sort((a, b) => Date.parse(a.refreshAskedAt!) - Date.parse(b.refreshAskedAt!)).slice(0, 4)
        .map((x) => ({ mode: x.mode, date: x.date }));
      return { mode, hurry, refresh };
    },

    /** POST /sync/push/intakePlan | consentPlan (already parsed). Module Off: nothing is stored. */
    /** L2 fix X2-2: see revertRefusedMarks. */
    settleRefused: (ids: string[]) => revertRefusedMarks(d.link, d.intake, ids),

    async push(kind: 'intakePlan' | 'consentPlan', req: z.infer<typeof IntakePush> | z.infer<typeof ConsentPush>, settings: AppSettings) {
      if (settings.ministryConfig.modules.intakeAdmin !== 'on') return { applied: false };
      const mode: IntakeMode = kind === 'intakePlan' ? 'intake' : 'consent';
      const rows: IntakeRowWrite[] = req.rows.map((r) => ({ key: r.key, status: r.status, title: r.title, reason: r.holds[0]?.text ?? '', outcome: 'outcome' in r ? r.outcome : '',
        fromApp: 'fromApp' in r ? r.fromApp : false,
        declined: r.declined === true,
        hasText: mode === 'intake' && r.steps.some((s) => s.state === 'todo' && s.key.startsWith('complete:parent:')),
        personId: mode === 'consent' ? r.key : ('profiles' in r && r.profiles.student ? r.profiles.student.id : null),
        family: mode === 'intake' && 'match' in r ? r.match.parentSub : null,
        stepsLeft: mode === 'intake' ? todoOf(r).length > 0 : null, // 0078: a waiting step counts as left
        parentId: mode === 'intake' && 'parent' in r.profiles ? r.profiles.parent?.id ?? null : null,
        detail: r }));
      // Rev 28 svc6m, once per push: one roster read and one count for this date's held rows. 3 Dec: no roster row, or a matched student with no
      // attendance rows, is 0 (the roster is everyone seen in the same 182 days); review I3: a roster row with no matched student, or an empty roster, is null.
      const held = mode === 'consent' && d.attendance ? rows.filter((r) => r.reason.startsWith(INACTIVE_HOLD) || r.reason === INACTIVE_FLAG) : [];
      if (held.length) try { // a failed count must not fail the push: the rows keep null (not known)
        const studentOf = new Map<string, string | null>();
        for (const r of await roster()) studentOf.set(r.personId, r.studentId);
        const ids = [...new Set(held.map((r) => studentOf.get(r.personId ?? r.key)).filter((v): v is string => !!v))];
        const svc = ids.length ? await d.attendance!.countAttendedSince(ids, addDays(brisbaneToday(clock(), settings.ministryConfig.structure?.timeZone ?? MINISTRY_CONFIG_DEFAULTS.structure.timeZone), -SVC_WINDOW_DAYS)) : new Map<string, number>();
        for (const r of held) { const p = r.personId ?? r.key; const sid = studentOf.get(p); r.svc6m = !studentOf.size ? null : !studentOf.has(p) ? 0 : sid ? svc.get(sid) ?? 0 : null; }
      } catch { await d.errorLog?.record({ category: 'link', code: 'svc6m-failed', route: 'POST /sync/push/consentPlan' }); }
      for (const r of held) if (r.reason === INACTIVE_FLAG && r.svc6m === 0) Object.assign(r, { status: 'done', reason: '', outcome: 'Inactive: no services in 6 months' });
      const inputs = 'inputs' in req ? req.inputs : null;
      // L2 (design 3.2) + fix X2-1: the newest Decline/Undo of each row for this (mode, date) that was not refused or cancelled wins;
      // when it is an Undo (open or already answered), a stale pushed `declined: true` cannot turn the row back on. listActions is newest first.
      const newest = new Map<string, string>();
      for (const a of await d.link.listActions({ types: ['intakeMark'], statuses: ['pending', 'claimed', 'sent', 'unclear'] })) {
        const x = a.payload as { mode?: string; date?: string; row?: string; mark?: string };
        if (x.mode === mode && x.date === req.date && (x.mark === 'decline' || x.mark === 'undo') && !newest.has(String(x.row))) newest.set(String(x.row), x.mark);
      }
      const undoOpen = new Set([...newest].filter(([, m]) => m === 'undo').map(([k]) => k));
      // Rev 36: an empty push clears a week with unfinished rows only when the console proved its form lists (listsOk), or the consent week is not over yet.
      // listsOk false (a console's first day of counting its forms): the same when the push lost most of the week's rows. An older console never says it.
      const sv = settings.ministryConfig.structure ?? MINISTRY_CONFIG_DEFAULTS.structure;
      const early = mode === 'consent' && clock().getTime() < instantOf(req.date, sv.consentCutoff, sv.timeZone);
      const res = await d.intake.replace(mode, { date: req.date, takenAt: req.takenAt, consoleId: req.consoleId, cut: req.cut, inputs }, rows, { undoOpen, keepOpen: !req.listsOk && !early, keepMost: req.listsOk === false && !early });
      cache.clear(); // I-1 fix 4: a push is new data
      if (res.kept) await d.errorLog?.record({ category: 'link', code: 'push-empty-week', route: kind, role: 'console', count: res.kept });
      return res.applied ? { applied: true, rows: res.rows } : { applied: false };
    },
  };
}

export type IntakeService = ReturnType<typeof makeIntakeService>;
