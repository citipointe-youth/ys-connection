import type { Actor } from '../core/entities/user';
import { gradeBands, groupScopeOf, QUADS, type Quad, type UserRole } from '../core/types/enums';
import { ForbiddenError } from '../core/errors/app-error';
import type { Modules, NewYouthMode } from '../core/ministry-config';

// All actions in the system
export type Action =
  | 'student:read'            // view student list
  | 'student:read:sensitive'  // view mobile/parent phone
  | 'student:write'           // create/update/delete students
  | 'leader:read'             // view leaders
  | 'leader:write'            // create/update leaders (quad, oversight, admin)
  | 'connection:write'        // connect/disconnect students to leaders
  | 'overview:read'           // view ministry-wide overview stats
  | 'atrisk:read'             // view at-risk data
  | 'import:run'              // upload CSV data
  | 'connection:import'       // admin-only: bulk import/export of connection allocations
  | 'admin:manage'            // settings, accounts, year-rollover
  | 'prayer:read'             // view prayer requests in scope
  | 'prayer:write'            // add/edit/mark/delete a prayer in scope
  | 'prayer:import'           // admin-only: bulk CSV import/export of prayers
  | 'notice:write'            // admin + oversight: send and delete notices (quad logins only read theirs)
  | 'notice:alerts'           // admin + oversight + quad: turn notice alerts (web push) on/off for this device
  | 'bus:use'                 // open Bus Ministry, My car
  | 'bus:roster'              // add/edit/remove riders, New Person
  | 'bus:coordinate'          // route edits on Assign (Generate/Move/Undo), removing another's own car
  | 'bus:lift'                // request a drop home for a checked-in student (every role incl. checkin, D10)
  | 'bus:analysis'            // Past nights, new-people linking (route analysis is bus:coordinate)
  | 'intake:write'            // New youth screen: submit the Elvanto connect forms
  | 'link:use'                // Elvanto link: check-in, actions, batch, lifegroups, flows, status
  | 'link:admin'              // Elvanto link, admin only: matching, log, detail, cancel anyone's, settle unclear rows
  | 'intake:admin'            // T4 (X19): youth intake + consents through the link, admin only (not oversight)
  | 'link:flowRemove'         // rev 6 (R4): remove someone from an Elvanto flow step, bulk Complete (admin + oversight)
  | 'idcheck:use'             // ID Checks: open the module (oversight + admin); reading a leader also needs a tick
  | 'idcheck:assign';         // ID Checks: the tick grid and archived history (admin)

const ROLE_PERMISSIONS: Record<UserRole, Set<Action>> = {
  // leader (junior leader, §5.2) — read-only, scoped to their OWN connected
  // students. Can view students (incl. phone for call sheets), their at-risk
  // health, and leader records. No connection:write, no leader:write, no
  // overview:read (no ministry-wide stats), no import/admin.
  leader: new Set<Action>([
    'student:read',
    'student:read:sensitive',
    'leader:read',
    'atrisk:read',
    'prayer:read',
    'prayer:write',
    'bus:lift',        // Student leader (2026-12): no Bus screen or roster; only the door's "Lift home tonight?"
    'intake:write',
    'link:use',
  ]),
  // quad — full add/edit/allocate within their gender + year bracket
  quad: new Set<Action>([
    'student:read',
    'student:read:sensitive',
    'leader:read',
    'leader:write',
    'connection:write',
    'overview:read',
    'atrisk:read',
    'prayer:read',
    'prayer:write',
    'bus:use',
    'bus:lift',
    'bus:roster',
    'bus:coordinate',
    'intake:write',
    'link:use',
    'notice:alerts',
  ]),
  // oversight — ministry-wide access; can import data
  oversight: new Set<Action>([
    'student:read',
    'student:read:sensitive',
    'student:write',
    'leader:read',
    'leader:write',
    'connection:write',
    'overview:read',
    'atrisk:read',
    'import:run',
    'prayer:read',
    'prayer:write',
    'notice:write',
    'notice:alerts',
    'bus:use',
    'bus:lift',
    'bus:roster',
    'bus:coordinate',
    'bus:analysis',
    'intake:write',
    'link:use',
    'link:flowRemove',
    'idcheck:use',
  ]),
  // checkin (D10): the door tablet login. Exactly these three, nothing else; the route allowlist (CI-1) is the real fence.
  checkin: new Set<Action>([
    'link:use',
    'intake:write',
    'bus:lift',
  ]),
  // admin — everything including back-office management
  admin: new Set<Action>([
    'student:read',
    'student:read:sensitive',
    'student:write',
    'leader:read',
    'leader:write',
    'connection:write',
    'overview:read',
    'atrisk:read',
    'import:run',
    'connection:import',
    'admin:manage',
    'prayer:read',
    'prayer:write',
    'notice:write',
    'notice:alerts',
    'prayer:import',
    'bus:use',
    'bus:lift',
    'bus:roster',
    'bus:coordinate',
    'bus:analysis',
    'intake:write',
    'link:use',
    'link:admin',
    'intake:admin',
    'link:flowRemove',
    'idcheck:use',
    'idcheck:assign',
  ]),
};

