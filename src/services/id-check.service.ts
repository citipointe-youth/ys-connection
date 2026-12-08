// ID Checks (spec 2026-10-30 §7.4-7.7a). Tick-only: a leader that is not ticked for the caller, missing or inactive
// answers 404 the same way, so the API never confirms who has records. Notes never go to any log (a privacy test pins
// this file), and validation issues are rewritten so they never carry a submitted value.
import { z } from 'zod';
import { assertCan, can, canSeeIdChecks, isIdCheckTickTarget, isQuadOversight, leaderInScope, leaderQuads, seesAll, type StructureScope } from './access-control';
import { buildLeaderLifegroups, LgQuery } from './leader-lifegroups';
import { computeTerms, inRange, saturdayOf } from './terms';
import { dueOn, statusOf, sortRows, type IdCheckStatus } from './id-check-rhythm';
import { ID_CHECK_KEYS, ID_CHECK_SECTIONS, type IdCheckSection } from '../core/id-check-questions';
import { GIFTS, GIFT_KEYS, GIFT_QUESTION_ROLE, type GiftDef } from '../core/spiritual-gifts';
import type {
  IIdCheckRepository, ILeaderRepository, IUserRepository, IConnectionRepository, IStudentRepository, ISettingsRepository,
  ILifegroupLeaderAttendanceRepository, ILifegroupRepository, ILifegroupWeekRepository, IServiceSessionRepository,
} from '../repositories/interfaces/entity-repositories';
import type { IdCheckEntry, IdCheckTick } from '../core/entities/id-check';
import type { Leader } from '../core/entities/leader';
import type { Actor } from '../core/entities/user';
import type { Quad } from '../core/types/enums';
import { BadRequestError, ForbiddenError, ModuleDisabledError, NotFoundError } from '../core/errors/app-error';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => { const t = Date.parse(`${v}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v; });
const Answer = z.object({ asked: z.boolean(), note: z.string().max(4000), picks: z.array(z.string()).max(GIFTS.length).optional() }).strict();
/** Gift picks (spec 4.8): only on the three gift questions, known keys, no duplicate in a list, never both primary and secondary. Fixed message, no value. */
const picksOk = (answers: Record<string, z.infer<typeof Answer>>): boolean => {
  for (const [k, a] of Object.entries(answers)) {
    if (a.picks === undefined) continue;
    if (!Object.prototype.hasOwnProperty.call(GIFT_QUESTION_ROLE, k)) return false;
    if (new Set(a.picks).size !== a.picks.length || !a.picks.every((x) => GIFT_KEYS.has(x))) return false;
  }
  const primary = answers.gifts01?.picks ?? [];
  return !(answers.gifts02?.picks ?? []).some((x) => primary.includes(x));
};
// Ids are strict UUIDs: entry ids are made by the phone and the SPA puts ids into inline onclick strings, so nothing
// else may ever be stored or echoed (a refusal carries the fixed 'Invalid' message only).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/; // lower-case only: Postgres prints uuids lower-case and the content AAD is bound to the id string
const Uuid = z.string().regex(UUID_RE);
const Base = { leaderId: Uuid, heldOn: day, finished: z.boolean() };
const UpsertSchema = z.discriminatedUnion('kind', [
  z.object({ ...Base, kind: z.literal('check'), content: z.object({
    answers: z.record(z.string().refine((k) => ID_CHECK_KEYS.has(k), 'Unknown question'), Answer),
    nextTime: z.string().max(8000),
  }).strict().refine((c) => picksOk(c.answers), 'Invalid') }),
  z.object({ ...Base, kind: z.literal('note'), content: z.object({ text: z.string().max(8000) }).strict() }),
]);
const AccessSchema = z.object({ userId: Uuid, leaderIds: z.array(Uuid).min(1).max(500), on: z.boolean() });
const NameSchema = z.object({ name: z.string().max(200) });
const AttachSchema = z.object({ name: z.string().max(200), leaderId: Uuid });
const IdSchema = Uuid;

/** safeParse, then a ZodError with only code-free fixed messages and the path: never `received`, never a value. */
function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  throw new z.ZodError(r.error.issues.map((i) => ({
    code: z.ZodIssueCode.custom, path: i.path, message: i.code === 'too_big' ? 'Too long' : 'Invalid',
  })));
}

export type IdCheckListRow = {
  id: string; name: string; gender: string | null; grades: number[]; lastCheckOn: string | null; dueOn: string;
  status: IdCheckStatus; inProgress: { entryId: string; authorName: string; mine: boolean } | null;
};
export type OverviewRow = {
  id: string; name: string; gender: string | null; grades: number[]; groups: Quad[]; ticked: boolean;
  lastCheckOn: string | null; dueOn: string; status: IdCheckStatus; inProgress: boolean;
  oversight: { userId: string; initials: string; name: string }[];
};
export type GiftLeaderRow = { leaderId: string; primary: string[]; secondary: string[]; seeking: string[]; checkedOn: string };
export type IdCheckGridRow = { id: string; name: string; gender: string | null; grades: number[] };

/** First letter of the first and last word, upper-cased; one letter for one word; '?' for empty. */
/**
 * The one leader-scope check for the overview, gifts and lifegroups routes (D3, strict quad rule): no `extra`, so no IA-78
 * tick exception, and a cohort-scoped login sees exactly the leaders that show under its quad, whatever genderPolicy says.
 */
export const inScope = (a: Actor, l: { id: string; gender: string | null; grades: readonly number[] }, structure?: StructureScope) =>
  leaderInScope(a, l, structure) && (seesAll(a) || leaderQuads(l, structure).includes(a.quad as Quad));
export function initialsOf(displayName: string): string {
  const w = displayName.trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '?';
  return (w[0]![0]! + (w.length > 1 ? w[w.length - 1]![0]! : '')).toUpperCase();
}

export interface IdCheckService {
  list(a: Actor): Promise<{ leaders: IdCheckListRow[]; questions: readonly IdCheckSection[]; gifts: readonly GiftDef[];
    rhythm: { cycleStart: string; intervalMonths: number }; today: string }>;
  overview(a: Actor): Promise<{ leaders: OverviewRow[]; rhythm: { cycleStart: string; intervalMonths: number }; today: string; viewerQuad: Quad | null }>;
  leader(a: Actor, leaderId: string): Promise<{ leader: { id: string; name: string }; entries: (IdCheckEntry & { mine: boolean })[] }>;
  upsert(a: Actor, id: string, body: unknown): Promise<{ updatedAt: string; finished: boolean }>;
  remove(a: Actor, id: string): Promise<void>;
  grid(a: Actor): Promise<{ rows: IdCheckGridRow[]; columns: { id: string; name: string; role: string }[]; ticks: IdCheckTick[] }>;
  setAccess(a: Actor, body: unknown): Promise<void>;
  archived(a: Actor): Promise<{ name: string; count: number; lastOn: string }[]>;
  archivedDelete(a: Actor, body: unknown): Promise<{ deleted: number }>;
  archivedAttach(a: Actor, body: unknown): Promise<{ moved: number }>;

  // ── IC-GIFTS (lane A) interface ──

  gifts(a: Actor): Promise<{ gifts: readonly GiftDef[]; leaders: GiftLeaderRow[] }>;

  // ── IC-LG (lane B) interface ──

  lifegroups(a: Actor, q: unknown): Promise<unknown>;
}

export function makeIdCheckService(deps: {
  repo: IIdCheckRepository; leaders: ILeaderRepository; users: IUserRepository; connections: IConnectionRepository;
  students: IStudentRepository; settings: ISettingsRepository; now?: () => Date;
  // Lane B (Lifegroups tab): optional so older constructions compile; lifegroups() answers NotFoundError('Not built yet') when one is missing (the container passes all four).
  lifegroupLeaderAttendance?: ILifegroupLeaderAttendanceRepository; lifegroups?: ILifegroupRepository;
  lifegroupWeeks?: ILifegroupWeekRepository; sessions?: IServiceSessionRepository;
}): IdCheckService {
  const { repo, leaders } = deps;
  const now = deps.now ?? (() => new Date());
  const notFound = () => new NotFoundError('Leader not found');

  // Off by default: every route answers 404 (ModuleDisabledError) and stored entries are kept.
  async function assertOn() {
    const cfg = (await deps.settings.getSettings()).ministryConfig;
    if (cfg.modules.idChecks !== 'on') throw new ModuleDisabledError('ID Checks');
    return cfg;
  }
  /** Active leader or null: a deactivated leader is treated as not found everywhere (known limit, spec §7.1). */
  async function activeLeader(id: string): Promise<Leader | null> {
    const l = IdSchema.safeParse(id).success ? await leaders.findById(id) : null;
    return l && l.active ? l : null;
  }
  async function tickedFor(a: Actor, leaderId: string): Promise<boolean> {
    return canSeeIdChecks(a, new Set((await repo.ticksForLeader(leaderId)).map((t) => t.userId)));
  }
  /** The leader the caller is ticked for, else 404 (same as missing). */
  async function seenLeader(a: Actor, leaderId: string): Promise<Leader> {
    const l = await activeLeader(leaderId);
    if (!l || !(await tickedFor(a, l.id))) throw notFound();
    return l;
  }
  /** leaderId -> sorted grades of connected, not graduated students (findAll leaves graduated out). */
  async function gradesByLeader(): Promise<Map<string, number[]>> {
    const [conns, studs] = await Promise.all([deps.connections.findAll(), deps.students.findAll()]);
    const grade = new Map(studs.map((s) => [s.id, s.grade]));
    const m = new Map<string, Set<number>>();
    for (const c of conns) {
      const g = grade.get(c.studentId);
      if (g == null) continue;
      if (!m.has(c.leaderId)) m.set(c.leaderId, new Set());
      m.get(c.leaderId)!.add(g);
    }
    return new Map([...m].map(([k, v]) => [k, [...v].sort((x, y) => x - y)]));
  }

  /** Connected-student grades unioned with Leader.grades (a leader with no students yet still shows). */
  const withGrades = (l: Leader, g: Map<string, number[]>) =>
    ({ id: l.id, gender: l.gender, grades: [...new Set([...(g.get(l.id) ?? []), ...l.grades])].sort((x, y) => x - y) });
  /** Active leaders in the caller's scope, each with its working grades. Scope first, then anything else. */
  async function scopedActive(a: Actor, cfg: { structure: StructureScope }) {
    const g = await gradesByLeader();
    return (await leaders.findActive()).map((l) => ({ l, w: withGrades(l, g) })).filter(({ w }) => inScope(a, w, cfg.structure));
  }

  return {
    async list(a) {
      const cfg = await assertOn();
      assertCan(a, 'idcheck:use');
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: cfg.structure.timeZone }).format(now());
      const { cycleStart, intervalMonths } = cfg.idChecks;
      const ticked = new Set((await repo.ticks()).filter((t) => t.userId === a.id).map((t) => t.leaderId));
      const mine = (await leaders.findActive()).filter((l) => ticked.has(l.id)); // own ticks only: no admin short-cut
      const ids = mine.map((l) => l.id);
      const [last, open, grades] = await Promise.all([repo.lastFinished(ids), repo.inProgress(ids), gradesByLeader()]);
      const rows = mine.map((l): IdCheckListRow => {
        const lastOn = last.get(l.id) ?? null;
        const due = dueOn(today, cycleStart, intervalMonths, lastOn);
        const p = open.get(l.id);
        return { id: l.id, name: l.fullName, gender: l.gender, grades: withGrades(l, grades).grades, lastCheckOn: lastOn, dueOn: due,
          status: statusOf(today, due, lastOn),
          inProgress: p ? { entryId: p.id, authorName: p.authorName, mine: p.authorId === a.id } : null };
      });
      return { leaders: sortRows(rows), questions: ID_CHECK_SECTIONS, gifts: GIFTS, rhythm: { cycleStart, intervalMonths }, today };
    },

    async overview(a) {
      const cfg = await assertOn();
      assertCan(a, 'idcheck:use');
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: cfg.structure.timeZone }).format(now());
      const { cycleStart, intervalMonths } = cfg.idChecks;
      const active = await scopedActive(a, cfg);
      const ids = active.map(({ l }) => l.id);
      const [last, open, ticks, users] = await Promise.all([repo.lastFinished(ids), repo.inProgress(ids), repo.ticks(), deps.users.findAll()]);
      const mine = new Set(ticks.filter((t) => t.userId === a.id).map((t) => t.leaderId));
      const targets = new Map(users.filter(isIdCheckTickTarget).map((u) => [u.id, u.displayName]));
      const rows = active.map(({ l, w }): OverviewRow => {
        const lastOn = last.get(l.id) ?? null;
        const due = dueOn(today, cycleStart, intervalMonths, lastOn);
        const ticked = mine.has(l.id);
        const oversight = ticks.filter((t) => t.leaderId === l.id && targets.has(t.userId))
          .map((t) => ({ userId: t.userId, initials: initialsOf(targets.get(t.userId)!), name: targets.get(t.userId)! }))
          .sort((x, y) => x.name.localeCompare(y.name));
        return { id: l.id, name: l.fullName, gender: l.gender, grades: w.grades, groups: leaderQuads(w, cfg.structure), ticked,
          lastCheckOn: lastOn, dueOn: due, status: statusOf(today, due, lastOn), inProgress: ticked && open.has(l.id), oversight };
      });
      return { leaders: sortRows(rows), rhythm: { cycleStart, intervalMonths }, today, viewerQuad: (a.quad as Quad | null) ?? null };
    },

    async leader(a, leaderId) {
      await assertOn();
      const l = await seenLeader(a, leaderId);
      const entries = (await repo.listByLeader(l.id)).map((e) => ({ ...e, mine: e.authorId === a.id }));
      return { leader: { id: l.id, name: l.fullName }, entries };
    },

    async upsert(a, rawId, body) {
      await assertOn();
      const id = parse(IdSchema, rawId);
      const d = parse(UpsertSchema, body);
      const l = await seenLeader(a, d.leaderId);
      const old = await repo.findEntry(id);
      if (old && old.leaderId !== l.id) throw new NotFoundError('Entry not found');
      if (old && old.authorId !== a.id) throw new ForbiddenError('Only the person who wrote this can change it.');
      if (old && old.kind !== d.kind) throw new BadRequestError('This entry is a different kind.');
      const at = now().toISOString();
      const saved = await repo.upsert({
        id, leaderId: l.id, leaderName: l.fullName, kind: d.kind, heldOn: d.heldOn, finished: d.kind === 'check' && d.finished,
        authorId: a.id, authorName: a.displayName, content: d.content, createdAt: at, updatedAt: at,
      });
      return { updatedAt: saved.updatedAt, finished: saved.finished };
    },

    async remove(a, rawId) {
      await assertOn();
      const id = parse(IdSchema, rawId);
      const e = await repo.findEntry(id);
      const l = e?.leaderId ? await activeLeader(e.leaderId) : null;
      if (!e || !l) throw new NotFoundError('Entry not found');
      const author = can(a, 'idcheck:use') && e.authorId === a.id;
      if (!author && !(await tickedFor(a, l.id))) throw new NotFoundError('Entry not found');
      await repo.deleteEntry(id);
    },

    async grid(a) {
      await assertOn();
      assertCan(a, 'idcheck:assign');
      const [active, users, grades, ticks] = await Promise.all([leaders.findActive(), deps.users.findAll(), gradesByLeader(), repo.ticks()]);
      const gOrder = (g: string | null) => (g === 'female' ? 0 : g === 'male' ? 1 : 2);
      const low = (id: string) => grades.get(id)?.[0] ?? Infinity;
      const rows = active
        .map((l) => ({ id: l.id, name: l.fullName, gender: l.gender, grades: grades.get(l.id) ?? [] }))
        .sort((x, y) => gOrder(x.gender) - gOrder(y.gender) || low(x.id) - low(y.id) || x.name.localeCompare(y.name));
      const columns = users.filter(isIdCheckTickTarget)
        .map((u) => ({ id: u.id, name: u.displayName, role: u.role }))
        .sort((x, y) => x.name.localeCompare(y.name));
      const rowIds = new Set(rows.map((r) => r.id)), colIds = new Set(columns.map((c) => c.id));
      return { rows, columns, ticks: ticks.filter((t) => rowIds.has(t.leaderId) && colIds.has(t.userId)) };
    },

    async setAccess(a, body) {
      await assertOn();
      assertCan(a, 'idcheck:assign');
      const d = parse(AccessSchema, body);
      const u = await deps.users.findById(d.userId);
      if (!u || !isIdCheckTickTarget(u)) throw new BadRequestError('Pick an active oversight or admin account.');
      const active = new Set((await leaders.findActive()).map((l) => l.id));
      if (d.leaderIds.some((id) => !active.has(id))) throw new BadRequestError('Pick active leaders only.');
      await repo.setTicks(d.userId, [...new Set(d.leaderIds)], d.on);
    },

    async archived(a) {
      await assertOn();
      assertCan(a, 'idcheck:assign');
      return (await repo.archivedGroups()).map((g) => ({ name: g.name, count: g.count, lastOn: g.lastOn }));
    },

    async archivedDelete(a, body) {
      await assertOn();
      assertCan(a, 'idcheck:assign');
      return { deleted: await repo.deleteArchived(parse(NameSchema, body).name) };
    },

    async archivedAttach(a, body) {
      await assertOn();
      assertCan(a, 'idcheck:assign');
      const d = parse(AttachSchema, body);
      const l = await activeLeader(d.leaderId);
      if (!l) throw notFound();
      return { moved: await repo.attachArchived(d.name, l.id, l.fullName) };
    },

    // ── IC-GIFTS (lane A) ──

    /**
     * Picks only, for every in-scope active leader, ticked or not (spec 5.7, the one deliberate non-ticked decrypt). Scope first,
     * then decrypt: giftPicks only ever sees ids from scopedActive. No tickedFor/seenLeader here; the repo type cannot carry a note.
     */
    async gifts(a) {
      const cfg = await assertOn();
      assertCan(a, 'idcheck:use');
      const ids = (await scopedActive(a, cfg)).map(({ l }) => l.id);
      const picks = await repo.giftPicks(ids);
      const out: GiftLeaderRow[] = [];
      for (const id of ids) {
        const p = picks.get(id);
        if (p) out.push({ leaderId: id, primary: p.primary, secondary: p.secondary, seeking: p.seeking, checkedOn: p.checkedOn });
      }
      return { gifts: GIFTS, leaders: out };
    },

    // ── IC-LG (lane B) ──

    async lifegroups(a, rawQ) {
      const cfg = await assertOn();
      assertCan(a, 'idcheck:use');
      const q = parse(LgQuery, rawQ ?? {}) as z.infer<typeof LgQuery>; // defaults applied (parse's T is the input type)
      const { lifegroupLeaderAttendance: marks, lifegroups: groupRepo, lifegroupWeeks: weekRepo, sessions: sessionRepo } = deps;
      if (!marks || !groupRepo || !weekRepo || !sessionRepo) throw new NotFoundError('Not built yet'); // unwired (tests only): the container passes all four
      const Q: Quad | null = isQuadOversight(a) ? (a.quad as Quad) : q.group === 'all' ? null : q.group; // quad oversight: its own quad, the param is ignored
      const [allRows, lifegroups, active, settings, sess, lgWeeks, grades] = await Promise.all([
        marks.findAll(), groupRepo.findAll(), leaders.findActive(), deps.settings.getSettings(), sessionRepo.findAll(), weekRepo.findAll(), gradesByLeader(),
      ]);
      // Terms exactly as lifegroup-stats.service: valid service weeks, else the lifegroup week rows.
      const svcDates = sess.filter((x) => x.isValid).map((x) => saturdayOf(x.sessionDate, cfg.structure.serviceDayOfWeek));
      const terms = computeTerms(svcDates.length ? svcDates : lgWeeks.map((w) => w.weekStart), settings.termGapDays);
      const viewerQuad = (a.quad as Quad | null) ?? null;
      const range = terms[q.term];
      if (!range) return { terms, viewerQuad, lifegroups: [], leaders: [] };
      // Active leaders only, before any count; names come only from here. Pool = all active (visitors can be out of scope); own = the scoped roster.
      const pool = active.map((l) => ({ name: l.fullName, ...withGrades(l, grades) }));
      const activeIds = new Set(pool.map((l) => l.id));
      const own = new Set(pool.filter((l) => inScope(a, l, cfg.structure)).map((l) => l.id));
      const rows = allRows.filter((r) => activeIds.has(r.leaderId) && inRange(r.weekStart, range));
      const built = buildLeaderLifegroups({ rows, lifegroups: lifegroups.map((g) => ({ id: g.id, name: g.fullName })), leaders: pool, own, q: Q, structure: cfg.structure });
      return { terms, viewerQuad, ...built };
    },
  };
}
