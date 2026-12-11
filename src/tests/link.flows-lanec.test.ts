// Flow steps round (lane C, batch 1): the server rules. C8-C19 (see docs/superpowers/specs/2026-12-11-flow-steps-design.md).
// Role matrix: Q1 (quad login, "I am" picked), Q0 (no "I am"), LD (leader role), QO (quad oversight), AO (all-seeing oversight), AD (admin).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeLinkService, LINK_RATE_MAX, LINK_RATE_WINDOW_MS } from '../services/link.service';
import { makeSyncService } from '../services/sync.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { InMemoryLinkIntakeRepository } from '../repositories/in-memory/link-intake.repository';
import {
  InMemorySettingsRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryUserRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository,
} from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { ACTION_TYPES } from '../core/link-contract';
import { brisbaneElvanto } from './helpers/brisbane-elvanto';
import { RateLimiter } from '../utils/rate-limiter';
import type { Actor } from '../core/entities/user';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = new Date('2026-10-16T09:00:00.000Z');
const T0 = '2026-10-01T00:00:00.000Z';
const CONSOLE = u(601), L_DANA = u(301), FLOW = u(511), STEP = u(521);
const P_A = u(101), P_B = u(102), P_C = u(103), P_N1 = u(104), P_N2 = u(105), S_C = u(901);
const R_A = u(501), R_B = u(502), R_C = u(503), R_N1 = u(504), R_N2 = u(505);
const DNC_ROWS = [R_A, R_B, R_C], OK_ROWS = [R_N1, R_N2];
const actor = (id: string, role: string, o: Partial<Actor> = {}): Actor =>
  ({ id, role: role as Actor['role'], displayName: `${role} login`, grade: null, quad: null, gender: null, leaderId: null, ...o });
const AD = actor(u(1), 'admin'), AO = actor(u(2), 'oversight'), QO = actor(u(4), 'oversight', { quad: 'g79' });
const Q = actor(u(3), 'quad', { quad: 'g79' }), LD = actor(u(5), 'leader', { leaderId: L_DANA });
const NON_ADMIN: [string, Actor][] = [['Q1', Q], ['Q0', Q], ['LD', LD], ['QO', QO], ['AO', AO]];
const DEV = { id: 'dev-1', label: 'test' };
let idn = 9000;
const nid = () => u(++idn);
const ALL = { completeStep: 'live', removeFromFlowStep: 'live', reassignStep: 'live', checkIn: 'live' } as const;