// L1 (G1-20, VA-B7): quad oversight (oversight with a quad) loses the ministry-wide CSV import and with it the
// Connection Audit (IA-80).
/** The shared door-tablet login (role `checkin`): the one place that names it. */
export const isDoor = (a: { role: string }): boolean => a.role === 'checkin';
export function can(actor: Actor, action: Action): boolean {
  if (action === 'import:run' && isQuadOversight(actor)) return false;
  if (action === 'idcheck:use' && actor.role === 'quad') return !!actor.pinOpen && !!actor.quad; // Leaders Discipleship, behind the quad leader PIN
  return ROLE_PERMISSIONS[actor.role]?.has(action) ?? false;
}

type RoleQuad = { role: UserRole; quad?: string | null };
/** L1: sees every quad: admin, or oversight with no quad (all-quad oversight). */
export function seesAll(a: RoleQuad): boolean {
  return a.role === 'admin' || (a.role === 'oversight' && !a.quad);
}
/** L1: an oversight login tied to one quad. */
export function isQuadOversight(a: RoleQuad): boolean {
  return a.role === 'oversight' && !!a.quad;
}
/** L1: scoped to one quad's grades + gender: a quad login or quad oversight. */
export function cohortScoped(a: RoleQuad): boolean {
  return a.role === 'quad' || isQuadOversight(a);
}
/** Student leader login (role `leader` with a quad): its quad's numbers and alerts, nothing more. A leader with no quad stays a plain leader. */
const hasLeaderQuad = (a: RoleQuad): boolean => a.role === 'leader' && !!a.quad;
/** The stats screens (overview, trends, lifegroup stats): overview:read holders as they are; a Student leader with a quad as a quad login
 *  of that quad (the returned copy is what the service scopes by); anyone else 403. */
export function assertStats(actor: Actor): Actor {
  if (can(actor, 'overview:read')) return actor;
  if (hasLeaderQuad(actor)) return { ...actor, role: 'quad', gender: quadGenderOf(actor.quad) };
  throw new ForbiddenError(`Role '${actor.role}' cannot perform 'overview:read'`);
}
/** Holds the drop-home request and nothing else of Bus (the door and the Student leader). */
export const liftOnly = (a: Actor): boolean => can(a, 'bus:lift') && !can(a, 'bus:use');
/** The lifegroup report (Elvanto link) is not for a Student leader. */
export const canLifegroupReport = (a: Actor): boolean => a.role !== 'leader';
/** Gets the alerts of quad `q`: a quad login, quad oversight, or a Student leader with that quad. */
export const quadAlertLogin = (u: RoleQuad, q: string): boolean => (cohortScoped(u) || hasLeaderQuad(u)) && u.quad === q;
/** Leaders Discipleship: the quad(s) an admin gave each Student leader account (leaderId -> quads). */
export function assignedQuadsByLeader(users: readonly { role: UserRole; status: string; leaderId?: string | null; quad?: string | null }[]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const u of users) if (u.status === 'active' && hasLeaderQuad(u) && u.leaderId) m.set(u.leaderId, [...(m.get(u.leaderId) ?? []), u.quad!]);
  return m;
}
/** L1: the active quad oversight login(s) of a quad (L5's nudge and recipients). */
export function quadOversightLogins<U extends { role: UserRole; quad?: string | null; status: string }>(users: U[], quad: string): U[] {
  return users.filter((u) => u.status === 'active' && u.role === 'oversight' && u.quad === quad);
}

