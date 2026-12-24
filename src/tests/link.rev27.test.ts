// Rev 27 (consent hub, 2026-12-02): resolveUnclear queues unclearMark (key and push built server-side), consentApprove and block intakeMark queue for a rev 27 console only.
import { describe, it, expect } from 'vitest';
import { makeLinkService, LINK_RATE_MAX, LINK_RATE_WINDOW_MS } from '../services/link.service';
import { makeSyncService } from '../services/sync.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { InMemoryLinkIntakeRepository } from '../repositories/in-memory/link-intake.repository';
import {
  InMemorySettingsRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryUserRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository,
} from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { brisbaneElvanto } from './helpers/brisbane-elvanto';
import { RateLimiter } from '../utils/rate-limiter';
import type { Actor } from '../core/entities/user';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = new Date('2026-10-16T09:00:00.000Z');
const BNE = MINISTRY_CONFIG_DEFAULTS.structure; // Y3a: Brisbane's time zone, youth night and consent cut-off, injected
const T0 = '2026-10-01T00:00:00.000Z';
const ADMIN_ID = u(1), DIR_ID = u(2), QUAD_ID = u(3), L_DANA = u(301), CONSOLE = u(601);
const P_DNC = u(101), P_OK = u(102), P_UNK = u(103), P_OK2 = u(104);
const FLOW = u(511), NP = u(512), STEP1 = u(521), STEP0 = u(522);
const FR_DNC = u(501), FR_OK = u(502), FR_C_OK = u(503), FR_C_UNK = u(504), FR_C_OK2 = u(505);
const actor = (id: string, role: string, o: Partial<Actor> = {}): Actor =>
  ({ id, role: role as Actor['role'], displayName: `${role} login`, grade: null, quad: null, gender: null, leaderId: null, ...o });
const ADMIN = actor(ADMIN_ID, 'admin'), OVERSIGHT = actor(DIR_ID, 'oversight'), QUAD = actor(QUAD_ID, 'quad', { quad: 'g79' });
const DEV = { id: 'dev-1', label: 'test' };
let idn = 9000;
const nid = () => u(++idn);
const ALL = { checkIn: 'live', checkOut: 'live', submitReport: 'live', editReport: 'live', completeStep: 'live', firstTimerCheckIn: 'live',
  removeFromFlowStep: 'live', consentLookup: 'live', consentFix: 'live', consentLink: 'live', unclearMark: 'live', consentApprove: 'live', intakeSave: 'live', intakeMark: 'live' } as const;

