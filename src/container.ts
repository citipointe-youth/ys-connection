import { brisbaneToday } from './services/link-rules';
import { env } from './config/env';
import { dedupeReads } from './utils/inflight-dedupe';
import { bindImportRepos } from './repositories/supabase/with-transaction';

import {
  InMemoryUserRepository,
  InMemoryStudentRepository,
  InMemoryLeaderRepository,
  InMemoryPrayerRepository,
  InMemoryNoticeRepository,
  InMemoryNoticePushRepository,
  InMemoryAlertSendRepository,
  InMemoryAutoRunRepository,
  InMemoryRoutingUsageRepository,
  InMemoryConnectionRepository,
  InMemoryServiceSessionRepository,
  InMemoryServiceAttendanceRepository,
  InMemoryLifegroupRepository,
  InMemoryLifegroupWeekRepository,
  InMemoryLifegroupAttendanceRepository,
  InMemoryLifegroupLeaderAttendanceRepository,
  InMemoryImportRepository,
  InMemorySettingsRepository,
  InMemoryAuditRepository,
  InMemoryConnectionAuditRepository,
  InMemoryBusRepository,
  InMemoryLinkRepository,
  InMemoryErrorLogRepository, InMemoryUnsentRepository, InMemoryIdCheckRepository, InMemoryQuadPinRepository, InMemoryRememberedPhoneRepository,
} from './repositories/in-memory';
import {
  SupabaseUserRepository,
  SupabaseStudentRepository,
  SupabaseLeaderRepository,
  SupabasePrayerRepository,
  SupabaseNoticeRepository,
  SupabaseNoticePushRepository,
  SupabaseAlertSendRepository,
  SupabaseAutoRunRepository,
  SupabaseRoutingUsageRepository,
  SupabaseConnectionRepository,
  SupabaseServiceSessionRepository,
  SupabaseServiceAttendanceRepository,
  SupabaseLifegroupRepository,
  SupabaseLifegroupWeekRepository,
  SupabaseLifegroupAttendanceRepository,
  SupabaseLifegroupLeaderAttendanceRepository,
  SupabaseImportRepository,
  SupabaseSettingsRepository,
  SupabaseAuditRepository,
  SupabaseConnectionAuditRepository,
  SupabaseBusRepository,
  SupabaseLinkRepository,
  SupabaseErrorLogRepository, SupabaseUnsentRepository, SupabaseIdCheckRepository, SupabaseQuadPinRepository, SupabaseRememberedPhoneRepository,
  getSqlClient,
} from './repositories/supabase/index';

import type {
  IUserRepository,
  IStudentRepository,
  ILeaderRepository,
  IPrayerRepository,
  INoticeRepository,
  INoticePushRepository,
  IConnectionRepository,
  IServiceSessionRepository,
  IServiceAttendanceRepository,
  ILifegroupRepository,
  ILifegroupWeekRepository,
  ILifegroupAttendanceRepository,
  ILifegroupLeaderAttendanceRepository,
  IImportRepository,
  ISettingsRepository,
  IAuditRepository,
  IConnectionAuditRepository,
  IBusRepository,
  IIdCheckRepository, IQuadPinRepository, IRememberedPhoneRepository,
} from './repositories/interfaces';
import type { ILinkRepository } from './repositories/interfaces/link.repository';
import type { IErrorLogRepository } from './repositories/interfaces/error-log.repository';

