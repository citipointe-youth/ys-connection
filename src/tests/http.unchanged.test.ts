// Perf round item 15 (server half): a phone that sends back the ETag it holds gets an empty 304 while the reply would be
// the same, and the full reply the moment anything it may see differs. The server still builds and filters every reply.
import { describe, it, expect } from 'vitest';
import type { AddressInfo } from 'node:net';
import { startMemoryServer } from './helpers/memory-server';
import { door, linkWorld, checkInItem, ID } from './helpers/checkin-link';
import { createApp } from '../api/http/express-adapter';
import type { Route } from '../api/http/types';
import type { AuthService } from '../services/auth.service';
import { invalidateTrendsCache } from '../services/trends.service';
import { invalidateLgStatsCache } from '../services/lifegroup-stats.service';

// What the page sends: without max-age=0, fetch adds no-cache to a conditional request and the server answers 200.
const get = async (base: string, path: string, token: string, etag?: string) => {
  const r = await fetch(base + path, { headers: { authorization: `Bearer ${token}`, ...(etag ? { 'if-none-match': etag, 'cache-control': 'max-age=0' } : {}) } });
  return { status: r.status, etag: r.headers.get('etag')!, cache: r.headers.get('cache-control'), text: await r.text() };
};
const BATCH = '/batch?sections=atRisk,connections,leaders,lifegroupStats,overview,students,trends';

describe('unchanged replies', () => {
  it('/batch and list reads: 304 while unchanged, even after the figures are rebuilt; 200 after a change or for another login', async () => {
    const s = await startMemoryServer();
    try {
      const admin = await s.login('admin');
      const first = await get(s.base, BATCH, admin);
      expect(first.status).toBe(200);
      expect(first.etag).toBeTruthy();
      expect(first.cache).toBe('no-store'); // held by the page's own code only, never by the browser or a shared cache
      await new Promise((ok) => setTimeout(ok, 5));
      invalidateTrendsCache(); invalidateLgStatsCache(); // as after the 60 s cache, or on another server instance
      expect(await get(s.base, BATCH, admin, first.etag)).toMatchObject({ status: 304, text: '', cache: 'no-store' });

      for (const path of ['/students', '/leaders', '/connections', '/at-risk', '/trends', '/lifegroups/stats']) {
        const a = await get(s.base, path, admin);
        expect(a.etag, path).toBeTruthy();
        expect((await get(s.base, path, admin, a.etag)).status, path).toBe(304);
      }

      // permission filtering comes first: another login's copy is another reply
      const quad = await s.login((await s.c.repos.users.findAll()).find((u) => u.role === 'quad')!.email);
      expect((await get(s.base, BATCH, quad, first.etag)).status).toBe(200);

      await s.as('admin', 'POST', '/students', { firstName: 'Nia', lastName: 'Dummyton', gender: 'female', grade: 9 });
      const after = await get(s.base, BATCH, admin, first.etag);
      expect(after.status).toBe(200);
      expect(after.etag).not.toBe(first.etag);
      expect(after.text).toContain('Dummyton');
    } finally { await s.close(); }
  });

  it('/batch with a failed section is never answered 304, even when it fails the same way twice', async () => {
    const s = await startMemoryServer();
    try {
      const admin = await s.login('admin'), path = '/batch?sections=settings,bogus';
      const first = await get(s.base, path, admin);
      expect(JSON.parse(first.text).errors).toEqual({ bogus: 'unknown section' });
      expect((await get(s.base, path, admin, first.etag)).status).toBe(200);
    } finally { await s.close(); }
  });

  it('/link/checkin: 304 on a quiet list, 200 as soon as someone is checked in', async () => {
    const w = await linkWorld();
    const actor = door();
    const auth = { resolveToken: async () => actor } as unknown as AuthService;
    const route: Route = { method: 'GET', path: '/link/checkin', auth: true, allowCheckin: true, handler: (r) => w.svc.checkin(r.ctx!, r.query['serviceTime']) };
    const server = createApp([route], auth).listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const path = `/link/checkin?serviceTime=${ID.stTonight}`;
      const first = await get(base, path, 'door');
      expect((await get(base, path, 'door', first.etag)).status).toBe(304);
      await w.svc.batch(actor, { device: { id: 'dev-1', label: 'iPhone' }, sentAt: new Date().toISOString(), items: [checkInItem(ID.pAmy)] });
      expect((await get(base, path, 'door', first.etag)).status).toBe(200);
    } finally { server.close(); }
  });
});
