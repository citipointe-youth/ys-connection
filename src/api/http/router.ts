import type { Route } from './types';
import type { Services } from '../../container';
import { makeAuthController } from '../controllers/auth.controller';
import { makeStudentController } from '../controllers/student.controller';
import { makeLeaderController } from '../controllers/leader.controller';
import { makePrayerController } from '../controllers/prayer.controller';
import { makeNoticeController } from '../controllers/notice.controller';
import { makeIdCheckController } from '../controllers/id-check.controller';
import { makeNewYouthController } from '../controllers/new-youth.controller';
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
  const auth = makeAuthController({ auth: services.auth, users: services.users });
  const student = makeStudentController({ student: services.student });
  const leader = makeLeaderController({ leader: services.leader });
  const prayer = makePrayerController({ prayer: services.prayer });
  const notice = makeNoticeController({ notice: services.notice });
  const idCheck = makeIdCheckController({ idCheck: services.idCheck });
  const newYouth = makeNewYouthController({ newYouth: services.newYouth });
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
  const admin = makeAdminController({ admin: services.admin, errorLog: services.errorLog, reconcile: services.reconcile });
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
  const linkCtl = makeLinkController({ link: services.link, intake: services.intake });
  const syncCtl = makeSyncController({ sync: services.sync, reconcile: services.reconcile, nightSummary: services.nightSummary, alerts: services.alerts });

  const routes: Route[] = [
    // ----- Batch (compose several read endpoints into one request; see batch.controller) -----
    { method: 'GET', path: '/batch', auth: true, handler: (r) => batch.get(r) },

    // ----- Setup -----
    { method: 'GET',  path: '/setup/status', auth: false, handler: (r) => setupCtl.status(r) },
    { method: 'POST', path: '/setup/admin',  auth: false, handler: (r) => setupCtl.createAdmin(r) },
    { method: 'POST', path: '/bus/google-check', auth: true, handler: (r) => setupCtl.googleCheck(r) },

    // ----- Auth -----
    { method: 'POST', path: '/auth/login',  auth: false, handler: (r) => auth.login(r) },
    { method: 'GET',  path: '/auth/me',     auth: true,  allowMustChangePassword: true, handler: (r) => auth.me(r) },
    { method: 'POST', path: '/auth/logout', auth: true,  allowMustChangePassword: true, handler: (r) => auth.logout(r) },

    // ----- Overview -----
    { method: 'GET', path: '/overview', auth: true, handler: (r) => overview.stats(r) },

    // ----- Settings -----
    { method: 'GET',   path: '/settings', auth: false, handler: (r) => settings.get(r) },
    { method: 'PATCH', path: '/settings', auth: true,  handler: (r) => settings.update(r) },
    { method: 'POST',  path: '/settings/elvanto-check', auth: true, handler: (r) => settings.elvantoCheck(r) },

    // ----- New youth forms (submits Citipointe's public Elvanto connect forms) -----
    { method: 'POST', path: '/intake/new-youth', auth: true, handler: (r) => newYouth.send(r) },

    // ----- Manifest (dynamic — public/manifest.json was removed so this wins) -----
    { method: 'GET', path: '/manifest.json', auth: false, handler: (r) => manifest.get(r) },

    // ----- Students -----
    { method: 'GET',    path: '/students',                    auth: true, handler: (r) => student.list(r) },
    { method: 'POST',   path: '/students',                    auth: true, handler: (r) => student.create(r) },
    { method: 'GET',    path: '/students/graduated',          auth: true, handler: (r) => student.graduated(r) }, // r25, before /:id
    { method: 'GET',    path: '/students/off-roster',         auth: true, handler: (r) => student.offRoster(r) }, // before /:id
    { method: 'POST',   path: '/students/off-roster/graduate', auth: true, handler: (r) => student.graduateOffRoster(r) },
    { method: 'GET',    path: '/students/:id',                auth: true, handler: (r) => student.get(r) },
    { method: 'POST',   path: '/students/:id/ungraduate',     auth: true, handler: (r) => student.ungraduate(r) },
    { method: 'PATCH',  path: '/students/:id',                auth: true, handler: (r) => student.update(r) },
    { method: 'DELETE', path: '/students/:id',                auth: true, handler: (r) => student.remove(r) },

    // ----- Leaders -----
    { method: 'GET',    path: '/leaders',     auth: true, handler: (r) => leader.list(r) },
    { method: 'POST',   path: '/leaders',     auth: true, handler: (r) => leader.create(r) },
    { method: 'GET',    path: '/leaders/:id', auth: true, handler: (r) => leader.get(r) },
    { method: 'PATCH',  path: '/leaders/:id', auth: true, handler: (r) => leader.update(r) },
    { method: 'DELETE', path: '/leaders/:id', auth: true, handler: (r) => leader.remove(r) },
    { method: 'PATCH',  path: '/leaders/:id/sms-template', auth: true, handler: (r) => leader.updateSmsTemplate(r) },
    { method: 'PATCH',  path: '/leaders/:id/grades',       auth: true, handler: (r) => leader.updateGrades(r) },
    { method: 'PATCH',  path: '/leaders/:id/view-grades',  auth: true, handler: (r) => leader.setViewGrades(r) },

    // ----- Prayers -----
    { method: 'GET',    path: '/prayers',              auth: true, handler: (r) => prayer.list(r) },
    { method: 'POST',   path: '/prayers',              auth: true, handler: (r) => prayer.create(r) },
    { method: 'GET',    path: '/prayers/export',       auth: true, handler: (r) => prayer.exportCsv(r) },
    { method: 'POST',   path: '/prayers/import',       auth: true, handler: (r) => prayer.importCsv(r) },
    { method: 'PATCH',  path: '/prayers/:id',          auth: true, handler: (r) => prayer.update(r) },
    { method: 'PATCH',  path: '/prayers/:id/status',   auth: true, handler: (r) => prayer.setStatus(r) },
    { method: 'DELETE', path: '/prayers/:id',          auth: true, handler: (r) => prayer.remove(r) },
    // ----- Notices -----
    { method: 'GET',    path: '/notices',              auth: true, handler: (r) => notice.list(r) },
    { method: 'POST',   path: '/notices',              auth: true, handler: (r) => notice.send(r) },
    { method: 'GET',    path: '/notices/push',         auth: true, handler: (r) => notice.pushConfig(r) },
    { method: 'POST',   path: '/notices/push',         auth: true, handler: (r) => notice.subscribe(r) },
    { method: 'POST',   path: '/notices/push/off',     auth: true, handler: (r) => notice.unsubscribe(r) },
    { method: 'DELETE', path: '/notices/:id',          auth: true, handler: (r) => notice.remove(r) },

    // ----- ID Checks (spec 2026-10-30 §7.5; tick-only, network-only in sw.js) -----
    // archived/delete and archived/attach are fixed paths, registered before any :id route.
    { method: 'GET',    path: '/id-checks',                  auth: true, handler: (r) => idCheck.list(r) },
    { method: 'GET',    path: '/id-checks/access',           auth: true, handler: (r) => idCheck.grid(r) },
    { method: 'PUT',    path: '/id-checks/access',           auth: true, handler: (r) => idCheck.setAccess(r) },
    { method: 'GET',    path: '/id-checks/archived',         auth: true, handler: (r) => idCheck.archived(r) },
    { method: 'POST',   path: '/id-checks/archived/delete',  auth: true, handler: (r) => idCheck.archivedDelete(r) },
    { method: 'POST',   path: '/id-checks/archived/attach',  auth: true, handler: (r) => idCheck.archivedAttach(r) },
    { method: 'GET',    path: '/id-checks/leaders/:id',      auth: true, handler: (r) => idCheck.leader(r) },
    { method: 'PUT',    path: '/id-checks/entries/:id',      auth: true, handler: (r) => idCheck.upsert(r) },
    { method: 'DELETE', path: '/id-checks/entries/:id',      auth: true, handler: (r) => idCheck.remove(r) },

    // ----- Connections -----
    { method: 'GET',    path: '/connections',                          auth: true, handler: (r) => connection.listAll(r) },
    { method: 'POST',   path: '/connections',                          auth: true, handler: (r) => connection.assign(r) },
    { method: 'GET',    path: '/connections/export',                   auth: true, handler: (r) => connection.exportCsv(r) },
    { method: 'GET',  path: '/connections/allocations/export', auth: true, handler: (r) => connection.exportAllocations(r) },
    { method: 'POST', path: '/connections/allocations/import', auth: true, handler: (r) => connection.importAllocations(r) },
    { method: 'GET',    path: '/connections/student/:studentId',       auth: true, handler: (r) => connection.listByStudent(r) },
    { method: 'GET',    path: '/connections/leader/:leaderId',         auth: true, handler: (r) => connection.listByLeader(r) },
    { method: 'GET',    path: '/connections/leader/:leaderId/summary', auth: true, handler: (r) => connection.leaderSummary(r) },
    { method: 'GET',    path: '/connections/leader/:leaderId/followup', auth: true, handler: (r) => followup.leaderFollowup(r) },
    { method: 'DELETE', path: '/connections/:studentId/:leaderId',     auth: true, handler: (r) => connection.unassign(r) },

    // ----- At-Risk -----
    { method: 'GET',  path: '/at-risk',           auth: true, handler: (r) => atRisk.list(r) },

    // ----- Trends -----
    { method: 'GET', path: '/trends', auth: true, handler: (r) => trends.get(r) },
    { method: 'GET', path: '/lifegroups/stats', auth: true, handler: (r) => lifegroupStats.get(r) },

    // ----- Import -----
    { method: 'POST',   path: '/import/csv',          auth: true, handler: (r) => importCtrl.importCsv(r) },
    { method: 'POST',   path: '/import/group-csv',    auth: true, handler: (r) => importCtrl.importGroupCsv(r) },
    { method: 'GET',    path: '/import/history',      auth: true, handler: (r) => importCtrl.history(r) },
    { method: 'DELETE', path: '/import/history',      auth: true, handler: (r) => importCtrl.clearHistory(r) },
    { method: 'DELETE', path: '/import/history/:id',  auth: true, handler: (r) => importCtrl.deleteImport(r) },

    // ----- Admin -----
    { method: 'POST', path: '/admin/reset',         auth: true, handler: (r) => admin.reset(r) },
    { method: 'POST', path: '/admin/clear-service-group', auth: true, handler: (r) => admin.clearServiceGroupData(r) },
    // T3 Error log: admin only, except POST /admin/errors/client (any login's SPA reports its own crashes; rate-limited).
    { method: 'GET',    path: '/admin/errors',        auth: true, handler: (r) => admin.errors(r) },
    { method: 'DELETE', path: '/admin/errors',        auth: true, handler: (r) => admin.deleteErrors(r) },
    { method: 'POST',   path: '/admin/errors/client', auth: true, handler: (r) => admin.reportError(r) },
    { method: 'GET',    path: '/admin/reconcile/latest', auth: true, handler: (r) => admin.reconcileLatest(r) }, // Part 2 Who?
    { method: 'POST',   path: '/admin/reconcile/resend', auth: true, handler: (r) => admin.reconcileResend(r) }, // r21 L6b (T9) Send again
    { method: 'PATCH',  path: '/admin/errors/:id',    auth: true, handler: (r) => admin.setErrorFlags(r) },
    { method: 'DELETE', path: '/admin/errors/:id',    auth: true, handler: (r) => admin.deleteError(r) },
    // T10 Unsent new people: admin only (admin:manage in the service).
    { method: 'GET',    path: '/admin/unsent',           auth: true, handler: (r) => newYouth.unsentList(r) },
    { method: 'POST',   path: '/admin/unsent/:id/retry', auth: true, handler: (r) => newYouth.unsentRetry(r) },
    { method: 'DELETE', path: '/admin/unsent/:id',       auth: true, handler: (r) => newYouth.unsentDelete(r) },

    // ----- Account management -----
    { method: 'GET',    path: '/accounts/users',               auth: true, handler: (r) => account.list(r) },
    { method: 'POST',   path: '/accounts/users',               auth: true, handler: (r) => account.create(r) },
    { method: 'PATCH',  path: '/accounts/users/:id',           auth: true, handler: (r) => account.update(r) },
    { method: 'POST',   path: '/accounts/users/password',      auth: true, handler: (r) => account.setPassword(r) },
    { method: 'POST',   path: '/accounts/me/password',         auth: true, allowMustChangePassword: true, handler: (r) => account.changeOwnPassword(r) },
    { method: 'PATCH',  path: '/accounts/users/:id/status',    auth: true, handler: (r) => account.toggleStatus(r) },
    { method: 'DELETE', path: '/accounts/users/:id',           auth: true, handler: (r) => account.remove(r) },
    { method: 'POST',   path: '/accounts/users/:id/preview',   auth: true, handler: (r) => account.preview(r) },
    { method: 'POST',   path: '/accounts/cohort-layout/preview', auth: true, handler: (r) => account.planCohortLayout(r) },
    { method: 'POST',   path: '/accounts/cohort-layout/apply',   auth: true, handler: (r) => account.applyCohortLayout(r) },

    // ----- Connection Audits -----
    // NOTE: static /audits/* sub-paths (export-all) MUST be registered before
    // the /audits/:year param routes below — Express matches routes in
    // registration order, and :year would otherwise swallow them.
    { method: 'GET',    path: '/audits',       auth: true, handler: (r) => connectionAudit.list(r) },
    { method: 'GET',    path: '/audits/export-all', auth: true, handler: (r) => connectionAudit.exportAll(r) },
    { method: 'POST',   path: '/audits/import-all', auth: true, handler: (r) => connectionAudit.importAll(r) },
    { method: 'POST',   path: '/audits/sources/:source', auth: true, handler: (r) => connectionAudit.uploadSource(r) },
    { method: 'GET',    path: '/audits/:year', auth: true, handler: (r) => connectionAudit.get(r) },
    { method: 'DELETE', path: '/audits/:year', auth: true, handler: (r) => connectionAudit.remove(r) },

    // ----- Bus Ministry -----
    { method: 'GET',    path: '/bus/run',                  auth: true, handler: (r) => busCtl.run(r) },
    { method: 'GET',    path: '/bus/run/cars',             auth: true, handler: (r) => busCtl.cars(r) },
    { method: 'GET',    path: '/bus/run/version',          auth: true, handler: (r) => busCtl.version(r) },
    { method: 'PATCH',  path: '/bus/run/pool',             auth: true, handler: (r) => busCtl.setPool(r) },
    { method: 'POST',   path: '/bus/run/own-car',          auth: true, handler: (r) => busCtl.saveOwnCar(r) },
    { method: 'DELETE', path: '/bus/run/own-car',          auth: true, handler: (r) => busCtl.removeOwnCar(r) },
    { method: 'POST',   path: '/bus/run/my-car/stops',     auth: true, handler: (r) => busCtl.saveMyCarStops(r) },
    { method: 'POST',   path: '/bus/run/my-car/optimise',  auth: true, handler: (r) => busCtl.optimiseMyCar(r) },
    { method: 'DELETE', path: '/bus/past-riders',          auth: true, handler: (r) => busCtl.deletePastRider(r) },
    { method: 'PATCH',  path: '/bus/run/vehicles/:id',     auth: true, handler: (r) => busCtl.updateRunVehicle(r) },
    { method: 'GET',    path: '/bus/search',               auth: true, handler: (r) => busCtl.search(r) },
    { method: 'GET',    path: '/bus/my-car',               auth: true, handler: (r) => busCtl.myCar(r) },
    { method: 'POST',   path: '/bus/riders',               auth: true, handler: (r) => busCtl.addRider(r) },
    { method: 'PATCH',  path: '/bus/riders/:id',           auth: true, handler: (r) => busCtl.updateRider(r) },
    { method: 'GET',    path: '/bus/riders/:id/addresses', auth: true, handler: (r) => busCtl.riderAddresses(r) },
    { method: 'DELETE', path: '/bus/riders/:id/addresses/:addressId', auth: true, handler: (r) => busCtl.deleteRiderAddress(r) },
    { method: 'GET',    path: '/bus/addresses',            auth: true, handler: (r) => busCtl.personAddresses(r) },
    { method: 'DELETE', path: '/bus/riders/:id',           auth: true, handler: (r) => busCtl.removeRider(r) },
    { method: 'POST',   path: '/bus/riders/:id/move',      auth: true, handler: (r) => busCtl.moveRider(r) },
    { method: 'POST',   path: '/bus/riders/:id/dropped',   auth: true, handler: (r) => busCtl.setDropped(r) },
    { method: 'GET',    path: '/bus/consent/status',       auth: true, handler: (r) => busCtl.consentStatus(r) },
    { method: 'POST',   path: '/bus/consent/check',        auth: true, handler: (r) => busCtl.consentCheck(r) },
    { method: 'GET',    path: '/bus/consent/forms',        auth: true, handler: (r) => busCtl.consentForms(r) },
    { method: 'GET',    path: '/bus/consent/prefill',      auth: true, handler: (r) => busCtl.consentPrefill(r) },
    { method: 'POST',   path: '/bus/consent-form',         auth: true, handler: (r) => busCtl.consentSubmit(r) },
    { method: 'POST',   path: '/bus/guests',               auth: true, handler: (r) => busCtl.createGuest(r) },
    { method: 'GET',    path: '/bus/guests/pending',       auth: true, handler: (r) => busCtl.pendingGuests(r) },
    { method: 'POST',   path: '/bus/guests/:id/link',      auth: true, handler: (r) => busCtl.linkGuest(r) },
    { method: 'POST',   path: '/bus/guests/:id/dismiss',   auth: true, handler: (r) => busCtl.dismissGuest(r) },
    { method: 'POST',   path: '/bus/vehicles',             auth: true, handler: (r) => busCtl.saveVehicle(r) },
    { method: 'PATCH',  path: '/bus/vehicles/:id',         auth: true, handler: (r) => busCtl.updateVehicle(r) },
    { method: 'PATCH',  path: '/bus/leader-prefs/:leaderId', auth: true, handler: (r) => busCtl.setLeaderPrefs(r) },
    { method: 'PATCH',  path: '/bus/runs/:id/riders/:riderId', auth: true, handler: (r) => busCtl.editPastRider(r) },
    { method: 'GET',    path: '/bus/history',              auth: true, handler: (r) => busCtl.history(r) },
    { method: 'GET',    path: '/bus/places/autocomplete', auth: true, handler: (r) => busCtl.autocomplete(r) },
    { method: 'GET',    path: '/bus/places/details',      auth: true, handler: (r) => busCtl.placeDetails(r) },
    { method: 'POST',   path: '/bus/run/generate',        auth: true, handler: (r) => busCtl.generate(r) },
    { method: 'POST',   path: '/bus/run/undo',            auth: true, handler: (r) => busCtl.undo(r) },
    { method: 'POST',   path: '/bus/run/unassign-all',    auth: true, handler: (r) => busCtl.unassignAll(r) },
    { method: 'GET',    path: '/bus/analysis',            auth: true, handler: (r) => busCtl.analysis(r) },
    { method: 'POST',   path: '/bus/analysis/extra-cars', auth: true, handler: (r) => busCtl.extraCars(r) },
    { method: 'GET',    path: '/bus/history/:runId/map', auth: true, handler: (r) => busCtl.pastRunMap(r) },
    { method: 'GET',    path: '/bus/analysis/map',        auth: true, handler: (r) => busCtl.analysisMap(r) },

    // ----- Elvanto link: leaders + admin (session) -----
    { method: 'GET',    path: '/link/status',             auth: true, handler: (r) => linkCtl.status(r) },
    { method: 'GET',    path: '/link/checkin',            auth: true, handler: (r) => linkCtl.checkin(r) },
    { method: 'GET',    path: '/link/actions',            auth: true, handler: (r) => linkCtl.listActions(r) },
    { method: 'POST',   path: '/link/batch',              auth: true, handler: (r) => linkCtl.batch(r) },
    { method: 'GET',    path: '/link/lifegroups',         auth: true, handler: (r) => linkCtl.lifegroups(r) },
    { method: 'GET',    path: '/link/lifegroups/:groupId/members', auth: true, handler: (r) => linkCtl.groupMembers(r) }, // T5/T6
    { method: 'GET',    path: '/link/youth',              auth: true, handler: (r) => linkCtl.youth(r) }, // T6 picker
    { method: 'GET',    path: '/link/flows',              auth: true, handler: (r) => linkCtl.flows(r) },
    { method: 'POST',   path: '/link/flows/assign',       auth: true, handler: (r) => linkCtl.assignFlow(r) }, // T6
    { method: 'GET',    path: '/link/admin/roster',       auth: true, handler: (r) => linkCtl.roster(r) },
    { method: 'POST',   path: '/link/admin/roster/:personId', auth: true, handler: (r) => linkCtl.setMatch(r) },
    { method: 'POST',   path: '/link/admin/create-students', auth: true, handler: (r) => linkCtl.createStudents(r) },
    { method: 'POST',   path: '/link/admin/unclear/:id', auth: true, handler: (r) => linkCtl.resolveUnclear(r) }, // CY-A1
    { method: 'POST',   path: '/link/admin/unclear/:id/recheck', auth: true, handler: (r) => linkCtl.recheckUnclear(r) }, // L7 (rev 15)
    { method: 'GET',    path: '/link/admin/recheck/:id', auth: true, handler: (r) => linkCtl.recheckState(r) }, // L7
    { method: 'GET',    path: '/link/admin/log',          auth: true, handler: (r) => linkCtl.log(r) },
    // T4 (X19): admin Intakes + Consents, under the existing /link prefix (vercel.json + sw.js already route /link)
    { method: 'GET',    path: '/link/intake',             auth: true, handler: (r) => linkCtl.intakeList(r) },
    { method: 'GET',    path: '/link/hub',                auth: true, handler: (r) => linkCtl.hub(r) }, // CH-X4
    { method: 'GET',    path: '/link/intake/row',         auth: true, handler: (r) => linkCtl.intakeRow(r) },
    { method: 'POST',   path: '/link/intake/refresh',     auth: true, handler: (r) => linkCtl.intakeRefresh(r) },
    // Rev 6 (R2 b/c): poll a consentLookup's answer (under /link: vercel.json + sw.js API_RE already route it)
    { method: 'GET',    path: '/link/consents/lookup',    auth: true, handler: (r) => linkCtl.consentLookup(r) },
    { method: 'GET',    path: '/link/consents/snapshot',  auth: true, handler: (r) => linkCtl.consentSnapshot(r) },
    { method: 'POST',   path: '/link/consents/refresh',   auth: true, handler: (r) => linkCtl.consentSnapshotRefresh(r) },

    // ----- Elvanto link: the console (sync token, no session; checked in the adapter) -----
    { method: 'POST',   path: '/sync/claim',              auth: false, sync: true, handler: (r) => syncCtl.claim(r) },
    { method: 'POST',   path: '/sync/result',             auth: false, sync: true, handler: (r) => syncCtl.result(r) },
    { method: 'POST',   path: '/sync/push/:kind',         auth: false, sync: true, handler: (r) => syncCtl.push(r) },
    { method: 'POST',   path: '/sync/leaders',            auth: false, sync: true, handler: (r) => syncCtl.leaders(r) },
    { method: 'POST',   path: '/sync/reconcile/latest',   auth: false, sync: true, handler: (r) => syncCtl.reconcileLatest(r) }, // Part 2
    { method: 'POST',   path: '/sync/night-summary',      auth: false, sync: true, handler: (r) => syncCtl.nightSummary(r) }, // Friday night check
    { method: 'POST',   path: '/sync/alerts',             auth: false, sync: true, handler: (r) => syncCtl.alerts(r) }, // F4 leader alerts
    { method: 'GET',    path: '/sync/alerts',             auth: false, cron: true, handler: () => syncCtl.alertsCron() }, // F4 cron catch-up
  ];
  services.errorLog.setKnownRoutes(routes.map((r) => `${r.method} ${r.path}`));
  return routes;
}