/** ID Checks (spec 2026-10-30 §7.4): the role must allow it AND the caller must be ticked. No admin short-cut;
 *  a tick held by an account that may not use it (e.g. a shared login with no open PIN) is inert. */
export function canSeeIdChecks(actor: Actor, tickedUserIds: Set<string>): boolean {
  return can(actor, 'idcheck:use') && tickedUserIds.has(actor.id);
}

/** Who a tick may name: an active oversight or admin account, or a shared Junior/Senior login (its quad leader reads behind the PIN). */
export function isIdCheckTickTarget(u: RoleQuad & { status: string }): boolean {
  return u.status === 'active' && (u.role === 'oversight' || u.role === 'admin' || (u.role === 'quad' && !!u.quad));
}

/** L1: a junior leader receives only newp_assign and newp_follow (a new person given to them); notice:alerts holders any kind.
 *  A Student leader with a quad also gets 'newp' (a new person in its quad). */
export function receivesAlertKind(u: { role: UserRole; quad?: string | null }, kind: string): boolean {
  if (u.role === 'leader') return kind === 'newp_assign' || kind === 'newp_follow' || (kind === 'newp' && hasLeaderQuad(u));
  return can(u as unknown as Actor, 'notice:alerts');
}

/** Who a notice's alert goes to: active admin/oversight (every notice) and the active quad logins it is addressed to. */
export function receivesNoticePush(u: { role: UserRole; quad?: string | null; status: string }, recipients: readonly string[]): boolean {
  if (u.status !== 'active') return false;
  if (seesAll(u)) return true;
  return (cohortScoped(u) || hasLeaderQuad(u)) && !!u.quad && recipients.includes(u.quad);
}

// The off / admin / on module mode (newYouthForms): 'on' = everyone, 'admin' = the
// admin login only, 'off' = nobody. Used by New person and the link screens (T10).
// L6 AD-?2 A: the schema reads a stored 'admin' as 'on', so the admin branch below is unreachable (kept for the contract type).
export function modeAllows(actor: Actor, mode: NewYouthMode): boolean {
  return mode === 'on' || (mode === 'admin' && actor.role === 'admin');
}

// T4 (X19): the Intake screens (module intakeAdmin, a plain off/on switch) are the admin login's only.
export function canUseIntakeAdmin(actor: Actor, mode: 'off' | 'on'): boolean {
  return mode === 'on' && can(actor, 'intake:admin');
}

// Who may use the New person screen (module key newYouthForms).
export function canUseNewYouth(actor: Actor, mode: NewYouthMode): boolean {
  return can(actor, 'intake:write') && modeAllows(actor, mode);
}

/** Who may change a flow person's leader in the app (link_flow_assign only, never Elvanto): admin and oversight; in End of night
 *  a quad login too, for the people it already sees. */
export function canAssignFlow(actor: Actor, modules: Pick<Modules, 'newYouthForms' | 'newPersonFollowUp'>): boolean {
  if (actor.role === 'admin' || actor.role === 'oversight') return true;
  return actor.role === 'quad' && modules.newPersonFollowUp === 'night' && canUseNewYouth(actor, modules.newYouthForms);
}

