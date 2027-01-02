// The console's side of the Elvanto link: /sync/claim, /sync/result, /sync/push/:kind
// (spec docs/superpowers/specs/2026-10-12-elvanto-link-app-design.md §8.1; contract §3).
// Called after the sync-token check. Never logs a body or a note: claimed notes are decrypted.
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { CONSENT_LOOKUP_KINDS, CONSENT_TYPES, ClaimRequest, ConsentsRequest, INTAKE_TYPES, LINK_CONTRACT_VERSION, LINK_REV, LeadersRequest, MIN_CONSOLE_REV, PUSH_KINDS, PUSH_SCHEMAS, PAYLOAD_SCHEMAS, RECHECK_TYPES, ResultRequest, TextsRequest, isDnc } from '../core/link-contract';
import type { ClaimResponse, ConsentsResponse, LeadersResponse, PushResponse, TextsResponse } from '../core/link-contract';
import { LinkContractMismatch, LinkOpenDuplicate, SyncValidation } from '../core/errors/link-errors';
import { ModuleDisabledError } from '../core/errors/app-error';
import type { ActionType, ClaimArgs, LinkFlowStep, LinkRosterRow, MirrorKind, OutboxRow, PushKind, ResultReply } from '../core/link-types';
import type { AuditPushBody, BusConsentFormsPushBody, BusConsentFormsResponse, ConsentLookupPush, ConsentPush, ConsentSnapshotPush, DoorSearchPush, IntakePush, RosterRowsPush } from '../core/link-contract';
import type { ConnectionAuditService, IngestResult } from './connection-audit.service';
import type { IntakeService } from './link-intake.service';
import type { Dnc } from './dnc';
import { dncTest, textDnc } from './hub-pick';
import type { IntakeRowLite } from '../repositories/interfaces/link-intake.repository';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import type { ILeaderRepository, ISettingsRepository, IStudentRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import { dedupeKey, ATTRIBUTED_TYPES, LEASE_LOST_MS, LINK_CUTOFF_DAYS, autoMatch, checkInLanded, claimNote, dobFixes, genderFixes, gradeFixes, gradeGlitch, graduations, returns, inQuietHours, parentNameFixes, brisbaneToday, flowRowDnc } from './link-rules';
import type { MatchChange } from './link-rules';
import type { Student } from '../core/entities/student';
import { computeQuad } from '../core/types/enums';
import { parseGroupName } from './import.service';
import { LINK_FEATURES, consentsHubOn } from '../core/module-tree';
import type { ErrorLogService } from './error-log.service';
import { withTimeout } from '../utils/timeout';
// 2026-10-24: the console names a missing consent field only in detail (FIX_SHAPE, 11.1 ys-link.js:72-76); a contract reason would need a LINK_REV.
const NO_DATE = /has no consent date field/;
const NO_TOTAL = /has no TOTAL non-consent date field/;
// anchored: a bare /consent date/ would also match the TOTAL text
const noFieldCode = (d: string) => (NO_DATE.test(d) ? 'fix-no-date' : NO_TOTAL.test(d) ? 'fix-no-total' : null);
// D3 (security review 2026-11-04): the bounds on a push made with a stolen token. Real pushes carry the server's clock (or a synced PC's).
const FUTURE_LIMIT_MS = 5 * 60_000;
const SHRINK_MIN_ACTIVE = 20; // a roster (or flow list) under half of this many active rows is a fault or an attack, not a change
const DNC_LIFT_LIMIT = 5;

/** D3: only a readable 'ok' lifts a flag (stickyConsent keeps it on unknown or missing). More than the limit in one push = those rows keep it; null = none held. */
function holdDncLifts<T extends { personId: string; consent?: string }>(before: LinkRosterRow[], rows: T[]): T[] | null {
  const old = new Map(before.map((r) => [r.personId, r.consent]));
  const lifts = (r: T) => r.consent === 'ok' && isDnc(old.get(r.personId));
  return rows.filter(lifts).length > DNC_LIFT_LIMIT ? rows.map((r) => (lifts(r) ? { ...r, consent: old.get(r.personId) as T['consent'] } : r)) : null;
}

/** r25: grade follows Elvanto (gradeFixes, quad recomputed), THEN gender fixes on the updated grades (genderFixes needs
 *  the grades to agree), in one write. Idempotent. `all` must include graduated students. Never logs a name. */
export async function saveRosterFixes(repo: IStudentRepository, roster: LinkRosterRow[], all: Student[], changes: MatchChange[] = []) {
  const at = new Date().toISOString();
  const out = new Map<string, Student>();
  for (const { student: s, grade } of gradeFixes(roster, all, changes)) out.set(s.id, { ...s, grade, quad: computeQuad(grade, s.gender), updatedAt: at });
  const now = all.map((s) => out.get(s.id) ?? s);
  for (const { student: s, gender } of genderFixes(roster, now, changes)) out.set(s.id, { ...s, gender, quad: computeQuad(s.grade ?? null, gender), updatedAt: at });
  if (out.size) await repo.saveMany([...out.values()]);
}

/**
 * C19 (flow steps round): a waiting (pending) Complete whose person is now DO NOT CONTACT is cancelled for good (detail cancelled-by:dnc;
 * the admin's Needs admin list shows it, the leader's own-action poll just reads cancelled). A claimed one runs to its end (nothing can stop it).
 * Run after a roster or flows push and at every claim, before anything is leased. Returns how many it cancelled.
 * 25 Dec 2026: a waiting parent text too, when its student or a listed one with the same parent is DO NOT CONTACT. One whose row left the plan
 * cannot be checked, so it is cancelled as well (Text all offers it again if the row comes back). Throws when a read fails: the claim then holds texts.
 */
export async function refuseDncWaiting(link: ILinkRepository, dnc?: Partial<Pick<Dnc, 'ids'>>, intakeRows?: SyncDeps['intakeRows']): Promise<number> {
  const waiting = await link.listActions({ types: ['completeStep', 'intakeText'], statuses: ['pending'] });
  if (!waiting.length) return 0;
  const steps = waiting.filter((w) => w.type === 'completeStep'), texts = waiting.filter((w) => w.type === 'intakeText');
  const roster = await link.roster();
  let n = 0;
  if (steps.length) {
    const [flows, ids] = await Promise.all([link.flows(), dnc?.ids?.()]);
    const byId = new Map(roster.map((r) => [r.personId, r]));
    for (const w of steps) {
      const f = flows.find((x) => x.rowId === (w.payload as { rowId?: string }).rowId);
      if (f && flowRowDnc(f, byId, ids) && await link.cancelPending(w.id, 'dnc')) n++;
    }
  }
  if (texts.length) {
    if (!intakeRows) throw new Error('intake rows not wired');
    const rows = await intakeRows(), isOff = dncTest(roster);
    for (const w of texts) {
      const row = rows.find((r) => r.date === w.payload.date && r.key === w.payload.row);
      if ((!row || textDnc(row, rows, isOff)) && await link.cancelPending(w.id, row ? 'dnc' : 'not-in-plan')) n++;
    }
  }
  return n;
}

/** Roster auto-match + grade and gender fixes (approved YS-only write). Called after a roster push and after every import (Part 2).
 *  r25: reads graduated students too, so a graduated student keeps its match (autoMatch never offers it as a new one). */
export async function rematchRoster(link: Pick<ILinkRepository, 'roster' | 'setMatches'>, students: IStudentRepository) {
  const [roster, all] = await Promise.all([link.roster(), students.findAllWithGraduated()]);
  const changes = autoMatch(roster, all);
  if (changes.length) await link.setMatches(changes);
  await saveRosterFixes(students, roster, all, changes);
  return changes;
}

/** L1 (F-03): one housekeeping job. Every job is idempotent and runs on each trigger (no per-day key). */
export type HousekeepJob = { name: string; run: () => Promise<unknown> };
const HOUSEKEEP_JOB_MS = 10_000;
// ponytail: one fixed budget for the whole list (both triggers run it before the alert run's 40 s); per-job budgets if the list outgrows it.
const HOUSEKEEP_BUDGET_MS = 15_000;

export interface SyncDeps {
  link: ILinkRepository; settings: ISettingsRepository; students: IStudentRepository; users: IUserRepository;
  now?: () => Date;
  /** T3: refused / expired rows go to the admin Error log (type + reason only). D1: `sweep` turns unclear rows into live counts. */
  errorLog?: Pick<ErrorLogService, 'record'> & Partial<Pick<ErrorLogService, 'sweep'>>;
  /** T4 (X19): the claim hint and the intakePlan / consentPlan pushes. Without it those pushes are not applied. */
  intake?: Pick<IntakeService, 'hint' | 'push' | 'settleRefused'>;
  /** 25 Dec 2026: every stored intake row, for the do-not-contact check on a waiting parent text. Without it a waiting text is never leased. */
  intakeRows?: () => Promise<IntakeRowLite[]>;
  /** T8 (rev 5): POST /sync/leaders. Without it the reply is an empty list. */
  leaders?: Pick<ILeaderRepository, 'findActive'>;
  /** Rev 16 (spec 2026-10-22): push kind audit, one Connection Audit source per body. Without it that push is not applied. */
  audit?: Pick<ConnectionAuditService, 'ingest'>;
  /** Rev 18 (bus consent, spec 2026-10-22): push kind busConsentForms. Without it that push is not applied. */
  busConsent?: (req: BusConsentFormsPushBody) => Promise<z.infer<typeof BusConsentFormsResponse>>;
  /** L1 (F-03): housekeeping jobs run after the link purges, in order. Lanes append theirs in the container. */
  jobs?: HousekeepJob[];
  /** L2 fix N2: a phoneEdit is re-checked against DNC when leased. Without it, no re-check. */
  dnc?: Pick<Dnc, 'contact'> & Partial<Pick<Dnc, 'ids' | 'linkedStates'>>;
  /** L5 (5.6): after a roster push, match new people (with the roster and students already read here, when there are). */
  newPeople?: { rematch(): Promise<void>; settlePicks?(): Promise<void> };
}

/** Version first (from the raw body), then Zod. Issues carry path + message only, never a value. */
export function parseBody<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const v = body !== null && typeof body === 'object' && !Array.isArray(body)
    ? (body as Record<string, unknown>).contractVersion : undefined;
  if (typeof v !== 'number') throw new SyncValidation([{ path: 'contractVersion', message: 'Required number' }]);
  if (v !== LINK_CONTRACT_VERSION) throw new LinkContractMismatch();
  const r = schema.safeParse(body);
  if (!r.success) throw new SyncValidation(r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return r.data;
}

/** M1: the reads behind checkInLanded (the re-check verdict in result() and the admin's Check again state agree). */
export async function checkInEvidence(link: ILinkRepository, row: OutboxRow): Promise<boolean> {
  if (!row.personId) return false;
  const [outs, services, mirrors] = await Promise.all([link.listActions({ types: ['checkOut'], personId: row.personId,
    serviceDateFrom: row.serviceDate, serviceDateTo: row.serviceDate }), link.services(), link.mirrorState()]);
  return checkInLanded(row, outs, services, mirrors.find((m) => m.kind === 'services')?.takenAt ?? null);
}

const recheckRef = (r: OutboxRow) => (r.payload as { ref?: unknown }).ref;
/** L7: queue a read-only re-check of an unclear row (the admin's Check again, and the automatic one). An open one is reused while it can
 *  still be answered (pending / claimed); one left unclear (a lease-lost sweep) is closed first, so its dedupe key is free. */
export async function queueRecheck(link: ILinkRepository, row: OutboxRow, rechecks: OutboxRow[], createdBy: string): Promise<string> {
  const open = rechecks.find((x) => recheckRef(x) === row.id && (x.status === 'pending' || x.status === 'claimed' || x.status === 'unclear'));
  if (open && open.status !== 'unclear') return open.id;
  if (open) await link.cancelDeadRecheck(open.id);
  const payload = PAYLOAD_SCHEMAS.recheck.parse({ ref: row.id, type: row.type, payload: row.payload, sentLogKey: row.sentLogKey });
  try {
    return (await link.insertAction({ id: randomUUID(), type: 'recheck', payload, note: null, dedupeKey: dedupeKey('recheck', payload),
      serviceDate: row.serviceDate, studentId: null, personId: row.personId, createdBy, leaderId: row.leaderId, leaderName: row.leaderName })).id;
  } catch (e) {
    if (e instanceof LinkOpenDuplicate) return String(e.extra?.existingId);
    throw e;
  }
}

export function makeSyncService(d: SyncDeps) {
  const now = d.now ?? (() => new Date());
  // D1 (ruling e): the Error log sweep runs after each result and, at most every 10 min, on a claim (so alerts clear with no admin view).
  // ponytail: per-instance timer on serverless, like the record throttle; a DB timestamp if instances multiply.
  const SWEEP_EVERY_MS = 10 * 60_000;
  let lastSweep = -Infinity;
  const sweep = async () => {
    lastSweep = now().getTime();
    try { await d.errorLog?.sweep?.(); } catch { /* sweep() never throws; a fake one may */ }
  };

  // Automatic Check again (owner, 2 Jan 2027): an unclear save is looked at again about 10 min after it went unclear and once more an hour
  // later. Reads only; the answer settles the card like the admin's tap, a second "can't tell" leaves it for them. Rev 38: an older
  // console could answer "not saved" for a report that was edited since. ponytail: per-instance timer, as the sweep's.
  const LOOK_MS = [10 * 60_000, 60 * 60_000], LOOK_MAX = 10;
  let lastLook = -Infinity;
  const lookAgain = async (inWindow: boolean) => {
    const t = now().getTime();
    if (t - lastLook < 5 * 60_000) return;
    lastLook = t;
    try {
      const types = inWindow ? ['checkIn', 'checkOut', 'firstTimerCheckIn'] : RECHECK_TYPES as readonly string[]; // the window is the door's
      const open = (await d.link.listActions({ statuses: ['unclear'] })).filter((r) => types.includes(r.type) && t - Date.parse(r.updatedAt) >= LOOK_MS[0]!);
      if (!open.length) return;
      const days = open.map((r) => r.serviceDate).sort();
      const done = await d.link.listActions({ types: ['recheck'], serviceDateFrom: days[0]!, serviceDateTo: days[days.length - 1]! });
      let n = 0;
      for (const r of open) {
        const mine = done.filter((x) => recheckRef(x) === r.id);
        if (n >= LOOK_MAX || mine.length >= LOOK_MS.length || mine.some((x) => x.status === 'pending' || x.status === 'claimed' || t - Date.parse(x.updatedAt) < LOOK_MS[1]!)) continue;
        n++;
        await queueRecheck(d.link, r, mine, r.createdBy);
      }
    } catch { /* the next look tries again; never fails a claim */ }
  };

  // Rev 19: a Refresh asked in the last 10 min that no newer copy of every kind has answered yet.
  // Rev 21: the open ask also carries askedAt, so the console dedupes each Refresh by its value. C2-2: sent to every console.
  const SNAP_ASK_MS = 10 * 60_000;
  const snapAsk = async () => {
    const { askedAt, taken } = await d.link.consentSnapshotMeta();
    const a = askedAt ? Date.parse(askedAt) : NaN;
    const ask = now().getTime() - a <= SNAP_ASK_MS && (taken.length < CONSENT_LOOKUP_KINDS.length || taken.some((x) => Date.parse(x.takenAt) < a));
    return { ask, ...(ask && askedAt ? { askedAt } : {}) };
  };
  // D3/D6: one Error log row (code + route only; never the id or a value). record() never throws.
  const flag = async (code: string, route: string) => { await d.errorLog?.record({ category: 'link', code, route, role: 'console' }); };
  // D6: an id with no link_console row is logged, never refused: a hand-over legitimately adds a console.
  // ponytail: per-instance memo so a poll costs no read; each serverless instance may log the same stranger once.
  const known = new Set<string>();
  const noteConsole = async (id: unknown, route: string) => {
    if (!d.errorLog || typeof id !== 'string' || known.has(id)) return;
    const consoles = await d.link.listConsoles().catch(() => null);
    if (!consoles) return; // log only: a failed read never fails the call
    if (!consoles.some((c) => c.consoleId === id)) await flag('link-new-console', route);
    known.add(id);
  };
  return {
    /** RB-Q1: the link purges (PII notes included), run by /sync/alerts before the alert run. Never throws.
     *  Y3-S2: capped at 10 s so it cannot eat the alert run's 40 s inside Vercel's 60 s; the purges are idempotent, so a cut-off run finishes next time. */
    async housekeep(): Promise<void> {
      // Link purges first, then each job; each in its own try/catch and timeout; never throws. Logs the job name only.
      const start = Date.now();
      const all = [{ name: 'link', run: () => d.link.housekeep() }, ...(d.jobs ?? [])];
      for (const [i, j] of all.entries()) {
        const left = HOUSEKEEP_BUDGET_MS - (Date.now() - start);
        if (left <= 0) { // the rest run at the next trigger; logged (count only) so a job starved every time is seen
          await d.errorLog?.record({ category: 'server', code: 'housekeep-skipped', route: `housekeep:${j.name}`, count: all.length - i });
          break;
        }
        try { await withTimeout(j.run(), Math.min(HOUSEKEEP_JOB_MS, left)); }
        catch { await d.errorLog?.record({ category: j.name === 'link' ? 'link' : 'server', code: 'housekeep-failed', route: `housekeep:${j.name}`, count: 1 }); }
      }
    },
    async claim(body: unknown): Promise<z.infer<typeof ClaimResponse>> {
      const req = parseBody(ClaimRequest, body);
      // X-1: a console below MIN_CONSOLE_REV (missing = 1) is refused before the heartbeat: it must be updated first.
      const linkRev = req.linkRev ?? 1;
      if (linkRev < MIN_CONSOLE_REV) throw new LinkContractMismatch();
      await noteConsole(req.consoleId, 'claim');
      const settings = await d.settings.getSettings();
      // Off is the stop button: heartbeat + sweep still run, nothing is leased while every link screen is off (T10).
      // ponytail: one screen on leases every type; rows of an off screen cannot be queued, only ones from before.
      const m = settings.ministryConfig.modules;
      const screensOff = LINK_FEATURES.every((f) => m[f] === 'off');
      // Modular setup: Live Elvanto link off stops every lease too.
      // Rev 36: Matching works with every screen off, so its refresh is still leased then (the filter below keeps everything else out).
      const stopped = screensOff && m.intakeAdmin !== 'on' && !m.busMinistry;
      const max = m.liveLink === false ? 0 : req.max;
      const hub = consentsHubOn(m); // the Consents hub's types: on with the Public consent form or Intakes
      const swept: NonNullable<ClaimArgs['swept']> = [];
      // Intake off: strip the four intake keys, so a queued row (an irreversible intakeText SMS included) is never leased.
      const capabilities = { ...req.capabilities };
      if (m.intakeAdmin !== 'on') for (const t of INTAKE_TYPES) delete capabilities[t];
      if (!hub) for (const t of CONSENT_TYPES) delete capabilities[t]; // rev 6: the Consents screen's types (modular setup: consentsHubOn)
      if (!m.busConsentForm) delete capabilities.busConsentCheck; // rev 18: the Public consent form off = never leased
      // Fix round 1: Bus on keeps the claim leasing, but the screens' stop button still holds. With every link screen off,
      // only busConsentCheck (and the intake types while intake is on, the consent types while the hub is on) stays listed, so an older queued row is never sent.
      if (screensOff) {
        const keep = new Set<string>(['rosterRefresh', ...(stopped ? [] : ['busConsentCheck', ...(m.intakeAdmin === 'on' ? INTAKE_TYPES : []), ...(hub ? CONSENT_TYPES : [])])]);
        for (const t of Object.keys(capabilities) as (keyof typeof capabilities)[]) if (!keep.has(t)) delete capabilities[t];
      }
      const checked = await refuseDncWaiting(d.link, d.dnc, d.intakeRows).then(() => true, () => false); // C19: before anything is leased; a failed read must not fail the claim, it only holds the parent texts
      if (linkRev >= 38 && max > 0 && !stopped && (capabilities.recheck ?? 'off') !== 'off') await lookAgain(req.inWindow);
      const claimed = await d.link.claim({
        console: { consoleId: req.consoleId, label: req.consoleLabel, contractVersion: req.contractVersion,
          consoleVersion: req.consoleVersion, inWindow: req.inWindow, pollSeconds: req.pollSeconds,
          capabilities, linkRev, ...(req.health && Object.values(req.health).some((v) => v !== undefined) ? { health: req.health } : {}) },
        max, leaseSeconds: req.leaseSeconds, cutoffDays: LINK_CUTOFF_DAYS, leaseLostMs: LEASE_LOST_MS, swept,
        // B3 (11 Dec 2026): parent texts wait 21:30 to 07:00 site time. Queued, never dropped; capabilities stay as the console sent them.
        ...(!checked || inQuietHours(now(), settings.ministryConfig.structure.timeZone) ? { hold: ['intakeText' as const] } : {}),
      });
      await d.intake?.settleRefused(swept.filter((s) => s.type === 'intakeMark').map((s) => s.id)); // L2 fix X2-2: a swept Decline/Undo puts the flag back
      // L2 fix N2 (fail closed): DNC re-checked at the lease. A phoneEdit whose student turned DNC after the tap is refused locked and
      // never handed out; its note goes at once. ponytail: dnc's 60 s cache, so a flip inside that minute still goes (the accept gate held).
      const late = new Set<string>();
      if (d.dnc && claimed.some((c) => c.row.type === 'phoneEdit')) {
        const roster = await d.link.roster();
        for (const c of claimed) {
          if (c.row.type !== 'phoneEdit') continue;
          const sid = roster.find((r) => r.personId === c.row.personId)?.studentId;
          const k = sid ? await d.dnc.contact(sid) : null;
          if (k?.state === 'dnc' && !!k.dncSince && k.dncSince > c.row.createdAt) late.add(c.row.id);
        }
        if (late.size) {
          await d.link.applyResults(req.consoleId, [...late].map((id) => ({ id, outcome: 'refused' as const, reason: 'locked' as const })), now());
          for (const id of late) await d.link.takeNote(id);
        }
      }
      const ok = claimed.filter((c) => !c.noteUnreadable && !late.has(c.row.id)); // the repo already stored noteUnreadable ones as refused
      if (d.errorLog) {
        // One write per (type, reason) with its count, all in parallel: a bounded batch, not one awaited write per row.
        const groups = new Map<string, { code: string; route: string; count: number }>();
        const add = (code: string, route: string) => {
          const g = groups.get(`${route}|${code}`);
          if (g) g.count++; else groups.set(`${route}|${code}`, { code, route, count: 1 });
        };
        // L7: a re-check's fate shows on its own row only. D1: lease-lost is the sweep's live count, not a row per sweep.
        for (const s of swept) if (s.type !== 'recheck' && s.reason !== 'lease-lost') add(s.reason, s.type);
        for (const c of claimed) if (c.noteUnreadable && c.row.type !== 'recheck') add('note-unreadable', c.row.type);
        await Promise.all([...groups.values()].map((g) => d.errorLog!.record({ category: 'link', ...g, role: 'console' })));
      }
      if (now().getTime() - lastSweep >= SWEEP_EVERY_MS) await sweep();
      // X1 (ledger 25 D2, reverses 17): the app prefixes the "I am" leader; the stored note stays their own words.
      // Rev 6: a removal with no note stays null (the console posts a note only when there is one). L7: a recheck row's note
      // is its ref row's (the repository claim), attributed by that row's own type, so the console compares what it first got.
      const noteFor = (row: (typeof ok)[number]['row']) => {
        const t = row.type === 'recheck' ? (row.payload as { type: ActionType }).type : row.type;
        return ATTRIBUTED_TYPES.includes(t) && (t !== 'removeFromFlowStep' || row.note) ? claimNote(t, row.leaderName, row.note) : row.note;
      };
      const logins = new Map<string, string>();
      for (const id of new Set(ok.map((c) => c.row.createdBy))) {
        logins.set(id, (await d.users.findById(id))?.email ?? '');
      }
      return {
        contractVersion: LINK_CONTRACT_VERSION,
        serverTime: now().toISOString(),
        rows: ok.map(({ row, reclaimed }) => ({
          id: row.id, type: row.type, attempts: row.attempts, reclaimed, createdAt: row.createdAt,
          serviceDate: row.serviceDate, by: { login: logins.get(row.createdBy) ?? '', leaderName: row.leaderName },
          payload: row.payload,
          // X1 (ledger 25 D2, reverses 17): the app prefixes the "I am" leader; the stored note stays their own words.
          // Rev 6: a removal with no note stays null (the console posts a note only when there is one).
          note: noteFor(row),
        })),
        linkRev: LINK_REV, // T1: the console shows "YS app out of date" when this is lower than its own
        ...(d.intake ? { intake: await d.intake.hint(settings, capabilities, req.inWindow) } : {}), // X19: the intake hint
        progress: true as const, // S5: this app takes POST /sync/push/progress (an older console ignores the key)
        // X1 (rev 14): the location facts; an older console strips the key (z.object default), a rev 14 one compares them.
        site: { timeZone: settings.ministryConfig.structure.timeZone, serviceDay: settings.ministryConfig.structure.serviceDayOfWeek,
          consentCutoff: settings.ministryConfig.structure.consentCutoff, peopleFlowPrefix: settings.ministryConfig.elvanto.peopleFlowPrefix,
          consentFlowPrefix: settings.ministryConfig.elvanto.consentFlowPrefix },
        // Rev 17: resolved values only (resolveModules fills the link screens from newYouthForms in the config transform).
        modules: { checkin: m.checkin, lifegroupReport: m.lifegroupReport, flows: m.flows, newYouthForms: m.newYouthForms,
          intakeAdmin: m.intakeAdmin, lifegroups: m.lifegroups, connectionAudit: m.connectionAudit },
        ...(hub ? { consentSnap: await snapAsk() } : {}), // rev 19; rev 21 askedAt; C2-2: no rev gate
      };
    },

    /** T8 (rev 5): the active app leaders' full names, so the console can find each one in Elvanto by name. */
    async leaders(body: unknown): Promise<z.infer<typeof LeadersResponse>> {
      parseBody(LeadersRequest, body);
      const names = d.leaders ? (await d.leaders.findActive()).map((l) => l.fullName.trim()).filter(Boolean) : [];
      return { contractVersion: LINK_CONTRACT_VERSION, names: [...new Set(names)] };
    },

    /** Rev 32: one entry per sent intakeText (the app's own parent text): the step-1 row from its key and the site day it was sent.
     *  The window is the outbox as it stands (intake rows are deleted after 14 days); newest first, capped at 200. Ids and days only. */
    async texts(body: unknown): Promise<z.infer<typeof TextsResponse>> {
      parseBody(TextsRequest, body);
      const tz = (await d.settings.getSettings()).ministryConfig.structure.timeZone;
      const out: { row: string; at: number }[] = [];
      for (const r of await d.link.listActions({ types: ['intakeText'], statuses: ['sent'] })) {
        const key = (r.payload as { key?: unknown }).key;
        const row = typeof key === 'string' ? /^complete:parent:(.+)$/.exec(key)?.[1] : undefined;
        const at = r.resultAt ? Date.parse(r.resultAt) : NaN;
        if (row && row.length <= 200 && Number.isFinite(at)) out.push({ row, at }); // malformed key / no result time: skipped, never a 500
      }
      out.sort((a, b) => b.at - a.at);
      return { texts: out.slice(0, 200).map(({ row, at }) => ({ row, ymd: brisbaneToday(new Date(at), tz) })), truncated: out.length > 200 };
    },

    /** Rev 34: the contact state the app shows per linked student (read only, ids and counts only). */
    async consents(body: unknown): Promise<z.infer<typeof ConsentsResponse>> {
      parseBody(ConsentsRequest, body);
      return (await d.dnc?.linkedStates?.()) ?? { people: [], unlinked: { attended: 0, other: 0 }, notLinked: [], dncOnly: [] };
    },

    async result(body: unknown): Promise<ResultReply> {
      const req = parseBody(ResultRequest, body);
      // F1 (2026-10-22) + M1 (operator ruling 2026-10-24): a check-in a re-check found in no room counts as landed only with
      // YS evidence (checkInLanded: a later check-out, or a services mirror after the tap that had them in); otherwise it stays
      // not landed so it goes again. Only a re-check's verdict: an operator's own stays.
      const rechecked = async (id: string) => {
        const row = await d.link.getAction(id);
        if (row?.type !== 'checkIn' && row?.type !== 'firstTimerCheckIn') return false;
        if (!(await d.link.listActions({ types: ['recheck'], serviceDateFrom: row.serviceDate, serviceDateTo: row.serviceDate })).some((r) => (r.payload as { ref?: unknown }).ref === id && r.status !== 'cancelled')) return false;
        return checkInEvidence(d.link, row);
      };
      req.results = await Promise.all(req.results.map(async (it) => (it.outcome === 'resolved' && !it.landed && await rechecked(it.id) ? { ...it, landed: true } : it)));
      const reply = await d.link.applyResults(req.consoleId, req.results, now());
      // Link seam review #1 (2026-10-24): a retried check-in is pending again with a check-out queued behind it (M2): nothing reached
      // Elvanto, so the Undo / Check out wins, as before M2. Cancel the check-in first: if that fails it was re-claimed, and the queue stands.
      // L2 T20a (design 5.3): a phoneEdit's number goes to the student only on Saved; any other final outcome drops it. retry keeps it.
      for (const id of reply.applied) {
        const row = await d.link.getAction(id);
        if (row?.type !== 'phoneEdit' || row.status === 'pending' || row.status === 'claimed') continue;
        const n = await d.link.takeNote(id);
        if (n === null || row.status !== 'sent') continue;
        const sid = (await d.link.roster()).find((r) => r.personId === row.personId)?.studentId;
        if (sid) await d.students.setPhone(sid, (row.payload as { field: 'mobile' | 'parentPhone' }).field, n); // no longer matched: skip
      }
      await d.intake?.settleRefused(req.results.filter((it) => it.outcome === 'refused' && reply.applied.includes(it.id)).map((it) => it.id)); // L2 fix X2-2: a refused Decline/Undo puts YS's flag back
      const appliedNow = new Set(reply.applied);
      for (const it of req.results) {
        if (it.outcome !== 'retry' || !appliedNow.has(it.id)) continue;
        const ci = await d.link.getAction(it.id);
        if (ci?.type !== 'checkIn' || ci.status !== 'pending' || !ci.personId) continue;
        const st = (ci.payload as { serviceTimeId?: unknown }).serviceTimeId;
        const out = (await d.link.listActions({ types: ['checkOut'], statuses: ['pending'], personId: ci.personId, serviceDateFrom: ci.serviceDate, serviceDateTo: ci.serviceDate }))
          .find((r) => (r.payload as { serviceTimeId?: unknown }).serviceTimeId === st && r.createdAt >= ci.createdAt);
        if (out && await d.link.cancelPending(ci.id, out.id)) await d.link.cancelPending(out.id);
      }
      if (d.errorLog) {
        const applied = new Set(reply.applied);
        // D1: an unclear is not written here; the sweep below keeps the live count of open unclear rows.
        const hits = req.results.filter((it): it is Extract<typeof it, { outcome: 'refused' }> => it.outcome === 'refused' && applied.has(it.id));
        const rows = await Promise.all(hits.map((it) => d.link.getAction(it.id)));
        const groups = new Map<string, { code: string; route: string; count: number }>();
        hits.forEach((it, i) => {
          if (rows[i]?.type === 'recheck') return; // L7: a re-check's answer shows on its own row, never as an Error log line
          const code = rows[i]?.type === 'consentFix' && it.reason === 'unknown' ? (noFieldCode(it.detail ?? '') ?? it.reason) : it.reason;
          const route = rows[i]?.type ?? 'unknown';
          const g = groups.get(`${route}|${code}`) ?? { code, route, count: 0 };
          g.count++; groups.set(`${route}|${code}`, g);
        });
        const errorLog = d.errorLog;
        await Promise.all([...groups.values()].map((g) => errorLog.record({ category: 'link', code: g.code, route: g.route, role: 'console', count: g.count })));
        await sweep();
      }
      return reply;
    },

    async push(kind: string, body: unknown): Promise<z.infer<typeof PushResponse> | IngestResult | z.infer<typeof BusConsentFormsResponse>> {
      if (!(PUSH_KINDS as readonly string[]).includes(kind)) throw new SyncValidation([{ path: 'kind', message: 'Unknown kind' }]);
      const pk = kind as PushKind;
      // D3: a takenAt far ahead would make every real push stale for good (the mirror and snapshot compares), so nothing that far ahead lands.
      const taken = Date.parse(String((body as { takenAt?: unknown } | null)?.takenAt));
      if (taken > now().getTime() + FUTURE_LIMIT_MS) {
        const req = parseBody(PUSH_SCHEMAS[pk], body) as { source?: AuditPushBody['source'] }; // version and shape errors answer as usual
        await flag('push-future-time', pk);
        if (pk === 'audit') return { applied: false, source: req.source!, status: 'stale' };
        return pk === 'busConsentForms' ? { applied: false, rows: 0, new: 0, unmatched: 0 } : { applied: false };
      }
      await noteConsole((body as { consoleId?: unknown } | null)?.consoleId, pk);
      if (pk === 'intakePlan' || pk === 'consentPlan') { // X19: one (mode, date) per push
        const req = parseBody(PUSH_SCHEMAS[pk], body) as z.infer<typeof IntakePush> | z.infer<typeof ConsentPush>;
        if (!d.intake) return { applied: false };
        return d.intake.push(pk, req, await d.settings.getSettings());
      }
      if (pk === 'progress') { // S5: a hint only; stored on the console's row, read by the screens that wait on it
        const req = parseBody(PUSH_SCHEMAS.progress, body);
        await d.link.setProgress(req.consoleId, req.key, { done: req.done, total: req.total, stage: req.stage });
        return { applied: true };
      }
      if (pk === 'consentLookup') { // rev 6 (R2 b/c): the answer to one consentLookup row this console holds
        const req = parseBody(PUSH_SCHEMAS.consentLookup, body) as z.infer<typeof ConsentLookupPush>;
        const row = await d.link.getAction(req.requestId);
        const p = row?.payload as { kind?: string; page?: number } | undefined;
        if (!row || row.type !== 'consentLookup' || p?.kind !== req.kind || p?.page !== req.page
          || row.status !== 'claimed' || row.leaseOwner !== req.consoleId) return { applied: false };
        await d.link.putConsentLookup({ requestId: req.requestId, kind: req.kind, page: req.page, pageSize: req.pageSize,
          total: req.total, rows: req.rows, takenAt: req.takenAt, consoleId: req.consoleId });
        return { applied: true, rows: req.rows.length };
      }
      if (pk === 'doorSearch') { // rev 20: the youth one door search found, for the row this console holds; they join the roster now
        const req = parseBody(PUSH_SCHEMAS.doorSearch, body) as z.infer<typeof DoorSearchPush>;
        const row = await d.link.getAction(req.requestId);
        if (!row || row.type !== 'doorSearch' || row.status !== 'claimed' || row.leaseOwner !== req.consoleId) return { applied: false };
        const n = await d.link.addRoster(req.rows.map((r) => ({ ...r, kind: 'student' as const })));
        await rematchRoster(d.link, d.students); // a found youth with a YS record checks in against it
        return { applied: true, rows: n };
      }
      if (pk === 'consentSnapshot') { // rev 19: the console's standing copy of one consent list; module Off stores nothing
        const req = parseBody(PUSH_SCHEMAS.consentSnapshot, body) as z.infer<typeof ConsentSnapshotPush>;
        if (!consentsHubOn((await d.settings.getSettings()).ministryConfig.modules)) return { applied: false };
        const ok = await d.link.putConsentSnapshot({ kind: req.kind, total: req.total, rows: req.rows, takenAt: req.takenAt, consoleId: req.consoleId });
        return ok ? { applied: true, rows: req.rows.length } : { applied: false };
      }
      // Modular setup: Live Elvanto link off refuses the mirror and audit pushes, so no console copy lands while the link is off.
      if (['roster', 'services', 'groups', 'flows', 'audit', 'rosterRows'].includes(pk) && (await d.settings.getSettings()).ministryConfig.modules.liveLink === false) throw new ModuleDisabledError('Elvanto link');
      if (pk === 'rosterRows') { // rev 36: the people a claimed rosterRefresh / profileSet row named, read just now
        const req = parseBody(PUSH_SCHEMAS.rosterRows, body) as z.infer<typeof RosterRowsPush>;
        const row = await d.link.getAction(req.requestId);
        if (!row || (row.type !== 'rosterRefresh' && row.type !== 'profileSet') || row.status !== 'claimed' || row.leaseOwner !== req.consoleId) return { applied: false };
        const p = row.payload as { personId?: string; personIds?: string[] };
        const named = new Set(row.type === 'rosterRefresh' ? p.personIds : [p.personId]);
        if (![...req.rows.map((r) => r.personId), ...req.gone].every((id) => named.has(id))) return { applied: false };
        const before = await d.link.roster();
        const was = new Map(before.map((r) => [r.personId, r.grade]));
        // No grade key keeps the stored one. A blank over Year 12 keeps 12 too: the next FULL roster must still see 12 -> blank to graduate them.
        let rows = req.rows.map((r) => (r.grade === undefined || (r.grade === null && was.get(r.personId) === 12) ? { ...r, grade: was.get(r.personId) ?? null } : { ...r, grade: r.grade }));
        const held = holdDncLifts(before, rows);
        if (held) { rows = held; await flag('push-dnc-held', pk); }
        await d.link.mergeRoster(rows, req.gone);
        await rematchRoster(d.link, d.students);
        await refuseDncWaiting(d.link, d.dnc, d.intakeRows).catch(() => 0);
        await d.newPeople?.rematch();
        await d.newPeople?.settlePicks?.();
        return { applied: true, rows: rows.length };
      }
      if (pk === 'audit') { // rev 16: not a mirror (no link_mirror_state); its own store, staleness and transaction
        const req = parseBody(PUSH_SCHEMAS.audit, body) as AuditPushBody;
        if (!d.audit) return { applied: false };
        return d.audit.ingest(req, 'console');
      }
      if (pk === 'busConsentForms') { // rev 18: one console read of the bus consent forms; idempotent upsert, never a mirror
        const req = parseBody(PUSH_SCHEMAS.busConsentForms, body) as BusConsentFormsPushBody;
        return d.busConsent ? d.busConsent(req) : { applied: false, rows: 0, new: 0, unmatched: 0 }; // F12: the strict response shape
      }
      const k = pk as MirrorKind;
      const req = parseBody(PUSH_SCHEMAS[k], body) as { consoleId: string; takenAt: string; rows: unknown[]; steps?: LinkFlowStep[] };
      let rows = k === 'groups'
        ? (req.rows as { name: string }[]).map((g) => ({ ...g, ...parseGroupName(g.name) }))
        : req.rows;
      // r25: the stored roster before this push, to see a Year 12 whose grade Elvanto has just blanked (graduations).
      const inRows = req.rows as { personId: string; grade?: number | null; kind?: string }[]; // raw: unknown grades stay undefined
      const glitch = k === 'roster' && gradeGlitch(inRows); // r25 guard
      const before = k === 'roster' ? await d.link.roster() : [];
      if (k === 'roster') {
        // D3: January graduates stay as rows (grade blank), and the console only sends a complete build, so a real roster does not halve.
        const active = before.filter((r) => r.active).length;
        if (active >= SHRINK_MIN_ACTIVE && rows.length < active / 2) { await flag('push-roster-shrink', pk); return { applied: false }; }
        const held = holdDncLifts(before, rows as { personId: string; consent?: string }[]);
        if (held) { rows = held; await flag('push-dnc-held', pk); } // the rest applies
        // No grade key = unknown (Elvanto hid the field): keep the stored grade (a new row gets null). Null stays a real blank,
        // except in a glitch push: storing those blanks would stop a later good push from seeing 12 -> blank.
        const was = new Map(before.map((r) => [r.personId, r.grade]));
        rows = (rows as { personId: string; grade?: number | null }[]).map((r) => (r.grade === undefined || (glitch && r.grade === null)
          ? { ...r, grade: was.get(r.personId) ?? null } : r));
        // Graduate BEFORE storing the roster, so a failure leaves the old grades for the next push to retry. A push no newer
        // than the stored one graduates nobody (read after `before`; replaceMirror still makes its own check under its lock).
        const stored = (await d.link.mirrorState()).find((m) => m.kind === k);
        if (stored && Date.parse(req.takenAt) <= Date.parse(stored.takenAt)) return { applied: false };
        if (glitch) console.warn('roster push: over half of the student grades are blank, graduations skipped, stored grades kept');
        const grads = graduations(before, inRows, await d.students.findAll());
        if (grads.length) await d.students.graduateMany(grads.map((s) => s.id), new Date().toISOString());
      }
      // Flows: the same rule, but a real drop (a new year's flow) must get through, so the list is held for a day only (a refusal leaves takenAt alone).
      // No rows and no steps = the console's own flow list was emptied on purpose.
      if (k === 'flows' && (rows.length || req.steps?.length)) {
        const st = (await d.link.mirrorState()).find((m) => m.kind === 'flows');
        if (st && st.rowCount >= SHRINK_MIN_ACTIVE && rows.length < st.rowCount / 2 && now().getTime() - Date.parse(st.takenAt) < 86_400_000) { await flag('push-flows-shrink', pk); return { applied: false }; }
      }
      const res = await d.link.replaceMirror(k, rows, { takenAt: req.takenAt, consoleId: req.consoleId, ...(req.steps ? { steps: req.steps } : {}) });
      if (!res.applied) return { applied: false };
      if (k === 'roster' || k === 'flows') await refuseDncWaiting(d.link, d.dnc, d.intakeRows).catch(() => 0); // C19; the next claim retries a failure
      if (k === 'flows') await d.newPeople?.settlePicks?.(); // End of night: never throws
      if (k !== 'roster') return { applied: true, rows: res.rows };
      const at = new Date().toISOString();
      const changes = await rematchRoster(d.link, d.students);
      // Y7: a graduated student who is back in a grade in this push comes back.
      const back = returns(await d.link.roster(), inRows, await d.students.findAllWithGraduated());
      for (const s of back) await d.students.setGraduated(s.id, null);
      if (back.length) console.warn(`roster push: ${back.length} graduated student(s) are back: ${back.map((s) => s.id).join(', ')}`); // ids only: the trace of a wrong return
      // Rev 23: DOB follows Elvanto. Re-read roster AND students after rematchRoster's grade/gender saves, so saveMany never writes stale rows.
      const dobByPerson = new Map((req.rows as { personId: string; dob?: string }[]).flatMap((r) => (r.dob ? [[r.personId, r.dob] as [string, string]] : [])));
      if (dobByPerson.size) {
        const [roster, all] = await Promise.all([d.link.roster(), d.students.findAllWithGraduated()]);
        const dob = dobFixes(roster, dobByPerson, all, now());
        if (dob.rows.length) await d.students.saveMany(dob.rows.map((s) => ({ ...s, updatedAt: at })));
        if (dob.held) await flag('push-dob-held', pk);
      }
      // Rev 31: the parent's name follows Elvanto onto matched students. Only pushed keys count: no key keeps, null clears.
      const pnByPerson = new Map((req.rows as { personId: string; parentName?: string | null }[]).flatMap((r) => (r.parentName !== undefined ? [[r.personId, r.parentName] as [string, string | null]] : [])));
      if (pnByPerson.size) {
        const [roster, all] = await Promise.all([d.link.roster(), d.students.findAllWithGraduated()]);
        const pn = parentNameFixes(roster, pnByPerson, all);
        if (pn.length) await d.students.setParentNames(pn);
      }
      await d.newPeople?.rematch(); // L5: never throws; never on the door-search path (no new work at the door)
      await d.newPeople?.settlePicks?.();
      return { applied: true, rows: res.rows, matched: {
        auto: changes.filter((c) => c.match === 'auto').length,
        ambiguous: changes.filter((c) => c.match === 'ambiguous').length,
      } };
    },
  };
}

export type SyncService = ReturnType<typeof makeSyncService>;
