// L1 T13 (BK-X1, M4): every non-GET session route walked as every login; the guard replaces W0's BK-B1 patch.
// Lanes that add a write route add its row to WALK (L2, L5's ten, L7's five).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { buildContainer, type Container } from '../container';
import { buildRoutes } from '../api/http/router';
import { createApp } from '../api/http/express-adapter';
import { seedDemoData } from '../seed';
import { hashPassword } from '../utils/crypto';
import type { Route } from '../api/http/types';

type Ids = { student: string; leader: string; group: string; flowRow: string; flowPerson: string; refusedAct: string; prayer: string; notice: string; user: string };
type Call = { path: string; body?: unknown };
const X = '00000000-0000-4000-8000-00000000dead'; // an id nothing has
const at = (path: string, body: unknown = {}) => (): Call => ({ path, body });
// R3: a two-row flow mirror (junior-guy and senior-girl rows) seeded in beforeAll, as link.quad-oversight.test.ts does.
const wu = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FLOW = wu(7501), STEP = wu(7502), ROW_JB = wu(7503), ROW_SG = wu(7504), ROW_JB2 = wu(7505), ACT_JB = wu(7701), ACT_SG = wu(7702), P_JB = wu(7101), P_SG = wu(7102), G_X = wu(7401);
let JAMES_ID = '';
/** Fix 9: each in-scope /link/batch login gets its own junior-guy row (a shared row meets the first login's hold). */
const JB_POOL = Array.from({ length: 12 }, (_, i) => wu(7800 + i));
let jbNext = 0;

