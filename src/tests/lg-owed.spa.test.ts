// 2 Jan 2027: a report only ever counts for the week it is dated (bugs 1, 2, 6), and who still owes one (item 9).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { loadFns } from './helpers/extract-fn';

const FNS = ['_lkAddDays', '_lkWeekStart', '_lkWeeks', '_lkReports', '_lkReportOn', '_lkWeekReports', '_lkWeekReport', '_lkReportDateFor', '_lkGroupAct',
  '_lkReportBtn', '_lkReportHtml', '_lkWeekBodyHtml', '_lkReportUndo', '_lkReportCancel', '_lkAddReport', '_lkMeetsMin', '_lkMetOn', '_lkOnWay', '_lkPaused', '_lkOwed', '_lkHomeLgHtml', '_lkGroupsHtml', '_siteWall', '_siteDay', '_siteHHMM'];
const PRE = `var S = { user: { role: 'leader' } };
  let LINK = {}, Q = [], PUSHED = [], FORMS = [];
  function _tz() { return 'Australia/Brisbane'; }
  function _lkQGet() { return Q; } function _lkQSet(q) { Q = q; } function _lkPush(x) { PUSHED.push(x); } function _lkTakeBack() { return false; } function _lkRefreshView() {}
  function _lkAsk() { return Promise.resolve(true); }
  function getMyLeaderId() { return 'L1'; } function _icJs(v) { return '&quot;' + v + '&quot;'; } function _linkOn() { return true; } function esc(s) { return String(s); } function icS(n) { return '<' + 'i ' + n + '>'; }
  function _lkTime(t) { return 'T(' + t + ')'; } function _lkDay(d) { return d; } function _lkToday() { return _siteDay(Date.now()); }
  function _lkCapOff() { return false; } function _lkFirstLast(n) { return n; } function _lkSay(a) { return a; }
  function _lkStatusText(a) { return a.late ? 'Adding ' + a.late : a.status === 'claimed' ? 'Sending…' : 'Waiting to send'; }
  function _lkStatusTone() { return ''; } function _lkStatusHtml(a) { return _lkStatusText(a); } function _lkLastSeen() { return ''; }
  function _lkLastReportLabel() { return ''; } function lgDisplayName(n) { return n; } function _lkTint() { return ''; } function _lkCat() { return null; } const LK_CATS = [];
  function _lkFormOpen(m, d) { FORMS.push(d); LINK.rf = { date: d }; } function _lkPaintGroups() {} function _lkIamPick() {} function _lkGroup() { return LINK.groups[0]; } function FORMS_() { return FORMS; } function PUSHED_() { return PUSHED; }
  const localStorage = { getItem: () => null };
  function reset(link) { LINK = Object.assign({ gid: 'G1', ldrs: [{ id: 'L1', fullName: 'Sam Sample' }], gres: {}, sentAt: {} }, link); Q = []; PUSHED = []; FORMS = []; }`;
const f = loadFns(FNS, PRE, [...FNS, 'reset', 'S', 'LINK', 'FORMS_', 'PUSHED_', '_lkQGet', '_lkQSet']);
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const G = (x: any = {}) => ({ groupId: 'G1', name: 'Grade 9 Guys', meets: 'Friday 6:30 PM', mine: true, members: [], history: [], lastReport: null, openAction: null, ...x });
const rep = (date: string, x: any = {}) => ({ reportId: 'R' + date, date, attendees: [], guests: 0, editable: true, ...x });
// Brisbane is UTC+10: Fri 1 Jan 2027 19:00 = 09:00Z.
const at = (iso: string) => { vi.useFakeTimers(); vi.setSystemTime(new Date(iso + '+10:00')); };
const wk = (start: string) => ({ start, end: f._lkAddDays(start, 6) });
const JAN = wk('2026-12-28'), NOV = wk('2026-11-23');
const sentJan = { id: 'a1', type: 'submitReport', status: 'sent', date: '2027-01-01', resultAt: 'x' };
const pendJan = { id: 'a1', type: 'submitReport', status: 'pending', date: '2027-01-01' };
const home = (g: any, link: any = {}) => { f.reset({ groups: [g], ...link }); return f._lkHomeLgHtml(); };
afterEach(() => { vi.useRealTimers(); });