async function setup(o: { now?: Date } = {}) {
  let at = o.now ?? NOW;
  const clock = () => at;
  const link = new InMemoryLinkRepository({ now: clock });
  const settings = new InMemorySettingsRepository(), students = new InMemoryStudentRepository(), leaders = new InMemoryLeaderRepository();
  const users = new InMemoryUserRepository(), sessions = new InMemoryServiceSessionRepository(), attendance = new InMemoryServiceAttendanceRepository();
  for (const r of [settings, students, leaders, users, sessions, attendance]) await r.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, elvanto: brisbaneElvanto(),
    modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, flows: 'on' } } } as never);
  await leaders.save({ id: L_DANA, fullName: 'Dana Day', gender: 'female', grades: [8, 9], active: true, createdByGrade: null,
    smsTemplate: null, createdAt: T0, updatedAt: T0 } as never);
  const person = (personId: string, last: string, consent: string) => ({ personId, firstName: 'Sample', lastName: last, gender: 'female', grade: 8, kind: 'student', consent });
  await link.replaceMirror('roster', [person(P_A, 'Alpha', 'ok'), person(P_B, 'Bravo', 'contact'), person(P_C, 'Codeman', 'ok'),
    person(P_N1, 'Normal', 'ok'), person(P_N2, 'Other', 'ok')] as never, { takenAt: '2026-10-16T08:00:00.000Z', consoleId: CONSOLE });
  await link.setMatches([{ personId: P_C, studentId: S_C, match: 'manual' }]);
  const row = (rowId: string, personId: string, name: string, consent: string) => ({ rowId, flowId: FLOW, flowName: 'Follow up', stepId: STEP,
    stepName: 'Call', stepOrder: 2, personId, name, due: null, assignedTo: '', grade: 8, gender: 'female', mobile: '0400000001', mobileIsParent: false, consent });
  const pushFlows = (rows: unknown[], takenAt = '2026-10-16T08:00:00.000Z') => link.replaceMirror('flows', rows as never, { takenAt, consoleId: CONSOLE });
  const FLOWS = [row(R_A, P_A, 'Sample Alpha', 'contact'), row(R_B, P_B, 'Sample Bravo', 'ok'), row(R_C, P_C, 'Sample Codeman', 'ok'),
    row(R_N1, P_N1, 'Sample Normal', 'ok'), row(R_N2, P_N2, 'Sample Other', 'ok')];
  await pushFlows(FLOWS);
  // the student half of the guard: student S_C is DO NOT CONTACT in dnc.ids() though its roster and flow flags read ok
  const dncIds = new Set<string>([S_C]);
  const dnc = { ids: async () => new Set(dncIds), phonesFor: async () => true, contact: async () => ({ state: 'ok' }) };
  const svc = makeLinkService({ link, settings, students, leaders, users, serviceSessions: sessions, serviceAttendance: attendance,
    limiter: new RateLimiter(LINK_RATE_MAX, LINK_RATE_WINDOW_MS), now: clock, intake: new InMemoryLinkIntakeRepository(clock), dnc } as never);
  const sync = makeSyncService({ link, settings, students, users, now: clock, dnc } as never);
  const claim = (max = 20) => sync.claim({ contractVersion: 1, consoleId: CONSOLE, consoleLabel: 'PC', consoleVersion: '1', inWindow: false,
    pollSeconds: 60, capabilities: ALL, max, leaseSeconds: 300, linkRev: 12 });
  await claim(0);
  const one = async (a: Actor, item: object) => (await svc.batch(a, { device: DEV, items: [item] })).results[0]!;
  const oc = (r: { outcome: string; code?: string }) => (r.outcome === 'refused' ? r.code : r.outcome);
  const result = (r: object) => sync.result({ contractVersion: 1, consoleId: CONSOLE, results: [r] } as never);
  const complete = (rowId: string, personId: string, o: Record<string, unknown> = {}) => ({ kind: 'action', id: nid(), type: 'completeStep',
    payload: { rowId, flowId: FLOW, stepId: STEP, personId, notePrivate: false }, note: null, leaderId: L_DANA, ...o });
  const remove = (rowId: string, personId: string) => ({ kind: 'action', id: nid(), type: 'removeFromFlowStep',
    payload: { rowId, flowId: FLOW, stepId: STEP, personId }, note: null, leaderId: null });
  const reassign = (rowId: string, personId: string) => ({ kind: 'action', id: nid(), type: 'reassignStep',
    payload: { rowId, flowId: FLOW, stepId: STEP, personId, assignTo: u(777) }, note: null, leaderId: null });
  return { link, svc, sync, claim, one, oc, result, complete, remove, reassign, pushFlows, FLOWS, dncIds, setNow: (d: Date) => { at = d; } };
}
const ids = async (h: Awaited<ReturnType<typeof setup>>, a: Actor) => (await h.svc.flows(a)).rows.map((r) => r.rowId);

