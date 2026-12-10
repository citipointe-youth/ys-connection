// L2 T19-T20 (T-1, LINK_REV 29): phoneEdit, the one new Elvanto writer. Numbers are 0400 000 0xx fakes only.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeLinkService } from '../services/link.service';
import { makeSyncService } from '../services/sync.service';
import { makeStudentService } from '../services/student.service';
import { textFor } from '../services/error-log-text';
import { makeDnc } from '../services/dnc';
import { auMobile } from '../services/link-rules';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import {
  InMemorySettingsRepository, InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryUserRepository,
  InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository, InMemoryConnectionRepository,
} from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS, mergeMinistryConfig } from '../core/ministry-config';
import type { Actor } from '../core/entities/user';
import type { Student } from '../core/entities/student';
import type { Capabilities } from '../core/link-types';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T0 = '2026-01-01T00:00:00.000Z';
const NOW = new Date(); // the student read side and makeDnc read the real clock
const CONSOLE = u(900);
const fixture = (f: string): any => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'elvanto-link', f), 'utf8'));
const P_OK = u(11), P_DNC = u(12), P_WAIT = u(13), P_FAR = u(14), P_OFF = u(15), P_LOOSE = u(16);
const stu = (id: string, firstName: string, grade = 9): Student => ({ id, firstName, lastName: 'Sample', gender: 'female', grade, quad: 'g79',
  mobile: '0400000001', parentPhone: '0400000002', dateOfBirth: null, svcAttended: 0, svcTotal: 0, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0,
  prevSvcAttended: 0, prevSvcTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0, atRiskStatus: 'regular', dataSource: null, createdAt: T0, updatedAt: T0 });
const actor = (role: string, over: Partial<Actor> = {}): Actor => ({ id: 'u-' + role, role: role as Actor['role'], displayName: role,
  grade: 9 as never, quad: role === 'quad' ? 'g79' as never : null, gender: 'female', leaderId: role === 'leader' ? 'L1' : null, ...over } as Actor);
const CAPS: Capabilities = { checkIn: 'live', checkOut: 'live', submitReport: 'live', editReport: 'live', completeStep: 'live', firstTimerCheckIn: 'live', phoneEdit: 'live' };

