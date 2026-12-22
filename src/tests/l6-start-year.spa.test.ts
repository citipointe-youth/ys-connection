// L6 T11 (AD-X1, AD-?1 A, AD-Q9): Start of year (the human jobs) replaces the New Year wizard; Full Reset is doFullReset().
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
function mk(o: { ic?: boolean; js?: boolean; store?: Record<string, string> | 'throw' } = {}) {
  const store = o.store ?? {};
  const ls = store === 'throw'
    ? `{ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }`
    : `{ getItem: (k) => (k in __s ? __s[k] : null), setItem: (k, v) => { __s[k] = String(v); } }`;
  const f = loadFns(['_startYearHtml', '_soyRows', '_soyTicks', '_soyTick'], `var __s = ${JSON.stringify(store === 'throw' ? {} : store)};
    var localStorage = ${ls}; var esc = (s) => String(s); var _siteDay = () => '2026-12-04';
    var _modOn = (k) => (k === 'idChecks' ? ${o.ic ?? true} : true); var _cohortModel = () => '${o.js === false ? 'none' : 'grades-quads'}';
    var _busOn = () => true; var _adminData = null; var renderAdminView = () => {};`, ['_startYearHtml', '_soyTick', '__s']);
  return f;
}

describe('L6 Start of year', () => {
  it('the wizard is gone', () => {
    expect(HTML).not.toMatch(/renderNewYearWizard|wizStep|_wizStepCard|let _wiz /);
  });
  it('all seven rows with the words; 0 of 7 done', () => {
    const h = mk()._startYearHtml();
    expect(h).toContain('Start of year');
    expect(h).toContain('Elvanto moves students up a grade and graduates Year 12s by itself. These are the human jobs.');
    for (const l of ["Check each leader's grades", 'Remove leaders who have left', 'Change the four Junior/Senior passwords', 'ID checks due this term (Intentional Discipleship):']) expect(h).toContain(l);
    expect(h).toContain('onclick="showQuadPasswords()"');
    expect(h).toContain("go('idchecks')");
    expect(h).toContain('Drop home consent resets on 1 January by itself.');
    expect(h).toContain('0 of 7 done');
  });
  it('Y6: PINs and names, unlooked-after leaders and Student leaders come last, with their buttons', () => {
    const f = mk(), rows = f._startYearHtml();
    for (const [id, label, btn, click] of [['qpin', 'Set quad leader PINs and names', 'Open accounts', "switchAdminTab('accounts')"],
      ['qtick', 'Tick leaders nobody looks after', 'Assign leaders', "go('idcheck-grid')"], ['slead', 'Check Student leader accounts', 'Open accounts', "switchAdminTab('accounts')"]]) {
      expect(rows).toMatch(new RegExp(`_soyTick\\('${id}'[^]*?<span>${label}</span></label>\\s*<button class="btn btn-secondary btn-sm" onclick="${click!.replace(/[()]/g, '\\$&')}">${btn}</button>`));
    }
    expect([...rows.matchAll(/_soyTick\('(\w+)'/g)].map((m) => m[1]).slice(-3)).toEqual(['qpin', 'qtick', 'slead']);
    expect(rows).toContain("<p class=\"lk-sub\">Keep last year's lifegroups active in Elvanto until Term 1 ends.</p>");
    for (const off of [mk({ ic: false }), mk({ js: false })]) {
      const h = off._startYearHtml();
      expect(h).not.toContain('Set quad leader PINs'); expect(h).not.toContain('Tick leaders nobody');
      expect(h).toContain('Check Student leader accounts');
    }
  });
  it('L3-8 (C13): the help line, and the phrase Intentional Discipleship appears once on the whole page', () => {
    expect(mk()._startYearHtml()).toContain('Ticks are kept on this phone.');
    expect(HTML.match(/Intentional Discipleship/g)).toHaveLength(1);
    expect(HTML).not.toMatch(/Blue Card/i);
  });
  it('L3-8 (C13): the count is the list rows that are not on track, for the same login; a login with no ticks is a plain 0', () => {
    const { _icDueText } = loadFns(['_icDueText']);
    const rows = [{ status: 'overdue' }, { status: 'never' }, { status: 'dueSoon' }, { status: 'onTrack' }, { status: 'onTrack' }];
    expect(_icDueText({ leaders: rows })).toBe('3');
    expect(_icDueText({ leaders: rows.slice(3) })).toBe('0');
    expect(_icDueText({ leaders: [] })).toBe('0'); // M3: a plain 0, no extra copy
    expect(_icDueText(null)).toBe('0');
  });
  it('L3-8 (C13): Start of year reads through _icGet (no 30 s cached list) and the shared helper', () => {
    const src = extractFn(HTML, 'renderAdminView');
    expect(src).toContain("_icGet('/id-checks').then(");
    expect(src).toContain('_icDueText(d)');
  });
  it('ID Checks off: four rows; Junior/Senior off: no passwords, PIN or tick row', () => {
    expect(mk({ ic: false })._startYearHtml()).toContain('0 of 4 done');
    expect(mk({ js: false })._startYearHtml()).toContain('0 of 4 done');
    expect(mk({ ic: false })._startYearHtml()).not.toContain('ID checks due');
    expect(mk({ js: false })._startYearHtml()).not.toContain('Junior/Senior passwords');
  });
  it('ticking stores ysc.soy.<year> and counts; a throwing localStorage still renders', () => {
    const f = mk();
    f._soyTick('grades', true);
    expect(JSON.parse(f.__s['ysc.soy.2026'])).toEqual(['grades']);
    expect(f._startYearHtml()).toContain('1 of 7 done'); // a tick saved earlier this year still shows
    const t = mk({ store: 'throw' });
    expect(() => t._soyTick('grades', true)).not.toThrow();
    expect(t._startYearHtml()).toContain('0 of 7 done');
  });
  it('doFullReset asks for RESET and posts the wipe guard', () => {
    const d = extractFn(HTML, 'doFullReset') + extractFn(HTML, '_fullResetGo');
    expect(d).toContain("word:'RESET'");
    expect(d).toContain("API.post('/admin/reset', { force: true, confirmWipe: CONFIRM_WIPE_STRING })");
  });
});
