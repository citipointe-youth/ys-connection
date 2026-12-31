// L1 T7 (AD-?5 A, decision 8): a shared Junior/Senior password is changed by admin or oversight only.
import { describe, it, expect } from 'vitest';
import { makeAccountService } from '../services/account.service';
import { InMemoryUserRepository, InMemorySettingsRepository } from '../repositories/in-memory';
import { hashPassword } from '../utils/crypto';
import type { Actor, User } from '../core/entities/user';

const T = '2026-12-05T00:00:00.000Z';
const actorOf = (u: User): Actor => ({ id: u.id, role: u.role, displayName: u.displayName, grade: null, quad: u.quad ?? null, gender: null, leaderId: null });

async function setup() {
  const users = new InMemoryUserRepository(), settings = new InMemorySettingsRepository();
  await Promise.all([users.init(), settings.init()]);
  const pw = await hashPassword('oldpassword1');
  const mk = async (id: string, email: string, role: User['role'], quad: User['quad'] = null, mustChangePassword = false) =>
    users.save({ id, email, displayName: email, role, grade: null, quad, status: 'active', passwordHash: pw, mustChangePassword, createdAt: T, updatedAt: T } as User);
  const u = {
    admin: await mk('u-admin', 'admin', 'admin'),
    oversight: await mk('u-ov', 'oversight', 'oversight'),
    qoJG: await mk('u-qo', 'oversightjuniorguys', 'oversight', 'b79'),
    juniorguys: await mk('u-jg', 'juniorguys', 'quad', 'b79'),
    seniorgirls: await mk('u-sg', 'seniorgirls', 'quad', 'g1012', true),
    juniorgirls: await mk('u-jgi', 'juniorgirls', 'quad', 'g79'),
    seniorguys: await mk('u-sgu', 'seniorguys', 'quad', 'b1012'),
    leader: await mk('u-l', 'leader1', 'leader'),
  };
  return { svc: makeAccountService(users, settings), u, users };
}

describe('T7: shared Junior/Senior password', () => {
  it('a quad login cannot change its own password, except while it must change it', async () => {
    const { svc, u } = await setup();
    await expect(svc.changeOwnPassword(actorOf(u.juniorguys), 'oldpassword1', 'newpassword1'))
      .rejects.toMatchObject({ code: 'SHARED_PASSWORD', statusCode: 403, message: 'Ask an admin or oversight to change this shared password.' });
    await expect(svc.changeOwnPassword(actorOf(u.seniorgirls), 'oldpassword1', 'newpassword1')).resolves.toEqual(expect.any(String));
    await expect(svc.changeOwnPassword(actorOf(u.oversight), 'oldpassword1', 'newpassword1')).resolves.toEqual(expect.any(String));
  });

  it('setPassword: all-quad oversight any quad login, not admin; quad oversight its own quad only; quad never', async () => {
    const { svc, u } = await setup();
    await expect(svc.setPassword(actorOf(u.oversight), u.seniorgirls.id, 'newpassword1')).resolves.toBeUndefined();
    await expect(svc.setPassword(actorOf(u.oversight), u.admin.id, 'newpassword1')).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.setPassword(actorOf(u.oversight), u.leader.id, 'newpassword1')).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.setPassword(actorOf(u.qoJG), u.juniorguys.id, 'newpassword1')).resolves.toBeUndefined();
    await expect(svc.setPassword(actorOf(u.qoJG), u.seniorgirls.id, 'newpassword1')).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.setPassword(actorOf(u.juniorguys), u.juniorguys.id, 'newpassword1')).rejects.toMatchObject({ statusCode: 403 });
    await expect(svc.setPassword(actorOf(u.admin), u.oversight.id, 'newpassword1')).resolves.toBeUndefined();
  });

  it('list: oversight gets the quad logins it may reset, no hash; admin all', async () => {
    const { svc, u } = await setup();
    const ov = await svc.list(actorOf(u.oversight));
    expect(ov.map((x) => x.email).sort()).toEqual(['juniorgirls', 'juniorguys', 'seniorgirls', 'seniorguys']);
    expect(ov.every((x) => !('passwordHash' in x))).toBe(true);
    expect((await svc.list(actorOf(u.qoJG))).map((x) => x.email)).toEqual(['juniorguys']);
    expect((await svc.list(actorOf(u.admin))).length).toBe(8);
    await expect(svc.list(actorOf(u.juniorguys))).rejects.toMatchObject({ statusCode: 403 });
  });
});
