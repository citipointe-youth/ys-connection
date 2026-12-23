// Auto-run state (migration 0069): one row per (kind, plan date). Counts and planned outbox ids only, never names.
export type AutoRunKind = 'save' | 'record';
export type AutoRunState = 'noticed' | 'warned' | 'running' | 'saved' | 'done' | 'skipped' | 'missed' | 'failed';
export interface AutoRunCounts { picked?: number; saved?: number; texted?: number; refused?: number; left?: number; needLook?: number; assumed?: number; notReceived?: number }
export interface AutoRun {
  kind: AutoRunKind;
  date: string; // plan date, YYYY-MM-DD
  state: AutoRunState;
  noticedAt: string | null;
  warnedAt: string | null;
  leaseUntil: string | null;
  ids: string[];
  counts: AutoRunCounts;
  byUser: string | null;
  updatedAt: string;
}
export interface IAutoRunRepository {
  get(kind: AutoRunKind, date: string): Promise<AutoRun | null>;
  /** The row with the newest plan date of that kind. */
  latest(kind: AutoRunKind): Promise<AutoRun | null>;
  /** insert ... on conflict do nothing; false = another tick has the row. A run that starts at once passes its lease here. */
  insert(r: Pick<AutoRun, 'kind' | 'date' | 'state' | 'noticedAt' | 'warnedAt' | 'counts'> & { leaseUntil?: string | null }): Promise<boolean>;
  /** One conditional update (always sets updated_at = now()): matches only when state is in `states` and, if given,
   *  lease_until is null or < leaseBefore. Returns the updated row or null (lost). A key left out of `set` stays as it
   *  was; an explicit null clears warnedAt / leaseUntil / byUser. */
  update(kind: AutoRunKind, date: string, where: { states: AutoRunState[]; leaseBefore?: string },
    set: Partial<Pick<AutoRun, 'state' | 'warnedAt' | 'leaseUntil' | 'ids' | 'counts' | 'byUser'>>): Promise<AutoRun | null>;
  /** Delete rows whose updatedAt is before this ISO time. */
  prune(before: string): Promise<void>;
}
