// End of night (Dec 2026): the Friday list, the pick, its carry-over to the flow row, and the second-service rule. Fictional names only.
import { describe, it, expect, vi } from 'vitest';
import { InMemoryConnectionRepository, InMemoryLeaderRepository, InMemoryNoticeRepository, InMemoryServiceAttendanceRepository,
  InMemoryServiceSessionRepository, InMemorySettingsRepository, InMemoryStudentRepository, InMemoryUserRepository } from '../repositories/in-memory/in-memory.repositories';
import { InMemoryNewPersonRepository } from '../repositories/in-memory/new-person.repository';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { MINISTRY_CONFIG_DEFAULTS, MinistryConfigSchema } from '../core/ministry-config';
import { makeNewPersonService } from '../services/new-person.service';
import { listDay } from '../services/new-person-rules';
import { makeDnc } from '../services/dnc';
import { RateLimiter } from '../utils/rate-limiter';
import type { Actor } from '../core/entities/user';
import type { Leader } from '../core/entities/leader';

const BNE = (ymd: string, hhmm: string) => new Date(`${ymd}T${hhmm}:00+10:00`);
const FRI = '2026-12-04', SAT = '2026-12-05', NEXT = '2026-12-11';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = id(1), B = id(2), P = id(101), S = id(201), FLOW = id(301), STEP0 = id(400), STEP1 = id(401);
const PREFIX = 'Testville - Youth - New People', FLOWNAME = `${PREFIX} 2026`;
const act = (o: Partial<Actor>): Actor => ({ id: 'u', role: 'quad', displayName: 'Q', grade: null, quad: null, ...o }) as Actor;
const QG = act({ id: 'u-qg', quad: 'g79' }), QB = act({ id: 'u-qb', quad: 'b79' }), OALL = act({ id: 'u-o', role: 'oversight' });
const ADMIN = act({ id: 'u-a', role: 'admin' }), DOOR = act({ id: 'u-d', role: 'checkin' as never }), JR = act({ id: 'u-j', role: 'leader', leaderId: 'L1' } as never);
const leader = (lid: string, o: Partial<Leader> = {}) => ({ id: lid, fullName: `Sam ${lid}`, gender: 'female', grades: [7, 8, 9], active: true,
  createdByGrade: null, smsTemplate: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...o }) as Leader;
const sent = (o: Record<string, unknown> = {}) => ({ id: A, firstName: 'Avery', lastName: 'Sample', grade: 8, gender: 'f' as const, by: QG.id, ...o });

async function setup(mode: 'night' | 'claims' = 'night') {
  const settings = new InMemorySettingsRepository();
  await settings.init();
  await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, elvanto: { ...MINISTRY_CONFIG_DEFAULTS.elvanto, peopleFlowPrefix: PREFIX },
    modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, newYouthForms: 'on', newPersonEarly: 'on', notices: 'on', newPersonFollowUp: mode } } } as any);
  const repo = new InMemoryNewPersonRepository(), notices = new InMemoryNoticeRepository(), leaders = new InMemoryLeaderRepository();
  for (const l of [leader('L1'), leader('L2'), leader('LB', { gender: 'male' }), leader('LS', { grades: [11, 12] })]) await leaders.save(l);
  const connections = new InMemoryConnectionRepository(), students = new InMemoryStudentRepository(), link = new InMemoryLinkRepository();
  const sessions = new InMemoryServiceSessionRepository(), attendance = new InMemoryServiceAttendanceRepository(sessions);
  const alerts = { run: vi.fn(async () => ({})) }, errorLog = { record: vi.fn(async () => {}) };
  let t = BNE(FRI, '19:00');
  const dnc = { ...makeDnc({ link, students, settings }), ids: async () => new Set<string>(dncStudents), roster: () => link.roster() };
  const dncStudents: string[] = [];
  const svc = makeNewPersonService({ repo, settings, leaders, connections, notices, alerts, errorLog, students, link, users: new InMemoryUserRepository(),
    dnc: dnc as never, serviceSessions: sessions, serviceAttendance: attendance, limiter: new RateLimiter(60, 3_600_000), now: () => t });
  let tick = 0;
  const meta = () => ({ takenAt: new Date(t.getTime() + ++tick).toISOString(), consoleId: 'c' }); // each push newer than the last
  const at = (ymd: string, hhmm: string) => { t = BNE(ymd, hhmm); };
  const rows = async (a: Actor = QG) => (await svc.summary(a)).night?.rows ?? [];
  const pick = (leaderId: string | null, rid = A, a: Actor = QG) => svc.assign(a, rid, { leaderId });
  const live = async (rid = A) => (await repo.leadersOf([rid])).filter((r) => r.letGoAt === null).map((r) => r.leaderId);
  const roster = (o: Record<string, unknown> = {}) => link.replaceMirror('roster', [{ personId: P, firstName: 'Avery', lastName: 'Sample', grade: 8, gender: 'female',
    mobile: null, active: true, kind: 'student', consent: 'ok', ...o }], meta());
  const flow = (stepId: string | null, o: Record<string, unknown> = {}) => link.replaceMirror('flows', stepId ? [{ rowId: id(501), flowId: FLOW, flowName: FLOWNAME, stepId,
    stepName: stepId === STEP0 ? 'Step 0 - Parent consent' : 'Step 1 - Text them', stepOrder: stepId === STEP0 ? 1 : 2, personId: P, name: 'Sample, Avery', due: FRI,
    assignedTo: null, grade: 8, gender: 'female', mobile: null, mobileIsParent: false, consent: 'ok', ...o }] : [], meta());
  const student = async (createdAt = BNE(SAT, '10:00')) => {
    await students.save({ id: S, firstName: 'Avery', lastName: 'Sample', gender: 'female', grade: 8, quad: 'g79', svcAttended: 0, grpAttended: 0, prevSvcAttended: 0,
      prevGrpAttended: 0, createdAt: createdAt.toISOString(), updatedAt: createdAt.toISOString() } as never);
    await link.setMatches([{ personId: P, studentId: S, match: 'manual' }]);
  };
  const attend = async (ymd: string, attended = true) => {
    await sessions.saveMany([{ id: 's' + ymd, sessionDate: ymd, isValid: true, isRegular: true } as never]);
    await attendance.saveMany([{ id: 'a' + ymd, sessionId: 's' + ymd, studentId: S, attended } as never]);
  };
  const assignee = async () => (await link.flowAssignments()).map((x) => x.leaderId);
  return { svc, repo, notices, alerts, errorLog, connections, students, link, settings, dncStudents, at, rows, pick, live, roster, flow, student, attend, assignee };
}

