// X2 Y2: every import keeps its fingerprint and its result, and never overwrites an import that ran while it was reading. Made-up people only.
import { createHash } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { importFingerprint, makeImportService } from '../services/import.service';
import { SupabaseImportRepository } from '../repositories/supabase/supabase.attendance';
import {
  InMemoryStudentRepository, InMemoryLeaderRepository, InMemoryServiceSessionRepository, InMemoryServiceAttendanceRepository,
  InMemoryLifegroupRepository, InMemoryLifegroupWeekRepository, InMemoryLifegroupAttendanceRepository, InMemoryImportRepository,
  InMemorySettingsRepository,
} from '../repositories/in-memory';
import type { Actor } from '../core/entities/user';
import type { ImportRecord } from '../core/entities/attendance';

const ADMIN: Actor = { id: 'u-admin', role: 'admin', displayName: 'Admin', grade: null, quad: null };
const ID = 'b0000000-0000-4000-8000-000000000001';
const BUSY = { code: 'IMPORT_BUSY', statusCode: 409, message: 'Another import just ran. Choose the file again.' };

const ROWS = [
  { first_name: 'Ava', last_name: 'Sample', gender: 'Female', grade: 9, '2026-11-06': true },
  { first_name: 'Ava', last_name: 'Sample', gender: 'Female', grade: 9, '2026-11-06': false }, // shares a name: one collision
  { first_name: 'Ben', last_name: '', gender: 'Male', grade: 9, '2026-11-06': true }, // skipped
];
const GROUPS = { groups: [{ name: 'Grade 9 Girls', meetings: ['2026-11-04'], members: [{ first_name: 'Ava', last_name: 'Sample', attendance: [true] }] }] };
const OTHER: ImportRecord = { id: 'b0000000-0000-4000-8000-0000000000ff', type: 'service', filename: 'other.csv', fileHash: '', rowCount: 1, sessionsAdded: 1,
  studentsAdded: 0, studentsUpdated: 0, status: 'ok', errorMessage: null, importedAt: '2099-01-01T00:00:00.000Z', importedBy: 'u-admin' };

async function setup(sql: unknown = null) {
  const r = {
    students: new InMemoryStudentRepository(), sessions: new InMemoryServiceSessionRepository(), attendance: new InMemoryServiceAttendanceRepository(),
    imports: new InMemoryImportRepository(), lifegroups: new InMemoryLifegroupRepository(), lifegroupWeeks: new InMemoryLifegroupWeekRepository(),
    lifegroupAttendance: new InMemoryLifegroupAttendanceRepository(), leaders: new InMemoryLeaderRepository(),
  };
  const settings = new InMemorySettingsRepository();
  await settings.init();
  await settings.updateSettings({ serviceMinAttendance: 1 });
  const svc = makeImportService(r.students, r.sessions, r.attendance, r.imports, settings, r.lifegroups, r.lifegroupWeeks, r.lifegroupAttendance,
    r.leaders, sql as never);
  const { imports: _i, ...data } = r;
  const dump = async () => JSON.stringify(await Promise.all(Object.values(data).map((x) => x.findAll())));
  return { ...r, svc, dump };
}
type Ctx = Awaited<ReturnType<typeof setup>>;
const kinds = ['service', 'lifegroup'] as const;
type Kind = (typeof kinds)[number];
const run = (t: Pick<Ctx, 'svc'>, kind: Kind, opts?: { importId?: string }) => (kind === 'service'
  ? t.svc.importServiceCsv(ADMIN, ROWS, 'f.csv', opts) : t.svc.importGroupCsv(ADMIN, GROUPS, 'f.csv', opts));

