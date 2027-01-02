// X2 Y3: the console sends an attendance file over the link (POST /sync/import, /sync/import/status). Through the real adapter on a
// memory store; the website route is the yardstick. Made-up people and a made-up key only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { buildContainer } from '../container';
import { buildRoutes } from '../api/http/router';
import { createApp, UNTIMED_ROUTES } from '../api/http/express-adapter';
import { readAttendanceCsv } from '../services/attendance-csv';
import { AppError } from '../core/errors/app-error';
import { computeQuad } from '../core/types/enums';
import type { ImportRecord } from '../core/entities/attendance';
import { claimArgs } from './helpers/link-repo-suite';

const KEY = 'Sy' + 'd3'.repeat(20);
const ME = '8f5a1c2e-0000-4000-8000-000000000001';
const NOW = '2027-02-05T10:00:00.000Z'; // Fri 8 pm site time
const HEAD = 'First Name,Last Name,Gender,School Grade,2027-01-29,2027-02-05';
const SERVICE = `${HEAD}\nAva,Sample,Female,9,Y,N\nAva,Sample,Female,9,N,Y\nBen,Dummyton,Male,10,Y,Y\nCal,,Male,10,Y,Y\n`; // one shared name, one skipped
const GROUPS = 'Name,27/01/2027,03/02/2027\nGrade 9 Girls,,\n"Sample, Ava",Y,N\n"Codeman (leader), Cass",Y,Y\nGrade 10 Guys,,\n"Dummyton, Ben",N,Y\n';
const rows = (n: number) => `${HEAD}\n` + Array.from({ length: n }, (_, i) => `Ava${i},Sample,Female,9,Y,Y\n`).join('');
/** n youth (and two leaders, one youth listed twice) on one roll. */
const roll = (n: number) => 'Name,03/02/2027\nGrade 9 Girls,\n"Codeman (leader), Cass",Y\n"Codeman (assistant leader), Dot",Y\n"Sample, Ava0",Y\n'
  + Array.from({ length: n }, (_, i) => `"Sample, Ava${i}",${i ? 'N' : 'Y'}\n`).join('');

const saved = process.env['LINK_SYNC_TOKEN'];
const servers: Server[] = [];
const at = (when: string) => vi.setSystemTime(when);
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); at(NOW); process.env['LINK_SYNC_TOKEN'] = KEY; });
afterEach(() => {
  vi.useRealTimers(); vi.restoreAllMocks();
  while (servers.length) servers.pop()!.close();
  if (saved === undefined) delete process.env['LINK_SYNC_TOKEN']; else process.env['LINK_SYNC_TOKEN'] = saved;
});

async function setup() {
  const { repos, services } = await buildContainer();
  await repos.link.claim(claimArgs({}, ME as ReturnType<typeof randomUUID>));
  const admin = { id: 'u-admin', role: 'admin', displayName: 'Admin', grade: null, quad: null };
  const server = createApp(buildRoutes(services), { resolveToken: async () => admin } as never, undefined, services.errorLog).listen(0);
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown, key = KEY) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, text, body: JSON.parse(text) };
  };
  const send = (csv: string, over: Record<string, unknown> = {}, key = KEY) => post('/sync/import', { contractVersion: 1, consoleId: ME, uploadId: randomUUID(),
    type: csv.startsWith('Name,') ? 'groups' : 'service', filename: 'file.csv', csv, byHand: false, ...over }, key);
  const status = (uploadId: string, over: Record<string, unknown> = {}) => post('/sync/import/status', { contractVersion: 1, consoleId: ME, uploadId, ...over });
  /** What the Import screen sends for the same file. */
  const website = async (csv: string) => {
    const f = readAttendanceCsv(csv, '2027-02-05')!;
    const r = f.type === 'groups' ? await post('/import/group-csv', { groups: f.groups, filename: 'file.csv' }) : await post('/import/csv', { rows: f.rows, filename: 'file.csv' });
    expect(r.status).toBe(200);
    return r.body;
  };
  const errors = async () => (await repos.errorLog.list()).filter((r) => r.route.startsWith('POST /sync/import'));
  const refused = async (r: { status: number; text: string; body: any }, code: string, httpStatus: number) => {
    expect([r.body.code, r.status]).toEqual([code, httpStatus]);
    const log = await errors();
    expect(log.map((e) => [e.code, e.count, e.lastRole])).toEqual([[code, 1, 'console']]);
    expect(r.text + JSON.stringify(log)).not.toMatch(/Ava|Sample|Dummyton/);
  };
  const record = (over: Partial<ImportRecord>) => repos.imports.save({ id: randomUUID(), type: 'service', filename: 'old.csv', fileHash: '', rowCount: 1, sessionsAdded: 1,
    studentsAdded: 0, studentsUpdated: 0, status: 'ok', errorMessage: null, importedAt: '2027-01-01T00:00:00.000Z', importedBy: 'u-admin', ...over });
  return { repos, services, post, send, status, website, errors, refused, record };
}
type Ctx = Awaited<ReturnType<typeof setup>>;
const people = async (t: Ctx) => (await t.repos.students.findAllWithGraduated())
  .map(({ id: _i, createdAt: _c, updatedAt: _u, ...s }) => s).sort((a, b) => a.firstName.localeCompare(b.firstName));
