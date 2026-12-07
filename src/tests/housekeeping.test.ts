// L1 T11 (F-03, spec 2.4/2.6): housekeeping runs named jobs in order, each guarded; notices older than 30 days go.
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { AddressInfo } from 'node:net';
import { makeSyncService } from '../services/sync.service';
import {
  InMemorySettingsRepository, InMemoryStudentRepository, InMemoryUserRepository,
} from '../repositories/in-memory';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { buildContainer } from '../container';
import { buildRoutes } from '../api/http/router';
import { createApp } from '../api/http/express-adapter';
import { LINK_CONTRACT_VERSION } from '../core/link-contract';
import { feedNotice } from '../core/entities/notice';
import { makeSyncController } from '../api/controllers/sync.controller';

async function deps() {
  const link = new InMemoryLinkRepository(), settings = new InMemorySettingsRepository();
  const students = new InMemoryStudentRepository(), users = new InMemoryUserRepository();
  for (const r of [settings, students, users]) await r.init();
  return { link, settings, students, users };
}

afterEach(() => { vi.useRealTimers(); });

describe('housekeep: named jobs', () => {
  it('a failing link purge logs housekeep:link and the next job still runs', async () => {
    const d = await deps();
    d.link.housekeep = async () => { throw new Error('db down'); };
    const record = vi.fn(async () => {});
    const ran: string[] = [];
    const svc = makeSyncService({ ...d, errorLog: { record } as never, jobs: [{ name: 'notices', run: async () => { ran.push('notices'); } }] });
    await expect(svc.housekeep()).resolves.toBeUndefined();
    expect(ran).toEqual(['notices']);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith({ category: 'link', code: 'housekeep-failed', route: 'housekeep:link', count: 1 });
  });

  it('L2 T25: a throw in dncFeed leaves the link purges done and logs a count-only code', async () => {
    const d = await deps();
    let purged = 0;
    d.link.housekeep = async () => { purged++; };
    const record = vi.fn(async () => {});
    const svc = makeSyncService({ ...d, errorLog: { record } as never, jobs: [{ name: 'dncFeed', run: async () => { throw new Error('Sam Sample'); } }] });
    await svc.housekeep();
    expect(purged).toBe(1);
    expect(record).toHaveBeenCalledWith({ category: 'server', code: 'housekeep-failed', route: 'housekeep:dncFeed', count: 1 });
    expect(JSON.stringify(record.mock.calls)).not.toContain('Sam');
  });

  it('S5: a hung job is cut at 10 s; the next gets only what is left of 15 s; a job queued after that is skipped', async () => {
    vi.useFakeTimers();
    const d = await deps();
    const record = vi.fn(async () => {});
    const ran: string[] = [];
    const svc = makeSyncService({ ...d, errorLog: { record } as never, jobs: [
      { name: 'hang', run: () => new Promise(() => {}) },
      { name: 'second', run: async () => { ran.push('second'); } },
      { name: 'hang2', run: () => new Promise(() => {}) },
      { name: 'late', run: async () => { ran.push('late'); } },
    ] });
    let done = false;
    const p = svc.housekeep().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(done).toBe(true); // review S1: hang2 is cut at 15 s in total, not given its own 10 s
    await p;
    expect(ran).toEqual(['second']);
    expect(record).toHaveBeenCalledWith({ category: 'server', code: 'housekeep-failed', route: 'housekeep:hang', count: 1 });
    expect(record).toHaveBeenCalledWith({ category: 'server', code: 'housekeep-failed', route: 'housekeep:hang2', count: 1 });
    // L7 fixer (review-L7-T8 #1): a job left out by the budget is not silent; count only, the first one skipped names the route.
    expect(record).toHaveBeenCalledWith({ category: 'server', code: 'housekeep-skipped', route: 'housekeep:late', count: 1 });
  });
});

