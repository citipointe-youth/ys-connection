import { z } from 'zod';
import { typedName } from '../core/validation/text';
import { generateId } from '../utils/id';
import { assertCan, cohortScoped, isQuadOversight, canAccessGrade, canAccessGender, canSetViewGrades, quadGenderOf, quadGradesOf, actorGrades, leaderInScope, assertLeaderInScope } from './access-control';
import type { ILeaderRepository, ISettingsRepository } from '../repositories/interfaces/entity-repositories';
import { MINISTRY_CONFIG_DEFAULTS, gradeRange, assertGradesInRange } from '../core/ministry-config';
import type { Leader } from '../core/entities/leader';
import type { Actor } from '../core/entities/user';
import type { Grade } from '../core/types/enums';
import { AppError, NotFoundError, ForbiddenError, BadRequestError, ConflictError } from '../core/errors/app-error';

const CreateLeaderSchema = z.object({
  fullName: typedName(100),
  gender: z.enum(['male', 'female', 'other']).nullable().optional(),
  grades: z.array(z.number().int().min(6).max(12)).optional(),
  smsTemplate: z.string().max(500).nullable().optional(),
});

export interface LeaderService {
  /** opts.inactive: the inactive leaders instead (Setup's list; same scoping, Setup roles only). */
  list(actor: Actor, opts?: { inactive?: boolean; pick?: boolean }): Promise<Leader[]>;
  get(actor: Actor, id: string): Promise<Leader>;
  create(actor: Actor, input: unknown): Promise<Leader>;
  update(actor: Actor, id: string, input: unknown): Promise<Leader>;
  remove(actor: Actor, id: string): Promise<void>;
  updateSmsTemplate(actor: Actor, id: string, smsTemplate: unknown): Promise<Leader>;
  // Self-service grade broadening: a leader (grade/quad login self-identifying
  // as this record) can add OTHER grades to their own coverage so they can see
  // and connect students from those grades too. Deliberately skips the
  // creator ownership check used by update() — same rationale as
  // updateSmsTemplate() (no server-side binding between an Actor and "the
  // leader they identify as"; most real leaders are auto-created by CSV
  // import, createdByGrade: null). F2 (review 2026-10-16): the leader must be
  // inside leaderInScope (the Home-picker rule). Gender is NEVER touched here —
  // that lock stays enforced by simply not accepting it as an input.
  updateGrades(actor: Actor, id: string, grades: unknown): Promise<Leader>;
  // The quad grade filter (Simple logins). input = { grades: number[] | null };
  // null = "back to my grades". Writes only viewGrades (repo.setViewGrades).
  setViewGrades(actor: Actor, id: string, input: unknown): Promise<Leader>;
}

const ViewGradesSchema = z.object({ grades: z.array(z.number().int()).min(1).nullable() });

/** A quad may only manage leaders within its gender + year bracket. */
// L1 (IA-78): refused before any clamp; a leader ticked in ID Checks does not widen this (writes stay quad-only).
function assertLeaderInQuadScope(actor: Actor, leader: Leader): void {
  const bracket = quadGradesOf(actor.quad);
  const qg = quadGenderOf(actor.quad);
  const gradeOk = leader.grades.length === 0 || leader.grades.some((g) => bracket.includes(g));
  const genderOk = leader.gender == null || leader.gender === qg;
  if (!gradeOk || !genderOk) throw new AppError('OUT_OF_SCOPE', 'This is not in your group.', 403);
}

