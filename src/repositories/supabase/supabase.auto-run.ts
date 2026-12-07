// Supabase auto-run state (migration 0069). Counts and planned outbox ids only, never names.
import type { SqlClient } from './client';
import { toIso, isoOrNull } from './client';
import type { AutoRun, AutoRunKind, AutoRunState, IAutoRunRepository } from '../interfaces/auto-run.repository';

// date::text so the plan date stays 'YYYY-MM-DD' (the driver would hand back a Date).
const COLS = 'kind, date::text as date, state, noticed_at, warned_at, lease_until, ids, counts, by_user, updated_at';

function toRun(x: Record<string, unknown>): AutoRun {
  return {
    kind: x['kind'] as AutoRunKind, date: x['date'] as string, state: x['state'] as AutoRunState,
    noticedAt: isoOrNull(x['noticed_at']), warnedAt: isoOrNull(x['warned_at']), leaseUntil: isoOrNull(x['lease_until']),
    ids: [...((x['ids'] as string[] | null) ?? [])], counts: { ...((x['counts'] as AutoRun['counts'] | null) ?? {}) },
    byUser: (x['by_user'] as string | null) ?? null, updatedAt: toIso(x['updated_at']),
  };
}

export class SupabaseAutoRunRepository implements IAutoRunRepository {
  constructor(private readonly sql: SqlClient) {}

  async get(kind: AutoRunKind, date: string): Promise<AutoRun | null> {
    const [x] = await this.sql`select ${this.sql.unsafe(COLS)} from auto_runs where kind = ${kind} and date = ${date}::date`;
    return x ? toRun(x) : null;
  }

  async latest(kind: AutoRunKind): Promise<AutoRun | null> {
    const [x] = await this.sql`select ${this.sql.unsafe(COLS)} from auto_runs where kind = ${kind} order by date desc limit 1`;
    return x ? toRun(x) : null;
  }

  async insert(r: Pick<AutoRun, 'kind' | 'date' | 'state' | 'noticedAt' | 'warnedAt' | 'counts'> & { leaseUntil?: string | null }): Promise<boolean> {
    const rows = await this.sql`
      insert into auto_runs (kind, date, state, noticed_at, warned_at, lease_until, counts)
      values (${r.kind}, ${r.date}::date, ${r.state}, ${r.noticedAt}::timestamptz, ${r.warnedAt}::timestamptz, ${r.leaseUntil ?? null}::timestamptz, ${this.sql.json(r.counts as never)})
      on conflict do nothing returning kind`;
    return rows.length > 0;
  }

  async update(kind: AutoRunKind, date: string, where: { states: AutoRunState[]; leaseBefore?: string },
    set: Partial<Pick<AutoRun, 'state' | 'warnedAt' | 'leaseUntil' | 'ids' | 'counts' | 'byUser'>>): Promise<AutoRun | null> {
    const has = (k: keyof typeof set) => set[k] !== undefined;
    const leaseBefore = where.leaseBefore ?? null;
    // One statement: the where clause is the whole claim, so two ticks can never both get a row back.
    const [x] = await this.sql`
      update auto_runs set
        state = coalesce(${set.state ?? null}::text, state),
        warned_at = case when ${has('warnedAt')}::boolean then ${set.warnedAt ?? null}::timestamptz else warned_at end,
        lease_until = case when ${has('leaseUntil')}::boolean then ${set.leaseUntil ?? null}::timestamptz else lease_until end,
        ids = coalesce(${set.ids ?? null}::uuid[], ids),
        counts = coalesce(${set.counts ? this.sql.json(set.counts as never) : null}::jsonb, counts),
        by_user = case when ${has('byUser')}::boolean then ${set.byUser ?? null}::uuid else by_user end,
        updated_at = now()
      where kind = ${kind} and date = ${date}::date and state = any(${where.states}::text[])
        and (${leaseBefore}::timestamptz is null or lease_until is null or lease_until < ${leaseBefore}::timestamptz)
      returning ${this.sql.unsafe(COLS)}`;
    return x ? toRun(x) : null;
  }

  async prune(before: string): Promise<void> {
    await this.sql`delete from auto_runs where updated_at < ${before}::timestamptz`;
  }
}
