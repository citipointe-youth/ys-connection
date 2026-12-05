// Pure helpers for the admin "Apply account layout" action (bug 8, admin bug
// list 2026-07-11): switching Youth Setup's Cohort model between Complex
// (grades-quads) and Simple (none) doesn't touch Accounts on its own — this
// is the explicit, separate, confirm-gated action that does, via
// account.service.ts's planCohortLayout/applyCohortLayout. No repository/I-O
// imports here, same pattern as connection-allocations.ts, so the plan is
// unit-testable without a database.

import { quadLabelFor, QUAD_USERNAMES } from '../core/types/enums';

export type CohortModel = 'grades-quads' | 'none';

// L1 (AD-X5, decision 9): no Grade role, so the only cohort logins are the four quads.
export type TargetAccountSpec = { role: 'quad'; username: string; displayName: string; quad: 'g79' | 'b79' | 'g1012' | 'b1012' };

export interface ExistingAccountLite {
  id: string;
  role: string;
  email: string;
  displayName: string;
  status: string;
  // Optional: when supplied, a username-matched quad account whose quad has drifted is listed in `mismatched`.
  quad?: string | null;
}

export interface CohortLayoutMismatch {
  id: string;
  username: string;
  displayName: string;
  reason: string;
}

export interface CohortLayoutPlan {
  targetCohort: CohortModel;
  toCreate: TargetAccountSpec[];
  toDeactivate: { id: string; username: string; displayName: string }[];
  // Active accounts whose username matches a target exactly — so `toCreate`/
  // `toDeactivate` leave them untouched, per this plan's "never edit a
  // matched account" rule — but whose actual role/grades/gender/quad have
  // drifted from what that username's target spec expects (e.g. a hand-edited
  // account, or leftover fields from before a Structure change). Informational
  // only: surfaced as a warning in Youth Setup, never auto-fixed.
  mismatched: CohortLayoutMismatch[];
}

const QUAD_TARGETS = ['g79', 'b79', 'g1012', 'b1012'] as const;

// The target account set for a cohort model: Simple ('none', "Oversight and leaders") has no cohort logins;
// Complex ('grades-quads') is the four quads.
export function buildTargetAccounts(targetCohort: CohortModel): TargetAccountSpec[] {
  if (targetCohort === 'none') return [];
  return QUAD_TARGETS.map((q) => ({ role: 'quad' as const, username: QUAD_USERNAMES[q], displayName: quadLabelFor(q), quad: q }));
}

// Compares a username-matched existing account against the target spec that
// username maps to. Only compares a field when the caller actually supplied
// it (undefined = "not checked, don't flag") — see ExistingAccountLite. A
// role mismatch alone is reported without also comparing grades/gender/quad,
// since those comparisons wouldn't mean anything across different roles.
function findMismatchReason(existingAcct: ExistingAccountLite, target: TargetAccountSpec): string | null {
  if (existingAcct.role !== target.role) {
    return `expected role "${target.role}", found "${existingAcct.role}"`;
  }
  if (existingAcct.quad !== undefined && existingAcct.quad !== target.quad) {
    return `expected quad "${target.quad}", found "${existingAcct.quad ?? 'none'}"`;
  }
  return null;
}

// Diff the target account set against what already exists. Accounts are
// matched by username (case-insensitive) only — an existing account with a
// matching username is left completely alone (never edited/reactivated),
// whatever its current role/grades/gender/status; a grade/quad account whose
// username ISN'T part of the target set is flagged for deactivation, never
// deletion, matching the rest of this app's "never delete accounts
// automatically" convention (see the orphaned-accounts note in
// _youthSetupBody, public/index.html). `mismatched` is a separate,
// informational-only list of matched accounts whose role/grades/gender/quad
// have drifted from what their username implies — never auto-fixed, same
// "never silently edit" rule as everything else here.
export function planCohortAccountLayout(
  targetCohort: CohortModel,
  existing: ExistingAccountLite[],
): CohortLayoutPlan {
  const targets = buildTargetAccounts(targetCohort);
  const existingUsernames = new Set(existing.map((u) => u.email.toLowerCase()));
  const targetUsernames = new Set(targets.map((t) => t.username.toLowerCase()));
  const targetsByUsername = new Map(targets.map((t) => [t.username.toLowerCase(), t]));

  const toCreate = targets.filter((t) => !existingUsernames.has(t.username.toLowerCase()));
  const toDeactivate = existing
    .filter((u) => (u.role === 'grade' || u.role === 'quad') && u.status === 'active' && !targetUsernames.has(u.email.toLowerCase()))
    .map((u) => ({ id: u.id, username: u.email, displayName: u.displayName }));

  const mismatched: CohortLayoutMismatch[] = [];
  for (const u of existing) {
    if ((u.role !== 'grade' && u.role !== 'quad') || u.status !== 'active') continue;
    const target = targetsByUsername.get(u.email.toLowerCase());
    if (!target) continue;
    const reason = findMismatchReason(u, target);
    if (reason) mismatched.push({ id: u.id, username: u.email, displayName: u.displayName, reason });
  }

  return { targetCohort, toCreate, toDeactivate, mismatched };
}
