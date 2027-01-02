// Error-log rework Part 1 (2026-10-17). The fixed two-line text for every Error log code, computed at READ time from the
// stored code (so a wording change applies to old rows). Line 1 = what happened; line 2 = what to fix and where.
// Never a name or value: placeholders are only {type} (action label), {a_type} (label with a/an), {route}, {n}, {code}.
import { ACTION_TYPES, RECHECK_TYPES } from '../core/link-contract';
import type { ConsoleHealthCode } from './console-health';
import { CONSOLE_HEALTH_CODES } from './console-health';
export { CONSOLE_HEALTH_CODES };
/** C7 (admin handover): codes whose fix is a setup change (a Vercel env setting, or the church PC's health). The SPA draws a grey "Setting fix" tag on them
 *  (index.html EL_SETUP mirrors this list; a test pins both). */
export const SETUP_CODES: readonly string[] = ['LINK_OFF', 'PUSH_OFF', 'SETUP_INCOMPLETE', 'UNSENT_SAVE_FAILED', 'note-unreadable', ...CONSOLE_HEALTH_CODES];

export const ERROR_TIERS = ['now', 'later', 'fyi'] as const;
export type ErrorTier = (typeof ERROR_TIERS)[number];
export const TIER_RANK: Record<ErrorTier, number> = { now: 0, later: 1, fyi: 2 };
/** A line 1 that carries the count is [singular, plural]. */
type Line1 = string | readonly [string, string];
type Entry = readonly [ErrorTier, Line1, string];
export interface ErrorText { tier: ErrorTier; line1: string; line2: string; counted: boolean }

const LABELS: Record<(typeof ACTION_TYPES)[number], string> = {
  checkIn: 'Check-in', checkOut: 'Check-out', firstTimerCheckIn: 'First-timer check-in', submitReport: 'Lifegroup report',
  editReport: 'Report edit', addGroupMember: 'Add to group', removeGroupMember: 'Remove from group', completeStep: 'Flow step',
  removeFromFlowStep: 'Flow step removal', intakeAnswer: 'Intake answer', intakeSave: 'Intake save', intakeText: 'Intake text',
  consentSave: 'Consent save', consentLookup: 'Consent lookup', consentFix: 'Consent fix', consentLink: 'Consent link', recheck: 'Re-check', busConsentCheck: 'Drop home consent check',
  doorSearch: 'Door Elvanto search',
  reassignStep: 'Flow reassign',
  intakeMark: 'Intake mark',
  unclearMark: 'Unclear mark', consentApprove: 'Consent approve', consentChoice: 'Consent choice', phoneEdit: 'Phone edit', rosterRefresh: 'Matching refresh', profileSet: 'Grade or gender', consentClear: 'Consent clear',
};
// Spec 2026-10-22 §6.1: the audit source codes as the screens name them (a stored row never carries display text).
const AUDIT_ROUTE_NAMES: Record<string, string> = { service: 'Youth service', group: 'Lifegroups', team: 'Student team',
  connect: 'Connect forms', decision: 'Decision forms' };
const CONSENT_RAISE = new Set(['consentSave', 'consentFix', 'consentLink', 'consentApprove', 'consentClear']);
const LEADER_TOLD = 'Nothing to do; the leader was told to';
const UNCLEAR_FIX = "Check it in Elvanto, then tap It's in Elvanto or Not in Elvanto: send again in Admin > Elvanto link.";
// L7 (2026-10-21): only where Check again is there: a RECHECK_TYPES row while the newest console lists recheck live.
const RECHECK_FIX = "Tap Check again in Admin > Elvanto link. Or check it in Elvanto, then tap It's in Elvanto or Not in Elvanto: send again there.";
// Y6a: steps only the person who built the setup can do end with this.
const TELL = ' Tell the person who set up the console.';
const CHECK_FORMS = 'Run Check forms in Admin > Youth Setup > Advanced (set once) > Elvanto for this location, then resend from New people not sent.';