describe('fingerprint and saved result', () => {
  it('is the sha256 of the type and the data', () => {
    expect(importFingerprint('service', ROWS)).toBe(createHash('sha256').update(`service\n${JSON.stringify(ROWS)}`).digest('hex'));
    expect(importFingerprint('lifegroup', ROWS)).not.toBe(importFingerprint('service', ROWS));
  });

  it('service: the record holds the hash and the numbers of the reply', async () => {
    const t = await setup();
    const reply = await t.svc.importServiceCsv(ADMIN, ROWS, 'f.csv');
    const rec = (await t.imports.findById(reply.importId))!;
    expect(rec.fileHash).toBe(importFingerprint('service', ROWS));
    expect(rec.result).toEqual({
      counts: { studentsAdded: reply.studentsAdded, studentsUpdated: reply.studentsUpdated, sessionsAdded: reply.sessionsAdded },
      skipped: reply.report.skippedRows.length, collisions: reply.report.nameCollisions.length,
    });
    expect(rec.result).toMatchObject({ counts: { studentsAdded: 1, sessionsAdded: 1 }, skipped: 1, collisions: 1 });
  });

  it('groups: the record holds the hash and the numbers of the reply', async () => {
    const t = await setup();
    const reply = await t.svc.importGroupCsv(ADMIN, GROUPS, 'f.csv');
    const rec = (await t.imports.findById(reply.importId))!;
    expect(rec.fileHash).toBe(importFingerprint('lifegroup', GROUPS.groups));
    expect(rec.result).toEqual({
      counts: { groupsAdded: 1, studentsAdded: 1, studentsUpdated: 0, weeksAdded: 1 }, skipped: 0, collisions: 0,
    });
    expect(reply).toMatchObject(rec.result!.counts);
  });

  it('the same rows give the same hash, a changed tick another', async () => {
    const t = await setup();
    const hash = async (rows: unknown[]) => (await t.imports.findById((await t.svc.importServiceCsv(ADMIN, rows, 'f.csv')).importId))!.fileHash;
    const first = await hash(ROWS);
    expect(await hash(ROWS)).toBe(first);
    expect(await hash([{ ...ROWS[0], '2026-11-06': false }, { ...ROWS[1], '2026-11-06': true }])).not.toBe(first);
  });

  it.each(kinds)('%s: the result holds numbers only', async (kind) => {
    const t = await setup();
    const walk = (v: unknown): void => { if (v && typeof v === 'object') Object.values(v).forEach(walk); else expect(typeof v).toBe('number'); };
    const rec = (await t.imports.findById((await run(t, kind)).importId))!;
    expect(rec.result).toBeTruthy();
    walk(rec.result);
  });
});

describe('one import at a time', () => {
  it.each(kinds)('%s: importId becomes the record id, and a used one is refused with nothing written', async (kind) => {
    const t = await setup();
    expect((await run(t, kind, { importId: ID })).importId).toBe(ID);
    const before = [await t.dump(), await t.imports.findAll()];
    await expect(run(t, kind, { importId: ID })).rejects.toMatchObject(BUSY);
    expect([await t.dump(), await t.imports.findAll()]).toEqual(before);
  });

  const changes: [string, (t: Ctx, last: string) => Promise<unknown>][] = [
    ['another import is added', (t) => t.imports.save(OTHER)],
    ['one record is deleted', (t, last) => t.svc.deleteImport(ADMIN, last)],
    ['an older record is deleted', (t) => t.svc.deleteImport(ADMIN, ID)],
    ['the history is cleared', (t) => t.svc.clearHistory(ADMIN)],
    ['one is deleted and another added', async (t, last) => { await t.imports.delete(last); await t.imports.save(OTHER); }],
  ];
  it.each(kinds.flatMap((k) => changes.map(([name, change]) => [k, name, change] as const)))('%s: refused when %s while it reads', async (kind, _n, change) => {
    const t = await setup();
    await t.imports.save({ ...OTHER, id: ID, importedAt: '2026-01-01T00:00:00.000Z' });
    await run(t, 'service');
    const last = (await run(t, 'lifegroup')).importId;
    const before = await t.dump();
    let left: unknown;
    const read = t.students.findAllWithGraduated.bind(t.students);
    vi.spyOn(t.students, 'findAllWithGraduated').mockImplementationOnce(async () => {
      const all = await read();
      await change(t, last);
      left = await t.imports.findAll();
      return all;
    });
    await expect(run(t, kind)).rejects.toMatchObject(BUSY);
    expect(left).toBeDefined();
    expect(await t.dump()).toBe(before);
    expect(await t.imports.findAll()).toEqual(left);
  });

  it.each(kinds)('%s: refused with nothing written when the lock is held', async (kind) => {
    const t = await setup();
    await run(t, 'service');
    const before = [await t.dump(), await t.imports.findAll()];
    vi.spyOn(t.imports, 'tryLock').mockResolvedValueOnce(false);
    await expect(run(t, kind)).rejects.toMatchObject(BUSY);
    expect([await t.dump(), await t.imports.findAll()]).toEqual(before);
  });
});

