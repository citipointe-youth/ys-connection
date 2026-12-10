// Google Route Optimization shipments sent, per Brisbane calendar month (migration 0072). Counts only.
export interface IRoutingUsageRepository {
  /** Shipments counted for the month (YYYY-MM-01); 0 when none. */
  get(month: string): Promise<number>;
  /** Atomic add: insert ... on conflict do update set shipments = shipments + n. */
  add(month: string, n: number): Promise<void>;
}