// settings is optional for tests (container.ts always wires it);
// without it the grade range is the default structure (7-12).
/** ticksOf (L1, IA-78): the leaders ticked for a login in ID Checks; quad oversight may READ them (list, detail, pick). */
export function makeLeaderService(repo: ILeaderRepository, settings?: ISettingsRepository, ticksOf?: (userId: string) => Promise<Set<string>>): LeaderService {
  const extraOf = async (actor: Actor) => (isQuadOversight(actor) && ticksOf ? ticksOf(actor.id) : undefined);
  const assertInRange = async (grades: number[]) =>
    assertGradesInRange((settings ? (await settings.getSettings()).ministryConfig : MINISTRY_CONFIG_DEFAULTS).structure, grades);
  const structureOf = async () => (settings ? (await settings.getSettings()).ministryConfig.structure : undefined);
  return {
    async list(actor, opts) {
      assertCan(actor, 'leader:read');
      if (opts?.inactive) assertCan(actor, 'leader:write'); // the roles that have Setup
      const all = opts?.inactive ? (await repo.findAll()).filter((l) => !l.active) : await repo.findActive();
      // F-01 (FX3): ?pick=1 = the Home "who are you" pickers, strict leaderInScope (Bus keeps the plain list).
      if (opts?.pick) {
        const structure = settings ? (await settings.getSettings()).ministryConfig.structure : undefined;
        const extra = await extraOf(actor);
        return all.filter((l) => leaderInScope(actor, l, structure, extra));
      }

      if (actor.role === 'grade') {
        // Grade login sees only leaders of their own GENDER that are for any of
        // their grade(s) (or all-grades / created by them). actorGrades()
        // generalises the single-grade case to a multi-grade account (§5.1a).
        const myGrades = actorGrades(actor);
        return all.filter(
          (l) =>
            (l.gender == null || canAccessGender(actor, l.gender)) &&
            ((l.createdByGrade != null && myGrades.includes(l.createdByGrade)) ||
              l.grades.length === 0 ||
              l.grades.some((g) => myGrades.includes(g))),
        );
      }
      if (cohortScoped(actor)) {
        // Quad login sees only leaders within their quad's gender AND year bracket (quad oversight: plus its ticked ones).
        const qg = quadGenderOf(actor.quad);
        const extra = await extraOf(actor);
        return all.filter(
          (l) =>
            extra?.has(l.id) ||
            ((l.gender == null || l.gender === qg) &&
              (l.grades.length === 0 || l.grades.some((g) => canAccessGrade(actor, g)))),
        );
      }
      return all;
    },

    async get(actor, id) {
      assertCan(actor, 'leader:read');
      const l = await repo.findById(id);
      if (!l) throw new NotFoundError('Leader not found');
      assertLeaderInScope(actor, l, await structureOf(), await extraOf(actor)); // F2 (2026-10-16): same rule as /leaders?pick=1 and /connections/leader/:id
      return l;
    },

    async create(actor, input) {
      assertCan(actor, 'leader:write');
      // QA #3 (as Notices): the phone's id for this save. A resend returns the first leader, and Undo uses the removed
      // leader's own id, so a login bound to it (users.leader_id is text with no FK) still finds it.
      const data = CreateLeaderSchema.extend({ requestId: z.string().uuid().optional() }).parse(input);
      if (data.requestId) {
        const dup = await repo.findById(data.requestId);
        if (dup && dup.fullName !== data.fullName) throw new ConflictError('This save id is already used. Save again.');
        if (dup) return dup;
      }
      await assertInRange(data.grades ?? []);

      // Grade login: leader is automatically scoped to their grade
      let grades: Grade[];
      let leaderGender: Leader['gender'] = (data.gender ?? null) as Leader['gender'];
      if (actor.role === 'grade') {
        const myGrades = actorGrades(actor) as Grade[];
        if (myGrades.length === 0) throw new BadRequestError('Grade login has no grade assigned');
        grades = myGrades;
      } else if (cohortScoped(actor)) {
        // Quad login (and quad oversight): new leaders auto-set to the quad's gender; year focus limited to the bracket.
        const bracket = quadGradesOf(actor.quad, await structureOf()) as Grade[]; // QA #15: this ministry's bracket, Grade 6 only when it's on
        if (!bracket.length) throw new BadRequestError('This Junior/Senior login has no group set');
        const requested = (data.grades ?? []) as Grade[];
        const scoped = requested.filter((g) => bracket.includes(g));
        if (requested.length > 0 && scoped.length === 0) {
          throw new BadRequestError('Grades must be within your year bracket');
        }
        grades = scoped.length ? scoped : bracket;
        leaderGender = quadGenderOf(actor.quad);
      } else {
        grades = (data.grades ?? []) as Grade[];
      }

      const now = new Date().toISOString();
      const leader: Leader = {
        id: data.requestId ?? generateId(),
        fullName: data.fullName,
        gender: leaderGender,
        grades,
        active: true,
        createdByGrade: actor.role === 'grade' ? (actorGrades(actor)[0] ?? null) as Grade | null : null,
        smsTemplate: data.smsTemplate ?? null,
        createdAt: now,
        updatedAt: now,
      };
      return repo.save(leader);
    },

    async update(actor, id, input) {
      assertCan(actor, 'leader:write');
      const existing = await repo.findById(id);
      if (!existing) throw new NotFoundError('Leader not found');

      // Grade login can only update leaders they created (any of their grades)
      if (actor.role === 'grade' && !(existing.createdByGrade != null && actorGrades(actor).includes(existing.createdByGrade))) {
        throw new ForbiddenError('You can only edit leaders you created');
      }
      // Quad login can only edit leaders within their gender + year bracket
      if (cohortScoped(actor)) {
        assertLeaderInQuadScope(actor, existing);
      }

      const patch = CreateLeaderSchema.extend({ active: z.boolean().optional() }).partial().parse(input);
      await assertInRange(patch.grades ?? []);
      let nextGender: Leader['gender'] =
        patch.gender !== undefined ? ((patch.gender ?? null) as Leader['gender']) : existing.gender;
      let nextGrades: Grade[] = patch.grades !== undefined ? (patch.grades as Grade[]) : existing.grades;
      // Quad cannot move a leader outside their gender + bracket
      if (cohortScoped(actor)) {
        const bracket = quadGradesOf(actor.quad, await structureOf()) as Grade[]; // QA #15
        nextGender = quadGenderOf(actor.quad);
        if (patch.grades !== undefined) {
          const scoped = nextGrades.filter((g) => bracket.includes(g));
          if (nextGrades.length > 0 && scoped.length === 0) {
            throw new BadRequestError('Grades must be within your year bracket');
          }
          nextGrades = scoped.length ? scoped : bracket;
        }
      }
      const updated: Leader = {
        ...existing,
        fullName: patch.fullName ?? existing.fullName,
        gender: nextGender,
        grades: nextGrades,
        active: patch.active !== undefined ? patch.active : existing.active,
        smsTemplate: patch.smsTemplate !== undefined ? patch.smsTemplate : existing.smsTemplate,
        updatedAt: new Date().toISOString(),
      };
      return repo.save(updated);
    },

    async remove(actor, id) {
      assertCan(actor, 'leader:write');
      const existing = await repo.findById(id);
      if (!existing) throw new NotFoundError('Leader not found');
      if (actor.role === 'grade' && !(existing.createdByGrade != null && actorGrades(actor).includes(existing.createdByGrade))) {
        throw new ForbiddenError('You can only delete leaders you created');
      }
      if (cohortScoped(actor)) {
        assertLeaderInQuadScope(actor, existing);
      }
      await repo.delete(id);
    },

    // Self-service edit of the call-sheet "Message Custom" template. Deliberately
    // skips the creator/quad-scope ownership checks used by update(): there is no
    // server-side binding between an Actor and "the leader they identify as"
    // (getMyLeaderId() is a client-side convenience), and most self-identified
    // leaders were auto-created by CSV import (createdByGrade: null), which the
    // grade-role ownership check in update() would otherwise reject. The template
    // is a low-stakes preference field — it doesn't affect grade/gender/active
    // scoping — so only a leader inside leaderInScope may have it set (F2, review 2026-10-16).
    async updateSmsTemplate(actor, id, smsTemplate) {
      // QA 4: a junior leader has no leader:write, but this preference is theirs: leaderInScope below is "itself only".
      if (actor.role !== 'leader') assertCan(actor, 'leader:write');
      const existing = await repo.findById(id);
      if (!existing) throw new NotFoundError('Leader not found');
      assertLeaderInScope(actor, existing, await structureOf()); // F2
      const parsed = z.string().max(500).nullable().parse(smsTemplate);
      const updated: Leader = { ...existing, smsTemplate: parsed, updatedAt: new Date().toISOString() };
      return repo.save(updated);
    },

    async updateGrades(actor, id, grades) {
      assertCan(actor, 'leader:write');
      const existing = await repo.findById(id);
      if (!existing) throw new NotFoundError('Leader not found');
      assertLeaderInScope(actor, existing, await structureOf()); // F2
      const parsed = z.array(z.number().int().min(6).max(12)).parse(grades);
      await assertInRange(parsed);
      const updated: Leader = { ...existing, grades: parsed as Grade[], updatedAt: new Date().toISOString() };
      return repo.save(updated);
    },

    async setViewGrades(actor, id, input) {
      const [existing, cfg] = await Promise.all([repo.findById(id), settings ? settings.getSettings() : null]);
      if (!existing) throw new NotFoundError('Leader not found');
      if (!canSetViewGrades(actor, existing, cfg ? cfg.ministryConfig.structure : undefined)) throw new ForbiddenError("You cannot change this leader's grade filter");
      const parsed = ViewGradesSchema.safeParse(input);
      if (!parsed.success) throw new BadRequestError('Pick at least one grade, or reset to your grades');
      if (cohortScoped(actor)) assertLeaderInScope(actor, existing, cfg ? cfg.ministryConfig.structure : undefined); // BK-B1

      let grades: Grade[] | null = null;
      if (parsed.data.grades) {
        const structure = cfg ? cfg.ministryConfig.structure : MINISTRY_CONFIG_DEFAULTS.structure;
        const allowed = cohortScoped(actor)
          ? gradeRange(structure).filter((g) => quadGradesOf(actor.quad).includes(g))
          : gradeRange(structure);
        if (parsed.data.grades.some((g) => !allowed.includes(g))) {
          throw new BadRequestError('Grades must be within your grade range');
        }
        grades = [...new Set(parsed.data.grades)].sort((a, b) => a - b) as Grade[];
      }
      await repo.setViewGrades(id, grades);
      return { ...existing, viewGrades: grades };
    },
  };
}