async function setup(o: { rev?: number; caps?: Capabilities; modules?: Record<string, unknown>; noConsole?: boolean } = {}) {
  const clk = { t: NOW }, now = () => clk.t;
  const link = new InMemoryLinkRepository({ now });
  const settings = new InMemorySettingsRepository(); const students = new InMemoryStudentRepository(); const leaders = new InMemoryLeaderRepository();
  const users = new InMemoryUserRepository(); const sessions = new InMemoryServiceSessionRepository(); const attendance = new InMemoryServiceAttendanceRepository();
  const conns = new InMemoryConnectionRepository();
  for (const r of [settings, students, leaders, users, sessions, attendance, conns]) await r.init();
  await settings.updateSettings({ ministryConfig: mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, { modules: { checkin: 'on', lifegroupReport: 'on', flows: 'on', ...o.modules } } as never) });
  await leaders.save({ id: 'L1', fullName: 'Em Leader', gender: 'female', grades: [9], active: true, createdByGrade: null, smsTemplate: null, createdAt: T0, updatedAt: T0 } as never);
  for (const [id, n, g] of [['sOK', 'Ok', 9], ['sDNC', 'Dee', 9], ['sWAIT', 'Wai', 9], ['sFAR', 'Far', 12], ['sOFF', 'Off', 9], ['sLOOSE', 'Loose', 9]] as const) await students.save(stu(id, n, g));
  for (const id of ['sOK', 'sDNC', 'sWAIT', 'sOFF']) await conns.save({ id: 'c' + id, studentId: id, leaderId: 'L1', assignedByRole: 'admin', createdAt: T0 } as never);
  const row = (personId: string, firstName: string, consent: string, grade = 9) => ({ personId, firstName, lastName: 'Sample', gender: 'female' as const, grade, kind: 'student' as const, consent: consent as never });
  await link.replaceMirror('roster', [row(P_OK, 'Ok', 'ok'), row(P_DNC, 'Dee', 'all'), row(P_WAIT, 'Wai', 'unknown'), row(P_FAR, 'Far', 'ok', 12),
    row(P_OFF, 'Off', 'ok'), row(P_LOOSE, 'Loose', 'ok')], { takenAt: '2026-12-01T00:00:00.000Z', consoleId: CONSOLE });
  await link.setMatches([['sOK', P_OK], ['sDNC', P_DNC], ['sWAIT', P_WAIT], ['sFAR', P_FAR], ['sOFF', P_OFF]].map(([studentId, personId]) => ({ personId: personId!, studentId: studentId!, match: 'manual' as const })));
  await link.replaceMirror('roster', [row(P_OK, 'Ok', 'ok'), row(P_DNC, 'Dee', 'all'), row(P_WAIT, 'Wai', 'unknown'), row(P_FAR, 'Far', 'ok', 12),
    row(P_LOOSE, 'Loose', 'ok')], { takenAt: '2026-12-01T01:00:00.000Z', consoleId: CONSOLE }); // P_OFF now inactive
  // sWAIT waits: a New People step-0 row inside its consent week (makeDnc reads the real clock, so the due date is today)
  await settings.updateSettings({ ministryConfig: mergeMinistryConfig((await settings.getSettings()).ministryConfig, { elvanto: { peopleFlowPrefix: 'NP' } } as never) });
  const flows = async () => [{ rowId: 'r1', flowId: 'f1', flowName: 'NP 2026', stepId: 's0', stepName: '0 New', stepOrder: 0, personId: P_WAIT, name: 'Wai',
    due: new Date(Date.now() + 10 * 3_600_000).toISOString().slice(0, 10) /* Brisbane date (UTC+10, no DST): the UTC date is yesterday before 10 am */, assignedTo: '', grade: 9, gender: 'female' as const, mobile: null, mobileIsParent: false }];
  const dnc = makeDnc({ link: { roster: () => link.roster(), flows }, students, settings });
  const svc = makeLinkService({ link, settings, students, leaders, users, serviceSessions: sessions, serviceAttendance: attendance,
    limiter: { isBlocked: () => false }, now, dnc, connections: conns });
  if (!o.noConsole) await link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true,
    pollSeconds: 60, capabilities: o.caps ?? CAPS, linkRev: o.rev ?? 29 }, max: 0, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
  const sync = makeSyncService({ link, settings, students, users, now });
  const people = makeStudentService(students, settings, conns, undefined, dnc, { link, sessions, serviceAttendance: attendance,
    weeks: { findAll: async () => [] }, lifegroupAttendance: { findAll: async () => [] } } as never);
  // a sync with its own dnc (no 60 s cache from the accept), as after the minute the real cache holds
  const freshSync = () => makeSyncService({ link, settings, students, users, now, dnc: makeDnc({ link: { roster: () => link.roster(), flows }, students, settings }) });
  return { link, svc, sync, settings, students, stu: people, clk, row, freshSync };
}
let idn = 100;
const item = (personId: string, note: string | null = '0400 000 011', field = 'mobile') =>
  ({ kind: 'action', id: u(++idn), type: 'phoneEdit', payload: { personId, field }, note, leaderId: null });
type H = Awaited<ReturnType<typeof setup>>;
const one = async (h: H, it: unknown, who: Actor = actor('admin')) =>
  (await h.svc.batch(who, { device: { id: 'dev-1', label: 'iPhone' }, sentAt: NOW.toISOString(), items: [it] })).results[0]! as any;

describe('auMobile', () => {
  it('accepts the Australian mobile shapes and returns 04 + 8 digits', () => {
    for (const raw of ['0400000011', '400000011', '+61400000011', '61400000011', '0400 000-011']) expect(auMobile(raw), raw).toBe('0400000011');
  });
  it('rejects a landline, a short number, empty and letters', () => {
    for (const raw of ['0200000011', '04000000', '', '04000000ab', 'call me']) expect(auMobile(raw), raw).toBeNull();
  });
});