describe('on the database', () => {
  /** A transaction that answers the three checks, records every statement and stops at the first delete. */
  function fakeSql(locked: boolean, count = 0) {
    const log: string[] = [];
    const tx = async (parts: TemplateStringsArray) => {
      const q = parts.join('?').replace(/\s+/g, ' ').trim();
      log.push(q);
      if (/pg_try_advisory_xact_lock/.test(q)) return [{ locked }];
      if (/count\(\*\)/.test(q)) return [{ n: count, newest: null }];
      if (/^(truncate|delete)/i.test(q)) throw new Error('reached the delete');
      return [];
    };
    return { log, sql: { begin: (fn: (t: unknown) => Promise<unknown>) => fn(tx) } };
  }

  it.each(kinds)('%s: lock, then stamp, then id, each its own statement on the transaction, before the first delete', async (kind) => {
    const { log, sql } = fakeSql(true);
    await expect(run(await setup(sql), kind, { importId: ID })).rejects.toThrow('reached the delete');
    expect(log.slice(0, 4)).toEqual([
      expect.stringContaining('pg_try_advisory_xact_lock('), expect.stringContaining('count(*)'),
      expect.stringMatching(/^select \* from import_records where id = \?$/), expect.stringMatching(/^(truncate|delete)/i),
    ]);
  });

  it.each(kinds)('%s: a held lock or a changed stamp is busy, and deletes nothing', async (kind) => {
    for (const { log, sql } of [fakeSql(false), fakeSql(true, 1)]) {
      await expect(run(await setup(sql), kind)).rejects.toMatchObject(BUSY);
      expect(log.filter((q) => !/^select/.test(q))).toEqual([]);
    }
  });

  it('the repository saves the result as json, reads it back, and gives the stamp as the memory one does', async () => {
    const result = { counts: { studentsAdded: 1 }, skipped: 0, collisions: 0 };
    const seen: unknown[] = [];
    let text = '', row: Record<string, unknown> = {};
    const sql = Object.assign(async (parts: TemplateStringsArray, ...vals: unknown[]) => { text = parts.join('?'); seen.push(...vals); return [row]; },
      { json: (v: unknown) => ({ json: v }) });
    const repo = new SupabaseImportRepository(sql as never);
    row = { id: ID, imported_at: new Date(0), result };
    expect((await repo.save({ ...OTHER, result })).result).toEqual(result);
    expect(seen).toContainEqual({ json: result });
    expect(text).toMatch(/result\s+= excluded\.result/);
    row = { id: ID, imported_at: new Date(0) };
    expect((await repo.save(OTHER)).result).toBeNull();
    row = { n: 2, newest: ID };
    expect(await repo.stamp()).toBe(`2|${ID}`);
    const mem = new InMemoryImportRepository();
    expect(await mem.stamp()).toBe('0|');
    await mem.save({ ...OTHER, id: ID });
    await mem.save({ ...OTHER, importedAt: '2026-01-01T00:00:00.000Z' });
    expect(await mem.stamp()).toBe(`2|${ID}`);
  });
});
