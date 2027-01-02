import { describe, it, expect, vi } from 'vitest';
import { loadFns, loadIndexHtml, extractFn } from './helpers/extract-fn';

// October rework R8 fixes (triage 2026-10-12): SPA side.

describe('T1 Youth Setup sends a risky switch only when it changed, with expect', () => {
  const f = loadFns(['_setupBaseOf', '_setupPatch']);
  const BASE = { simple: false, prayers: true };

  it('a colour-only save from a stale draft carries no logins and no modules.prayers', () => {
    const draft = { logins: { simple: false, retiredGradeIds: ['x'] }, modules: { prayers: true, busMinistry: true }, branding: { accent: '#f00' } };
    const p = f._setupPatch(draft, BASE);
    expect(p.ministryConfig.logins).toBeUndefined();
    expect(p.ministryConfig.modules).toEqual({ busMinistry: true });
    expect(p.ministryConfig.branding).toEqual({ accent: '#f00' });
    expect(p.expect).toBeUndefined();
    expect(draft.logins.simple).toBe(false); // the draft itself is not changed
  });
  it('a real flip is sent with expect = the value the page opened with', () => {
    const p = f._setupPatch({ logins: { simple: true }, modules: { prayers: false } }, BASE);
    expect(p.ministryConfig.logins).toEqual({ simple: true });
    expect(p.ministryConfig.modules).toEqual({ prayers: false });
    expect(p.expect).toEqual({ simple: false, prayers: true });
  });
  it('a missing modules.prayers in the draft counts as on', () => {
    const p = f._setupPatch({ structure: { gradeMin: 7 } }, BASE);
    expect(p.ministryConfig.modules).toBeUndefined();
    expect(p.expect).toBeUndefined();
  });
  it('saveMinistrySetup PATCHes the trimmed config and expect, then reseeds the draft and base from the saved config', async () => {
    const g = loadFns(['_setupPatch', '_setupBaseOf', 'saveMinistrySetup'],
      `let _setupDraft = { logins: { simple: true }, branding: { accent: '#0f0' } }, _setupBase = { simple: false, prayers: true };
       let _setupServiceMinAttendance = 100, _setupTermGapDays = 14;
       const toasts = []; function toast(m) { toasts.push(m); }
       const S = {}; let _shellReady = false; function _navSig() { return ''; } function _initShell() {} function applyTheme() {}
       const Cache = { del() {} }; let _adminData = { users: [], history: [] };
       const bodies = [];
       const API = { patch: async (p, b) => { bodies.push(b); return { ministryConfig: { logins: { simple: true } }, renamedQuads: 4 }; }, get: async () => ({}) };
       async function renderAdminView() {} function _setupRerender() {} function _setupState() { return ""; }
       function __b() { return bodies; } function __d() { return [_setupDraft, _setupBase, _setupErr]; }`,
      ['saveMinistrySetup', '__b', '__d']);
    await g.saveMinistrySetup();
    expect(g.__b()[0].ministryConfig).toEqual({ logins: { simple: true }, branding: { accent: '#0f0' } });
    expect(g.__b()[0].expect).toEqual({ simple: false });
    const [draft, base, err] = g.__d();
    expect(err).toBeNull(); // L6 T13: a refused save is kept for the bar
    expect(draft).toEqual({ logins: { simple: true } });
    expect(base).toEqual({ simple: true, prayers: true });
  });
  it('_ensureSetupDraft records the base the page opened with', () => {
    const g = loadFns(['_setupBaseOf', '_ensureSetupDraft'],
      `let _setupDraft = null, _setupBase = null, _setupServiceMinAttendance, _setupTermGapDays, _logoModeOverride, _setupClean; function _setupState() { return ''; } function __b() { return _setupBase; }`,
      ['_ensureSetupDraft', '__b']);
    g._ensureSetupDraft({ ministryConfig: { logins: { simple: true }, modules: { prayers: false } } });
    expect(g.__b()).toEqual({ simple: true, prayers: false });
  });
});

