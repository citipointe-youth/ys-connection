// B3 (11 Dec 2026): parent texts are held 21:30 to 07:00 site time at the claim: left queued, leased from 07:00, never dropped.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSyncService } from '../services/sync.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { InMemorySettingsRepository, InMemoryStudentRepository, InMemoryUserRepository } from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { dedupeKey } from '../services/link-rules';

const CLAIM = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'elvanto-link', 'claim-request.json'), 'utf8'));
const CAPS = { ...CLAIM.capabilities, intakeSave: 'live', intakeText: 'live' };
const ROW = '5b000000-0000-4000-8000-000000000001', DATE = '2026-12-11';
const BRISBANE = (hhmm: string, ymd = DATE) => new Date(`${ymd}T${hhmm}:00+10:00`);

type IRow = { date?: string; key: string; title?: string; personId?: string | null; family?: string | null; parentId?: string | null };
async function setup(start: Date, o: { intakeRows?: () => Promise<never[]> } = {}) {
  const clock = { now: start };
  const link = new InMemoryLinkRepository({ now: () => clock.now });
  const settings = new InMemorySettingsRepository(), students = new InMemoryStudentRepository(), users = new InMemoryUserRepository();
  for (const r of [settings, students, users]) await r.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, intakeAdmin: 'on' } } } as never);
  const plan: IRow[] = [{ key: ROW, title: 'Sample, Codeman', personId: 'kid', family: 'fam' }];
  const sync = makeSyncService({ link, settings, students, users, now: () => clock.now, errorLog: { record: vi.fn(async () => {}) },
    intakeRows: o.intakeRows ?? (async () => plan.map((r) => ({ date: DATE, personId: null, family: null, parentId: null, title: 'Dummyton, Dummyton', ...r })) as never[]) });
  const queue = async (type: 'intakeSave' | 'intakeText') => {
    const payload = type === 'intakeSave' ? { date: DATE, row: ROW, confirmed: ['a'], one: false } : { date: DATE, row: ROW, key: 'complete:parent:1' };
    return (await link.insertAction({ id: crypto.randomUUID(), type, payload, note: null, dedupeKey: dedupeKey(type, payload), serviceDate: DATE,
      studentId: null, personId: null, createdBy: 'u', leaderId: null, leaderName: null } as never)).id;
  };
  const claim = async (o: Record<string, unknown> = {}) => (await sync.claim({ ...CLAIM, linkRev: 28, capabilities: CAPS, max: 6, ...o })).rows.map((r: any) => r.type as string);
  const roster = (rows: [personId: string, first: string, consent: string][]) => sync.push('roster', { contractVersion: 1, consoleId: CLAIM.consoleId, takenAt: clock.now.toISOString(),
    rows: rows.map(([personId, firstName, consent]) => ({ personId, firstName, lastName: 'Sample', gender: null, grade: 8, kind: 'student', consent })) });
  return { clock, link, sync, queue, claim, plan, roster };
}

describe('B3: claim holds intakeText in quiet hours', () => {
  it('21:40: the save is leased, the text is not; the capabilities row still says live and a new text is accepted into the queue', async () => {
    const h = await setup(BRISBANE('21:40'));
    const s = await h.queue('intakeSave'), t = await h.queue('intakeText');
    expect(await h.claim()).toEqual(['intakeSave']);
    expect((await h.link.getAction(t))!.status).toBe('pending');
    expect((await h.link.getAction(s))!.status).toBe('claimed');
    expect((await h.link.listConsoles())[0]!.capabilities.intakeText).toBe('live'); // not turned off: a night-time tap queues
    h.clock.now = BRISBANE('21:45');
    const t2 = await h.link.insertAction({ id: crypto.randomUUID(), type: 'intakeText', payload: { date: DATE, row: 'x', key: 'complete:parent:2' }, note: null,
      dedupeKey: 'it:late', serviceDate: DATE, studentId: null, personId: null, createdBy: 'u', leaderId: null, leaderName: null } as never);
    expect((await h.link.getAction(t2.id))!.status).toBe('pending');
  });
  it('06:59 still held; 07:00 leases it (never dropped)', async () => {
    const h = await setup(BRISBANE('23:00', '2026-12-10'));
    const t = await h.queue('intakeText');
    expect(await h.claim()).toEqual([]);
    h.clock.now = BRISBANE('06:59');
    expect(await h.claim()).toEqual([]);
    expect((await h.link.getAction(t))!.status).toBe('pending');
    h.clock.now = BRISBANE('07:00');
    expect(await h.claim()).toEqual(['intakeText']);
  });
  it('an own claimed text is not re-handed during the hold, and is after it', async () => {
    const h = await setup(BRISBANE('21:00'));
    await h.queue('intakeText');
    expect(await h.claim()).toEqual(['intakeText']);
    h.clock.now = BRISBANE('22:00');
    expect(await h.claim()).toEqual([]);
    h.clock.now = BRISBANE('07:30', '2026-12-12');
    expect(await h.claim()).toEqual(['intakeText']);
  });
});

