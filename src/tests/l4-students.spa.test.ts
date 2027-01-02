// L4 T7 (HC-X1, HC-?1 A, HC-?2 A, HC-?4 A, HC-?5 B, HC-B1, HC-B2, RW-Q6, DS-B4, FL-B4): one Students screen, three views.
import { describe, expect, it } from 'vitest';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml();
const AR_SEC_SRC = html.match(/^const AR_SEC = \[[\s\S]*?^\];/m)![0];
const FNS = ['_stuView', '_stuSetView', '_stuShow', '_stuLeaderId', '_stuFilter', '_stuCount', '_stuSearchable', '_visStudents', '_stuEmptyHtml', '_stuResultsHtml', 'renderStudentView', 'studSearch', 'toggleSF',
  '_matchesQuery', '_vgStudents', '_hasAttended', 'attendQual', '_streamQual', 'studentRow', 'studentListHtml', '_sortedStudents', '_lgAbbr', 'dncChip', '_studentResultsHtml', '_stuGradHtml', '_seesAll', '_quadOf'];

const st = (o: any) => ({ id: 'x', firstName: 'Sample', lastName: 'Dummyton', grade: 11, gender: 'female', dnc: false, mobile: null, parentPhone: null,
  svcAttended: 5, svcTotal: 10, prevSvcAttended: 5, prevSvcTotal: 10, grpAttended: 0, grpTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0, ...o });

function mk(opts: { user?: any; me?: string | null; view?: string | null; grades?: number[] | null; students?: any[]; search?: string } = {}) {
  const E: any = { set: 0, html: '', session: {} as Record<string, string>, focus: 0, students: opts.students ?? [], grades: opts.grades ?? null };
  if (opts.view) E.session.yap_stu_view = opts.view;
  (globalThis as any).__l4s = E;
  const f = loadFns(FNS, `
    var __E = globalThis.__l4s;
    var S = { page: 'students', user: ${JSON.stringify(opts.user ?? { id: 'a1', role: 'admin' })} };
    var _lastRenderedPage = 'students'; // L4 T10: renderStudentView keeps the pane across repaints of Students
    var _sS = { students: __E.students, leaderNames: new Set(), search: ${JSON.stringify(opts.search ?? '')}, gf: new Set(), df: new Set(), sort: { key: '', dir: 1 }, grad: [], mine: [] };
    var _stuLeader = null;
    var sessionStorage = { getItem: (k) => (k in __E.session ? __E.session[k] : null), setItem: (k, v) => { __E.session[k] = v; } };
    function getMyLeaderId() { return ${JSON.stringify(opts.me ?? null)}; }
    function setMyLeaderId() { __E.set++; }
    function _gsGrades() { return __E.grades; }
    function _gsBar(w) { return '<div class="gs-seg">GS-' + w + '</div>'; }
    function _smsTplBtn() { return '<button aria-label="Message template"></button>'; }
    function _gsScope() { return S.user.quad ? (/79$/.test(S.user.quad) ? [7, 8, 9] : [10, 11, 12]) : [7, 8, 9, 10, 11, 12]; }
    var Cache = { getStale: (p) => (p === '/leaders' ? [{ id: 'L1', fullName: 'Lee Codeman' }, { id: 'L2', fullName: 'Lou Codeman' }] : null), get: () => null };
    var API = { get: () => new Promise(() => {}) };
    function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    function L(k) { return k === 'service' ? 'Youth' : 'Lifegroup'; }
    function icS(k) { return ''; } function icN(k) { return ''; } function icEmpty() { return ''; }
    function _lifegroupsOn() { return true; } function _isBirthdayInWeek() { return false; }
    function setApp(h) { __E.html = h; } function shell(b) { return b; }
    var __res = { innerHTML: '', focus() { __E.focus++; } };
    var document = { getElementById: (id) => (id === 'stu-results' ? __res : id === 'stu-search' ? __res : id === 'stu-count' ? { textContent: '' } : null), activeElement: null };
    __E.doc = document; __res.setSelectionRange = (a, b) => { __E.sel = [a, b]; };
    function requestAnimationFrame(fn) { fn(); }
    function _stuGradLoad() {} function renderStudents() { renderStudentView(); }
    const _STUD_SORT_KEYS = { name: s => (s.firstName + ' ' + s.lastName).toLowerCase() };
    ${AR_SEC_SRC}
    const _ROLE_SUFFIX_RE = /\\(\\s*(?:assistant\\s+)?leaders?\\s*\\)/i;
  `, [...FNS, '__res', '_sS']);
  return { f, E };
}

