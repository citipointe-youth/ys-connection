import type { AuthedRequest } from '../http/types';
import type { AccountService } from '../../services/account.service';
import { PREVIEW_TOKEN_TTL_MS, type AuthService } from '../../services/auth.service';

export function makeAccountController(deps: { account: AccountService; auth: AuthService }) {
  return {
    async list(req: AuthedRequest) {
      return deps.account.list(req.ctx);
    },

    async create(req: AuthedRequest) {
      return deps.account.create(req.ctx, req.body);
    },

    async update(req: AuthedRequest) {
      return deps.account.update(req.ctx, req.params['id']!, req.body);
    },

    async setPassword(req: AuthedRequest) {
      const { id, password } = req.body as { id: string; password: string };
      await deps.account.setPassword(req.ctx, id, password);
      return { ok: true };
    },

    async changeOwnPassword(req: AuthedRequest) {
      const { currentPassword, newPassword } = req.body as { currentPassword: string; newPassword: string };
      const saved = await deps.account.changeOwnPassword(req.ctx, currentPassword, newPassword);
      // The old token names the old password, so it no longer works: hand back a fresh one. This phone stays signed in (0080).
      const token = await deps.auth.afterPasswordChange(req.token ?? '', saved);
      return { ok: true, token };
    },

    async toggleStatus(req: AuthedRequest) {
      return deps.account.toggleStatus(req.ctx, req.params['id']!);
    },

    async preview(req: AuthedRequest) {
      const user = await deps.account.previewAccount(req.ctx, req.params['id']!);
      // Short TTL (1h, not the normal 12h) — a preview session mints a real,
      // fully-privileged token for the target account that sits in the admin's
      // browser alongside their own; bounding its life shrinks that exposure
      // window without needing server-side revocation infrastructure.
      const token = await deps.auth.issueTokenFor(user.id, { mustChangePassword: false }, PREVIEW_TOKEN_TTL_MS, req.ctx.phoneId); // ends with the admin's phone (0080)
      return { token, user: { ...user, mustChangePassword: false } };
    },

    async remove(req: AuthedRequest) {
      await deps.account.remove(req.ctx, req.params['id']!);
      return { ok: true };
    },

    async planCohortLayout(req: AuthedRequest) {
      const { targetCohort } = req.body as { targetCohort: 'grades-quads' | 'none' };
      return deps.account.planCohortLayout(req.ctx, targetCohort);
    },

    async applyCohortLayout(req: AuthedRequest) {
      const { targetCohort } = req.body as { targetCohort: 'grades-quads' | 'none' };
      return deps.account.applyCohortLayout(req.ctx, targetCohort);
    },
  };
}
