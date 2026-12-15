// End of night, the whole chain over the real API: Friday pick -> matched -> consent week -> flow row -> one push next Friday ->
// a second service -> connected. The server in memory mode, a stand-in console, only Date faked. Fictional names only.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
const pushes = vi.hoisted(() => [] as { to: string; payload: any }[]);
vi.mock('web-push', () => ({ default: { sendNotification: async (s: { endpoint: string }, p: string) => { pushes.push({ to: s.endpoint.split('/').pop()!, payload: JSON.parse(p) }); } } }));
import { startMemoryServer } from './helpers/memory-server';
import { CONSOLE_ID, standInConsole } from './helpers/stand-in-console';
import { brisbaneElvanto } from './helpers/brisbane-elvanto';

const BNE = (ymd: string, hhmm: string) => new Date(`${ymd}T${hhmm}:00+10:00`);
const FRI = '2026-12-04', SAT = '2026-12-05', NEXT = '2026-12-11';
const TOKEN = 'En' + 'n8'.repeat(20);
const id = (n: number) => `5c000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REC = id(1), PERSON = id(2), FLOW = id(3);
const ENV = { LINK_SYNC_TOKEN: TOKEN, VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:x@example.com' };

describe('End of night: a Friday pick reaches the flow row a week later', () => {
  const saved = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
  let srv: Awaited<ReturnType<typeof startMemoryServer>>, con: ReturnType<typeof standInConsole>;
  let sarah: string, emma: string, studentId: string;
  const toks = new Map<string, string>(); // a login's token ends within the week: one sign-in per fake day
  const as = async (who: string, method: string, path: string, body?: unknown) => {
    const k = `${who} ${new Date().toISOString().slice(0, 10)}`;
    if (!toks.has(k)) toks.set(k, (await srv.call('POST', '/auth/login', undefined, { email: who, password: srv.pw })).body.token);
    return srv.call(method, path, toks.get(k), body);
  };
  const girls = (method: string, path: string, body?: unknown) => as('juniorgirls', method, path, body);
  const night = async (who = 'juniorgirls') => (await as(who, 'GET', '/intake/new-people')).body.night;
  const flowRow = async () => (await girls('GET', '/link/flows')).body.rows.find((r: any) => r.personId === PERSON);
  const step = (n: number) => con.push('flows', { rows: [{ rowId: id(10), flowId: FLOW, flowName: 'Brisbane - Youth - New People 2026', stepId: id(20 + n),
    stepName: n ? 'Step 1 - Follow up' : 'Step 0 - Parent consent', stepOrder: n + 1, personId: PERSON, name: 'Sample, Avery', due: n ? NEXT : FRI, assignedTo: '',
    grade: 8, gender: 'female', mobile: null, mobileIsParent: false, consent: 'ok' }] });
  const roster = () => con.push('roster', { rows: [{ personId: PERSON, firstName: 'Avery', lastName: 'Sample', gender: 'female', grade: 8, kind: 'student', consent: 'ok' }] });
  const alerts = async () => { const n = pushes.length;
    const r = await srv.call('POST', '/sync/alerts', TOKEN, { contractVersion: 1, consoleId: CONSOLE_ID });
    expect(r.status).toBe(200);
    return pushes.slice(n).filter((p) => p.payload.title === 'New person to follow up'); };
  const listed = async () => (await girls('GET', '/students')).body.find((s: any) => s.id === studentId);

  beforeAll(async () => {
    Object.assign(process.env, ENV);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BNE(FRI, '19:30'));
    srv = await startMemoryServer({ newYouthForms: 'on', flows: 'on', notices: 'on' }); // End of night is the default
    const s = await srv.c.repos.settings.getSettings();
    await srv.c.repos.settings.updateSettings({ ministryConfig: { ...s.ministryConfig, elvanto: brisbaneElvanto() } } as never);
    con = standInConsole(srv.base, TOKEN, {});
    await con.claim(0);
    const all = (await girls('GET', '/leaders?pick=1')).body as { id: string; fullName: string }[];
    sarah = all.find((l) => l.fullName === 'Sarah Mitchell')!.id; emma = all.find((l) => l.fullName === 'Emma Clarke')!.id;
    const e = (await srv.c.repos.leaders.findById(emma))!;
    await srv.c.repos.leaders.save({ ...e, grades: [8, 9] }); // Flows offers only leaders of the person's own grade
    for (const [device, leaderId] of [['sarah', sarah], ['emma', emma]]) {
      await girls('POST', '/notices/push', { endpoint: `https://push.example.com/${device}`, keys: { p256dh: 'p', auth: 'a' }, leaderId });
    }
  });
  afterAll(async () => {
    vi.useRealTimers();
    await srv.close();
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });

  it('Friday 20:05: the new person is on Home, one pick saves, and it can be changed or cleared', async () => {
    await srv.c.services.newPeople.onSent({ id: REC, firstName: 'Avery', lastName: 'Sample', grade: 8, gender: 'f', by: 'door' });
    expect(await night()).toEqual({ tonight: false, rows: [] });
    vi.setSystemTime(BNE(FRI, '20:05'));
    expect(await night()).toMatchObject({ tonight: true, rows: [{ id: REC, name: 'Avery Sample', leaderId: null }] });
    expect((await night('juniorguys')).rows).toEqual([]);
    for (const leaderId of [emma, null, sarah]) {
      expect((await girls('POST', `/intake/new-people/${REC}/assign`, { leaderId })).status).toBe(200);
      expect((await night()).rows[0].leaderId).toBe(leaderId);
    }
    expect((await as('juniorguys', 'POST', `/intake/new-people/${REC}/assign`, { leaderId: null })).status).toBe(404);
  });

  it('the consent week: matched, held on step 0, no assignee and no push', async () => {
    vi.setSystemTime(BNE(SAT, '10:00'));
    await roster(); await step(0);
    await srv.c.repos.students.save({ id: studentId = id(30), firstName: 'Avery', lastName: 'Sample', gender: 'female', grade: 8, quad: 'g79', mobile: null, parentPhone: null,
      dateOfBirth: null, svcAttended: 1, svcTotal: 1, grpAttended: 0, grpTotal: 0, grpMetWeeks: 0, prevSvcAttended: 0, prevSvcTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0,
      atRiskStatus: 'new', dataSource: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } as never);
    vi.setSystemTime(BNE(SAT, '10:15'));
    await roster();
    expect(await srv.c.repos.link.flowAssignments()).toEqual([]);
    expect(await alerts()).toEqual([]);
    expect(await listed()).toMatchObject({ firstVisit: true });
    expect(await srv.c.repos.connections.findAll().then((c) => c.filter((x) => x.studentId === studentId))).toEqual([]);
  });

  it('next Friday: the row moves on, the pick is its assignee, and that leader alone gets one push', async () => {
    vi.setSystemTime(BNE(NEXT, '09:05'));
    await step(1);
    expect(await flowRow()).toMatchObject({ assignedLeaderId: sarah, assignedLeaderName: 'Sarah Mitchell' });
    const got = await alerts();
    expect(got).toMatchObject([{ to: 'sarah', payload: { body: 'Avery, Grade 8', screen: 'home' } }]);
    vi.setSystemTime(BNE(NEXT, '09:20'));
    await step(1);
    expect(await alerts()).toEqual([]);
  });

  it('the assignee changed on the Overdue list stays through the next push', async () => {
    expect((await girls('POST', '/link/flows/assign', { flowId: FLOW, personId: PERSON, leaderId: emma })).status).toBe(200);
    vi.setSystemTime(BNE(NEXT, '20:10'));
    await step(1);
    expect((await flowRow()).assignedLeaderId).toBe(emma);
  });

  it('cleared by hand, then a push misses the person before any other run: the old pick does not come back', async () => {
    expect((await girls('POST', '/link/flows/assign', { flowId: FLOW, personId: PERSON, leaderId: sarah })).status).toBe(200);
    vi.setSystemTime(BNE(NEXT, '20:12'));
    await step(1);
    expect((await girls('POST', '/link/flows/assign', { flowId: FLOW, personId: PERSON, leaderId: null })).status).toBe(200);
    vi.setSystemTime(BNE(NEXT, '20:14'));
    await con.push('flows', { rows: [] });
    vi.setSystemTime(BNE(NEXT, '20:16'));
    await step(1);
    expect((await flowRow()).assignedLeaderId ?? null).toBeNull();
  });

  it('the second service: shown in Health and Connection, and connected to the picked leader', async () => {
    await srv.c.repos.serviceSessions.save({ id: id(40), sessionDate: NEXT, isValid: true, isRegular: true } as never);
    await srv.c.repos.serviceAttendance.saveMany([{ id: id(41), sessionId: id(40), studentId, attended: true } as never]);
    vi.setSystemTime(BNE(NEXT, '20:30'));
    await step(1);
    expect(await listed()).not.toHaveProperty('firstVisit');
    expect((await srv.c.repos.connections.findAll()).filter((x) => x.studentId === studentId)).toMatchObject([{ leaderId: sarah }]);
  });
});
