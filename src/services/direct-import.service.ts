// X2: the console sends an attendance file straight over the link (spec: the console repo's 2027-01-02-x2-direct-send-design.md).
// In front of the import service, which stays as the Import screen uses it. Counts and codes only in every reply and Error log row.
import { ZodError } from 'zod';
import { AppError, BadRequestError } from '../core/errors/app-error';
import { LinkSwitchedOff } from '../core/errors/link-errors';
import { DirectImportRequest, DirectImportStatusRequest } from '../core/link-contract';
import type { ImportOutcome, ImportRecord } from '../core/entities/attendance';
import type { Actor } from '../core/entities/user';
import type { IImportRepository, ILifegroupRepository, ISettingsRepository } from '../repositories/interfaces/entity-repositories';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import { readAttendanceCsv, type AttendanceFile } from './attendance-csv';
import type { ErrorLogService } from './error-log.service';
import { importFingerprint, leaderTagRe, type ImportService } from './import.service';
import { brisbaneToday } from './link-rules';
import { nameKey } from './name-key';
import { parseBody } from './sync.service';

const MAX_BYTES = 4_000_000;
const MAX_PER_DAY = 20;
const REPEAT_MS = 12 * 3_600_000;
const OTHER_MS = 6 * 3_600_000; // the console's own window for "already imported recently" on the website route
const CONSOLE: Actor = { id: 'console', role: 'admin', displayName: 'Console', grade: null, quad: null };

const REFUSALS = {
  UNKNOWN_CONSOLE: [403, 'This console is not known here.'],
  IMPORT_TOO_LARGE: [413, 'The file is over 4 MB.'],
  IMPORT_ID_REUSED: [409, 'This upload id was already used for another file.'],
  IMPORT_UNREADABLE: [400, 'This is not a service or groups attendance file.'],
  IMPORT_WRONG_TYPE: [400, 'This file is the other kind of attendance file.'],
  IMPORT_EMPTY: [400, 'Nothing was changed. The file has no attendance in it.'],
  IMPORT_HALF_SIZE: [409, 'Nothing was changed. The file is under half the size of the last one.'],
  IMPORT_DAILY_CAP: [429, 'Too many imports over the link today.'],
} as const;
const refuse = (code: keyof typeof REFUSALS) => new AppError(code, REFUSALS[code][1], REFUSALS[code][0]);

/** Rows, or the youth on each group's roll (one per name, leaders left out): what rowCount and lifegroup_roll hold. */
function sizeOf(file: AttendanceFile, leader: RegExp): number {
  if (file.type === 'service') return file.rows.length;
  return file.groups.reduce((n, g) => n + new Set(g.members.filter((m) => !leader.test(`${m.first_name} ${m.last_name}`))
    .map((m) => nameKey(m.first_name, m.last_name))).size, 0);
}

export interface DirectImportDeps {
  link: Pick<ILinkRepository, 'listConsoles'>;
  imports: Pick<IImportRepository, 'findById' | 'findByType' | 'findAll' | 'stamp'>;
  lifegroups: Pick<ILifegroupRepository, 'findRoll'>;
  settings: Pick<ISettingsRepository, 'getSettings'>;
  importService: Pick<ImportService, 'importServiceCsv' | 'importGroupCsv'>;
  /** The step every import ends with; a scheduled repeat runs it without importing. */
  afterImport: (kind: 'service' | 'lifegroup') => Promise<unknown>;
  errorLog: Pick<ErrorLogService, 'record'>;
}
/** otherImport: somebody else imported another file of this kind lately, so the console warns. Never who, or which file. */
export type DirectImportReply = ImportOutcome & { repeat: boolean; otherImport: boolean };
export type DirectImportStatus = { landed: false } | ({ landed: true; otherImport: boolean } & ImportOutcome);
export type DirectImportService = ReturnType<typeof makeDirectImportService>;

