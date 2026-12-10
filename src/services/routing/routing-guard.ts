// T10 (10 Dec 2026): Google Route Optimization cost guard. Google bills per shipment (one per stop) above
// 1,000 a month; we count every optimizeTours POST per Brisbane calendar month (migration 0072).
import { AppError } from '../../core/errors/app-error';
import { brisbaneToday } from '../link-rules';
import type { Actor } from '../../core/entities/user';
import type { SolveProblem } from './routing-provider';
import type { IRoutingUsageRepository } from '../../repositories/interfaces/routing-usage.repository';

export const ROUTING_FREE_SHIPMENTS = 1000;
export const ROUTING_LIMIT_MSG = 'Monthly free routing limit reached; resets on the 1st';

/** The Brisbane calendar month an instant falls in, as its first day (YYYY-MM-01). */
export const brisbaneMonth = (now: Date): string => brisbaneToday(now, 'Australia/Brisbane').slice(0, 7) + '-01';

/** Shipments Google will be sent for this problem: stops with no allowed car are left out of the request. */
export const shipmentsOf = (p: SolveProblem): number => p.stops.filter((s) => s.allowedVehicles?.length !== 0).length;

/** Throws when this solve would take the month past the free tier. Non-admin: blocked (ROUTING_LIMIT, 429).
 *  Admin without the per-request override: ROUTING_LIMIT_CONFIRM (409), which the SPA turns into a confirm + retry.
 *  ponytail: check-then-count is not one transaction, so two solves racing at the edge can overshoot by one request. */
export async function assertRoutingBudget(usage: Pick<IRoutingUsageRepository, 'get'>, actor: Actor, override: boolean, shipments: number, now = new Date()): Promise<void> {
  if (!shipments) return;
  const used = await usage.get(brisbaneMonth(now));
  if (used + shipments <= ROUTING_FREE_SHIPMENTS) return;
  if (actor.role !== 'admin') throw new AppError('ROUTING_LIMIT', ROUTING_LIMIT_MSG, 429);
  if (!override) throw new AppError('ROUTING_LIMIT_CONFIRM', `${ROUTING_LIMIT_MSG}. Run anyway (may cost)?`, 409, { used });
}