async function setup(o: { intakeAdmin?: 'on' | 'off'; elvanto?: object } = {}) {
  const link = new InMemoryLinkRepository({ now: () => NOW });
  const intake = new InMemoryLinkIntakeRepository(() => NOW);
  const settings = new InMemorySettingsRepository(), students = new InMemoryStudentRepository(), leaders = new InMemoryLeaderRepository();
  const users = new InMemoryUserRepository(), sessions = new InMemoryServiceSessionRepository(), attendance = new InMemoryServiceAttendanceRepository();
  for (const r of [settings, students, leaders, users, sessions, attendance]) await r.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, elvanto: o.elvanto ?? brisbaneElvanto(), // Y2a: Brisbane's flow prefixes, injected
    modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, flows: 'on', intakeAdmin: o.intakeAdmin ?? 'on' } } } as never);
  for (const [id, email, role] of [[ADMIN_ID, 'admin', 'admin'], [DIR_ID, 'oversight', 'oversight'], [QUAD_ID, 'g79', 'quad']] as const) {
    await users.save({ id, email, displayName: `${email} name`, role, status: 'active', createdAt: T0, updatedAt: T0 } as never);
  }
  await leaders.save({ id: L_DANA, fullName: 'Dana Day', gender: 'female', grades: [8, 9], active: true, createdByGrade: null,
    smsTemplate: null, createdAt: T0, updatedAt: T0 } as never);
  const row = (rowId: string, flowId: string, flowName: string, stepId: string, stepName: string, personId: string, consent: string) => ({
    rowId, flowId, flowName, stepId, stepName, stepOrder: 2, personId, name: 'Sample Kid', due: null, assignedTo: '',
    grade: 8, gender: 'female', mobile: '0400000001', mobileIsParent: false, consent });
  const NPN = 'Brisbane - Youth - New People 2026';
  await link.replaceMirror('flows', [
    row(FR_DNC, FLOW, 'Follow up', STEP1, 'Call', P_DNC, 'contact'),
    row(FR_OK, FLOW, 'Follow up', STEP1, 'Call', P_OK, 'ok'),
    row(FR_C_OK, NP, NPN, STEP0, 'Step 0 - wait', P_OK, 'ok'),
    row(FR_C_UNK, NP, NPN, STEP0, 'Step 0 - wait', P_UNK, 'unknown'),
    row(FR_C_OK2, NP, NPN, STEP0, 'Step 0 - wait', P_OK2, 'ok'),
  ], { takenAt: '2026-10-16T08:00:00.000Z', consoleId: CONSOLE });
  const svc = makeLinkService({ link, settings, students, leaders, users, serviceSessions: sessions, serviceAttendance: attendance,
    limiter: new RateLimiter(LINK_RATE_MAX, LINK_RATE_WINDOW_MS), now: () => NOW, intake });
  const sync = makeSyncService({ link, settings, students, users, now: () => NOW });
  const claim = (max = 20, caps: Record<string, string> = ALL) => sync.claim({ contractVersion: 1, consoleId: CONSOLE, consoleLabel: 'PC',
    consoleVersion: '1', inWindow: false, pollSeconds: 60, capabilities: caps, max, leaseSeconds: 300, linkRev: 27 });
  await claim(0);
  const one = async (a: Actor, item: object) => (await svc.batch(a, { device: DEV, items: [item] })).results[0]!;
  const oc = (r: { outcome: string; code?: string }) => (r.outcome === 'refused' ? r.code : r.outcome);
  return { link, intake, svc, sync, claim, one, oc };
}

const SUB = u(801);
// One unclear intakeSave (the ref types that mark: intakeSave/intakeText/consentSave/consentApprove), with the console's own sent-log key.
async function unclearRow(h: Awaited<ReturnType<typeof setup>>, caps: Record<string, string> = ALL, type = 'intakeSave') {
  const id = nid();
  const payload = type === 'completeStep' ? { rowId: FR_OK, flowId: FLOW, stepId: STEP1, personId: P_OK, notePrivate: false } : { date: '2026-10-16', row: u(7002), confirmed: ['k1'], one: true };
  await h.link.insertAction({ id, type, payload, note: null, dedupeKey: 't:' + id, serviceDate: null, studentId: null, personId: null,
    createdBy: ADMIN_ID, leaderId: null, leaderName: null } as never);
  await h.claim(20, caps);
  await h.sync.result({ contractVersion: 1, consoleId: CONSOLE, results: [{ id, outcome: 'unclear', sentLogKey: 'k1' }] });
  return id;
}