const files = [['service', SERVICE], ['groups', GROUPS]] as const;

describe('the key and the console', () => {
  it.each(['/sync/import', '/sync/import/status'])('%s: wrong key 401, no key set LINK_OFF, unknown console refused', async (path) => {
    const t = await setup();
    const body = { contractVersion: 1, consoleId: ME, uploadId: randomUUID(), type: 'service', filename: 'f.csv', csv: SERVICE, byHand: true };
    await t.refused(await t.post(path, { ...body, consoleId: randomUUID() }), 'UNKNOWN_CONSOLE', 403);
    expect((await t.post(path, body, 'Wrong' + 'z'.repeat(40))).status).toBe(401);
    expect(await t.repos.imports.findAll()).toEqual([]);
    delete process.env['LINK_SYNC_TOKEN'];
    expect((await t.post(path, body))).toMatchObject({ status: 503, body: { code: 'LINK_OFF' } });
  });
  it('the import is not cut off at 20 s', () => { expect(UNTIMED_ROUTES.has('POST /sync/import')).toBe(true); });
  it('a wrong version, and a bad body whose values are not quoted', async () => {
    await (async (t) => t.refused(await t.send(SERVICE, { contractVersion: 2 }), 'LINK_CONTRACT_MISMATCH', 409))(await setup());
    for (const over of [{ type: 'Ava Sample' }, { uploadId: 'Ava Sample' }, { byHand: 'Ava Sample' }, { csv: 5 }, { filename: '' }]) {
      const t = await setup();
      await t.refused(await t.send(SERVICE, over), 'VALIDATION_ERROR', 400);
    }
  });
});

describe('the Live Elvanto link switch', () => {
  const turn = async (t: Ctx, on: boolean) => { const { ministryConfig: m } = await t.repos.settings.getSettings();
    await t.repos.settings.updateSettings({ ministryConfig: { ...m, modules: { ...m.modules, liveLink: on } } }); };
  it.each(files)('%s, off: the 503 the console answers by using the website; nothing imported, no Error log row, also by hand; on again: imported', async (_k, csv) => {
    const t = await setup();
    await turn(t, false);
    for (const byHand of [false, true]) expect(await t.send(csv, { byHand })).toMatchObject({ status: 503, body: { code: 'LINK_OFF' } });
    expect(await t.repos.imports.findAll()).toEqual([]);
    expect(await people(t)).toEqual([]);
    expect(await t.errors()).toEqual([]); // its text says the sync token is missing, which is not so here
    await t.website(csv); // the backup still works
    await turn(t, true);
    expect((await t.send(csv, { byHand: true })).status).toBe(200);
  });
  it('off after a file landed: the status ask and the same upload again still say it landed', async () => {
    const t = await setup(), uploadId = randomUUID();
    const sent = await t.send(SERVICE, { uploadId });
    await turn(t, false);
    expect(await t.status(uploadId)).toMatchObject({ status: 200, body: { landed: true, counts: sent.body.counts } });
    expect(await t.send(SERVICE, { uploadId })).toMatchObject({ status: 200, body: { counts: sent.body.counts } });
    expect(await t.repos.imports.findAll()).toHaveLength(1);
  });
  it('a missing sync token still leaves its row', async () => {
    const t = await setup();
    delete process.env['LINK_SYNC_TOKEN'];
    await t.send(SERVICE);
    expect((await t.errors()).map((e) => e.code)).toEqual(['LINK_OFF']);
  });
});