export const TEXT: Record<string, Entry> = {
  // 6.1 Server and New person forms
  INTERNAL_ERROR: ['later', 'A screen failed with a server error ({route})', `The details are in the server logs for that time.${TELL}`],
  INTERNAL: ['later', '{a_type} from a phone crashed on the server and was not queued', `The leader was told to do it in Elvanto. The details are in the server logs for that time.${TELL}`],
  SERVICE_UNAVAILABLE: ['fyi', 'The database was busy for a moment', `Nothing to do; phones retry. If it happens most days, the Supabase pooler needs a look.${TELL}`],
  REQUEST_TIMEOUT: ['fyi', 'A screen took over 20 seconds to load ({route})', `Nothing to do if rare. If it repeats, that screen needs speeding up.${TELL}`],
  'login-throttled': ['now', 'Too many login attempts, so that sign-in was paused', 'Normal if someone forgot their password; it clears in 15 minutes. If it keeps coming back, someone may be guessing.'],
  LINK_OFF: ['now', 'The Elvanto link is off: no sync token in Vercel', `Set LINK_SYNC_TOKEN (32+ characters) in Vercel, redeploy, and save it in the console.${TELL}`],
  ROUTING_FAILED: ['later', 'Drop home route planning failed at Google', `Replan the run later. GOOGLE_MAPS_API_KEY or its quota in Google Cloud needs a look.${TELL}`],
  PUSH_FAILED: ['fyi', 'Some phone alerts for a notice failed', 'Nothing to do; the notice is in the app.'],
  ALERTS_NOT_ENDED: ['now', 'A password was changed, but the alerts on its phones may still be on', 'Reset that password again in Accounts.'],
  SILENT_CHECK_FAILED: ['fyi', 'The church PC check on app open failed', 'Nothing to do; the daily check runs anyway.'],
  ALERT_PUSH_FAILED: ['fyi', 'Some birthday or lifegroup alerts to phones failed', 'Nothing to do; alerts about the church PC are tried again, the others are not resent.'],
  PUSH_OFF: ['later', 'Notice alerts are not set up', `Add VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT in Vercel and redeploy.${TELL}`],
  SETUP_INCOMPLETE: ['now', 'Logins are failing: SESSION_SECRET is not set', `Set SESSION_SECRET in Vercel and redeploy.${TELL}`],
  ELVANTO_UNREACHABLE: ['now', 'Elvanto was unreachable, so a new person was not sent', 'Resend from Admin > Is it working? > New people not sent.'],
  ELVANTO_FORM_CHANGED: ['now', 'An Elvanto form changed, so a new person was not sent', CHECK_FORMS],
  STUDENT_FORM_UNCONFIRMED: ['now', "A student form was sent but Elvanto didn't confirm it", "Search Elvanto for the person. Resend from Admin > Is it working? > New people not sent only if they're missing."],
  PARENT_FORM_UNCONFIRMED: ['now', "A parent form was sent but Elvanto didn't confirm it", "Search Elvanto for the parent. Resend from Admin > Is it working? > New people not sent only if they're missing."],
  STUDENT_FORM_FAILED: ['now', 'Elvanto rejected a student form', 'Open Admin > Is it working? > New people not sent. Check the parent in Elvanto, then Retry.'],
  PARENT_FORM_FAILED: ['now', 'Elvanto rejected a parent form', 'Open Admin > Is it working? > New people not sent. Check the parent in Elvanto, then Retry.'],
  BUS_CONSENT_FORM_UNCONFIRMED: ['now', 'A drop home consent form may not have reached Elvanto', 'Check the drop home consent form submissions in Elvanto, then resend or delete it in Admin > Is it working? > New people not sent.'],
  BUS_CONSENT_FORM_FAILED: ['now', 'Elvanto refused a drop home consent form', CHECK_FORMS],
  CONSENT_ADDRESS_UNMATCHED: ['fyi', 'A consent form address was not found on Google', 'Nothing to do; the leader picked the address by hand.'],
  UNSENT_SAVE_FAILED: ['now', 'A failed new-person send could not be saved, so they may be lost', `Re-enter them from the welcome-desk form. FIELD_ENCRYPTION_KEY in Vercel needs checking.${TELL}`],
  NY_REQ_FAILED: ['fyi', 'The new-person double-tap guard was skipped (database blip)', 'Nothing to do; the send went ahead. If it repeats, check Admin > Is it working? > New people not sent for a duplicate.'],
  // Y12: words for seven alerts that had the generic line.
  NEWP_MATCH_FAILED: ['later', 'A new person was not matched to their student record.', 'Open Drop home and link them by hand.'],
  NEWP_PICK_FAILED: ['later', "A new person's leader was not saved.", 'Open Connect and pick the leader again.'],
  NEWP_RECORD_FAILED: ['later', 'A new person was sent, but their card was not made.', 'Do not send them again. Tell their leader.'],
  'auto-run-failed': ['now', 'The Friday auto save and texts did not run.', 'No admin account is active. Turn one on in Accounts, then run it by hand.'],
  'auto-run-error': ['now', 'The Friday auto save and texts did not run.', 'Open Consents and run it by hand.'],
  'intake-purge-open': ['later', ['{n} old form was removed without being done.', '{n} old forms were removed without being done.'], 'Forms older than 8 weeks are removed. Check Elvanto for those families.'],
  'svc6m-failed': ['later', 'Recent youth attendance could not be counted.', 'Held consent forms show no attendance. It is tried again at the next save.'],
  // X2: an attendance file the console sent straight to this app was refused.
  UNKNOWN_CONSOLE: ['later', 'An attendance file came from a console this app does not know', `Restart the console on the church PC, then send the file again.${TELL}`],
  LINK_CONTRACT_MISMATCH: ['later', 'The console and this app are on versions that do not match', `Update the console on the church PC.${TELL}`],
  IMPORT_TOO_LARGE: ['later', 'An attendance file was over 4 MB, so it was refused', 'Export a shorter date range from Elvanto and import that.'],
  IMPORT_UNREADABLE: ['later', 'An attendance file could not be read, so it was refused', 'Export the attendance report from Elvanto again and import that.'],
  IMPORT_WRONG_TYPE: ['later', 'A service file was sent as lifegroups, or the other way round', 'Send each file again as its own kind.'],
  IMPORT_EMPTY: ['later', 'An attendance file had no attendance in it, so it was refused', 'Check the report in Elvanto has ticks, then export and import it again.'],
  IMPORT_HALF_SIZE: ['now', 'An attendance file was under half the size of the last one, so it was refused', 'Clear any filter on the report in Elvanto. If the small file is right, run it by hand.'],
  IMPORT_DAILY_CAP: ['later', 'The console sent over 20 attendance files in a day, so the rest were refused', 'Wait until tomorrow, or import the file on the Import screen.'],
  IMPORT_ID_REUSED: ['later', 'A different attendance file was sent under an old upload number', 'Run that import again from the console.'],
  IMPORT_BUSY: ['fyi', 'Two attendance imports ran at once, so one was refused', 'If the newest attendance is missing, import that file again.'],
  // 6.2 Elvanto link sweeps/results and reconcile
  // D1 (2026-10-24): unclear and lease-lost are live counts per type (setCount), so they carry {n}.
  unclear: ['now', ['{type} sent but Elvanto never confirmed it', '{n} {type} actions sent but Elvanto never confirmed them'], UNCLEAR_FIX],
  'lease-lost': ['now', ['{type}: the console stopped mid-send, result unknown', '{n} {type} actions: the console stopped mid-send, results unknown'], UNCLEAR_FIX],
  // Security review 2026-11-04, D3 + D6 + SY-06. A token may be stolen if nobody can explain the row; rotating it stops the link until the console has the new one.
  'link-new-console': ['later', 'A new console connected to this app', `Expected after a console is set up or moved. If nobody did, LINK_SYNC_TOKEN needs replacing.${TELL}`],
  'push-future-time': ['now', 'A console sent {route} data dated in the future, so it was refused', `Check the console PC's clock. If it is right, LINK_SYNC_TOKEN needs replacing.${TELL}`],
  'push-roster-shrink': ['now', 'A console sent a roster under half the current size, so it was refused', `The app kept its roster. If nobody touched the console, LINK_SYNC_TOKEN needs replacing.${TELL}`],
  'push-flows-shrink': ['now', 'The console sent a flow list under half the current size, so it was refused for a day', 'Clear any filter on the flow steps in Elvanto. If the drop is real, it is taken a day later.'],
  'push-empty-week': ['now', 'The console sent an empty or much shorter week, so the app kept the one it had', 'Clear any filter on the student and parent forms in Elvanto.'],
  'push-dob-held': ['now', 'A roster tried to change over 20 stored birthdays at once, so the changes were held', `Check a few in Elvanto; first fills still applied. If not real, LINK_SYNC_TOKEN needs replacing.${TELL}`],
  'push-dnc-held': ['now', 'A roster tried to lift over 5 Do Not Contact flags at once, so they stayed on', `Check them in Elvanto. If the lifts are not real, LINK_SYNC_TOKEN needs replacing.${TELL}`],
  'sync-bad-token': ['later', 'A request to the console link used a wrong token', 'Expected just after the token changes, or from a console holding an old one. If no console is failing, someone is guessing.'],
  'cron-bad-token': ['later', 'A request to the daily alert catch-up used a wrong secret', 'Expected just after CRON_SECRET changes. If not, someone is guessing.'],
  'too-old': ['later', '{type} expired before the console sent it', 'The leader was told to do it in Elvanto. Check the console on the church PC was running then (Admin > Elvanto link, Details).'],
  'note-unreadable': ['later', 'A queued note could not be decrypted', `FIELD_ENCRYPTION_KEY and FIELD_ENCRYPTION_KEY_PREV in Vercel must match the key it was saved with.${TELL}`],
  'intake-unreadable': ['later', 'A saved intake plan could not be decrypted', `Press Refresh in More > New youth & consent. If it stays, the Vercel encryption keys need checking.${TELL}`],
  'pending-24h': ['now', ['1 {type} action has waited over 24 hours', '{n} {type} actions have waited over 24 hours'], 'Start the console on the church PC. Admin > Elvanto link, under Details, shows when it was last seen.'],
  'claimed-1h': ['now', ['1 save the church PC took but never answered', '{n} saves the church PC took but never answered'], 'Check the console on the church PC is running (Admin > Elvanto link, Details). Check each one in Elvanto before saving it again.'],
  'recon-checkins': ['now', ['1 app check-in is missing from Elvanto attendance', '{n} app check-ins are missing from Elvanto attendance'], 'Tap Who?, then Send again on each row. If it still shows after the next import, tick them in Elvanto.'],
  'recon-unmatched': ['later', ['1 roster student has no student record in YS', '{n} roster students have no student record in YS'], 'Tap Who?; fix the name in Elvanto or match them in Admin > Elvanto link > Matching. New youth clear after the next import.'],
  'recon-lifegroups': ['now', ["1 lifegroup report from the app doesn't match Elvanto", "{n} lifegroup reports from the app don't match Elvanto"], "Tap Who?, then Send again on each row. If it still shows after the next import, fix that report in Elvanto."],
  'recon-lifegroup-noid': ['later', ['1 lifegroup has no Elvanto group id', '{n} lifegroups have no Elvanto group id'], 'Tap Who?; make the console push that group (YS link groups) so its name matches, then re-import groups.'],
  'recon-lifegroup-absent': ['later', ["1 lifegroup's report is not in the Friday file.", "{n} lifegroups' reports are not in the Friday file."], "Check the group's category in Elvanto. The console reads only the categories in Sync settings."],
  'recon-members': ['now', ["1 group member change from the app isn't in Elvanto", "{n} group member changes from the app aren't in Elvanto"], 'Tap Who?, then Send again on each row. If it still shows after the next import, change the group in Elvanto.'],
  'recon-failed': ['later', 'The {route} check failed to run', `The details are in the server logs for that time.${TELL}`],
  // 6.3 Link refusal reasons (code = reason, route = action type)
  locked: ['later', "{type} isn't switched on in the console", 'Turn that type on in Admin > Youth Setup > Modules.'],
  // Incident 18 Oct: 41 refusals were one cause (rooms not read yet, normal before a service's first check-in); counted, so they fold into one line.
  'no-room': ['later', ['1 {type} refused: no room found', '{n} {type}s refused: no room found'],
    "Many at once: rooms not read yet; re-tap later. One: their Demographics match no room."],
  'person-unknown': ['later', '{type} was for someone no longer in Elvanto', 'Nothing to fix if they were archived; the next roster push drops them.'],
  'group-unknown': ['later', '{type} was for a group no longer in Elvanto', 'Nothing to fix if the group was closed; the next groups push drops it.'],
  'form-unknown': ['later', 'A consent fix pointed at the wrong form', "Check that person's newest approved consent form in Elvanto."],
  'console-cannot-read': ['later', "The console couldn't read the Elvanto page for {type}", `Run that action again in the console to see which Elvanto page it could not read.${TELL}`],
  unknown: ['later', 'The console refused {type} for an unknown reason', `The console's log on the PC at that time has the reason.${TELL}`],
  // 2026-10-24: a consentFix refused `unknown` whose detail names a missing profile field (sync.service result(), derived; not a REASON).
  'fix-no-date': ['fyi', ["A consent fix needs a consent date field this Elvanto profile doesn't have", "{n} consent fixes need a consent date field their Elvanto profiles don't have"],
    'Move them to New People in Elvanto (the console does this itself when the consent date field is missing), or add the field.'],
  'fix-no-total': ['fyi', ["A consent fix needs a TOTAL non-consent date field this Elvanto profile doesn't have", "{n} consent fixes need a TOTAL non-consent date field their Elvanto profiles don't have"],
    'Add the TOTAL non-consent date field to the profile in Elvanto; moving them to New People does not help.'],
  'fix-no-field': ['fyi', ["A consent fix needs a field this Elvanto profile doesn't have", "{n} consent fixes need a field their Elvanto profiles don't have"],
    'Move them to New People in Elvanto (the console does this itself when the consent date field is missing), or add the field.'],
  // L7 G2-9 / review-L7-T8: housekeeping, count only.
  'bus-retention': ['fyi', ['Drop home: 1 night older than 3 years was deleted', 'Drop home: {n} nights older than 3 years were deleted'],
    'Nothing to do. Drop home nights and their car logs are kept 3 years.'],
  'housekeep-failed': ['later', 'A clean-up job failed', 'Nothing to do if it clears next time. If it shows every day, tell whoever looks after the app.'],
  'housekeep-skipped': ['later', ['A clean-up job ran out of time and waits for the next sync', '{n} clean-up jobs ran out of time and wait for the next sync'],
    'Nothing to do if it clears next time. If it shows every day, tell whoever looks after the app.'],
  'not-landed': ['now', "{type} didn't save in Elvanto", 'Do it in Elvanto by hand; the leader was told to as well.'],
  'report-exists': ['fyi', 'A report for that date already existed', `${LEADER_TOLD} edit it.`],
  'report-not-found': ['fyi', 'A report edit found the report gone', `${LEADER_TOLD} reload.`],
  'report-changed': ['fyi', 'A report changed in Elvanto before the edit', `${LEADER_TOLD} reload.`],
  'member-left': ['fyi', 'A report ticked someone no longer in the group', `${LEADER_TOLD} reload.`],
  'not-in-group': ['fyi', 'A report ticked someone not in the group', `${LEADER_TOLD} reload.`],
  'multi-service': ['fyi', 'A report edit needed Elvanto (several services)', `${LEADER_TOLD} edit it in Elvanto.`],
  'unkept-notes': ['fyi', 'A report edit would have lost notes', `${LEADER_TOLD} edit it in Elvanto.`],
  'note-too-long': ['fyi', 'A report note was too long for Elvanto', `${LEADER_TOLD} edit it in Elvanto.`],
  'service-not-offered': ['fyi', 'Elvanto had no service for that report date', `${LEADER_TOLD} pick another.`],
  'did-not-meet-conflict': ['fyi', 'A report was ticked and marked "did not meet"', `${LEADER_TOLD} fix it.`],
  'step-moved': ['fyi', 'A flow step changed in Elvanto first', `${LEADER_TOLD} reload and try again.`],
  'assignee-needed': ['fyi', 'A flow step needed someone for the next step', `${LEADER_TOLD} pick who gets it and Complete again.`],
  'ambiguous-first-timer': ['fyi', 'Two new people had the same name', `${LEADER_TOLD} use the kiosk.`],
  'leader-member': ['fyi', 'The app tried to remove a leader from a group', 'Nothing to do; leaders are removed in Elvanto.'],
  'needs-you': ['later', 'An intake step is waiting for you', 'Open More > New youth & consent for that date and finish it.'],
  'plan-changed': ['fyi', 'An intake plan changed before it was saved', 'Nothing to do; the next refresh redoes it.'],
  'saved-before': ['later', 'A save was confirmed before but Elvanto does not show it', 'Check it in Elvanto.'],
  'value-differs': ['later', 'Elvanto already has a different {type}', 'In Admin > Is it working?, open the No grade or gender row and choose.'],
  'chain-not-done': ['fyi', 'An intake step ran before the one before it finished', 'Nothing to do; the chain retries.'],
  'bad-answer': ['fyi', "An intake answer didn't fit the Elvanto field", `Nothing to do if rare. If it repeats, the console's answer mapping needs fixing.${TELL}`],
  // 6.4 Connection Audit (spec 2026-10-22 §7; category audit, setCount). Route = the source code, shown by its screen name.
  'audit-source-failed': ['now', "Connection Audit: {route} didn't update",
    "The audit is using the last copy that worked. Tap Who? for details. If it happens again next Friday, check the console's Friday log."],
  'audit-feed-stale': ['now', "Connection Audit hasn't updated for over a week",
    "On the console PC, check Friday's run finished and the console is up to date (link rev 16 or later)."],
  'audit-rows-skipped': ['later', ['Connection Audit: 1 entry from {route} was left out', 'Connection Audit: {n} entries from {route} were left out'],
    'Tap Who? to see which and why. Fix them in Elvanto; this clears after the next Friday update.'],
  // Rev 32 (admin handover 3.1): the church PC's health report. Live counts (setCount) from sweepStale; fixed text, no data. The first three also push to admins.
  'console-friday-failed': ['now', 'The Friday run failed', 'The console tries again next Friday. Check Admin > Is it working? after the next run.'],
  'console-friday-missing': ['now', 'No Friday run this week', "The church PC is on but the Friday run didn't happen. Check Admin > Is it working? after the next run."],
  'console-mail-failed': ['now', "The console can't send alert emails", 'Alerts show here and in Admin > Is it working? until email works again.'],
  'console-digest-failed': ['later', 'The Tuesday digest failed', "Leaders did not get this week's digest email."],
  'console-update-failed': ['later', "A console update didn't install", 'The console tries the update again by itself.'],
  'console-backup-late': ['now', 'Database backups have stopped', 'No good backup for over 2 days, or none yet. Check the console PC is on, then its Backups settings. See Admin > Is it working?'],
  'console-lists-stale': ['now', 'Elvanto lists are out of date', 'Restart the console on the church PC. Check its Elvanto login if this stays.'],
  'console-forms-short': ['now', 'Elvanto is showing only part of a form list', 'Clear the filter on that form in Elvanto. Admin > Is it working? names the form.'],
};