// Who may save a leader's Grades filter (PATCH /leaders/:id/view-grades): admin and all-quad oversight any leader;
// quad and quad oversight a leader of their quad; a junior leader only its own record.
export function canSetViewGrades(actor: Actor, leader: { id: string; gender: string | null; grades: readonly number[] }, structure?: StructureScope): boolean {
  if (seesAll(actor)) return true;
  if (cohortScoped(actor)) return leaderInScope(actor, leader, structure);
  if (actor.role === 'leader') return !!actor.leaderId && actor.leaderId === leader.id;
  return false;
}

// T6 (2026-10-13): who may add or remove a lifegroup member through the Elvanto link: admin and oversight, or a link
// login whose "I am" leader leads that group in Elvanto (the caller works out leadsGroup).
// L1: quad oversight edits any group it can see (groupVisible).
export function canEditGroupMembers(actor: Actor, leadsGroup: boolean, groupVisible: boolean): boolean {
  if (seesAll(actor)) return true;
  if (isQuadOversight(actor)) return groupVisible;
  return leadsGroup && can(actor, 'link:use');
}

// R1 (LINK_REV 6): only admin and oversight still get a DO NOT CONTACT student's mobile / parent phone. L1: quad
// oversight per student, its quad's only; with no student it answers false for quad oversight (fail closed).
export function canSeeDncPhones(actor: Actor, student?: { grade: number | null; gender: string | null }, structure?: StructureScope): boolean {
  return isAdminRole(actor) && (seesAll(actor) || (!!student && canAccessStudent(actor, student.grade, student.gender ?? '', structure)));
}
// The ministry-wide logins (admin, oversight): the Elvanto link's flows, groups and youth pickers see everyone.
export function isAdminRole(actor: Actor): boolean {
  return actor.role === 'admin' || actor.role === 'oversight';
}

export function assertCan(actor: Actor, action: Action): void {
  if (!can(actor, action)) {
    throw new ForbiddenError(`Role '${actor.role}' cannot perform '${action}'`);
  }
}

/**
 * A junior-leader (§5.2) may only act on their OWN linked leader record. Used to
 * lock leaderId-parameterised read paths (own connections, own follow-up) so a
 * `leader` login can't pass another leader's id. No-op for every other role.
 */
export function assertLeaderSelf(actor: Actor, leaderId: string): void {
  if (actor.role === 'leader' && actor.leaderId !== leaderId) {
    throw new ForbiddenError('Student leaders can only view their own connections');
  }
}

/**
 * F-01 (FX3): the strict "may this login see this leader's students" rule, used by the Home pickers
 * (`GET /leaders?pick=1`) and the leader-detail routes. Admin/oversight: any leader. Junior leader: itself only.
 * Quad/quad oversight: same gender (null fails) AND grades intersect the login's bracket ([] fails).
 */
export function leaderInScope(actor: Actor, leader: { id: string; gender: string | null; grades: readonly number[] }, structure?: StructureScope, extra?: ReadonlySet<string>): boolean {
  if (seesAll(actor)) return true;
  if (actor.role === 'leader') return !!actor.leaderId && actor.leaderId === leader.id;
  if (!cohortScoped(actor)) return false;
  if (extra?.has(leader.id)) return true; // IA-78: a leader ticked for quad oversight in ID Checks (reads only)
  return leader.gender != null && canAccessGender(actor, leader.gender, structure) && leader.grades.some((g) => canAccessGrade(actor, g, structure));
}

/**
 * Leaders Discipleship (spec 3.4): the quads a leader shows under, from gender and grades (connected-student grades
 * unioned with Leader.grades is the caller's job). No gender or no grades = [] (All only). Agrees with leaderInScope
 * for quad oversight under a strict genderPolicy; the id-check service's inScope adds this rule so it agrees under every policy (a test pins both).
 */
export function leaderQuads(leader: { gender: string | null; grades: readonly number[] }, structure?: StructureScope, assigned?: readonly string[]): Quad[] {
  return QUADS.filter((q) => assigned?.includes(q) || (quadGenderOf(q) === normGender(leader.gender) && quadGradesOf(q, structure).some((g) => leader.grades.includes(g))));
}

