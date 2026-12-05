// Elvanto link, the console's routes (spec 2026-10-12-elvanto-link-app-design.md §10.1). The adapter has already checked
// the sync token (route.sync); there is no session. Thin, and never logs a body.
import type { HttpRequest } from '../http/types';
import type { SyncService } from '../../services/sync.service';
import type { ReconcileService } from '../../services/reconcile.service';
import type { NightSummaryService } from '../../services/night-summary.service';
import { ALWAYS_RUN_KINDS, type AlertRun } from '../../services/alert-run.service';
import { parseBody } from '../../services/sync.service';
import { AlertsRequest } from '../../core/link-contract';

export function makeSyncController(deps: { sync: SyncService; reconcile: Pick<ReconcileService, 'latest'>; nightSummary: NightSummaryService;
  alerts: AlertRun }) {
  const S = deps.sync;
  return {
    claim: (r: HttpRequest) => S.claim(r.body),
    result: (r: HttpRequest) => S.result(r.body),
    push: (r: HttpRequest) => S.push(r.params['kind']!, r.body),
    leaders: (r: HttpRequest) => S.leaders(r.body), // T8 (rev 5)
    reconcileLatest: (r: HttpRequest) => deps.reconcile.latest(r.body),
    nightSummary: (r: HttpRequest) => deps.nightSummary.get(r.body), // Friday night check: read only, counts only
    // F4 leader alerts: the console's 15-min trigger runs every kind. Body is { contractVersion, consoleId } (same shape as /sync/leaders).
    // Never ModuleDisabledError and not gated on liveLink: an off module is a 200 with skipped: 'module-off'.
    // Consent automation: `due` adds the consent prompts the console says are due now (claimed once per kind + date).
    // RB-Q1: housekeeping (the link purges) runs first on every trigger (today only the console POST; the cron once CRON_SECRET is set), whatever the notices module or VAPID say.
    alerts: async (r: HttpRequest) => { await S.housekeep(); // Y3-N1: before the body check, so a bad body never skips the purges
      const b = parseBody(AlertsRequest, r.body), due = b.due ?? [];
      return deps.alerts.run(new Date(), [...ALWAYS_RUN_KINDS, ...due.map((d) => d.kind)], due); },
    // The Vercel cron catch-up (cron secret, checked in the adapter): birthdays only (Hobby is daily).
    // L8 T23: the daily cron (vercel.json 0 23 * * * UTC) runs the always-run kinds and the silent-PC check (not always-run).
    alertsCron: async () => { await S.housekeep(); return deps.alerts.run(new Date(), [...new Set([...ALWAYS_RUN_KINDS, 'silent' as const])]); },
  };
}