describe('L4 T7 Students screen', () => {
  it('Health sections best first, all folded unless searching (operator 2026-12-07; review-L4 #9: the real AR_SEC, not a copy)', () => {
    expect(new Function(AR_SEC_SRC + '; return AR_SEC.map(([k]) => k);')()).toEqual(['stable', 'rising', 'mixed', 'declining', 'stopped']);
    expect(html).toContain("<details class=\"stu-sec\"${_sS.search ? ' open' : ''}>");
  });
  it('defaults', () => {
    expect(mk({ user: { id: 'a', role: 'admin' } }).f._stuView()).toBe('health');
    expect(mk({ user: { id: 'o', role: 'oversight', quad: null } }).f._stuView()).toBe('health');
    expect(mk({ user: { id: 'q', role: 'quad', quad: 'g79' }, me: 'L1' }).f._stuView()).toBe('health');
    expect(mk({ user: { id: 'q', role: 'quad', quad: 'g79' } }).f._stuView()).toBe('health');
    expect(mk({ user: { id: 'l', role: 'leader', leaderId: 'L1' }, me: 'L1' }).f._stuView()).toBe('health');
    expect(mk({ view: 'all' }).f._stuView()).toBe('all');
  });
  it('showing never calls setMyLeaderId', () => {
    const { f, E } = mk({ user: { id: 'q', role: 'quad', quad: 'g79' }, me: 'L1', view: 'mine' });
    expect(f._stuLeaderId()).toBe('L1');
    f._stuShow('L2');
    expect(E.set).toBe(0);
    expect(f._stuLeaderId()).toBe('L2');
    expect(E.html).toMatch(/<select[^>]*onchange="_stuShow\(this.value\)"/);
  });
  it('never-came in fold, not in health, not in count', () => {
    const students = [st({ id: 'a', firstName: 'Abe' }), st({ id: 'n', firstName: 'Neve', svcAttended: 0, prevSvcAttended: 0 })];
    const all = mk({ view: 'all', students });
    all.f.renderStudentView();
    const fold = all.E.html.slice(all.E.html.indexOf('id="stu-notseen"'));
    expect(fold).toContain('Not seen this term or last (1)');
    expect(fold).toContain('Neve');
    expect(all.E.html).toContain('1 of 1');
    const health = mk({ view: 'health', students });
    health.f.renderStudentView();
    expect(health.E.html).not.toContain('Neve');
    expect(health.E.html).not.toContain('Stopped');
  });
  it('step 7 T-2: Health drops DNC students; All still lists them', () => {
    const students = [st({ id: 'a', firstName: 'Abe', svcAttended: 1 }), st({ id: 'd', firstName: 'Dot', svcAttended: 1, dnc: true })];
    const health = mk({ view: 'health', students });
    health.f.renderStudentView();
    // Perf 2026-12-26 item 14: a closed group's rows are built when it is opened, so the list behind the fold is what is checked.
    expect(health.E.html).toContain('(1)</summary></details>');
    expect((Object.values(health.f._sS.secs).flat() as any[]).map((s) => s.firstName)).toEqual(['Abe']);
    expect(health.E.html).not.toContain('Dot');
    const all = mk({ view: 'all', students });
    all.f.renderStudentView();
    expect(all.E.html).toContain('Dot');
  });
  it('empty names grade', () => {
    const { f, E } = mk({ view: 'all', grades: [12], search: 'eve', students: [st({ id: 'e', firstName: 'Eve', grade: 11 })] });
    f.renderStudentView();
    expect(E.html).toContain('No one called "eve" in Gr 12.');
    expect(E.html).toContain('<button type="button" class="btn btn-secondary btn-sm" onclick="_gsSet(null)">Search all grades</button>');
  });
  it('escapes query in empty text', () => {
    const { f, E } = mk({ view: 'all', grades: [12], search: '<b>eve', students: [st({ id: 'e', firstName: '<b>Eve', grade: 11 })] });
    f.renderStudentView();
    expect(E.html).toContain('No one called "&lt;b&gt;eve"');
  });
  it('chip tap keeps focus', () => {
    const { f, E } = mk({ view: 'all', search: 'sam', students: [st({})] });
    f.renderStudentView();
    f.toggleSF('d', 'female');
    expect(E.focus).toBe(0);
    // Y17: the only focus call is the put-back when the box already had it (tested below).
  });
  it('quad oversight scoped (L1-SPA S4)', () => {
    const qo = mk({ user: { id: 'o', role: 'oversight', quad: 'g79' }, view: 'all', students: [st({})] });
    qo.f.renderStudentView();
    expect(qo.E.html).not.toContain("toggleSF('d'");
    const ov = mk({ user: { id: 'o', role: 'oversight', quad: null }, view: 'all', students: [st({})] });
    ov.f.renderStudentView();
    expect(ov.E.html).toContain("toggleSF('d','female')");
  });
  it('header: Students, the grade control, the template button and the view dropdown between them', () => {
    const { f, E } = mk({ view: 'health', students: [st({})] });
    f.renderStudentView();
    expect(E.html).toContain('>Students<');
    expect(E.html).toContain('GS-students');
    expect(E.html).toContain('aria-label="Message template"');
    expect(E.html).toContain('onchange="_stuSetView(this.value)"');
    expect([...E.html.matchAll(/<option value="(mine|health|all)"( selected)?>/g)].map((m) => m[1] + (m[2] || ''))).toEqual(['mine', 'health selected', 'all']);
    expect(E.html.indexOf('>Students<')).toBeLessThan(E.html.indexOf('_stuSetView'));
    expect(E.html.indexOf('_stuSetView')).toBeLessThan(E.html.indexOf('aria-label="Message template"'));
    expect(html).not.toContain('function renderMyStudents');
    expect(html).not.toContain('function renderAtRisk');
  });
});

