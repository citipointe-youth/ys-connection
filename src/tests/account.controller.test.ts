import { describe, it, expect } from 'vitest';
import { makeAccountController } from '../api/controllers/account.controller';
import { PREVIEW_TOKEN_TTL_MS } from '../services/auth.service';
import type { Actor, SafeUser } from '../core/entities/user';
import type { AuthedRequest } from '../api/http/types';

function actor(role = 'admin'): Actor {
  return { id: 'u-admin', role: role as any, displayName: 'Admin', grade: null as any, quad: null as any };
}

function req(id: string, ctx: Actor = actor()): AuthedRequest {
  return { ctx, params: { id }, query: {}, body: undefined };
}

const targetUser: SafeUser = {
  id: 'u-grade', displayName: 'Grade 9', email: 'juniorgirls', role: 'quad', grade: null,
  quad: 'g79', status: 'active', mustChangePassword: true,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

function makeStubbed() {
  const calls: { previewAccountId?: string; issueTokenForArgs?: [string, unknown, unknown] } = {};
  const deps = {
    account: {
      previewAccount: async (_actor: Actor, id: string) => { calls.previewAccountId = id; return targetUser; },
    },
    auth: {
      issueTokenFor: async (userId: string, overrides: unknown, ttlMs: unknown) => {
        calls.issueTokenForArgs = [userId, overrides, ttlMs];
        return 'fake-preview-token';
      },
    },
  } as unknown as Parameters<typeof makeAccountController>[0];
  return { ctrl: makeAccountController(deps), calls };
}

describe('account controller — preview', () => {
  it('delegates to account.previewAccount with the target id, then mints a short-lived token forcing mustChangePassword:false', async () => {
    const { ctrl, calls } = makeStubbed();
    await ctrl.preview(req('u-grade'));
    expect(calls.previewAccountId).toBe('u-grade');
    expect(calls.issueTokenForArgs).toEqual(['u-grade', { mustChangePassword: false }, PREVIEW_TOKEN_TTL_MS]);
    // Preview tokens must use a materially shorter TTL than a normal 12h login.
    expect(PREVIEW_TOKEN_TTL_MS).toBeLessThan(12 * 60 * 60 * 1000);
  });

  it('returns the token and a user object with mustChangePassword forced false, even though the DB record has it true', async () => {
    const { ctrl } = makeStubbed();
    const result = await ctrl.preview(req('u-grade')) as { token: string; user: SafeUser };
    expect(result.token).toBe('fake-preview-token');
    expect(result.user.mustChangePassword).toBe(false);
    expect(result.user.id).toBe('u-grade');
  });
});

describe('account controller — own password', () => {
  it('hands the caller\'s token and the saved hash to afterPasswordChange (0080: this phone stays signed in); the reply has the new token only', async () => {
    const seen: unknown[] = [];
    const ctrl = makeAccountController({ account: { changeOwnPassword: async () => 'saved-hash' },
      auth: { afterPasswordChange: async (...a: string[]) => { seen.push(a); return 'new-token'; } } } as unknown as Parameters<typeof makeAccountController>[0]);
    expect(await ctrl.changeOwnPassword({ ...req('x'), token: 'old-token', body: { currentPassword: 'a', newPassword: 'b' } })).toEqual({ ok: true, token: 'new-token' });
    expect(seen).toEqual([['old-token', 'saved-hash']]);
  });
});