import { makeAuthService, type AuthService } from './services/auth.service';
import { makeStudentService, type StudentService } from './services/student.service';
import { makeDnc } from './services/dnc';
import { makeLeaderService, type LeaderService } from './services/leader.service';
import { makePrayerService, type PrayerService } from './services/prayer.service';
import { makeWriteScope, type WriteScope } from './services/write-scope';
import { makeNoticeService, NOTICE_HISTORY_DAYS, type NoticeService } from './services/notice.service';
import { makeAlertRun, type AlertRun } from './services/alert-run.service';
import { makeBirthdayKind } from './services/birthday-alert';
import { makeDncKind, makeDncLiftKind, makeDncFeedJob } from './services/dnc-alert';
import { makeConsentWeekKind } from './services/consent-week-alert';
import { makeSilentKind, makeSilentCheck } from './services/silent-console-alert';
import { makeHealthKind } from './services/health-alert';
import { makeLifegroupKind } from './services/lifegroup-reminder';
import { makeIdCheckService, type IdCheckService } from './services/id-check.service';
import { makeQuadPinService, type QuadPinService } from './services/quad-pin.service';
import { makeConnectionService, type ConnectionService } from './services/connection.service';
import { makeFollowupService, type FollowupService } from './services/followup.service';
import { makeOverviewService, type OverviewService } from './services/overview.service';
import { makeAtRiskService, type AtRiskService } from './services/atrisk.service';
import { makeImportService, groupIdsByName, type ImportService } from './services/import.service';
import { makeDirectImportService, type DirectImportService } from './services/direct-import.service';
import { makeSettingsService, type SettingsService } from './services/settings.service';
import { makeAccountService, type AccountService } from './services/account.service';
import { makeAdminService, type AdminService } from './services/admin.service';
import { makeLeaderActivityService, type LeaderActivityService } from './services/leader-activity.service';
import { makePhoneService, type PhoneService } from './services/phone.service';
import { makeTrendsService, type TrendsService } from './services/trends.service';
import { makeLifegroupStatsService, type LifegroupStatsService } from './services/lifegroup-stats.service';
import { makeConnectionAuditService, type ConnectionAuditService } from './services/connection-audit.service';
import { makeNewYouthService, type NewYouthService } from './services/new-youth.service';
import { makeNewPersonService, type NewPersonService } from './services/new-person.service';
import { makeNewPersonKinds } from './services/new-person-alerts';
import { makeBusService, type BusService } from './services/bus.service';
import { ingestBusConsentForms } from './services/bus-consent';
import { makeSetupService, type SetupService } from './services/setup.service';
import { makeLinkService, LINK_RATE_MAX, LINK_RATE_WINDOW_MS, type LinkService } from './services/link.service';
import { makeSyncService, type SyncService } from './services/sync.service';
import { makeIntakeService, type IntakeService } from './services/link-intake.service';
import { makeAutoRun, type AutoRunService } from './services/auto-run.service';
import { InMemoryLinkIntakeRepository } from './repositories/in-memory/link-intake.repository';
import { SupabaseLinkIntakeRepository } from './repositories/supabase/supabase.link-intake';
import type { ILinkIntakeRepository } from './repositories/interfaces/link-intake.repository';
import { InMemoryNewPersonRepository } from './repositories/in-memory/new-person.repository';
import { SupabaseNewPersonRepository } from './repositories/supabase/supabase.new-person';
import type { INewPersonRepository } from './repositories/interfaces/new-person.repository';
import { makeReconcileService, type ReconcileService } from './services/reconcile.service';
import { InMemoryReconcileRunRepository } from './repositories/in-memory/reconcile-run.repository';
import { SupabaseReconcileRunRepository } from './repositories/supabase/supabase.reconcile-run';
import type { IReconcileRunRepository } from './repositories/interfaces/reconcile-run.repository';
import { makeNightSummaryService, type NightSummaryService } from './services/night-summary.service';
import { InMemoryNightSummaryRepository } from './repositories/in-memory/night-summary.repository';
import { SupabaseNightSummaryRepository } from './repositories/supabase/supabase.night-summary';
import type { INightSummaryRepository } from './repositories/interfaces/night-summary.repository';
import { makeErrorLogService, type ErrorLogService } from './services/error-log.service';
import { RateLimiter } from './utils/rate-limiter';
import { cachedProbe } from './utils/cached-probe';
import { withTimeout } from './utils/timeout';
import { LATEST_MIGRATION } from './core/schema-version';
import { routingFromEnv } from './services/routing/google-routing-provider';
import { brisbaneMonth } from './services/routing/routing-guard';

