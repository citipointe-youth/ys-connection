// ID Checks SPA plumbing (Task 12): the nav entry, route guard, Setup switch, logout clearing, cache bypass and the block markers.
import { describe, it, expect } from 'vitest';
import { loadIndexHtml, extractFn, loadFns } from './helpers/extract-fn';
import { navWithModules } from './helpers/module-off';
import { MinistryConfigSchema, MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { ID_CHECK_SECTIONS } from '../core/id-check-questions';

const HTML = loadIndexHtml();
const ROLES = ['admin', 'oversight', 'grade', 'quad', 'leader'];
const DASH = '──';

describe('ID Checks More entry', () => {
  it('oversight and admin get it when the module is on', () => {
    for (const r of ['oversight', 'admin']) expect(navWithModules(r, { idChecks: 'on' }).more, r).toContain('idchecks');
  });
  it('quad, grade and leader never get it', () => {
    for (const r of ['quad', 'grade', 'leader']) expect(navWithModules(r, { idChecks: 'on' }).more, r).not.toContain('idchecks');
  });
  it('nobody gets it while the module is off', () => {
    for (const r of ROLES) {
      const n = navWithModules(r, { idChecks: 'off' });
      expect(Object.values(n).flat(), r).not.toContain('idchecks');
    }
  });
  it('the entry is labelled Leaders Discipleship and opens go(idchecks)', () => {
    expect(HTML).toMatch(/id:'idchecks', ic:'id', label:'Leaders Discipleship', mbl:'Leaders Discipleship', open:"go\('idchecks'\)"/);
  });
});

describe('route guard and dispatch', () => {
  it('all four pages map to the idChecks module', () => {
    const pm: Record<string, string> = new Function(`${HTML.match(/^const PAGE_MODULE = .*$/m)![0]}; return PAGE_MODULE;`)();
    for (const p of ['idchecks', 'idcheck-leader', 'idcheck-edit', 'idcheck-grid']) expect(pm[p], p).toBe('idChecks');
  });
  it('render() sends a not-allowed role or an off module Home and dispatches each page', () => {
    const r = extractFn(HTML, 'render');
    expect(r).toMatch(/p\.indexOf\('idcheck'\) === 0 && !_icOn\(\)\) \{ go\('home'\); return; \}/);
    for (const [p, fn] of [['idchecks', 'renderIdChecks'], ['idcheck-leader', 'renderIdCheckLeader'], ['idcheck-edit', 'renderIdCheckEdit'], ['idcheck-grid', 'renderIdCheckGrid']]) {
      expect(r, p).toContain(`p==='${p}') await ${fn}()`);
    }
  });
  it('_icOn needs the module on and an oversight or admin login', () => {
    const on = (role: string | null, v: string) => loadFns(['_icOn'], `var S = ${JSON.stringify({ user: role ? { role } : null, settings: { ministryConfig: { modules: { idChecks: v } } } })};`)._icOn();
    expect(on('oversight', 'on')).toBe(true);
    expect(on('admin', 'on')).toBe(true);
    expect(on('quad', 'on')).toBe(false);
    expect(on('oversight', 'off')).toBe(false);
    expect(on(null, 'on')).toBe(false);
  });
});

