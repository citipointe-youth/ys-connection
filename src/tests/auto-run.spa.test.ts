// Auto run, task 9: Youth Setup controls (under "New youth & consent"), the last-run lines, and the consentweek sheet's run-state line + Skip.
import { describe, it, expect } from 'vitest';
import { loadIndexHtml, extractFn } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const D = '2026-12-11';
const flush = () => new Promise((r) => setTimeout(r, 0));
const ST = ['esc', '_navRoute', '_setupSet', '_arTimes', '_arSel', '_arLastLine', '_arSetHtml', '_arSheetHtml', '_arSkip', '_arAsk', '_icJs', '_hubBulkAt', '_cwHeld', '_cwCounts', '_cwLook', '_cwOpen', '_cwSheet'];
const AR_REC = HTML.match(/^const _AR_REC = [^\n]*;/m)![0];
const SRC = AR_REC + '\n' + HTML.match(/^const IK_UNDO = .*?;/m)![0] + '\n' + ST.map((n) => extractFn(HTML, n)).join('\n');

function env(o: { draft?: any; hub?: any; kids?: any[]; post?: any; get?: any; getErr?: boolean } = {}) {
  const calls = { modal: [] as string[], posts: [] as any[], gets: [] as string[], toasts: [] as string[], errs: [] as string[], loads: 0, closed: 0, go: [] as string[] };
  const A: any = { draft: o.draft ?? { autoRun: { save: { at: null, text: false, setAt: null }, record: { at: null, setAt: null } } }, last: undefined };
  const I: any = { nearPurge: 0, hub: o.hub === undefined ? { lists: {}, bulk: {}, autoRun: null, at: Date.now() } : o.hub };
  const f = new Function('ARGS', `
    const { calls, I, o, A } = ARGS;
    const S = { settings: { ministryConfig: { autoRun: { save: { at: '19:45' } } } } };
    let _setupDraft = A.draft, _arLast; let _adminTab = 'youthsetup';
    const history = { replaceState: () => {} }, location = { search: '', pathname: '/' };
    const _lkDay = (d) => 'DAY ' + d, _siteHHMM = (ms) => '19:41', go = (p) => calls.go.push(p), modal = (h) => calls.modal.push(h), closeModal = () => { calls.closed++; };
    const toast = (m) => calls.toasts.push(m), toastErr = (m) => calls.errs.push(m), _setupRerender = () => {};
    const _ik = () => I, _hubM = () => ({ fams: [{ kids: o.kids || [] }] }), _ikDraw = () => {}, _hubLoad = () => { calls.loads++; };
    const API = { post: (p, b) => { calls.posts.push([p, b]); return o.post instanceof Error ? Promise.reject(o.post) : Promise.resolve(o.post || {}); },
      get: (p) => { calls.gets.push(p); return o.getErr ? Promise.reject(new Error('x')) : Promise.resolve(o.get || { autoRun: { save: null, record: null } }); } };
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
    expect(off).toContain('Pick a time first.');
    expect(off.match(/<select class="fs"/g)).toHaveLength(2); // chevron select, not the bare .fi
    const stored = e._arSetHtml({ intakeAdmin: 'on' }, { autoRun: { save: { at: null, text: true }, record: { at: null } } });
    expect(stored).not.toMatch(/id="ar-text" checked/); // a stored true is not shown ticked while Off
    expect((off.match(/<option value="\d\d:\d\d"/g) || []).length).toBe(192); // two selects of 96
    expect(off).toContain('<option value="" selected>Off</option>');
    const on = e._arSetHtml({ intakeAdmin: 'on' }, { autoRun: { save: { at: '19:45', text: true }, record: { at: null } } });
    expect(on).not.toMatch(/id="ar-text"[^>]*disabled/);
    expect(on).not.toContain('Pick a time first.');
    expect(on).toMatch(/id="ar-text" checked/);
    expect(on).toContain('<option value="19:45" selected>19:45</option>');
  });
  it('each control has one help line; the save last-run line sits under the time row, before the checkbox', () => {
    const e = env({ get: { autoRun: { save: { date: D, state: 'done', counts: { saved: 3, texted: 1 }, at: 'x' }, record: null } } });
    e._arAsk();
    return flush().then(() => {
      const h = e._arSetHtml({ intakeAdmin: 'on' }, { autoRun: { save: { at: '19:45', text: true }, record: { at: '07:30' } } });
      expect(h).toContain("Saves the week&#39;s ready new youth to Elvanto at this time on the service day. You get a push with a Skip 15 min before.");
      expect(h).toContain("Records consent for the week&#39;s ready rows at this time on the service day (or at the consent cut-off if later), and marks older students not received when the parent was texted and never replied. One push with the result.");
      expect(h.indexOf('<select')).toBeLessThan(h.indexOf('DAY 2026-12-11: 3 saved, 1 texted'));
      expect(h.indexOf('DAY 2026-12-11: 3 saved, 1 texted')).toBeLessThan(h.indexOf('id="ar-text"'));
    });
  });
  it('Auto-save offers 19:45 first while Off; Auto-record offers 07:30', () => {
    const e = env();
    const h0 = e._arSetHtml({ intakeAdmin: 'on' }, { autoRun: { save: { at: null, text: false }, record: { at: null } } });
    const sv = h0.slice(h0.indexOf('Auto-save to Elvanto'), h0.indexOf('Auto-record consent'));
    expect(sv.indexOf('value="19:45"')).toBeLessThan(sv.indexOf('value="00:00"'));
  });
  it('Auto-record offers 07:30 first while Off', () => {
    const e = env();
    const h = e._arSetHtml({ intakeAdmin: 'on' }, { autoRun: { save: { at: null, text: false }, record: { at: null } } });
    const rec = h.slice(h.indexOf('Auto-record consent'));
    expect(rec.indexOf('value="07:30"')).toBeLessThan(rec.indexOf('value="00:00"'));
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
  it('last-run lines: one "<Day>: <outcome>" shape for every state', () => {
    const e = env();
    const L = (r: any, k = 'save', t = false) => e._arLastLine(k, { counts: {}, skippedBy: null, at: new Date().toISOString(), date: D, ...r }, t);
    expect(e._arLastLine('save', null, true)).toBe('');
    expect(L({ state: 'done', counts: { saved: 3, texted: 1 } }, 'save', true)).toBe('DAY 2026-12-11: 3 saved, 1 texted');
    expect(L({ state: 'done', counts: { saved: 3, texted: 0 } }, 'save', false)).toBe('DAY 2026-12-11: 3 saved'); // Text off: no texted part
    expect(L({ state: 'done', counts: { saved: 4, assumed: 1 } }, 'record')).toBe('DAY 2026-12-11: 3 recorded, 1 assumed');
    expect(L({ state: 'done', counts: { saved: 6, assumed: 1, notReceived: 2 } }, 'record')).toBe('DAY 2026-12-11: 3 recorded, 1 assumed, 2 not received');
    expect(L({ state: 'skipped', skippedBy: 'Codeman', at: '2026-12-11T09:41:00Z' })).toBe('DAY 2026-12-11: skipped by Codeman at 19:41');
    expect(L({ state: 'skipped', at: 'bad' })).toBe('DAY 2026-12-11: skipped');
    expect(L({ state: 'missed' })).toBe('DAY 2026-12-11: did not run (the church PC did not check in)');
    expect(L({ state: 'failed' })).toBe('DAY 2026-12-11: did not finish. Check Is it working?');
    for (const s of ['noticed', 'warned', 'running', 'saved']) {
      expect(L({ state: s })).toBe('DAY 2026-12-11: in progress');
      expect(L({ state: s, at: new Date(Date.now() - 4 * 3600e3).toISOString() })).toBe('DAY 2026-12-11: did not finish. Check Is it working?');
    }
  });
  it('the lines render under their controls, escaped, and one GET /link/hub fills them', async () => {
    const e = env({ get: { autoRun: { save: { date: D, state: 'skipped', counts: {}, skippedBy: '<b>x</b>', at: 'z' }, record: null } } });
    e._arAsk(); e._arAsk();
    await flush();
    expect(e.calls.gets).toEqual(['/link/hub']);
    const h = e._arSetHtml({ intakeAdmin: 'on' }, {});
    expect(h).toContain('skipped by &lt;b&gt;x&lt;/b&gt;');
    expect(h).not.toContain('<b>x</b>');
  });
});

describe('auto-run spa: consentweek sheet', () => {
  const run = (state: string, extra: any = {}) => ({ date: D, state, counts: {}, skippedBy: null, at: '2026-12-11T09:00:00Z', ...extra });
  const hubWith = (save: any, record: any = null) => ({ at: Date.now(), lists: {}, bulk: { save: { [D]: { n: 1, assume: 0 } } }, autoRun: { save, record } });
  it('save run warned: an Auto-save line and a Skip button above Run', () => {
    const e = env({ hub: hubWith(run('warned')) });
    e._cwOpen('intake', D);
    const m = e.calls.modal[0];
    expect(m).toContain('Auto-save at 19:45');
    expect(m).toContain('_arSkip(');
    expect(m).toContain('Skip auto-save');
    expect(m.indexOf('_arSkip(')).toBeLessThan(m.indexOf('_cwRun()'));
  });
  it('running shows Running; done / skipped / another date shows no Skip', () => {
    let e = env({ hub: hubWith(run('running')) }); e._cwOpen('intake', D);
    expect(e.calls.modal[0]).toContain('Running');
    expect(e.calls.modal[0]).not.toContain('_arSkip(');
    for (const s of [run('saved'), run('done'), run('skipped'), run('warned', { date: '2026-12-04' })]) {
      e = env({ hub: hubWith(s) }); e._cwOpen('intake', D);
      expect(e.calls.modal[0]).not.toContain('_arSkip(');
    }
  });
  it('the consent sheet shows the record run state and never a Skip', () => {
    const e = env({ hub: { at: Date.now(), lists: {}, bulk: {}, autoRun: { save: run('warned'), record: run('running') } } });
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
  it('Skip on a state that is not skipped: running/saved say the run has started, others say nothing to skip', async () => {
    for (const [st, msg] of [['running', 'Too late to skip: the run has started.'], ['saved', 'Too late to skip: the run has started.'], ['done', 'Nothing to skip.'], ['missed', 'Nothing to skip.']]) {
      const e = env({ post: { state: st } });
      await e._arSkip(D);
      expect(e.calls.toasts).toEqual([msg]);
    }
  });
  it('a failed first read asks again on the next render, not in a loop', async () => {
    const e = env({ getErr: true });
    e._arAsk();
    await flush();
    expect(e.last()).toBeUndefined();
    e._arAsk();
    await flush();
    expect(e.calls.gets).toEqual(['/link/hub', '/link/hub']);
  });
  it('_cwOpen draws at once only from a fresh hub; a stale one leaves show true for the load that follows', () => {
    const e = env({ hub: { at: Date.now() - 60000, lists: {}, bulk: {}, autoRun: null } });
    e._cwOpen('intake', D);
    expect(e.calls.modal).toHaveLength(0);
    expect(e.I.cw.show).toBe(true);
    const f = env({ hub: { at: Date.now() - 1000, lists: {}, bulk: {}, autoRun: null } });
    f._cwOpen('intake', D);
    expect(f.calls.modal).toHaveLength(1);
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