/**
 * The one leader-scope check for the ID Checks overview, gifts and lifegroups routes (D3, strict quad rule): no `extra`, so no IA-78
 * tick exception, and a cohort-scoped login sees exactly the leaders that show under its quad, whatever genderPolicy says.
 */
export const inScope = (a: Actor, l: { id: string; gender: string | null; grades: readonly number[]; assigned?: readonly string[] }, structure?: StructureScope) =>
  seesAll(a) || (cohortScoped(a) && !!l.assigned?.includes(a.quad as string)) || (leaderInScope(a, l, structure) && leaderQuads(l, structure).includes(a.quad as Quad));

/** F-01: refuse (403) a leader outside leaderInScope. */
export function assertLeaderInScope(actor: Actor, leader: { id: string; gender: string | null; grades: readonly number[] }, structure?: StructureScope, extra?: ReadonlySet<string>): void {
  if (!leaderInScope(actor, leader, structure, extra)) throw new ForbiddenError('This leader is not one of yours');
}

/** F-01: which of a leader's students this login may see (junior leader: all of its own; quad/quad oversight: canAccessStudent). */
export function leaderStudentVisible(actor: Actor, s: { grade: number | null; gender: string }, structure?: StructureScope): boolean {
  return actor.role === 'leader' || canAccessStudent(actor, s.grade, s.gender, structure);
}

/**
 * F3 (review 2026-10-16): the one rule for reading ONE student's record by id — `GET /students/:id` and
 * `GET /connections/student/:id` — so the detail modal's two calls always agree. A quad login (and quad oversight)
 * stays on its bracket + gender. Junior leaders are decided by their own connections (the caller checks that).
 */
export function studentRecordVisible(actor: Actor, s: { grade: number | null; gender: string }, structure?: StructureScope): boolean {
  if (seesAll(actor)) return true;
  if (cohortScoped(actor)) return canAccessStudent(actor, s.grade, s.gender, structure);
  return false;
}

/**
 * Structure config relevant to scoping (§5.1/§5.2 of the generalisation design).
 * Passed by services from `settings.ministryConfig.structure`. Optional at every
 * call site so the existing tests (which don't pass it) and any not-yet-migrated
 * caller keep today's YS Brisbane behaviour: undefined ⇒ grades-quads + strict.
 */
export interface StructureScope {
  cohortModel?: 'grades-quads' | 'none';
  genderPolicy?: 'strict' | 'soft' | 'off';
  gradeMin?: number;
  gradeMax?: number;
}

/**
 * Returns true if the actor can access data for a given grade.
 * - quad / quad oversight: all grades within their quad, whatever the cohortModel
 * - all-quad oversight/admin: all grades
 */
// `structure` param kept (unused here) for call-site symmetry with
// canAccessGender/genderScopeOf below, which do read it.
export function canAccessGrade(actor: Actor, grade: number | null, structure?: StructureScope): boolean {
  switch (actor.role) {
    case 'admin':
      return true;
    case 'oversight': // L1: all-quad oversight sees every grade; quad oversight its quad's (null grade: no)
      return !actor.quad || (grade != null && quadGradesOf(actor.quad, structure).includes(grade));
    case 'quad': {
      if (!actor.quad || grade == null) return false;
      return quadGradesOf(actor.quad, structure).includes(grade); // grade 6 is junior when Include Grade 6 is on
    }
    default:
      return false;
  }
}

export function assertCanAccessGrade(actor: Actor, grade: number | null): void {
  if (!canAccessGrade(actor, grade)) {
    throw new ForbiddenError('Access denied to this grade');
  }
}

/**
 * Returns true if the actor's gender scope aligns with the given gender.
 * Quad logins and quad oversight are gender-scoped; all-quad oversight and admin see all genders.
 */
