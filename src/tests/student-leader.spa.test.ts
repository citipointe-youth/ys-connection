// Student leader (role id `leader`): SPA half. Labels, the four-item nav, the quad Home hero, the Accounts form, the door's leader list.
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const LEADER = { id: 'l', role: 'leader', leaderId: 'L1', quad: 'g1012' };

function nav(user: any, on: { checkin?: boolean; newp?: boolean } = {}) {
  (globalThis as any).__slu = user;
  (globalThis as any).__slon = on;
  return loadFns(['_navItemsBase', 'moreItems', '_navSlots', 'navItems', 'bottomNavItems'], `
    var S = { user: globalThis.__slu, settings: { ministryConfig: { modules: { notices: 'on' } } } };
    function _prayersOn() { return true; } function _busOn() { return true; } function _nyOn() { return !!globalThis.__slon.newp; }
    function _linkOn(f) { return !!globalThis.__slon.checkin && f === 'checkin'; } function _canImport() { return false; } function L(k) { return k; }
    function _isQO(u) { return u.role === 'oversight' && !!u.quad; } function _seesAll(u) { return u.role === 'admin'; }
  `, ['_navItemsBase', 'navItems']);
}

describe('U1 labels', () => {
  it('the role label is "Student leader"', () => {
    expect(HTML).toContain("leader: 'Student leader'");
  });
  it('no user-visible string says "junior leader" (comments aside)', () => {
    const bad = HTML.split('\n').filter((ln) => {
      const m = /junior[- ]leader/i.exec(ln);
      return m && !ln.slice(0, m.index).includes('//');
    });
    expect(bad).toEqual([]);
  });
});

describe('U1 nav and page guard', () => {
  it('the nav is exactly Home, Students, Check-in, New person; no More', () => {
    const f = nav(LEADER, { checkin: true, newp: true });
    expect(f.navItems().map((i: any) => i.id)).toEqual(['home', 'students', 'link-checkin', 'new-youth']);
    expect(f.navItems().find((i: any) => i.id === 'new-youth').action).toBe('nyOpen()');
  });
  it('Check-in and New person follow their modules', () => {
    expect(nav(LEADER, { checkin: true }).navItems().map((i: any) => i.id)).toEqual(['home', 'students', 'link-checkin']);
    expect(nav(LEADER, { newp: true }).navItems().map((i: any) => i.id)).toEqual(['home', 'students', 'new-youth']);
    expect(nav(LEADER).navItems().map((i: any) => i.id)).toEqual(['home', 'students']);
  });
  it('the guard lets the listed pages through and bounces bus and link-groups', () => {
    const r = extractFn(HTML, 'render');
    const m = /S\.user\.role === 'leader' && !\[([^\]]*)\]\.includes\(p\)/.exec(r);
    expect(m).not.toBeNull();
    const ids = [...m![1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]);
    expect([...ids].sort()).toEqual(['at-risk', 'birthdays', 'home', 'link-checkin', 'my-students', 'new-youth', 'prayers', 'students', 'trends']);
  });
});

