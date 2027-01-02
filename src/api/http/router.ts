import type { Route, RouteScope } from './types';
import { applyWriteGuard } from '../../services/write-scope';
import type { Services } from '../../container';
import { makeAuthController } from '../controllers/auth.controller';
import { makeStudentController } from '../controllers/student.controller';
import { makeLeaderController } from '../controllers/leader.controller';
import { makePrayerController } from '../controllers/prayer.controller';
import { makeNoticeController } from '../controllers/notice.controller';
import { makeIdCheckController } from '../controllers/id-check.controller';
import { makeNewYouthController } from '../controllers/new-youth.controller';
import { makeNewPersonController } from '../controllers/new-person.controller';
import { makeConnectionController } from '../controllers/connection.controller';
import { makeFollowupController } from '../controllers/followup.controller';
import { makeOverviewController } from '../controllers/overview.controller';
import { makeAtRiskController } from '../controllers/atrisk.controller';
import { makeImportController } from '../controllers/import.controller';
import { makeSettingsController } from '../controllers/settings.controller';
import { makeManifestController } from '../controllers/manifest.controller';
import { makeAccountController } from '../controllers/account.controller';
import { makeAdminController } from '../controllers/admin.controller';
import { makeTrendsController } from '../controllers/trends.controller';
import { makeLifegroupStatsController } from '../controllers/lifegroup-stats.controller';
import { makeConnectionAuditController } from '../controllers/connection-audit.controller';
import { makeBatchController } from '../controllers/batch.controller';
import { makeBusController } from '../controllers/bus.controller';
import { makeSetupController } from '../controllers/setup.controller';
import { makeLinkController } from '../controllers/link.controller';
import { makeSyncController } from '../controllers/sync.controller';