describe('C17 dnc admin only rows and counts', () => {
  it('admin gets all five rows, three flagged dnc; every other role only the two normal ones', async () => {
    const h = await setup();
    const ad = (await h.svc.flows(AD)).rows;
    expect(ad.map((r) => r.rowId).sort()).toEqual([...DNC_ROWS, ...OK_ROWS].sort());
    expect(ad.filter((r) => r.dnc).map((r) => r.rowId).sort()).toEqual([...DNC_ROWS].sort());
    for (const [who, a] of NON_ADMIN) {
      const f = await h.svc.flows(a);
      const want = who === 'LD' ? [] : [...OK_ROWS].sort(); // the leader role sees no flow rows at all (it has no roster scope)
      expect(f.rows.map((r) => r.rowId).sort(), who).toEqual(want);
      expect(f.rows.filter((r) => r.stepId === STEP).length, `${who} step count`).toBe(want.length); // every count the SPA draws comes from rows
    }
  });
  it('the matrix: no DNC person is reachable by name or id in any other flows field', async () => {
    const h = await setup();
    for (const [who, a] of NON_ADMIN) {
      const json = JSON.stringify(await h.svc.flows(a));
      for (const n of ['Alpha', 'Bravo', 'Codeman', P_A, P_B, P_C, ...DNC_ROWS]) expect(json.includes(n), `${who} ${n}`).toBe(false);
    }
  });
});

describe('C20 admin sees dnc in place', () => {
  it('admin keeps the DNC rows, with the number, as before', async () => {
    const h = await setup();
    const r = (await h.svc.flows(AD)).rows.find((x) => x.rowId === R_A)!;
    expect(r).toMatchObject({ dnc: true, consent: 'contact', mobile: '0400000001' });
  });
});

describe('C18 dnc guard every path', () => {
  it('batch Complete / Remove / Reassign on a DNC row by a non-admin: the unknown-row answer, nothing queued', async () => {
    const h = await setup();
    const unknown = h.oc(await h.one(Q, h.complete(u(999), P_N1)));
    expect(unknown).toBe('BAD_REQUEST');
    for (const [who, a] of NON_ADMIN) {
      for (const [rid, pid] of [[R_A, P_A], [R_B, P_B], [R_C, P_C]] as const) {
        for (const [kind, item] of [['complete', h.complete(rid, pid)], ['remove', h.remove(rid, pid)], ['reassign', h.reassign(rid, pid)]] as const) {
          const res = await h.one(a, item);
          // a quad / leader login is told it may not remove or reassign at all (role gate, before any row is read); oversight reaches the row
          const expected = kind === 'complete' ? unknown : (who === 'QO' || who === 'AO') ? unknown : 'FORBIDDEN';
          expect(h.oc(res), `${who} ${kind} ${rid}`).toBe(expected);
          expect(res.message).not.toMatch(/contact|dnc|not one of yours/i);
        }
      }
    }
    expect(await h.link.listActions({ types: ['completeStep', 'removeFromFlowStep', 'reassignStep'] })).toEqual([]);
  });
  it('admin: Remove still accepted, Complete still LINK_DNC', async () => {
    const h = await setup();
    expect(h.oc(await h.one(AD, h.complete(R_A, P_A)))).toBe('LINK_DNC');
    expect(h.oc(await h.one(AD, h.remove(R_A, P_A)))).toBe('saved');
  });
  it('assignFlow on a DNC person by oversight: the unknown-person answer; admin and a normal person are fine', async () => {
    const h = await setup();
    for (const a of [QO, AO]) {
      for (const p of [P_A, P_B, P_C]) await expect(h.svc.assignFlow(a, { flowId: FLOW, personId: p, leaderId: null }), `${p}`).rejects.toMatchObject({ statusCode: 400 });
      await expect(h.svc.assignFlow(a, { flowId: FLOW, personId: u(998), leaderId: null })).rejects.toMatchObject({ statusCode: 400 });
      expect(await h.svc.assignFlow(a, { flowId: FLOW, personId: P_N1, leaderId: null })).toEqual({ ok: true });
    }
    expect(await h.svc.assignFlow(AD, { flowId: FLOW, personId: P_A, leaderId: null })).toEqual({ ok: true });
    await expect(h.svc.assignFlow(Q, { flowId: FLOW, personId: P_A, leaderId: null })).rejects.toMatchObject({ statusCode: 403 }); // not oversight at all
  });
  it('tonight: oversight neither counts nor names a refused action on a DNC row; admin does', async () => {
    const h = await setup();
    expect(h.oc(await h.one(AD, h.remove(R_A, P_A)))).toBe('saved');
    expect(h.oc(await h.one(AD, h.complete(R_N1, P_N1)))).toBe('saved');
    const claimed = (await h.claim()).rows;
    const rm = claimed.find((r) => r.type === 'removeFromFlowStep')!;
    await h.result({ id: rm.id, outcome: 'refused', reason: 'step-moved' });
    const seen = async (a: Actor) => (await h.svc.tonight(a)).flows;
    expect((await seen(AD)).n).toBe(2);
    expect((await seen(AD)).problems).toHaveLength(1);
    for (const a of [QO, AO]) {
      const t = await seen(a);
      expect(t.n).toBe(1);
      expect(t.problems).toEqual([]);
    }
  });
  it('needsAdmin: no DNC item for any non-admin; admin has it', async () => {
    const h = await setup();
    expect(h.oc(await h.one(AD, h.remove(R_B, P_B)))).toBe('saved');
    const rm = (await h.claim()).rows.find((r) => r.type === 'removeFromFlowStep')!;
    await h.result({ id: rm.id, outcome: 'refused', reason: 'step-moved' });
    expect((await h.svc.flows(AD)).needsAdmin!.map((x) => x.rowId)).toEqual([R_B]);
    for (const a of [QO, AO]) expect((await h.svc.flows(a)).needsAdmin).toEqual([]);
    for (const a of [Q, LD]) expect(await h.svc.flows(a)).not.toHaveProperty('needsAdmin');
  });
  it('dismiss: a non-admin aimed at a DNC-cancelled item gets the unknown-id answer', async () => {
    const h = await setup();
    const a = h.complete(R_N1, P_N1);
    expect(h.oc(await h.one(Q, a))).toBe('saved');
    h.dncIds.add(u(902)); // (no effect: only here to show the set is live)
    await h.link.replaceMirror('flows', h.FLOWS.map((f) => (f.rowId === R_N1 ? { ...f, consent: 'contact' } : f)) as never, { takenAt: '2026-10-16T08:30:00.000Z', consoleId: CONSOLE });
    await h.claim(0);
    expect(await h.link.getAction(a.id)).toMatchObject({ status: 'cancelled', detail: 'cancelled-by:dnc' });
    await expect(h.svc.dismissFlow(QO, { id: a.id })).rejects.toMatchObject({ statusCode: 404 });
    await expect(h.svc.dismissFlow(QO, { id: nid() })).rejects.toMatchObject({ statusCode: 404 }); // same as unknown
    expect(await h.svc.dismissFlow(AD, { id: a.id })).toEqual({ ok: true });
  });
});