describe('U1 Home hero (shared builder, numbers from /trends and /lifegroups/stats only)', () => {
  const TRENDS = { byQuad: [{ quad: 'g1012', averageAttendance: 48, uniqueAttenders: 86, prevAverageAttendance: 40, prevUniqueAttenders: 70 }], byGrade: [
    { grade: 10, averageAttendance: 10, uniqueAttenders: 20, prevAverageAttendance: 9, prevUniqueAttenders: 18 }, { grade: 11, averageAttendance: 20, uniqueAttenders: 30, prevAverageAttendance: 15, prevUniqueAttenders: 25 },
    { grade: 12, averageAttendance: 18, uniqueAttenders: 36, prevAverageAttendance: 16, prevUniqueAttenders: 27 }] };
  const row = (g: number, a: number, w: number, pa: number, pw: number) => ({ grade: g, current: { uniqueAttenders: a, avgPerWeek: w }, previous: { uniqueAttenders: pa, avgPerWeek: pw } });
  const LG = { overall: { current: { uniqueAttenders: 61, avgPerWeek: 39 }, previous: { uniqueAttenders: 50, avgPerWeek: 31 } }, byGrade: [row(10, 20, 12, 15, 10), row(11, 21, 13, 17, 11), row(12, 20, 14, 18, 10)] };
  const f = loadFns(['_leaderHomeNums', '_hQuadAvg', '_hGradeAvg'], 'function quadGrades(q) { return [10, 11, 12]; }');
  it('the whole quad reads the quad rows', () => {
    expect(f._leaderHomeNums(TRENDS, LG, 'g1012', null)).toMatchObject({ svcUniq: 86, svcAvg: 48, grpUniq: 61, grpAvgWk: 39, pSvcUniq: 70, pSvcAvg: 40, pGrpUniq: 50, pGrpAvg: 31 });
  });
  it('a grade pick sums its grades', () => {
    expect(f._leaderHomeNums(TRENDS, LG, 'g1012', [10, 11])).toMatchObject({ svcUniq: 50, svcAvg: 30, grpUniq: 41, grpAvgWk: 25, pSvcUniq: 43, pGrpUniq: 32 });
  });
  it('a number the reply lacks reads as null, never 0', () => {
    const n = f._leaderHomeNums({ byQuad: [{ quad: 'g1012', averageAttendance: 5 }], byGrade: [] }, null, 'g1012', null);
    expect(n.svcAvg).toBe(5);
    expect(n.svcUniq).toBeNull();
    expect(n.pSvcUniq).toBeNull();
  });
  it('the leader Home builds its hero with the same builder as the quad Home, and never reads /students or /overview', () => {
    const q = extractFn(HTML, '_renderHomeInner'), l = extractFn(HTML, 'renderLeaderHome');
    expect(q).toContain('_homeHeroHtml(');
    expect(l).toContain('_homeHeroHtml(');
    expect(l).toContain("API.get('/trends')");
    expect(l).toContain("API.get('/lifegroups/stats')");
    expect(l).not.toContain("'/students'");
    expect(l).not.toContain("'/overview'");
  });
  it('the hero leaves the name to the header and draws a dash for a missing number', () => {
    const g = loadFns(['_homeHeroHtml'], `var esc = (s) => String(s).replace(/</g, '&lt;'); var L = (k) => k; var _gradeWord = () => 'Gr'; var _gsBar = () => '<bar>';`);
    const h = g._homeHeroHtml({ displayName: '<b>x' }, 'g1012', { svcUniq: null, svcAvg: 4, grpUniq: 2, grpAvgWk: 3, pSvcTot: 0, pGrpTot: 0 }, true);
    expect(h).not.toContain('b>x'); // neither raw nor escaped
    expect(h).toContain('>–<');
    expect(h).toContain("go('trends')");
  });
  it('under the hero: Birthdays, and Prayers only when on', () => {
    const g = loadFns(['_homeTilesRow'], `var icN = (k) => k; var esc = (s) => String(s); var _prayersOn = () => globalThis.__slpr; var _busHomeTile = () => 'BUS';`);
    (globalThis as any).__slpr = true;
    const on = g._homeTilesRow({ role: 'leader' });
    expect(on).toContain("go('birthdays')");
    expect(on).toContain("go('prayers')");
    expect(on).not.toContain('BUS');
    (globalThis as any).__slpr = false;
    expect(g._homeTilesRow({ role: 'leader' })).not.toContain("go('prayers')");
  });
});

describe('U1 notifications and Bus', () => {
  it('a leader with a quad receives alerts (the bell and push opt-in); without one it does not', () => {
    const mk = (u: any) => { (globalThis as any).__slu = u; return loadFns(['_noticesOn'], `var S = { user: globalThis.__slu, settings: { ministryConfig: { modules: { notices: 'on' } } } };`); };
    expect(mk(LEADER)._noticesOn()).toBe(true);
    expect(mk({ role: 'leader', leaderId: 'L1' })._noticesOn()).toBe(false);
    expect(mk({ role: 'quad', quad: 'g79' })._noticesOn()).toBe(true);
  });
  it('the leader Home has no Bus tile', () => {
    const g = loadFns(['_homeTilesRow'], `var icN = (k) => k; var esc = (s) => String(s); var _prayersOn = () => true; var _busHomeTile = () => 'BUS';`);
    expect(g._homeTilesRow({ role: 'leader' })).not.toContain('BUS');
  });
});