describe('T3/T13 Youth Setup: Grade 6 never locks anything (2026-10-27: Login style has no lock at all)', () => {
  it('_youthSetupBody has no Junior/Senior lock, and no text says Years 7 to 12 only', () => {
    const html = loadIndexHtml();
    const body = extractFn(html, '_youthSetupBody');
    expect(html).not.toContain('function _setupLocks(');
    expect(body).not.toMatch(/locks\.(simple|grade6)/);
    expect(html).not.toMatch(/Years 7 to 12/);
  });
});

// L6 AD-X1: T4 New Year Refresh tests removed with the wizard (Start of year: l6-start-year.spa.test.ts).


describe('T7/T8 grade filter repaints from the cache', () => {
  const PRE = (page: string) => `
    const S = { page: ${JSON.stringify(page)}, user: { role: 'quad', quad: 'b79' }, settings: { ministryConfig: { logins: { simple: true } } } };
    const log = []; let _prayerCache = ['p'];
    function render() { log.push('render'); } function renderConnectView() { log.push('connect'); } function renderStudentView() { log.push('students'); }
    function _renderHomeInner(stale, keep) { log.push('home ' + stale + ' ' + keep); } function setApp(h) { log.push('setApp ' + h); }
    function shell(h) { return h; } function _prayersHtml(l) { return 'prayers ' + l.length; }
    function renderHomeFollowup() { log.push('followup'); }
    function __l() { return log; }`;
  it('_vgRepaint dispatches per page without the page loader', () => {
    const cases: [string, string][] = [['leaders', 'connect'], ['students', 'students'], ['home', 'home true true'], ['prayers', 'setApp prayers 1'], ['at-risk', 'render'], ['birthdays', 'render']];
    for (const [page, want] of cases) {
      const f = loadFns(['_vgRepaint'], PRE(page), ['_vgRepaint', '__l']);
      f._vgRepaint();
      expect(f.__l(), page).toEqual([want]);
    }
  });
  it('_vgSet repaints with _vgRepaint, not render()', () => {
    const body = extractFn(loadIndexHtml(), '_vgSet');
    expect(body).toContain('_vgRepaint()');
    expect(body).not.toMatch(/\brender\(\)/);
  });
  it('a failed save reverts the filter, repaints and says why', async () => {
    const f = loadFns(['_vgSave'], `const _vgBusy = {}; let _vgLocal = { L1: [8] }; const msgs = []; let reps = 0;
      const API = { patch: async () => { throw new Error('No connection'); } };
      function _vgLeader() { return null; } function toast(m) { msgs.push(m); } function _vgRepaint() { reps++; }
      function __s() { return { _vgLocal, msgs, reps }; }`, ['_vgSave', '__s']);
    await f._vgSave('L1');
    const s = f.__s();
    expect(s._vgLocal).toEqual({});
    expect(s.reps).toBe(1);
    expect(s.msgs[0]).toMatch(/No connection/);
  });
  it('picking or clearing "I am" on Home repaints the filter bar and tiles when the filter is active', async () => {
    for (const active of [true, false]) {
      // "I am" changes go through the link branch's guard (_lkSwitchLeader), which calls setMyLeaderId.
      const f = loadFns(['chooseHomeLeader', '_homeIdChanged', '_homeNotYou'], `const log = []; const document = { getElementById() { return { value: 'L1' }; } };
        function setMyLeaderId(v) { log.push('set ' + v); } async function _lkSwitchLeader(v) { setMyLeaderId(v); return true; }
        function _vgActive() { return ${active}; }
        function _vgRepaint() { log.push('repaint'); } function renderHomeFollowup() { log.push('followup'); } function __l() { return log; }`,
        ['chooseHomeLeader', '_homeIdChanged', '_homeNotYou', '__l']);
      await f.chooseHomeLeader();
      await f._homeNotYou();
      expect(f.__l()).toEqual(active ? ['set L1', 'repaint', 'set null', 'repaint'] : ['set L1', 'followup', 'set null', 'followup']);
    }
    expect(extractFn(loadIndexHtml(), 'renderHomeFollowup')).toContain('onclick="_homeNotYou()"');
  });
  it('renderHomeFollowup(true) reads the follow-up from the cache, with no network call', async () => {
    const f = loadFns(['renderHomeFollowup'], `
      const host = { innerHTML: '' }; const document = { getElementById() { return host; } };
      const S = { user: { role: 'quad' } }; let _homeBirthdaysCtx = null; const calls = [];
      function getMyLeaderId() { return 'L1'; }
      const Cache = { getStale(p) { return p === '/connections/leader/L1/followup' ? { leader: { id: 'L1', fullName: 'Tom' }, notSeenService: [], notSeenGroup: [] } : null; } };
      const API = { get: async (p) => { calls.push(p); return null; } };
      function helpTip() { return ''; } function esc(s) { return String(s); } function _serviceDayName() { return 'Friday'; } function _fridayLabel() { return ''; }
      function L(k) { return k; } function _followupListHtml(t) { return '[' + t + ']'; } function _smsTemplateBoxHtml() { return ''; } function _smsTplBtn() { return ''; } // L4 T11: Follow Up header button
      function _lkHomeFlows() {}
      function __s() { return { host, calls }; }`, ['renderHomeFollowup', '__s']);
    await f.renderHomeFollowup(true);
    expect(f.__s().calls).toEqual([]);
    expect(f.__s().host.innerHTML).toContain('Follow up · Tom');
  });
  // L4 T3 (HC-X3): the disabled-chips "Answer Who are you" hint is gone; a quad with no "I am" uses the device pick (l4-grades.spa).
});

