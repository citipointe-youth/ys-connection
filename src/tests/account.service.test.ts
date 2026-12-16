import { describe, it, expect } from 'vitest';
import { makeAccountService } from '../services/account.service';
import { InMemoryUserRepository, InMemorySettingsRepository, InMemoryNoticeRepository } from '../repositories/in-memory';
import { feedNotice } from '../core/entities/notice';
import { hashPassword } from '../utils/crypto';
import type { Actor } from '../core/entities/user';
import { BadRequestError, NotFoundError, ForbiddenError } from '../core/errors/app-error';

function actorFor(id: string, role: string): Actor {
  return { id, role: role as any, displayName: 'Test', grade: null as any, quad: null as any };
}

async function buildService() {
  const users = new InMemoryUserRepository();
  await users.init();
  const now = new Date().toISOString();
  const grade = await users.save({
    id: 'u-grade', displayName: 'Grade Leader', email: 'grade7g', role: 'grade' as never, // a stored pre-L1 Grade row
    grade: 7, quad: null, status: 'active', passwordHash: await hashPassword('correcthorse1'),
    mustChangePassword: true, createdAt: now, updatedAt: now,
  });
  const settings = new InMemorySettingsRepository();
  await settings.init();
  const svc = makeAccountService(users, settings);
  return { svc, users, grade };
}

describe('review X3: a login whose role or quad changes loses its addressed feed rows', () => {
  it('quad change and role change delete to_user_id rows; a name change keeps them', async () => {
    const users = new InMemoryUserRepository(); await users.init();
    const settings = new InMemorySettingsRepository(); await settings.init();
    const notices = new InMemoryNoticeRepository(); await notices.init();
    const svc = makeAccountService(users, settings, notices);
    const now = new Date().toISOString();
    const qo = await users.save({ id: 'u-qo', displayName: 'QO', email: 'qo1', role: 'oversight', quad: 'b79', status: 'active',
      passwordHash: await hashPassword('correcthorse1'), mustChangePassword: false, createdAt: now, updatedAt: now } as never);
    const row = () => notices.add(feedNotice({ kind: 'newp_nudge', title: 't', body: 'b', toUserId: qo.id }, new Date()));
    const admin = actorFor('u-admin', 'admin');
    await row();
    await svc.update(admin, qo.id, { displayName: 'QO renamed' });
    expect(await notices.findAll()).toHaveLength(1);
    await svc.update(admin, qo.id, { quad: 'g79' });
    expect(await notices.findAll()).toHaveLength(0);
    await row();
    await svc.update(admin, qo.id, { role: 'admin' });
    expect(await notices.findAll()).toHaveLength(0);
  });
});