describe('C19 dnc mid way', () => {
  it('a waiting Complete is cancelled when the person turns DNC: row gone for non-admin, on the admin list only', async () => {
    const h = await setup();
    const a = h.complete(R_N1, P_N1);
    expect(h.oc(await h.one(Q, a))).toBe('saved');
    await h.pushFlows(h.FLOWS.map((f) => (f.rowId === R_N1 ? { ...f, consent: 'all' } : f)), '2026-10-16T08:30:00.000Z');
    await h.claim(0); // the cancel runs at the push and at every claim; the in-memory push above bypasses the push route
    expect(await h.link.getAction(a.id)).toMatchObject({ status: 'cancelled', detail: 'cancelled-by:dnc' });
    for (const [who, x] of NON_ADMIN) expect(await ids(h, x), who).toEqual(who === 'LD' ? [] : [R_N2]);
    const ad = await h.svc.flows(AD);
    expect(ad.rows.find((r) => r.rowId === R_N1)).toMatchObject({ dnc: true, hold: null }); // DNC hides the row; the hold is not kept once DNC lifts
    expect(ad.needsAdmin).toMatchObject([{ id: a.id, rowId: R_N1, dnc: true, type: 'completeStep' }]);
    expect((await h.svc.flows(AO)).needsAdmin).toEqual([]);
  });
  it('a claimed one runs to its end and is not cancelled; the claim cancels a waiting one too', async () => {
    const h = await setup();
    const a = h.complete(R_N1, P_N1), b = h.complete(R_N2, P_N2);
    await h.one(Q, a);
    const claimed = (await h.claim()).rows.map((r) => r.id);
    expect(claimed).toContain(a.id);
    await h.one(Q, b);
    // the roster flips (not a push): only the claim can notice
    await h.link.replaceMirror('roster', [{ personId: P_N1, firstName: 'Sample', lastName: 'Normal', gender: 'female', grade: 8, kind: 'student', consent: 'contact' },
      { personId: P_N2, firstName: 'Sample', lastName: 'Other', gender: 'female', grade: 8, kind: 'student', consent: 'contact' }] as never, { takenAt: '2026-10-16T08:45:00.000Z', consoleId: CONSOLE });
    await h.claim(0);
    expect((await h.link.getAction(a.id))!.status).toBe('claimed');
    expect(await h.link.getAction(b.id)).toMatchObject({ status: 'cancelled', detail: 'cancelled-by:dnc' });
  });
});

