// Auto run, task 9: Youth Setup controls (under "New youth & consent"), the last-run lines, and the consentweek sheet's run-state line + Skip.
import { describe, it, expect } from 'vitest';
import { loadIndexHtml, extractFn } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const D = '2026-12-11';
const flush = () => new Promise((r) => setTimeout(r, 0));
const ST = ['esc', '_navRoute', '_setupSet', '_arTimes', '_arSel', '_arLastLine', '_arSetHtml', '_arSheetHtml', '_arSkip', '_arAsk', '_icJs', '_hubBulkAt', '_cwCounts', '_cwLook', '_cwOpen', '_cwSheet'];
const AR_REC = HTML.match(/^const _AR_REC = [^\n]*;/m)![0];
const SRC = AR_REC + '\n' + ST.map((n) => extractFn(HTML, n)).join('\n');

function env(o: { draft?: any; hub?: any; kids?: any[]; post?: any; get?: any } = {}) {
  const calls = { modal: [] as string[], posts: [] as any[], gets: [] as string[], toasts: [] as string[], errs: [] as string[], loads: 0, closed: 0, go: [] as string[] };
  const A: any = { draft: o.draft ?? { autoRun: { save: { at: null, text: false, setAt: null }, record: { at: null, setAt: null } } }, last: undefined };
  const I: any = { nearPurge: 0, hub: o.hub === undefined ? { lists: {}, bulk: {}, autoRun: null } : o.hub };
  const f = new Function('ARGS', `
    const { calls, I, o, A } = ARGS;
    const S = { settings: { ministryConfig: { autoRun: { save: { at: '19:45' } } } } };
    let _setupDraft = A.draft, _arLast; let _adminTab = 'youthsetup';
    const history = { replaceState: () => {} }, location = { search: '', pathname: '/' };
    const _lkDay = (d) => 'DAY ' + d, _siteHHMM = (ms) => '19:41', go = (p) => calls.go.push(p), modal = (h) => calls.modal.push(h), closeModal = () => { calls.closed++; };
    const toast = (m) => calls.toasts.push(m), toastErr = (m) => calls.errs.push(m), _setupRerender = () => {};
    const _ik = () => I, _hubM = () => ({ fams: [{ kids: o.kids || [] }] }), _ikDraw = () => {}, _hubLoad = () => { calls.loads++; };
    const API = { post: (p, b) => { calls.posts.push([p, b]); return o.post instanceof Error ? Promise.reject(o.post) : Promise.resolve(o.post || {}); },
      get: (p) => { calls.gets.push(p); return Promise.resolve(o.get || { autoRun: { save: null, record: null } }); } };
    function _bdayList() {} function _lgremOpen() {} async function _hubBulkOpen() {}
    ${SRC}
    return { ${ST.join(', ')}, draft: () => _setupDraft, last: () => _arLast };`)({ calls, I, o, A });
  return { ...f, calls, I };
}
const SAVE_ON = { save: { at: '19:45', text: false, setAt: null }, record: { at: null, setAt: null } };

describe('auto-run spa: settings controls', () => {
  it('absent unless New youth & consent is on', () => {
    const e = env();
    expect(e._arSetHtml({ intakeAdmin: 'off' }, { autoRun: SAVE_ON })).toBe('');
    expect(e._arSetHtml({ intakeAdmin: 'on' }, {})).toContain('Auto-save to Elvanto');
  });
  it('Off renders 96 times plus Off; the text box is disabled while Off and live otherwise', () => {
    const e = env();
    const off = e._arSetHtml({ intakeAdmin: 'on' }, { autoRun: { save: { at: null, text: false }, record: { at: null } } });
    expect(off).toContain('Also text the parents');
    expect(off).toMatch(/id="ar-text"[^>]*disabled/);
    expect((off.match(/<option value="\d\d:\d\d"/g) || []).length).toBe(192); // two selects of 96
    expect(off).toContain('<option value="" selected>Off</option>');
    const on = e._arSetHtml({ intakeAdmin: 'on' }, { autoRun: { save: { at: '19:45', text: true }, record: { at: null } } });
    expect(on).not.toMatch(/id="ar-text"[^>]*disabled/);
    expect(on).toMatch(/id="ar-text"[^>]*checked/);
    expect(on).toContain('<option value="19:45" selected>19:45</option>');
  });
  it('Auto-record offers 07:30 first while Off; Auto-save does not', () => {
    const e = env();
    const h = e._arSetHtml({ intakeAdmin: 'on' }, { autoRun: { save: { at: null, text: false }, record: { at: null } } });
    const rec = h.slice(h.indexOf('Auto-record consent'));
    expect(rec.indexOf('value="07:30"')).toBeLessThan(rec.indexOf('value="00:00"'));
    const sav = h.slice(h.indexOf('Auto-save to Elvanto'), h.indexOf('Auto-record consent'));
    expect(sav.indexOf('value="00:00"')).toBeLessThan(sav.indexOf('value="07:30"'));
    const set = rec.match(/onchange="([^"]*)"/)![1];
    expect(set).toContain("_setupSet('autoRun.record.at'");
  });
  it('the select writes the Youth Setup draft: a time, then null for Off', () => {
    const e = env();
    e._setupSet('autoRun.save.at', '19:45');
    expect(e.draft().autoRun.save.at).toBe('19:45');
    e._setupSet('autoRun.save.at', null);
    expect(e.draft().autoRun.save.at).toBeNull();
    const h = e._arSetHtml({ intakeAdmin: 'on' }, {});
    expect(h).toContain("_setupSet('autoRun.save.at', this.value || null)");
    expect(h).toContain("_setupSet('autoRun.save.text', this.checked)");
  });
  it('last-run lines: saved/texted, skipped by, did not run; none when absent', () => {
    const e = env();
    expect(e._arLastLine('save', null)).toBe('');
    expect(e._arLastLine('save', { date: D, state: 'done', counts: { saved: 11, texted: 9 }, skippedBy: null, at: '2026-12-11T09:41:00Z' })).toBe('DAY 2026-12-11: 11 saved, 9 texted');
    expect(e._arLastLine('record', { date: D, state: 'done', counts: { saved: 4 }, skippedBy: null, at: 'x' })).toBe('DAY 2026-12-11: 4 recorded');
    expect(e._arLastLine('save', { date: D, state: 'skipped', counts: {}, skippedBy: 'Codeman', at: '2026-12-11T09:41:00Z' })).toBe('Skipped by Codeman 19:41');
    expect(e._arLastLine('save', { date: D, state: 'missed', counts: {}, skippedBy: null, at: 'x' })).toBe("Didn't run (no check-in from the church PC)");
  });
  it('the lines render under their controls, escaped, and one GET /link/hub fills them', async () => {
    const e = env({ get: { autoRun: { save: { date: D, state: 'skipped', counts: {}, skippedBy: '<b>x</b>', at: 'z' }, record: null } } });
    e._arAsk(); e._arAsk();
    await flush();
    expect(e.calls.gets).toEqual(['/link/hub']);
    const h = e._arSetHtml({ intakeAdmin: 'on' }, {});
    expect(h).toContain('Skipped by &lt;b&gt;x&lt;/b&gt;');
    expect(h).not.toContain('<b>x</b>');
  });
});