describe('U2 Accounts form', () => {
  const STU = [
    { id: 's1', firstName: 'Sample', lastName: 'Dummyton', grade: 11, gender: 'female', quad: 'g1012' },
    { id: 's2', firstName: 'Codeman', lastName: 'Sample', grade: 8, gender: 'male', quad: 'b79' },
    { id: 's3', firstName: 'Dana', lastName: 'Codeman', grade: 11, gender: 'female', quad: 'g1012' },
  ];
  const mk = (extra = '') => loadFns(['_accStuHtml', '_accPickStu', '_accStuFilter', '_accQuadHtml', '_accStuDraw'], `
    var esc = (s) => String(s).replace(/</g, '&lt;'); function _icJs(v) { return esc(JSON.stringify(String(v))); } var _gradeWord = () => 'Gr'; var _gradeList = () => [7, 8, 9, 10, 11, 12];
    var quadLabel = (q) => ({ g1012: 'Senior Girls', b79: 'Junior Guys' }[q] || q); var _acctAutoName = ''; var _acctAutoEmail = '';
    var _ACC_QUADS = ['g79', 'b79', 'g1012', 'b1012']; var _ACC = { students: ${JSON.stringify(STU)}, grade: null, gender: null, stu: null, quad: null };
    var document = { getElementById: () => null }; ${extra}`, ['_accStuHtml', '_accPickStu', '_accStuFilter', '_accQuadHtml', '_ACC']);
  it('the picker is gs-seg grade and gender pills over a stu-card of srow buttons, names escaped', () => {
    const f = mk();
    const h = f._accStuHtml();
    expect(h).toContain('class="gs-seg"');
    expect(h).toContain('class="stu-card"');
    expect(h).toContain('class="srow');
    expect(h).toContain('Sample Dummyton');
    expect(h).not.toContain('<Sample');
  });
  it('a grade pill and a gender pill narrow the list', () => {
    const f = mk();
    f._accStuFilter('grade', 8);
    expect(f._accStuHtml()).toContain('Codeman Sample');
    expect(f._accStuHtml()).not.toContain('Sample Dummyton');
    f._accStuFilter('grade', null);
    f._accStuFilter('gender', 'female');
    expect(f._accStuHtml()).toContain('Dana Codeman');
    expect(f._accStuHtml()).not.toContain('Codeman Sample');
  });
  it('picking a student prefills Group from their quad', () => {
    const f = mk();
    f._accPickStu('s1');
    expect(f._ACC.stu).toBe('s1');
    expect(f._ACC.quad).toBe('g1012');
    expect(f._accStuHtml()).toContain('aria-current="true"');
    expect(f._accQuadHtml()).toContain('aria-pressed="true"');
  });
  it('Add posts { role, studentId, quad } and no leaderId; the dropdown is gone from Add', () => {
    const s = extractFn(HTML, 'submitAddUser');
    expect(s).toContain('_ACC.stu');
    expect(s).toContain('quad, studentId }');
    expect(s).not.toContain("'u-leader'");
    expect(extractFn(HTML, 'showAddUser')).not.toContain('id="u-leader"');
  });
  it('the problems list asks for a student and a group', () => {
    const f = loadFns(['_acctProblems']);
    const base = { displayName: 'A', email: 'a', password: 'longenough1', role: 'leader' };
    expect(f._acctProblems({ ...base, quad: 'g1012' })).toEqual(['Pick the student this login is for.']);
    expect(f._acctProblems({ ...base, studentId: 's1' })).toEqual(['Pick a group.']);
    expect(f._acctProblems({ ...base, studentId: 's1', quad: 'g1012' })).toEqual([]);
    expect(f._acctProblems({ ...base, leaderId: 'L1', quad: 'g1012' })).toEqual([]);
  });
  it('S3: a LEADER_NAME_TAKEN 409 opens a confirm sheet (name escaped, N connected students); Use it resends with leaderId; other errors fall through', () => {
    (globalThis as any).__m = []; (globalThis as any).__r = [];
    const f = loadFns(['_accNameTaken', '_accUse'], `var esc = (s) => String(s).replace(/</g, '&lt;'); function modal(h) { globalThis.__m.push(h); } function closeModal() {} var _accAgain = null; var _ACC = { students: [{ id: 's1', firstName: '<b>Bea', lastName: 'Dummyton' }] };`);
    const e = { code: 'LEADER_NAME_TAKEN', data: { candidates: [{ leaderId: 'L1', connected: 3 }, { leaderId: 'L2', connected: 1 }] } };
    expect(f._accNameTaken({ code: 'CONFLICT' }, 's1', () => {})).toBe(false);
    expect(f._accNameTaken(e, 's1', (id: string) => (globalThis as any).__r.push(id))).toBe(true);
    const h = (globalThis as any).__m[0];
    expect(h).toContain('&lt;b>Bea Dummyton');
    expect(h).toContain('already exists with 3 connected students');
    expect(h).toContain('already exists with 1 connected student.');
    expect(h).toContain('Cancel');
    f._accUse(1);
    expect((globalThis as any).__r).toEqual(['L2']);
  });
  it('S3: Add and Edit both route the 409 through _accNameTaken and resend with leaderId', () => {
    for (const n of ['submitAddUser', 'submitEditUser']) { const s = extractFn(HTML, n); expect(s).toContain('_accNameTaken('); expect(s).toContain('leaderId'); }
  });
  it('S4: Edit does not force a group on an account already bound to a leader record', () => {
    expect(extractFn(HTML, 'submitEditUser')).toContain("role==='leader' && !quad && !leaderId");
  });
  it('S5: a Student leader opening a new-person row it may not read is told the group follows up, not that the person is gone', () => {
    const o = extractFn(HTML, '_npOpen');
    expect(o).toContain("Your group's leaders will follow up.");
    expect(o).toContain("S.user.role === 'leader'");
  });
  it('Edit shows the bound name read-only and sends the quad', () => {
    const e = extractFn(HTML, 'showEditUser'), s = extractFn(HTML, 'submitEditUser');
    expect(e).toContain('_accQuadHtml()');
    expect(s).toMatch(/role\s*===\s*'leader'/);
    expect(s).toContain('quad');
  });
});