describe('T9 the Bus nav slot label is raw (renderers escape it once) and short on the bottom bar', () => {
  it('a label with <img onerror> stays raw in the slot; mbl is Bus', () => {
    const f = loadFns(['moreItems', '_navSlots'], `const S = { user: { role: 'admin' } };
      const _lbl = '<img src=x onerror=alert(1)>'; function L(k) { return k === 'busMinistry' ? _lbl : k; }
      function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
      function _prayersOn() { return false; } function _busOn() { return true; } function _nyOn() { return false; } function _linkOn() { return false; } function _linkAdminOn() { return false; }
      function _navItemsBase() { return [{ id: 'home' }, { id: 'prayers' }]; }`);
    const slot = f._navSlots()[1];
    expect(slot.label).toBe('<img src=x onerror=alert(1)>'); // no pre-escape: _initShell, home quick actions and leader home esc() it once
    expect(slot.mbl).toBe('Drop home');
  });
});

describe('T10 grade chips are 40 px touch targets', () => {
  it('the coarse-pointer block sizes .vg-bar .fc', () => {
    expect(loadIndexHtml()).toMatch(/@media\(pointer:coarse\)\{[^}]*\}?[^@]*\.vg-bar \.fc\{min-height:44px;min-width:31px\}/); // I1: 30% narrower; L3 IP-B4: 44 on touch, no 40 left
  });
});

