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
  /** Intake rows (0078): does a family Save still have a step to do, and the parent's Elvanto person. null/absent = not known (pushed before it). */
  stepsLeft?: boolean | null; parentId?: string | null;
}
export interface IntakePushMeta {
  date: string; takenAt: string; consoleId: string; cut: boolean; inputs: { from: 'console' | 'app'; at: string } | null;
}
export type IntakeRowWrite = Omit<IntakeRowLite, 'mode' | 'date' | 'takenAt' | 'doneAt' | 'declined'> & { detail: unknown; declined?: boolean };

/** L2 design 3.2: known key = stored || (pushed && no open undo); a new key = pushed. Both repos apply it. */
export const declinedOf = (held: Map<string, boolean>, x: { key: string; declined?: boolean }, undoOpen?: Set<string>) =>
  held.has(x.key) ? held.get(x.key)! || (x.declined === true && !undoOpen?.has(x.key)) : x.declined === true;

export interface ILinkIntakeRepository {
  /** takenAt <= the stored one for (mode, date) -> not applied. Done rows are stored without detail. Clears refreshAskedAt, unless the ask was made after takenAt (the read may have missed what the tap was about). */
  /** L2 (CH-X2, design 3.2): YS owns `declined`. A key already held keeps YS's value, and a pushed `declined: true` can only turn it on
   *  (not while an undo for that key is open, `opts.undoOpen`); a key YS never held for that date is seeded from the push. */
  /** Rev 36: `keepOpen` = an empty push is not proof: while the week has rows not done and not declined it stays as it is (takenAt too), and only an
   *  ask that read answers is cleared. `kept` = how many such rows.
   *  `keepMost` = the same for a push without 3 or more of the week's rows and under half its size (`kept` = the rows it lacks). */
  replace(mode: IntakeMode, meta: IntakePushMeta, rows: IntakeRowWrite[], opts?: { undoOpen?: Set<string>; keepOpen?: boolean; keepMost?: boolean }): Promise<{ applied: boolean; rows: number; kept?: number }>;
  /** L2: an accepted Decline / Undo (intakeMark of mode intake|consent). false = no such row. */
  setDeclined(mode: IntakeMode, date: string, key: string, declined: boolean): Promise<boolean>;
  dates(mode?: IntakeMode): Promise<IntakeDateRow[]>;
  rows(mode: IntakeMode, date?: string): Promise<IntakeRowLite[]>;
  /** The decrypted detail; `unreadable` when it would not decrypt (detail is then null). */
  detail(mode: IntakeMode, date: string, key: string): Promise<{ row: IntakeRowLite; detail: unknown; unreadable: boolean } | null>;
  /** Marks a Refresh ask. An open ask keeps its first time (asked: false); one nobody answered for 20 min starts again. `at` = the stored ask time. */
  askRefresh(mode: IntakeMode, date: string): Promise<{ asked: boolean; at: string }>;
  markViewed(): Promise<void>;
  viewedAt(): Promise<string | null>;
  /** Deletes done rows older than `before` and any row older than `openBefore` (YYYY-MM-DD, exclusive), then dates with no rows left (a date whose last push was
   *  empty waits for `openBefore`: a missing date reads as a finished week, and that one may have been emptied by a filter in Elvanto). */
  /** Returns how many unprocessed (not done) rows went (F4: they were never saved). */
  purge(before: string, openBefore: string): Promise<number>;
  /** Module Off: deletes every link_intake_* row. */
  clear(): Promise<void>;
}