describe('bug 1: a report counts only for its own week', () => {
  it('every source: phone queue, last answer, open row, last refusal; no date counts for none', () => {
    at('2027-01-01T19:00:00');
    for (const src of ['queue', 'gres', 'open', 'refused']) {
      const a: any = { ...pendJan, status: src === 'refused' ? 'refused' : 'pending' };
      const g = G(src === 'open' ? { openAction: a } : src === 'refused' ? { lastRefused: a } : {});
      f.reset({ groups: [g], gres: src === 'gres' ? { G1: a } : {} });
      if (src === 'queue') f._lkQSet([{ kind: 'action', id: 'a1', type: 'submitReport', payload: { groupId: 'G1', date: '2027-01-01' } }]);
      expect(f._lkGroupAct(g, JAN), src).toBeTruthy();
      expect(f._lkGroupAct(g, NOV), src).toBeNull();
      const other = text(f._lkWeekBodyHtml(g, NOV));
      expect(other, src).toContain('No report for this week');
      expect(other, src).not.toMatch(/Saved|Sent|Waiting|Cancel|Undo/);
    }
    const old = { id: 'a1', type: 'submitReport', status: 'pending' };
    expect(f._lkGroupAct(G({ openAction: old }), JAN)).toBeNull();
    expect(text(f._lkWeekBodyHtml(G({ openAction: old }), NOV))).not.toMatch(/Waiting|Cancel/);
  });
  it('Cancel and Undo only touch the report for the week on screen', async () => {
    at('2027-01-01T19:00:00');
    f.reset({ groups: [G()], gres: { G1: pendJan }, gwk: 5 });
    await f._lkReportCancel();
    expect(f.PUSHED_()).toHaveLength(0);
    f._lkQSet([{ kind: 'action', id: 'a1', type: 'submitReport', payload: { groupId: 'G1', date: '2027-01-01' } }]);
    f._lkReportUndo();
    expect(f._lkQGet()).toHaveLength(1);
  });
  it('Home: a late report for last week leaves tonight due', () => {
    at('2027-01-08T19:00:00');
    const h = home(G(), { gres: { G1: pendJan } });
    expect(h).toContain('report due');
    expect(text(h)).not.toMatch(/Sent|Waiting/);
  });
});

