// Elvanto link, the console's routes (spec 2026-10-12-elvanto-link-app-design.md §10.1). The adapter has already checked
// the sync token (route.sync); there is no session. Thin, and never logs a body.
import type { HttpRequest } from '../http/types';
import type { SyncService } from '../../services/sync.service';
import type { ReconcileService } from '../../services/reconcile.service';
import type { NightSummaryService } from '../../services/night-summary.service';
import { ALWAYS_RUN_KINDS, type AlertRun, type Counts } from '../../services/alert-run.service';
import type { AutoRunService } from '../../services/auto-run.service';
import type { DirectImportService } from '../../services/direct-import.service';
import { parseBody } from '../../services/sync.service';
import { AlertsRequest } from '../../core/link-contract';

export function makeSyncController(deps: { sync: SyncService; reconcile: Pick<ReconcileService, 'latest'>; nightSummary: NightSummaryService;
  alerts: AlertRun; autoRun: Pick<AutoRunService, 'tick' | 'promptHold'>; directImport?: DirectImportService; clock?: () => number }) {
  const clock = deps.clock ?? Date.now;
  const S = deps.sync;
  return {
    claim: (r: HttpRequest) => S.claim(r.body),
    result: (r: HttpRequest) => S.result(r.body),
    push: (r: HttpRequest) => S.push(r.params['kind']!, r.body),
    leaders: (r: HttpRequest) => S.leaders(r.body), // T8 (rev 5)
    texts: (r: HttpRequest) => S.texts(r.body), // rev 32: read only, ids and days only
    consents: (r: HttpRequest) => S.consents(r.body), // rev 34: read only, ids, states and counts only
    reconcileLatest: (r: HttpRequest) => deps.reconcile.latest(r.body),
    nightSummary: (r: HttpRequest) => deps.nightSummary.get(r.body), // Friday night check: read only, counts only
    import: (r: HttpRequest) => deps.directImport!.run(r.body), // X2: an attendance file straight from the console
    importStatus: (r: HttpRequest) => deps.directImport!.status(r.body),
    // F4 leader alerts: the console's 15-min trigger runs every kind. Body is { contractVersion, consoleId } (same shape as /sync/leaders).
    // Never ModuleDisabledError and not gated on liveLink: an off module is a 200 with skipped: 'module-off'.
    // Consent automation: `due` adds the consent prompts the console says are due now (claimed once per kind + date).
    // RB-Q1: housekeeping (the link purges) runs first on every trigger (today only the console POST; the cron once CRON_SECRET is set), whatever the notices module or VAPID say.
    // Auto run (spec 2026-12-07 3.1, 3.6): `due` is filtered by the auto run first (a held prompt leaves `which` and the reply: `wait`
    // = the console asks again next tick; `done` = zeros, so the console marks it done), the alerts run gets 20 s, then the auto run
    // ticks (deadline start + 45 s, under Vercel's 60 s). A tick failure never breaks the reply.
    alerts: async (r: HttpRequest) => { const start = clock(); // the 60 s clock starts with the request, housekeeping included
      await S.housekeep(); // Y3-N1: before the body check, so a bad body never skips the purges
      const b = parseBody(AlertsRequest, r.body), all = b.due ?? [];
      const holds = await Promise.all(all.map((d) => deps.autoRun.promptHold(d.kind === 'consentText' ? 'save' : 'record', d.date).catch(() => 'pass' as const)));
      const due = all.filter((_, i) => holds[i] === 'pass'), zeros: Partial<Record<'consentText' | 'consentRecord', Counts>> = {};
      all.forEach((d, i) => { if (holds[i] === 'done') zeros[d.kind] = { leaders: 0, sent: 0, failed: 0, skipped: null }; });
      let out: Awaited<ReturnType<AlertRun['run']>> = {}, failed: unknown = null, threw = false; // M-8: an alerts fault never skips the tick
      try { out = await deps.alerts.run(new Date(clock()), [...ALWAYS_RUN_KINDS, ...due.map((d) => d.kind)], due, 20_000); } catch (e) { threw = true; failed = e; }
      await deps.autoRun.tick(new Date(clock()), start + 45_000).catch(() => {});
      if (threw) throw failed;
      return { ...zeros, ...out }; },
    // The Vercel cron catch-up (cron secret, checked in the adapter): birthdays only (Hobby is daily).
    // L8 T23: the daily cron (vercel.json 0 23 * * * UTC) runs the always-run kinds and the silent-PC check (not always-run).
    alertsCron: async () => { await S.housekeep(); return deps.alerts.run(new Date(), [...ALWAYS_RUN_KINDS, 'silent' as const]); },
  };
}