describe('rev 27 (2b): resolveUnclear queues the console mark', () => {
  it('queues unclearMark with the key from the row; the console gets it on its next claim; a later console resolved is already-final', async () => {
    const h = await setup();
    const id = await unclearRow(h);
    expect(await h.svc.resolveUnclear(ADMIN, id, { landed: true })).toEqual({ ok: true, status: 'sent', marked: true });
    const mark = (await h.link.listActions({ types: ['unclearMark'] }))[0]!;
    expect(mark).toMatchObject({ status: 'pending', dedupeKey: `um:${id}` });
    expect(mark.payload).toEqual({ ref: id, landed: true, sentLogKey: 'k1', push: { mode: 'intake', date: '2026-10-16' } });
    const got = (await h.claim(20)).rows.find((r) => r.type === 'unclearMark')!;
    expect(got.payload).toEqual(mark.payload);
    // the console posts resolved on the ref row after marking: nothing changes
    await h.sync.result({ contractVersion: 1, consoleId: CONSOLE, results: [{ id, outcome: 'resolved', landed: true }] });
    expect((await h.link.getAction(id))!.status).toBe('sent');
  });
  it('a console without the capability (or no key) resolves locally only, no mark', async () => {
    const h = await setup();
    const { unclearMark: _u, ...OLD } = ALL;
    await h.claim(0, OLD);
    const id = await unclearRow(h, OLD);
    expect(await h.svc.resolveUnclear(ADMIN, id, { landed: false })).toEqual({ ok: true, status: 'refused' });
    expect(await h.link.listActions({ types: ['unclearMark'] })).toHaveLength(0);
  });
  it('unclearMark is never taken from a phone: the batch refuses it', async () => {
    const h = await setup();
    const bad = { kind: 'action', id: nid(), type: 'unclearMark', payload: { ref: u(1), landed: true, sentLogKey: 'k', push: null }, note: null, leaderId: null };
    expect(h.oc(await h.one(ADMIN, bad))).toBe('BAD_REQUEST');
  });
});

describe('rev 27 (3b): consentApprove and block marks', () => {
  it('consentApprove queues for admin only, one open per block; approve needs a person; fixKey is per block', async () => {
    const h = await setup();
    const ap = { kind: 'action', id: nid(), type: 'consentApprove', payload: { subId: SUB, block: 1, personId: P_OK, decision: 'approve' }, note: null, leaderId: null };
    expect(h.oc(await h.one(OVERSIGHT, ap))).toBe('FORBIDDEN');
    expect(h.oc(await h.one(ADMIN, { ...ap, payload: { ...ap.payload, personId: null } }))).toBe('VALIDATION_ERROR');
    expect(h.oc(await h.one(ADMIN, ap))).toBe('saved');
    expect(h.oc(await h.one(ADMIN, { ...ap, id: nid() }))).toBe('duplicate');
    expect(h.oc(await h.one(ADMIN, { ...ap, id: nid(), payload: { ...ap.payload, block: 2, personId: null, decision: 'decline' } }))).toBe('saved');
    const keys = ((await h.svc.listActions(ADMIN, { type: 'consentApprove' })) as any[]).map((a) => a.fixKey).sort();
    expect(keys).toEqual([`ca:${SUB}:1`, `ca:${SUB}:2`]);
    const got = (await h.claim()).rows.filter((r) => r.type === 'consentApprove');
    expect(got.map((r) => r.payload.block).sort()).toEqual([1, 2]);
  });
  it('a block or later intakeMark waits for a console that said linkRev >= 27 (older: LINK_UNAVAILABLE)', async () => {
    const h = await setup();
    const mark = (payload: object) => ({ kind: 'action', id: nid(), type: 'intakeMark', payload: { mode: 'form', date: '2026-10-09', ...payload }, note: null, leaderId: null });
    expect(h.oc(await h.one(ADMIN, mark({ row: `${SUB}:1`, mark: 'later' })))).toBe('saved');
    expect(h.oc(await h.one(ADMIN, mark({ row: SUB, mark: 'decline' })))).toBe('saved'); // the old shape needs no rev
    await h.sync.claim({ contractVersion: 1, consoleId: CONSOLE, consoleLabel: 'PC', consoleVersion: '1', inWindow: false, pollSeconds: 60,
      capabilities: ALL, max: 0, leaseSeconds: 300, linkRev: 26 });
    expect(h.oc(await h.one(ADMIN, mark({ row: `${SUB}:2`, mark: 'decline' })))).toBe('LINK_UNAVAILABLE');
    expect(h.oc(await h.one(ADMIN, mark({ row: SUB, mark: 'undo' })))).toBe('saved');
  });
});