describe('phoneEdit accept (design 5.3)', () => {
  it('admin: accepted, the row holds personId, no leader, the normalised note', async () => {
    const h = await setup();
    const r = await one(h, item(P_OK, '+61 400 000 011'));
    expect(r.outcome).toBe('saved');
    const row = (await h.link.getAction(r.id))!;
    expect(row).toMatchObject({ type: 'phoneEdit', personId: P_OK, leaderId: null, studentId: 'sOK', dedupeKey: `phoneEdit:${P_OK}:mobile` });
    expect(h.link._peekNote(r.id)).toBe('0400000011');
  });
  it('check 1: a bad number is refused in words', async () => {
    const h = await setup();
    for (const n of ['0200000011', null]) expect(await one(h, item(P_OK, n))).toMatchObject({ outcome: 'refused', code: 'BAD_REQUEST', message: 'Enter an Australian mobile number.' });
  });
  it('check 2: a console on rev 28, or with the capability off, is LinkUnavailable', async () => {
    expect(await one(await setup({ rev: 28 }), item(P_OK))).toMatchObject({ outcome: 'refused', code: 'LINK_UNAVAILABLE' });
    expect(await one(await setup({ caps: { ...CAPS, phoneEdit: 'off' } }), item(P_OK))).toMatchObject({ outcome: 'refused', code: 'LINK_UNAVAILABLE' });
    expect(await one(await setup({ noConsole: true }), item(P_OK))).toMatchObject({ outcome: 'refused', code: 'LINK_UNAVAILABLE' });
  });
  it('check 3: an inactive or unmatched roster row, or no such person, is Forbidden', async () => {
    const h = await setup();
    for (const p of [P_OFF, P_LOOSE, u(99)]) expect(await one(h, item(p)), p).toMatchObject({ outcome: 'refused', code: 'FORBIDDEN' });
  });
  it('check 4: the phone gate; a junior leader edits a connected ok student only; admin edits a dnc one', async () => {
    const h = await setup();
    const L = actor('leader');
    expect((await one(h, item(P_OK), L)).outcome).toBe('saved');
    for (const p of [P_DNC, P_WAIT, P_FAR]) expect(await one(h, item(p), L), p).toMatchObject({ outcome: 'refused', code: 'FORBIDDEN' });
    expect((await one(h, item(P_DNC))).outcome).toBe('saved');
    expect(await one(h, item(P_FAR), actor('quad'))).toMatchObject({ outcome: 'refused', code: 'FORBIDDEN' }); // outside its grades
  });
  it('a second pending edit of the same person and field cancels the first; the other field is its own', async () => {
    const h = await setup();
    const a = await one(h, item(P_OK, '0400000011'));
    const p = await one(h, item(P_OK, '0400000012', 'parentPhone'));
    const b = await one(h, item(P_OK, '0400000013'));
    expect((await h.link.getAction(a.id))!.status).toBe('cancelled');
    expect((await h.link.getAction(b.id))!.status).toBe('pending');
    expect((await h.link.getAction(p.id))!.status).toBe('pending');
  });
  it('a junior leader with no link module usable: the batch is accepted and GET /link/actions returns their own row', async () => {
    const h = await setup({ modules: { checkin: 'off', lifegroupReport: 'off', flows: 'off' } });
    const L = actor('leader');
    const r = await one(h, item(P_OK), L);
    expect(r.outcome).toBe('saved');
    expect((await h.svc.listActions(L, { type: 'phoneEdit' })).map((x: any) => x.id)).toEqual([r.id]);
    await expect(h.svc.listActions(L, { type: 'checkIn' })).rejects.toMatchObject({ code: 'MODULE_DISABLED' });
    // a mixed batch still needs a link module
    await expect(h.svc.batch(L, { device: { id: 'd', label: 'x' }, sentAt: NOW.toISOString(), items: [item(P_OK), { ...item(P_OK), type: 'checkIn' }] }))
      .rejects.toMatchObject({ code: 'MODULE_DISABLED' });
  });
  it('with liveLink off the batch is refused', async () => {
    const h = await setup({ modules: { liveLink: false } });
    await expect(h.svc.batch(actor('admin'), { device: { id: 'd', label: 'x' }, sentAt: NOW.toISOString(), items: [item(P_OK)] })).rejects.toMatchObject({ code: 'MODULE_DISABLED' });
  });
});

