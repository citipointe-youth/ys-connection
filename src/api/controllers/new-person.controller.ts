// L5 (G1): /intake/new-people. Thin: who and what are the service's (L5-design 5, 7).
import type { AuthedRequest } from '../http/types';
import type { NewPersonService } from '../../services/new-person.service';

export function makeNewPersonController(deps: { newPeople: NewPersonService }) {
  const np = deps.newPeople;
  const id = (r: AuthedRequest) => r.params['id']!;
  return {
    early: (r: AuthedRequest) => np.early(r.ctx, r.body),
    async discard(r: AuthedRequest) { await np.discard(r.ctx, id(r)); return { ok: true }; },
    summary: (r: AuthedRequest) => np.summary(r.ctx),
    stats: (r: AuthedRequest) => np.stats(r.ctx),
    unmatched: (r: AuthedRequest) => np.unmatched(r.ctx),
    card: (r: AuthedRequest) => np.card(r.ctx, id(r)),
    accept: (r: AuthedRequest) => np.accept(r.ctx, id(r), r.body),
    letGo: (r: AuthedRequest) => np.letGo(r.ctx, id(r), r.body),
    reassign: (r: AuthedRequest) => np.reassign(r.ctx, id(r), r.body),
    assign: (r: AuthedRequest) => np.assign(r.ctx, id(r), r.body),
    link: (r: AuthedRequest) => np.link(r.ctx, id(r), r.body),
  };
}