export interface Repositories {
  users: IUserRepository;
  students: IStudentRepository;
  leaders: ILeaderRepository;
  prayers: IPrayerRepository;
  notices: INoticeRepository;
  connections: IConnectionRepository;
  serviceSessions: IServiceSessionRepository;
  serviceAttendance: IServiceAttendanceRepository;
  lifegroups: ILifegroupRepository;
  lifegroupWeeks: ILifegroupWeekRepository;
  lifegroupAttendance: ILifegroupAttendanceRepository;
  lifegroupLeaderAttendance: ILifegroupLeaderAttendanceRepository;
  imports: IImportRepository;
  settings: ISettingsRepository;
  audit: IAuditRepository;
  connectionAudits: IConnectionAuditRepository;
  bus: IBusRepository;
  link: ILinkRepository;
  errorLog: IErrorLogRepository;
  idChecks: IIdCheckRepository;
  noticePush: INoticePushRepository;
  phones: IRememberedPhoneRepository;
}

export interface Services {
  auth: AuthService;
  student: StudentService;
  leader: LeaderService;
  prayer: PrayerService;
  notice: NoticeService;
  /** ID Checks (spec 2026-10-30): tick-only, notes encrypted at rest; nothing else reads its tables. */
  idCheck: IdCheckService;
  quadPin: QuadPinService;
  connection: ConnectionService;
  followup: FollowupService;
  overview: OverviewService;
  atRisk: AtRiskService;
  trends: TrendsService;
  lifegroupStats: LifegroupStatsService;
  importService: ImportService;
  /** X2: POST /sync/import and /sync/import/status, in front of importService. */
  directImport: DirectImportService;
  settings: SettingsService;
  account: AccountService;
  admin: AdminService;
  /** Login activity > Leaders (GET /admin/leader-activity). */
  leaderActivity: LeaderActivityService;
  /** Login activity: the signed-in phones (GET / DELETE /admin/phones). */
  phone: PhoneService;
  connectionAudit: ConnectionAuditService;
  bus: BusService;
  newYouth: NewYouthService;
  newPeople: NewPersonService; // L5
  link: LinkService;
  sync: SyncService;
  /** T4 (X19): admin Intakes + Consents (GET /link/intake*, POST /link/intake/refresh). */
  intake: IntakeService;
  /** Auto run (spec 2026-12-07): ticked by POST /sync/alerts, Skip = POST /link/auto-run/skip. */
  autoRun: AutoRunService;
  /** T3 admin Error log. `errorLog.record(...)` is the helper to log an error from server code. */
  errorLog: ErrorLogService;
  /** Part 2 reconciliation: runs after each import; POST /sync/reconcile/latest and the admin Who? view. */
  reconcile: ReconcileService;
  /** Friday night check: POST /sync/night-summary (read only, counts only). */
  nightSummary: NightSummaryService;
  /** Leader alerts (birthdays, lifegroup reminders): POST + GET /sync/alerts. */
  alerts: AlertRun;
  /** L8 T24: the church-PC-quiet check on an admin/oversight GET /auth/me. */
  silentCheck: (role: string | undefined) => Promise<void>;
  /** L1 T12 (BK-X1): the write guard every `target` route runs before its handler. */
  writeScope: WriteScope;
  users: IUserRepository;
  setup: SetupService;
  /** Cached (30 s) db + schema probe for GET /health. */
  health: () => Promise<Record<string, unknown>>;
}

export interface Container {
  repos: Repositories;
  services: Services;
}