describe('phoneEdit store, wipe, unclear (design 5.3, T20a)', () => {
  const KEY = (id: string) => `setField:ys:${id}`;
  async function sent(h: H, field = 'mobile', note = '0400000011', personId = P_OK) {
    const r = await one(h, item(personId, note, field));
    const claimed = await h.link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true,
      pollSeconds: 60, capabilities: CAPS, linkRev: 29 }, max: 20, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
    expect(claimed.find((x) => x.row.id === r.id)?.row.note).toBe(note); // decrypted only inside claim()
    return r.id as string;
  }
  const res = (h: H, results: unknown[]) => h.sync.result({ contractVersion: 1, consoleId: CONSOLE, results });

  it('sent stores the number on the student and the note is gone; already does the same', async () => {
    const h = await setup();
    const a = await sent(h);
    await res(h, [{ id: a, outcome: 'sent', sentLogKey: KEY(a) }]);
    expect((await h.students.findById('sOK'))!.mobile).toBe('0400000011');
    expect(h.link._peekNote(a)).toBeNull();
    const b = await sent(h, 'parentPhone', '0400000012');
    await res(h, [{ id: b, outcome: 'already' }]);
    expect((await h.students.findById('sOK'))!.parentPhone).toBe('0400000012');
    expect(h.link._peekNote(b)).toBeNull();
  });
  it('refused and unclear do not store, and the note is gone; retry keeps it', async () => {
    const h = await setup();
    const a = await sent(h, 'mobile', '0400000013');
    await res(h, [{ id: a, outcome: 'refused', reason: 'unknown' }]);
    const b = await sent(h, 'parentPhone', '0400000014');
    await res(h, [{ id: b, outcome: 'unclear', sentLogKey: KEY(b) }]);
    expect(await h.students.findById('sOK')).toMatchObject({ mobile: '0400000001', parentPhone: '0400000002' });
    expect([h.link._peekNote(a), h.link._peekNote(b)]).toEqual([null, null]);
    const c = await sent(h, 'mobile', '0400000015');
    await res(h, [{ id: c, outcome: 'retry', retrySeconds: 60, reason: 'console-busy' }]);
    expect(h.link._peekNote(c)).toBe('0400000015');
    expect((await h.students.findById('sOK'))!.mobile).toBe('0400000001');
  });
  it('a sent edit whose roster row is no longer matched stores nothing, silently', async () => {
    const h = await setup();
    const a = await sent(h);
    await h.link.setMatches([{ personId: P_OK, studentId: null, match: 'none' }]);
    await res(h, [{ id: a, outcome: 'sent', sentLogKey: KEY(a) }]);
    expect((await h.students.findById('sOK'))!.mobile).toBe('0400000001');
    expect(h.link._peekNote(a)).toBeNull();
  });
  it('takeNote is one-shot', async () => {
    const h = await setup();
    const r = await one(h, item(P_OK, '0400000016'));
    expect(await h.link.takeNote(r.id)).toBe('0400000016');
    expect(await h.link.takeNote(r.id)).toBeNull();
  });
  it('housekeeping alone wipes a Saved, a refused and an unclear phoneEdit note (takeNote stubbed out)', async () => {
    const h = await setup();
    h.link.takeNote = async () => null;
    const a = await sent(h, 'mobile', '0400000017');
    const b = await sent(h, 'parentPhone', '0400000018');
    const c = await sent(h, 'mobile', '0400000019', P_DNC);
    await res(h, [{ id: a, outcome: 'sent', sentLogKey: KEY(a) }, { id: b, outcome: 'refused', reason: 'unknown' },
      { id: c, outcome: 'unclear', sentLogKey: KEY(c) }]);
    expect(h.link._peekNote(a)).toBe('0400000017');
    await h.link.housekeep();
    expect([h.link._peekNote(a), h.link._peekNote(b), h.link._peekNote(c)]).toEqual([null, null, null]);
    expect(await h.link.getAction(c)).toBeTruthy(); // the unclear row waits for its resolve
  });
  it('an unclear phoneEdit: the admin card names the student (F-10); Landed queues an unclearMark with push null', async () => {
    const h = await setup();
    const a = await sent(h);
    await res(h, [{ id: a, outcome: 'unclear', sentLogKey: KEY(a) }]);
    const card = (await h.svc.listActions(actor('admin'), { status: 'unclear' })).find((x: any) => x.id === a) as any;
    expect(card.name).toBe('Ok Sample');
    const caps = { ...CAPS, unclearMark: 'live' } as Capabilities;
    await h.link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true,
      pollSeconds: 60, capabilities: caps, linkRev: 29 }, max: 0, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
    expect(await h.svc.resolveUnclear(actor('admin'), a, { landed: true })).toMatchObject({ ok: true, status: 'sent', marked: true });
    const [mark] = await h.link.listActions({ types: ['unclearMark'] });
    expect(mark!.payload).toEqual({ ref: a, landed: true, sentLogKey: KEY(a), push: null });
    expect((await h.students.findById('sOK'))!.mobile).toBe('0400000001'); // the number arrives with the next import (OP-5)
  });
  it('L2 fix X2-3: a new edit after an unclear one is saved; the old row is settled not-landed and the console is told', async () => {
    const h = await setup();
    const a = await sent(h);
    await res(h, [{ id: a, outcome: 'unclear', sentLogKey: KEY(a) }]);
    await h.link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true,
      pollSeconds: 60, capabilities: { ...CAPS, unclearMark: 'live' } as Capabilities, linkRev: 29 }, max: 0, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
    expect((await one(h, item(P_OK, '0400000020'))).outcome).toBe('saved');
    expect(await h.link.getAction(a)).toMatchObject({ status: 'refused', reason: 'not-landed' });
    const [mark] = await h.link.listActions({ types: ['unclearMark'] });
    expect(mark!.payload).toMatchObject({ ref: a, landed: false, sentLogKey: KEY(a) });
  });
  it('no link log row holds the number; the unclear Error log line is in words', async () => {
    const h = await setup();
    const a = await sent(h);
    await res(h, [{ id: a, outcome: 'sent', sentLogKey: KEY(a) }]);
    expect(JSON.stringify(await h.link.listLog({ from: '2000-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z', limit: 500 }))).not.toContain('0400000011');
    expect(textFor('link', 'unclear', 'phoneEdit', null, 2).line1).toBe('2 phone saves may not have reached Elvanto');
    expect(textFor('link', 'unclear', 'phoneEdit', null, 1).line1).toBe('1 phone save may not have reached Elvanto');
  });
});

