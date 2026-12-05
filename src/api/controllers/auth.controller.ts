import type { HttpRequest, AuthedRequest } from '../http/types';
import type { AuthService } from '../../services/auth.service';
import type { IUserRepository } from '../../repositories/interfaces/entity-repositories';
import { toSafeUser } from '../../services/auth.service';
import { UnauthorizedError } from '../../core/errors/app-error';

// L8 T24: silentCheck (makeSilentCheck) runs on an admin/oversight `me`; it never throws and is capped at 3 s.
export function makeAuthController(deps: { auth: AuthService; users: IUserRepository; silentCheck?: (role: string | undefined) => Promise<void> }) {
  return {
    async login(req: HttpRequest) {
      return deps.auth.login(req.body);
    },

    async me(req: AuthedRequest) {
      const user = await deps.users.findById(req.ctx.id);
      if (!user) throw new UnauthorizedError();
      if (deps.silentCheck) await deps.silentCheck(req.ctx.role);
      return toSafeUser(user);
    },

    async logout(req: HttpRequest) {
      const token = (req.body as any)?.token as string | undefined;
      if (token) await deps.auth.logout(token);
      return { ok: true };
    },
  };
}
