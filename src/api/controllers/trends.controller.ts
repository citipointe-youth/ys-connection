import type { AuthedRequest } from '../http/types';
import type { TrendsService } from '../../services/trends.service';
import { trendsView } from './list-views';

export function makeTrendsController(deps: { trends: TrendsService }) {
  return {
    async get(req: AuthedRequest) {
      return trendsView(await deps.trends.get(req.ctx));
    },
  };
}