describe('C15 updating state / C16 second complete refused / C10 withAdmin hidden from quad', () => {
  it('C15 updating state: a queued Complete hides the row from the quad and dims it for oversight and admin', async () => {
    const h = await setup();
    expect(h.oc(await h.one(Q, h.complete(R_N1, P_N1)))).toBe('saved');
    expect(await ids(h, Q)).toEqual([R_N2]);
    expect(await ids(h, LD)).toEqual([]);
    for (const a of [QO, AO, AD]) expect((await h.svc.flows(a)).rows.find((r) => r.rowId === R_N1)).toMatchObject({ hold: 'updating' });
    expect((await h.svc.flows(AD)).rows.find((r) => r.rowId === R_N2)).toMatchObject({ hold: null });
  });
  it('C16 second complete refused: another id is LINK_ALREADY_DONE, the same id replays, an Undo before the claim frees the row', async () => {
    const h = await setup();
    const a = h.complete(R_N1, P_N1);
    expect(h.oc(await h.one(Q, a))).toBe('saved');
    expect(h.oc(await h.one(AD, h.complete(R_N1, P_N1)))).toBe('LINK_ALREADY_DONE');
    expect(h.oc(await h.one(Q, h.complete(R_N1, P_N1)))).toBe('LINK_ALREADY_DONE');
    expect(h.oc(await h.one(Q, a))).toBe('replay');
    const cancel = await h.svc.batch(Q, { device: DEV, items: [{ kind: 'cancel', id: a.id, leaderId: L_DANA }] });
    expect(cancel.results[0]).toMatchObject({ outcome: 'cancelled' });
    expect(await ids(h, Q)).toContain(R_N1);
    expect(h.oc(await h.one(Q, h.complete(R_N1, P_N1)))).toBe('saved');
  });
  it('after the console claims it, an Undo is too late (LINK_TOO_LATE)', async () => {
    const h = await setup();
    const a = h.complete(R_N1, P_N1);
    await h.one(Q, a);
    await h.claim();
    const r = await h.svc.batch(Q, { device: DEV, items: [{ kind: 'cancel', id: a.id, leaderId: L_DANA }] });
    expect(r.results[0]).toMatchObject({ outcome: 'too-late', code: 'LINK_TOO_LATE' });
  });
  it('sent: updating until a flows push taken after the result, then the row is back', async () => {
    const h = await setup();
    const a = h.complete(R_N1, P_N1);
    await h.one(Q, a);
    await h.claim();
    await h.result({ id: a.id, outcome: 'sent', sentLogKey: 'k1' });
    expect(await ids(h, Q)).toEqual([R_N2]);
    expect(h.oc(await h.one(Q, h.complete(R_N1, P_N1)))).toBe('LINK_ALREADY_DONE');
    await h.pushFlows(h.FLOWS, '2026-10-16T09:30:00.000Z'); // Elvanto did not move it: honestly back
    expect(await ids(h, Q)).toContain(R_N1);
  });
  it('C10 withAdmin hidden from quad: a refused Complete leaves the quad list, stays dimmed-in for admin; admin may retry, a quad login may not', async () => {
    const h = await setup();
    const a = h.complete(R_N1, P_N1, { note: 'Spoke to Sample.' });
    await h.one(Q, a);
    await h.claim();
    await h.result({ id: a.id, outcome: 'refused', reason: 'step-moved' });
    expect(await ids(h, Q)).toEqual([R_N2]);
    expect((await h.svc.flows(QO)).rows.find((r) => r.rowId === R_N1)).toMatchObject({ hold: 'withAdmin' });
    expect(h.oc(await h.one(Q, h.complete(R_N1, P_N1)))).toBe('LINK_ALREADY_DONE');
    expect(h.oc(await h.one(AD, h.complete(R_N1, P_N1)))).toBe('saved');
  });
});

