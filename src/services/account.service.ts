import { z } from 'zod';
import { HIDDEN_CHARS } from '../core/validation/text';
import { randomBytes } from 'node:crypto';
import { generateId } from '../utils/id';
import { hashPassword, verifyPassword } from '../utils/crypto';
import { assertCan, can, isDoor } from './access-control';
import type { INoticePushRepository, IQuadPinRepository, IRememberedPhoneRepository, IUserRepository, ISettingsRepository, INoticeRepository, ILeaderRepository, IStudentRepository, IConnectionRepository } from '../repositories/interfaces/entity-repositories';
import type { User, SafeUser } from '../core/entities/user';
import type { Actor } from '../core/entities/user';
import type { UserRole, Quad } from '../core/types/enums';
import { AppError, NotFoundError, BadRequestError, ConflictError, ForbiddenError } from '../core/errors/app-error';
import type { ErrorLogService } from './error-log.service';
import { matchFold } from './link-rules';
import { PIN_MAX_TRIES } from '../core/entities/quad-pin';
import { planCohortAccountLayout, type CohortLayoutPlan } from './cohort-account-layout';

const CohortModelSchema = z.enum(['grades-quads', 'none']);

// Set-time password rules (create, reset, self-change). Login is NOT checked, so an older password keeps working.
// bcrypt reads only the first 72 bytes, so a longer one was silently cut: refuse it instead.
export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== 'string' || !pw) return 'Enter a password.';
  if (!pw.trim()) return "Password can't be only spaces.";
  if (Buffer.byteLength(pw, 'utf8') > 72) return 'Password is too long. Use 72 characters or fewer; accents and emoji count extra.';
  return null;
}

export const CreateUserSchema = z.object({
  displayName: z.string().min(1),
  email: z.string().min(1),
  password: z.string().min(8).superRefine((pw, ctx) => { const m = passwordProblem(pw); if (m) ctx.addIssue({ code: 'custom', message: m }); }),
  // L1 (AD-X5): no Grade role. A stale form's grade/grades/gender keys are stripped by Zod.
  role: z.enum(['leader', 'quad', 'oversight', 'admin', 'checkin']),
  // For a `leader` (Student leader) account — the Leader record it is bound to.
  leaderId: z.string().nullable().optional(),
  // Student leader (2026-12): the student this `leader` login is for; the Leader record is found or made from it (leaderId then not needed).
  studentId: z.string().nullable().optional(),
  // A Junior/Senior login's group; on an oversight login it makes quad oversight (L1, G1-20). Other roles store null.
  quad: z.enum(['g79', 'b79', 'g1012', 'b1012']).nullable().optional(),
});

// Name limits for NEW and RENAMED accounts only. Existing accounts are never re-checked (login matches the stored
// username as is), so nothing here can lock one out. No control, zero-width or right-to-left override characters.
export const NewNamesSchema = z.object({
  displayName: z.string().trim().min(1, 'Enter a display name.').max(60, 'Display name is too long (60 characters at most).')
    .refine((v) => !HIDDEN_CHARS.test(v) && !/[<>]/.test(v), 'Display name has a character that is not allowed.'),
  email: z.string().min(1, 'Enter a username.').max(40, 'Username is too long (40 characters at most).')
    .regex(/^[A-Za-z0-9._@+-]+$/, 'Username can use letters, numbers and . _ - @ + only. No spaces.'),
}).partial();

function toSafe(u: User): SafeUser {
  const { passwordHash: _pw, ...safe } = u;
  return safe as SafeUser;
}

// The bootstrap admin account (seeded username "admin") can never be deleted or
// deactivated, and its USERNAME can never be changed — that's the stable login
// identity. Its display name is freely editable like any other account's (bug 9,
// 2026-07-12 — the lock used to be on displayName instead, which was backwards:
// a display name is a human-friendly label, the username is the actual
// credential). Also matches on displayName === 'Admin' for back-compat with any
// account that was already renamed away from the literal username "admin" back
// when email was the freely-editable field — so a prior rename can't accidentally
// strip protection from the real bootstrap account.
function isProtectedAdmin(u: User): boolean {
  return u.email === 'admin' || u.displayName === 'Admin';
}

