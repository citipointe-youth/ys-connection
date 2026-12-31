// Login activity > Leaders (layout A, operator 16 Dec 2026).
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const block = HTML.slice(HTML.indexOf("let _laView = 'leaders'"), HTML.indexOf('function _laLeadPaint()')).replace('let _laView', 'var _laView').replace('_laLeadF = ', '_laLeadF = ');
const load = (filter = 'all') => new Function(`const esc = (s) => String(s).replace(/</g, '&lt;'); const SIMPLE_QUAD_LABELS = { g79: 'Junior Girls', b79: 'Junior Guys' }; const quadLabel = (q) => SIMPLE_QUAD_LABELS[q];
  ${block}; _laLeadF = '${filter}'; return _laLeadHtml;`)() as (d: unknown, now: number) => string;
const NOW = Date.parse('2026-12-16T02:00:00Z'), ago = (d: number) => new Date(NOW - d * 864e5).toISOString();
const r = (id: string, name: string, o = {}) => ({ id, name, quad: 'g79', students: 2, picked: true, last: ago(2), alerts: 'on', phones: [], ...o });
const D = { noStudents: 3, loose: [{ label: 'iPhone · Safari', login: 'Junior Girls', last: ago(0) }],
  leaders: [r('1', 'Dee Sample'), r('2', 'Bea <b>'), r('3', 'Amy Codeman', { picked: false, last: null, alerts: null }), r('4', 'Cass Dummyton', { alerts: 'blocked' }), r('5', 'Pip Sample', { last: ago(44), quad: null })] };

describe('Leaders view', () => {
  it('counts, problems first, names escaped, Other group last', () => {
    const h = load()(D, NOW);
    expect(h).toContain('5 leaders · 1 no name picked · 1 alerts not on');
    const at = ['Amy Codeman', 'Cass Dummyton', 'Bea &lt;b>', 'Dee Sample', 'Other (1)', 'Pip Sample', 'Phones with nobody picked (1)'].map((x) => h.indexOf(x));
    expect(at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1]!))).toBe(true);
    expect(h).toContain("3 active leaders with no students aren't listed.");
    expect(h).toMatch(/44d · <b class="st-warn">Quiet/);
  });
  it('the tag says Quiet only for a quiet leader; alerts on and seen lately says Alerts on', () => {
    const h = load()(D, NOW);
    expect(h).toContain('<span class="aw-l">Dee Sample</span><span class="aw-s">2d · <b class="st-ok">Alerts on</b>');
    expect(h).toContain('<span class="aw-l">Pip Sample</span><span class="aw-s">44d · <b class="st-warn">Quiet</b>');
  });
  it('a filter narrows the list but not the counts', () => {
    const h = load('none')(D, NOW);
    expect(h).toContain('Amy Codeman'); expect(h).not.toContain('Dee Sample'); expect(h).toContain('All 5');
  });
  it('both sign-in calls say the pick, its login and the alert state', () => {
    for (const fn of ['doLogin', '_reauthGo']) expect(extractFn(HTML, fn)).toContain('..._deviceSays()');
    const f = loadFns(['_deviceSays'], `var _deviceId = () => 'd'; var _deviceLabel = () => 'iPhone'; var _isIos = () => true; var _isStandalone = () => false; var navigator = {};
      var window = {}; var localStorage = { getItem: (k) => ({ yap_leader_id: 'L1', yap_iam_login: 'u1' })[k] };`);
    expect(f._deviceSays()).toEqual({ deviceId: 'd', deviceLabel: 'iPhone', iam: 'L1', iamOf: 'u1', notif: 'none', home: false });
  });
});

describe('Y15 signing in again sends the waiting taps', () => {
  const run = async (reply: 'ok' | 'bad' | 'mustChange') => {
    const E = { flushed: 0, rendered: 0 };
    (globalThis as any).__y15 = E;
    const { _reauthGo } = loadFns(['_reauthGo'], `var __E = globalThis.__y15; var S = { user: { email: 'sample' }, reauth: true };
      var els = { 'ra-pw': { value: 'x' }, 'ra-go': {}, 'ra-out': {}, 'reauth': { remove() {} }, 'ra-err': {} };
      var document = { getElementById: (id) => els[id] };
      var API = { post: async () => { if ('${reply}' === 'bad') throw new Error('no'); return { token: 't', user: { mustChangePassword: ${reply === 'mustChange'} } }; }, setToken() {} };
      function _deviceSays() { return {}; } function toast() {} function render() { __E.rendered++; } function esc(s) { return s; }
      function _lkFlush() { __E.flushed++; }`);
    await _reauthGo();
    return E;
  };
  it('a good sign-in sends them once', async () => { expect((await run('ok')).flushed).toBe(1); });
  it('a refused one, or a forced password change, sends nothing', async () => {
    expect((await run('bad')).flushed).toBe(0);
    expect(await run('mustChange')).toEqual({ flushed: 0, rendered: 1 });
  });
});