describe('an import by the link equals one by the website', () => {
  it.each(files)('%s: the same counts and the same students', async (_n, csv) => {
    const [link, web] = [await setup(), await setup()];
    const uploadId = randomUUID();
    const got = await link.send(csv, { uploadId });
    const { importId: _i, type: _t, rowCount: _r, report, ...counts } = await web.website(csv);
    expect(got).toMatchObject({ status: 200 });
    expect(got.body).toEqual({ counts, skipped: report.skippedRows.length, collisions: report.nameCollisions.length, repeat: false, otherImport: false });
    expect(await people(link)).toEqual(await people(web));
    const [a] = await link.repos.imports.findAll(), [b] = await web.repos.imports.findAll();
    expect(a).toEqual({ ...b, id: uploadId, importedBy: 'console' });
    expect(a!.result).toEqual({ counts, skipped: report.skippedRows.length, collisions: report.nameCollisions.length });
    expect(await link.errors()).toEqual([]);
  });
  it('service: the shared name and the skipped row are counted', async () => {
    expect((await (await setup()).send(SERVICE)).body).toMatchObject({ counts: { studentsAdded: 2, sessionsAdded: 2 }, skipped: 1, collisions: 1 });
  });
  it.each(files)('January, %s: a grade going up, a blank Year 12 and a graduate who is still in the file', async (kind) => {
    const csv = kind === 'service' ? `\uFEFF${HEAD}\nAva,Sample,Female,10,Y,Y\nBen,Sample,Male,,Y,Y\nCal,Sample,Male,,Y,Y\n`
      : 'Name,03/02/2027\nGrade 12 Guys,\n"Sample, Ava",Y\n"Sample, Ben",Y\n"Sample, Cal",Y\n';
    const out = [];
    for (const way of ['send', 'website'] as const) {
      const t = await setup();
      for (const [firstName, grade, gender] of [['Ava', 9, 'female'], ['Ben', 12, 'male'], ['Cal', 12, 'male']] as const) {
        await t.repos.students.save({ id: `s-${firstName}`, firstName, lastName: 'Sample', gender, grade, quad: computeQuad(grade, gender),
          createdAt: '2026-02-01T00:00:00.000Z', updatedAt: '2026-02-01T00:00:00.000Z' } as never);
      }
      await t.repos.students.setGraduated('s-Cal', '2027-01-10T00:00:00.000Z');
      await t[way](csv);
      out.push(await people(t));
    }
    expect(out[0]).toEqual(out[1]);
    expect(out[0]!.map((s) => [s.firstName, s.grade, s.graduatedAt ?? null]))
      .toEqual([['Ava', kind === 'service' ? 10 : 9, null], ['Ben', 12, null], ['Cal', 12, '2027-01-10T00:00:00.000Z']]);
  });
});

describe('the same uploadId again', () => {
  it.each(files)('%s: the saved counts, one record, whatever the limits say; other content is refused', async (_n, csv) => {
    const t = await setup();
    const uploadId = randomUUID();
    const first = await t.send(csv, { uploadId });
    for (let i = 0; i < 20; i++) await t.record({ importedBy: 'console', importedAt: NOW, rowCount: 500 });
    const again = await t.send(csv, { uploadId, byHand: true });
    expect([again.status, again.body]).toEqual([200, first.body]);
    expect(await t.repos.imports.findAll()).toHaveLength(21);
    await t.refused(await t.send(csv.replaceAll('Y,N', 'N,Y'), { uploadId }), 'IMPORT_ID_REUSED', 409);
  });
  it('unreadable content, or an id the website used, is refused too', async () => {
    const t = await setup(), uploadId = randomUUID();
    await t.send(SERVICE, { uploadId });
    await t.refused(await t.send('Item,Price\nTea,3\n', { uploadId }), 'IMPORT_ID_REUSED', 409);
    const u = await setup();
    await u.refused(await u.send(SERVICE, { uploadId: (await u.website(SERVICE)).importId }), 'IMPORT_ID_REUSED', 409);
  });
});