describe('Youth Setup', () => {
  const body = (idChecks: 'on' | 'off', extra = {}) => {
    const cfg = MinistryConfigSchema.parse({ modules: { idChecks }, ...extra });
    const fns = ['esc', '_youthSetupBody', '_setupCard', '_setupElvantoModulesHtml', '_setupFlowHiddenHtml', '_setupIntakeHtml', '_setupModuleMode', '_nyModeOf', '_setupElvCardHtml', '_loginStyleOf', '_setupNoticesHtml', '_modOn', '_setupSw', '_setupNeed']; // L6 AD-X3: switch rows
    const constOf = (name: string) => { const i = HTML.indexOf('\nconst ' + name + ' = ') + name.length + 10; return new Function('return ' + HTML.slice(i, HTML.indexOf('];', i) + 1))(); };
    // Anything the card calls that is not listed is an inert stub (same approach as baseline-modules.spa.test.ts).
    const env: Record<string, any> = {
      S: { user: { role: 'admin' }, settings: {} }, _setupDraft: cfg, _ensureSetupDraft: () => {}, _setupOpen: {}, _setupFlowSteps: [], MINISTRY_CONFIG_DEFAULTS_CLIENT: cfg,
      _SETUP_ELVANTO: constOf('_SETUP_ELVANTO'), _SETUP_NEEDS: {}, _DAY_NAMES: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      _logoModeOverride: null, _setupElv: null, helpTip: () => '', userGrades: () => [], _serviceDayName: () => 'Friday',
    };
    const stub: any = () => '';
    const scope = new Proxy(env, { has: (_t, k) => typeof k === 'string' && !k.startsWith('__') && !(k in globalThis), get: (t, k) => (k === Symbol.unscopables ? undefined : k in t ? t[k as string] : stub), set: (t, k, v) => { t[k as string] = v; return true; } });
    const src = fns.map((n) => extractFn(HTML, n)).join('\n');
    return new Function('__env', `with (__env) { ${src}\n return _youthSetupBody({}, [{ role: 'admin' }, { role: 'quad' }]); }`)(scope) as string;
  };
  it('the switch is always there; the two rhythm inputs only when on', () => {
    const off = body('off'), on = body('on', { idChecks: { cycleStart: '2026-11-01', intervalMonths: 4 } });
    expect(off).toContain('id="setup-idchecks"');
    expect(off).not.toContain('setup-idchecks-start');
    expect(off).not.toContain('setup-idchecks-months');
    expect(on).toMatch(/id="setup-idchecks" checked/);
    expect(on).toMatch(/type="date"[^>]*id="setup-idchecks-start" value="2026-11-01"/);
    expect(on).toMatch(/type="number"[^>]*id="setup-idchecks-months" min="1" max="12" value="4"/);
    expect(on).toContain("_setupSet('idChecks.cycleStart'");
    expect(on).toContain("_setupSet('idChecks.intervalMonths'");
  });
  it('the client defaults mirror the server defaults', () => {
    const src = HTML.slice(HTML.indexOf('const MINISTRY_CONFIG_DEFAULTS_CLIENT = {'));
    const client = new Function(`${src.slice(0, src.indexOf('\n};') + 3)}\nreturn MINISTRY_CONFIG_DEFAULTS_CLIENT;`)();
    expect(client.modules.idChecks).toBe(MINISTRY_CONFIG_DEFAULTS.modules.idChecks);
    expect(client.idChecks).toEqual(MINISTRY_CONFIG_DEFAULTS.idChecks);
  });
});

describe('logout clears ysc.ic. keys', () => {
  it('removes every ysc.ic.* key and nothing else, and doLogout calls it', () => {
    const store = new Map<string, string>([['ysc.ic.draft.a', '1'], ['ysc.ic.filter', '2'], ['ysc.lkq.u1', 'q'], ['yap_token', 't'], ['ysc.icx', 'keep']]);
    const localStorage = { get length() { return store.size; }, key: (i: number) => [...store.keys()][i] ?? null, removeItem: (k: string) => { store.delete(k); } };
    new Function('localStorage', `${extractFn(HTML, '_icClearLocal')}; _icClearLocal();`)(localStorage);
    expect([...store.keys()].sort()).toEqual(['yap_token', 'ysc.icx', 'ysc.lkq.u1']);
    expect(extractFn(HTML, 'doLogout')).toContain('_icClearLocal();');
  });
  it('a throwing localStorage does not break logout', () => {
    const bad = { get length(): number { throw new Error('blocked'); } };
    expect(() => new Function('localStorage', `${extractFn(HTML, '_icClearLocal')}; _icClearLocal();`)(bad)).not.toThrow();
  });
});

describe('_icGet bypasses the 30 s cache', () => {
  it('drops the cached /id-checks entries before every GET', async () => {
    const deleted: string[][] = [], calls: string[] = [];
    const Cache = { del: (...k: string[]) => { deleted.push(k); } };
    const API = { get: (p: string) => { calls.push(p); return Promise.resolve({ p }); } };
    const f = new Function('Cache', 'API', `${extractFn(HTML, '_icGet')}; return _icGet;`)(Cache, API);
    await f('/id-checks/leaders/abc');
    await f('/id-checks');
    expect(calls).toEqual(['/id-checks/leaders/abc', '/id-checks']);
    expect(deleted).toEqual([['/id-checks'], ['/id-checks']]);
  });
  it('the real Cache.del of /id-checks removes the key and its sub-paths, not other keys', () => {
    const start = HTML.indexOf('const Cache = (() => {');
    const cacheSrc = HTML.slice(start, HTML.indexOf('})();', start) + 5);
    const Cache = new Function(`${cacheSrc}\nreturn Cache;`)();
    for (const k of ['/id-checks', '/id-checks/leaders/a', '/id-checks?x=1', '/id-checks-other', '/students']) Cache.set(k, 1);
    Cache.del('/id-checks');
    expect(['/id-checks', '/id-checks/leaders/a', '/id-checks?x=1', '/students'].map((k) => Cache.get(k))).toEqual([null, null, null, 1]);
  });
});