describe('rev 37: consentClear (an assumed date beside a real answer)', () => {
  const clear = (o: object = {}) => ({ kind: 'action', id: nid(), type: 'consentClear', payload: { personId: P_OK, date: '07/10/2026', seen: '0123456789abcdef', ...o }, note: null, leaderId: null });
  const CAPS = { ...ALL, consentClear: 'live' };
  const at = (h: Awaited<ReturnType<typeof setup>>, linkRev: number, max = 0) => h.sync.claim({ contractVersion: 1, consoleId: CONSOLE, consoleLabel: 'PC', consoleVersion: '1',
    inWindow: false, pollSeconds: 60, capabilities: CAPS, max, leaseSeconds: 300, linkRev });
  it('admin only, one open per person, claimed with exactly what the admin saw, restored under cr:<person>', async () => {
    const h = await setup(); await at(h, 37);
    expect(h.oc(await h.one(OVERSIGHT, clear()))).toBe('FORBIDDEN');
    expect(h.oc(await h.one(ADMIN, clear({ seen: '' })))).toBe('VALIDATION_ERROR');
    expect(h.oc(await h.one(ADMIN, clear()))).toBe('saved');
    expect(h.oc(await h.one(ADMIN, clear()))).toBe('duplicate');
    expect(((await h.svc.listActions(ADMIN, { type: 'consentClear' })) as any[]).map((a) => a.fixKey)).toEqual([`cr:${P_OK}`]);
    expect((await at(h, 37, 20)).rows.map((r) => [r.type, r.payload])).toEqual([['consentClear', { personId: P_OK, date: '07/10/2026', seen: '0123456789abcdef' }]]);
  });
  it('a console that has not said linkRev >= 37 gets none (LINK_UNAVAILABLE)', async () => {
    const h = await setup(); await at(h, 36);
    expect(h.oc(await h.one(ADMIN, clear()))).toBe('LINK_UNAVAILABLE');
  });
  it('an unclear Clear names the person, and settling it passes the verdict to the console (its key would block the next Clear)', async () => {
    const h = await setup(); await at(h, 37);
    await h.link.replaceMirror('roster', [{ personId: P_OK, firstName: 'Ava', lastName: 'Sample', gender: 'female', grade: 8, kind: 'student' }] as never, { takenAt: '2026-10-16T08:00:00.000Z', consoleId: CONSOLE });
    const c = clear(), key = `clearNotReceived:ys:${P_OK}:0a1b2c3d`;
    expect(h.oc(await h.one(ADMIN, c))).toBe('saved');
    await at(h, 37, 20);
    await h.sync.result({ contractVersion: 1, consoleId: CONSOLE, results: [{ id: c.id, outcome: 'unclear', sentLogKey: key }] });
    expect(((await h.svc.listActions(ADMIN, { status: 'unclear' })) as any[]).map((a) => [a.type, a.name])).toEqual([['consentClear', 'Ava Sample']]);
    expect(await h.svc.resolveUnclear(ADMIN, c.id, { landed: false })).toMatchObject({ marked: true });
    expect((await h.link.listActions({ types: ['unclearMark'] })).map((r) => r.payload)).toEqual([{ ref: c.id, landed: false, sentLogKey: key, push: null }]);
  });
  it('an unclear consentFix or consentApprove names the person too', async () => {
    const h = await setup();
    await h.link.replaceMirror('roster', [{ personId: P_OK, firstName: 'Ava', lastName: 'Sample', gender: 'female', grade: 8, kind: 'student' }] as never, { takenAt: '2026-10-16T08:00:00.000Z', consoleId: CONSOLE });
    const ids = [nid(), nid()];
    expect(h.oc(await h.one(ADMIN, { kind: 'action', id: ids[0], type: 'consentFix', payload: { personId: P_OK, subId: SUB }, note: null, leaderId: null }))).toBe('saved');
    expect(h.oc(await h.one(ADMIN, { kind: 'action', id: ids[1], type: 'consentApprove', payload: { subId: SUB, block: 1, personId: P_OK, decision: 'approve' }, note: null, leaderId: null }))).toBe('saved');
    await h.claim(20);
    await h.sync.result({ contractVersion: 1, consoleId: CONSOLE, results: ids.map((id, i) => ({ id, outcome: 'unclear', sentLogKey: 'k' + i })) });
    expect(((await h.svc.listActions(ADMIN, { status: 'unclear' })) as any[]).map((a) => a.name)).toEqual(['Ava Sample', 'Ava Sample']);
  });
});