describe('25 Dec 2026: a waiting parent text is checked against do not contact again before it is leased', () => {
  const KID = '9e000000-0000-4000-8000-000000000001', SIB = '9e000000-0000-4000-8000-000000000002';
  it('rev 36: a Matching refresh that brings the flag cancels the waiting text at once, not at the next claim', async () => {
    const h = await setup(BRISBANE('21:40', '2026-12-10'));
    h.plan[0]!.personId = KID;
    await h.roster([[KID, 'Codeman', 'ok']]);
    const t = await h.queue('intakeText'), id = crypto.randomUUID();
    await h.link.insertAction({ id, type: 'rosterRefresh', payload: { ref: id, personIds: [KID] }, note: null, dedupeKey: 'rr:' + id, serviceDate: DATE,
      studentId: null, personId: null, createdBy: 'u', leaderId: null, leaderName: null } as never);
    expect(await h.claim({ linkRev: 36, capabilities: { ...CAPS, rosterRefresh: 'live' } })).toEqual(['rosterRefresh']);
    expect(await h.sync.push('rosterRows', { contractVersion: 1, consoleId: CLAIM.consoleId, takenAt: h.clock.now.toISOString(), requestId: id, gone: [],
      rows: [{ personId: KID, firstName: 'Codeman', lastName: 'Sample', gender: null, grade: 8, kind: 'student', consent: 'all' }] })).toMatchObject({ applied: true });
    expect((await h.link.getAction(t))!.status).toBe('cancelled');
  });
  it('queued 21:40, the student turns do not contact at 23:00: cancelled at that push, nothing leased at 07:00', async () => {
    const h = await setup(BRISBANE('21:40', '2026-12-10'));
    h.plan[0]!.personId = KID;
    const t = await h.queue('intakeText');
    await h.roster([[KID, 'Codeman', 'ok']]);
    expect((await h.link.getAction(t))!.status).toBe('pending');
    h.clock.now = BRISBANE('23:00', '2026-12-10');
    await h.roster([[KID, 'Codeman', 'contact']]);
    expect(await h.link.getAction(t)).toMatchObject({ status: 'cancelled', detail: 'cancelled-by:dnc' });
    h.clock.now = BRISBANE('07:00');
    expect(await h.claim()).toEqual([]);
  });
  it('a brother or sister with the same parent turns do not contact (only the claim can notice): cancelled, the save still goes', async () => {
    const h = await setup(BRISBANE('19:00'));
    Object.assign(h.plan[0]!, { personId: KID, parentId: 'par' });
    h.plan.push({ date: '2026-12-04', key: 'old', title: 'Sample, Dummyton', personId: SIB, parentId: 'par' });
    const t = await h.queue('intakeText'); await h.queue('intakeSave');
    await h.link.replaceMirror('roster', [{ personId: SIB, firstName: 'Dummyton', lastName: 'Sample', gender: null, grade: 8, kind: 'student', consent: 'all' }] as never, { takenAt: h.clock.now.toISOString(), consoleId: CLAIM.consoleId });
    expect(await h.claim()).toEqual(['intakeSave']);
    expect(await h.link.getAction(t)).toMatchObject({ status: 'cancelled', detail: 'cancelled-by:dnc' });
  });
  it('another family being do not contact changes nothing', async () => {
    const h = await setup(BRISBANE('19:00'));
    await h.queue('intakeText');
    await h.roster([[SIB, 'Dummyton', 'contact']]);
    expect(await h.claim()).toEqual(['intakeText']);
  });
  it('fail closed: the check cannot be read, so the text waits for the next claim; the save is still leased', async () => {
    let down = true;
    const h = await setup(BRISBANE('19:00'), { intakeRows: async () => { if (down) throw new Error('pool'); return [{ date: DATE, key: ROW, title: 'Sample, Codeman', personId: null, family: null }] as never[]; } });
    const t = await h.queue('intakeText'); await h.queue('intakeSave');
    expect(await h.claim()).toEqual(['intakeSave']);
    expect((await h.link.getAction(t))!.status).toBe('pending');
    down = false;
    expect(await h.claim()).toContain('intakeText');
  });
  it('a waiting text whose row left the plan cannot be checked: cancelled, never leased', async () => {
    const h = await setup(BRISBANE('19:00'));
    h.plan.length = 0;
    const t = await h.queue('intakeText');
    expect(await h.claim()).toEqual([]);
    expect(await h.link.getAction(t)).toMatchObject({ status: 'cancelled', detail: 'cancelled-by:not-in-plan' });
  });
  it('a text queued at 21:40 is leased at 07:00 once; another console gets nothing after 2 min, and an hour after the lease ran out the row is unclear, not leased', async () => {
    const h = await setup(BRISBANE('21:40', '2026-12-10')), other = { consoleId: '8f5a1c2e-0000-4000-8000-0000000000ff' };
    const t = await h.queue('intakeText');
    h.clock.now = BRISBANE('07:00');
    expect(await h.claim()).toEqual(['intakeText']);
    h.clock.now = BRISBANE('07:02');
    expect(await h.claim(other)).toEqual([]);
    h.clock.now = BRISBANE('08:05');
    expect(await h.claim(other)).toEqual([]);
    expect((await h.link.getAction(t))!.status).toBe('unclear');
    expect(await h.claim(other)).toEqual([]);
  });
});