describe('setting', () => {
  it('a stored config without the key starts on End of night', () => {
    expect(MinistryConfigSchema.parse({}).modules.newPersonFollowUp).toBe('night');
    expect(MinistryConfigSchema.parse({ modules: { newPersonFollowUp: 'claims' } }).modules.newPersonFollowUp).toBe('claims');
  });
});

describe('listDay', () => {
  const d = (ymd: string, hm: string) => listDay(BNE(ymd, hm), 'Australia/Brisbane', 5);
  it('turns over at 20:00 on the service day, not at midnight', () => {
    expect(d(FRI, '19:59')).toBe('2026-11-27');
    expect(d(FRI, '20:00')).toBe(FRI);
    expect(d(SAT, '00:30')).toBe(FRI);
    expect(d(NEXT, '19:59')).toBe(FRI);
    expect(d(NEXT, '20:00')).toBe(NEXT);
  });
});

describe('the list', () => {
  it('opens at 20:00 with the full name; 19:59 has nobody', async () => {
    const s = await setup();
    await s.svc.onSent(sent());
    s.at(FRI, '19:59');
    expect((await s.svc.summary(QG)).night).toEqual({ tonight: false, rows: [] });
    s.at(FRI, '20:00');
    expect((await s.svc.summary(QG)).night).toEqual({ tonight: true, rows: [{ id: A, name: 'Avery Sample', grade: 8, gender: 'female', quads: ['g79'], leaderId: null }] });
  });
  it('sorts by name, people with no name last; an unfinished form gives no reason', async () => {
    const s = await setup();
    await s.svc.onSent(sent({ firstName: 'Zoe' }));
    await s.svc.onSent(sent({ id: B, firstName: 'Bea', lastName: 'Codeman' }));
    await s.svc.early(QG, { requestId: id(3), firstName: 'Abby', grade: 7, gender: 'f' });
    s.at(FRI, '20:05');
    const r = await s.rows();
    expect(r.map((x) => x.name)).toEqual(['Bea Codeman', 'Zoe Sample', '']);
    expect(Object.keys(r[2]!).sort()).toEqual(['gender', 'grade', 'id', 'leaderId', 'name', 'quads']);
  });
  it('somebody who arrives after 20:00 joins the list the same night', async () => {
    const s = await setup();
    s.at(FRI, '20:40');
    await s.svc.onSent(sent());
    expect(await s.rows()).toHaveLength(1);
  });
  it('unassigned stays until next Friday 19:59; picked stays for the night only', async () => {
    const s = await setup();
    await s.svc.onSent(sent());
    await s.svc.onSent(sent({ id: B, firstName: 'Bea' }));
    s.at(FRI, '20:05');
    await s.pick('L1');
    expect((await s.rows()).map((r) => r.leaderId)).toEqual(['L1', null]);
    s.at(FRI, '23:59');
    expect(await s.rows()).toHaveLength(2);
    s.at(SAT, '00:01');
    expect(await s.rows()).toMatchObject([{ id: B }]);
    s.at(NEXT, '19:59');
    expect((await s.svc.summary(QG)).night).toMatchObject({ tonight: false, rows: [{ id: B }] });
    s.at(NEXT, '20:00');
    expect((await s.svc.summary(QG)).night).toEqual({ tonight: true, rows: [] });
  });
  it('quad scope: the other quad sees nobody and cannot pick; all-quad logins see everyone; the door and a junior leader get no list', async () => {
    const s = await setup();
    await s.svc.onSent(sent());
    s.at(FRI, '20:05');
    expect(await s.rows(QB)).toEqual([]);
    await expect(s.pick('LB', A, QB)).rejects.toMatchObject({ statusCode: 404 });
    for (const a of [OALL, ADMIN]) expect(await s.rows(a)).toHaveLength(1);
    for (const a of [DOOR, JR]) expect((await s.svc.summary(a)).night).toBeUndefined();
    await expect(s.pick('L1', A, DOOR)).rejects.toBeTruthy();
  });
  it('a do-not-contact namesake or student has no name and no reason', async () => {
    const s = await setup();
    await s.svc.onSent(sent());
    await s.roster({ active: false, consent: 'all' });
    s.at(FRI, '20:05');
    expect((await s.rows())[0]).toEqual({ id: A, name: '', grade: 8, gender: 'female', quads: ['g79'], leaderId: null });
    const t = await setup();
    await t.svc.onSent(sent());
    await t.repo.patch(A, { studentId: S });
    await t.student();
    t.dncStudents.push(S);
    t.at(FRI, '20:05');
    expect((await t.rows())[0]!.name).toBe('');
  });
  it('Leader claims: no list at all', async () => {
    const s = await setup('claims');
    await s.svc.onSent(sent());
    s.at(FRI, '20:05');
    expect((await s.svc.summary(QG)).night).toBeUndefined();
    await expect(s.pick('L1')).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe('the pick', () => {
  it('saves quietly: no feed row, no push, and the last pick is the only live one (A, B, A, nobody)', async () => {
    const s = await setup();
    await s.svc.onSent(sent());
    s.alerts.run.mockClear();
    s.at(FRI, '20:05');
    await s.pick('L1'); expect(await s.live()).toEqual(['L1']);
    await s.pick('L2'); expect(await s.live()).toEqual(['L2']);
    await s.pick('L1'); expect(await s.live()).toEqual(['L1']);
    await s.pick('L1'); expect(await s.live()).toEqual(['L1']);
    await s.pick(null); expect(await s.live()).toEqual([]);
    expect(s.alerts.run).not.toHaveBeenCalled();
    expect((await s.notices.findSince('2000-01-01')).map((n) => n.kind)).toEqual(['newp']);
  });
  it('refuses a leader of another quad and an unknown one', async () => {
    const s = await setup();
    await s.svc.onSent(sent());
    s.at(FRI, '20:05');
    for (const l of ['LB', 'LS', 'nope']) await expect(s.pick(l)).rejects.toMatchObject({ statusCode: 400 });
  });
  it('the claim taps are off, and nobody is nudged on Saturday', async () => {
    const s = await setup();
    await s.svc.onSent(sent());
    await expect(s.svc.accept(QG, A, { leaderId: 'L1' })).rejects.toMatchObject({ statusCode: 409 });
    await expect(s.svc.reassign(QG, A, { fromLeaderId: 'L1', leaderId: 'L2' })).rejects.toMatchObject({ statusCode: 409 });
    s.at(SAT, '09:00');
    expect(await s.svc.nudgeData(BNE(SAT, '09:00'))).toBe(0);
  });
  it('a form that is never finished asks the picked leader for nothing', async () => {
    const s = await setup();
    await s.svc.early(QG, { requestId: A, firstName: 'Avery', grade: 8, gender: 'f' });
    s.at(FRI, '20:05');
    await s.pick('L1');
    s.at(SAT, '00:10');
    expect(await s.svc.expireEarly(BNE(SAT, '00:10'))).toBe(1);
    expect((await s.notices.findSince('2000-01-01')).map((n) => n.kind)).toEqual([]);
  });
});

describe('names kept and cleared', () => {
  it('the last name goes with the first: on the match, and 30 days after the Send', async () => {
    const s = await setup();
    await s.svc.onSent(sent());
    expect(await s.repo.findById(A)).toMatchObject({ firstName: 'Avery', lastName: 'Sample' });
    await s.svc.closeUnmatched(BNE('2027-01-10', '09:00'));
    expect(await s.repo.findById(A)).toMatchObject({ firstName: null, lastName: null, nameKey: null });
    const t = await setup();
    await t.svc.onSent(sent());
    await t.roster(); await t.student(); await t.svc.rematch();
    expect(await t.repo.findById(A)).toMatchObject({ studentId: S, firstName: null, lastName: null });
    t.at(FRI, '20:05');
    expect((await t.rows())[0]!.name).toBe('Avery Sample'); // read from the student now
  });
});

describe('carry-over to the flow row', () => {
  async function picked() {
    const s = await setup();
    await s.svc.onSent(sent());
    s.at(FRI, '20:05');
    await s.pick('L1');
    await s.roster(); await s.svc.rematch();
    return s;
  }
  it('waits out the consent step, then assigns once; a later change in Flows stays', async () => {
    const s = await picked();
    await s.flow(STEP0); await s.svc.settlePicks();
    expect(await s.assignee()).toEqual([]);
    await s.flow(STEP1); await s.svc.settlePicks();
    expect(await s.assignee()).toEqual(['L1']);
    await s.link.setFlowAssign({ flowId: FLOW, personId: P, leaderId: 'L2', assignedBy: 'admin' });
    await s.svc.settlePicks();
    expect(await s.assignee()).toEqual(['L2']);
  });
  it('an assignment made in Flows after the pick and before the carry-over wins', async () => {
    const s = await picked();
    await s.flow(STEP0);
    vi.useFakeTimers({ toFake: ['Date'], now: BNE(SAT, '09:00') });
    await s.link.setFlowAssign({ flowId: FLOW, personId: P, leaderId: 'L2', assignedBy: 'admin' });
    vi.useRealTimers();
    await s.flow(STEP1); await s.svc.settlePicks();
    expect(await s.assignee()).toEqual(['L2']);
  });
  it('a pick made after the person is on step 1 assigns at once; clearing it takes back only its own assignment', async () => {
    const s = await setup();
    await s.svc.onSent(sent());
    await s.roster(); await s.svc.rematch(); await s.flow(STEP1);
    s.at(FRI, '20:05');
    await s.pick('L1'); expect(await s.assignee()).toEqual(['L1']);
    await s.pick('L2'); expect(await s.assignee()).toEqual(['L2']);
    await s.pick(null); expect(await s.assignee()).toEqual([]);
  });
  it('never for a do-not-contact person', async () => {
    const s = await picked();
    await s.roster({ consent: 'all' });
    await s.flow(STEP1, { consent: 'all' }); await s.svc.settlePicks();
    expect(await s.assignee()).toEqual([]);
  });
  it('never throws into the push: a failed read is logged', async () => {
    const s = await picked();
    s.link.flows = async () => { throw new Error('x'); };
    await expect(s.svc.settlePicks()).resolves.toBeUndefined();
    expect(s.errorLog.record).toHaveBeenCalledWith(expect.objectContaining({ code: 'NEWP_PICK_FAILED' }));
  });
});

describe('second service', () => {
  async function matched() {
    const s = await setup();
    await s.svc.onSent(sent());
    s.at(FRI, '20:05');
    await s.pick('L1');
    await s.roster(); await s.student(); await s.svc.rematch();
    return s;
  }
  it('the first night alone: held back from Health and Connection, not connected', async () => {
    const s = await matched();
    await s.attend(FRI); await s.svc.settlePicks();
    expect(await s.svc.firstVisitIds()).toEqual(new Set([S]));
    expect(await s.connections.findAll()).toEqual([]);
  });
  it('a later check-in shows and connects them, whether or not the first night was ticked', async () => {
    for (const first of [true, false]) {
      const s = await matched();
      if (first) await s.attend(FRI);
      await s.attend(NEXT); await s.svc.settlePicks();
      expect(await s.svc.firstVisitIds()).toEqual(new Set());
      expect(await s.connections.findAll()).toMatchObject([{ studentId: S, leaderId: 'L1' }]);
      await s.connections.deleteByStudentAndLeader(S, 'L1'); await s.svc.settlePicks();
      expect(await s.connections.findAll()).toEqual([]); // removed by hand stays removed
    }
  });
  it('being marked absent the next week is not a second service', async () => {
    const s = await matched();
    await s.attend(FRI); await s.attend(NEXT, false); await s.svc.settlePicks();
    expect(await s.connections.findAll()).toEqual([]);
  });
  it('a returning person is connected at the match and never held back', async () => {
    const s = await setup();
    await s.roster(); await s.student(BNE('2026-02-01', '10:00'));
    await s.svc.onSent(sent());
    s.at(FRI, '20:05');
    await s.pick('L1');
    expect(await s.connections.findAll()).toHaveLength(1);
    expect(await s.svc.firstVisitIds()).toEqual(new Set());
  });
  it('Leader claims: nobody is held back', async () => {
    const s = await setup('claims');
    await s.svc.onSent(sent());
    await s.roster(); await s.student(); await s.svc.rematch();
    expect(await s.svc.firstVisitIds()).toEqual(new Set());
  });
});
