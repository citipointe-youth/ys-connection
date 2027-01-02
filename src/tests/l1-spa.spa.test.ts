// L1-SPA (round 2026-12): the SPA half of roles, scope and notices. One describe per plan task.
import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml, extractFn, extractFnRaw } from './helpers/extract-fn';

const BANDS = 'function gradeBands(){ return { junior:[7,8,9], senior:[10,11,12] }; }';
const QO_G = { role: 'oversight', quad: 'g79' };
const QO_B = { role: 'oversight', quad: 'b79' };
const OV = { role: 'oversight', quad: null };
const ADMIN = { role: 'admin' };
const QUAD_B = { role: 'quad', quad: 'b79' };
const LEADER = { role: 'leader' };

describe('T1 role predicates', () => {
  const f = loadFns(['_isQO', '_seesAll', '_quadOf', '_canImport', '_leaderEditable', '_loginGender', 'quadGrades', 'quadGender', 'esc'], 'var S = { user: null }; ' + BANDS);
  it('_isQO', () => {
    expect(f._isQO(QO_G)).toBe(true);
    expect(f._isQO(OV)).toBe(false);
    expect(f._isQO({ role: 'quad', quad: 'g79' })).toBe(false);
  });
  it('_seesAll and _canImport', () => {
    const cases: [any, boolean][] = [[ADMIN, true], [OV, true], [QO_B, false], [QUAD_B, false], [LEADER, false]];
    for (const [u, want] of cases) { expect(f._seesAll(u)).toBe(want); expect(f._canImport(u)).toBe(want); }
  });
  it('_quadOf', () => {
    expect(f._quadOf(QUAD_B)).toBe('b79');
    expect(f._quadOf({ role: 'oversight', quad: 'g1012' })).toBe('g1012');
    expect(f._quadOf(OV)).toBe(null);
    expect(f._quadOf(ADMIN)).toBe(null);
  });
  it('_leaderEditable mirrors assertLeaderInQuadScope (IA-78, IA-96)', () => {
    expect(f._leaderEditable({ gender: 'female', grades: [8] }, QO_G)).toBe(true);
    expect(f._leaderEditable({ gender: 'female', grades: [11] }, QO_G)).toBe(false);
    expect(f._leaderEditable({ gender: 'male', grades: [8] }, QO_G)).toBe(false);
    expect(f._leaderEditable({ gender: null, grades: [] }, QO_G)).toBe(true);
    expect(f._leaderEditable({ gender: 'male', grades: [11] }, OV)).toBe(true);
  });
  it('_loginGender: quad oversight from its quad; no grade branch', () => {
    expect(f._loginGender(QO_G)).toBe('female');
    expect(f._loginGender(OV)).toBe(null);
    expect(f._loginGender({ role: 'grade', email: 'grade9g' })).toBe(null);
  });
  it('esc drops bidi controls only (BK-B6)', () => {
    expect(f.esc('Codeman‮redael Sample')).toBe('Codemanredael Sample');
    expect(f.esc('A‏b⁦c')).toBe('Abc');
    expect(f.esc('\u{1F468}‍\u{1F469}')).toContain('‍');
    expect(f.esc('a‌b')).toBe('a‌b');
    expect(f.esc('<b>')).toBe('&lt;b&gt;');
  });
});

