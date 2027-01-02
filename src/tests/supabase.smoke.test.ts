// Y4-5: the real-database smoke test. About 209 of 280 production SQL statements never ran in a test (the rest of the
// suite is in-memory). Skipped unless LINK_TEST_DATABASE_URL is set: CI's throwaway Postgres sets it, nothing else does.
// It builds the real container on that database, seeds the demo data, calls every GET as admin and a few writes, and
// expects no 5xx. Last on purpose: the attendance import replaces the students.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { Container } from '../container';

const URL_ = process.env['LINK_TEST_DATABASE_URL'];
const NOW = new Date(Date.now() + 10 * 3600_000).toISOString().slice(0, 16); // Brisbane local time (the Bus clock check allows 36 h)

describe.skipIf(!URL_)('real-database smoke (CI Postgres only, never prod)', () => {
  let server: Server; let base = ''; let token = ''; let studentId = '';
  let getPaths: string[] = []; let c: Container;
  const call = async (method: string, path: string, body?: unknown) => {
    const p = path.startsWith('/bus') ? `${path}${path.includes('?') ? '&' : '?'}now=${NOW}` : path;
    const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body) });
    return r.status;
  };

  beforeAll(async () => {
    if (!/@(localhost|127\.0\.0\.1)[:/]/.test(URL_!)) throw new Error('smoke test: LINK_TEST_DATABASE_URL must be a local Postgres');
    process.env['FIELD_ENCRYPTION_KEY'] ??= Buffer.alloc(32, 7).toString('base64'); // required under PERSISTENCE=supabase
    process.env['PERSISTENCE'] = 'supabase';
    process.env['DATABASE_URL'] = URL_;
    vi.resetModules(); // src/config/env.ts reads both at import
    const { buildContainer } = await import('../container');
    const { buildRoutes } = await import('../api/http/router');
    const { createApp } = await import('../api/http/express-adapter');
    const { seedDemoData } = await import('../seed');
    c = await buildContainer();
    const pw = await seedDemoData(c.repos);
    if (!pw) throw new Error('smoke test: the database already has users; it needs a fresh one');
    const s = await c.repos.settings.getSettings();
    await c.repos.settings.updateSettings({ ministryConfig: { ...s.ministryConfig,
      modules: { ...s.ministryConfig.modules, busMinistry: true, notices: 'on' } } } as any);
    server = createApp(buildRoutes(c.services), c.services.auth).listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin', password: pw }) });
    token = ((await r.json()) as { token?: string }).token ?? '';
    if (!token) throw new Error('smoke test: login failed (a run of 401s would pass as "below 500")');
    // Same route loop as phone-scope-sweep.test.ts: every GET, each :param tried with one student id, one leader id, 2026.
    const ids = [(await c.repos.students.findAll())[0]!.id, (await c.repos.leaders.findAll())[0]!.id];
    const out = new Set<string>();
    for (const rt of buildRoutes(c.services)) {
      if (rt.method !== 'GET' || rt.cron || rt.sync) continue; // token-gated routes answer 503 by design while their secret is unset
      if (!rt.path.includes(':')) { out.add(rt.path); continue; }
      for (const id of rt.path.includes(':year') ? ['2026'] : ids) out.add(rt.path.replace(/:[A-Za-z]+/g, id));
    }
    getPaths = [...out];
    studentId = ids[0]!;
  }, 60_000);
  afterAll(() => { server?.close(); });

  it('every GET answers below 500', async () => {
    expect(getPaths.length).toBeGreaterThan(50);
    const bad: string[] = []; let ok = 0;
    for (const p of getPaths) { const st = await call('GET', p); if (st >= 500) bad.push(`${st} ${p}`); if (st === 200) ok++; }
    expect(bad).toEqual([]);
    expect(ok).toBeGreaterThan(getPaths.length / 2); // a run of 401s or 404s is not a smoke test
  }, 120_000);

  it('three writes answer 2xx: bus rider, notice, attendance import', async () => {
    const rider = await call('POST', '/bus/riders', { studentId, newAddress: { label: 'Home', address: '1 Sample St, Dummyton', placeId: 'fake:smoke' } });
    const notice = await call('POST', '/notices', { title: 'Smoke', body: 'Smoke test notice', recipients: ['b79'] });
    const imp = await call('POST', '/import/csv', { filename: 'smoke.csv',
      rows: [{ first_name: 'Sample', last_name: 'Codeman', gender: 'male', grade: 9, '2026-02-06': 'Y' }] });
    // 2xx, not just below 500: a 4xx means the write SQL never ran. If one 4xxs for a real reason, fix the payload.
    for (const st of [rider, notice, imp]) { expect(st).toBeGreaterThanOrEqual(200); expect(st).toBeLessThan(300); }
  }, 60_000);

  // X2 (0081): what memory mode cannot show about an attendance import. Runs after the import above (one service row saved).
  it('a group import, then one file of each kind over the link, and the same upload again', async () => {
    const groups = [{ name: 'Grade 9 Girls', meetings: ['2026-11-04'], members: [{ first_name: 'Ava', last_name: 'Sample', attendance: [true] }] }];
    expect(await call('POST', '/import/group-csv', { filename: 'smoke-groups.csv', groups })).toBe(200);

    const key = process.env['LINK_SYNC_TOKEN'];
    process.env['LINK_SYNC_TOKEN'] = 'Sm' + 'k7'.repeat(20); // made up
    const consoleId = randomUUID();
    // Faked, not claimed: the link repository suite shares this database and wants link_console empty.
    const known = vi.spyOn(c.repos.link, 'listConsoles').mockResolvedValue([{ consoleId }] as never);
    try {
      const post = async (path: string, body: object) => {
        const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env['LINK_SYNC_TOKEN']}` },
          body: JSON.stringify({ contractVersion: 1, consoleId, ...body }) });
        return { status: r.status, body: (await r.json()) as Record<string, unknown> };
      };
      const files = [
        { type: 'service', csv: 'First Name,Last Name,Gender,School Grade,2026-10-30,2026-11-06\nAva,Sample,Female,9,Y,N\nBen,Dummyton,Male,10,Y,Y\n' },
        { type: 'groups', csv: 'Name,04/11/2026,11/11/2026\nGrade 9 Girls,,\n"Sample, Ava",Y,N\n"Codeman (leader), Cass",Y,Y\n' },
      ];
      for (const f of files) {
        const uploadId = randomUUID(), send = { uploadId, ...f, filename: 'smoke-link.csv', byHand: false };
        const first = await post('/sync/import', send);
        expect(first).toMatchObject({ status: 200, body: { repeat: false, skipped: 0, collisions: 0 } });
        const saved = (await c.repos.imports.findAll()).length;
        expect(await post('/sync/import', send)).toEqual(first);
        expect(await c.repos.imports.findAll()).toHaveLength(saved);
        const { repeat: _r, ...counts } = first.body;
        expect((await post('/sync/import/status', { uploadId })).body).toEqual({ landed: true, ...counts });
      }
    } finally { known.mockRestore(); if (key === undefined) delete process.env['LINK_SYNC_TOKEN']; else process.env['LINK_SYNC_TOKEN'] = key; }
  }, 120_000);

  it('two imports at once: one lands, the other is IMPORT_BUSY, and the new student is there once', async () => {
    const admin = { id: 'u-smoke', role: 'admin', displayName: 'Smoke', grade: null, quad: null } as const;
    const send = (grade: number) => c.services.importService.importServiceCsv(admin,
      [{ first_name: 'Overlap', last_name: 'Sample', gender: 'male', grade, '2026-11-06': 'Y' }], `smoke-${grade}.csv`);
    const before = (await c.repos.imports.findAll()).length;
    const done = await Promise.allSettled([send(9), send(10)]); // both take their stamp before either can save
    expect(done.map((d) => (d.status === 'fulfilled' ? 'landed' : (d.reason as { code?: string }).code)).sort()).toEqual(['IMPORT_BUSY', 'landed']);
    expect(await c.repos.imports.findAll()).toHaveLength(before + 1);
    const overlap = async () => (await c.repos.students.findAll()).filter((s) => s.firstName === 'Overlap').length;
    expect(await overlap()).toBe(1);

    // And with the other import certainly still writing: its transaction holds the lock on the pool's other connection.
    const { getSqlClient } = await import('../repositories/supabase/index');
    const { bindImportRepos } = await import('../repositories/supabase/with-transaction');
    await getSqlClient().begin(async (tx) => {
      expect(await bindImportRepos(tx as never).imports.tryLock()).toBe(true);
      await expect(send(11)).rejects.toMatchObject({ code: 'IMPORT_BUSY' });
    });
    expect(await c.repos.imports.findAll()).toHaveLength(before + 1);
    expect((await send(11)).studentsAdded).toBe(0); // the lock went with the transaction
    expect(await overlap()).toBe(1);
  }, 120_000);
});