describe('POST /sync/alerts deletes notices older than 30 days (module off, VAPID unset)', () => {
  it('the old row goes, today\'s stays', async () => {
    const saved = process.env['LINK_SYNC_TOKEN'];
    const TOKEN = 'Tk_' + 'h7'.repeat(20);
    process.env['LINK_SYNC_TOKEN'] = TOKEN;
    const c = await buildContainer();
    const now = Date.now();
    const old = feedNotice({ kind: 'dnc', title: 't', body: 'b', toUserId: '00000000-0000-4000-8000-000000000001' }, new Date(now - 31 * 86_400_000));
    const fresh = feedNotice({ kind: 'dnc', title: 't', body: 'b', toUserId: '00000000-0000-4000-8000-000000000001' }, new Date(now));
    await c.repos.notices.add(old); await c.repos.notices.add(fresh);
    const server = createApp(buildRoutes(c.services), c.services.auth).listen(0);
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const r = await fetch(`${base}/sync/alerts`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ contractVersion: LINK_CONTRACT_VERSION, consoleId: '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a' }) });
      expect(r.status).toBe(200);
      expect((await c.repos.notices.findAll()).map((n) => n.id)).toEqual([fresh.id]);
    } finally {
      server.close();
      if (saved === undefined) delete process.env['LINK_SYNC_TOKEN']; else process.env['LINK_SYNC_TOKEN'] = saved;
    }
  });
});

// L7 T8 (G2-9): busRetention is the last housekeeping job; both alert triggers run it.
describe('L7 T8: busRetention job', () => {
  const T0 = '2020-01-01T00:00:00.000Z';
  const oldRun = (c: Awaited<ReturnType<typeof buildContainer>>, id: string) => c.repos.bus.insertRunIfAbsent({ id, serviceDate: '2020-01-03', version: 0,
    availablePoolLeaderIds: [], lockBy: null, lockUntil: null, lastChangeBy: null, lastChangeAt: null, undoSnapshot: null, undoUntil: null, createdAt: T0 });
  const BODY = { contractVersion: LINK_CONTRACT_VERSION, consoleId: '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a' };

  it('the console POST and the cron both remove a run older than 3 years', async () => {
    const c = await buildContainer();
    const ctl = makeSyncController({ sync: c.services.sync, reconcile: c.services.reconcile, nightSummary: c.services.nightSummary, alerts: c.services.alerts, autoRun: c.services.autoRun });
    await oldRun(c, 'old-1');
    await ctl.alerts({ body: BODY } as never);
    expect((await c.repos.bus.listRuns()).some((r) => r.id === 'old-1')).toBe(false);
    await oldRun(c, 'old-2');
    await ctl.alertsCron();
    expect((await c.repos.bus.listRuns()).some((r) => r.id === 'old-2')).toBe(false);
  });
  it('review-L7-T8 #3: a purge leaves one count-only Error log line (bus-retention), none when nothing went', async () => {
    const c = await buildContainer();
    const record = vi.spyOn(c.services.errorLog, 'record');
    await c.services.sync.housekeep();
    expect(record.mock.calls.some(([r]) => r.code === 'bus-retention')).toBe(false);
    await oldRun(c, 'old-3');
    await c.services.sync.housekeep();
    expect(record).toHaveBeenCalledWith({ category: 'server', code: 'bus-retention', route: 'housekeep:busRetention', count: 1 });
  });
  it('a throwing busRetention logs housekeep:busRetention, count only, and housekeeping still resolves', async () => {
    const c = await buildContainer();
    c.repos.bus.deleteRunsBefore = async () => { throw new Error('Sam Sample'); };
    const record = vi.spyOn(c.services.errorLog, 'record');
    await expect(c.services.sync.housekeep()).resolves.toBeUndefined();
    expect(record).toHaveBeenCalledWith({ category: 'server', code: 'housekeep-failed', route: 'housekeep:busRetention', count: 1 });
    expect(JSON.stringify(record.mock.calls)).not.toContain('Sam');
  });
});
