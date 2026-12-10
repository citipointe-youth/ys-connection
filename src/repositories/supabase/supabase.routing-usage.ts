// Google Route Optimization shipments per Brisbane month (migration 0072). Counts only.
import type { SqlClient } from './client';
import type { IRoutingUsageRepository } from '../interfaces/routing-usage.repository';

export class SupabaseRoutingUsageRepository implements IRoutingUsageRepository {
  constructor(private readonly sql: SqlClient) {}
  async get(month: string): Promise<number> {
    const [x] = await this.sql`select shipments from routing_usage where month = ${month}::date`;
    return x ? Number(x['shipments']) : 0;
  }
  async add(month: string, n: number): Promise<void> {
    await this.sql`insert into routing_usage (month, shipments) values (${month}::date, ${n})
      on conflict (month) do update set shipments = routing_usage.shipments + excluded.shipments, updated_at = now()`;
  }
}
