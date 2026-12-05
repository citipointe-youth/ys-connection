// L1 T6a/T6b (AD-?3, AD-X5, AD-B5, G1-18): the Grade role is gone: no Grade accounts, no grade layout, no retire block.
import { describe, it, expect } from 'vitest';
import { CreateUserSchema } from '../services/account.service';
import { planCohortAccountLayout } from '../services/cohort-account-layout';
import { makeSettingsService } from '../services/settings.service';
import { InMemorySettingsRepository, InMemoryUserRepository, InMemoryAuditRepository } from '../repositories/in-memory';
import type { Actor, User } from '../core/entities/user';
import { USER_ROLES } from '../core/types/enums';
import { makeAuthService, deriveActorGender } from '../services/auth.service';
import { hashPassword } from '../utils/crypto';
import { buildContainer } from '../container';
import { seedDemoData } from '../seed';

const ADMIN: Actor = { id: 'a', role: 'admin', displayName: 'Admin', grade: null, quad: null, gender: null, leaderId: null };

describe('T6a: no Grade accounts, layout or retire block', () => {
  it('CreateUserSchema refuses role grade', () => {
    expect(CreateUserSchema.safeParse({ displayName: 'Sample', email: 'sample1', password: 'Abcdefgh1!x', role: 'grade', grades: [7], gender: 'male' }).success).toBe(false);
  });

  it('Simple (none) layout targets no logins; old grade-bracket accounts plan as deactivate', () => {
    const existing = [{ id: 'x1', role: 'grade', email: 'grade78g', displayName: 'Grades 7-8 Girls', status: 'active' },
      { id: 'x2', role: 'grade', email: 'grade78b', displayName: 'Grades 7-8 Boys', status: 'active' }];
    const plan = planCohortAccountLayout('none', existing);
    expect(plan.toCreate).toEqual([]);
    expect(plan.toDeactivate.map((d) => d.id).sort()).toEqual(['x1', 'x2']);
  });

  it('Complex layout is the four quads only', () => {
    const plan = planCohortAccountLayout('grades-quads', []);
    expect(plan.toCreate.map((t) => t.role)).toEqual(['quad', 'quad', 'quad', 'quad']);
  });

  it('settings: a retiredGradeIds patch is not stored and deactivates nothing', async () => {
    const repo = new InMemorySettingsRepository(), users = new InMemoryUserRepository(), audit = new InMemoryAuditRepository();
    await Promise.all([repo.init(), users.init(), audit.init()]);
    await users.save({ id: 'g7', displayName: 'G7', email: 'g7', role: 'grade', grade: 7, quad: null, status: 'active',
      mustChangePassword: false, createdAt: 'x', updatedAt: 'x' } as unknown as User);
    const svc = makeSettingsService(repo, audit, users);
    await svc.update(ADMIN, { ministryConfig: { logins: { simple: true, retiredGradeIds: ['x'] } } });
    const s = await repo.getSettings();
    expect('retiredGradeIds' in s.ministryConfig.logins).toBe(false);
    expect('gradeRoleWasOn' in s.ministryConfig.logins).toBe(false);
    expect('grade' in s.ministryConfig.roles.enabled).toBe(false);
    expect((await users.findById('g7'))!.status).toBe('active');
  });
});

describe('T6b: the Grade role is deleted', () => {
  it('USER_ROLES has no grade', () => {
    expect((USER_ROLES as readonly string[]).includes('grade')).toBe(false);
  });

  it('a stored grade user cannot sign in, and a token minted before the change stops resolving', async () => {
    const users = new InMemoryUserRepository();
    await users.init();
    const now = new Date().toISOString();
    const base = { id: 'g-1', displayName: 'Sample', email: 'grade9g', grade: 9, quad: null, status: 'active' as const,
      passwordHash: await hashPassword('correcthorse1'), mustChangePassword: false, createdAt: now, updatedAt: now };
    await users.save({ ...base, role: 'oversight' } as User);
    const auth = makeAuthService(users, { userTtlMs: 0 });
    const tok = (await auth.issueTokenFor('g-1'))!;
    expect(await auth.resolveToken(tok)).not.toBeNull();
    await users.save({ ...base, role: 'grade' } as unknown as User);
    expect(await auth.resolveToken(tok)).toBeNull();
    await expect(auth.login({ email: 'grade9g', password: 'correcthorse1' })).rejects.toMatchObject({ statusCode: 401 });
    expect(await auth.issueTokenFor('g-1')).toBeNull();
  });

  it('the seed makes no grade logins and the four quad oversight logins', async () => {
    const { repos } = await buildContainer();
    await seedDemoData(repos, 'test-only-pass');
    const all = await repos.users.findAll();
    expect(all.filter((u) => u.email.startsWith('grade'))).toEqual([]);
    expect(all.filter((u) => u.role === 'oversight' && u.quad).map((u) => u.email).sort())
      .toEqual(['oversightjuniorgirls', 'oversightjuniorguys', 'oversightseniorgirls', 'oversightseniorguys']);
  });

  it('deriveActorGender: quad oversight takes its quad\'s gender; all-quad oversight none', () => {
    expect(deriveActorGender({ role: 'oversight', quad: 'g79' } as User)).toBe('female');
    expect(deriveActorGender({ role: 'oversight', quad: null } as User)).toBeNull();
  });
});