describe('L2 fix N2: DNC re-checked when the console leases the edit', () => {
  it('a student who turned DNC after the tap: the edit is refused locked at the claim, never handed out, the note wiped', async () => {
    const h = await setup();
    const r = await one(h, item(P_OK, '0400000021'), actor('leader'));
    expect(r.outcome).toBe('saved');
    h.clk.t = new Date(NOW.getTime() + 60_000);
    await h.link.replaceMirror('roster', [h.row(P_OK, 'Ok', 'all'), h.row(P_DNC, 'Dee', 'all'), h.row(P_WAIT, 'Wai', 'unknown'), h.row(P_FAR, 'Far', 'ok', 12),
      h.row(P_LOOSE, 'Loose', 'ok')], { takenAt: '2026-12-01T02:00:00.000Z', consoleId: CONSOLE });
    const claim = await h.freshSync().claim({ ...fixture('claim-request-rev29.json'), consoleId: CONSOLE });
    expect(claim.rows.map((x: any) => x.id)).not.toContain(r.id);
    expect(await h.link.getAction(r.id)).toMatchObject({ status: 'refused', reason: 'locked' });
    expect(h.link._peekNote(r.id)).toBeNull();
  });
  it('an admin edit of a student already DNC at the tap is still handed out', async () => {
    const h = await setup();
    h.clk.t = new Date(NOW.getTime() + 60_000);
    const r = await one(h, item(P_DNC, '0400000022'));
    const claim = await h.freshSync().claim({ ...fixture('claim-request-rev29.json'), consoleId: CONSOLE });
    expect(claim.rows.map((x: any) => x.id)).toContain(r.id);
  });
});

describe('phoneEdit read side on StudentDetail (T20b, F-03)', () => {
  it('allowed per the gate; elvantoId set exactly when allowed', async () => {
    const h = await setup();
    const L = actor('leader'), A = actor('admin');
    expect((await h.stu.get(L, 'sOK')).phoneEdit).toEqual({ allowed: true, elvantoId: P_OK, open: {} });
    for (const id of ['sDNC', 'sWAIT']) expect((await h.stu.get(L, id)).phoneEdit, id).toEqual({ allowed: false, elvantoId: null, open: {} });
    expect((await h.stu.get(A, 'sDNC')).phoneEdit).toMatchObject({ allowed: true, elvantoId: P_DNC });
    for (const id of ['sLOOSE', 'sOFF']) expect((await h.stu.get(A, id)).phoneEdit, id).toMatchObject({ allowed: false, elvantoId: null }); // unmatched / inactive
    const old = await setup({ rev: 28 });
    expect((await old.stu.get(A, 'sOK')).phoneEdit).toMatchObject({ allowed: false, elvantoId: null });
  });
  it('open: the latest per field while pending, and a refused one inside 24 h; never the number', async () => {
    const h = await setup();
    const a = await one(h, item(P_OK, '0400000031'));
    const b = await one(h, item(P_OK, '0400000032', 'parentPhone'));
    await h.link.claim({ console: { consoleId: CONSOLE, label: 'Desk', contractVersion: 1, consoleVersion: 't', inWindow: true,
      pollSeconds: 60, capabilities: CAPS, linkRev: 29 }, max: 20, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 });
    await h.sync.result({ contractVersion: 1, consoleId: CONSOLE, results: [{ id: b.id, outcome: 'refused', reason: 'unknown' }] });
    const pe = (await h.stu.get(actor('admin'), 'sOK')).phoneEdit;
    expect(pe.open).toEqual({ mobile: { id: a.id, status: 'claimed' }, parentPhone: { id: b.id, status: 'refused' } });
    expect(JSON.stringify(pe)).not.toMatch(/040000003/);
    await h.sync.result({ contractVersion: 1, consoleId: CONSOLE, results: [{ id: a.id, outcome: 'sent', sentLogKey: `setField:ys:${a.id}` }] });
    expect((await h.stu.get(actor('admin'), 'sOK')).phoneEdit.open.mobile).toBeUndefined(); // Saved: the profile shows the number
  });
});