export const WALK: Record<string, (ids: Ids) => Call> = {
  // ----- target: the write guard -----
  'POST /students': () => ({ path: '/students' }), // body per cohort, see cohortBody
  'PATCH /students/:id': (i) => ({ path: `/students/${i.student}`, body: {} }),
  'DELETE /students/:id': (i) => ({ path: `/students/${i.student}` }),
  'PATCH /leaders/:id': (i) => ({ path: `/leaders/${i.leader}`, body: {} }),
  'DELETE /leaders/:id': (i) => ({ path: `/leaders/${i.leader}` }),
  'PATCH /leaders/:id/sms-template': (i) => ({ path: `/leaders/${i.leader}/sms-template`, body: { smsTemplate: 'Hi' } }),
  'PATCH /leaders/:id/grades': (i) => ({ path: `/leaders/${i.leader}/grades`, body: { grades: [] } }),
  'PATCH /leaders/:id/view-grades': (i) => ({ path: `/leaders/${i.leader}/view-grades`, body: { grades: null } }),
  'POST /connections': (i) => ({ path: '/connections', body: { studentId: i.student, leaderId: i.leader } }),
  'DELETE /connections/:studentId/:leaderId': (i) => ({ path: `/connections/${i.student}/${i.leader}` }),
  'POST /prayers': (i) => ({ path: '/prayers', body: { studentId: i.student, text: 'Sample' } }),
  // ----- service -----
  'POST /leaders': () => ({ path: '/leaders', body: { fullName: 'Sample Codeman', gender: 'female', grades: [11] } }),
  'PATCH /prayers/:id': (i) => ({ path: `/prayers/${i.prayer}`, body: { text: 'Sample two' } }),
  'PATCH /prayers/:id/status': (i) => ({ path: `/prayers/${i.prayer}/status`, body: { status: 'answered' } }),
  'DELETE /prayers/:id': (i) => ({ path: `/prayers/${i.prayer}` }),
  'POST /notices': () => ({ path: '/notices', body: { title: 't', body: 'b', recipients: ['g1012'] } }),
  'DELETE /notices/:id': (i) => ({ path: `/notices/${i.notice}` }),
  'POST /notices/push': at('/notices/push', { endpoint: 'https://push.example.com/x', keys: { p256dh: 'p', auth: 'a' } }),
  'POST /notices/push/off': at('/notices/push/off', { endpoint: 'https://push.example.com/x' }),
  'PUT /id-checks/entries/:id': (i) => ({ path: `/id-checks/entries/${i.leader}`, body: {} }),
  'DELETE /id-checks/entries/:id': (i) => ({ path: `/id-checks/entries/${i.leader}` }),
  'POST /id-checks/pin/open': at('/id-checks/pin/open', { pin: '2580' }), 'PUT /id-checks/pin': at('/id-checks/pin', { current: '2580', next: '3691' }),
  'POST /accounts/users/password': (i) => ({ path: '/accounts/users/password', body: { userId: i.user, id: i.user, password: 'newpassword12' } }),
  'POST /accounts/me/password': at('/accounts/me/password'),
  'POST /link/batch': (i) => ({ path: '/link/batch', body: { items: [{ kind: 'action', id: randomUUID(), type: 'completeStep', leaderId: JAMES_ID,
    payload: { rowId: i.flowRow, flowId: FLOW, stepId: STEP, personId: i.flowPerson, notePrivate: false } }] } }),
  'POST /link/flows/assign': (i) => ({ path: '/link/flows/assign', body: { flowId: FLOW, personId: i.flowPerson, leaderId: i.leader } }),
  'POST /link/flows/dismiss': (i) => ({ path: '/link/flows/dismiss', body: { id: i.refusedAct } }), // C11: a real refused Complete (senior girl out of scope, junior guy in)
  'POST /auth/logout': at('/auth/logout'),
  // ----- role -----
  'POST /bus/google-check': at('/bus/google-check'), 'PATCH /settings': at('/settings'), 'POST /settings/elvanto-check': at('/settings/elvanto-check'),
  'POST /students/off-roster/graduate': at('/students/off-roster/graduate'), 'POST /students/:id/ungraduate': (i) => ({ path: `/students/${i.student}/ungraduate` }),
  'POST /prayers/import': at('/prayers/import'), 'PUT /id-checks/access': at('/id-checks/access'),
  'POST /id-checks/archived/delete': at('/id-checks/archived/delete'), 'POST /id-checks/archived/attach': at('/id-checks/archived/attach'),
  'POST /connections/allocations/import': at('/connections/allocations/import'),
  'POST /import/csv': at('/import/csv'), 'POST /import/group-csv': at('/import/group-csv'),
  'DELETE /import/history': at('/import/history'), 'DELETE /import/history/:id': at(`/import/history/${X}`),
  'POST /admin/reset': at('/admin/reset'), 'POST /admin/clear-service-group': at('/admin/clear-service-group'),
  'DELETE /admin/errors': at('/admin/errors'), 'POST /admin/reconcile/resend': at('/admin/reconcile/resend'),
  'PATCH /admin/errors/:id': at(`/admin/errors/${X}`), 'DELETE /admin/errors/:id': at(`/admin/errors/${X}`),
  'POST /admin/unsent/:id/retry': at(`/admin/unsent/${X}/retry`), 'DELETE /admin/unsent/:id': at(`/admin/unsent/${X}`),
  'POST /accounts/users': at('/accounts/users'), 'PATCH /accounts/users/:id': (i) => ({ path: `/accounts/users/${i.user}`, body: {} }),
  'PATCH /accounts/users/:id/status': (i) => ({ path: `/accounts/users/${i.user}/status`, body: { status: 'disabled' } }),
  'PUT /accounts/users/:id/pin': (i) => ({ path: `/accounts/users/${i.user}/pin`, body: { pin: '2580' } }), 'DELETE /accounts/users/:id/pin': (i) => ({ path: `/accounts/users/${i.user}/pin` }),
  'DELETE /accounts/users/:id': (i) => ({ path: `/accounts/users/${i.user}` }),
  'POST /accounts/users/:id/preview': (i) => ({ path: `/accounts/users/${i.user}/preview` }),
  'POST /accounts/cohort-layout/preview': at('/accounts/cohort-layout/preview'), 'POST /accounts/cohort-layout/apply': at('/accounts/cohort-layout/apply'),
  'POST /audits/import-all': at('/audits/import-all'), 'POST /audits/sources/:source': at('/audits/sources/elvanto'), 'DELETE /audits/:year': at('/audits/2026'),
  'POST /link/admin/leaders-missing/:personId': at(`/link/admin/leaders-missing/${X}`, { declined: true }), 'POST /link/admin/roster/:personId': at(`/link/admin/roster/${X}`), 'POST /link/admin/create-students': at('/link/admin/create-students'),
  'POST /link/admin/roster/refresh': at('/link/admin/roster/refresh', { personIds: [X] }), 'POST /link/admin/profile': at('/link/admin/profile', { personId: X, field: 'grade', value: '9', seen: null }),
  'POST /link/admin/unclear/:id': at(`/link/admin/unclear/${X}`), 'POST /link/admin/unclear/:id/recheck': at(`/link/admin/unclear/${X}/recheck`),
  'POST /link/intake/refresh': at('/link/intake/refresh'), 'POST /link/auto-run/skip': at('/link/auto-run/skip', { kind: 'save', date: '2026-12-11' }), 'POST /link/consents/refresh': at('/link/consents/refresh'),
  // L5: the record writes target a leader (the guard); the record's quad is the service's 404
  'POST /intake/new-people/:id/accept': (i) => ({ path: `/intake/new-people/${X}/accept`, body: { leaderId: i.leader } }),
  'POST /intake/new-people/:id/let-go': (i) => ({ path: `/intake/new-people/${X}/let-go`, body: { leaderId: i.leader } }),
  'POST /intake/new-people/:id/reassign': (i) => ({ path: `/intake/new-people/${X}/reassign`, body: { leaderId: i.leader, fromLeaderId: i.leader } }),
  'POST /intake/new-people/:id/assign': (i) => ({ path: `/intake/new-people/${X}/assign`, body: { leaderId: i.leader } }),
  'POST /intake/new-people/:id/link': at(`/intake/new-people/${X}/link`), 'DELETE /intake/new-people/:id': at(`/intake/new-people/${X}`),
  // ----- ruling -----
  'POST /intake/new-youth': at('/intake/new-youth'), 'POST /intake/new-people': at('/intake/new-people') /* L5 */, 'POST /admin/errors/client': at('/admin/errors/client'),
  'PATCH /bus/run/pool': at('/bus/run/pool'), 'POST /bus/run/own-car': at('/bus/run/own-car'), 'DELETE /bus/run/own-car': at('/bus/run/own-car'),
  'POST /bus/run/my-car/stops': at('/bus/run/my-car/stops'), 'POST /bus/run/my-car/optimise': at('/bus/run/my-car/optimise'),
  'DELETE /bus/past-riders': at('/bus/past-riders'), 'PATCH /bus/run/vehicles/:id': at(`/bus/run/vehicles/${X}`),
  'POST /bus/riders': at('/bus/riders'), 'PATCH /bus/riders/:id': at(`/bus/riders/${X}`),
  'DELETE /bus/riders/:id/addresses/:addressId': at(`/bus/riders/${X}/addresses/${X}`), 'DELETE /bus/riders/:id': at(`/bus/riders/${X}`),
  'POST /bus/riders/:id/move': at(`/bus/riders/${X}/move`), 'POST /bus/riders/:id/dropped': at(`/bus/riders/${X}/dropped`),
  'POST /bus/riders/:id/elsewhere': at(`/bus/riders/${X}/elsewhere`), 'POST /bus/my-car/log': at('/bus/my-car/log'),
  'POST /bus/lift': at('/bus/lift', { personId: 'x' }), 'POST /bus/lift-log': at('/bus/lift-log'),
  'POST /bus/consent/check': at('/bus/consent/check'), 'POST /bus/consent-form': at('/bus/consent-form'),
  'POST /bus/guests': at('/bus/guests'), 'POST /bus/guests/:id/link': at(`/bus/guests/${X}/link`), 'POST /bus/guests/:id/dismiss': at(`/bus/guests/${X}/dismiss`),
  'POST /bus/vehicles': at('/bus/vehicles'), 'PATCH /bus/vehicles/:id': at(`/bus/vehicles/${X}`),
  'PATCH /bus/leader-prefs/:leaderId': at(`/bus/leader-prefs/${X}`), 'PATCH /bus/runs/:id/riders/:riderId': at(`/bus/runs/${X}/riders/${X}`),
  'POST /bus/run/generate': at('/bus/run/generate'), 'POST /bus/run/undo': at('/bus/run/undo'),
  'POST /bus/run/unassign-all': at('/bus/run/unassign-all'), 'POST /bus/run/fill': at('/bus/run/fill'), 'POST /bus/analysis/extra-cars': at('/bus/analysis/extra-cars'),
};