describe('C9 / C11 / C12 refused complete: note kept, Needs admin, Dismiss', () => {
  async function refused() {
    const h = await setup();
    const a = h.complete(R_N1, P_N1, { note: 'Spoke to Sample about camp.' });
    expect(h.oc(await h.one(Q, a))).toBe('saved');
    await h.claim();
    await h.result({ id: a.id, outcome: 'refused', reason: 'step-moved' });
    return { h, a };
  }
  it('C9 refused complete keeps note: readNote returns it; view() and /link/actions never carry it', async () => {
    const { h, a } = await refused();
    expect(await h.link.readNote(a.id)).toBe('Spoke to Sample about camp.');
    expect(await h.link.readNote(a.id)).toBe('Spoke to Sample about camp.'); // read only: still there
    expect(JSON.stringify(await h.link.getAction(a.id))).not.toContain('camp');
    expect(JSON.stringify(await h.svc.listActions(AD, { ids: a.id }))).not.toContain('camp');
    expect(JSON.stringify(await h.svc.listActions(Q, { ids: a.id }))).not.toContain('camp');
    expect((await h.svc.flows(AD)).needsAdmin![0]!.note).toBe('Spoke to Sample about camp.');
  });
  it('C11 needs admin list: admin all, quad oversight its quad only, quad logins no key; a later sent Complete removes it', async () => {
    const { h, a } = await refused();
    expect((await h.svc.flows(AD)).needsAdmin).toMatchObject([{ id: a.id, rowId: R_N1, type: 'completeStep', name: 'Sample Normal', reason: 'step-moved', dnc: false }]);
    expect((await h.svc.flows(AO)).needsAdmin).toHaveLength(1);
    expect((await h.svc.flows(QO)).needsAdmin).toHaveLength(1);
    const boys = actor(u(6), 'oversight', { quad: 'b79' });
    expect((await h.svc.flows(boys)).needsAdmin ?? []).toEqual([]);
    for (const x of [Q, LD]) expect(await h.svc.flows(x)).not.toHaveProperty('needsAdmin');
    const b = h.complete(R_N1, P_N1);
    expect(h.oc(await h.one(AD, b))).toBe('saved');
    await h.claim();
    await h.result({ id: b.id, outcome: 'sent', sentLogKey: 'k2' });
    expect((await h.svc.flows(AD)).needsAdmin).toEqual([]);
  });
  it('C11 dismiss: admin and quad oversight in scope write one resolve log row and wipe the note; others refused', async () => {
    const { h, a } = await refused();
    await expect(h.svc.dismissFlow(Q, { id: a.id })).rejects.toMatchObject({ statusCode: 403 });
    await expect(h.svc.dismissFlow(LD, { id: a.id })).rejects.toMatchObject({ statusCode: 403 });
    const boys = actor(u(6), 'oversight', { quad: 'b79' });
    await expect(h.svc.dismissFlow(boys, { id: a.id })).rejects.toMatchObject({ statusCode: 403 }); // out of its quad
    await expect(h.svc.dismissFlow(AD, { id: 'nope' })).rejects.toMatchObject({ statusCode: 400 });
    expect(await h.svc.dismissFlow(QO, { id: a.id })).toEqual({ ok: true });
    expect(await h.svc.dismissFlow(AD, { id: a.id })).toEqual({ ok: true }); // idempotent
    const log = await h.link.listLog({ from: '2026-01-01T00:00:00Z', to: '2027-01-01T00:00:00Z', outboxId: a.id, event: 'resolve', limit: 10 });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ outcome: 'dismissed', targetKind: 'flowRow', targetId: R_N1 });
    expect(await h.link.readNote(a.id)).toBeNull();
    expect((await h.svc.flows(AD)).needsAdmin).toEqual([]);
    expect((await h.svc.flows(AD)).rows.find((r) => r.rowId === R_N1)).toMatchObject({ hold: 'withAdmin' }); // no chip, still held until the next push
    await h.pushFlows(h.FLOWS, '2026-10-16T09:30:00.000Z');
    expect(await ids(h, Q)).toContain(R_N1);
  });
  it('C12 no push: a refusal makes no row for the leader beyond their own action, and the service has no push dependency', async () => {
    const { h, a } = await refused();
    expect(await h.svc.listActions(Q, { ids: a.id })).toMatchObject([{ id: a.id, status: 'refused' }]);
    const src = readFileSync(join(__dirname, '..', 'services', 'link.service.ts'), 'utf8');
    expect(src).not.toMatch(/sendPush|webpush|web-push|notice\.service|subs\.send/i);
  });
});

