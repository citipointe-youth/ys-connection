// CI-W1 (name header at the adapter), CI-W2 (cancel and undo rows keep the door name).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { Route } from '../api/http/types';
import type { AuthService } from '../services/auth.service';
import type { Actor } from '../core/entities/user';
import { createApp } from '../api/http/express-adapter';
import { busFixture } from './helpers/bus-fixtures';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { serviceDay } from '../services/link-rules';
import type { BusCtx } from '../services/bus.service';
import { actor, door, linkWorld, checkInItem, oneItem, ID, DEV, nid } from './helpers/checkin-link';

// One world for the HTTP half: the real link service behind a real adapter, tokens resolve to a door or a leader login.
let server: Server, base = '', world: Awaited<ReturnType<typeof linkWorld>>;
const errorRows: unknown[] = [];
beforeAll(async () => {
  world = await linkWorld();
  const routes: Route[] = [
    { method: 'POST', path: '/link/batch', auth: true, allowCheckin: true, scope: { by: 'service', why: 'test' }, handler: (r) => world.svc.batch(r.ctx, r.body) },
    { method: 'GET', path: '/link/status', auth: true, allowCheckin: true, handler: (r) => world.svc.status(r.ctx) },
    { method: 'POST', path: '/auth/logout', auth: true, allowCheckin: true, scope: { by: 'service', why: 'test' }, handler: async () => ({ ok: true }) },
    { method: 'POST', path: '/link/other', auth: true, scope: { by: 'service', why: 'test' }, handler: async () => ({ ok: true }) },
  ];
  const doorActor = actor(ID.door, 'checkin', { displayName: 'Door login' });
  const leaderActor = actor(ID.leader, 'leader', { displayName: 'Real Leader', leaderId: ID.lCody });
  const auth = { resolveToken: async (t: string): Promise<Actor | null> => (t === 'door' ? doorActor : t === 'leader' ? leaderActor : null) } as unknown as AuthService;
  server = createApp(routes, auth, undefined, { record: async (row: unknown) => { errorRows.push(row); } } as never).listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

const post = (path: string, token: string, headers: Record<string, string>, body: unknown = {}) => fetch(base + path,
  { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const logRows = async () => world.link.listLog({ from: '2026-01-01', to: '2027-01-01', limit: 100 });

describe('CI-W1 X-Door-Name', () => {
  it('Sample%20T: the door check-in is logged under "Sample T (check-in login)"', async () => {
    const item = checkInItem();
    const r = await post('/link/batch', 'door', { 'x-door-name': 'Sample%20T' }, { device: DEV, items: [item] });
    expect(r.status).toBe(200);
    const rows = (await logRows()).filter((x) => x.event === 'checkIn');
    expect(rows.map((x) => x.leaderName)).toEqual(['Sample T (check-in login)']);
    const outbox = await world.link.getAction(item.id);
    expect(outbox!.leaderName).toBe('Sample T (check-in login)');
  });
  it('a leader token with the header (even an undecodable one) keeps its own name: the header is ignored', async () => {
    for (const hv of ['Sample%20T', '%E0%A4%A']) {
      const r = await post('/link/batch', 'leader', { 'x-door-name': hv }, { device: DEV, items: [checkInItem(ID.pBen)] });
      expect(r.status).toBe(200);
    }
    const mine = (await logRows()).filter((x) => x.userId === ID.leader);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.map((x) => x.leaderName)).not.toContain(expect.stringContaining('check-in login'));
  });
  it('an undecodable header (%E0%A4%A), a missing one on a write, and an empty one are 400 "Enter your name"; no error-log row', async () => {
    for (const headers of [{ 'x-door-name': '%E0%A4%A' }, {}, { 'x-door-name': '' }, { 'x-door-name': '%20%20' }]) {
      const r = await post('/link/batch', 'door', headers as Record<string, string>, { device: DEV, items: [checkInItem(ID.pZara)] });
      expect([JSON.stringify(headers), r.status]).toEqual([JSON.stringify(headers), 400]);
      expect(((await r.json()) as { message: string }).message).toBe('Enter your name');
    }
    expect(errorRows).toEqual([]);
  });
  it('60 characters are accepted, 61 refused; a markup character is refused', async () => {
    const at = (n: number) => post('/link/batch', 'door', { 'x-door-name': encodeURIComponent('a'.repeat(n)) }, { device: DEV, items: [checkInItem(ID.pZara)] });
    expect((await at(60)).status).toBe(200);
    expect((await at(61)).status).toBe(400);
    expect((await post('/link/batch', 'door', { 'x-door-name': encodeURIComponent('<b>x') }, { device: DEV, items: [checkInItem(ID.pZara)] })).status).toBe(400);
  });
  it('a non-ASCII name works end to end', async () => {
    const r = await post('/link/batch', 'door', { 'x-door-name': encodeURIComponent('Sämple H') }, { device: DEV, items: [checkInItem(ID.pZara)] });
    expect(r.status).toBe(200);
    expect((await logRows()).map((x) => x.leaderName)).toContain('Sämple H (check-in login)');
  });
  it('reads need no name; sign-out works without one; an unflagged route is still 403 before the name is looked at', async () => {
    const get = await fetch(`${base}/link/status`, { headers: { authorization: 'Bearer door' } });
    expect(get.status).toBe(200);
    expect((await post('/auth/logout', 'door', {})).status).toBe(200);
    expect((await post('/link/other', 'door', { 'x-door-name': 'Sample%20T' })).status).toBe(403);
  });
});

describe('CI-W1 the door name reaches Bus', () => {
  it('bus: a lift by the door login stamps the run with the door name (lastChangeBy)', async () => {
    const link = new InMemoryLinkRepository();
    await link.addRoster([{ personId: 'p1', firstName: 'Casey', lastName: 'Sample', gender: null, grade: 9, kind: 'student' as const }]);
    await link.setMatches([{ personId: 'p1', studentId: 's1', match: 'manual' as const }]);
    const server = serviceDay(new Date(), 'Australia/Brisbane'); // the door's "tonight" is the server day; the bus night comes from localNow (a Friday)
    await link.replaceMirror('services', ['2026-10-09', server].map((ymd, i) => ({ serviceTimeId: `st${i}`, serviceId: `sv${i}`, name: 'Youth', startsAt: `${ymd}T09:00:00.000Z`,
      ymd, rooms: [], checkedIn: [{ personId: 'p1', roomId: 'r1' }] })) as never, { takenAt: '2026-10-09T08:00:00.000Z', consoleId: 'c1' });
    const g = await busFixture({ link });
    const ctx = { ...g.ctx('checkin', null), actor: { ...g.ctx('checkin').actor, displayName: 'Sample T (check-in login)', leaderId: null } } as BusCtx;
    const res = await g.svc.lift(ctx, { personId: 'p1', lift: true, newAddress: { label: 'Home', address: '1 Sample St, Dummyton', placeId: 'fake:s1' } });
    expect(res).toMatchObject({ ok: true });
    expect((await g.svc.getRun(g.admin)).run.lastChangeBy).toBe('Sample T (check-in login)');
  });
});

describe('CI-W2 cancel and undo rows keep the door name', () => {
  it('cancel and undo by checkin log the door name, not null; another role keeps its own leader name', async () => {
    const w = await linkWorld();
    const d = door('Sam K (check-in login)');
    const a = checkInItem(ID.pAmy);
    await oneItem(w.svc, d, a);
    expect(await oneItem(w.svc, d, { kind: 'cancel', id: a.id, leaderId: null })).toMatchObject({ outcome: 'cancelled' });
    const b = checkInItem(ID.pBen);
    await oneItem(w.svc, d, b);
    const un = await oneItem(w.svc, d, { kind: 'undo', id: b.id, leaderId: null, newId: nid() });
    expect(un.outcome).toBe('cancelled'); // still pending: undo cancels it
    const rows = await w.link.listLog({ from: '2026-01-01', to: '2027-01-01', limit: 100 });
    expect(rows.filter((x) => x.event === 'cancel' || x.event === 'undo').map((x) => x.leaderName)).toEqual(['Sam K (check-in login)', 'Sam K (check-in login)']);
    // a leader login: unchanged (its bound leader's name)
    const l = actor(ID.leader, 'leader', { leaderId: ID.lCody });
    const c = checkInItem(ID.pZara);
    await oneItem(w.svc, l, c);
    await oneItem(w.svc, l, { kind: 'cancel', id: c.id, leaderId: ID.lCody });
    const after = await w.link.listLog({ from: '2026-01-01', to: '2027-01-01', limit: 100 });
    expect(after.filter((x) => x.event === 'cancel' && x.userId === ID.leader).map((x) => x.leaderName)).toEqual(['Cody Codeman']);
  });
});