describe('bug 2: nothing reads Sent or Saved before it is', () => {
  it('group card: waiting while queued, pending or claimed; Saved with the tick once sent', () => {
    at('2027-01-01T19:00:00');
    for (const status of ['pending', 'claimed']) {
      f.reset({ gres: { G1: { ...pendJan, status } }, sentAt: { G1: { at: 0, date: '2027-01-01' } } });
      const h = f._lkWeekBodyHtml(G(), JAN);
      expect(text(h)).toContain('Waiting to send');
      expect(text(h)).not.toMatch(/Sent…|Saved/);
      expect(h).not.toMatch(/<i check>|lk-sentc/);
    }
    f.reset({ gres: { G1: sentJan } });
    const done = f._lkWeekBodyHtml(G(), JAN);
    expect(done).toContain('<i check> Saved');
    expect(done).toContain('lk-sentc');
  });
  it('a week that already has a report still shows the one on its way', () => {
    at('2027-01-01T19:00:00');
    f.reset({ gres: { G1: { ...pendJan, type: 'editReport' } } });
    expect(text(f._lkWeekBodyHtml(G({ lastReport: rep('2027-01-01') }), JAN))).toContain('Waiting to send');
  });
  it('Home: Waiting to send, no tick, until it is saved', () => {
    at('2027-01-01T19:00:00');
    const h = home(G({ openAction: pendJan }));
    expect(text(h)).toContain('Waiting to send');
    expect(h).not.toMatch(/Sent|<i check>| done"|report due/);
    const saved = home(G({ lastReport: rep('2027-01-01', { by: 'Sam Sample' }) }));
    expect(saved).toContain('<i check> Sent by Sam Sample');
  });
});

describe('bug 6: Add report opens on a free date', () => {
  const add = (groups: any[]) => { f.reset({ groups }); f._lkAddReport(JAN.start); return f.FORMS_(); };
  it('skips the reported meeting day: a free day in that week, never in the future', () => {
    at('2027-01-03T12:00:00'); // Sunday
    expect(add([G({ lastReport: rep('2027-01-01') })])).toEqual(['2027-01-03']);
    expect(add([G()])).toEqual(['2027-01-01']);
  });
});

describe('item 9: who owes a report', () => {
  it('from the start time, past midnight, until the next meeting day', () => {
    const owed = (iso: string, g = G()) => { at(iso); f.reset({}); return f._lkOwed(g, Date.now()); };
    expect(owed('2027-01-01T18:29:00')).toBe(false); // meeting day, not started: last week is over
    expect(owed('2027-01-01T18:30:00')).toBe(true);
    expect(owed('2027-01-02T00:01:00')).toBe(true); // past midnight
    expect(owed('2027-01-07T23:59:00')).toBe(true); // Thu, next week
    expect(owed('2027-01-08T00:01:00')).toBe(false); // the next meeting day
    expect(owed('2027-01-02T09:00:00', G({ lastReport: rep('2027-01-01') }))).toBe(false);
    expect(owed('2027-01-02T09:00:00', G({ openAction: pendJan }))).toBe(false);
    expect(owed('2027-01-02T09:00:00', G({ lastReport: rep('2026-12-25') }))).toBe(true);
    expect(owed('2027-01-02T09:00:00', G({ lastRefused: { ...pendJan, status: 'refused' } }))).toBe(true);
    expect(owed('2027-01-02T09:00:00', G({ meets: '' }))).toBe(false);
    expect(owed('2027-01-02T09:00:00', G({ meets: 'Friday' }))).toBe(false);
  });
  it('quiet while lifegroup reminders are paused; a report on its way still shows', () => {
    at('2027-01-02T09:00:00');
    const S = f.S as any, set = (pauseUntil: string) => { S.settings = { ministryConfig: { lifegroupReminders: { pauseUntil } } }; };
    set('2027-01-27'); expect(f._lkOwed(G(), Date.now())).toBe(false); expect(home(G())).toBe(''); expect(home(G({ openAction: pendJan }))).toContain('Waiting to send');
    set('2027-01-01'); expect(f._lkOwed(G(), Date.now())).toBe(true);
    delete S.settings;
  });
  it('Home keeps the row after midnight and opens the report for that date', () => {
    at('2027-01-02T00:30:00');
    const h = home(G());
    expect(h).toContain('report due');
    expect(h).toContain("_lgremOpen('G1',&quot;2027-01-01&quot;)");
    expect(home(G({ lastReport: rep('2027-01-01') }))).toBe('');
  });
  it('bug 8: no meeting time, no Home row', () => {
    at('2027-01-01T19:00:00');
    expect(home(G({ meets: '' }))).toBe('');
    expect(home(G({ meets: 'Friday' }))).toBe('');
  });
  it('the list puts groups that owe first, marked', () => {
    at('2027-01-02T09:00:00');
    f.reset({ groups: [G({ groupId: 'A', name: 'Alpha', lastReport: rep('2027-01-01') }), G({ groupId: 'B', name: 'Bravo' })] });
    const h = f._lkGroupsHtml();
    expect(h.indexOf('Bravo')).toBeLessThan(h.indexOf('Alpha'));
    expect(h.match(/Report due/g)).toHaveLength(1);
  });
});

describe('review, 2 Jan 2027: a report that may have saved', () => {
  const unJan = { ...pendJan, status: 'unclear' };
  it('is not due, offers no second Submit, and opens no blank form', () => {
    at('2027-01-01T19:00:00');
    const g = G({ openAction: unJan });
    f.reset({ groups: [g] });
    expect(f._lkOwed(g, Date.now())).toBe(false);
    const h = f._lkWeekBodyHtml(g, JAN);
    expect(h).not.toContain('Submit report');
    expect(h).toContain('lk-sub');
  });
  it('last week unclear behind this week pending: both weeks find their own row', () => {
    const last = { ...unJan, id: 'a0', date: '2026-12-25' }, g = G({ openAction: pendJan, openMore: [last] });
    f.reset({ groups: [g] });
    expect(f._lkGroupAct(g, JAN).id).toBe('a1');
    expect(f._lkGroupAct(g, wk('2026-12-21')).id).toBe('a0');
  });
});
