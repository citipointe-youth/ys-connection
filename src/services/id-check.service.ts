// ID Checks (spec 2026-10-30 §7.4-7.7a). Tick-only: a leader that is not ticked for the caller, missing or inactive
// answers 404 the same way, so the API never confirms who has records. Notes never go to any log (a privacy test pins
// this file), and validation issues are rewritten so they never carry a submitted value.
import { z } from 'zod';
import { assertCan, assignedQuadsByLeader, can, canSeeIdChecks, cohortScoped, isIdCheckTickTarget, leaderQuads, type StructureScope } from './access-control';
import { buildLeaderLifegroups, LgQuery, type LgReply } from './leader-lifegroups';
import { computeTerms, inRange, saturdayOf, type Terms } from './terms';
import { dueOn, statusOf, sortRows, type IdCheckStatus } from './id-check-rhythm';
import { ID_CHECK_KEYS, ID_CHECK_SECTIONS, type IdCheckSection } from '../core/id-check-questions';
import { GIFTS, GIFT_KEYS, GIFT_QUESTION_KEYS, type GiftDef } from '../core/spiritual-gifts';
import type {
  IIdCheckRepository, IQuadPinRepository, ILeaderRepository, IUserRepository, IConnectionRepository, IStudentRepository, ISettingsRepository,
  ILifegroupLeaderAttendanceRepository, ILifegroupRepository, ILifegroupWeekRepository, IServiceSessionRepository,
} from '../repositories/interfaces/entity-repositories';
import type { IdCheckEntry, IdCheckTick } from '../core/entities/id-check';
import type { Leader } from '../core/entities/leader';
import type { Actor } from '../core/entities/user';
import type { Quad } from '../core/types/enums';
import { AppError, BadRequestError, ForbiddenError, ModuleDisabledError, NotFoundError } from '../core/errors/app-error';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => { const t = Date.parse(`${v}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v; });
const Answer = z.object({ asked: z.boolean(), note: z.string().max(4000), picks: z.array(z.string()).max(GIFTS.length).optional() }).strict();
/** Gift picks (spec 4.8): only on the three gift questions, known keys, no duplicate in a list, never both primary and secondary. Fixed message, no value. */
const picksOk = (answers: Record<string, z.infer<typeof Answer>>): boolean => {
  for (const [k, a] of Object.entries(answers)) {
    if (a.picks === undefined) continue;
    if (!GIFT_QUESTION_KEYS.includes(k)) return false;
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
const SECTION_KEYS: ReadonlySet<string> = new Set(ID_CHECK_SECTIONS.map((s) => s.key));
const UpsertSchema = z.discriminatedUnion('kind', [
  z.object({ ...Base, kind: z.literal('check'), content: z.object({
    answers: z.record(z.string().refine((k) => ID_CHECK_KEYS.has(k), 'Unknown question'), Answer),
    nextTime: z.string().max(8000),
    sections: z.record(z.string().refine((k) => SECTION_KEYS.has(k), 'Invalid'), z.string().max(4000)).optional(), // 10 Dec: one comment per section
  }).strict().refine((c) => picksOk(c.answers), 'Invalid') }),
  // 10 Dec: a gift update between checks = a note that may carry picks on the three gift questions (nothing else).
  z.object({ ...Base, kind: z.literal('note'), content: z.object({
    text: z.string().max(8000),
    answers: z.record(z.string().refine((k) => GIFT_QUESTION_KEYS.includes(k), 'Invalid'), Answer).optional(),
  }).strict().refine((c) => !c.answers || picksOk(c.answers), 'Invalid') }),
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
  status: IdCheckStatus; groups: Quad[]; inProgress: { entryId: string; authorName: string; mine: boolean } | null;
};
export type OverviewRow = {
  id: string; name: string; gender: string | null; grades: number[]; groups: Quad[]; ticked: boolean;
  lastCheckOn: string | null; dueOn: string; status: IdCheckStatus; inProgress: boolean;
};
export type GiftLeaderRow = { leaderId: string; primary: string[]; secondary: string[]; seeking: string[]; checkedOn: string };
export type IdCheckGridRow = { id: string; name: string; gender: string | null; grades: number[] };


export interface IdCheckService {
  list(a: Actor): Promise<{ leaders: IdCheckListRow[]; questions: readonly IdCheckSection[]; gifts: readonly GiftDef[];
    rhythm: { cycleStart: string; intervalMonths: number }; today: string }>;
  overview(a: Actor): Promise<{ leaders: OverviewRow[]; rhythm: { cycleStart: string; intervalMonths: number }; today: string; viewerQuad: Quad | null }>;
  leader(a: Actor, leaderId: string): Promise<{ leader: { id: string; name: string }; entries: (IdCheckEntry & { mine: boolean })[] }>;
  upsert(a: Actor, id: string, body: unknown): Promise<{ updatedAt: string; finished: boolean }>;
  remove(a: Actor, id: string): Promise<void>;
  grid(a: Actor): Promise<{ rows: IdCheckGridRow[]; columns: { id: string; name: string; role: string; quad: string | null; leaderName: string }[]; ticks: IdCheckTick[] }>;
  setAccess(a: Actor, body: unknown): Promise<void>;
  archived(a: Actor): Promise<{ name: string; count: number; lastOn: string }[]>;
  archivedDelete(a: Actor, body: unknown): Promise<{ deleted: number }>;
  archivedAttach(a: Actor, body: unknown): Promise<{ moved: number }>;
  gifts(a: Actor): Promise<{ gifts: readonly GiftDef[]; leaders: GiftLeaderRow[] }>;
  lifegroups(a: Actor, q: unknown): Promise<{ terms: Terms; viewerQuad: Quad | null } & LgReply>;
}

export function makeIdCheckService(deps: {
  repo: IIdCheckRepository; leaders: ILeaderRepository; users: IUserRepository; pins?: Pick<IQuadPinRepository, 'findAll'>; connections: IConnectionRepository;
  students: IStudentRepository; settings: ISettingsRepository; now?: () => Date;
  lifegroupLeaderAttendance: ILifegroupLeaderAttendanceRepository; lifegroups: ILifegroupRepository;
  lifegroupWeeks: ILifegroupWeekRepository; sessions: IServiceSessionRepository;
}): IdCheckService {
  const { repo, leaders } = deps;
  const now = deps.now ?? (() => new Date());
  const notFound = () => new NotFoundError('Leader not found');

  // Off by default: every route answers 404 (ModuleDisabledError) and stored entries are kept. Then the quad leader PIN: a shared
  // Junior/Senior login gets its own code, so the app asks for the PIN instead of showing a refusal.
  async function assertOn(a: Actor) {
    const cfg = (await deps.settings.getSettings()).ministryConfig;
    if (cfg.modules.idChecks !== 'on') throw new ModuleDisabledError('ID Checks');
    if (a.role === 'quad' && !can(a, 'idcheck:use')) throw new AppError('PIN_REQUIRED', 'Enter the quad leader PIN.', 403);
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
  const withGrades = (l: Leader, g: Map<string, number[]>, as: Map<string, string[]>) =>
    ({ id: l.id, gender: l.gender, grades: [...new Set([...(g.get(l.id) ?? []), ...l.grades])].sort((x, y) => x - y), assigned: as.get(l.id) });
  /** Student leader accounts: the quad an admin gave each one adds that leader to the quad's lists (grades alone would never place a student). */
  const assignedQuads = async () => assignedQuadsByLeader(await deps.users.findAll());
  /** T11 (Thomas 10 Dec): a quad login (quad oversight, or a shared login with the PIN open) lists only the leaders ticked for it; null = no tick limit (admin, all-quad oversight). */
  async function tickLimit(a: Actor): Promise<Set<string> | null> {
    if (!cohortScoped(a)) return null;
    return new Set((await repo.ticks()).filter((t) => t.userId === a.id).map((t) => t.leaderId));
  }
  /** The active leaders the caller may list, each with its working grades: everyone for admin and all-quad oversight; for a quad login
   *  the leaders ticked for it, whatever their own quad (Tom 17 Dec: a Junior leader may be discipled by the Senior quad leader). */
  async function scopedActive(a: Actor) {
    const [g, only, as] = await Promise.all([gradesByLeader(), tickLimit(a), assignedQuads()]);
    return (await leaders.findActive()).map((l) => ({ l, w: withGrades(l, g, as) }))
      .filter(({ l }) => !only || only.has(l.id));
  }

  /** Today in the ministry time zone and the rhythm math of one leader row: shared by the list and the overview so the two screens cannot diverge. */
  const rhythmFor = (cfg: { structure: StructureScope & { timeZone: string }; idChecks: { cycleStart: string; intervalMonths: number } }) => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: cfg.structure.timeZone }).format(now());
    const { cycleStart, intervalMonths } = cfg.idChecks;
    return { today, rhythm: { cycleStart, intervalMonths }, row: (lastOn: string | null) => {
      const due = dueOn(today, cycleStart, intervalMonths, lastOn);
      return { lastCheckOn: lastOn, dueOn: due, status: statusOf(today, due, lastOn) };
    } };
  };

  return {
    async list(a) {
      const cfg = await assertOn(a);
      assertCan(a, 'idcheck:use');
      const { today, rhythm, row } = rhythmFor(cfg);
      const ticked = new Set((await repo.ticks()).filter((t) => t.userId === a.id).map((t) => t.leaderId));
      const mine = (await leaders.findActive()).filter((l) => ticked.has(l.id)); // own ticks only: no admin short-cut
      const ids = mine.map((l) => l.id);
      const [last, open, grades, as] = await Promise.all([repo.lastFinished(ids), repo.inProgress(ids), gradesByLeader(), assignedQuads()]);
      const rows = mine.map((l): IdCheckListRow => {
        const p = open.get(l.id);
        const w = withGrades(l, grades, as);
        return { id: l.id, name: l.fullName, gender: l.gender, grades: w.grades, groups: leaderQuads(w, cfg.structure, w.assigned), ...row(last.get(l.id) ?? null),
          inProgress: p ? { entryId: p.id, authorName: p.authorName, mine: p.authorId === a.id } : null };
      });
      return { leaders: sortRows(rows), questions: ID_CHECK_SECTIONS, gifts: GIFTS, rhythm, today };
    },

    async overview(a) {
      const cfg = await assertOn(a);
      assertCan(a, 'idcheck:use');
      const { today, rhythm, row } = rhythmFor(cfg);
      const active = await scopedActive(a);
      const ids = active.map(({ l }) => l.id);
      // I-2 (10 Dec): no oversight names or initials leave the server; only the caller's own ticks are read.
      const [last, open, ticks] = await Promise.all([repo.lastFinished(ids), repo.inProgress(ids), repo.ticks()]);
      const mine = new Set(ticks.filter((t) => t.userId === a.id).map((t) => t.leaderId));
      const rows = active.map(({ l, w }): OverviewRow => {
        const ticked = mine.has(l.id);
        return { id: l.id, name: l.fullName, gender: l.gender, grades: w.grades, groups: leaderQuads(w, cfg.structure, w.assigned), ticked,
          ...row(last.get(l.id) ?? null), inProgress: ticked && open.has(l.id) };
      });
      return { leaders: sortRows(rows), rhythm, today, viewerQuad: a.quad ?? null };
    },

    async leader(a, leaderId) {
      await assertOn(a);
      const l = await seenLeader(a, leaderId);
      const entries = (await repo.listByLeader(l.id)).map((e) => ({ ...e, mine: e.authorId === a.id }));
      return { leader: { id: l.id, name: l.fullName }, entries };
    },

    async upsert(a, rawId, body) {
      await assertOn(a);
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
        authorId: a.id, authorName: a.pinName || a.displayName, content: d.content, createdAt: at, updatedAt: at,
      });
      return { updatedAt: saved.updatedAt, finished: saved.finished };
    },

    async remove(a, rawId) {
      await assertOn(a);
      const id = parse(IdSchema, rawId);
      const e = await repo.findEntry(id);
      const l = e?.leaderId ? await activeLeader(e.leaderId) : null;
      if (!e || !l) throw new NotFoundError('Entry not found');
      const author = can(a, 'idcheck:use') && e.authorId === a.id;
      if (!author && !(await tickedFor(a, l.id))) throw new NotFoundError('Entry not found');
      await repo.deleteEntry(id);
    },

    async grid(a) {
      await assertOn(a);
      assertCan(a, 'idcheck:assign');
      const [active, users, grades, ticks, pins] = await Promise.all([leaders.findActive(), deps.users.findAll(), gradesByLeader(), repo.ticks(), deps.pins?.findAll() ?? []]);
      const leaderName = new Map(pins.map((p) => [p.userId, p.leaderName])); // a shared login's column is headed by its quad leader
      const gOrder = (g: string | null) => (g === 'female' ? 0 : g === 'male' ? 1 : 2);
      const low = (id: string) => grades.get(id)?.[0] ?? Infinity;
      const rows = active
        .map((l) => ({ id: l.id, name: l.fullName, gender: l.gender, grades: grades.get(l.id) ?? [] }))
        .sort((x, y) => gOrder(x.gender) - gOrder(y.gender) || low(x.id) - low(y.id) || x.name.localeCompare(y.name));
      const columns = users.filter(isIdCheckTickTarget)
        .map((u) => ({ id: u.id, name: u.displayName, role: u.role, quad: u.quad ?? null, leaderName: (u.role === 'quad' && leaderName.get(u.id)) || '' }))
        .sort((x, y) => x.name.localeCompare(y.name));
      const rowIds = new Set(rows.map((r) => r.id)), colIds = new Set(columns.map((c) => c.id));
      return { rows, columns, ticks: ticks.filter((t) => rowIds.has(t.leaderId) && colIds.has(t.userId)) };
    },

    async setAccess(a, body) {
      await assertOn(a);
      assertCan(a, 'idcheck:assign');
      const d = parse(AccessSchema, body);
      const u = await deps.users.findById(d.userId);
      if (!u || !isIdCheckTickTarget(u)) throw new BadRequestError('Pick an active oversight, admin or Junior/Senior account.');
      const active = new Set((await leaders.findActive()).map((l) => l.id));
      if (d.leaderIds.some((id) => !active.has(id))) throw new BadRequestError('Pick active leaders only.');
      await repo.setTicks(d.userId, [...new Set(d.leaderIds)], d.on);
    },

    async archived(a) {
      await assertOn(a);
      assertCan(a, 'idcheck:assign');
      return (await repo.archivedGroups()).map((g) => ({ name: g.name, count: g.count, lastOn: g.lastOn }));
    },

    async archivedDelete(a, body) {
      await assertOn(a);
      assertCan(a, 'idcheck:assign');
      return { deleted: await repo.deleteArchived(parse(NameSchema, body).name) };
    },

    async archivedAttach(a, body) {
      await assertOn(a);
      assertCan(a, 'idcheck:assign');
      const d = parse(AttachSchema, body);
      const l = await activeLeader(d.leaderId);
      if (!l) throw notFound();
      return { moved: await repo.attachArchived(d.name, l.id, l.fullName) };
    },

    /**
     * Picks only, for every in-scope active leader, ticked or not (spec 5.7, the one deliberate non-ticked decrypt). Scope first,
     * then decrypt: giftPicks only ever sees ids from scopedActive. No tickedFor/seenLeader here; the repo type cannot carry a note.
     */
    async gifts(a) {
      await assertOn(a);
      assertCan(a, 'idcheck:use');
      const ids = (await scopedActive(a)).map(({ l }) => l.id);
      const picks = await repo.giftPicks(ids);
      const out: GiftLeaderRow[] = [];
      for (const id of ids) {
        const p = picks.get(id);
        if (p) out.push({ leaderId: id, primary: p.primary, secondary: p.secondary, seeking: p.seeking, checkedOn: p.checkedOn });
      }
      return { gifts: GIFTS, leaders: out };
    },

    async lifegroups(a, rawQ) {
      const cfg = await assertOn(a);
      assertCan(a, 'idcheck:use');
      const q = parse(LgQuery, rawQ ?? {}) as z.infer<typeof LgQuery>; // defaults applied (parse's T is the input type)
      const viewerQuad = a.quad ?? null;
      const Q: Quad | null = cohortScoped(a) ? viewerQuad : q.group === 'all' ? null : q.group; // a quad login: its own quad, the param is ignored
      const [allRows, lifegroups, active, settings, sess, lgWeeks, grades, allow, as] = await Promise.all([
        deps.lifegroupLeaderAttendance.findAll(), deps.lifegroups.findAll(), leaders.findActive(), deps.settings.getSettings(),
        deps.sessions.findAll(), deps.lifegroupWeeks.findAll(), gradesByLeader(), tickLimit(a), assignedQuads(),
      ]);
      // Terms exactly as lifegroup-stats.service: valid service weeks, else the lifegroup week rows.
      const svcDates = sess.filter((x) => x.isValid).map((x) => saturdayOf(x.sessionDate, cfg.structure.serviceDayOfWeek));
      const terms = computeTerms(svcDates.length ? svcDates : lgWeeks.map((w) => w.weekStart), settings.termGapDays);
      const range = terms[q.term];
      if (!range) return { terms, viewerQuad, lifegroups: [], leaders: [] };
      // Active leaders only, before any count; names come only from here. Pool = all active (visitors can be out of scope); own = the scoped roster.
      const pool = active.map((l) => ({ name: l.fullName, ...withGrades(l, grades, as) }));
      const activeIds = new Set(pool.map((l) => l.id));
      const rows = allRows.filter((r) => activeIds.has(r.leaderId) && inRange(r.weekStart, range));
      const built = buildLeaderLifegroups({ rows, lifegroups: lifegroups.map((g) => ({ id: g.id, name: g.fullName })), leaders: pool, ticked: allow, q: Q, structure: cfg.structure });
      return { terms, viewerQuad, ...built };
    },
  };
}