describe('R8 SPA minors', () => {
  it('the Junior/Senior confirm has no Bus coordinator lines (PM-1: every login coordinates)', () => {
    const run = (bus: boolean) => {
      const f = loadFns(['_setupRiskyDiff', 'confirmSaveMinistrySetup'], `
        let _adminData = { settings: { ministryConfig: { modules: { busMinistry: ${bus} } } }, users: [{ role: 'quad', status: 'active' }] };
        let _setupDraft = { logins: { simple: true }, modules: { busMinistry: ${bus} } };
        let html = ''; function modal(h) { html = h; } function __h() { return html; }`, ['confirmSaveMinistrySetup', '__h']);
      f.confirmSaveMinistrySetup();
      return f.__h();
    };
    expect(run(false)).not.toMatch(/Bus/); expect(run(true)).not.toMatch(/coordinat/);
    expect(run(false)).toContain('This renames the 4 Junior/Senior logins');
  });
  it('a stale /prayers MODULE_DISABLED only goes home from the prayers page', async () => {
    const run = async (page: string) => {
      const log: string[] = [];
      (globalThis as any).__mlog = log;
      const f = loadFns(['_moduleDisabledRefresh'], `let S = { page: '${page}', settings: {} }; let _shellReady = false; let _mdBusy = false;
        const Cache = { del() {} }; const API = { get: async () => ({}) };
        function _navSig() { return 'a'; } function _initShell() {} function go(p) { globalThis.__mlog.push('go ' + p); } function render() { globalThis.__mlog.push('render'); }`);
      await f._moduleDisabledRefresh();
      return log;
    };
    expect(await run('prayers')).toEqual(['go home']);
    expect(await run('my-students')).toEqual(['render']);
  });
  it('doLogout and the auth-expired paths drop unsaved grade taps', () => {
    const src = loadIndexHtml();
    expect(extractFn(src, '_sessionDrop')).toContain('_vgReset()'); // step-6 I-1: both sign-out paths
    expect(extractFn(src, '_handleAuthExpired')).toContain('_sessionDrop()');
    expect(extractFn(src, '_handleAuthExpired')).toContain('_vgReset()'); // preview expiry
    expect(extractFn(src, '_handleAuthExpired')).toMatch(/setMyLeaderId\(null\)/);
  });
  it('the Prayers-off dialog offers Download CSV only when Prayers is saved on', () => {
    const run = (on: boolean) => {
      const f = loadFns(['_setupPrayersToggle'], `let html = ''; function modal(h) { html = h; } function _setupSet() {}
        function _prayersOn() { return ${on}; } function __h() { return html; }`, ['_setupPrayersToggle', '__h']);
      f._setupPrayersToggle({ checked: false });
      return f.__h();
    };
    expect(run(true)).toContain('exportPrayersCSV()');
    expect(run(false)).not.toContain('exportPrayersCSV()');
    expect(run(true)).toContain('Press Save to apply') // L6 VA-B4: the one Save;
  });
});

vi.useRealTimers();

describe('T1 admin tabs: one shared list, pills on every width (2026-10-22: the <select> is gone)', () => {
  const f = loadFns(['_adminTabsHtml'], `const ADMIN_TABS = [['import','Import'],['x','A <b> tab']]; const ADMIN_TAB_HOME = {}; function esc(s) { return String(s).replace(/</g, '&lt;').replace(/>/g, '&gt;'); }`);
  it('every tab appears in the pill strip; current one is on; labels escaped; no <select>', () => {
    const h = f._adminTabsHtml('x');
    expect(h).not.toContain('<select');
    expect(h).toContain("switchAdminTab('import')");
    expect(h).toMatch(/tbbtn on" onclick="switchAdminTab\('x'\)"/);
    expect(h).not.toContain('<b>');
  });
  it('the real ADMIN_TABS list is shipped, with no phone-only select CSS; renderAdminView uses the helper', () => {
    const src = loadIndexHtml();
    expect(src).toMatch(/const ADMIN_TABS = \[\['working','Is it working\?'\],[^;]*\['youthsetup','Youth Setup'\]\];/); // L6 AD-X6
    expect(src).not.toContain('admin-tabsel');
    expect(extractFn(src, 'renderAdminView')).toContain('_adminTabsHtml(_adminTab)');
  });
  it('L6 AD-X6 (was 2026-10-14): the link page shows the tab list with Elvanto link lit; the link id opens that page', async () => {
    const src = loadIndexHtml();
    expect(extractFn(src, 'renderLinkAdmin')).toContain("_adminTabsHtml('link')");
    const gone: string[] = [];
    const S = { page: 'link-admin' };
    const t = new Function('S', 'go', `let _adminTab = 'working', _adminScroll = null; const ADMIN_TAB_HOME = { errors: 'working' }; const ADMIN_SUBS = []; let _setupQ;
function _setupLeaveAsk() { return false; }
${extractFn(src, 'switchAdminTab')}
return { sw: switchAdminTab, tab: () => _adminTab };`)(S, (p: string) => gone.push(p));
    await t.sw('errors');
    expect(gone).toEqual(['admin']);
    expect(t.tab()).toBe('working');
    await t.sw('link');
    expect(gone).toEqual(['admin', 'link-admin']);
  });
});