describe('auto-run spa: consentweek sheet', () => {
  const run = (state: string, extra: any = {}) => ({ date: D, state, counts: {}, skippedBy: null, at: '2026-12-11T09:00:00Z', ...extra });
  const hubWith = (save: any, record: any = null) => ({ lists: {}, bulk: { save: { [D]: { n: 1, assume: 0 } } }, autoRun: { save, record } });
  it('save run warned: an Auto-save line and a Skip button above Run', () => {
    const e = env({ hub: hubWith(run('warned')) });
    e._cwOpen('intake', D);
    const m = e.calls.modal[0];
    expect(m).toContain('Auto-save at 19:45');
    expect(m).toContain('_arSkip(');
    expect(m.indexOf('_arSkip(')).toBeLessThan(m.indexOf('_cwRun()'));
  });
  it('running shows Running; done / skipped / another date shows no Skip', () => {
    let e = env({ hub: hubWith(run('running')) }); e._cwOpen('intake', D);
    expect(e.calls.modal[0]).toContain('Running');
    expect(e.calls.modal[0]).toContain('_arSkip(');
    for (const s of [run('done'), run('skipped'), run('warned', { date: '2026-12-04' })]) {
      e = env({ hub: hubWith(s) }); e._cwOpen('intake', D);
      expect(e.calls.modal[0]).not.toContain('_arSkip(');
    }
  });
  it('the consent sheet shows the record run state and never a Skip', () => {
    const e = env({ hub: { lists: {}, bulk: {}, autoRun: { save: run('warned'), record: run('running') } } });
    e._cwOpen('consent', D);
    expect(e.calls.modal[0]).toContain('Auto-record: running');
    expect(e.calls.modal[0]).not.toContain('_arSkip(');
  });
  it('need-a-look rows are listed first with names, escaped', () => {
    const row = (n: string, o: any) => ({ key: n, title: n, status: 'needs-you', reason: 'Same person?', ...o });
    const e = env({
      hub: hubWith(null),
      kids: [{ name: 'Sample <i>One</i>', intake: { date: D, row: row('a', {}) } }, { name: 'Dummyton Two', intake: { date: D, row: row('b', { reason: 'Waiting for replies until Friday 6 am' }) } }],
    });
    e._cwOpen('intake', D);
    const m = e.calls.modal[0];
    expect(m).toContain('Sample &lt;i&gt;One&lt;/i&gt;');
    expect(m).not.toContain('Dummyton Two');
    expect(m.indexOf('Sample')).toBeLessThan(m.indexOf('to save to Elvanto'));
  });
  it('_arSkip posts kind save and the date, closes the sheet and reloads the hub', async () => {
    const e = env({ post: { state: 'skipped', cancelled: 2, notStopped: 0 } });
    await e._arSkip(D);
    expect(e.calls.posts).toEqual([['/link/auto-run/skip', { kind: 'save', date: D }]]);
    expect(e.calls.loads).toBe(1);
    expect(e.calls.errs).toEqual([]);
  });
  it('Skip with no row (404) is quiet; another error is shown', async () => {
    let e = env({ post: Object.assign(new Error('x'), { status: 404 }) });
    await e._arSkip(D);
    expect(e.calls.errs).toEqual([]);
    e = env({ post: Object.assign(new Error('Boom'), { status: 500 }) });
    await e._arSkip(D);
    expect(e.calls.errs).toEqual(['Boom']);
  });
  it('a push with tag, title and body opens the sheet', () => {
    const e = env();
    expect(e._navRoute({ screen: 'consentweek', mode: 'intake', date: D, tag: 'autoSave', title: 'x', body: 'y' })).toBe(true);
    expect(e.calls.go).toEqual(['link-intake']);
    expect(e.calls.modal).toHaveLength(1);
  });
});

describe('auto-run spa: wiring', () => {
  it('_hubLoad keeps hub.autoRun; Youth Setup entry resets the cache; the intake switch calls _arSetHtml', () => {
    expect(extractFn(HTML, '_hubLoad')).toContain('autoRun');
    expect(HTML).toMatch(/_setupFlowSteps = undefined; _arLast = undefined;/);
    expect(extractFn(HTML, '_setupIntakeHtml')).toContain('_arSetHtml(md, cfg)');
  });
});