describe('a scheduled repeat', () => {
  it.each(files.flatMap(([n, csv]) => (['send', 'website'] as const).map((way) => [n, way, csv] as const)))('%s after an import by %s: saved counts and no import within 12 h', async (kind, way, csv) => {
    const t = await setup();
    await t[way](csv);
    const [rec] = await t.repos.imports.findAll();
    const after = vi.spyOn(t.services.reconcile, kind === 'service' ? 'rematch' : 'run');
    at('2027-02-05T21:59:00.000Z');
    expect((await t.send(csv)).body).toEqual({ ...rec!.result, repeat: true, otherImport: false });
    expect(await t.repos.imports.findAll()).toHaveLength(1);
    expect(after).toHaveBeenCalledTimes(1);
    at('2027-02-05T22:01:00.000Z');
    expect((await t.send(csv)).body.repeat).toBe(false);
    expect(await t.repos.imports.findAll()).toHaveLength(2);
  });
  it('a newer import by hand does not hide it, so a late retry cannot undo that import', async () => {
    const t = await setup();
    await t.send(SERVICE);
    at('2027-02-05T11:00:00.000Z');
    await t.send(SERVICE.replace('9,Y,N', '9,N,Y'), { byHand: true });
    at('2027-02-05T12:00:00.000Z');
    expect((await t.send(SERVICE)).body.repeat).toBe(true);
  });
  it('by hand it imports again', async () => {
    const t = await setup();
    await t.send(SERVICE);
    at('2027-02-05T10:05:00.000Z');
    expect((await t.send(SERVICE, { byHand: true })).body).toMatchObject({ repeat: false, counts: { studentsAdded: 0, studentsUpdated: 2 } });
    expect(await t.repos.imports.findAll()).toHaveLength(2);
  });
  it('a record with no saved result (before 0081) is never a repeat', async () => {
    const t = await setup();
    await t.send(SERVICE);
    const [rec] = await t.repos.imports.findAll();
    await t.repos.imports.save({ ...rec!, result: null });
    at('2027-02-05T10:05:00.000Z');
    expect((await t.send(SERVICE)).body.repeat).toBe(false);
  });
});