describe('U2 check-in login', () => {
  it('Check in leaders shows for the check-in login too', () => {
    const d = extractFn(HTML, '_lkPaintDoor');
    expect(d).toContain("${s && !_lkCapOff('checkIn') ?");
    expect(d).not.toContain("!_lkCapOff('checkIn') && !_isDoor()");
  });
});

describe('service worker', () => {
  it('CACHE is ysc-v244', () => {
    expect(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8')).toContain("const CACHE = 'ysc-v244'");
  });
});

describe('Trends for a Student leader', () => {
  function trends(user: any) {
    (globalThis as any).__slu = user;
    (globalThis as any).__slget = [];
    return loadFns(['renderTrends', '_leaderQuad', '_trendPaths', '_leaderHomeNums', '_hQuadAvg', '_hGradeAvg', 'statCard', 'colChart', 'trendBadge', 'fmtDay', 'fmtDM', '_fridayLabel'], `
      var S = { user: globalThis.__slu, page: 'trends', settings: { ministryConfig: { modules: {} } } };
      let _trTab = 'svc'; var out = '';
      const TREND_PATHS = ['/students', '/overview', '/trends', '/lifegroups/stats'];
      var data = { '/trends': { terms: {}, ministry: {}, byQuad: [{ quad: 'g1012', sessions: 5, averageAttendance: 48, uniqueAttenders: 86, prevUniqueAttenders: 70, prevAverageAttendance: 40 }], byGrade: [] },
        '/lifegroups/stats': { overall: { current: { uniqueAttenders: 61, avgPerWeek: 39, weeksRan: 4 }, previous: { weeksRan: 0 }, weekly: [] }, byQuad: [] } };
      var API = { get: (p) => { globalThis.__slget.push(p); return Promise.resolve(data[p] || []); } };
      var Cache = { get: () => null, getStale: () => null };
      function _revalidateTrends() {} function _allCached() { return true; }
      function setApp(h) { out = h; } function shell(x) { return x; } function _skel() { return ''; }
      function L(k) { return k; } function esc(x) { return String(x); } function icS() { return ''; }
      function _gradeList() { return []; } function quadLabel(q) { return 'Label ' + q; } function quadGrades() { return [10, 11, 12]; }
      function _quadOf() { return null; } function _seesAll() { return false; } function _serviceDayName() { return 'Friday'; }
      function _gsGrades() { return null; } function _gsBar() { return '<i class="gsbar"></i>'; } function _vgBar() { return ''; } function _vgGrades() { return null; }
      function _mergeGradeSessions() { return []; } function _svcAgg() { return {}; } function _svcPrevSub() { return null; }
      function _gsfx() { return ''; } function _gradeWord() { return 'Year'; } function _lifegroupsOn() { return true; }
      function setTab(t) { _trTab = t; } function html() { return out; } function gets() { return globalThis.__slget; }`,
      ['renderTrends', 'setTab', 'html', 'gets']);
  }
  it('draws the quad numbers from /trends alone and never reads /students or /overview', async () => {
    const t = trends(LEADER);
    await t.renderTrends();
    expect(t.gets().sort()).toEqual(['/lifegroups/stats', '/trends']);
    expect(t.html()).toContain('Label g1012');
    expect(t.html()).toContain('>86<');
    expect(t.html()).toContain('>48<');
    expect(t.html()).toContain('prev: 70');
    expect(t.html()).toContain('gsbar');
  });
  it('_quadOf is untouched: the Trends view takes its own helper, not a role-wide quad', () => {
    expect(extractFn(HTML, '_leaderQuad')).toContain("u.role === 'leader' && u.quad");
    expect(extractFn(HTML, '_quadOf')).not.toContain("'leader'");
  });
});