describe('T2 route guards', () => {
  const HTML = loadIndexHtml();
  const PRED = ['_isQO', '_seesAll', '_quadOf', '_canImport', '_isDoor'].map((n) => extractFn(HTML, n)).join('\n');
  async function runRender(user: any, page: string) {
    const calls: string[] = [];
    const run = new Function('calls', `
      var S = { user: ${JSON.stringify(user)}, page: ${JSON.stringify(page)} };
      var _shellReady = true, PAGE_MODULE = {};
      var go = (p) => calls.push('go:' + p);
      var _settingsRetry = () => {}, _updateNavActive = () => {}, _lkBoot = () => {}, _busStopPoll = () => {}, _npNightStop = () => {};
      var _prayersOn = () => true, _noticesOn = () => true, _icOn = () => true, _modOn = () => true;
      var renderImport = async () => calls.push('renderImport'), renderHome = async () => calls.push('renderHome');
      var CA = { render: async () => calls.push('CA.render') }, window = { CA };
      ${PRED}
      ${extractFn(HTML, 'render')}
      return render();`);
    await run(calls);
    return calls;
  }
  it('quad and quad oversight go Home from import and ca-* (VA-B7, IA-80)', async () => {
    for (const u of [{ role: 'quad', quad: 'g79' }, QO_G]) {
      expect(await runRender(u, 'import')).toEqual(['go:home']);
      expect(await runRender(u, 'ca-week')).toEqual(['go:home']);
    }
  });
  it('admin and all-quad oversight still open Import and the Connection Audit', async () => {
    for (const u of [ADMIN, OV]) {
      expect(await runRender(u, 'import')).toEqual(['renderImport']);
      expect(await runRender(u, 'ca-week')).toEqual(['CA.render']);
    }
  });
  it('renderImport and CA.render guard a direct call', () => {
    expect(extractFn(HTML, 'renderImport')).toMatch(/^async function renderImport\(\) \{\s*if \(!_canImport\(\)\) \{ go\('home'\); return; \}/);
    expect(HTML).toContain("if (!S.user || !_canImport()) { go('home'); return; }");
    expect(HTML).not.toContain("['oversight','admin'].includes(S.user.role)");
  });
  function nav(u: any) {
    return new Function(`var S = { user: ${JSON.stringify(u)}, settings: { ministryConfig: { modules: {} } } }; var L = (k) => k;
      var _prayersOn = () => true, _busOn = () => true, _nyOn = () => false, _linkOn = () => false;
      ${PRED}
      ${['moreItems', '_navSlots', '_navItemsBase'].map((n) => extractFn(HTML, n)).join('\n')}
      return { base: _navItemsBase().map(x => x.id), more: moreItems().map(x => x.id), slots: _navSlots().filter(Boolean).map(x => x.id) };`)();
  }
  it('quad oversight nav has no Import or Connection Audit; all-quad oversight keeps both', () => {
    const qo = nav(QO_B), ov = nav(OV);
    expect(qo.base).not.toContain('import'); expect(qo.base).not.toContain('ca-week');
    expect(qo.more).not.toContain('import');
    expect(ov.base).toContain('import'); expect(ov.base).toContain('ca-week');
    expect(ov.more).toContain('import');
  });
  it('_navSlots keeps More for quad oversight only with 2+ modules', () => {
    expect(nav(QO_B).slots).toContain('more'); // prayers + bus
    const one = new Function(`var S = { user: ${JSON.stringify(QO_B)}, settings: null }; var L = (k) => k;
      var _prayersOn = () => true, _busOn = () => false, _nyOn = () => false, _linkOn = () => false;
      ${PRED}
      ${['moreItems', '_navSlots', '_navItemsBase'].map((n) => extractFn(HTML, n)).join('\n')}
      return _navSlots().filter(Boolean).map(x => x.id);`)();
    expect(one).not.toContain('more');
    expect(one).toContain('prayers');
  });
  it('_prefetch asks import history only when _canImport()', () => {
    expect(extractFn(HTML, '_prefetch')).toMatch(/canImport = _canImport\(\)/);
  });
});

describe('T3 badge', () => {
  const HTML = loadIndexHtml();
  const f = loadFns(['roleBadgeInner', 'roleBadge', '_roleDesc', '_roleLabel', 'quadLabel', '_loginGender', 'quadGender', 'esc'],
    `var S = { user: null }; var SIMPLE_QUAD_LABELS = { g79: 'Junior Girls', b79: 'Junior Guys' }; function _gradeWord() { return 'Grade'; }
     ${HTML.match(/^const _ROLE_LABEL_DEFAULTS = .*$/m)![0]}
     ${HTML.match(/^const ROLE_TIPS = \{[\s\S]*?^\};/m)![0]}`,
    ['roleBadgeInner', 'roleBadge', '_roleDesc', '_ROLE_LABEL_DEFAULTS']);
  it('quad oversight label and description', () => {
    expect(f.roleBadgeInner(QO_G)).toBe('Junior Girls oversight');
    expect(f.roleBadgeInner(OV)).toBe('Oversight');
    expect(f._roleDesc('oversight', QO_B)).toContain('No import.');
    expect(f._roleDesc('oversight', OV)).toBe('Sees every student and leader. Can import data.');
  });
  it('no Grade role', () => {
    expect(f._roleDesc('grade')).toBe('');
    expect(f._ROLE_LABEL_DEFAULTS.grade).toBeUndefined();
  });
  it('roleBadge for quad oversight carries the label and the tip', () => {
    const h = f.roleBadge(QO_G);
    expect(h).toContain('>Junior Girls oversight</button>');
    expect(h).toContain('Junior Girls oversight: manages its own group, plus ID checks for leaders given to it');
  });
});

// Grep guard: a Grade login check may stay only in Home's client grade view (decision 3, L4 replaces it) and, until
// T8/T9 of this lane, in the account and Youth Setup functions those tasks rewrite.
const GRADE_RE = /(?:role|\br)\s*[!=]==?\s*'grade'|'grade'\s*\]\.includes|\['grade',\s*'(?:quad|oversight|admin|leader)'/g;
function gradeHitsOutside(allow: string[]): string[] {
  const src = loadIndexHtml();
  const ranges = allow.map((n) => { const body = extractFnRaw(src, n); const a = src.indexOf(body); return [a, a + body.length] as const; });
  const out: string[] = [];
  for (const m of src.matchAll(GRADE_RE)) {
    if (ranges.some(([a, b]) => m.index! >= a && m.index! < b)) continue;
    out.push('line ' + src.slice(0, m.index).split('\n').length + ': ' + m[0]);
  }
  return out;
}
const HOME_VIEW = ['_renderHomeInner', '_homeTiles', '_homeNums']; // L4 T11 (HC-X2): _homeViewUser and _hScopeSvcAvg are gone

describe('T4 no grade login', () => {
  it('no Grade login branch outside the Home grade view', () => {
    expect(gradeHitsOutside(HOME_VIEW)).toEqual([]);
  });
  it('an unknown role (a stored grade row) draws no nav', () => {
    const f = loadFns(['_navItemsBase'], 'var S = { settings: null }; var _linkOn = () => false, _nyOn = () => false, _prayersOn = () => true;');
    expect(f._navItemsBase({ role: 'grade', grades: [9] })).toEqual([]);
    expect(f._navItemsBase(QUAD_B).length).toBeGreaterThan(0);
  });
  it('the shared-password warning is for quad logins only', () => {
    const run = (role: string) => new Function(`var S = { user: { role: '${role}' } }; ${extractFn(loadIndexHtml(), '_sharedPwWarn')} return _sharedPwWarn();`)();
    expect(run('quad')).not.toBe('');
    expect(run('grade')).toBe('');
  });
  it('L3-7 (C12): the helper takes the login role; admin Reset password on a shared login shows it, a leader does not', () => {
    const HTML2 = loadIndexHtml();
    const warn = new Function(`var S = { user: { role: 'admin' } }; ${extractFn(HTML2, '_sharedPwWarn')} return _sharedPwWarn;`)();
    expect(warn()).toBe(''); // default = the signed-in role
    expect(warn('quad')).toContain('Everyone using this login is signed out. They need the new password.');
    expect(warn('leader')).toBe('');
    const sheet = (role: string) => { let out = ''; new Function('out', `var _adminData = { users: [{ id: 'u1', role: '${role}', displayName: 'Sample Dummyton' }] }; var S = { user: { role: 'admin' } };
      const modal = (h) => out(h), esc = (s) => String(s); ${extractFn(HTML2, '_sharedPwWarn')} ${extractFn(HTML2, 'showSetPassword')} showSetPassword('u1');`)((h: string) => { out = h; }); return out; };
    expect(sheet('quad')).toContain('Everyone using this login is signed out.');
    expect(sheet('leader')).not.toContain('signed out');
  });
  it('L3-7 (C12): the Connect page title is "Connect"', () => {
    expect(extractFn(loadIndexHtml(), 'renderConnectView')).toContain('<div class="ph-title">Connect ${helpTip(');
  });
});

describe('T5 scope', () => {
  const HTML = loadIndexHtml();
  const env = (u: any, extra = '') => `var S = { user: ${JSON.stringify(u)}, settings: null }; ${BANDS} ${extra}`;
  it('HOME_PATHS: quad oversight skips /connections; all-quad oversight keeps it', () => {
    const f = (u: any) => new Function(`${env(u)} ${extractFn(HTML, 'HOME_PATHS')} return HOME_PATHS();`)();
    expect(f(QO_G)).not.toContain('/connections');
    expect(f(OV)).toContain('/connections');
  });
  it('no Needs-attention card for quad oversight (IA-100)', () => {
    const f = (u: any) => new Function(`${env(u)} var _attnHtml = () => 'ATTN', _attnMine = () => null; ${extractFn(HTML, '_attnSlot')} return _attnSlot(S.user);`)();
    expect(f(QO_G)).toBe('');
    expect(f(ADMIN)).toContain('ATTN');
    expect(f(OV)).toContain('ATTN');
  });
  it('the grade filter and Home grade buttons work for quad oversight', () => {
    const vg = new Function(`${env(QO_G)} ${extractFn(HTML, '_vgActive')} return _vgActive();`)();
    expect(vg).toBe(true);
    // L4 T3: the shared grade pick (per device for quad oversight), scoped to its quad.
    const hg = new Function(`${env({ ...QO_G, id: 'u1' })} ${extractFn(HTML, 'quadGrades')}
      var localStorage = { getItem: () => '[8]' }; var _previewStash = null; var _gsMem = {}; function getMyLeaderId() { return 'L1'; }
      function _gradeList() { return [7, 8, 9, 10, 11, 12]; } function _vgGrades() { return null; }
      ${['_gsServer', '_gsAll', '_gsScope', '_chipGrades', '_leaderQuad', '_gsKey', '_gsNorm', '_gsLocal', '_gsGrades'].map((n) => extractFn(HTML, n)).join(';')} return _gsGrades();`)();
    expect(hg).toEqual([8]);
  });
  const prayers = (u: any, vgOn: boolean) => new Function(`${env(u)}
    var _prayerCache = [], _prayerFilter = {}, _vgActive = () => ${vgOn}, _vgBar = () => 'VGBAR', _vgPrayers = (l) => l, _vgGrades = () => null;
    var _prayerPassesFilter = () => true, _prayerSection = () => '', _prayerGroupsHtml = () => '', icS = () => '', icEmpty = () => '';
    function _gradeList() { return [7,8,9,10,11,12]; }
    ${extractFn(HTML, 'quadGrades')} function _chipGrades(g) { return g; } ${extractFn(HTML, '_prayersHtml')} return _prayersHtml([{ id: 'p1', status: 'open' }]);`)();
  it('Prayers: quad oversight gets its quad grades and no gender chips', () => {
    const h = prayers(QO_G, false);
    expect(h).toContain("setPrayerFilter('grade',9)");
    expect(h).not.toContain("setPrayerFilter('grade',10)");
    expect(h).not.toContain("setPrayerFilter('gender'");
    expect(prayers(QO_G, true)).toContain('VGBAR');
    expect(prayers(OV, false)).toContain("setPrayerFilter('gender'");
  });
  it('Health and Students chip sets follow _quadOf/_seesAll', () => {
    // L4 T7: Health is a view of renderStudentView; grades come from the shared pick (_gsScope uses _quadOf).
    expect(extractFnRaw(HTML, 'renderStudentView')).toMatch(/if \(_seesAll\(u\)\) body \+= `<div class="filter-row">/);
  });
  it('quad single-grade Home survives: the real login feeds the hero gender, tiles and birthdays (review S1)', () => {
    // L4 T11 (HC-X2): Home is always drawn for the real login (no fake grade user); the grade pick only filters.
    const src = extractFnRaw(HTML, '_renderHomeInner');
    expect(src).toContain('const u = S.user;');
    expect(src).toContain('_loginGender(u)');
    expect(src).toContain('_homeTiles(u)');
    expect(src).toContain('_quadOf(u)');
    expect(src).not.toContain('_homeViewUser');
  });
  it('no admin/oversight role-list scope check is left outside the power checks', () => {
    const POWERS = ['_noticeSender', '_icOn', 'moreItems'];
    const src = loadIndexHtml();
    const ranges = POWERS.map((n) => { const b = extractFnRaw(src, n); const a = src.indexOf(b); return [a, a + b.length] as const; });
    const hits = [...src.matchAll(/\[\s*'(?:admin|oversight)',\s*'(?:admin|oversight)'\s*\]\.includes\(/g)]
      .filter((m) => !ranges.some(([a, b]) => m.index! >= a && m.index! < b))
      .map((m) => 'line ' + src.slice(0, m.index).split('\n').length);
    expect(hits).toEqual([]);
  });
});

describe('T6 ticked leaders', () => {
  const HTML = loadIndexHtml();
  const LEADERS = [{ id: 'A', fullName: 'Amy Sample', gender: 'female', grades: [8] }, { id: 'B', fullName: 'Bea Dummyton', gender: 'female', grades: [11] },
    { id: 'C', fullName: 'Cat Codeman', gender: null, grades: [] }];
  const STUDENTS = [{ id: 's1', firstName: 'Sam', lastName: 'Sample', grade: 11, gender: 'female', quad: 'g1012' }];
  const stubs = `var _vgActive = () => false, helpTip = () => '', icS = () => '', icEmpty = () => '', _hasAttended = () => true, _pickByFirst = () => 0;
    var esc = (x) => String(x), shell = (b) => b, _inactiveLeadersHtml = () => '', _syncConnectThumb = () => {};
    var document = { activeElement: null, querySelectorAll: () => [] };
    function _gradeList() { return [7,8,9,10,11,12]; } ${extractFn(HTML, 'quadGrades')} ${extractFn(HTML, 'quadGender')}`;
  const connect = (u: any) => {
    let out = '';
    new Function('cap', `var S = { user: ${JSON.stringify(u)}, settings: null }; ${BANDS} ${stubs}
      var _aS = { students: ${JSON.stringify(STUDENTS)}, leaders: ${JSON.stringify(LEADERS)}, allocs: { s1: ['B'] }, gf: new Set(), df: new Set() };
      var setApp = cap; var _cohortModel = () => 'grades-quads'; /* L6 T10 */ function _newYearBanner() { return ''; } function _missingLeadersHtml() { return ''; } function _csLeaderShows() { return true; } /* L6 T15 */ function _chipGrades(g) { return g; } ${extractFn(HTML, 'renderConnectView')} renderConnectView();`)((h: string) => { out = h; });
    return out;
  };
  it('quad oversight: in-quad and blank leaders editable, a ticked senior leader read-only (IA-78, IA-96)', () => {
    const h = connect(QO_G);
    expect(h).toContain("showEditLeader('A')");
    expect(h).toContain("openStudentPicker('A'");
    expect(h).toContain("showEditLeader('C')");
    expect(h).not.toContain("showEditLeader('B')");
    expect(h).not.toContain("openStudentPicker('B'");
    expect(h).not.toContain("removeConnectWithUndo('s1','B')");
  });
  it('admin: every leader editable', () => {
    const h = connect(ADMIN);
    for (const id of ['A', 'B', 'C']) expect(h).toContain(`showEditLeader('${id}')`);
    expect(h).toContain("removeConnectWithUndo('s1','B')");
  });
  it('showEditLeader on a ticked leader opens read-only', async () => {
    let shown = '';
    await new Function('cap', `var S = { user: ${JSON.stringify(QO_G)} }; ${BANDS} ${stubs}
      var _editLeader = null, API = { get: async () => (${JSON.stringify(LEADERS[1])}) }, modal = cap, toastErr = () => {};
      ${extractFn(HTML, 'showEditLeader')} return showEditLeader('B');`)((h: string) => { shown = h; });
    expect(shown).toContain('Shown for ID checks.');
    expect(shown).toContain('Bea Dummyton');
    expect(shown).not.toContain('submitEditLeader');
    expect(shown).not.toContain('confirmDelLeader');
  });
});

describe('T7 notices', () => {
  const HTML = loadIndexHtml();
  const pre = (u: any) => `var S = { user: ${JSON.stringify(u)} }; var esc = (x) => String(x), icS = () => '', _relTime = () => 'now';
    ${HTML.match(/^const NOTICE_QUADS = .*$/m)![0]}`;
  const fns = ['_adminNotices', '_noticeCanDelete', '_noticeSender', '_noticeToList', '_noticeCardHtml', '_noticesHtml'];
  const load = (u: any) => new Function(`${pre(u)} ${fns.map((n) => extractFn(HTML, n)).join('\n')} return { ${fns.join(', ')} };`)();
  it('_adminNotices keeps notice rows (no kind = notice)', () => {
    expect(load(ADMIN)._adminNotices([{ kind: 'notice' }, {}, { kind: 'dnc' }, { kind: 'newp' }])).toHaveLength(2);
  });
  it('compose: quad oversight gets one fixed box for its group; admin four', () => {
    const qo = load(QO_B)._noticesHtml([]);
    const boxes = qo.match(/<input type="checkbox" class="nt-q"[^>]*>/g)!;
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toContain('value="b79"');
    expect(boxes[0]).toContain('checked');
    expect(boxes[0]).toContain('disabled');
    const ad = load(ADMIN)._noticesHtml([]).match(/<input type="checkbox" class="nt-q"[^>]*>/g)!;
    expect(ad).toHaveLength(4);
    expect(ad.join('')).not.toContain('disabled');
  });
  it('_noticeCanDelete (decision 6)', () => {
    expect(load(ADMIN)._noticeCanDelete({ kind: 'notice', recipients: ['g79'] })).toBe(true);
    expect(load(OV)._noticeCanDelete({ recipients: ['g79'] })).toBe(true);
    const qo = load(QO_B);
    expect(qo._noticeCanDelete({ kind: 'notice', recipients: ['b79'] })).toBe(true);
    expect(qo._noticeCanDelete({ kind: 'notice', recipients: ['b79', 'g79'] })).toBe(false);
    expect(load(ADMIN)._noticeCanDelete({ kind: 'dnc', recipients: ['b79'] })).toBe(false);
  });
  it('the Notices page lists notice rows only, Delete only where allowed', () => {
    const h = load(QO_B)._noticesHtml([{ id: 'n1', kind: 'notice', recipients: ['b79'], title: 't1', body: 'b' },
      { id: 'n2', kind: 'notice', recipients: ['b79', 'g79'], title: 't2', body: 'b' }, { id: 'n3', kind: 'dnc', recipients: ['b79'], title: 't3', body: 'b' }]);
    expect(h).toContain("deleteNotice('n1')");
    expect(h).toContain('t2');
    expect(h).not.toContain("deleteNotice('n2')");
    expect(h).not.toContain('t3');
  });
  it('submitNotice: quad oversight sends to its own group whatever the page says', async () => {
    let sent: any = null;
    await new Function('spy', `${pre(QO_B)} ${BANDS}
      var toast = () => {}, _lkUuid = () => 'r1', _ntSend = (d) => { spy(d); };
      var document = { getElementById: (id) => ({ value: id === 'nt-title' ? 'T' : 'B' }), querySelectorAll: () => [{ checked: true, value: 'g1012' }] };
      ${extractFn(HTML, 'submitNotice')} return submitNotice();`)((d: any) => { sent = d; });
    expect(sent.recipients).toEqual(['b79']);
  });
});

describe('T8 accounts', () => {
  const HTML = loadIndexHtml();
  const dom = (vals: Record<string, string>) => {
    const els: Record<string, any> = {};
    for (const [k, v] of Object.entries(vals)) els[k] = { value: v, innerHTML: '', style: {}, textContent: '' };
    const opts = [{ value: '', hidden: false }, { value: 'g79' }, { value: 'b79' }];
    if (els['u-quad']) els['u-quad'].options = opts;
    return { els, document: { getElementById: (id: string) => els[id] || (els[id] = { value: '', innerHTML: '', style: {}, textContent: '' }), querySelectorAll: () => [],
      querySelector: (q: string) => (q === '#u-quad option[value=""]' ? opts[0] : null) } };
  };
  const run = (fn: string, vals: Record<string, string>, call: string) => {
    const d = dom(vals); const calls: any[] = [];
    const r = new Function('document', 'calls', `var S = { user: { role: 'admin' }, settings: null }; var esc = (x) => String(x);
      var API = { patch: async (p, b) => { calls.push(['patch', p, b]); return b; }, post: async (p, b) => { calls.push(['post', p, b]); return b; } };
      var Cache = { del() {} }, _adminData = { users: [], settings: {} }, closeModal = () => {}, toast = () => {}, renderAdminView = () => {};
      var _once = (btn, f) => f(), _reqId = () => 'r1', _roleDesc = () => '', _gradeWord = () => 'Grade';
      ${extractFn(HTML, fn)} ${fn === 'submitAddUser' ? extractFn(HTML, '_acctProblems') : ''} return ${call};`)(d.document, calls);
    return Promise.resolve(r).then(() => ({ calls, els: d.els }));
  };
  const base = { 'u-name': 'Sample', 'u-email': 'oversightg79' };
  it('_accRoleOptions offers no Grade role', () => {
    const f = new Function(`var S = { settings: { ministryConfig: { roles: { enabled: { grade: true, quad: true, oversight: true, leader: true } } } } };
      var esc = (x) => String(x); ${extractFn(HTML, '_roleLabel')} ${HTML.match(/^const _ROLE_LABEL_DEFAULTS = .*$/m)![0]}
      ${extractFn(HTML, '_accRoleOptions')} return _accRoleOptions('');`)();
    expect(f).not.toContain('value="grade"');
  });
  it('edit keeps an oversight login\'s group; All groups sends null; no grades/gender keys (decision 10)', async () => {
    const a = await run('submitEditUser', { ...base, 'u-role': 'oversight', 'u-quad': 'g79' }, "submitEditUser('id1')");
    expect(a.calls[0][2]).toMatchObject({ role: 'oversight', quad: 'g79' });
    expect(a.calls[0][2]).not.toHaveProperty('grades');
    expect(a.calls[0][2]).not.toHaveProperty('gender');
    const b = await run('submitEditUser', { ...base, 'u-role': 'oversight', 'u-quad': '' }, "submitEditUser('id1')");
    expect(b.calls[0][2].quad).toBeNull();
  });
  it('edit refuses a Junior/Senior login with no group (review S3)', async () => {
    const a = await run('submitEditUser', { ...base, 'u-role': 'quad', 'u-quad': '' }, "submitEditUser('id1')");
    expect(a.calls).toEqual([]);
    expect(a.els.uerr.innerHTML).toContain('needs a group');
  });
  it('switching to quad with All groups picks the first real group', async () => {
    const a = await run('toggleUserRoleFields', { 'u-role': 'quad', 'u-quad': '' }, 'toggleUserRoleFields()');
    expect(a.els['u-quad'].value).toBe('g79');
  });
  it('add: oversight with a group posts it; quad with no group shows the problem and posts nothing', async () => {
    const a = await run('submitAddUser', { ...base, 'u-pw': 'longenough1', 'u-role': 'oversight', 'u-quad': 'g79' }, 'submitAddUser({})');
    expect(a.calls[0][2]).toMatchObject({ role: 'oversight', quad: 'g79' });
    const b = await run('submitAddUser', { ...base, 'u-pw': 'longenough1', 'u-role': 'quad', 'u-quad': '' }, 'submitAddUser({})');
    expect(b.calls).toEqual([]);
    expect(b.els.uerr.innerHTML).toContain('needs a group');
  });
  it('suggestEmail: oversight with a group', async () => {
    const a = await run('suggestEmail', { 'u-role': 'oversight', 'u-quad': 'b79', 'u-email': '', 'u-name': 'x' }, 'suggestEmail()');
    expect(a.els['u-email'].value).toBe('oversightb79');
  });
  it('accounts list: no grade group, preview and group line for quad oversight', () => {
    const src = extractFnRaw(HTML, 'renderAdminView');
    expect(src).toContain("const roleOrder = ['admin','oversight','quad','leader','checkin'];");
    const row = extractFnRaw(HTML, '_accRowHtml'); // L6 AD-Q1: the row is its own function
    expect(row).toContain("(u.role === 'quad' || u.role === 'leader' || u.role === 'checkin' || _isQO(u)) && u.status === 'active'");
    expect(row).toContain("esc(u.email || '') + (_isQO(u) ? ' · ' + esc(quadLabel(u.quad)) : u.pinName ? ' · Quad leader: ' + esc(u.pinName) : '')");
    expect(extractFnRaw(HTML, '_laGroup')).not.toContain("'grade'");
    expect(extractFnRaw(HTML, '_loginActivityBodyHtml')).toContain('const rl = roleBadgeInner(u);');
    expect(HTML).not.toContain('_acctSuggestedGrade');
  });
  it('T4 guard: the account functions hold no Grade login check now', () => {
    expect(gradeHitsOutside([...HOME_VIEW, 'confirmSaveMinistrySetup'])).toEqual([]);
  });
});

describe('T9 youth setup', () => {
  const HTML = loadIndexHtml();
  const diff = new Function(`${extractFn(HTML, '_setupRiskyDiff')} return _setupRiskyDiff;`)();
  it('_setupRiskyDiff knows no grade role', () => {
    expect(diff({ roles: { enabled: { grade: true } } }, { roles: { enabled: { grade: false } } })).toEqual([]);
    expect(diff({ roles: { enabled: { oversight: true } } }, { roles: { enabled: { oversight: false } } })).toEqual(['roles.oversight']);
  });
  const confirm = (draftSimple: boolean) => {
    let out = '';
    new Function('cap', `var _adminData = { settings: { ministryConfig: { logins: { simple: ${!draftSimple} } } }, users: [{ role: 'quad', status: 'active' }] };
      var _setupDraft = { logins: { simple: ${draftSimple} } }, modal = cap;
      ${extractFn(HTML, '_setupRiskyDiff')} ${extractFn(HTML, 'confirmSaveMinistrySetup')} confirmSaveMinistrySetup();`)((h: string) => { out = h; });
    return out;
  };
  it('the Junior/Senior confirm words name no grade logins', () => {
    expect(confirm(true)).toContain('This renames the 4 Junior/Senior logins to Junior Girls, Junior Guys, Senior Girls and Senior Guys.');
    expect(confirm(false)).toContain('This turns Junior/Senior logins off. The 4 Junior/Senior logins keep their names.');
    expect(confirm(true) + confirm(false)).not.toMatch(/grade logins/i);
  });
  it('no server-owned grade login machinery left (decision 11), and no grade check anywhere outside the Home view', () => {
    for (const w of ['_stripServerOwnedLogins', 'retiredGradeIds', 'gradeRoleWasOn', 'no grade logins']) expect(HTML).not.toContain(w);
    expect(gradeHitsOutside(HOME_VIEW)).toEqual([]);
  });
});
