// X19 (T4): the youth intake + consent plans the console pushes (migration 0021). One (mode, date) is replaced whole by
// each push. `detail` is the whole pushed row (names, phones, DOB): encrypted at rest by the Supabase repo, null once the
// row is done. Admin only (service layer).
export type IntakeMode = 'intake' | 'consent';
export type PlanStatus = 'needs-you' | 'ready' | 'done';

export interface IntakeDateRow {
  mode: IntakeMode; date: string;
  /** null = the admin asked for this date but no push has landed yet. */
  takenAt: string | null; consoleId: string | null; rowCount: number; cut: boolean;
  inputsFrom: 'console' | 'app' | null; inputsAt: string | null; refreshAskedAt: string | null;
}
/** A list row: no PII beyond the title (the name, as on the roster). */
export interface IntakeRowLite {
  mode: IntakeMode; date: string; key: string; status: PlanStatus; title: string; reason: string;
  fromApp: boolean; hasText: boolean; /** Rev 24: the console flagged the row declined (an admin's Decline); still pushed, shown under Declined. */ declined: boolean; takenAt: string; doneAt: string | null;
  /** Consent rows: the planned outcome ('' for intake rows). */
  outcome: string;
  /** Consent hub: the student's Elvanto person (intake once known; consent = key) and the parent form siblings share. */
  personId: string | null; family: string | null;
  /** Consent rows held Inactive: services attended in the last 182 days, worked out once when the plan was pushed (0061). null/absent = not known. */
  svc6m?: number | null;
}
export interface IntakePushMeta {
  date: string; takenAt: string; consoleId: string; cut: boolean; inputs: { from: 'console' | 'app'; at: string } | null;
}
export type IntakeRowWrite = Omit<IntakeRowLite, 'mode' | 'date' | 'takenAt' | 'doneAt' | 'declined'> & { detail: unknown; declined?: boolean };

export interface ILinkIntakeRepository {
  /** takenAt <= the stored one for (mode, date) -> not applied. Done rows are stored without detail. Clears refreshAskedAt. */
  replace(mode: IntakeMode, meta: IntakePushMeta, rows: IntakeRowWrite[]): Promise<{ applied: boolean; rows: number }>;
  dates(mode?: IntakeMode): Promise<IntakeDateRow[]>;
  rows(mode: IntakeMode, date?: string): Promise<IntakeRowLite[]>;
  /** The decrypted detail; `unreadable` when it would not decrypt (detail is then null). */
  detail(mode: IntakeMode, date: string, key: string): Promise<{ row: IntakeRowLite; detail: unknown; unreadable: boolean } | null>;
  /** Marks a Refresh ask; false when one was asked for the same (mode, date) under 60 s ago. */
  askRefresh(mode: IntakeMode, date: string): Promise<boolean>;
  markViewed(): Promise<void>;
  viewedAt(): Promise<string | null>;
  /** Deletes done rows older than `before` and any row older than `openBefore` (YYYY-MM-DD, exclusive), then dates with no rows left. */
  /** Returns how many unprocessed (not done) rows went (F4: they were never saved). */
  purge(before: string, openBefore: string): Promise<number>;
  /** Module Off: deletes every link_intake_* row. */
  clear(): Promise<void>;
}
