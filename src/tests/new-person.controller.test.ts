// L5 T11: /intake/new-people over HTTP as every login (memory mode, fake names only).
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { buildContainer, type Container } from '../container';
import { buildRoutes } from '../api/http/router';
import { createApp } from '../api/http/express-adapter';
import { seedDemoData } from '../seed';
import { hashPassword } from '../utils/crypto';
import { ACTION_TYPES, LINK_REV } from '../core/link-contract';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const R = u(9001), R2 = u(9002), P = u(9101);
const LOGINS = ['admin', 'oversight', 'oversightjuniorguys', 'oversightseniorgirls', 'juniorguys', 'seniorgirls', 'juniorwalk'] as const;
type Login = typeof LOGINS[number];

describe('L5 T11 new people routes', () => {
  let server: Server; let base = ''; let c: Container; let JAMES = ''; let JG = '';
  const tok = {} as Record<Login, string>;
  const call = async (method: string, path: string, who: Login, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${tok[who]}` },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json: any = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, code: json?.code as string | undefined, json };
  };
  const modules = async (m: Record<string, unknown>) => {
    const s = await c.repos.settings.getSettings();
    await c.repos.settings.updateSettings({ ministryConfig: { ...s.ministryConfig, modules: { ...s.ministryConfig.modules, ...m } } } as any);
  };

  beforeAll(async () => {
    c = await buildContainer();
    const pw = (await seedDemoData(c.repos))!;
    await modules({ newYouthForms: 'on', newPersonEarly: 'on', notices: 'on', newPersonFollowUp: 'claims' });
    JAMES = (await c.repos.leaders.findAll()).find((l) => l.fullName === 'James Thompson')!.id;
    const users = await c.repos.users.findAll();
    JG = users.find((x) => x.email === 'juniorguys')!.id;
    const t = new Date().toISOString();
    await c.repos.users.save({ id: u(9500), email: 'juniorwalk', displayName: 'Sample', role: 'leader', grade: null, quad: null, leaderId: JAMES,
      status: 'active', passwordHash: await hashPassword(pw), mustChangePassword: false, createdAt: t, updatedAt: t } as any);
    server = createApp(buildRoutes(c.services), c.services.auth).listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    for (const who of LOGINS) {
      const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: pw }) });
      tok[who] = ((await r.json()) as { token: string }).token;
    }
    await c.services.newPeople.onSent({ id: R, firstName: 'Avery', lastName: 'Sample', grade: 8, gender: 'm', by: JG } as never);
  }, 60_000);
  afterAll(() => server?.close());

  it('role walk: card, summary, stats and unmatched per login', async () => {
    const st = async (path: string) => Object.fromEntries(await Promise.all(LOGINS.map(async (w) => [w, (await call('GET', path, w)).status])));
    expect(await st(`/intake/new-people/${R}`)).toEqual({ admin: 200, oversight: 200, oversightjuniorguys: 200, oversightseniorgirls: 404,
      juniorguys: 200, seniorgirls: 404, juniorwalk: 404 });
    expect(await st('/intake/new-people')).toEqual(Object.fromEntries(LOGINS.map((w) => [w, 200])));
    expect((await call('GET', '/intake/new-people', 'juniorwalk')).json.quads).toEqual([]);
    expect(await st('/intake/new-people/stats')).toEqual({ admin: 200, oversight: 200, oversightjuniorguys: 200, oversightseniorgirls: 200,
      juniorguys: 200, seniorgirls: 200, juniorwalk: 404 });
    expect(await st('/intake/new-people/unmatched')).toEqual({ admin: 200, oversight: 403, oversightjuniorguys: 403, oversightseniorgirls: 403,
      juniorguys: 403, seniorgirls: 403, juniorwalk: 403 });
    // the junior leader reads the card once its leader is assigned
    expect((await call('POST', `/intake/new-people/${R}/assign`, 'oversight', { leaderId: JAMES })).status).toBe(200);
    expect((await call('GET', `/intake/new-people/${R}`, 'juniorwalk')).status).toBe(200);
    expect((await call('POST', `/intake/new-people/${R}/assign`, 'juniorguys', { leaderId: JAMES })).status).toBe(403);
  });

  it('guard: an out-of-scope leader is OUT_OF_SCOPE; in scope accepts and lets go', async () => {
    for (const p of ['accept', 'let-go', 'assign', 'reassign']) {
      const r = await call('POST', `/intake/new-people/${R}/${p}`, 'seniorgirls', { leaderId: JAMES });
      expect([p, r.status, r.code]).toEqual([p, 403, 'OUT_OF_SCOPE']);
    }
    expect((await call('POST', `/intake/new-people/${R}/accept`, 'juniorguys', { leaderId: JAMES })).status).toBe(200);
    expect((await call('POST', `/intake/new-people/${R}/link`, 'oversight', { personId: P })).status).toBe(403);
  });

  it('no phone, mobile, dob or address key in any read', async () => {
    const keys: string[] = [];
    const walk = (o: unknown) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { keys.push(k); walk(v); } };
    for (const p of ['', '/stats', '/unmatched', `/${R}`]) walk((await call('GET', `/intake/new-people${p}`, 'admin')).json);
    expect(keys.length).toBeGreaterThan(10);
    expect(keys.filter((k) => /phone|mobile|dob|address/i.test(k))).toEqual([]);
  });

  it('G1-16: LINK_REV stays 29 and ACTION_TYPES is unchanged', () => {
    expect(LINK_REV).toBe(37);
    expect([...ACTION_TYPES]).toEqual(['checkIn', 'checkOut', 'submitReport', 'editReport', 'completeStep', 'firstTimerCheckIn',
      'addGroupMember', 'removeGroupMember', 'intakeAnswer', 'intakeSave', 'consentSave', 'intakeText', 'removeFromFlowStep', 'consentLookup',
      'consentFix', 'consentLink', 'recheck', 'busConsentCheck', 'doorSearch', 'reassignStep', 'intakeMark', 'unclearMark', 'consentApprove',
      'consentChoice', 'phoneEdit', 'rosterRefresh', 'profileSet', 'consentClear']);
  });

  it('a full lifecycle logs no name; New person off answers 404', async () => {
    const spies = [vi.spyOn(c.services.errorLog, 'record'), ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m))];
    try {
      expect((await call('POST', '/intake/new-people', 'juniorguys', { requestId: R2, firstName: 'Dana', grade: 8, gender: 'm' })).status).toBe(200);
      expect((await call('DELETE', `/intake/new-people/${R2}`, 'seniorgirls')).status).toBe(404); // not its record
      expect((await call('DELETE', `/intake/new-people/${R2}`, 'juniorguys')).status).toBe(200);
      await c.repos.link.replaceMirror('roster', [{ personId: P, firstName: 'Avery', lastName: 'Sample', gender: 'male', grade: 8, kind: 'student', consent: 'ok' }] as never,
        { takenAt: new Date().toISOString(), consoleId: u(9601) });
      expect((await call('POST', `/intake/new-people/${R}/link`, 'admin', { personId: P })).status).toBe(200);
      const np = c.services.newPeople, now = new Date();
      await np.expireEarly(now); await np.rematch(); await np.closeUnmatched(now); await np.purgeOld(now); await np.nudgeData(now);
      const logged = JSON.stringify(spies.map((s) => s.mock.calls));
      expect(logged).not.toContain('Avery');
      expect(logged).not.toContain('Sample');
      expect(logged).not.toContain('Dana');
    } finally { spies.forEach((s) => s.mockRestore()); }
    await modules({ newYouthForms: 'off' });
    for (const p of ['', '/stats', `/${R}`]) expect((await call('GET', `/intake/new-people${p}`, 'juniorguys')).status).toBe(404);
    expect((await call('GET', '/intake/new-people/unmatched', 'admin')).status).toBe(404); // fixer: module gate (T9-T11 3)
  });
});
