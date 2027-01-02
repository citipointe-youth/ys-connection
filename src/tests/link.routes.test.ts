// Lane E2: /link and /sync routes, the route checklist, and a live memory-mode server
// (spec 2026-10-12-elvanto-link-app-design.md §10.1, §10.2).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { buildContainer, type Container } from '../container';
import { buildRoutes } from '../api/http/router';
import { createApp } from '../api/http/express-adapter';
import { ClaimResponse, TextsResponse } from '../core/link-contract';
import { brisbaneToday } from '../services/link-rules';

const root = join(__dirname, '..', '..');
const fixture = (n: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'elvanto-link', n), 'utf8'));
const j = async (r: Response): Promise<any> => r.json();

const SPEC_ROUTES = [
  'POST /sync/claim', 'POST /sync/result', 'POST /sync/push/:kind', 'POST /sync/leaders', 'POST /sync/reconcile/latest', 'POST /sync/night-summary',
  'POST /sync/texts', // rev 32: the dates of the app's own sent parent texts
  'POST /sync/consents', // rev 34: the contact state shown per linked student
  'POST /sync/import', 'POST /sync/import/status', // X2: an attendance file from the console
  'POST /sync/alerts', 'GET /sync/alerts', // F4 leader alerts (GET = Vercel cron, cron secret)
  'GET /link/status', 'GET /link/checkin', 'GET /link/actions', 'GET /link/tonight', // L6
  'POST /link/batch', 'GET /link/lifegroups', 'GET /link/flows', 'POST /link/flows/assign', 'POST /link/flows/dismiss',
  'GET /link/lifegroups/:groupId/members', 'GET /link/youth',
  'GET /link/admin/roster', 'GET /link/admin/leaders-missing', 'POST /link/admin/leaders-missing/:personId', 'POST /link/admin/roster/:personId', 'GET /link/admin/log',
  'POST /link/admin/unclear/:id', // CY-A1
  'POST /link/admin/unclear/:id/recheck', 'GET /link/admin/recheck/:id', // L7 (rev 15)
  'POST /link/admin/create-students', // L3 r3 (2026-10-21)
  'POST /link/admin/roster/refresh', // rev 36
  'POST /link/admin/profile', // rev 36
  'GET /link/intake', 'GET /link/hub', 'GET /link/hub/pick', 'GET /link/intake/row', 'POST /link/intake/refresh', 'POST /link/auto-run/skip', // T4 (X19); auto run Skip
  'GET /link/consents/lookup', // rev 6 (R2 b/c)
  'GET /link/consents/snapshot', 'POST /link/consents/refresh', // rev 19 (consent hub)
];