export interface CohortLayoutApplyReport {
  created: { username: string; displayName: string; password: string }[];
  deactivated: { username: string; displayName: string }[];
}

/** Quad leader PIN of a shared Junior/Senior login, for the admin's Accounts rows. The state only. */
export type AccountRow = SafeUser & { pin?: 'none' | 'set' | 'locked'; pinName?: string | null };

export interface AccountService {
  list(actor: Actor): Promise<AccountRow[]>;
  create(actor: Actor, input: unknown): Promise<SafeUser>;
  update(actor: Actor, id: string, input: unknown): Promise<SafeUser>;
  setPassword(actor: Actor, id: string, newPassword: string): Promise<void>;
  // Self-service password change: any authenticated actor may change their OWN
  // password by proving they know the current one — no admin:manage permission
  // needed. Distinct from setPassword() above, which is the admin-managing-
  // another-account flow and is untouched by this.
  // Returns the hash it saved, for auth.afterPasswordChange. Never send it out.
  changeOwnPassword(actor: Actor, currentPassword: string, newPassword: string): Promise<string>;
  toggleStatus(actor: Actor, id: string): Promise<SafeUser>;
  // Admin-only: validates `id` is an active grade/quad account and returns it, for the
  // account-preview feature (Admin -> Accounts "Preview"). Does NOT mint a token itself —
  // the controller separately calls AuthService.issueTokenFor for that.
  previewAccount(actor: Actor, id: string): Promise<SafeUser>;
  remove(actor: Actor, id: string): Promise<void>;
  // Bug 8 (admin bug list, 2026-07-11): "Apply account layout" — a separate,
  // explicit, typed-confirm action in Youth Setup (not tied to Save) that
  // reconciles Accounts with the target cohort model. planCohortLayout is the
  // dry-run preview; applyCohortLayout actually creates/deactivates accounts.
  planCohortLayout(actor: Actor, targetCohort: unknown): Promise<CohortLayoutPlan>;
  applyCohortLayout(actor: Actor, targetCohort: unknown): Promise<CohortLayoutApplyReport>;
}

function generateTempPassword(): string {
  // 12 base64url chars (72 bits) — comfortably over the 8-char minimum and
  // never contains characters that need escaping when shown/copied.
  return randomBytes(9).toString('base64url');
}

const hasQuad = (role: string) => role === 'quad' || role === 'oversight' || role === 'leader'; // a Student leader's quad is optional

// L1 T7 (AD-?5, decision 8): the Junior/Senior (quad) logins share one password. Admin resets any account; all-quad
// oversight any quad login; quad oversight its own quad's login only.
function mayResetPassword(actor: Actor, target: User): boolean {
  if (can(actor, 'admin:manage')) return true;
  if (actor.role !== 'oversight' || target.role !== 'quad') return false;
  return actor.quad == null || actor.quad === target.quad;
}