describe('section heading', () => {
  it('has no trailing dash for a section with no subtitle', () => {
    const f = loadFns(['_icSectionTitle'])._icSectionTitle;
    expect(f({ title: 'General', subtitle: '' })).toBe('General');
    expect(f({ title: 'Faith', subtitle: 'Walk with God' })).toBe('Faith – Walk with God');
    for (const s of ID_CHECK_SECTIONS) expect(f(s).endsWith('– '), s.key).toBe(false);
  });
});

describe('block markers', () => {
  it('the block and the four marker lines each appear exactly once, markers inside the block, in order', () => {
    const start = `/* ${DASH} ID CHECKS MODULE ${DASH} */`, end = `/* ${DASH} END ID CHECKS ${DASH} */`;
    const markers = ['/*IC-LIST*/', '/*IC-EDIT*/', '/*IC-GRID*/', '/*IC-EXPORT*/'];
    for (const m of [start, end, ...markers]) expect(HTML.split(m).length - 1, m).toBe(1);
    const order = [start, ...markers, end].map((m) => HTML.indexOf(m));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const m of markers) expect(HTML.split(/\r?\n/)).toContain(m);
  });
});

describe('module switched off mid-session (final review minor 7)', () => {
  it('an /id-checks refusal gets plain words and refreshes settings; an ID Checks page goes Home', () => {
    let refreshed = 0;
    const { _moduleOffHit } = loadFns(['_moduleOffHit'], `const S = { user: { id: 'u1' } }; function _moduleDisabledRefresh() { globalThis.__mdr(); }`);
    (globalThis as any).__mdr = () => { refreshed++; };
    const err: any = { message: 'ID Checks is disabled for this deployment' };
    _moduleOffHit('/id-checks/leaders/l1', err);
    expect(err.message).toBe("That's not available here any more.");
    expect(refreshed).toBe(1);
    const other: any = { message: 'x' };
    _moduleOffHit('/students', other);
    expect(other.message).toBe('x');
    expect(extractFn(HTML, '_moduleDisabledRefresh')).toContain("/^idcheck/.test(S.page || '')) go('home')");
  });
  it('the admin start-date link opens Youth Setup > Modules at the start date field', () => {
    expect(HTML).toContain('id="setup-idchecks-start"');
    expect(extractFn(HTML, '_icSetStart')).toContain("switchAdminTab('youthsetup', 'setup-idchecks-start')");
  });
  // go('admin') can render before a later line runs, so the scroll target rides in as a parameter and is set before go().
  const adminNav = () => loadFns(['_icSetStart', 'switchAdminTab'],
    `${HTML.match(/^const ADMIN_SUBS = .*$/m)![0]}
     var S = { page: 'home' }; var _setupQ = ''; var _adminScroll = null, _adminTab = null, _setupOpen = {}; var _seen = null;
     const ADMIN_TAB_HOME = { errors:'problems', unsent:'problems', system:'problems', loginActivity:'accounts', data:'newyear' };
     function _setupLeaveAsk() { return false; }
     function go(p) { _seen = { p, _adminScroll, _setupOpen }; }
     function peek() { return _seen; }`, ['_icSetStart', 'switchAdminTab', 'peek']);
  it('the start-date link: the scroll target is still set when the admin page opens', () => {
    const f = adminNav();
    f._icSetStart();
    expect(f.peek()).toEqual({ p: 'admin', _adminScroll: 'setup-idchecks-start', _setupOpen: { modules: true } });
  });
  // Already on Admin: no go(), the scroll target is set before the view is rendered in place.
  it('already on the admin page: the tab and scroll target are set and the view renders without go()', async () => {
    const f = loadFns(['switchAdminTab'],
      `${HTML.match(/^const ADMIN_SUBS = .*$/m)![0]}
       var S = { page: 'admin' }; var _setupQ = ''; function navPush() {} var _adminScroll = null, _adminTab = null, _setupOpen = {}, _adminData = null, _went = 0, _drawn = null;
       const ADMIN_TAB_HOME = { errors:'problems', unsent:'problems', system:'problems', loginActivity:'accounts', data:'newyear' };
       const API = { get: async () => ({}) };
       function _setupLeaveAsk() { return false; }
       function go() { _went++; }
       async function renderAdminView() { _drawn = { _adminTab, _adminScroll }; }
       function peek() { return { _went, _drawn }; }`, ['switchAdminTab', 'peek']);
    await f.switchAdminTab('errors');
    expect(f.peek()).toEqual({ _went: 0, _drawn: { _adminTab: 'problems', _adminScroll: 'err-log' } });
  });
  it('the other tabs keep their own scroll targets', () => {
    const f = adminNav();
    f.switchAdminTab('errors');
    expect(f.peek()._adminScroll).toBe('err-log');
    f.switchAdminTab('accounts');
    expect(f.peek()._adminScroll).toBeNull();
  });
});