describe('Y17 the Students search keeps the caret', () => {
  it('a redraw keeps focus and caret on the new box', () => {
    const { f, E } = mk({ view: 'all', search: 'Zoe' });
    E.doc.activeElement = { id: 'stu-search', selectionStart: 1, selectionEnd: 2 };
    f.renderStudentView();
    expect(E.html).toContain('value="Zoe"');
    expect(E.focus).toBe(1);
    expect(E.sel).toEqual([1, 2]);
  });
  it('a redraw while the box is not focused grabs nothing', () => {
    const { f, E } = mk({ view: 'all', search: 'Zoe' });
    E.doc.activeElement = { id: 'something-else' };
    f.renderStudentView();
    expect(E.focus).toBe(0);
    expect(E.sel).toBeUndefined();
  });
});

describe('Y29 a Student leader Home asks for no lifegroups', () => {
  const load = (role: string) => {
    const E = { calls: 0 };
    (globalThis as any).__y29 = E;
    const f = loadFns(['_lkHomeLgLoad'], `var S = { user: { role: '${role}' } }; var LINK = { ldrs: [] };
      function _linkOn() { return true; } function getMyLeaderId() { return 'L1'; } function _lkHomeDraw() {}
      function _lkLoadGroups() { globalThis.__y29.calls++; return Promise.resolve(false); }`, ['_lkHomeLgLoad', 'LINK']);
    return { f, E };
  };
  it.each([['leader', 0], ['quad', 1]])('%s', async (role, calls) => {
    const { f, E } = load(role as string);
    await f._lkHomeLgLoad();
    expect(E.calls).toBe(calls);
    expect(!!f.LINK.hlgAt).toBe(!!calls);
  });
});

describe('Y25 a student who shares a leader name', () => {
  it('is kept with a grade, hidden without one; (Leader) names stay hidden', () => {
    const { f } = mk({ students: [st({ id: 'a', firstName: 'Lee', lastName: 'Codeman', grade: 9 }), st({ id: 'b', firstName: 'Lou', lastName: 'Codeman', grade: null }),
      st({ id: 'c', firstName: 'Sam', lastName: 'Sample (Leader)', grade: 9 })] });
    f._sS.leaderNames = new Set(['lee codeman', 'lou codeman']);
    expect(f._stuSearchable().map((s: any) => s.id)).toEqual(['a']);
  });
});