// 6.5 App (client) rows and the two fallbacks.
export const CLIENT: Record<string, Entry> = {
  NETWORK: ['fyi', 'Phones lost signal while loading', `Nothing to do unless everyone hits it at once; then Vercel may be down.${TELL}`],
  JS: ['later', 'A screen crashed in a browser ({route})', `The app has a bug at that line.${TELL}`],
  HTTP_401: ['fyi', 'A login had expired', 'Nothing to do.'],
  HTTP_403: ['fyi', "Someone tried something their role can't do", `Nothing to do, unless a role should have access.${TELL}`],
  OTHER: ['fyi', 'A phone request was refused ({route})', 'Nothing to do if rare.'],
};
const FALLBACK_SERVER: Entry = ['later', 'An error with no description yet ({code})', `The app has no words for this error yet.${TELL}`];
const FALLBACK_LINK: Entry = ['later', 'The console refused {type} ({code})', `Admin > Elvanto link shows the console's own words.${TELL}`];

const lc = (s: string) => s.toLowerCase().replace('elvanto link action', 'Elvanto link action'); // proper noun mid-sentence
// L2 T20a: an unclear phone edit (the number is gone from YS; the next import brings it if it landed).
const PHONE_UNCLEAR: Entry = ['now', ['1 phone save may not have reached Elvanto', '{n} phone saves may not have reached Elvanto'], UNCLEAR_FIX];
// Rev 37: step-moved on a Clear is the profile's answers, not a flow step.
const CLEAR_MOVED: Entry = ['fyi', 'Consent answers changed in Elvanto before a Clear', 'Nothing to do; the admin was told to tap Refresh.'];
// The console's parent text guard: needs-you on a Complete is not an intake step.
const COMPLETE_HELD: Entry = ['later', 'A parent in Parent Consent was already completed once', 'The text may have gone before, so nothing was sent. Complete the step in Elvanto only if they need it again.'];
const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined); // codes can be untrusted
function label(route: string): string {
  const t = route.startsWith('POST /link/batch ') ? route.slice('POST /link/batch '.length) : route;
  return own(LABELS as Record<string, string>, t) ?? 'Elvanto link action';
}

