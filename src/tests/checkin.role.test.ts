import { describe, it, expect } from 'vitest';
import { makeAccountService } from '../services/account.service';
import { InMemoryUserRepository, InMemorySettingsRepository } from '../repositories/in-memory';
import { ForbiddenError } from '../core/errors/app-error';
import type { Actor } from '../core/entities/user';

const actorFor = (id: string, role: string): Actor => ({ id, role: role as any, displayName: 'Test', grade: null as any, quad: null as any });

async function build() {
  const users = new InMemoryUserRepository(); await users.init();
  const settings = new InMemorySettingsRepository(); await settings.init();
  return { svc: makeAccountService(users, settings), users };
}

describe('L0-1: the checkin role', () => {
  it('admin creates a checkin account', async () => {
    const { svc, users } = await build();
    const made = await svc.create(actorFor('u-admin', 'admin'), { displayName: 'Door Sample', email: 'doorsample', password: 'correcthorse1', role: 'checkin' } as never);
    expect((made as any).role).toBe('checkin');
    expect((await users.findByEmail('doorsample'))?.role).toBe('checkin');
  });
  it('a non-admin cannot create one', async () => {
    const { svc } = await build();
    for (const role of ['leader', 'quad', 'oversight', 'checkin']) {
      await expect(svc.create(actorFor('u-x', role), { displayName: 'Door Sample', email: 'doorsample', password: 'correcthorse1', role: 'checkin' } as never))
        .rejects.toBeInstanceOf(ForbiddenError);
    }
  });
});
