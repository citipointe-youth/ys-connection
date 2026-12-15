// L5 T8: the five new person jobs follow L1's housekeeping jobs, in order (L5-design 5.9).
import { describe, it, expect, vi } from 'vitest';
import type { HousekeepJob, SyncDeps } from '../services/sync.service';

const seen = vi.hoisted(() => ({ deps: null as unknown }));
vi.mock('../services/sync.service', async (orig) => {
  const m = await orig<typeof import('../services/sync.service')>();
  return { ...m, makeSyncService: (d: SyncDeps) => { seen.deps = d; return m.makeSyncService(d); } };
});
import { buildContainer } from '../container';
import { makeSyncService } from '../services/sync.service';
import { InMemoryLinkRepository } from '../repositories/in-memory/link.repository';
import { InMemorySettingsRepository, InMemoryStudentRepository, InMemoryUserRepository } from '../repositories/in-memory';

describe('L5 T8 housekeeping jobs', () => {
  it('the five jobs follow L1\'s jobs in order', async () => {
    await buildContainer();
    expect(((seen.deps as SyncDeps).jobs ?? []).map((j) => j.name))
      .toEqual(['notices', 'dncFeed', 'newp-expire', 'newp-close', 'newp-purge', 'newp-rematch', 'newp-picks', 'newp-nudge', 'busRetention']); // L7 merge: busRetention stays last
  });

  it('a throwing newp-expire does not stop newp-rematch', async () => {
    const ran: string[] = [];
    const jobs: HousekeepJob[] = [{ name: 'newp-expire', run: async () => { throw new Error('x'); } }, { name: 'newp-rematch', run: async () => { ran.push('rematch'); } }];
    const record = vi.fn(async () => {});
    const settings = new InMemorySettingsRepository(); await settings.init();
    const svc = makeSyncService({ link: new InMemoryLinkRepository(), settings, students: new InMemoryStudentRepository(), users: new InMemoryUserRepository(),
      errorLog: { record } as never, jobs });
    await svc.housekeep();
    expect(ran).toEqual(['rematch']);
    expect(record).toHaveBeenCalledWith({ category: 'server', code: 'housekeep-failed', route: 'housekeep:newp-expire', count: 1 });
  });
});