describe('link + sync route table', () => {
  it('equals spec §10.1; /link is session, /sync is sync-token only', async () => {
    const { services } = await buildContainer();
    const routes = buildRoutes(services).filter((r) => /^\/(link|sync)(\/|$)/.test(r.path));
    expect(routes.map((r) => `${r.method} ${r.path}`).sort()).toEqual([...SPEC_ROUTES].sort());
    for (const r of routes) {
      if (r.path.startsWith('/link')) { expect(r.auth).toBe(true); expect(r.sync).toBeUndefined(); }
      else if (r.method === 'GET' && r.path === '/sync/alerts') { expect(r.cron).toBe(true); expect(r.sync).toBeUndefined(); expect(r.auth).toBe(false); }
      else { expect(r.sync).toBe(true); expect(r.auth).toBe(false); }
    }
  });
  it('vercel.json sends /link and /sync to the function', () => {
    const src = new RegExp(JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8')).routes[0].src);
    for (const p of ['/link/status', '/sync/claim', '/link/actions/abc', '/sync/push/roster']) expect(src.test(p)).toBe(true);
  });
  it('sw.js API_RE bypasses the cache for /link and /sync', () => {
    const sw = readFileSync(join(root, 'public', 'sw.js'), 'utf8');
    const re = new Function(`${sw.match(/const API_RE = .*;/)![0]} return API_RE;`)() as RegExp;
    expect(re.test('/link/x')).toBe(true);
    expect(re.test('/sync/x')).toBe(true);
  });
});

describe('link + sync live (memory)', () => {
  const TOKEN = 'Sy' + 'n4'.repeat(20);
  const CODE = 'ABCD-EFGH-JKMN-PQRS-TUVW';
  const saved = { t: process.env['LINK_SYNC_TOKEN'], c: process.env['SETUP_CODE'] };
  let server: Server; let base = ''; let c: Container; let admin = '';
  const svcTime = '57000000-0000-4000-8000-000000000001';
  const svcId = '5e000000-0000-4000-8000-000000000001';
  const alex = '9e000000-0000-4000-8000-000000000001';
  const jamie = '9e000000-0000-4000-8000-000000000003';

  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const sync = (path: string, body: unknown) => call('POST', path, body, { authorization: `Bearer ${TOKEN}` });
  const asAdmin = (method: string, path: string, body?: unknown) =>
    call(method, path, body, { authorization: `Bearer ${admin}` });

  beforeAll(async () => {
    process.env['LINK_SYNC_TOKEN'] = TOKEN;
    process.env['SETUP_CODE'] = CODE;
    c = await buildContainer();
    server = createApp(buildRoutes(c.services), c.services.auth).listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    admin = (await c.services.setup.createFirstAdmin({ code: CODE, displayName: 'Pat', password: 'longenough' })).token;
    const s = await c.repos.settings.getSettings();
    await c.repos.settings.updateSettings({ ministryConfig: { ...s.ministryConfig,
      modules: { ...s.ministryConfig.modules, newYouthForms: 'admin', checkin: 'admin', lifegroupReport: 'admin', flows: 'admin' } } });
  });
  afterAll(() => {
    server.close();
    for (const [k, v] of [['LINK_SYNC_TOKEN', saved.t], ['SETUP_CODE', saved.c]] as const) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });

  it('claim-request.json with the right token → 200, parses with ClaimResponse', async () => {
    const r = await sync('/sync/claim', fixture('claim-request.json'));
    expect(r.status).toBe(200);
    expect(ClaimResponse.safeParse(await j(r)).success).toBe(true);
  });
  it('a lower-cased token → 401 JSON', async () => {
    const r = await call('POST', '/sync/claim', fixture('claim-request.json'), { authorization: `Bearer ${TOKEN.toLowerCase()}` });
    expect(r.status).toBe(401);
    expect((await j(r)).code).toBe('UNAUTHORIZED');
  });
  it('a session token on /sync → 401', async () => {
    expect((await call('POST', '/sync/claim', fixture('claim-request.json'), { authorization: `Bearer ${admin}` })).status).toBe(401);
  });
  it('/link/status with no session → 401 JSON', async () => {
    const r = await call('GET', '/link/status');
    expect(r.status).toBe(401);
    expect((await j(r)).code).toBe('UNAUTHORIZED');
  });

  it("pushes today's mirrors through /sync/push/:kind", async () => {
    const now = new Date(Date.now() - 1000).toISOString();
    const services = fixture('push-services.json');
    services.takenAt = now;
    services.rows[0].ymd = brisbaneToday(new Date(), 'Australia/Brisbane');
    services.rows[0].startsAt = now;
    services.rows[0].checkedIn = [];
    const roster = fixture('push-roster.json');
    roster.takenAt = now;
    expect((await sync('/sync/push/services', services)).status).toBe(200);
    const r = await sync('/sync/push/roster', roster);
    expect(r.status).toBe(200);
    expect((await j(r)).applied).toBe(true);
  });

  it('the single write routes are gone (T-42): POST and DELETE /link/actions are not routes', async () => {
    const item = { id: randomUUID(), type: 'checkIn', payload: { serviceTimeId: svcTime, serviceId: svcId, personId: alex } };
    expect((await asAdmin('POST', '/link/actions', item)).status).toBe(404);
    expect((await asAdmin('DELETE', `/link/actions/${item.id}`)).status).toBe(404);
  });

  it('/link/batch as admin in Admin only, mixed batch → 200, one result per item, in order', async () => {
    const first = randomUUID();
    const body = { device: { id: 'd1', label: 'Test phone' }, items: [
      { kind: 'action', id: first, type: 'checkIn', payload: { serviceTimeId: svcTime, serviceId: svcId, personId: jamie } },
      { kind: 'action', id: randomUUID(), type: 'checkIn', payload: { serviceTimeId: svcTime, serviceId: svcId, personId: randomUUID() } },
      { kind: 'cancel', id: first },
      { kind: 'identity', id: randomUUID(), at: new Date().toISOString(), from: null, to: null },
    ] };
    const r = await asAdmin('POST', '/link/batch', body);
    expect(r.status).toBe(200);
    const { results } = await j(r);
    expect(results.map((x: { kind: string }) => x.kind)).toEqual(['action', 'action', 'cancel', 'identity']);
    expect(results[0]).toMatchObject({ id: first, outcome: 'saved' });
    expect(results[1].outcome).toBe('refused');
    expect(results[2].outcome).toBe('cancelled');
    expect(results[3].outcome).toBe('logged');
    expect(results.every((x: object) => !('httpStatus' in x))).toBe(true);
  });

  it('the batch device reaches the action log', async () => {
    const r = await asAdmin('GET', '/link/admin/log');
    expect(r.status).toBe(200);
    const { rows } = await j(r);
    expect(rows.some((x: { deviceId: string; deviceLabel: string; event: string }) =>
      x.event === 'checkIn' && x.deviceId === 'd1' && x.deviceLabel === 'Test phone')).toBe(true);
  });

  it('every other /link GET route answers 200 as admin', async () => {
    for (const p of ['/link/status', `/link/checkin?serviceTime=${svcTime}`, '/link/lifegroups', '/link/flows',
      '/link/admin/roster']) {
      const r = await asAdmin('GET', p);
      expect([p, r.status]).toEqual([p, 200]);
    }
  });
  it('CY-A1: POST /link/admin/unclear/:id is routed (JSON 404 unknown id as admin; 401 with no token)', async () => {
    const r = await asAdmin('POST', `/link/admin/unclear/${randomUUID()}`, { landed: false });
    expect(r.status).toBe(404);
    expect((await j(r)).code).toBe('NOT_FOUND');
    expect((await call('POST', `/link/admin/unclear/${randomUUID()}`, { landed: false })).status).toBe(401);
  });
  it('T6: POST /link/flows/assign is routed (JSON 400 for a person not in the flow; 401 with no token)', async () => {
    const body = { flowId: 'f1000000-0000-4000-8000-0000000000ff', personId: '9e000000-0000-4000-8000-0000000000ff', leaderId: null };
    const r = await asAdmin('POST', '/link/flows/assign', body);
    expect(r.status).toBe(400);
    expect((await j(r)).code).toBe('BAD_REQUEST');
    expect((await call('POST', '/link/flows/assign', body)).status).toBe(401);
  });
  it('T5/T6: members + youth are routed: 200 as admin, 404 unknown group, 401 with no session', async () => {
    expect((await asAdmin('GET', '/link/youth')).status).toBe(200);
    const r = await asAdmin('GET', `/link/lifegroups/${randomUUID()}/members`);
    expect(r.status).toBe(404);
    expect((await j(r)).code).toBe('NOT_FOUND');
    expect((await call('GET', '/link/youth')).status).toBe(401);
    expect((await call('GET', `/link/lifegroups/${randomUUID()}/members`)).status).toBe(401);
  });
});

describe('sync/texts', () => {
  const TOKEN = 'Sy' + 'n4'.repeat(20);
  const saved = { t: process.env['LINK_SYNC_TOKEN'] };
  let server: Server; let base = ''; let c: Container;
  const CID = '8f5a1c2e-0000-4000-8000-000000000001';
  const post = (body: unknown, token: string | null = TOKEN) => fetch(base + '/sync/texts', { method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const req = { contractVersion: 1, consoleId: CID };
  let n = 0;
  const idn = () => `9e000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  /** An outbox row as the console left it: type, status, key and result time set directly (memory repo test hooks). */
  async function seed(o: { type?: string; status?: string; key?: string; resultAt?: string | null; row?: string } = {}) {
    const id = idn(), row = o.row ?? idn();
    await c.repos.link.insertAction({ id, type: (o.type ?? 'intakeText') as any, payload: (o.type ?? 'intakeText') === 'intakeText'
      ? { date: '2026-12-04', row, key: o.key ?? `complete:parent:${row}` } : { date: '2026-12-04', row, confirmed: ['step1'], one: false },
    note: null, dedupeKey: `k:${id}`, serviceDate: '2026-12-04', studentId: null, personId: null, createdBy: idn(), leaderId: null, leaderName: 'Pat Leader' });
    const repo = c.repos.link as unknown as { _backdate: (t: string, id: string, col: string, v: string) => void };
    repo._backdate('link_outbox', id, 'status', o.status ?? 'sent');
    if (o.resultAt !== null) repo._backdate('link_outbox', id, 'result_at', o.resultAt ?? '2026-12-05T01:00:00.000Z');
    return { id, row };
  }
  beforeAll(async () => {
    process.env['LINK_SYNC_TOKEN'] = TOKEN;
    c = await buildContainer();
    server = createApp(buildRoutes(c.services), c.services.auth).listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server.close(); if (saved.t === undefined) delete process.env['LINK_SYNC_TOKEN']; else process.env['LINK_SYNC_TOKEN'] = saved.t; });

  it('401 without the sync token (JSON)', async () => {
    const r = await post(req, null);
    expect(r.status).toBe(401);
    expect((await j(r)).code).toBe('UNAUTHORIZED');
  });
  it('the rev 32 request fixture is accepted and the reply parses as TextsResponse', async () => {
    const r = await post(fixture('texts-request-rev32.json'));
    expect(r.status).toBe(200);
    expect(TextsResponse.safeParse(await j(r)).success).toBe(true);
  });
  it('a bad body is a 400, a wrong contract version a 409', async () => {
    expect((await post({ contractVersion: 1, consoleId: 'x' })).status).toBe(400);
    expect((await post({ contractVersion: 2, consoleId: CID })).status).toBe(409);
  });
  it('returns only intakeText actions with status sent; row is the step-1 id from the key; reply keys are only row and ymd', async () => {
    const a = await seed({ resultAt: '2026-12-05T01:00:00.000Z' });
    await seed({ status: 'unclear' }); await seed({ status: 'pending' }); await seed({ status: 'refused' }); // not sent: unclear, send again, refused
    await seed({ type: 'intakeSave' }); // another action type, sent
    const { texts } = await j(await post(req));
    const mine = texts.filter((t: { row: string }) => t.row === a.row);
    expect(mine).toEqual([{ row: a.row, ymd: '2026-12-05' }]);
    expect(texts.every((t: object) => JSON.stringify(Object.keys(t).sort()) === '["row","ymd"]')).toBe(true);
  });
  it('ymd is resultAt as a site-time-zone day (23:30 UTC lands on the next Brisbane day)', async () => {
    const a = await seed({ resultAt: '2026-12-05T23:30:00.000Z' }), b = await seed({ resultAt: '2026-12-05T13:30:00.000Z' });
    const { texts } = await j(await post(req));
    expect(texts.find((t: { row: string }) => t.row === a.row).ymd).toBe('2026-12-06');
    expect(texts.find((t: { row: string }) => t.row === b.row).ymd).toBe('2026-12-05');
  });
  it('malformed key, null resultAt and a non-intakeText row are skipped, still 200', async () => {
    const bad1 = await seed({ key: 'complete:parent:' }), bad2 = await seed({ resultAt: null }), bad3 = await seed({ key: 'complete:other:abc' });
    const r = await post(req);
    expect(r.status).toBe(200);
    const rows = (await j(r)).texts.map((t: { row: string }) => t.row);
    for (const x of [bad1, bad2, bad3]) expect(rows).not.toContain(x.row);
    expect(rows).not.toContain('');
  });
  it('newest first, capped at 200, truncated true over the cap', async () => {
    // R-L1 M5: one row per day for 205 days (newer than every row seeded above), so a wrong sort or the wrong 200 kept cannot pass
    const made: string[] = [];
    for (let i = 0; i < 205; i++) made.push((await seed({ resultAt: new Date(Date.UTC(2027, 0, 1, 12) + i * 86400e3).toISOString() })).row);
    const r = await j(await post(req));
    expect(r.texts).toHaveLength(200);
    expect(r.truncated).toBe(true);
    expect(r.texts.map((t: { row: string }) => t.row)).toEqual(made.slice(5).reverse()); // newest first; the 5 oldest are the ones dropped
    const days = r.texts.map((t: { ymd: string }) => t.ymd);
    expect(days).toEqual([...days].sort().reverse());
    expect(new Set(days).size).toBe(200);
  });
});