/** The gender a quad login is scoped to (female for g-quads, male for b-quads). */
export function quadGenderOf(quad: string | null | undefined): 'male' | 'female' | null {
  if (quad === 'g79' || quad === 'g1012') return 'female';
  if (quad === 'b79' || quad === 'b1012') return 'male';
  return null;
}

/** The year bracket a quad login is scoped to. */
export function quadGradesOf(quad: string | null | undefined, structure?: StructureScope): number[] {
  // Grade 6 is junior only when Include Grade 6 is on (gradeMin 6); no structure = 6 in.
  if (quad === 'g79' || quad === 'b79') return gradeBands(structure).junior;
  if (quad === 'g1012' || quad === 'b1012') return gradeBands(structure).senior;
  return [];
}

/** Normalise a gender string to 'male' | 'female' | other. */
export function normGender(g: string | null | undefined): string | null {
  if (!g) return null;
  const s = g.toLowerCase();
  if (s === 'f' || s === 'female') return 'female';
  if (s === 'm' || s === 'male') return 'male';
  return s;
}

/**
 * The gender an actor is scoped to (null = no restriction). Under a non-strict
 * genderPolicy ('soft' or 'off') gender never scopes reads for anyone — the
 * existing ungendered-login seam promoted to a deployment-wide policy.
 */
export function genderScopeOf(actor: Actor, structure?: StructureScope): 'male' | 'female' | null {
  // Gender scoping is governed by genderPolicy alone; cohortModel never turns it off (bug 8 follow-up, 2026-07-11).
  if (structure && structure.genderPolicy && structure.genderPolicy !== 'strict') return null;
  if (cohortScoped(actor)) return quadGenderOf(actor.quad);
  return null; // all-quad oversight/admin
}

export function canAccessGender(actor: Actor, gender: string, structure?: StructureScope): boolean {
  const scope = genderScopeOf(actor, structure);
  if (scope == null) return true;
  return normGender(gender) === scope;
}

/**
 * A Junior/Senior-named lifegroup (grade null, `quad` set): admin/all-quad oversight, and the quad's own
 * login or quad oversight; the gender scope must fit.
 */
export function canAccessQuadGroup(actor: Actor, quad: string, structure?: StructureScope): boolean {
  if (seesAll(actor)) return true;
  return quadGradesOf(quad, structure).some((g) => canAccessGrade(actor, g, structure))
    && canAccessGender(actor, quadGenderOf(quad) ?? '', structure);
}

/** 2026-11-21: may this login see a lifegroup with this name (groupScopeOf: its grades, else its quads)? */
export function lifegroupNameVisible(actor: Actor, name: string, structure?: StructureScope): boolean {
  if (seesAll(actor)) return true;
  const sc = groupScopeOf(name);
  if (sc.grades.length) return sc.grades.some((g) => canAccessGrade(actor, g, structure))
    && (sc.genders.length > 1 || canAccessGender(actor, sc.genders[0]!, structure));
  return sc.quads.some((q) => canAccessQuadGroup(actor, q, structure));
}

/** Combined grade + gender access — the canonical student-visibility check. */
export function canAccessStudent(actor: Actor, grade: number | null, gender: string, structure?: StructureScope): boolean {
  return canAccessGrade(actor, grade, structure) && canAccessGender(actor, gender, structure);
}

/**
 * The grade+gender "domain" a general (no-student) prayer inherits from its
 * creator, captured at creation time (prayer.service.ts's `create()`) since we
 * don't keep a live reference to the creating user. `grades: null` + `gender:
 * null` together mean "no boundary" (admin/oversight, or a junior leader — see
 * below) — a general prayer created by one of those is visible to everyone.
 */