describe('refusals', () => {
  it.each([
    ['a groups file sent as service', GROUPS, { type: 'service' }, 'IMPORT_WRONG_TYPE', 400],
    ['a service file sent as groups', SERVICE, { type: 'groups' }, 'IMPORT_WRONG_TYPE', 400],
    ['neither kind', 'Ava,Sample\nTea,3\n', {}, 'IMPORT_UNREADABLE', 400],
    ['header only', `${HEAD}\n`, {}, 'IMPORT_EMPTY', 400],
    ['nothing at all', '', {}, 'IMPORT_EMPTY', 400],
    ['over 4,000,000 bytes, counted in bytes', 'é'.repeat(2_000_001), {}, 'IMPORT_TOO_LARGE', 413],
  ] as const)('%s', async (_n, csv, over, code, httpStatus) => {
    const t = await setup();
    await t.refused(await t.send(csv, over), code, httpStatus);
    expect(await t.repos.imports.findAll()).toEqual([]);
  });
  it('4,000,000 bytes that double in size as JSON still reach the reader', async () => {
    const t = await setup();
    expect((await t.send('Item,Price\n'.padEnd(4_000_000, '"'))).body.code).toBe('IMPORT_UNREADABLE');
  });
  it.each([['service', SERVICE, SERVICE.replaceAll('Y', 'N')], ['groups', GROUPS, GROUPS.replaceAll('Y', 'N')]])('%s with nobody ticked would erase the saved attendance: empty, even by hand', async (_n, csv, blank) => {
    const t = await setup();
    await t.send(csv);
    await t.refused(await t.send(blank, { byHand: true }), 'IMPORT_EMPTY', 400);
  });

  it('service under half the rows last saved', async () => {
    const t = await setup();
    await t.record({ rowCount: 10, importedAt: '2026-12-01T00:00:00.000Z' }); // older: not the base
    await t.record({ rowCount: 100 });
    await t.record({ type: 'lifegroup', rowCount: 900, importedAt: '2027-01-30T00:00:00.000Z' }); // the other kind: not the base
    await t.refused(await t.send(rows(49)), 'IMPORT_HALF_SIZE', 409);
    expect((await t.send(rows(50))).status).toBe(200);
  });
  it('under half by hand is accepted', async () => {
    const t = await setup();
    await t.record({ rowCount: 100 });
    expect((await t.send(rows(49), { byHand: true })).status).toBe(200);
  });
  it('groups under half the youth on the saved rolls, leaders and a name listed twice left out', async () => {
    const t = await setup();
    await t.website(roll(10));
    expect(await t.repos.lifegroups.findRoll()).toHaveLength(10);
    await t.refused(await t.send(roll(4)), 'IMPORT_HALF_SIZE', 409);
    expect((await t.send(roll(5))).status).toBe(200);
  });

  it('the 21st link import of a site day, not counting the website or repeats', async () => {
    const t = await setup();
    await t.send(SERVICE);
    for (let i = 0; i < 18; i++) await t.record({ importedBy: 'console', importedAt: '2027-02-04T14:00:00.000Z' }); // the day's first instant
    for (let i = 0; i < 5; i++) await t.record({ importedAt: NOW });
    await t.record({ importedBy: 'console', importedAt: '2027-02-04T13:59:59.000Z' }); // the day before
    expect((await t.send(SERVICE)).body.repeat).toBe(true);
    expect((await t.send(SERVICE, { byHand: true })).status).toBe(200); // the 20th
    await t.refused(await t.send(SERVICE, { byHand: true }), 'IMPORT_DAILY_CAP', 429);
    at('2027-02-05T14:00:00.000Z');
    expect((await t.send(SERVICE, { byHand: true })).status).toBe(200);
  });

  it.each(files)('%s: another import ran while this one was reading', async (_n, csv) => {
    const t = await setup();
    const read = t.repos.students.findAllWithGraduated.bind(t.repos.students);
    vi.spyOn(t.repos.students, 'findAllWithGraduated').mockImplementationOnce(async () => { await t.record({}); return read(); });
    await t.refused(await t.send(csv), 'IMPORT_BUSY', 409);
    expect(await t.repos.imports.findAll()).toHaveLength(1);
  });
  it.each(files)('%s: another import saved between the limit checks and the import\'s own reads', async (_n, csv) => {
    const t = await setup();
    const all = t.repos.imports.findAll.bind(t.repos.imports); // the last limit check
    vi.spyOn(t.repos.imports, 'findAll').mockImplementationOnce(async () => { const old = await all(); await t.record({ rowCount: 500 }); return old; });
    await t.refused(await t.send(csv), 'IMPORT_BUSY', 409);
    expect(await all()).toHaveLength(1);
    expect(await t.repos.students.findAllWithGraduated()).toEqual([]);
  });
  it('busy because this very upload has just been saved: its saved counts', async () => {
    const t = await setup(), uploadId = randomUUID();
    const real = t.services.importService.importServiceCsv;
    vi.spyOn(t.services.importService, 'importServiceCsv').mockImplementationOnce(async (...a) => { await real(...a); throw new AppError('IMPORT_BUSY', 'x', 409); });
    expect(await t.send(SERVICE, { uploadId })).toMatchObject({ status: 200, body: { counts: { studentsAdded: 2 }, repeat: false } });
    expect(await t.errors()).toEqual([]);
  });
  it('an import that throws inside zod never answers with its text', async () => {
    const t = await setup();
    vi.spyOn(t.services.importService, 'importServiceCsv').mockRejectedValueOnce(
      new ZodError([{ code: 'custom', path: ['Ava Sample'], message: 'bad value Ava Sample' }]));
    await t.refused(await t.send(SERVICE), 'IMPORT_UNREADABLE', 400);
  });
});