describe('Account Service — self-service password change', () => {
  it('an empty body is a 400, not a bcrypt 500 (review 2026-10-16 minor)', async () => {
    const { svc, grade } = await buildService();
    await expect(svc.changeOwnPassword(actorFor(grade.id, 'grade'), undefined as unknown as string, undefined as unknown as string))
      .rejects.toBeInstanceOf(BadRequestError);
    await expect(svc.changeOwnPassword(actorFor(grade.id, 'grade'), 'correcthorse1', 42 as unknown as string))
      .rejects.toBeInstanceOf(BadRequestError);
  });
  it('rejects an incorrect current password', async () => {
    const { svc, grade } = await buildService();
    await expect(
      svc.changeOwnPassword(actorFor(grade.id, 'grade'), 'wrongpassword', 'newpassword1'),
    ).rejects.toMatchObject({ code: 'WRONG_CURRENT_PASSWORD', statusCode: 400 }); // QA 8: never a 401, which signs the person out
  });

  it('rejects a new password under 8 characters', async () => {
    const { svc, grade } = await buildService();
    await expect(
      svc.changeOwnPassword(actorFor(grade.id, 'grade'), 'correcthorse1', 'short'),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('rejects a new password equal to the current one and keeps mustChangePassword (audit C1)', async () => {
    const { svc, users, grade } = await buildService();
    await expect(
      svc.changeOwnPassword(actorFor(grade.id, 'grade'), 'correcthorse1', 'correcthorse1'),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect((await users.findById(grade.id))?.mustChangePassword).toBe(true);
  });

  it('changes the password when the current one is correct, without requiring admin:manage', async () => {
    const { svc, users, grade } = await buildService();
    await svc.changeOwnPassword(actorFor(grade.id, 'grade'), 'correcthorse1', 'newpassword1');
    const updated = await users.findById(grade.id);
    expect(updated?.passwordHash).not.toBe(grade.passwordHash);
  });

  it('clears mustChangePassword on a successful self-change', async () => {
    const { svc, users, grade } = await buildService();
    expect(grade.mustChangePassword).toBe(true);
    await svc.changeOwnPassword(actorFor(grade.id, 'grade'), 'correcthorse1', 'newpassword1');
    const updated = await users.findById(grade.id);
    expect(updated?.mustChangePassword).toBe(false);
  });

  it('leaves mustChangePassword untouched when the current password is wrong', async () => {
    const { svc, users, grade } = await buildService();
    await expect(
      svc.changeOwnPassword(actorFor(grade.id, 'grade'), 'wrongpassword', 'newpassword1'),
    ).rejects.toMatchObject({ code: 'WRONG_CURRENT_PASSWORD' });
    const unchanged = await users.findById(grade.id);
    expect(unchanged?.mustChangePassword).toBe(true);
  });
});

describe('Account Service — create() defaults mustChangePassword to false', () => {
  it('a freshly admin-created account is not flagged', async () => {
    const users = new InMemoryUserRepository();
    await users.init();
    const settings = new InMemorySettingsRepository();
    await settings.init();
    const svc = makeAccountService(users, settings);
    const admin = actorFor('u-admin', 'admin');
    const created = await svc.create(admin, {
      displayName: 'New Leader', email: 'newleader', password: 'longenoughpw',
      role: 'oversight',
    });
    const stored = await users.findById(created.id);
    expect(stored?.mustChangePassword).toBe(false);
  });
});

describe('Account Service — the protected admin account (username "admin") is always protected', () => {
  // Sets up TWO admin-role accounts: one with username "admin" (the protected
  // one) and a second, differently-named admin ("Ops Admin") that should
  // remain freely manageable — the guard must key off username/email, not role.
  async function buildTwoAdmins() {
    const users = new InMemoryUserRepository();
    await users.init();
    const now = new Date().toISOString();
    const admin = await users.save({
      id: 'u-admin-named', displayName: 'Admin', email: 'admin', role: 'admin',
      grade: null, quad: null, status: 'active', passwordHash: await hashPassword('correcthorse1'),
      mustChangePassword: false, createdAt: now, updatedAt: now,
    });
    const opsAdmin = await users.save({
      id: 'u-admin-ops', displayName: 'Ops Admin', email: 'ops', role: 'admin',
      grade: null, quad: null, status: 'active', passwordHash: await hashPassword('correcthorse1'),
      mustChangePassword: false, createdAt: now, updatedAt: now,
    });
    const settings = new InMemorySettingsRepository();
    await settings.init();
    const svc = makeAccountService(users, settings);
    const actor = actorFor(admin.id, 'admin');
    return { svc, users, admin, opsAdmin, actor };
  }

  it('cannot delete the account named "Admin", even with other admin accounts present', async () => {
    const { svc, actor, admin } = await buildTwoAdmins();
    await expect(svc.remove(actor, admin.id)).rejects.toBeInstanceOf(BadRequestError);
  });

  it('cannot deactivate the account named "Admin", even with other admin accounts present', async () => {
    const { svc, actor, admin } = await buildTwoAdmins();
    await expect(svc.toggleStatus(actor, admin.id)).rejects.toBeInstanceOf(BadRequestError);
  });

  it('cannot change the username of the protected admin account via update()', async () => {
    const { svc, actor, admin } = await buildTwoAdmins();
    await expect(
      svc.update(actor, admin.id, { email: 'notadmin' }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('other fields on the protected admin account (e.g. displayName) remain freely editable', async () => {
    const { svc, users, actor, admin } = await buildTwoAdmins();
    const updated = await svc.update(actor, admin.id, { displayName: 'Youth Pastor' });
    expect(updated.displayName).toBe('Youth Pastor');
    const stored = await users.findById(admin.id);
    expect(stored?.email).toBe('admin');
  });

  it('submitting username unchanged ("admin") via update() is not blocked', async () => {
    const { svc, actor, admin } = await buildTwoAdmins();
    const updated = await svc.update(actor, admin.id, { email: 'admin', displayName: 'Head Admin' });
    expect(updated.email).toBe('admin');
    expect(updated.displayName).toBe('Head Admin');
  });

  it('a second admin account with a different display name CAN be deleted', async () => {
    const { svc, users, actor, opsAdmin } = await buildTwoAdmins();
    await svc.remove(actor, opsAdmin.id);
    expect(await users.findById(opsAdmin.id)).toBeNull();
  });

  it('a second admin account with a different display name CAN be deactivated', async () => {
    const { svc, actor, opsAdmin } = await buildTwoAdmins();
    const updated = await svc.toggleStatus(actor, opsAdmin.id);
    expect(updated.status).toBe('inactive');
  });

  it('a second admin account with a different display name CAN be renamed', async () => {
    const { svc, actor, opsAdmin } = await buildTwoAdmins();
    const updated = await svc.update(actor, opsAdmin.id, { displayName: 'Renamed Ops Admin' });
    expect(updated.displayName).toBe('Renamed Ops Admin');
  });

  it('back-compat: an account already renamed away from username "admin" (under the old displayName-locked rules) is still protected by its displayName', async () => {
    const users = new InMemoryUserRepository();
    await users.init();
    const now = new Date().toISOString();
    const renamedAdmin = await users.save({
      id: 'u-renamed-admin', displayName: 'Admin', email: 'headoffice', role: 'admin',
      grade: null, quad: null, status: 'active', passwordHash: await hashPassword('correcthorse1'),
      mustChangePassword: false, createdAt: now, updatedAt: now,
    });
    const settings = new InMemorySettingsRepository();
    await settings.init();
    const svc = makeAccountService(users, settings);
    const actor = actorFor(renamedAdmin.id, 'admin');
    await expect(svc.remove(actor, renamedAdmin.id)).rejects.toBeInstanceOf(BadRequestError);
    await expect(
      svc.update(actor, renamedAdmin.id, { email: 'somethingelse' }),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('a second, freely-named admin account CAN be created alongside the protected "Admin" one', async () => {
    const { svc, actor } = await buildTwoAdmins();
    const created = await svc.create(actor, {
      displayName: 'Yet Another Admin', email: 'yetanother', password: 'longenoughpw',
      role: 'admin',
    });
    expect(created.role).toBe('admin');
    expect(created.displayName).toBe('Yet Another Admin');
  });

  it('the pre-existing "last remaining admin" guard still blocks deleting the sole admin, unchanged', async () => {
    // Only ONE admin account total, and it is NOT named "Admin" — this must
    // still be blocked by guardAdmin's last-admin check, proving that guard
    // is untouched by the new displayName-based protection.
    const users = new InMemoryUserRepository();
    await users.init();
    const now = new Date().toISOString();
    const sole = await users.save({
      id: 'u-sole-admin', displayName: 'Sole Admin', email: 'sole', role: 'admin',
      grade: null, quad: null, status: 'active', passwordHash: await hashPassword('correcthorse1'),
      mustChangePassword: false, createdAt: now, updatedAt: now,
    });
    const settings = new InMemorySettingsRepository();
    await settings.init();
    const svc = makeAccountService(users, settings);
    const actor = actorFor(sole.id, 'admin');
    await expect(svc.remove(actor, sole.id)).rejects.toBeInstanceOf(BadRequestError);
    await expect(svc.toggleStatus(actor, sole.id)).rejects.toBeInstanceOf(BadRequestError);
  });

  it('the last-remaining-admin guard still allows deleting a non-"Admin"-named admin once a second admin exists', async () => {
    const { svc, users, actor, admin, opsAdmin } = await buildTwoAdmins();
    // Two admins exist ("Admin" + "Ops Admin"); deleting the non-protected one
    // should succeed under both guards (not the last admin, not named "Admin").
    await svc.remove(actor, opsAdmin.id);
    expect(await users.findById(opsAdmin.id)).toBeNull();
    // The protected "Admin" account must still be present and undeletable now
    // that it actually IS the last remaining admin too.
    await expect(svc.remove(actor, admin.id)).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe('Account Service — cohort account layout (bug 8)', () => {
  const admin = actorFor('adm', 'admin');

  it('plan is a pure dry-run — nothing is written', async () => {
    const { svc, users } = await buildService();
    const plan = await svc.planCohortLayout(admin, 'grades-quads');
    expect(plan.toCreate).toHaveLength(4);
    expect(await users.findAll()).toHaveLength(1); // just the seeded grade7g account from buildService()
  });

  it('apply creates the target accounts with one-time passwords and mustChangePassword: false (shared logins, SPEC #5)', async () => {
    const { svc, users } = await buildService();
    const report = await svc.applyCohortLayout(admin, 'grades-quads');
    expect(report.created).toHaveLength(4);
    expect(report.created.every((c) => c.password.length >= 8)).toBe(true);
    const created = await users.findByEmail('juniorgirls');
    for (const c of report.created) expect((await users.findByEmail(c.username))?.mustChangePassword).toBe(false);
    expect(created).toMatchObject({ role: 'quad', quad: 'g79', grades: null, gender: null, mustChangePassword: false }); // Y5 (review S4)
  });

  it('re-applying the same layout is a no-op the second time', async () => {
    const { svc } = await buildService();
    await svc.applyCohortLayout(admin, 'grades-quads');
    const second = await svc.applyCohortLayout(admin, 'grades-quads');
    expect(second.created).toHaveLength(0);
    expect(second.deactivated).toHaveLength(0);
  });

  it('L1: applying either layout deactivates a pre-existing grade account (no Grade role)', async () => {
    const { svc, users } = await buildService();
    const report = await svc.applyCohortLayout(admin, 'none');
    expect(report.created).toEqual([]);
    expect(report.deactivated.map((d) => d.username)).toEqual(['grade7g']);
    expect((await users.findByEmail('grade7g'))?.status).toBe('inactive');
  });

  it('rejects a non-admin caller', async () => {
    const { svc } = await buildService();
    const grade = actorFor('g', 'grade');
    await expect(svc.planCohortLayout(grade, 'none')).rejects.toBeInstanceOf(Error);
  });
});

describe('Account Service — previewAccount()', () => {
  async function buildPreviewFixtures() {
    const users = new InMemoryUserRepository();
    await users.init();
    const now = new Date().toISOString();
    const mk = (over: Partial<Parameters<typeof users.save>[0]>) => users.save({
      id: over.id!, displayName: over.displayName!, email: over.email!, role: over.role!,
      grade: over.grade ?? null, quad: over.quad ?? null, status: over.status ?? 'active',
      passwordHash: 'x', mustChangePassword: over.mustChangePassword ?? false,
      createdAt: now, updatedAt: now,
    });
    const gradeUser = await mk({ id: 'u-grade', displayName: 'Grade 9', email: 'grade9g', role: 'grade' as never, grade: 9 });
    const quadUser = await mk({ id: 'u-quad', displayName: 'Girls Yr 7-9', email: 'g79', role: 'quad', quad: 'g79' });
    const inactiveGrade = await mk({ id: 'u-inactive', displayName: 'Grade 10', email: 'grade10g', role: 'grade' as never, grade: 10, status: 'inactive' });
    const oversightUser = await mk({ id: 'u-oversight', displayName: 'Oversight', email: 'oversight', role: 'oversight' });
    const leaderUser = await mk({ id: 'u-leader', displayName: 'Leader', email: 'leader1', role: 'leader' });
    const settings = new InMemorySettingsRepository();
    await settings.init();
    const svc = makeAccountService(users, settings);
    return { svc, users, gradeUser, quadUser, inactiveGrade, oversightUser, leaderUser };
  }

  it('rejects a non-admin actor', async () => {
    const { svc, gradeUser } = await buildPreviewFixtures();
    await expect(
      svc.previewAccount(actorFor('u-other-grade', 'grade'), gradeUser.id),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('404s for a missing account id', async () => {
    const { svc } = await buildPreviewFixtures();
    await expect(
      svc.previewAccount(actorFor('u-admin', 'admin'), 'no-such-id'),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('rejects an inactive account', async () => {
    const { svc, inactiveGrade } = await buildPreviewFixtures();
    await expect(
      svc.previewAccount(actorFor('u-admin', 'admin'), inactiveGrade.id),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('rejects an oversight login account', async () => {
    const { svc, oversightUser } = await buildPreviewFixtures();
    await expect(
      svc.previewAccount(actorFor('u-admin', 'admin'), oversightUser.id),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('rejects a leader account', async () => {
    const { svc, leaderUser } = await buildPreviewFixtures();
    await expect(
      svc.previewAccount(actorFor('u-admin', 'admin'), leaderUser.id),
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  it('rejects an active grade account (L1: no Grade role)', async () => {
    const { svc, gradeUser } = await buildPreviewFixtures();
    await expect(svc.previewAccount(actorFor('u-admin', 'admin'), gradeUser.id)).rejects.toBeInstanceOf(BadRequestError);
  });

  it('returns a SafeUser (no passwordHash) for an active quad oversight account (L1)', async () => {
    const { svc, users } = await buildPreviewFixtures();
    const now = new Date().toISOString();
    await users.save({ id: 'u-qo', displayName: 'Oversight Junior Guys', email: 'oversightjuniorguys', role: 'oversight', grade: null,
      quad: 'b79', status: 'active', passwordHash: 'x', mustChangePassword: false, createdAt: now, updatedAt: now });
    const result = await svc.previewAccount(actorFor('u-admin', 'admin'), 'u-qo');
    expect(result).toMatchObject({ id: 'u-qo', role: 'oversight', quad: 'b79' });
    expect((result as any).passwordHash).toBeUndefined();
  });

  it('returns a SafeUser for an active check-in (door) account', async () => {
    const { svc, users } = await buildPreviewFixtures();
    const now = new Date().toISOString();
    await users.save({ id: 'u-door', displayName: 'Check-in', email: 'checkin', role: 'checkin' as never, grade: null,
      quad: null, status: 'active', passwordHash: 'x', mustChangePassword: false, createdAt: now, updatedAt: now });
    const result = await svc.previewAccount(actorFor('u-admin', 'admin'), 'u-door');
    expect(result.role).toBe('checkin');
  });

  it('returns a SafeUser for an active quad account', async () => {
    const { svc, quadUser } = await buildPreviewFixtures();
    const result = await svc.previewAccount(actorFor('u-admin', 'admin'), quadUser.id);
    expect(result.id).toBe(quadUser.id);
    expect(result.role).toBe('quad');
  });
});

describe('Account Service — list() payload safety', () => {
  it('returns loginHistory and loginDevices but never passwordHash', async () => {
    const { svc, users, grade } = await buildService();
    const device = { id: 'd1', label: 'iPhone', first: '2026-10-01T00:00:00.000Z', last: '2026-10-01T00:00:00.000Z', count: 1 };
    await users.save({ ...grade, loginHistory: ['2026-10-01T00:00:00.000Z'], loginDevices: [device] });
    const out = await svc.list(actorFor('u-admin', 'admin'));
    expect(out.length).toBeGreaterThan(0);
    for (const u of out) expect((u as any).passwordHash).toBeUndefined();
    const found = out.find((u) => u.id === grade.id);
    expect(found?.loginHistory).toEqual(['2026-10-01T00:00:00.000Z']);
    expect(found?.loginDevices).toEqual([device]);
  });
  it('oversight gets the logins it may reset without their phones', async () => {
    const { svc, users, grade } = await buildService();
    await users.save({ ...grade, id: 'u-q', email: 'g79', role: 'quad', quad: 'g79', loginDevices: [{ id: 'd1', label: 'iPhone', first: '2026-10-01T00:00:00.000Z', last: '2026-10-01T00:00:00.000Z', count: 1, iam: 'L1', notif: 'denied' }] });
    const out = await svc.list(actorFor('u-ov', 'oversight'));
    expect(out.map((u) => u.id)).toContain('u-q');
    for (const u of out) expect(u).not.toHaveProperty('loginDevices');
  });
});

describe('Account Service — guard while Simple logins is on', () => {
  const admin = actorFor('adm', 'admin');
  const MSG = 'Turn off Junior/Senior logins first';
  async function build(simple: boolean) {
    const b = await buildService();
    const settings = new InMemorySettingsRepository();
    await settings.init();
    const cur = await settings.getSettings();
    await settings.updateSettings({ ministryConfig: { ...cur.ministryConfig, logins: { ...cur.ministryConfig.logins, simple } } });
    const svc = makeAccountService(b.users, settings);
    const inactive = await b.users.save({ ...b.grade, id: 'u-g9', email: 'grade9g', grade: 9, grades: [9], gender: 'female', status: 'inactive' });
    const quadUser = await b.users.save({ ...b.grade, id: 'u-q', email: 'g79', role: 'quad', grade: null, grades: null, quad: 'g79', status: 'active' });
    return { svc, users: b.users, grade: b.grade, inactive, quadUser };
  }
  const gradeInput = { displayName: 'G8', email: 'grade8g', password: 'longenough', role: 'grade', grades: [8], gender: 'female' };

  it('on: update cannot activate a grade account (status is not in the update schema): a rename succeeds, still inactive', async () => {
    const { svc, inactive } = await build(true);
    const r = await svc.update(admin, inactive.id, { displayName: 'X', status: 'active' });
    expect(r).toMatchObject({ displayName: 'X', status: 'inactive' });
  });
  it('on: deactivating an active grade account is allowed', async () => {
    const { svc, grade } = await build(true);
    expect((await svc.toggleStatus(admin, grade.id)).status).toBe('inactive');
  });
  it('on: creating a quad or oversight account is allowed', async () => {
    const { svc } = await build(true);
    await expect(svc.create(admin, { displayName: 'Q', email: 'b79', password: 'longenough', role: 'quad', quad: 'b79' })).resolves.toMatchObject({ role: 'quad' });
    await expect(svc.create(admin, { displayName: 'D', email: 'dir', password: 'longenough', role: 'oversight' })).resolves.toMatchObject({ role: 'oversight' });
  });
});

describe('L1-SPA T10 (review S3): an account PATCH cannot make a Junior/Senior login with no group', () => {
  it('refuses quad with quad null or no stored quad; accepts quad with a group', async () => {
    const { svc, users } = await buildService();
    const now = new Date().toISOString();
    const ov = await users.save({ id: 'u-ov', displayName: 'Oversight', email: 'oversight', role: 'oversight', quad: null, status: 'active',
      passwordHash: await hashPassword('correcthorse1'), mustChangePassword: false, createdAt: now, updatedAt: now } as never);
    const admin = actorFor('u-admin', 'admin');
    await expect(svc.update(admin, ov.id, { role: 'quad', quad: null } as never)).rejects.toThrow('A Junior/Senior login needs a group');
    await expect(svc.update(admin, ov.id, { role: 'quad' } as never)).rejects.toBeInstanceOf(BadRequestError);
    const again = await users.findById(ov.id);
    expect(again!.role).toBe('oversight');
    expect(again!.quad ?? null).toBeNull();
    const ok = await svc.update(admin, ov.id, { role: 'quad', quad: 'g79' } as never);
    expect(ok.role).toBe('quad');
    expect(ok.quad).toBe('g79');
    // an existing quad login PATCHed with quad null alone (role comes from the stored row) is refused
    await expect(svc.update(admin, ov.id, { quad: null } as never)).rejects.toThrow('A Junior/Senior login needs a group');
    // an oversight edit with a group keeps it server-side, and a later rename does not drop it
    expect((await svc.update(admin, ov.id, { role: 'oversight', quad: 'b79' } as never)).quad).toBe('b79');
    expect((await svc.update(admin, ov.id, { displayName: 'Renamed' } as never)).quad).toBe('b79');
  });
});