export function generalPrayerCreatorScope(
  actor: Actor,
  structure?: StructureScope,
): { grades: number[] | null; gender: 'male' | 'female' | null } {
  if (cohortScoped(actor)) {
    const grades = quadGradesOf(actor.quad);
    return { grades: grades.length ? grades : null, gender: genderScopeOf(actor, structure) };
  }
  // admin/oversight have no grade/gender boundary of their own (ministry-wide).
  // A junior `leader` is bound to one Leader record, not a grade/gender cohort —
  // there's no meaningful boundary to derive, so it's left wide open too (same
  // as before this scoping existed; unchanged on purpose, not asked for).
  return { grades: null, gender: null };
}

/**
 * Can `actor` see a general (no-student) prayer created by someone with the
 * given creator scope (from `generalPrayerCreatorScope`)? admin/oversight
 * viewers always can. A grade/quad viewer can see it only if their own
 * grade+gender domain overlaps the creator's — e.g. a quad's general prayer is
 * visible to the grade logins within that quad's bracket+gender (and to other
 * quads/grades that happen to share both), but not to a different gender or a
 * non-overlapping grade bracket.
 *
 * A junior `leader` is deliberately NOT short-circuited to true here (H2,
 * 2026-07-19 — it used to be, alongside admin/oversight, so a leader saw every
 * general prayer ministry-wide). A leader has no grade/gender domain of their
 * own, so falling through the normal logic below means they match ONLY the
 * "no boundary" (createdByGrades==null && createdByGender==null) case — their
 * own general prayers (a leader can only ever CREATE unscoped ones — see
 * generalPrayerCreatorScope) plus admin/oversight's, and NOT another grade or
 * quad's cohort-scoped ones. prayer.service.ts's loadInScope uses this same
 * check for writes, so a leader can act on (edit/mark/delete) exactly the
 * general prayers they can see this way — a stricter "only the ones THIS
 * leader personally created" restriction isn't possible here, since
 * PrayerRequest stores a creator SCOPE, not a creator id.
 */
/** A Student leader changes only the general prayers it wrote itself (matched on the stored creator role + label: there is no creator id); every other login as before. */
export function canEditGeneralPrayer(actor: Actor, p: { createdByRole: string; createdByLabel: string }): boolean {
  return actor.role !== 'leader' || (p.createdByRole === 'leader' && p.createdByLabel === actor.displayName);
}

export function canAccessGeneralPrayer(
  actor: Actor,
  createdByGrades: number[] | null,
  createdByGender: 'male' | 'female' | null,
  structure?: StructureScope,
): boolean {
  if (seesAll(actor)) return true;
  if (createdByGrades == null && createdByGender == null) return true;
  const viewerGrades = cohortScoped(actor) ? quadGradesOf(actor.quad) : [];
  // L2 (2026-07-19): only enforce grade overlap when createdByGrades is
  // non-null — a null grades axis means "no boundary on grade", the same way
  // the gender check below only compares when BOTH sides are non-null. The
  // old `(createdByGrades ?? [])` treated a null grades axis as deny-all,
  // asymmetric with the gender branch. This doesn't loosen any co-null or
  // co-non-null case (those are unchanged — see the early return above and
  // the test suite's dedicated coverage), only the otherwise-unreachable
  // asymmetric case (grades null, gender set, or vice versa).
  if (createdByGrades != null && !createdByGrades.some((g) => viewerGrades.includes(g))) return false;
  const viewerGender = genderScopeOf(actor, structure);
  if (createdByGender != null && viewerGender != null && createdByGender !== viewerGender) return false;
  return true;
}

/**
 * Spec 6.10: the quads a lifegroup is for, from its name only. groupScopeOf(name).quads when it has any, else (a "Grade 9-10" name:
 * grades set, quads empty) the quads of those genders whose band holds one of those grades. A name with no grade and no
 * Junior/Senior word falls to both bands, as lifegroupNameVisible already does.
 */
export function lifegroupQuads(name: string, structure?: StructureScope): Quad[] {
  const sc = groupScopeOf(name);
  if (sc.quads.length) return sc.quads;
  return QUADS.filter((q) => (sc.genders as (string | null)[]).includes(quadGenderOf(q)) && quadGradesOf(q, structure).some((g) => sc.grades.includes(g)));
}