/** The tier and two lines for one stored row. Pure; never throws. `recheckLive` = the newest console lists recheck live. */
export function textFor(category: string, code: string, route: string, status: number | null, count = 1, recheckLive = false): ErrorText {
  let e: Entry;
  if (category === 'client') {
    if (code.startsWith('JS_')) e = CLIENT.JS!;
    else if (own(CLIENT, code)) e = CLIENT[code]!;
    else if (own(TEXT, code)) e = ['fyi', TEXT[code]![1], TEXT[code]![2]]; // a client copy of a server code: the server row acts
    else e = CLIENT.OTHER!;
  } else e = (category === 'link' && code === 'unclear' && route === 'phoneEdit' ? PHONE_UNCLEAR : category === 'link' && code === 'step-moved' && route === 'consentClear' ? CLEAR_MOVED : category === 'link' && code === 'needs-you' && route === 'completeStep' ? COMPLETE_HELD : own(TEXT, code)) ?? (category === 'link' ? FALLBACK_LINK : FALLBACK_SERVER);
  let tier = e[0];
  if (category === 'link' && code === 'too-old' && route === 'consentLookup') tier = 'fyi';
  if (category === 'link' && tier === 'later' && CONSENT_RAISE.has(route)) tier = 'now';
  const raw = e[1];
  const counted = typeof raw !== 'string';
  const l1 = typeof raw === 'string' ? raw : count === 1 ? raw[0] : raw[1];
  const type = label(route);
  const aType = (/^[AEIOU]/.test(type) ? 'An ' : 'A ') + type;
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (m, k: string, off: number) =>
    k === 'type' ? (off ? (type === 'Elvanto link action' && s.slice(0, off).endsWith('refused ') ? 'an ' : '') + lc(type) : type)
      : k === 'a_type' ? (off ? lc(aType) : aType.replace(/ (\S)/, (_x, c: string) => ' ' + (type === 'Elvanto link action' ? c : c.toLowerCase())))
        : k === 'route' ? (category === 'audit' ? own(AUDIT_ROUTE_NAMES, route) ?? route : route) : k === 'n' ? String(count) : k === 'code' ? code : m);
  const fix = e[2] === UNCLEAR_FIX && recheckLive && (RECHECK_TYPES as readonly string[]).includes(route) ? RECHECK_FIX : e[2];
  return { tier, line1: fill(l1), line2: fill(fix), counted };
}