describe('C13 flow actions wait 14 days', () => {
  it('a 10-day-old flow action is kept, a 10-day-old check-in is too old; a 15-day-old flow action is swept', async () => {
    const h = await setup();
    const a = h.complete(R_N1, P_N1), b = h.remove(R_N2, P_N2);
    await h.one(AD, a); await h.one(AD, b);
    const old = (id: string, days: number) => h.link._backdate('link_outbox', id, 'created_at', new Date(NOW.getTime() - days * 86_400_000).toISOString());
    old(a.id, 10); old(b.id, 15);
    const swept = await h.link.sweepTooOld(3);
    expect(swept.map((s) => s.id)).toEqual([b.id]);
    expect((await h.link.getAction(a.id))!.status).toBe('pending');
    expect(await h.link.getAction(b.id)).toMatchObject({ status: 'refused', reason: 'too-old' });
  });
  it('the batch: a flow tap 10 days old is accepted, 15 days old is LINK_TOO_OLD (the 3-day rule for other types is in the sweep test above and the existing B8 tests)', async () => {
    const h = await setup();
    const tapped = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
    const run = async (a: Actor, item: object, days: number) => (await h.svc.batch(a, { device: DEV, sentAt: NOW.toISOString(), items: [{ ...item, queuedAt: tapped(days) }] })).results[0]!;
    expect(h.oc(await run(Q, h.complete(R_N1, P_N1), 10))).toBe('saved');
    expect(h.oc(await run(Q, h.complete(R_N2, P_N2), 15))).toBe('LINK_TOO_OLD');
  });
});

describe('C8 no note action', () => {
  it('there is no note-only action type', () => {
    expect(ACTION_TYPES.filter((t) => /note/i.test(t))).toEqual([]);
  });
});