describe('otherImport: a person imported another file of this kind lately', () => {
  it('a database error while working it out never makes a landed import look failed', async () => {
    const t = await setup(), uploadId = randomUUID();
    const first = await t.send(SERVICE, { uploadId });
    vi.spyOn(t.repos.imports, 'findByType').mockRejectedValue(new Error('db'));
    expect(await t.status(uploadId)).toMatchObject({ status: 200, body: { landed: true, counts: first.body.counts, otherImport: false } });
    expect(await t.send(SERVICE, { uploadId })).toMatchObject({ status: 200, body: { repeat: false, otherImport: false } });
  });

  const OTHER = { service: SERVICE.replace('9,Y,N', '9,N,Y'), groups: GROUPS.replace('Y,N', 'N,Y') };
  it.each(files)('%s: set when this upload imports over it, in the reply, its replay and the status reply', async (kind, csv) => {
    const t = await setup(), uploadId = randomUUID();
    await t.website(OTHER[kind]);
    at('2027-02-05T10:05:00.000Z');
    const r = await t.send(csv, { uploadId });
    expect(r.body).toMatchObject({ repeat: false, otherImport: true });
    expect(r.text).not.toMatch(/u-admin|Admin|file\.csv|importedBy/);
    expect((await t.send(csv, { uploadId })).body).toEqual(r.body);
    const { repeat: _r, ...sent } = r.body;
    expect((await t.status(uploadId)).body).toEqual({ landed: true, ...sent });
    expect((await t.repos.imports.findById(uploadId))!.result).not.toHaveProperty('otherImport');
  });
  it('the last 6 hours for an import, the last 12 for a repeat', async () => {
    const t = await setup(), uploadId = randomUUID();
    await t.record({ importedAt: '2027-02-05T04:00:00.000Z' }); // 6 h before NOW
    expect((await t.send(SERVICE, { uploadId })).body).toMatchObject({ repeat: false, otherImport: true });
    at('2027-02-05T10:00:00.001Z');
    expect((await t.status(uploadId)).body.otherImport).toBe(false);
    expect((await t.send(SERVICE, { byHand: true })).body).toMatchObject({ repeat: false, otherImport: false });
    at('2027-02-05T16:00:00.000Z');
    expect((await t.send(SERVICE)).body).toMatchObject({ repeat: true, otherImport: true });
    at('2027-02-05T16:00:00.001Z');
    expect((await t.send(SERVICE)).body).toMatchObject({ repeat: true, otherImport: false });
  });
  it('a repeat skipped over a newer import by a person says so', async () => {
    const t = await setup();
    expect((await t.send(SERVICE)).body.otherImport).toBe(false);
    at('2027-02-05T11:00:00.000Z');
    await t.website(OTHER.service);
    expect((await t.send(SERVICE)).body).toMatchObject({ repeat: true, otherImport: true });
  });
  it('not set by this link\'s own earlier file, the same file by the website, or the other kind', async () => {
    const t = await setup();
    await t.send(OTHER.service);
    await t.website(SERVICE);
    await t.website(GROUPS);
    expect((await t.send(SERVICE)).body).toMatchObject({ repeat: true, otherImport: false });
    expect((await t.send(SERVICE, { byHand: true })).body).toMatchObject({ repeat: false, otherImport: false });
  });
  it('busy because this very upload was just saved: still said', async () => {
    const t = await setup();
    await t.website(OTHER.service);
    const real = t.services.importService.importServiceCsv;
    vi.spyOn(t.services.importService, 'importServiceCsv').mockImplementationOnce(async (...a) => { await real(...a); throw new AppError('IMPORT_BUSY', 'x', 409); });
    expect((await t.send(SERVICE)).body).toMatchObject({ repeat: false, otherImport: true });
  });
});

describe('status', () => {
  it('unknown id, a landed one, and one the website made', async () => {
    const t = await setup(), uploadId = randomUUID();
    expect((await t.status(uploadId)).body).toEqual({ landed: false });
    const { repeat: _r, ...sent } = (await t.send(SERVICE, { uploadId })).body;
    expect((await t.status(uploadId)).body).toEqual({ landed: true, ...sent });
    expect((await t.status((await t.website(SERVICE)).importId)).body).toEqual({ landed: false });
    expect(await t.errors()).toEqual([]);
  });
});