export function buildRoutes(services: Services): Route[] {
  const auth = makeAuthController({ auth: services.auth, users: services.users, silentCheck: services.silentCheck });
  const student = makeStudentController({ student: services.student });
  const leader = makeLeaderController({ leader: services.leader });
  const prayer = makePrayerController({ prayer: services.prayer });
  const notice = makeNoticeController({ notice: services.notice });
  const idCheck = makeIdCheckController({ idCheck: services.idCheck, quadPin: services.quadPin, auth: services.auth });
  const newYouth = makeNewYouthController({ newYouth: services.newYouth });
  const newPerson = makeNewPersonController({ newPeople: services.newPeople });
  const connection = makeConnectionController({ connection: services.connection });
  const followup = makeFollowupController({ followup: services.followup });
  const overview = makeOverviewController({ overview: services.overview });
  const atRisk = makeAtRiskController({
    atRisk: services.atRisk,
    importService: services.importService,
  });
  const importCtrl = makeImportController({ importService: services.importService });
  const settings = makeSettingsController({ settings: services.settings, setup: services.setup });
  const manifest = makeManifestController({ settings: services.settings });
  const account = makeAccountController({ account: services.account, auth: services.auth });
  const admin = makeAdminController({ admin: services.admin, errorLog: services.errorLog, leaderActivity: services.leaderActivity, phone: services.phone, reconcile: services.reconcile });
  const trends = makeTrendsController({ trends: services.trends });
  const lifegroupStats = makeLifegroupStatsController({ lifegroupStats: services.lifegroupStats });
  const connectionAudit = makeConnectionAuditController({ connectionAudit: services.connectionAudit });
  const batch = makeBatchController({
    overview: services.overview,
    trends: services.trends,
    student: services.student,
    lifegroupStats: services.lifegroupStats,
    connection: services.connection,
    atRisk: services.atRisk,
    settings: services.settings,
    leader: services.leader,
  });
  const busCtl = makeBusController({ bus: services.bus });
  const setupCtl = makeSetupController({ setup: services.setup });
  const linkCtl = makeLinkController({ link: services.link, intake: services.intake, autoRun: services.autoRun });
  const syncCtl = makeSyncController({ sync: services.sync, reconcile: services.reconcile, nightSummary: services.nightSummary, alerts: services.alerts, autoRun: services.autoRun, directImport: services.directImport });

  // L1 T12 (BK-X1): every write route is classed; applyWriteGuard runs the `target` ones and refuses an unclassed one.
  const b = (r: { body: unknown }) => (r.body && typeof r.body === 'object' ? r.body : {}) as Record<string, unknown>;
  const role = (why: string): RouteScope => ({ by: 'role', why });
  const svc = (why: string): RouteScope => ({ by: 'service', why });
  const ruling = (why: string): RouteScope => ({ by: 'ruling', why });
  const leaderParam: RouteScope = { target: (r) => ({ leaders: [r.params['id']] }) };

  const routes: Route[] = [
    // ----- Batch (compose several read endpoints into one request; see batch.controller) -----
    { method: 'GET', path: '/batch', auth: true, handler: (r) => batch.get(r) },

    // ----- Setup -----
    { method: 'GET',  path: '/setup/status', auth: false, handler: (r) => setupCtl.status(r) },
    { method: 'POST', path: '/setup/admin',  auth: false, handler: (r) => setupCtl.createAdmin(r) },
    { method: 'POST', path: '/bus/google-check', auth: true, scope: role('admin:manage'), handler: (r) => setupCtl.googleCheck(r) },

    // ----- Auth -----
    { method: 'POST', path: '/auth/login',  auth: false, handler: (r) => auth.login(r) },
    { method: 'GET',  path: '/auth/me',     auth: true, allowCheckin: true,  allowMustChangePassword: true, handler: (r) => auth.me(r) },
    // 0080: open, because both must work with an ended token. The phone's cookie (or, for logout, the token's signature) is the check.
    { method: 'POST', path: '/auth/renew',  auth: false, allowMustChangePassword: true, handler: (r) => auth.renew(r) },
    { method: 'POST', path: '/auth/logout', auth: false, allowMustChangePassword: true, handler: (r) => auth.logout(r) },

    // ----- Overview -----
    { method: 'GET', path: '/overview', auth: true, handler: (r) => overview.stats(r) },

    // ----- Settings -----
    { method: 'GET',   path: '/settings', auth: false, handler: (r) => settings.get(r) },
    { method: 'PATCH', path: '/settings', auth: true,  scope: role('admin:manage'), handler: (r) => settings.update(r) },
    { method: 'POST',  path: '/settings/elvanto-check', auth: true, scope: role('admin:manage'), handler: (r) => settings.elvantoCheck(r) },

    // ----- New youth forms (submits Citipointe's public Elvanto connect forms) -----
    { method: 'POST', path: '/intake/new-youth', auth: true, allowCheckin: true, scope: ruling('CI-X1: the door, any grade and gender'), handler: (r) => newYouth.send(r) },

    // ----- L5 new people (G1): literal paths before :id. The service holds every record to its quads (5.3-5.8). -----
    { method: 'POST',   path: '/intake/new-people',            auth: true, allowCheckin: true, scope: ruling('CI-X1: the door, any grade and gender'), handler: (r) => newPerson.early(r) },
    { method: 'GET',    path: '/intake/new-people',            auth: true, allowCheckin: true, handler: (r) => newPerson.summary(r) },
    { method: 'GET',    path: '/intake/new-people/stats',      auth: true, handler: (r) => newPerson.stats(r) },
    { method: 'GET',    path: '/intake/new-people/unmatched',  auth: true, handler: (r) => newPerson.unmatched(r) },
    { method: 'GET',    path: '/intake/new-people/:id',        auth: true, handler: (r) => newPerson.card(r) },
    { method: 'DELETE', path: '/intake/new-people/:id',        auth: true, allowCheckin: true, scope: svc('the creating login, while early'), handler: (r) => newPerson.discard(r) },
    { method: 'POST',   path: '/intake/new-people/:id/accept', auth: true, scope: { target: (r) => ({ leaders: [b(r)['leaderId']] }) }, handler: (r) => newPerson.accept(r) },
    { method: 'POST',   path: '/intake/new-people/:id/let-go', auth: true, scope: { target: (r) => ({ leaders: [b(r)['leaderId']] }) }, handler: (r) => newPerson.letGo(r) },
    { method: 'POST',   path: '/intake/new-people/:id/reassign', auth: true, scope: { target: (r) => ({ leaders: [b(r)['leaderId'], b(r)['fromLeaderId']] }) }, handler: (r) => newPerson.reassign(r) },
    { method: 'POST',   path: '/intake/new-people/:id/assign', auth: true, scope: { target: (r) => ({ leaders: [b(r)['leaderId']] }) }, handler: (r) => newPerson.assign(r) },
    { method: 'POST',   path: '/intake/new-people/:id/link',   auth: true, scope: role('link:admin'), handler: (r) => newPerson.link(r) },

    // ----- Manifest (dynamic — public/manifest.json was removed so this wins) -----
    { method: 'GET', path: '/manifest.json', auth: false, handler: (r) => manifest.get(r) },

    // ----- Students -----
    { method: 'GET',    path: '/students',                    auth: true, handler: (r) => student.list(r) },
    { method: 'POST',   path: '/students',                    auth: true, scope: { target: (r) => ({ cohort: { grade: b(r)['grade'], gender: b(r)['gender'] } }) }, handler: (r) => student.create(r) },
    { method: 'GET',    path: '/students/graduated',          auth: true, handler: (r) => student.graduated(r) }, // r25, before /:id
    { method: 'GET',    path: '/students/off-roster',         auth: true, handler: (r) => student.offRoster(r) }, // before /:id
    { method: 'POST',   path: '/students/off-roster/graduate', auth: true, scope: role('admin:manage'), handler: (r) => student.graduateOffRoster(r) },
    { method: 'GET',    path: '/students/:id',                auth: true, handler: (r) => student.get(r) },
    { method: 'POST',   path: '/students/:id/ungraduate',     auth: true, scope: role('admin:manage'), handler: (r) => student.ungraduate(r) },
    { method: 'PATCH',  path: '/students/:id',                auth: true, scope: { target: (r) => ({ students: [r.params['id']] }) }, handler: (r) => student.update(r) },
    { method: 'DELETE', path: '/students/:id',                auth: true, scope: { target: (r) => ({ students: [r.params['id']] }) }, handler: (r) => student.remove(r) },

    // ----- Leaders -----
    { method: 'GET',    path: '/leaders',     auth: true, handler: (r) => leader.list(r) },
    { method: 'POST',   path: '/leaders',     auth: true, scope: svc('leader.create pins grades + gender to the quad'), handler: (r) => leader.create(r) },
    { method: 'GET',    path: '/leaders/:id', auth: true, handler: (r) => leader.get(r) },
    // R1 (IA-96): the service's quad check, so a quad still edits its unassigned leaders (no gender or grades); IA-78 holds (no ticks).
    { method: 'PATCH',  path: '/leaders/:id', auth: true, scope: svc('leader.update: assertLeaderInQuadScope before the clamp; IA-78 no ticks'), handler: (r) => leader.update(r) },
    { method: 'DELETE', path: '/leaders/:id', auth: true, scope: svc('leader.remove: assertLeaderInQuadScope; IA-78 no ticks'), handler: (r) => leader.remove(r) },
    { method: 'PATCH',  path: '/leaders/:id/sms-template', auth: true, scope: leaderParam, handler: (r) => leader.updateSmsTemplate(r) },
    { method: 'PATCH',  path: '/leaders/:id/grades',       auth: true, scope: leaderParam, handler: (r) => leader.updateGrades(r) },
    { method: 'PATCH',  path: '/leaders/:id/view-grades',  auth: true, scope: leaderParam, handler: (r) => leader.setViewGrades(r) },

    // ----- Prayers -----
    { method: 'GET',    path: '/prayers',              auth: true, handler: (r) => prayer.list(r) },
    { method: 'POST',   path: '/prayers',              auth: true, scope: { target: (r) => ({ students: [b(r)['studentId']] }) }, handler: (r) => prayer.create(r) },
    { method: 'GET',    path: '/prayers/export',       auth: true, handler: (r) => prayer.exportCsv(r) },
    { method: 'POST',   path: '/prayers/import',       auth: true, scope: role('prayer:import'), handler: (r) => prayer.importCsv(r) },
    { method: 'PATCH',  path: '/prayers/:id',          auth: true, scope: svc('prayer.loadInScope'), handler: (r) => prayer.update(r) },
    { method: 'PATCH',  path: '/prayers/:id/status',   auth: true, scope: svc('prayer.loadInScope'), handler: (r) => prayer.setStatus(r) },
    { method: 'DELETE', path: '/prayers/:id',          auth: true, scope: svc('prayer.loadInScope'), handler: (r) => prayer.remove(r) },
    // ----- Notices -----
    { method: 'GET',    path: '/notices',              auth: true, handler: (r) => notice.list(r) },
    { method: 'POST',   path: '/notices',              auth: true, scope: svc('notice:write; quad oversight sends to its own quad only'), handler: (r) => notice.send(r) },
    { method: 'GET',    path: '/notices/push',         auth: true, handler: (r) => notice.pushConfig(r) },
    { method: 'POST',   path: '/notices/push',         auth: true, scope: svc('own device, not student-scoped'), handler: (r) => notice.subscribe(r) },
    { method: 'POST',   path: '/notices/push/off',     auth: true, scope: svc('own device, not student-scoped'), handler: (r) => notice.unsubscribe(r) },
    { method: 'DELETE', path: '/notices/:id',          auth: true, scope: svc('notice:write; kind notice only; quad oversight its own quad only'), handler: (r) => notice.remove(r) },

    // ----- ID Checks (spec 2026-10-30 §7.5; tick-only, network-only in sw.js) -----
    // archived/delete and archived/attach are fixed paths, registered before any :id route.
    { method: 'GET',    path: '/id-checks',                  auth: true, handler: (r) => idCheck.list(r) },
    { method: 'GET',    path: '/id-checks/overview',         auth: true, handler: (r) => idCheck.overview(r) },
    { method: 'GET',    path: '/id-checks/gifts',            auth: true, handler: (r) => idCheck.gifts(r) },
    { method: 'GET',    path: '/id-checks/lifegroups',       auth: true, handler: (r) => idCheck.lifegroups(r) },
    { method: 'GET',    path: '/id-checks/access',           auth: true, handler: (r) => idCheck.grid(r) },
    { method: 'PUT',    path: '/id-checks/access',           auth: true, scope: role('idcheck:assign'), handler: (r) => idCheck.setAccess(r) },
    { method: 'GET',    path: '/id-checks/archived',         auth: true, handler: (r) => idCheck.archived(r) },
    { method: 'POST',   path: '/id-checks/archived/delete',  auth: true, scope: role('idcheck:assign'), handler: (r) => idCheck.archivedDelete(r) },
    { method: 'POST',   path: '/id-checks/archived/attach',  auth: true, scope: role('idcheck:assign'), handler: (r) => idCheck.archivedAttach(r) },
    { method: 'GET',    path: '/id-checks/pin',              auth: true, handler: (r) => idCheck.pinStatus(r) },
    { method: 'POST',   path: '/id-checks/pin/open',         auth: true, scope: svc('own shared login, PIN checked (quad-pin.service)'), handler: (r) => idCheck.pinOpen(r) },
    { method: 'PUT',    path: '/id-checks/pin',              auth: true, scope: svc('own shared login, PIN checked (quad-pin.service)'), handler: (r) => idCheck.pinChange(r) },
    { method: 'GET',    path: '/id-checks/leaders/:id',      auth: true, handler: (r) => idCheck.leader(r) },
    { method: 'PUT',    path: '/id-checks/entries/:id',      auth: true, scope: svc('tick-only (seenLeader)'), handler: (r) => idCheck.upsert(r) },
    { method: 'DELETE', path: '/id-checks/entries/:id',      auth: true, scope: svc('tick-only (seenLeader)'), handler: (r) => idCheck.remove(r) },

    // ----- Connections -----
    { method: 'GET',    path: '/connections',                          auth: true, handler: (r) => connection.listAll(r) },
    { method: 'POST',   path: '/connections',                          auth: true, scope: { target: (r) => ({ students: [b(r)['studentId']], leaders: [b(r)['leaderId']] }) }, handler: (r) => connection.assign(r) },
    { method: 'GET',    path: '/connections/export',                   auth: true, handler: (r) => connection.exportCsv(r) },
    { method: 'GET',  path: '/connections/allocations/export', auth: true, handler: (r) => connection.exportAllocations(r) },
    { method: 'POST', path: '/connections/allocations/import', auth: true, scope: role('connection:import'), handler: (r) => connection.importAllocations(r) },
    { method: 'GET',    path: '/connections/student/:studentId',       auth: true, handler: (r) => connection.listByStudent(r) },
    { method: 'GET',    path: '/connections/leader/:leaderId',         auth: true, handler: (r) => connection.listByLeader(r) },
    { method: 'GET',    path: '/connections/leader/:leaderId/summary', auth: true, handler: (r) => connection.leaderSummary(r) },
    { method: 'GET',    path: '/connections/leader/:leaderId/followup', auth: true, handler: (r) => followup.leaderFollowup(r) },
    { method: 'DELETE', path: '/connections/:studentId/:leaderId',     auth: true, scope: { target: (r) => ({ students: [r.params['studentId']], leaders: [r.params['leaderId']] }) }, handler: (r) => connection.unassign(r) },

    // ----- At-Risk -----
    { method: 'GET',  path: '/at-risk',           auth: true, handler: (r) => atRisk.list(r) },

    // ----- Trends -----
    { method: 'GET', path: '/trends', auth: true, handler: (r) => trends.get(r) },
    { method: 'GET', path: '/lifegroups/stats', auth: true, handler: (r) => lifegroupStats.get(r) },

    // ----- Import -----
    { method: 'POST',   path: '/import/csv',          auth: true, scope: role('import:run'), handler: (r) => importCtrl.importCsv(r) },
    { method: 'POST',   path: '/import/group-csv',    auth: true, scope: role('import:run'), handler: (r) => importCtrl.importGroupCsv(r) },
    { method: 'GET',    path: '/import/history',      auth: true, handler: (r) => importCtrl.history(r) },
    { method: 'DELETE', path: '/import/history',      auth: true, scope: role('import:run'), handler: (r) => importCtrl.clearHistory(r) },
    { method: 'DELETE', path: '/import/history/:id',  auth: true, scope: role('import:run'), handler: (r) => importCtrl.deleteImport(r) },

    // ----- Admin -----
    { method: 'POST', path: '/admin/reset',         auth: true, scope: role('admin:manage'), handler: (r) => admin.reset(r) },
    { method: 'POST', path: '/admin/clear-service-group', auth: true, scope: role('admin:manage'), handler: (r) => admin.clearServiceGroupData(r) },
    // T3 Error log: admin only, except POST /admin/errors/client (any login's SPA reports its own crashes; rate-limited).
    { method: 'GET',    path: '/admin/leader-activity', auth: true, scope: role('admin:manage'), handler: (r) => admin.leaderActivity(r) },
    { method: 'GET',    path: '/admin/phones',        auth: true, scope: role('admin:manage'), handler: (r) => admin.phones(r) },
    { method: 'DELETE', path: '/admin/phones/:id',    auth: true, scope: role('admin:manage'), handler: (r) => admin.removePhone(r) },
    { method: 'GET',    path: '/admin/errors',        auth: true, handler: (r) => admin.errors(r) },
    { method: 'DELETE', path: '/admin/errors',        auth: true, scope: role('admin:manage'), handler: (r) => admin.deleteErrors(r) },
    { method: 'POST',   path: '/admin/errors/client', auth: true, scope: ruling('any login reports its own crash; no student'), handler: (r) => admin.reportError(r) },
    { method: 'GET',    path: '/admin/reconcile/latest', auth: true, handler: (r) => admin.reconcileLatest(r) }, // Part 2 Who?
    { method: 'POST',   path: '/admin/reconcile/resend', auth: true, scope: role('admin:manage'), handler: (r) => admin.reconcileResend(r) }, // r21 L6b (T9) Send again
    { method: 'PATCH',  path: '/admin/errors/:id',    auth: true, scope: role('admin:manage'), handler: (r) => admin.setErrorFlags(r) },
    { method: 'DELETE', path: '/admin/errors/:id',    auth: true, scope: role('admin:manage'), handler: (r) => admin.deleteError(r) },
    // T10 Unsent new people: admin only (admin:manage in the service).
    { method: 'GET',    path: '/admin/unsent',           auth: true, handler: (r) => newYouth.unsentList(r) },
    { method: 'POST',   path: '/admin/unsent/:id/retry', auth: true, scope: role('admin:manage'), handler: (r) => newYouth.unsentRetry(r) },
    { method: 'DELETE', path: '/admin/unsent/:id',       auth: true, scope: role('admin:manage'), handler: (r) => newYouth.unsentDelete(r) },

    // ----- Account management -----
    { method: 'GET',    path: '/accounts/users',               auth: true, handler: (r) => account.list(r) },
    { method: 'POST',   path: '/accounts/users',               auth: true, scope: role('admin:manage'), handler: (r) => account.create(r) },
    { method: 'PATCH',  path: '/accounts/users/:id',           auth: true, scope: role('admin:manage'), handler: (r) => account.update(r) },
    { method: 'POST',   path: '/accounts/users/password',      auth: true, scope: svc('AD-?5: oversight resets quad logins (account.mayResetPassword)'), handler: (r) => account.setPassword(r) },
    { method: 'POST',   path: '/accounts/me/password',         auth: true, allowMustChangePassword: true, scope: svc('own account; a quad login only while it must change it'), handler: (r) => account.changeOwnPassword(r) },
    { method: 'PATCH',  path: '/accounts/users/:id/status',    auth: true, scope: role('admin:manage'), handler: (r) => account.toggleStatus(r) },
    { method: 'PUT',    path: '/accounts/users/:id/pin',       auth: true, scope: role('admin:manage'), handler: (r) => idCheck.pinSet(r) },
    { method: 'DELETE', path: '/accounts/users/:id/pin',       auth: true, scope: role('admin:manage'), handler: (r) => idCheck.pinClear(r) },
    { method: 'DELETE', path: '/accounts/users/:id',           auth: true, scope: role('admin:manage'), handler: (r) => account.remove(r) },
    { method: 'POST',   path: '/accounts/users/:id/preview',   auth: true, scope: role('admin:manage'), handler: (r) => account.preview(r) },
    { method: 'POST',   path: '/accounts/cohort-layout/preview', auth: true, scope: role('admin:manage'), handler: (r) => account.planCohortLayout(r) },
    { method: 'POST',   path: '/accounts/cohort-layout/apply',   auth: true, scope: role('admin:manage'), handler: (r) => account.applyCohortLayout(r) },

    // ----- Connection Audits -----
    // NOTE: static /audits/* sub-paths (export-all) MUST be registered before
    // the /audits/:year param routes below — Express matches routes in
    // registration order, and :year would otherwise swallow them.
    { method: 'GET',    path: '/audits',       auth: true, handler: (r) => connectionAudit.list(r) },
    { method: 'GET',    path: '/audits/export-all', auth: true, handler: (r) => connectionAudit.exportAll(r) },
    { method: 'POST',   path: '/audits/import-all', auth: true, scope: role('admin:manage'), handler: (r) => connectionAudit.importAll(r) },
    { method: 'POST',   path: '/audits/sources/:source', auth: true, scope: role('admin:manage'), handler: (r) => connectionAudit.uploadSource(r) },
    { method: 'GET',    path: '/audits/:year', auth: true, handler: (r) => connectionAudit.get(r) },
    { method: 'DELETE', path: '/audits/:year', auth: true, scope: role('import:run'), handler: (r) => connectionAudit.remove(r) },

    // ----- Bus Ministry -----
    { method: 'GET',    path: '/bus/run',                  auth: true, handler: (r) => busCtl.run(r) },
    { method: 'GET',    path: '/bus/run/cars',             auth: true, handler: (r) => busCtl.cars(r) },
    { method: 'GET',    path: '/bus/run/version',          auth: true, handler: (r) => busCtl.version(r) },
    { method: 'PATCH',  path: '/bus/run/pool',             auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.setPool(r) },
    { method: 'POST',   path: '/bus/run/own-car',          auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.saveOwnCar(r) },
    { method: 'DELETE', path: '/bus/run/own-car',          auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.removeOwnCar(r) },
    { method: 'POST',   path: '/bus/run/my-car/stops',     auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.saveMyCarStops(r) },
    { method: 'POST',   path: '/bus/run/my-car/optimise',  auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.optimiseMyCar(r) },
    { method: 'DELETE', path: '/bus/past-riders',          auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.deletePastRider(r) },
    { method: 'PATCH',  path: '/bus/run/vehicles/:id',     auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.updateRunVehicle(r) },
    { method: 'GET',    path: '/bus/search',               auth: true, handler: (r) => busCtl.search(r) },
    { method: 'GET',    path: '/bus/my-car',               auth: true, handler: (r) => busCtl.myCar(r) },
    { method: 'GET',    path: '/bus/my-logs',              auth: true, handler: (r) => busCtl.myLogs(r) },
    { method: 'POST',   path: '/bus/my-car/log',           auth: true, scope: ruling("G2-7: the driver's own car; its riders are of any quad"), handler: (r) => busCtl.saveCarLog(r) },
    { method: 'GET',    path: '/bus/lift',                 auth: true, allowCheckin: true, handler: (r) => busCtl.liftCandidates(r) },
    { method: 'POST',   path: '/bus/lift-log',             auth: true, scope: ruling('LL-2: a leader logs a lift on a past day; narrow write, student ids only, no student data back'), handler: (r) => busCtl.logLift(r) },
    { method: 'POST',   path: '/bus/lift',                 auth: true, allowCheckin: true, scope: ruling('G2-10: the popup goes to the person checking in, any quad; narrow write, no student data back'), handler: (r) => busCtl.lift(r) },
    { method: 'POST',   path: '/bus/riders',               auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.addRider(r) },
    { method: 'PATCH',  path: '/bus/riders/:id',           auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.updateRider(r) },
    { method: 'GET',    path: '/bus/riders/:id/addresses', auth: true, handler: (r) => busCtl.riderAddresses(r) },
    { method: 'DELETE', path: '/bus/riders/:id/addresses/:addressId', auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.deleteRiderAddress(r) },
    { method: 'GET',    path: '/bus/addresses',            auth: true, handler: (r) => busCtl.personAddresses(r) },
    { method: 'DELETE', path: '/bus/riders/:id',           auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.removeRider(r) },
    { method: 'POST',   path: '/bus/riders/:id/move',      auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.moveRider(r) },
    { method: 'POST',   path: '/bus/riders/:id/dropped',   auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.setDropped(r) },
    { method: 'POST',   path: '/bus/riders/:id/elsewhere', auth: true, scope: ruling('G2-7: any Bus login, any car (operator 15 Oct, the setDropped rule)'), handler: (r) => busCtl.setElsewhere(r) },
    { method: 'GET',    path: '/bus/consent/status',       auth: true, handler: (r) => busCtl.consentStatus(r) },
    { method: 'POST',   path: '/bus/consent/check',        auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.consentCheck(r) },
    { method: 'GET',    path: '/bus/consent/forms',        auth: true, handler: (r) => busCtl.consentForms(r) },
    { method: 'GET',    path: '/bus/consent/prefill',      auth: true, handler: (r) => busCtl.consentPrefill(r) },
    { method: 'POST',   path: '/bus/consent-form',         auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.consentSubmit(r) },
    { method: 'POST',   path: '/bus/guests',               auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.createGuest(r) },
    { method: 'GET',    path: '/bus/guests/pending',       auth: true, handler: (r) => busCtl.pendingGuests(r) },
    { method: 'POST',   path: '/bus/guests/:id/link',      auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.linkGuest(r) },
    { method: 'POST',   path: '/bus/guests/:id/dismiss',   auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.dismissGuest(r) },
    { method: 'POST',   path: '/bus/vehicles',             auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.saveVehicle(r) },
    { method: 'PATCH',  path: '/bus/vehicles/:id',         auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.updateVehicle(r) },
    { method: 'PATCH',  path: '/bus/leader-prefs/:leaderId', auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.setLeaderPrefs(r) },
    { method: 'PATCH',  path: '/bus/runs/:id/riders/:riderId', auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.editPastRider(r) },
    { method: 'GET',    path: '/bus/history',              auth: true, handler: (r) => busCtl.history(r) },
    { method: 'GET',    path: '/bus/places/autocomplete', auth: true, allowCheckin: true, handler: (r) => busCtl.autocomplete(r) },
    { method: 'GET',    path: '/bus/places/details',      auth: true, allowCheckin: true, handler: (r) => busCtl.placeDetails(r) },
    { method: 'POST',   path: '/bus/run/generate',        auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.generate(r) },
    { method: 'POST',   path: '/bus/run/undo',            auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.undo(r) },
    { method: 'POST',   path: '/bus/run/unassign-all',    auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.unassignAll(r) },
    { method: 'POST',   path: '/bus/run/fill',           auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.fill(r) },
    { method: 'GET',    path: '/bus/run/suggest',        auth: true, handler: (r) => busCtl.suggest(r) },
    { method: 'GET',    path: '/bus/analysis',            auth: true, handler: (r) => busCtl.analysis(r) },
    { method: 'POST',   path: '/bus/analysis/extra-cars', auth: true, scope: ruling('Bus module rules in bus.service; riders cross quads (G2-7)'), handler: (r) => busCtl.extraCars(r) },
    { method: 'GET',    path: '/bus/history/:runId/map', auth: true, handler: (r) => busCtl.pastRunMap(r) },
    { method: 'GET',    path: '/bus/analysis/map',        auth: true, handler: (r) => busCtl.analysisMap(r) },

    // ----- Elvanto link: leaders + admin (session) -----
    { method: 'GET',    path: '/link/status',             auth: true, allowCheckin: true, handler: (r) => linkCtl.status(r) },
    { method: 'GET',    path: '/link/checkin',            auth: true, allowCheckin: true, handler: (r) => linkCtl.checkin(r) },
    { method: 'GET',    path: '/link/actions',            auth: true, allowCheckin: true, handler: (r) => linkCtl.listActions(r) },
    { method: 'GET',    path: '/link/tonight',            auth: true, scope: svc('admin and oversight; quad oversight by canAccessStudent'), handler: (r) => linkCtl.tonight(r) }, // L6 CI-X3
    { method: 'POST',   path: '/link/batch',              auth: true, allowCheckin: true, scope: svc('per item in link.service (groupVisible, flowRowVisible, leaderInScope)'), handler: (r) => linkCtl.batch(r) },
    { method: 'GET',    path: '/link/lifegroups',         auth: true, handler: (r) => linkCtl.lifegroups(r) },
    { method: 'GET',    path: '/link/lifegroups/:groupId/members', auth: true, handler: (r) => linkCtl.groupMembers(r) }, // T5/T6
    { method: 'GET',    path: '/link/youth',              auth: true, handler: (r) => linkCtl.youth(r) }, // T6 picker
    { method: 'GET',    path: '/link/flows',              auth: true, handler: (r) => linkCtl.flows(r) },
    { method: 'POST',   path: '/link/flows/assign',       auth: true, scope: svc('flowRowVisible + target leader leaderInScope'), handler: (r) => linkCtl.assignFlow(r) }, // T6
    { method: 'POST',   path: '/link/flows/dismiss',      auth: true, scope: svc('admin and oversight; quad oversight by personVisible'), handler: (r) => linkCtl.dismissFlow(r) }, // C11
    { method: 'GET',    path: '/link/admin/roster',       auth: true, handler: (r) => linkCtl.roster(r) },
    { method: 'GET',    path: '/link/admin/leaders-missing', auth: true, scope: role('link:admin'), handler: (r) => linkCtl.leadersMissing(r) }, // L6 AD-X4
    { method: 'POST',   path: '/link/admin/leaders-missing/:personId', auth: true, scope: role('link:admin'), handler: (r) => linkCtl.declineLeader(r) }, // T13 Decline
    { method: 'POST',   path: '/link/admin/roster/refresh', auth: true, scope: role('link:admin'), handler: (r) => linkCtl.refreshRoster(r) }, // rev 36, before :personId
    { method: 'POST',   path: '/link/admin/profile', auth: true, scope: role('link:admin'), handler: (r) => linkCtl.setProfile(r) }, // rev 36
    { method: 'POST',   path: '/link/admin/roster/:personId', auth: true, scope: role('link:admin'), handler: (r) => linkCtl.setMatch(r) },
    { method: 'POST',   path: '/link/admin/create-students', auth: true, scope: role('link:admin'), handler: (r) => linkCtl.createStudents(r) },
    { method: 'POST',   path: '/link/admin/unclear/:id', auth: true, scope: role('link:admin'), handler: (r) => linkCtl.resolveUnclear(r) }, // CY-A1
    { method: 'POST',   path: '/link/admin/unclear/:id/recheck', auth: true, scope: role('link:admin'), handler: (r) => linkCtl.recheckUnclear(r) }, // L7 (rev 15)
    { method: 'GET',    path: '/link/admin/recheck/:id', auth: true, handler: (r) => linkCtl.recheckState(r) }, // L7
    { method: 'GET',    path: '/link/admin/log',          auth: true, handler: (r) => linkCtl.log(r) },
    // T4 (X19): admin Intakes + Consents, under the existing /link prefix (vercel.json + sw.js already route /link)
    { method: 'GET',    path: '/link/intake',             auth: true, handler: (r) => linkCtl.intakeList(r) },
    { method: 'GET',    path: '/link/hub',                auth: true, handler: (r) => linkCtl.hub(r) }, // CH-X4
    { method: 'POST',   path: '/link/auto-run/skip',   auth: true, scope: role('intake:admin'), handler: (r) => linkCtl.autoRunSkip(r) }, // auto run: Skip (the service cancels what is queued)
    { method: 'GET',    path: '/link/hub/pick',           auth: true, handler: (r) => linkCtl.hubPick(r) }, // auto run: the server row picker
    { method: 'GET',    path: '/link/intake/row',         auth: true, handler: (r) => linkCtl.intakeRow(r) },
    { method: 'POST',   path: '/link/intake/refresh',     auth: true, scope: role('intake:admin'), handler: (r) => linkCtl.intakeRefresh(r) },
    // Rev 6 (R2 b/c): poll a consentLookup's answer (under /link: vercel.json + sw.js API_RE already route it)
    { method: 'GET',    path: '/link/consents/lookup',    auth: true, handler: (r) => linkCtl.consentLookup(r) },
    { method: 'GET',    path: '/link/consents/snapshot',  auth: true, handler: (r) => linkCtl.consentSnapshot(r) },
    { method: 'POST',   path: '/link/consents/refresh',   auth: true, scope: role('intake:admin'), handler: (r) => linkCtl.consentSnapshotRefresh(r) },

    // ----- Elvanto link: the console (sync token, no session; checked in the adapter) -----
    { method: 'POST',   path: '/sync/claim',              auth: false, sync: true, handler: (r) => syncCtl.claim(r) },
    { method: 'POST',   path: '/sync/result',             auth: false, sync: true, handler: (r) => syncCtl.result(r) },
    { method: 'POST',   path: '/sync/push/:kind',         auth: false, sync: true, handler: (r) => syncCtl.push(r) },
    { method: 'POST',   path: '/sync/texts',               auth: false, sync: true, handler: (r) => syncCtl.texts(r) }, // rev 32: the dates of the app's own sent parent texts
    { method: 'POST',   path: '/sync/consents',            auth: false, sync: true, handler: (r) => syncCtl.consents(r) }, // rev 34: the contact state shown per linked student (end-of-year audit)
    { method: 'POST',   path: '/sync/leaders',            auth: false, sync: true, handler: (r) => syncCtl.leaders(r) },
    { method: 'POST',   path: '/sync/reconcile/latest',   auth: false, sync: true, handler: (r) => syncCtl.reconcileLatest(r) }, // Part 2
    { method: 'POST',   path: '/sync/night-summary',      auth: false, sync: true, handler: (r) => syncCtl.nightSummary(r) }, // Friday night check
    { method: 'POST',   path: '/sync/import',             auth: false, sync: true, handler: (r) => syncCtl.import(r) }, // X2: an attendance file from the console
    { method: 'POST',   path: '/sync/import/status',      auth: false, sync: true, handler: (r) => syncCtl.importStatus(r) }, // X2: did that upload land
    { method: 'POST',   path: '/sync/alerts',             auth: false, sync: true, handler: (r) => syncCtl.alerts(r) }, // F4 leader alerts
    { method: 'GET',    path: '/sync/alerts',             auth: false, cron: true, handler: () => syncCtl.alertsCron() }, // F4 cron catch-up
  ];
  services.errorLog.setKnownRoutes(routes.map((r) => `${r.method} ${r.path}`));
  return applyWriteGuard(routes, services.writeScope);
}