const SCOPED = ['oversightjuniorguys', 'juniorguys', 'junior'] as const;
const ALL = ['admin', 'oversight', ...SCOPED] as const;
type Login = typeof ALL[number];
const key = (r: Route) => `${r.method} ${r.path}`;
const classOf = (r: Route) => (r.scope && 'target' in r.scope ? 'target' : r.scope!.by);

describe('T13 write walk', () => {
  const saved = process.env['LINK_SYNC_TOKEN'];
  let server: Server; let base = ''; let c: Container; let routes: Route[] = [];
  const tok = {} as Record<Login, string>;
  let JAMES = '', RACHEL = '', SENIORGIRLS = '', JUNIORGUYS_USER = '';

  const call = async (method: string, path: string, who: Login, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${tok[who]}` },
      body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let code: string | undefined; let json: any = null;
    try { json = JSON.parse(text); code = json?.code; } catch { /* not JSON */ }
    return { status: r.status, code, json };
  };
  // N2: also ID-check entries and ticks, user password hashes and the link outbox.
  const idCheckRows = async () => [...(await Promise.all((await c.repos.leaders.findAll()).map((l) => c.repos.idChecks.listByLeader(l.id)))).flat(),
    ...(await c.repos.idChecks.ticks()).map((t) => ({ id: JSON.stringify(t) }))];
  const snap = async () => JSON.stringify(await Promise.all([c.repos.students.findAll(), c.repos.leaders.findAll(),
    c.repos.connections.findAll(), c.repos.prayers.findAll(), c.repos.notices.findAll(), idCheckRows(),
    c.repos.users.findAll().then((us) => us.map((u) => ({ id: u.id, h: u.passwordHash }))), c.repos.link.listActions({})]
    .map(async (p) => ((await p) as any[]).map((x: any) => x).sort((a: any, b: any) => String(a.id).localeCompare(String(b.id))))));
  /** A fresh student + leader + connection in one cohort; a junior-guy student is also connected to James (the junior login). */
  const fresh = async (senior: boolean): Promise<Ids> => {
    const [grade, gender] = senior ? [11, 'female'] : [8, 'male'];
    const s = await call('POST', '/students', 'admin', { firstName: 'Sample', lastName: 'Dummyton', grade, gender });
    const l = await call('POST', '/leaders', 'admin', { fullName: 'Codeman Leader', gender, grades: [grade] });
    expect([s.json?.id, l.json?.id].every(Boolean), `fresh ${s.status} ${l.status}`).toBe(true);
    await call('POST', '/connections', 'admin', { studentId: s.json.id, leaderId: l.json.id });
    if (!senior) await call('POST', '/connections', 'admin', { studentId: s.json.id, leaderId: JAMES });
    const p = await call('POST', '/prayers', 'admin', { studentId: s.json.id, text: 'Sample' });
    const n = await call('POST', '/notices', 'admin', { title: 't', body: 'b', recipients: [senior ? 'g1012' : 'b79'] });
    expect([p.json?.id, n.json?.id].every(Boolean), `fresh ${p.status} ${n.status}`).toBe(true);
    return { student: s.json.id, leader: l.json.id, group: X, flowRow: senior ? ROW_SG : ROW_JB, flowPerson: senior ? P_SG : P_JB, refusedAct: senior ? ACT_SG : ACT_JB, prayer: p.json.id, notice: n.json.id, user: senior ? SENIORGIRLS : JUNIORGUYS_USER };
  };
  const cohortBody = (senior: boolean) => ({ firstName: 'Sample', lastName: 'Dummyton', grade: senior ? 11 : 8, gender: senior ? 'female' : 'male' });
  const send = async (r: Route, who: Login, ids: Ids, senior: boolean) => {
    if (key(r) === 'POST /link/batch' && !senior) ids = { ...ids, flowRow: JB_POOL[jbNext++]! }; // fix 9: a fresh row per in-scope login
    const cl = WALK[key(r)]!(ids);
    return call(r.method, cl.path, who, r.path === '/students' && r.method === 'POST' ? cohortBody(senior) : cl.body);
  };
  /** in scope for the junior login: its own leader record; others: the fresh leader. */
  const inIds = async (who: Login) => { const i = await fresh(false); return who === 'junior' ? { ...i, leader: JAMES } : i; };

  beforeAll(async () => {
    process.env['LINK_SYNC_TOKEN'] = 'Wk' + 'q3'.repeat(20);
    c = await buildContainer();
    const pw = (await seedDemoData(c.repos))!;
    const s = await c.repos.settings.getSettings();
    await c.repos.settings.updateSettings({ ministryConfig: { ...s.ministryConfig,
      modules: { ...s.ministryConfig.modules, newYouthForms: 'on', checkin: 'on', lifegroupReport: 'on', flows: 'on',
        intakeAdmin: 'on', busMinistry: true, notices: 'on', idChecks: 'on' } } as any });
    const leaders = await c.repos.leaders.findAll();
    JAMES = leaders.find((l) => l.fullName === 'James Thompson')!.id;
    RACHEL = leaders.find((l) => l.fullName === 'Rachel Green')!.id;
    JAMES_ID = JAMES;
    const meta = { takenAt: new Date().toISOString(), consoleId: wu(7601) };
    const person = (personId: string, gender: string, grade: number) => ({ personId, firstName: 'Sample', lastName: 'Dummyton', gender, grade, kind: 'student', consent: 'ok' });
    await c.repos.link.replaceMirror('roster', [person(P_JB, 'male', 8), person(P_SG, 'female', 11)] as never, meta);
    const row = (rowId: string, personId: string, grade: number, gender: string) => ({ rowId, flowId: FLOW, flowName: 'Youth - Follow up', stepId: STEP,
      stepName: 'Call them', stepOrder: 3, personId, name: 'Sample Dummyton', due: '2026-12-20', assignedTo: '', grade, gender, mobile: '0400000000',
      mobileIsParent: false, consent: 'ok' });
    await c.repos.link.replaceMirror('flows', [row(ROW_JB, P_JB, 8, 'male'), row(ROW_JB2, P_JB, 8, 'male'), row(ROW_SG, P_SG, 11, 'female'),
      ...JB_POOL.map((id) => row(id, P_JB, 8, 'male'))] as never, meta);
    const live = 'live' as const;
    await c.repos.link.claim({ console: { consoleId: meta.consoleId, label: 'PC', contractVersion: 1, consoleVersion: '1', inWindow: true, pollSeconds: 60,
      capabilities: { checkIn: live, checkOut: live, submitReport: live, editReport: live, completeStep: live, firstTimerCheckIn: live,
        addGroupMember: live, removeGroupMember: live }, linkRev: 21 }, max: 0, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 } as never);
    // fix 9: two refused Completes (one per cohort) so the dismiss walk proves scope with a real id
    const today = new Date().toISOString().slice(0, 10);
    for (const [id, rowId, personId] of [[ACT_JB, ROW_JB2, P_JB], [ACT_SG, ROW_SG, P_SG]] as const) {
      await c.repos.link.insertAction({ id, type: 'completeStep', payload: { rowId, flowId: FLOW, stepId: STEP, personId, notePrivate: false }, note: null,
        dedupeKey: `walk:${id}`, serviceDate: today, studentId: null, personId, createdBy: wu(7700), leaderId: null, leaderName: 'Sample' } as never);
    }
    await c.repos.link.claim({ console: { consoleId: meta.consoleId, label: 'PC', contractVersion: 1, consoleVersion: '1', inWindow: true, pollSeconds: 60,
      capabilities: { completeStep: live }, linkRev: 21 }, max: 10, leaseSeconds: 180, cutoffDays: 3, leaseLostMs: 3_600_000 } as never);
    await c.services.sync.result({ contractVersion: 1, consoleId: meta.consoleId,
      results: [ACT_JB, ACT_SG].map((id) => ({ id, outcome: 'refused', reason: 'step-moved' })) } as never);
    const users = await c.repos.users.findAll();
    SENIORGIRLS = users.find((u) => u.email === 'seniorgirls')!.id;
    JUNIORGUYS_USER = users.find((u) => u.email === 'juniorguys')!.id;
    const t = new Date().toISOString();
    await c.repos.users.save({ id: '00000000-0000-4000-8000-0000000000aa', email: 'juniorwalk', displayName: 'Sample', role: 'leader', grade: null, quad: null,
      leaderId: JAMES, status: 'active', passwordHash: await hashPassword(pw), mustChangePassword: false, createdAt: t, updatedAt: t } as any);
    routes = buildRoutes(c.services);
    server = createApp(routes, c.services.auth).listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    for (const who of ALL) {
      const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: who === 'junior' ? 'juniorwalk' : who, password: pw }) });
      tok[who] = ((await r.json()) as { token: string }).token;
      expect(tok[who], who).toBeTruthy();
    }
  }, 60_000);
  afterAll(() => {
    server?.close();
    if (saved === undefined) delete process.env['LINK_SYNC_TOKEN']; else process.env['LINK_SYNC_TOKEN'] = saved;
  });

  /** VAPID is unset in tests: push subscribe answers its own 503 PUSH_OFF-style refusal. */
  const fiveXX = (r: Route, res: { status: number }) => res.status >= 500 && !(key(r) === 'POST /notices/push' && res.status === 503);
  const writes = () => routes.filter((r) => r.auth === true && r.method !== 'GET' && key(r) !== 'POST /auth/logout');

  it('M4: every write route has a WALK row, and every WALK row is a route', () => {
    const keys = routes.filter((r) => r.auth === true && r.method !== 'GET').map(key).sort();
    expect(keys.filter((k) => !WALK[k])).toEqual([]);
    expect(Object.keys(WALK).filter((k) => !keys.includes(k))).toEqual([]);
  });

  it('target routes: out of scope is OUT_OF_SCOPE for scoped logins and nothing changes; never for admin/oversight or in scope', async () => {
    const bad: string[] = [];
    for (const r of writes().filter((x) => classOf(x) === 'target')) {
      for (const who of SCOPED) {
        const ids = await fresh(true);
        const before = await snap();
        const res = await send(r, who, ids, true);
        if (res.code !== 'OUT_OF_SCOPE' || res.status !== 403) bad.push(`${key(r)} out ${who} ${res.status} ${res.code}`);
        if ((await snap()) !== before) bad.push(`${key(r)} out ${who} changed data`);
      }
      for (const who of ALL) {
        const o = who === 'admin' || who === 'oversight' ? await send(r, who, await fresh(true), true) : null;
        if (o && (o.code === 'OUT_OF_SCOPE' || o.status >= 500)) bad.push(`${key(r)} out ${who} ${o.status} ${o.code}`);
        if (who === 'junior' && key(r) === 'POST /students') continue; // a junior never creates a student; the guard refuses the cohort first
        const i = await send(r, who, await inIds(who), false);
        if (i.code === 'OUT_OF_SCOPE' || i.status >= 500) bad.push(`${key(r)} in ${who} ${i.status} ${i.code}`);
      }
    }
    expect(bad).toEqual([]);
  }, 120_000);

  it('service routes: out of scope is a 4xx with nothing changed for scoped logins; in scope prayers and notices pass', async () => {
    const juniorGuys = structuredClone((await c.repos.users.findById(JUNIORGUYS_USER))!);
    const bad: string[] = [];
    for (const r of writes().filter((x) => classOf(x) === 'service')) {
      for (const who of SCOPED) {
        const ids = await fresh(true);
        const before = await snap();
        const res = await send(r, who, ids, true);
        // own device / own account; /link/batch refuses per item inside a 200 (Task 5)
        const smokeOnly = ['POST /notices/push', 'POST /notices/push/off', 'POST /accounts/me/password', 'POST /link/batch'].includes(key(r));
        if (fiveXX(r, res) || (!smokeOnly && res.status < 400)) bad.push(`${key(r)} out ${who} ${res.status}`);
        // R3: the senior-girl completeStep item is refused inside a 200 batch
        if (key(r) === 'POST /link/batch' && (res.status !== 200 || res.json?.results?.[0]?.outcome !== 'refused')) {
          bad.push(`${key(r)} out ${who} ${res.status} ${JSON.stringify(res.json?.results?.[0] ?? res.json)}`);
        }
        // R3: flows/assign on the senior-girl row is a refusal, not a 404 for a missing row
        if (key(r) === 'POST /link/flows/assign' && res.status !== 403) bad.push(`${key(r)} out ${who} ${res.status} ${res.code}`);
        if ((await snap()) !== before) bad.push(`${key(r)} out ${who} changed data`);
      }
      for (const who of ALL) {
        const res = await send(r, who, await inIds(who), false);
        if (fiveXX(r, res)) bad.push(`${key(r)} in ${who} ${res.status}`);
        // R3: the same item on the junior-guy row is not refused for a login that sees that row (so the refusal above is scope)
        // fix 9: each login has its own row, so a refusal here is scope, not a hold (LINK_ALREADY_DONE no longer excused)
        if (key(r) === 'POST /link/batch' && who !== 'junior' && res.json?.results?.[0]?.outcome === 'refused') bad.push(`${key(r)} in ${who} refused ${res.json.results[0].code}`);
        const mustPass = r.path.startsWith('/prayers/') || (key(r) === 'DELETE /notices/:id' && who !== 'juniorguys' && who !== 'junior');
        if (mustPass && res.status >= 400) bad.push(`${key(r)} in ${who} refused ${res.status} ${res.code}`);
      }
      // The reset is real and signs that login out as soon as the account is read again (60 s): put the row back, or a slow run answers 401 from here on.
      if (key(r) === 'POST /accounts/users/password') await c.repos.users.save(juniorGuys);
    }
    expect(bad).toEqual([]);
  }, 120_000);

  it('role routes: quad oversight, quad and junior logins are refused 403', async () => {
    const ids = await fresh(true);
    const bad: string[] = [];
    for (const r of writes().filter((x) => classOf(x) === 'role')) {
      for (const who of SCOPED) {
        const res = await send(r, who, ids, true);
        if (res.status !== 403) bad.push(`${key(r)} ${who} ${res.status} ${res.code}`);
      }
    }
    expect(bad).toEqual([]);
  }, 60_000);

  it('ruling routes: one smoke call per login, never 5xx', async () => {
    const ids = await fresh(false);
    const bad: string[] = [];
    for (const r of writes().filter((x) => classOf(x) === 'ruling')) {
      for (const who of ALL) {
        const res = await send(r, who, ids, false);
        if (res.status >= 500) bad.push(`${key(r)} ${who} ${res.status} ${res.code}`);
      }
    }
    expect(bad).toEqual([]);
  }, 120_000);

  it('BK-B1 (was W0 Y6): juniorguys cannot connect, disconnect or set the grade view across quads', async () => {
    const sr = await fresh(true), jr = await fresh(false);
    const r1 = await call('POST', '/connections', 'juniorguys', { studentId: sr.student, leaderId: jr.leader });
    expect([r1.status, r1.code]).toEqual([403, 'OUT_OF_SCOPE']);
    expect(await c.repos.connections.findByStudentAndLeader(sr.student, jr.leader)).toBeNull();
    const r2 = await call('DELETE', `/connections/${sr.student}/${sr.leader}`, 'juniorguys');
    expect([r2.status, r2.code]).toEqual([403, 'OUT_OF_SCOPE']);
    expect(await c.repos.connections.findByStudentAndLeader(sr.student, sr.leader)).not.toBeNull();
    const r3 = await call('PATCH', `/leaders/${sr.leader}/view-grades`, 'juniorguys', { grades: [8] });
    expect([r3.status, r3.code]).toEqual([403, 'OUT_OF_SCOPE']);
    expect((await c.repos.leaders.findById(sr.leader))!.viewGrades ?? null).toBeNull();
    // in quad still works (N3: connect and disconnect succeed)
    const jr2 = await fresh(false);
    expect((await call('POST', '/connections', 'juniorguys', { studentId: jr.student, leaderId: jr2.leader })).status).toBeLessThan(300);
    expect((await call('DELETE', `/connections/${jr.student}/${jr2.leader}`, 'juniorguys')).status).toBeLessThan(300);
    expect(await c.repos.connections.findByStudentAndLeader(jr.student, jr2.leader)).toBeNull();
    // N3: all-quad oversight connects and disconnects anywhere
    const sr2 = await fresh(true);
    expect((await call('POST', '/connections', 'oversight', { studentId: sr.student, leaderId: sr2.leader })).status).toBeLessThan(300);
    expect((await call('DELETE', `/connections/${sr.student}/${sr2.leader}`, 'oversight')).status).toBeLessThan(300);
    expect(await c.repos.connections.findByStudentAndLeader(sr.student, sr2.leader)).toBeNull();
  });

  it('IA-78: a ticked out-of-quad leader stays read-only for quad oversight', async () => {
    const before = JSON.stringify(await c.repos.leaders.findById(RACHEL));
    const p = await call('PATCH', `/leaders/${RACHEL}`, 'oversightjuniorguys', { fullName: 'Sample Renamed' });
    expect([p.status, p.code]).toEqual([403, 'OUT_OF_SCOPE']);
    const d = await call('DELETE', `/leaders/${RACHEL}`, 'oversightjuniorguys');
    expect([d.status, d.code]).toEqual([403, 'OUT_OF_SCOPE']);
    expect(JSON.stringify(await c.repos.leaders.findById(RACHEL))).toBe(before);
    const jr = await fresh(false);
    const cn = await call('POST', '/connections', 'oversightjuniorguys', { studentId: jr.student, leaderId: RACHEL });
    expect([cn.status, cn.code]).toEqual([403, 'OUT_OF_SCOPE']);
    expect((await call('GET', `/leaders/${RACHEL}`, 'oversightjuniorguys')).status).toBe(200);
  });

  it('R1 (IA-96): quad and quad oversight still edit an unassigned leader (no gender, no grades)', async () => {
    const t = new Date().toISOString();
    const id = '00000000-0000-4000-8000-0000000000b1';
    await c.repos.leaders.save({ ...(await c.repos.leaders.findById(JAMES))!, id, fullName: 'Sample Unassigned', gender: null, grades: [], createdAt: t, updatedAt: t });
    for (const who of ['juniorguys', 'oversightjuniorguys'] as const) {
      const r = await call('PATCH', `/leaders/${id}`, who, { fullName: `Sample ${who}` });
      expect(r.status, `${who} ${r.code}`).toBeLessThan(300);
    }
  });

  it('M3: quad oversight cannot move its own student out of its quad', async () => {
    const jr = await fresh(false);
    const before = JSON.stringify(await c.repos.students.findById(jr.student));
    const r = await call('PATCH', `/students/${jr.student}`, 'oversightjuniorguys', { grade: 11, gender: 'female' });
    expect(r.status).toBe(403);
    expect(JSON.stringify(await c.repos.students.findById(jr.student))).toBe(before);
  });

  it('S3: logout is a service route and works for every login', async () => {
    for (const who of ALL) expect((await call('POST', '/auth/logout', who)).status, who).toBeLessThan(300);
  });
});