describe('rev 27 (2b): the push comes from the ref row (type and date)', () => {
  it('an unclear intakeSave marks with push {intake, date}; the key never comes from the request', async () => {
    const h = await setup();
    const id = nid();
    await h.link.insertAction({ id, type: 'intakeSave', payload: { date: '2026-10-16', row: u(7002), confirmed: ['k1'], one: true }, note: null, dedupeKey: 'is:'+id,
      serviceDate: null, studentId: null, personId: null, createdBy: ADMIN_ID, leaderId: null, leaderName: null } as never);
    await h.claim(20);
    await h.sync.result({ contractVersion: 1, consoleId: CONSOLE, results: [{ id, outcome: 'unclear', sentLogKey: 'k1' }] });
    expect(await h.svc.resolveUnclear(ADMIN, id, { landed: false, sentLogKey: 'evil', push: { mode: 'consent', date: '2020-01-01' } } as never)).toMatchObject({ marked: true });
    const mark = (await h.link.listActions({ types: ['unclearMark'] }))[0]!;
    expect(mark.payload).toEqual({ ref: id, landed: false, sentLogKey: 'k1', push: { mode: 'intake', date: '2026-10-16' } });
  });
});

describe('rev 27 review fixes: when resolveUnclear queues the mark', () => {
  it('a non-save ref type (completeStep) gets no mark', async () => {
    const h = await setup();
    const id = await unclearRow(h, ALL, 'completeStep');
    expect(await h.svc.resolveUnclear(ADMIN, id, { landed: true })).toEqual({ ok: true, status: 'sent' });
    expect(await h.link.listActions({ types: ['unclearMark'] })).toHaveLength(0);
  });
  it('a second resolve is a 409 and queues nothing more', async () => {
    const h = await setup();
    const id = await unclearRow(h);
    await h.svc.resolveUnclear(ADMIN, id, { landed: true });
    await expect(h.svc.resolveUnclear(ADMIN, id, { landed: false })).rejects.toMatchObject({ statusCode: 409 });
    expect(await h.link.listActions({ types: ['unclearMark'] })).toHaveLength(1);
  });
  it('a console that lists the cap but last claimed linkRev 26 gets no mark', async () => {
    const h = await setup();
    const id = await unclearRow(h);
    await h.sync.claim({ contractVersion: 1, consoleId: CONSOLE, consoleLabel: 'PC', consoleVersion: '1', inWindow: false, pollSeconds: 60,
      capabilities: ALL, max: 0, leaseSeconds: 300, linkRev: 26 });
    expect(await h.svc.resolveUnclear(ADMIN, id, { landed: true })).toEqual({ ok: true, status: 'sent' });
    expect(await h.link.listActions({ types: ['unclearMark'] })).toHaveLength(0);
  });
  it('approve and decline on one block have different open keys', async () => {
    const h = await setup();
    const p = (decision: string) => ({ kind: 'action', id: nid(), type: 'consentApprove', payload: { subId: SUB, block: 0, personId: decision === 'approve' ? P_OK : null, decision }, note: null, leaderId: null });
    expect(h.oc(await h.one(ADMIN, p('approve')))).toBe('saved');
    expect(h.oc(await h.one(ADMIN, p('decline')))).toBe('saved');
  });
});