export function makeAccountService(users: IUserRepository, settings: ISettingsRepository, notices?: Pick<INoticeRepository, 'deleteForUser'>,
  student?: { leaders: ILeaderRepository; students: IStudentRepository; connections: IConnectionRepository },
  pins?: Pick<IQuadPinRepository, 'findAll' | 'clear'>, clearTicks?: (userId: string) => Promise<void>,
  phones?: Pick<IRememberedPhoneRepository, 'removeForUser'>,
  alerts?: { subs: Pick<INoticePushRepository, 'deleteForUser' | 'deleteForOtherPhones'>; errorLog: Pick<ErrorLogService, 'record'> }): AccountService {
  /** The Leader record of a Student leader login: the one already stamped with this student, else the admin's explicit pick (`leaderId`, refused if
   *  stamped with another student), else the ONE active same-name Leader of the same gender with no student, no connected students and no account (stamped).
   *  A Leader with connected students is never bound, picked or not. Any other same-name case is a 409 LEADER_NAME_TAKEN with { leaderId, connected } only; none at all: a new record (no grades: only the login's quad places it). */
  async function leaderForStudent(studentId: string, pick?: string | null): Promise<string> {
    if (!student) throw new BadRequestError('Student leader logins are not available here');
    const st = await student.students.findById(studentId);
    if (!st) throw new NotFoundError('Student not found');
    const all = await student.leaders.findAll();
    const name = matchFold(`${st.firstName} ${st.lastName}`);
    let mine = all.find((l) => l.studentId === studentId);
    if (!mine && pick) {
      mine = all.find((l) => l.id === pick);
      if (!mine) throw new NotFoundError('Leader not found');
      if (mine.studentId) throw new ConflictError('That leader record belongs to another student');
      if ((await student.connections.findByLeader(mine.id)).length) throw new ConflictError('That leader record has connected students');
    }
    if (!mine) {
      // A same-name Leader with connected students is someone else's working record: never a candidate (audit L3, 17 Dec 2026).
      const named = all.filter((l) => l.active && !l.studentId && matchFold(l.fullName) === name);
      const counts = await Promise.all(named.map((l) => student.connections.findByLeader(l.id)));
      const same = named.filter((_, i) => !counts[i]!.length);
      if (same.length) {
        const bound = new Set((await users.findAll()).map((u) => u.leaderId));
        if (same.length > 1 || same[0]!.gender !== st.gender || bound.has(same[0]!.id)) {
          throw new AppError('LEADER_NAME_TAKEN', 'A leader record with this name already exists.', 409, { candidates: same.map((l) => ({ leaderId: l.id, connected: 0 })) });
        }
        mine = same[0];
      }
    }
    const now = new Date().toISOString();
    const l = mine ? { ...mine, studentId, active: true, updatedAt: now } : { id: generateId(), fullName: `${st.firstName} ${st.lastName}`, gender: st.gender,
      grades: [], active: true, studentId, createdByGrade: null, smsTemplate: null, createdAt: now, updatedAt: now };
    await student.leaders.save(l);
    return l.id;
  }
  /** A Student leader's Leader record follows its account: inactive when the account is deactivated or deleted, active again on reactivation. */
  async function followAccount(u: User, active: boolean) {
    if (!student || !u.leaderId) return;
    const l = await student.leaders.findById(u.leaderId);
    if (!active && (await users.findAll()).some((x) => x.id !== u.id && x.status === 'active' && x.leaderId === u.leaderId)) return; // another login still uses it
    if (l?.studentId && l.active !== active) await student.leaders.save({ ...l, active, updatedAt: new Date().toISOString() });
  }
  /** 0080: after a save or delete that already ends a login's phones (renewal refuses them), so a failure must not turn the done work into an error.
   *  Before a reactivation it is needed: that one calls removeForUser itself and may fail. */
  const dropPhones = async (id: string) => { await phones?.removeForUser(id).catch(() => {}); };
  /** 0080: a new password is how a lost phone is cut off, so its alerts (they carry names) end too. `keep` = the phone that changed it itself.
   *  The password is already saved, so a failure is logged and never fails the change. */
  async function endAlerts(userId: string, keep?: string): Promise<void> {
    try { await (keep ? alerts?.subs.deleteForOtherPhones(userId, keep) : alerts?.subs.deleteForUser(userId)); }
    catch { await alerts?.errorLog.record({ category: 'server', code: 'ALERTS_NOT_ENDED', route: 'accounts' }); }
  }
  async function guardAdmin(id: string, action: string) {
    const admins = await users.findByRole('admin');
    if (admins.length <= 1) {
      throw new BadRequestError(`Cannot ${action} the only admin account`);
    }
  }

  /** Account rows as the admin sees them: a shared login also says whether its quad leader PIN is set or locked, and who holds it. */
  async function adminRows(list: User[]): Promise<AccountRow[]> {
    const rows = new Map(pins && list.some((u) => u.role === 'quad') ? (await pins.findAll()).map((p) => [p.userId, p]) : []);
    return list.map((u) => {
      if (u.role !== 'quad') return toSafe(u);
      const p = rows.get(u.id);
      return { ...toSafe(u), pin: !p ? 'none' : p.failed >= PIN_MAX_TRIES ? 'locked' : 'set', pinName: p?.leaderName ?? null };
    });
  }
  const adminRow = async (u: User) => (await adminRows([u]))[0]!;

  return {
    async list(actor) {
      if (actor.role !== 'oversight') assertCan(actor, 'admin:manage');
      const all = (await users.findAll()).filter((u) => mayResetPassword(actor, u));
      all.sort((a, b) => a.displayName.localeCompare(b.displayName));
      if (actor.role === 'admin') return adminRows(all);
      // Oversight reads this list only to reset passwords: other phones' picks and alert state are the admin's.
      return all.map((u) => { const safe = toSafe(u); delete safe.loginDevices; return safe; });
    },

    async create(actor, input) {
      assertCan(actor, 'admin:manage');
      // QA #3 (as Notices): a resend of the same new account returns the first one. Prod's unique users.email alone would
      // answer "already in use" to a retry whose first try had worked.
      const data = CreateUserSchema.extend({ requestId: z.string().uuid().optional() }).and(NewNamesSchema).parse(input); // both rule sets at once, so every problem is reported together
      const existing = await users.findByEmail(data.email);
      if (existing && data.requestId && existing.id === data.requestId) return adminRow(existing);
      if (existing) throw new ConflictError('Username already in use');
      if (data.requestId && (await users.findById(data.requestId))) throw new ConflictError('This save id is already used. Save again.'); // save() upserts by id

      if (data.role === 'quad' && data.quad == null) {
        throw new BadRequestError('A Junior/Senior login needs a group');
      }
      if (data.role === 'leader' && !data.leaderId && !data.studentId) {
        throw new BadRequestError('Pick the student this Student leader login is for.');
      }
      const passwordHash = await hashPassword(data.password);
      const leaderId = data.role === 'leader' ? (data.studentId ? await leaderForStudent(data.studentId, data.leaderId) : data.leaderId ?? null) : null; // just before the save: a failed hash leaves no stamped Leader
      const now = new Date().toISOString();
      const user: User = {
        id: data.requestId ?? generateId(),
        displayName: data.displayName,
        email: data.email,
        role: data.role as UserRole,
        grade: null,
        grades: null,
        gender: null,
        quad: hasQuad(data.role) ? ((data.quad ?? null) as Quad | null) : null,
        leaderId,
        status: 'active',
        passwordHash,
        mustChangePassword: false,
        createdAt: now,
        updatedAt: now,
      };
      const saved = await users.save(user);
      return adminRow(saved);
    },

    async update(actor, id, input) {
      assertCan(actor, 'admin:manage');
      const existing = await users.findById(id);
      if (!existing) throw new NotFoundError('User not found');
      if (existing.role === 'admin') await guardAdmin(id, 'modify');
      const patch = CreateUserSchema.omit({ password: true }).partial().parse(input);
      // Only a name that is being CHANGED is checked, so saving another field on an older account always works.
      NewNamesSchema.parse({
        ...(patch.displayName !== undefined && patch.displayName !== existing.displayName ? { displayName: patch.displayName } : {}),
        ...(patch.email !== undefined && patch.email !== existing.email ? { email: patch.email } : {}),
      });
      // The protected admin account's username is its stable login identity — it
      // can never be changed, unlike its display name (see isProtectedAdmin above).
      if (isProtectedAdmin(existing) && patch.email !== undefined && patch.email !== existing.email) {
        throw new BadRequestError("This account's username cannot be changed");
      }
      // Email is editable (so grade logins can be renamed, e.g. grade7g / grade7b),
      // but must stay unique across accounts.
      if (patch.email && patch.email !== existing.email) {
        const other = await users.findByEmail(patch.email);
        if (other && other.id !== id) throw new ConflictError('Username already in use');
      }
      const nextRole = (patch.role ?? existing.role) as UserRole;
      // Review S3: the same rule as create; a Junior/Senior login with no group would see nothing.
      const nextQuad = patch.quad !== undefined ? (patch.quad ?? null) : (existing.quad ?? null);
      if (nextRole === 'quad' && nextQuad == null) throw new BadRequestError('A Junior/Senior login needs a group');
      const nextLeaderId = nextRole === 'leader' && patch.studentId ? await leaderForStudent(patch.studentId, patch.leaderId)
        : patch.leaderId !== undefined ? (patch.leaderId ?? null) : (existing.leaderId ?? null);
      if (nextRole === 'leader' && !nextLeaderId) {
        throw new BadRequestError('Pick the student this Student leader login is for.');
      }
      const updated: User = {
        ...existing,
        ...(patch.displayName ? { displayName: patch.displayName } : {}),
        ...(patch.email ? { email: patch.email } : {}),
        ...(patch.role ? { role: patch.role as UserRole } : {}),
        ...(patch.quad !== undefined ? { quad: patch.quad as Quad | null } : {}),
        ...(hasQuad(nextRole) ? {} : { quad: null }),
        // Bind/unbind the leader record; cleared when the role is no longer 'leader'.
        leaderId: nextRole === 'leader' ? nextLeaderId : null,
        updatedAt: new Date().toISOString(),
      };
      const moved = updated.role !== existing.role || (updated.quad ?? null) !== (existing.quad ?? null);
      if (moved && (nextRole === 'quad' || existing.role === 'quad')) { // before the save, so a failure never leaves the old group's access on the moved login
        await pins?.clear(id);
        await clearTicks?.(id); // ticks on a shared login belong to the leader who held its PIN
      }
      const saved = await users.save(updated);
      if (existing.leaderId && existing.leaderId !== updated.leaderId) await followAccount(existing, false); // moved to another student or no longer a leader: retire its student-made record
      // Review X3: rows addressed to this login were for its old scope; a move must not keep them readable.
      if (moved) await notices?.deleteForUser(id);
      return adminRow(saved);
    },

    async setPassword(actor, id, newPassword) {
      if (actor.role !== 'oversight') assertCan(actor, 'admin:manage');
      const existing = await users.findById(id);
      if (!existing) throw new NotFoundError('User not found');
      if (!mayResetPassword(actor, existing)) throw new ForbiddenError("You can reset only a Junior/Senior login's password.");
      if (typeof newPassword === 'string' && newPassword.length < 8) throw new BadRequestError('Password must be at least 8 characters');
      const bad = passwordProblem(newPassword);
      if (bad) throw new BadRequestError(bad);
      const passwordHash = await hashPassword(newPassword);
      await users.save({ ...existing, passwordHash, updatedAt: new Date().toISOString() });
      // 0080: its phones go, so an own password change that crosses this reset cannot stamp one with the new hash (afterPasswordChange).
      await dropPhones(id);
      await endAlerts(id); // every one, linked to a phone or not. After the phones: a subscribe in between is then refused, not left behind
    },

    async changeOwnPassword(actor, currentPassword, newPassword) {
      // Review 2026-10-16 minor: a missing/non-string body is a 400, not a bcrypt 500.
      if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') throw new BadRequestError('Enter your current password and a new password');
      const existing = await users.findById(actor.id);
      if (!existing) throw new NotFoundError('User not found');
      // CI-A3: the door login (a shared login on a shared phone) never changes its own password, even with the flag set:
      // it must not mint a 12 h token or lock the door out. An admin changes it.
      if (isDoor(existing) || (existing.role === 'quad' && !existing.mustChangePassword)) {
        throw new AppError('SHARED_PASSWORD', 'Ask an admin or oversight to change this shared password.', 403);
      }
      if (!existing.passwordHash || !(await verifyPassword(currentPassword, existing.passwordHash))) {
        // QA 8: not a 401. The session is fine, and a 401 tells the client it has expired and signs the person out.
        throw new AppError('WRONG_CURRENT_PASSWORD', 'Current password is incorrect', 400);
      }
      if (newPassword.length < 8) throw new BadRequestError('Password must be at least 8 characters');
      const bad = passwordProblem(newPassword);
      if (bad) throw new BadRequestError(bad);
      // Audit C1: re-entering the current (e.g. seeded) password must not clear the flag.
      if (newPassword === currentPassword) throw new BadRequestError('Choose a new password that is different from the current one');
      const passwordHash = await hashPassword(newPassword);
      // Proving the current password and choosing a new one yourself is what clears
      // mustChangePassword — an admin-set/seeded password never does.
      await users.save({ ...existing, passwordHash, mustChangePassword: false, updatedAt: new Date().toISOString() });
      if (actor.phoneId) await endAlerts(actor.id, actor.phoneId); // no phone named (Preview, an older token): nobody can tell which is this one
      return passwordHash;
    },

    async toggleStatus(actor, id) {
      assertCan(actor, 'admin:manage');
      const existing = await users.findById(id);
      if (!existing) throw new NotFoundError('User not found');
      if (existing.role === 'admin' && existing.status === 'active') {
        await guardAdmin(id, 'deactivate');
      }
      if (isProtectedAdmin(existing) && existing.status === 'active') {
        throw new BadRequestError(`The "${existing.displayName}" account cannot be deactivated`);
      }
      // 0080: its phones go both ways. Before a reactivation, so a sign-in that crossed the deactivation cannot come back with no password.
      if (existing.status !== 'active') await phones?.removeForUser(id);
      const updated = await users.save({
        ...existing,
        status: existing.status === 'active' ? 'inactive' : 'active',
        updatedAt: new Date().toISOString(),
      });
      if (updated.status !== 'active') await dropPhones(id);
      await followAccount(updated, updated.status === 'active');
      return adminRow(updated);
    },

    async previewAccount(actor, id) {
      assertCan(actor, 'admin:manage');
      const existing = await users.findById(id);
      if (!existing) throw new NotFoundError('Account not found');
      if (existing.status !== 'active') {
        throw new BadRequestError('Only active accounts can be previewed');
      }
      if (existing.role !== 'quad' && existing.role !== 'leader' && !isDoor(existing) && !(existing.role === 'oversight' && existing.quad)) {
        throw new BadRequestError('Only Junior/Senior, Student leader, quad oversight and check-in accounts can be previewed');
      }
      return toSafe(existing);
    },

    async remove(actor, id) {
      assertCan(actor, 'admin:manage');
      const existing = await users.findById(id);
      if (!existing) throw new NotFoundError('User not found');
      if (existing.role === 'admin') await guardAdmin(id, 'delete');
      if (isProtectedAdmin(existing)) {
        throw new BadRequestError(`The "${existing.displayName}" account cannot be deleted`);
      }
      await users.delete(id);
      await dropPhones(id);
      await followAccount(existing, false);
    },

    async planCohortLayout(actor, targetCohortInput) {
      assertCan(actor, 'admin:manage');
      const targetCohort = CohortModelSchema.parse(targetCohortInput);
      const all = await users.findAll();
      return planCohortAccountLayout(
        targetCohort,
        all.map((u) => ({ id: u.id, role: u.role, email: u.email, displayName: u.displayName, status: u.status, quad: u.quad })),
      );
    },

    async applyCohortLayout(actor, targetCohortInput) {
      assertCan(actor, 'admin:manage');
      const targetCohort = CohortModelSchema.parse(targetCohortInput);
      const all = await users.findAll();
      const plan = planCohortAccountLayout(
        targetCohort,
        all.map((u) => ({ id: u.id, role: u.role, email: u.email, displayName: u.displayName, status: u.status, quad: u.quad })),
      );

      const now = new Date().toISOString();
      const created: CohortLayoutApplyReport['created'] = [];
      // Y5 (SPEC #5): layout logins are shared, so none forces a password change: the first leader to sign in
      // must not lock the rest of the team out.
      for (const spec of plan.toCreate) {
        const password = generateTempPassword();
        const passwordHash = await hashPassword(password);
        const user: User = {
          id: generateId(), displayName: spec.displayName, email: spec.username, role: 'quad',
          grade: null, grades: null, gender: null, quad: spec.quad as Quad, leaderId: null,
          status: 'active', passwordHash, mustChangePassword: false, createdAt: now, updatedAt: now,
        };
        await users.save(user);
        created.push({ username: spec.username, displayName: spec.displayName, password });
      }

      const deactivated: CohortLayoutApplyReport['deactivated'] = [];
      for (const d of plan.toDeactivate) {
        const existing = await users.findById(d.id);
        if (!existing || existing.status !== 'active') continue;
        await users.save({ ...existing, status: 'inactive', updatedAt: now });
        await dropPhones(d.id);
        deactivated.push({ username: d.username, displayName: d.displayName });
      }

      return { created, deactivated };
    },
  };
}
