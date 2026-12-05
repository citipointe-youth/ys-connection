// L1 T6a/T6b (AD-?3, AD-X5, AD-B5, G1-18): the Grade role is gone: no Grade accounts, no grade layout, no retire block.
import { describe, it, expect } from 'vitest';
import { CreateUserSchema } from '../services/account.service';
import { planCohortAccountLayout } from '../services/cohort-account-layout';
import { makeSettingsService } from '../services/settings.service';
import { InMemorySettingsRepository, InMemoryUserRepository, InMemoryAuditRepository } from '../repositories/in-memory';
import type { Actor, User } from '../core/entities/user';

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
      mustChangePassword: false, createdAt: 'x', updatedAt: 'x' } as User);
    const svc = makeSettingsService(repo, audit, users);
    await svc.update(ADMIN, { ministryConfig: { logins: { simple: true, retiredGradeIds: ['x'] } } });
    const s = await repo.getSettings();
    expect('retiredGradeIds' in s.ministryConfig.logins).toBe(false);
    expect('gradeRoleWasOn' in s.ministryConfig.logins).toBe(false);
    expect('grade' in s.ministryConfig.roles.enabled).toBe(false);
    expect((await users.findById('g7'))!.status).toBe('active');
  });
});
