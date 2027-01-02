// X2 Y3 fix: the importer reads for itself. container.ts lets concurrent callers share one table read (dedupeReads); an importer that
// joined a read begun before the last import would pass the stamp check on old rows and add the same student twice.
// The real container, dedupeReads and bindImportRepos; only the Supabase repositories answer from memory. Made-up people only.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import type { Actor } from '../core/entities/user';

const h = vi.hoisted(() => ({ stores: {} as Record<string, any>, onBegin: undefined as undefined | (() => void) }));
vi.mock('../repositories/supabase/client', async (original) => ({ ...(await original<object>()),
  getSqlClient: () => Object.assign(async () => [], { begin: async (fn: (tx: unknown) => unknown) => { h.onBegin?.(); return fn({}); } }) }));

const ADMIN: Actor = { id: 'u-admin', role: 'admin', displayName: 'Admin', grade: null, quad: null };
const ROWS = [{ first_name: 'Ava', last_name: 'Sample', gender: 'Female', grade: 9, '2026-11-06': true }];
const GROUPS = { groups: [{ name: 'Grade 9 Girls', meetings: ['2026-11-04'], members: [{ first_name: 'Ava', last_name: 'Sample', attendance: [true] }] }] };
const saved = { PERSISTENCE: process.env['PERSISTENCE'], FIELD_ENCRYPTION_KEY: process.env['FIELD_ENCRYPTION_KEY'] };
let c: Awaited<ReturnType<typeof import('../container').buildContainer>>;
let release: () => void;

beforeAll(async () => {
  process.env['PERSISTENCE'] = 'supabase'; // config/env.ts reads it at import
  process.env['FIELD_ENCRYPTION_KEY'] = Buffer.alloc(32, 7).toString('base64');
  vi.resetModules();
  const db = await import('../repositories/supabase/index'), mem = await import('../repositories/in-memory');
  const { buildContainer } = await import('../container');
  /** Every instance of the class answers from one memory store, as they all would from one database; dedupeReads still wraps only its instance. */
  const back = (name: string, Repo: { prototype: object }, store: any) => {
    h.stores[name] = store;
    for (let o = store; o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const m of Object.getOwnPropertyNames(o)) {
      if (m !== 'constructor' && typeof store[m] === 'function') (Repo.prototype as any)[m] = (...a: unknown[]) => store[m](...a);
    }
  };
  back('students', db.SupabaseStudentRepository, new mem.InMemoryStudentRepository());
  back('leaders', db.SupabaseLeaderRepository, new mem.InMemoryLeaderRepository());
  back('serviceSessions', db.SupabaseServiceSessionRepository, new mem.InMemoryServiceSessionRepository());
  back('serviceAttendance', db.SupabaseServiceAttendanceRepository, new mem.InMemoryServiceAttendanceRepository());
  back('lifegroups', db.SupabaseLifegroupRepository, new mem.InMemoryLifegroupRepository());
  back('lifegroupWeeks', db.SupabaseLifegroupWeekRepository, new mem.InMemoryLifegroupWeekRepository());
  back('lifegroupAttendance', db.SupabaseLifegroupAttendanceRepository, new mem.InMemoryLifegroupAttendanceRepository());
  back('lifegroupLeaderAttendance', db.SupabaseLifegroupLeaderAttendanceRepository, new mem.InMemoryLifegroupLeaderAttendanceRepository());
  back('imports', db.SupabaseImportRepository, new mem.InMemoryImportRepository());
  back('settings', db.SupabaseSettingsRepository, new mem.InMemorySettingsRepository());
  back('link', db.SupabaseLinkRepository, new mem.InMemoryLinkRepository({ studentExists: async () => true }));
  c = await buildContainer();
}, 60_000); // loads the whole app
afterAll(() => { for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
beforeEach(() => {
  // The step after an import reads through the shared repositories; it is not what is tested here.
  vi.spyOn(c.services.bus, 'linkGuestsAfterImport').mockResolvedValue(undefined as never);
  vi.spyOn(c.services.reconcile, 'run').mockResolvedValue(undefined as never);
  vi.spyOn(c.services.reconcile, 'rematch').mockResolvedValue(undefined as never);
});
afterEach(() => { h.onBegin = undefined; release(); vi.restoreAllMocks(); });

/** Another request starts this read now: it holds today's rows and answers only on release(). */
function startSharedRead(repo: string, method: string) {
  const store = h.stores[repo], real = store[method].bind(store);
  const held = new Promise<void>((r) => { release = r; });
  vi.spyOn(store, method).mockImplementationOnce(async () => { const old = await real(); await held; return old; });
  const both = [(c.repos as any)[repo][method](), (c.repos as any)[repo][method]()];
  expect(store[method]).toHaveBeenCalledTimes(1); // the real dedupeReads: the second caller joined the first
  return Promise.all(both);
}
const inTime = <T>(p: Promise<T>) => Promise.race([p, new Promise<string>((r) => setTimeout(() => r('waited on the shared read'), 1000))]);

describe('the importer never joins a read another request began', () => {
  it('a read begun before import A saved, still running when import B reads: B sees the student A added', async () => {
    h.onBegin = () => { h.onBegin = undefined; void startSharedRead('students', 'findAllWithGraduated'); }; // A has read and is about to save
    await c.services.importService.importServiceCsv(ADMIN, ROWS, 'a.csv');
    const b = c.services.importService.importServiceCsv(ADMIN, ROWS, 'b.csv');
    setTimeout(release, 20);
    expect(await b).toMatchObject({ studentsAdded: 0, studentsUpdated: 1 });
    expect(await h.stores['students'].findAllWithGraduated()).toHaveLength(1);
  });

  it.each([['students', 'findAllWithGraduated'], ['serviceSessions', 'findAll'], ['lifegroupWeeks', 'findAll'], ['lifegroupAttendance', 'findAll'],
    ['settings', 'getSettings'], ['link', 'groups']])('container wiring: %s.%s is the importer\'s own', async (repo, method) => {
    const shared = startSharedRead(repo, method);
    expect(await inTime(c.services.importService.importServiceCsv(ADMIN, ROWS, 's.csv'))).toMatchObject({ type: 'service' });
    expect(await inTime(c.services.importService.importGroupCsv(ADMIN, GROUPS, 'g.csv'))).toMatchObject({ type: 'lifegroup' });
    release(); await shared;
  });
});