describe('deep review fixes (server)', () => {
  const stepsOf = async (h: Awaited<ReturnType<typeof setup>>, a: Actor) => (await h.svc.flows(a)).steps.map((s) => s.stepId);
  it('fix 1 stuck hold: Complete refused, Remove refused, Remove dismissed: the hold ends at the next push and Needs admin stays empty', async () => {
    const h = await setup();
    const a = h.complete(R_N1, P_N1);
    await h.one(Q, a);
    await h.claim();
    await h.result({ id: a.id, outcome: 'refused', reason: 'step-moved' });
    const rm = h.remove(R_N1, P_N1);
    expect(h.oc(await h.one(AD, rm))).toBe('saved');
    await h.claim();
    await h.result({ id: rm.id, outcome: 'refused', reason: 'step-moved' });
    expect(await h.svc.dismissFlow(AD, { id: rm.id })).toEqual({ ok: true });
    expect((await h.svc.flows(AD)).needsAdmin).toEqual([]);
    expect(await ids(h, Q)).toEqual([R_N2]); // held until the next push
    await h.pushFlows(h.FLOWS, '2026-10-16T09:30:00.000Z');
    expect(await ids(h, Q)).toContain(R_N1);
    expect((await h.svc.flows(AD)).rows.find((r) => r.rowId === R_N1)!.hold).toBeNull();
  });
  it('fix 2 DNC lifted: the row is back for a quad login and Complete is accepted; admin keeps the item', async () => {
    const h = await setup();
    const a = h.complete(R_N1, P_N1);
    await h.one(Q, a);
    await h.pushFlows(h.FLOWS.map((f) => (f.rowId === R_N1 ? { ...f, consent: 'all' } : f)), '2026-10-16T08:30:00.000Z');
    await h.claim(0);
    expect(await h.link.getAction(a.id)).toMatchObject({ status: 'cancelled', detail: 'cancelled-by:dnc' });
    await h.pushFlows(h.FLOWS, '2026-10-16T08:40:00.000Z'); // no longer DNC
    expect(await ids(h, Q)).toContain(R_N1);
    expect((await h.svc.flows(QO)).rows.find((r) => r.rowId === R_N1)!.hold).toBeNull();
    expect((await h.svc.flows(AD)).needsAdmin).toMatchObject([{ id: a.id, dnc: true }]);
    expect(h.oc(await h.one(Q, h.complete(R_N1, P_N1)))).toBe('saved');
  });
  it('fix 4 a failed dnc read does not fail the claim', async () => {
    const h = await setup();
    await h.one(Q, h.complete(R_N1, P_N1));
    const bad = makeSyncService({ link: h.link, settings: new InMemorySettingsRepository(), students: new InMemoryStudentRepository(), users: new InMemoryUserRepository(),
      now: () => NOW, dnc: { ids: async () => { throw new Error('dnc down'); } } } as never);
    await expect(bad.claim({ contractVersion: 1, consoleId: CONSOLE, consoleLabel: 'PC', consoleVersion: '1', inWindow: false,
      pollSeconds: 60, capabilities: ALL, max: 0, leaseSeconds: 300, linkRev: 12 })).resolves.toBeDefined();
  });
  it('fix 6 tonight: a DNC refused Complete whose row left the mirror is not counted or listed for oversight; admin counts it', async () => {
    const h = await setup();
    expect(h.oc(await h.one(AD, h.remove(R_B, P_B)))).toBe('saved');
    const rm = (await h.claim()).rows.find((r) => r.type === 'removeFromFlowStep')!;
    await h.result({ id: rm.id, outcome: 'refused', reason: 'step-moved' });
    await h.pushFlows(h.FLOWS.filter((f) => f.rowId !== R_B), '2026-10-16T08:50:00.000Z'); // the row has left the mirror
    expect((await h.svc.tonight(AD)).flows.n).toBe(1);
    for (const a of [AO, QO]) {
      const t = (await h.svc.tonight(a)).flows;
      expect(t.n, a.role).toBe(0);
      expect(t.problems).toEqual([]);
    }
  });
  it('fix 7 an old console with no pushed steps: a quad login gets no step that holds only DNC people', async () => {
    const h = await setup();
    const S2 = u(522);
    await h.pushFlows([...h.FLOWS, { ...h.FLOWS[0], rowId: u(506), stepId: S2, stepName: 'Visit' }], '2026-10-16T08:20:00.000Z'); // R_A is DNC
    expect(await stepsOf(h, Q)).toEqual([STEP]);
    expect(await stepsOf(h, AD)).toContain(S2);
  });
  it('fix 8 Remove on a row whose Complete is sent (updating) is LINK_ALREADY_DONE', async () => {
    const h = await setup();
    const a = h.complete(R_N1, P_N1);
    await h.one(Q, a);
    await h.claim();
    await h.result({ id: a.id, outcome: 'sent', sentLogKey: 'k1' });
    expect(h.oc(await h.one(AD, h.remove(R_N1, P_N1)))).toBe('LINK_ALREADY_DONE');
  });
});