export function makeDirectImportService(d: DirectImportDeps) {
  /** The adapter logs 5xx and 401 only, so each refusal leaves its row here: the code, nothing else. */
  async function logged<T>(route: string, work: () => Promise<T>): Promise<T> {
    try { return await work(); } catch (e) {
      if (e instanceof AppError && e.statusCode < 500) await d.errorLog.record({ category: 'server', code: e.code, route, status: e.statusCode, role: 'console' });
      throw e;
    }
  }
  async function checkConsole(id: string): Promise<void> {
    if (!(await d.link.listConsoles()).some((c) => c.consoleId === id)) throw refuse('UNKNOWN_CONSOLE');
  }
  const ours = (r: ImportRecord | null): ImportOutcome | null => (r?.importedBy === CONSOLE.id && r.result ? r.result : null);
  const otherIn = (sameKind: ImportRecord[], hash: string | null, now: number, ms: number): boolean =>
    sameKind.some((r) => r.importedBy !== CONSOLE.id && r.fileHash !== hash && now - Date.parse(r.importedAt) <= ms);
  /** For an import already saved. A failed read means no warning, never a landed import reported as a failure. */
  const otherThan = (r: ImportRecord): Promise<boolean> =>
    d.imports.findByType(r.type).then((rs) => otherIn(rs, r.fileHash, Date.now(), OTHER_MS), () => false);

  async function run(body: unknown): Promise<DirectImportReply> {
    const req = parseBody(DirectImportRequest, body);
    if (Buffer.byteLength(req.csv) > MAX_BYTES) throw refuse('IMPORT_TOO_LARGE');
    await checkConsole(req.consoleId);

    const [before, { ministryConfig: { modules, structure: { timeZone }, import: { leaderTag } } }] = await Promise.all([
      d.imports.findById(req.uploadId), d.settings.getSettings()]);
    const now = Date.now();
    const today = brisbaneToday(new Date(now), timeZone);
    const file = readAttendanceCsv(req.csv, today);
    const kind = file?.type === 'groups' ? 'lifegroup' : 'service';
    const hash = file && importFingerprint(kind, file.type === 'groups' ? file.groups : file.rows);
    /** This upload landed before: its own counts, never a second import. */
    const landed = async (r: ImportRecord): Promise<DirectImportReply> => {
      const result = ours(r);
      if (!result || r.fileHash !== hash) throw refuse('IMPORT_ID_REUSED');
      return { ...result, repeat: false, otherImport: await otherThan(r) };
    };
    if (before) return landed(before);
    if (modules.liveLink === false) throw new LinkSwitchedOff(); // the console sends the file by the website instead

    if (!file) throw refuse(req.csv.trim().includes('\n') ? 'IMPORT_UNREADABLE' : 'IMPORT_EMPTY'); // one line = a header and no rows
    if (file.type !== req.type) throw refuse('IMPORT_WRONG_TYPE');

    const stamp = await d.imports.stamp(); // before the limit checks: an import saved after this makes the importer answer busy
    const sameKind = await d.imports.findByType(kind); // newest first
    if (!req.byHand) {
      // Any import in the window, not only the newest: a late retry must not undo a newer import by hand.
      const repeat = sameKind.find((r) => r.fileHash === hash && r.result && now - Date.parse(r.importedAt) <= REPEAT_MS);
      if (repeat) {
        await d.afterImport(kind).catch(() => undefined);
        return { ...repeat.result!, repeat: true, otherImport: otherIn(sameKind, hash, now, REPEAT_MS) };
      }
      const last = file.type === 'groups' ? (await d.lifegroups.findRoll()).length : sameKind[0]?.rowCount ?? 0;
      if (sizeOf(file, leaderTagRe(leaderTag)) * 2 < last) throw refuse('IMPORT_HALF_SIZE');
    }
    const sentToday = (await d.imports.findAll()).filter((r) => r.importedBy === CONSOLE.id && brisbaneToday(new Date(r.importedAt), timeZone) === today);
    if (sentToday.length >= MAX_PER_DAY) throw refuse('IMPORT_DAILY_CAP');

    try {
      const opts = { importId: req.uploadId, stamp };
      const { importId: _id, type: _type, rowCount: _rows, report, ...counts } = file.type === 'groups'
        ? await d.importService.importGroupCsv(CONSOLE, { groups: file.groups }, req.filename, opts)
        : await d.importService.importServiceCsv(CONSOLE, file.rows, req.filename, opts);
      return { counts, skipped: report.skippedRows.length, collisions: report.nameCollisions.length, repeat: false,
        otherImport: otherIn(sameKind, hash, now, OTHER_MS) };
    } catch (e) {
      if (e instanceof AppError && e.code === 'IMPORT_BUSY') { // maybe the first send of this very upload, whose reply was lost
        const saved = await d.imports.findById(req.uploadId);
        if (saved) return await landed(saved);
      }
      if (e instanceof BadRequestError) throw refuse('IMPORT_EMPTY'); // the importer's own "nobody is ticked, this would erase what is saved"
      if (e instanceof ZodError) throw refuse('IMPORT_UNREADABLE'); // zod's text can quote a row
      throw e;
    }
  }

  async function status(body: unknown): Promise<DirectImportStatus> {
    const req = parseBody(DirectImportStatusRequest, body);
    await checkConsole(req.consoleId);
    const record = await d.imports.findById(req.uploadId), result = ours(record);
    return record && result ? { landed: true, ...result, otherImport: await otherThan(record) } : { landed: false };
  }

  return {
    run: (body: unknown) => logged('POST /sync/import', () => run(body)),
    status: (body: unknown) => logged('POST /sync/import/status', () => status(body)),
  };
}