export async function buildContainer(): Promise<Container> {
  const useSupabase = env.PERSISTENCE === 'supabase';
  const sql = useSupabase ? getSqlClient() : null!;

  // ----- Repositories -----
  const users: IUserRepository = useSupabase
    ? new SupabaseUserRepository(sql)
    : new InMemoryUserRepository();
  const students: IStudentRepository = useSupabase
    ? new SupabaseStudentRepository(sql)
    : new InMemoryStudentRepository();
  const leaders: ILeaderRepository = useSupabase
    ? new SupabaseLeaderRepository(sql)
    : new InMemoryLeaderRepository(async (id) => { // memory has no FK: mirror connections' ON DELETE CASCADE
      for (const c of await connections.findByLeader(id)) await connections.deleteByStudentAndLeader(c.studentId, id);
    });
  const prayers: IPrayerRepository = useSupabase
    ? new SupabasePrayerRepository(sql)
    : new InMemoryPrayerRepository();
  const notices: INoticeRepository = useSupabase
    ? new SupabaseNoticeRepository(sql)
    : new InMemoryNoticeRepository();
  const noticePush: INoticePushRepository = useSupabase
    ? new SupabaseNoticePushRepository(sql)
    : new InMemoryNoticePushRepository();
  const connections: IConnectionRepository = useSupabase
    ? new SupabaseConnectionRepository(sql)
    : new InMemoryConnectionRepository();
  const serviceSessions: IServiceSessionRepository = useSupabase
    ? new SupabaseServiceSessionRepository(sql)
    : new InMemoryServiceSessionRepository();
  const serviceAttendance: IServiceAttendanceRepository = useSupabase
    ? new SupabaseServiceAttendanceRepository(sql)
    : new InMemoryServiceAttendanceRepository(serviceSessions);
  const lifegroups: ILifegroupRepository = useSupabase
    ? new SupabaseLifegroupRepository(sql)
    : new InMemoryLifegroupRepository();
  const lifegroupWeeks: ILifegroupWeekRepository = useSupabase
    ? new SupabaseLifegroupWeekRepository(sql)
    : new InMemoryLifegroupWeekRepository();
  const lifegroupAttendance: ILifegroupAttendanceRepository = useSupabase
    ? new SupabaseLifegroupAttendanceRepository(sql)
    : new InMemoryLifegroupAttendanceRepository();
  const lifegroupLeaderAttendance: ILifegroupLeaderAttendanceRepository = useSupabase
    ? new SupabaseLifegroupLeaderAttendanceRepository(sql)
    : new InMemoryLifegroupLeaderAttendanceRepository();
  const imports: IImportRepository = useSupabase
    ? new SupabaseImportRepository(sql)
    : new InMemoryImportRepository();
  const settings: ISettingsRepository = useSupabase
    ? new SupabaseSettingsRepository(sql)
    : new InMemorySettingsRepository();
  const audit: IAuditRepository = useSupabase
    ? new SupabaseAuditRepository(sql)
    : new InMemoryAuditRepository();
  const connectionAudits: IConnectionAuditRepository = useSupabase
    ? new SupabaseConnectionAuditRepository(sql)
    : new InMemoryConnectionAuditRepository();
  // Memory mode is dev/test only.
  const bus: IBusRepository = useSupabase ? new SupabaseBusRepository(sql) : new InMemoryBusRepository();
  // Elvanto link.
  const link: ILinkRepository = useSupabase ? new SupabaseLinkRepository(sql) : new InMemoryLinkRepository({ studentExists: async (id) => !!(await students.findById(id)) });
  const errorLogRepo: IErrorLogRepository = useSupabase ? new SupabaseErrorLogRepository(sql) : new InMemoryErrorLogRepository();
  const reconcileRuns: IReconcileRunRepository = useSupabase ? new SupabaseReconcileRunRepository(sql) : new InMemoryReconcileRunRepository();
  const intakeRepo: ILinkIntakeRepository = useSupabase ? new SupabaseLinkIntakeRepository(sql) : new InMemoryLinkIntakeRepository();
  const newPeopleRepo: INewPersonRepository = useSupabase ? new SupabaseNewPersonRepository(sql) : new InMemoryNewPersonRepository(); // L5 (0065)
  // Memory has no FK: an entry whose leader is gone reads as archived (Postgres: ON DELETE SET NULL).
  const idChecks: IIdCheckRepository = useSupabase
    ? new SupabaseIdCheckRepository(sql)
    : new InMemoryIdCheckRepository(async (id) => !!(await leaders.findById(id)));
  const quadPins: IQuadPinRepository = useSupabase ? new SupabaseQuadPinRepository(sql) : new InMemoryQuadPinRepository(); // 0076
  const phones: IRememberedPhoneRepository = useSupabase ? new SupabaseRememberedPhoneRepository(sql)
    : new InMemoryRememberedPhoneRepository((ids, alertsToo) => (noticePush as InMemoryNoticePushRepository).phonesGone(ids, alertsToo)); // 0080

  // Home/Trends fan out to several endpoints in parallel that each independently
  // re-fetch the same full tables (e.g. studentRepo.findAll() runs 4x for one Home
  // load). Coalesce concurrent callers of these no-arg reads into a single query —
  // safe because none of them vary by caller; actor-scoping happens in the service
  // layer after the fetch. Supabase-only: in-memory repos (tests) are already
  // instant and don't need it.
  if (useSupabase) {
    dedupeReads(students, 'students', ['findAll', 'findAllWithGraduated']);
    dedupeReads(leaders, 'leaders', ['findActive']);
    dedupeReads(prayers, 'prayers', ['findAll']);
    dedupeReads(connections, 'connections', ['findAll']);
    dedupeReads(serviceSessions, 'serviceSessions', ['findAll']);
    dedupeReads(lifegroups, 'lifegroups', ['findAll']);
    dedupeReads(lifegroupWeeks, 'lifegroupWeeks', ['findAll']);
    dedupeReads(lifegroupAttendance, 'lifegroupAttendance', ['findAll']);
    dedupeReads(lifegroupLeaderAttendance, 'lifegroupLeaderAttendance', ['findAll']);
    dedupeReads(settings, 'settings', ['getSettings']);
    dedupeReads(link, 'link', ['roster', 'services', 'groups', 'flows', 'mirrorState', 'listConsoles']);
  }

  const repos: Repositories = {
    users, students, leaders, prayers, notices, connections,
    serviceSessions, serviceAttendance,
    lifegroups, lifegroupWeeks, lifegroupAttendance, lifegroupLeaderAttendance,
    imports, settings, audit, connectionAudits, bus, link, errorLog: errorLogRepo, idChecks, noticePush, phones,
  };

  // Init all repos
  await Promise.all([
    users.init(), students.init(), leaders.init(), prayers.init(), notices.init(), noticePush.init(), connections.init(),
    serviceSessions.init(), serviceAttendance.init(),
    lifegroups.init(), lifegroupWeeks.init(), lifegroupAttendance.init(), lifegroupLeaderAttendance.init(),
    imports.init(), settings.init(), audit.init(), connectionAudits.init(), bus.init(), idChecks.init(), newPeopleRepo.init(),
  ]);

  // ----- Services -----
  const auth = makeAuthService(users, { settings, pins: quadPins, phones });
  const dnc = makeDnc({ link, intake: intakeRepo, students, settings, // L5 (S7): a matched new person reads waiting until a mark
    newPeople: { waitingStudentIds: async () => new Set(await newPeopleRepo.matchedStudentIds()) } }); // R1/L2: one shared contact-state cache for every student read
  // End of night: newPeople is built below; read at call time (same late binding as afterImport).
  const firstVisitIds = () => newPeople.firstVisitIds();
  const student = makeStudentService(students, settings, connections, prayers, dnc,
    { link, sessions: serviceSessions, serviceAttendance, weeks: lifegroupWeeks, lifegroupAttendance }, firstVisitIds);
  const leader = makeLeaderService(leaders, settings,
    async (uid) => new Set((await idChecks.ticks()).filter((t) => t.userId === uid).map((t) => t.leaderId))); // L1 (IA-78): reads only
  const prayer = makePrayerService(prayers, students, settings, connections);
  const connection = makeConnectionService(connections, students, leaders, settings, dnc);
  const followup = makeFollowupService(
    connections, students, leaders,
    serviceSessions, serviceAttendance,
    lifegroupWeeks, lifegroupAttendance, dnc,
    async () => new Date(`${brisbaneToday(new Date(), (await settings.getSettings()).ministryConfig.structure.timeZone)}T00:00`),
  );
  const overview = makeOverviewService(students, leaders, connections, settings, firstVisitIds);
  const atRisk = makeAtRiskService(students, settings, connections, dnc);
  const trends = makeTrendsService(students, serviceSessions, serviceAttendance, settings);
  const lifegroupStats = makeLifegroupStatsService(students, lifegroups, lifegroupWeeks, lifegroupAttendance, serviceSessions, settings);
  // Bound after `reconcile` is built below; read at call time (same late binding as intake.off).
  let afterImport: (kind: 'service' | 'lifegroup') => Promise<void> = async () => {};
  // T10: every optimizeTours POST adds its shipments to this Brisbane month (0072); bus.service checks the total first.
  const routingUsage = useSupabase ? new SupabaseRoutingUsageRepository(sql) : new InMemoryRoutingUsageRepository();
  const busSvc = makeBusService(bus, students, leaders, settings,
    routingFromEnv(undefined, (n) => routingUsage.add(brisbaneMonth(new Date()), n)), dnc, { link, routingUsage,
    // F4: newYouth is built below; the arrow reads it at call time (same late binding as afterImport).
    newYouth: { sendBusConsent: (actor, input) => newYouth.sendBusConsent(actor, input) } });
  // X2: the importer reads through its own repositories. Joining a shared read (dedupeReads above) begun before the last import saved would
  // give it old rows after its stamp, and it would add the same student twice. Memory mode shares no reads.
  const own = useSupabase ? { ...bindImportRepos(sql), settings: new SupabaseSettingsRepository(sql), link: new SupabaseLinkRepository(sql) }
    : { students, leaders, sessions: serviceSessions, attendance: serviceAttendance, lifegroups, lifegroupWeeks, lifegroupAttendance, lifegroupLeaderAttendance, imports, settings, link };
  const importService = makeImportService(own.students, own.sessions, own.attendance, own.imports, own.settings, own.lifegroups, own.lifegroupWeeks,
    own.lifegroupAttendance, own.leaders, useSupabase ? sql : null,
    (kind) => afterImport(kind),
    async () => groupIdsByName(await own.link.groups()), own.lifegroupLeaderAttendance);
  const settingsSvc = makeSettingsService(settings, audit, users, () => intake.off(), phones);
  const admin = makeAdminService(
    students, leaders, connections,
    serviceSessions, serviceAttendance,
    lifegroups, lifegroupWeeks, lifegroupAttendance,
    imports, audit, connectionAudits, link, { repo: newPeopleRepo, notices }, // L5 IA-115
    lifegroupLeaderAttendance,
  );
  // Always live (owner 2026-10-12: the ELVANTO_FORMS_LIVE gate was removed; test sends are deleted in Elvanto).
  // Local dev and preview deployments send real forms too.
  // auditFeed arrows run at request time, after connectionAudit exists (spec 2026-10-22 §7: feed check on /admin/errors and latest).
  const errorLog = makeErrorLogService({ repo: errorLogRepo, link, settings, auditFeed: () => connectionAudit.checkFeed() });
  const account = makeAccountService(users, settings, notices, { leaders, students, connections }, quadPins,
    async (uid) => { await idChecks.setTicks(uid, (await idChecks.ticks()).filter((t) => t.userId === uid).map((t) => t.leaderId), false); }, phones,
    { subs: noticePush, errorLog });
  const connectionAudit = makeConnectionAuditService(connectionAudits, settings, { link, errorLog,
    consentRows: () => intakeRepo.rows('consent') }); // consent audit B: get() reads a failed read as [] (link.service lets it throw)
  const idCheck = makeIdCheckService({ repo: idChecks, leaders, users, pins: quadPins, connections, students, settings,
    lifegroupLeaderAttendance, lifegroups, lifegroupWeeks, sessions: serviceSessions });
  const quadPin = makeQuadPinService({ pins: quadPins, users, settings });
  const notice = makeNoticeService(notices, settings, undefined, { subs: noticePush, users, leaders, errorLog, phones });
  const alertSends = useSupabase ? new SupabaseAlertSendRepository(sql) : new InMemoryAlertSendRepository();
  const autoRuns = useSupabase ? new SupabaseAutoRunRepository(sql) : new InMemoryAutoRunRepository();
  const alerts = makeAlertRun({ subs: noticePush, users, leaders, settings, claims: alertSends, errorLog }, [makeBirthdayKind({ connections, students, dnc }),
    makeLifegroupKind({ link }), makeConsentWeekKind('consentText'), makeConsentWeekKind('consentRecord'),
    makeDncKind({ link, connections, students, claims: alertSends }), makeDncLiftKind({ link }), makeSilentKind({ link }), makeHealthKind({ link, errorRows: errorLogRepo }),
    ...makeNewPersonKinds({ repo: newPeopleRepo, students, dnc, roster: dnc.roster, link, settings })]); // L5 T9
  // T10: failed or unconfirmed New person sends are kept (encrypted) for the admin to resend.
  const unsent = useSupabase ? new SupabaseUnsentRepository(sql) : new InMemoryUnsentRepository();
  // L5: the new person record; the early route has its own limiter so early posts never eat the Send budget.
  const newPeople = makeNewPersonService({ repo: newPeopleRepo, settings, leaders, connections, students, link, users, dnc, serviceSessions, serviceAttendance, notices, alerts, errorLog,
    limiter: new RateLimiter(60, 3_600_000) });
  if (useSupabase) dedupeReads(newPeople, 'newPeople', ['firstVisitIds']); // Home's /batch asks twice (students, overview)
  const newYouth = makeNewYouthService(settings, { live: true, errorLog, unsent, newPeople });
  const linkSvc = makeLinkService({ link, settings, students, leaders, users, serviceSessions, serviceAttendance,
    limiter: new RateLimiter(LINK_RATE_MAX, LINK_RATE_WINDOW_MS), errorLog, intake: intakeRepo, dnc, connections, newPeople });
  let autoRunState: () => Promise<unknown> = async () => null; // late-bound like afterImport: autoRun needs intake
  const intake = makeIntakeService({ intake: intakeRepo, link, settings, attendance: serviceAttendance, roster: dnc.roster, status: (a, head) => linkSvc.status(a, head), errorLog,
    autoRunState: () => autoRunState() });
  const autoRun = makeAutoRun({ runs: autoRuns, settings, users, subs: noticePush, intake, intakeRepo, link: linkSvc, linkRepo: link, errorLog });
  autoRunState = () => autoRun.state();
  const sync = makeSyncService({ link, settings, students, users, errorLog, intake, intakeRows: () => intakeRepo.rows('intake'), leaders, dnc, audit: connectionAudit, newPeople,
    busConsent: (req) => ingestBusConsentForms({ bus, students, settings }, req),
    // L1 (F-03): lanes append their jobs here in their merges.
    jobs: [{ name: 'notices', run: () => notices.deleteBefore(new Date(Date.now() - NOTICE_HISTORY_DAYS * 86_400_000).toISOString()) },
      makeDncFeedJob({ link, connections, students, users, notices }),
      // L5 (5.9): each idempotent or self-guarded, so each runs on every trigger
      // N4: the PII purges run before the roster-heavy rematch (one 10 s budget)
      { name: 'newp-expire', run: () => newPeople.expireEarly(new Date()) }, { name: 'newp-close', run: () => newPeople.closeUnmatched(new Date()) },
      { name: 'newp-purge', run: () => newPeople.purgeOld(new Date()) }, { name: 'newp-rematch', run: () => newPeople.rematch() }, { name: 'newp-picks', run: () => newPeople.settlePicks() },
      { name: 'newp-nudge', run: () => newPeople.nudgeData(new Date()) },
      // L7 G2-9: last; each job is isolated. A purge leaves one count-only Error log line (review-L7-T8 #3).
      { name: 'busRetention', run: async () => { const n = await busSvc.purgeOldRuns(new Date());
        if (n) await errorLog.record({ category: 'server', code: 'bus-retention', route: 'housekeep:busRetention', count: n }); } }] });
  const reconcile = makeReconcileService({ link, students, lifegroups, lifegroupWeeks, lifegroupAttendance, serviceSessions,
    serviceAttendance, imports, settings, errorLog, errorRows: errorLogRepo, runs: reconcileRuns,
    auditFeed: () => connectionAudit.checkFeed() });
  const nightRepo: INightSummaryRepository = useSupabase ? new SupabaseNightSummaryRepository(sql) : new InMemoryNightSummaryRepository(link, intakeRepo, unsent);
  const nightSummary = makeNightSummaryService({ night: nightRepo, link, intake: intakeRepo, errorRows: errorLogRepo, runs: reconcileRuns, imports, settings });
  // Never throws: the bus step is caught here, rematch/run catch internally and run() is bounded (10 s).
  afterImport = async (kind) => {
    await busSvc.linkGuestsAfterImport().catch(() => undefined);
    if (kind === 'lifegroup') await reconcile.run(); else await reconcile.rematch();
  };
  const directImport = makeDirectImportService({ link, imports, lifegroups, settings, importService, errorLog, afterImport });

  const probeDb = async (): Promise<boolean> => {
    if (!useSupabase) return true;
    try {
      await Promise.race([sql`select 1`, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))]);
      return true;
    } catch { return false; }
  };
  // R-3: `why` says why current is null (no PII): 'timeout', 'empty' (no rows seen), or the SQLSTATE.
  const schemaVersion = async (): Promise<{ v: string | null; why?: string }> => {
    if (!useSupabase) return { v: LATEST_MIGRATION };
    try {
      const q = sql<{ v: string | null }[]>`select max(version) as v from schema_migrations`;
      const [r] = await Promise.race([q, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))]); // 5 s: cold Supavisor connect
      const v = r?.v ?? null;
      return v === null ? { v, why: 'empty' } : { v };
    }
    catch (e) {
      const err = e as { code?: unknown; message?: unknown };
      return { v: null, why: err.message === 'timeout' && err.code === undefined ? 'timeout' : String(err.code ?? 'error') };
    }
  };
  const setup = makeSetupService({ users, auth, settings, env: process.env, probeDb, schemaVersion: async () => (await schemaVersion()).v, flows: () => link.flows() }); // Y2a: New People flow row
  const health = cachedProbe(async (): Promise<Record<string, unknown>> => {
    // consoleSeenAt: the church PC's newest check-in, for the home dashboard's church PC emails; null = no console, left out = could not say
    const [db, sv, seen] = await Promise.all([probeDb(), schemaVersion(), withTimeout(link.lastSeen(), 3_000).catch(() => undefined)]);
    return { db: db ? 'ok' : 'down', schema: { current: sv.v, expected: LATEST_MIGRATION, ...(sv.why ? { why: sv.why } : {}) }, ...(seen !== undefined ? { consoleSeenAt: seen } : {}) };
  }, 30_000, Date.now, (h) => (h['db'] === 'ok' && (h['schema'] as { current: string | null }).current !== null ? 30_000 : 5_000)); // W0-2-04

  const services: Services = {
    auth, student, leader, prayer, notice, idCheck, quadPin, connection, followup, overview, atRisk, trends, lifegroupStats,
    importService, directImport, settings: settingsSvc, account, admin, connectionAudit,
    leaderActivity: makeLeaderActivityService({ users, leaders, students, connections, settings, link, subs: noticePush }),
    phone: makePhoneService({ phones, users, leaders }),
    bus: busSvc,
    newYouth,
    newPeople,
    link: linkSvc,
    sync,
    intake,
    autoRun,
    reconcile,
    nightSummary,
    alerts,
    silentCheck: makeSilentCheck({ link, settings, alerts, errorLog }),
    writeScope: makeWriteScope({ students, leaders, connections, settings }),
    errorLog,
    users,
    setup,
    health,
  };

  return { repos, services };
}
