import type { HttpRequest, AuthedRequest } from '../http/types';
import type { AuthService } from '../../services/auth.service';
import type { IUserRepository } from '../../repositories/interfaces/entity-repositories';
import { toSafeUser } from '../../services/auth.service';
import type { SignedIn } from '../../services/auth.service';
import { UnauthorizedError } from '../../core/errors/app-error';

// L8 T24: silentCheck (makeSilentCheck) runs on `me` (admin/oversight; every login on the youth day); it never throws and is capped at 3 s.
export function makeAuthController(deps: { auth: AuthService; users: IUserRepository; silentCheck: (role: string | undefined) => Promise<void> }) {
  // 0080: the phone's cookie goes in the header; the body never names it. No phone (the door login) clears an old one.
  const reply = (req: HttpRequest, { token, user, phone }: SignedIn) => {
    if (phone) req.phone?.set(phone); else req.phone?.clear();
    return { token, user };
  };
  return {
    async login(req: HttpRequest) {
      return reply(req, await deps.auth.login(req.body, req.phone?.cookie));
    },

    async renew(req: HttpRequest) {
      try {
        return reply(req, await deps.auth.renew(req.phone?.cookie, req.body));
      } catch (e) {
        if (e instanceof UnauthorizedError) req.phone?.clear(); // refused; any other error keeps the phone signed in
        throw e;
      }
    },

    async me(req: AuthedRequest) {
      const user = await deps.users.findById(req.ctx.id);
      if (!user) throw new UnauthorizedError();
      await deps.silentCheck(req.ctx.role);
      return toSafeUser(user);
    },

    async logout(req: HttpRequest) {
      await deps.auth.logout(req.phone?.cookie, req.token);
      req.phone?.clear();
      return { ok: true };
    },
  };
}
