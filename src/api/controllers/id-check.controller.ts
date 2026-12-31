import type { AuthedRequest } from '../http/types';
import type { IdCheckService } from '../../services/id-check.service';
import type { QuadPinService } from '../../services/quad-pin.service';
import type { AuthService } from '../../services/auth.service';

// ID Checks (spec 2026-10-30 §7.5). Thin: the service does every check. Nothing here logs (privacy test).
export function makeIdCheckController(deps: { idCheck: IdCheckService; quadPin: QuadPinService; auth: Pick<AuthService, 'pinToken'> }) {
  const s = deps.idCheck, pin = deps.quadPin;
  return {
    list: (req: AuthedRequest) => s.list(req.ctx),
    overview: (req: AuthedRequest) => s.overview(req.ctx),
    gifts: (req: AuthedRequest) => s.gifts(req.ctx),
    lifegroups: (req: AuthedRequest) => s.lifegroups(req.ctx, req.query),
    leader: (req: AuthedRequest) => s.leader(req.ctx, req.params['id']!),
    upsert: (req: AuthedRequest) => s.upsert(req.ctx, req.params['id']!, req.body),
    async remove(req: AuthedRequest) { await s.remove(req.ctx, req.params['id']!); return { ok: true }; },
    grid: (req: AuthedRequest) => s.grid(req.ctx),
    async setAccess(req: AuthedRequest) { await s.setAccess(req.ctx, req.body); return { ok: true }; },
    archived: (req: AuthedRequest) => s.archived(req.ctx),
    archivedDelete: (req: AuthedRequest) => s.archivedDelete(req.ctx, req.body),
    // Quad leader PIN: the reply is the PIN proof (sent back as X-Quad-Pin) and nothing else.
    pinStatus: (req: AuthedRequest) => pin.status(req.ctx),
    async pinOpen(req: AuthedRequest) { return { token: deps.auth.pinToken(req.token ?? '', await pin.open(req.ctx, req.body)) }; },
    async pinChange(req: AuthedRequest) { return { token: deps.auth.pinToken(req.token ?? '', await pin.change(req.ctx, req.body)) }; },
    async pinSet(req: AuthedRequest) { await pin.adminSet(req.ctx, req.params['id']!, req.body); return { ok: true }; },
    async pinClear(req: AuthedRequest) { await pin.adminClear(req.ctx, req.params['id']!); return { ok: true }; },
    archivedAttach: (req: AuthedRequest) => s.archivedAttach(req.ctx, req.body),
  };
}
