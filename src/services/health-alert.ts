// Rev 32 (admin handover 3.2): the church PC's health report, pushed to the admins. Modelled on makeSilentKind: ctx.admins only,
// one item per key, claimed once in prompt_sends (kind 'health'). Only the `now` problems push (mail down, Friday run failed,
// no Friday run this week, no good backup for 50 h, an Elvanto list over 12 h old); digest and update failures stay in the Error log. Fixed text only, never a name.
import type { AlertItem, AlertKind } from './alert-run.service';
import type { ILinkRepository } from '../repositories/interfaces/link.repository';
import type { IErrorLogRepository } from '../repositories/interfaces/error-log.repository';
import { consoleHealthFlags, newest, staleLists } from './console-health';

/** Y4: a PC back from half a day off has old lists until it catches up; only a streak this long is told. */
const LISTS_WAIT_MS = 6 * 3600e3;
/** Mail code `other` = the mail server could not be reached: usually a dropout the console clears itself (it retries hourly).
 *  A refused password or sender never clears itself and is told at once. */
const MAIL_UNREACHABLE_WAIT_MS = 6 * 3600e3;
const OPEN = 'Open Admin > Is it working?';

export function makeHealthKind(deps: { link: Pick<ILinkRepository, 'listConsoles'> & Partial<Pick<ILinkRepository, 'mirrorState'>>;
  errorRows: Pick<IErrorLogRepository, 'list'> }): AlertKind {
  return {
    kind: 'health',
    async plan(ctx) {
      // Nobody to tell: no items, so claimOnce never burns a key (a later admin still gets it).
      if (!ctx.admins.length) return { skipped: null, items: [] };
      // ponytail: claims prune after 30 days, so a problem lasting longer pushes again about monthly; fine.
      const con = newest(await deps.link.listConsoles());
      const { codes, keys } = consoleHealthFlags(con, ctx.now);
      const item = (key: string, title: string, body: string): AlertItem =>
        ({ key, leaderId: '', once: true, subs: ctx.admins, payload: { title, body, tag: `health:${key}` } });
      const items: AlertItem[] = [];
      const mail = con?.health?.mail;
      const dropout = mail?.code === 'other' && !!mail.since && ctx.now.getTime() - Date.parse(mail.since) < MAIL_UNREACHABLE_WAIT_MS;
      if (codes['console-mail-failed'] && keys.mail && !dropout) items.push(item(keys.mail, 'Console email is failing', `Alert emails from the church PC are not arriving. ${OPEN}`));
      if (codes['console-friday-failed'] && keys.friday) items.push(item(keys.friday, 'Friday run failed', `This week's Friday run failed. ${OPEN}`));
      if (codes['console-friday-missing'] && keys.fridayMissing) items.push(item(keys.fridayMissing, 'No Friday run this week', `The church PC is on but the Friday run didn't happen. ${OPEN}`));
      if (codes['console-backup-late'] && keys.backup) items.push(keys.backup.startsWith('backup:never')
        ? item(keys.backup, 'No database backup yet', `The last try failed. ${OPEN}`)
        : item(keys.backup, 'Database backups have stopped', `No good backup for over 2 days. ${OPEN}`));
      // Y4: the Error log row's lastSeen is when the streak began (its count stays 1; sweepStale, run on claims, clears it), so one streak is one push.
      if (deps.link.mirrorState && staleLists(await deps.link.mirrorState(), ctx.modules, con, ctx.now).length) {
        const since = (await deps.errorRows.list()).find((r) => r.code === 'console-lists-stale')?.lastSeen;
        if (since && ctx.now.getTime() - Date.parse(since) >= LISTS_WAIT_MS) items.push(item(`lists:${since}`, 'Elvanto lists are out of date', 'Open Is it working?'));
      }
      return { skipped: null, items };
    },
  };
}
