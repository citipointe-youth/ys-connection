import type { AuthedRequest } from '../http/types';
import type { LifegroupStatsService } from '../../services/lifegroup-stats.service';
import { lifegroupStatsView } from './list-views';

export function makeLifegroupStatsController(deps: { lifegroupStats: LifegroupStatsService }) {
  return {
    async get(req: AuthedRequest) {
      return lifegroupStatsView(await deps.lifegroupStats.get(req.ctx));
    },
  };
}
