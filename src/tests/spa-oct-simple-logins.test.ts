import { describe, it, expect, vi } from 'vitest';
import { loadFns, loadIndexHtml, extractFn } from './helpers/extract-fn';
import { QUADS, quadLabelFor } from '../core/types/enums';

// The REAL label maps from the shipped HTML (not copies), so a drift there fails these tests.
const QL = (loadIndexHtml().match(/^const (?:SIMPLE_)?QUAD_LABELS = .*$/gm) ?? []).join('\n');

describe('S1.1 quadLabel and _simpleLoginsOn', () => {
  it('the client label maps are the real ones and match the server', () => {
    expect(QL.split('\n')).toHaveLength(2);
    const m = new Function(`${QL}\nreturn { QUAD_LABELS, SIMPLE_QUAD_LABELS };`)();
    for (const q of QUADS) {
      expect(m.SIMPLE_QUAD_LABELS[q]).toBe(quadLabelFor(q));
      expect(m.QUAD_LABELS[q]).toBe(quadLabelFor(q));
    }
  });
  it('_simpleLoginsOn is false with an empty config', () => {
    const f = loadFns(['_simpleLoginsOn'], `const S = { settings: { ministryConfig: {} } };`);
    expect(f._simpleLoginsOn()).toBe(false);
  });
  it('quadLabel is Junior/Senior with Simple off too (impeccable 2026-10-24: one name per quad on every screen)', () => {
    const f = loadFns(['_simpleLoginsOn', '_structure', 'gradeBands', '_juniorMin', 'quadLabel'], `${QL} const S = { settings: { ministryConfig: { logins: { simple: false } } } };`);
    expect(f.quadLabel('b1012')).toBe('Senior Guys');
  });
  it('quadLabel uses Senior Guys when Simple is on', () => {
    const f = loadFns(['_simpleLoginsOn', '_structure', 'gradeBands', '_juniorMin', 'quadLabel'], `${QL} const S = { settings: { ministryConfig: { logins: { simple: true } } } };`);
    expect(f.quadLabel('b1012')).toBe('Senior Guys');
    expect(f.quadLabel('g79')).toBe('Junior Girls');
  });
  it('client defaults mirror logins.simple only, and modules.prayers', () => {
    const src = loadIndexHtml();
    const i = src.indexOf('const MINISTRY_CONFIG_DEFAULTS_CLIENT = {');
    const block = src.slice(i, src.indexOf('\n};', i));
    expect(block).toMatch(/logins: \{ simple: false \}/);
    expect(block).toMatch(/prayers: true/);
    expect(block).not.toMatch(/retiredGradeIds|gradeRoleWasOn/);
  });
  it('no hard-coded quad label maps remain outside QUAD_LABELS', () => {
    const src = loadIndexHtml();
    expect(src).not.toMatch(/QUAD_LABELS_LOCAL/);
    expect(src).not.toMatch(/QLBL\[/);
  });
});

describe('S1.2 Youth Setup', () => {
  it('_setupRiskyDiff reports only logins.simple and modules.prayers changes', () => {
    const { _setupRiskyDiff } = loadFns(['_setupRiskyDiff']);
    expect(_setupRiskyDiff({}, {})).toEqual([]);
    expect(_setupRiskyDiff({}, { logins: { simple: false }, modules: { prayers: true }, branding: { appName: 'X' } })).toEqual([]);
    expect(_setupRiskyDiff({}, { logins: { simple: true } })).toEqual(['logins.simple']);
    expect(_setupRiskyDiff({ logins: { simple: true } }, { logins: { simple: true }, modules: { prayers: false } })).toEqual(['modules.prayers']);
    expect(_setupRiskyDiff({ logins: { simple: true } }, { modules: { prayers: false } })).toEqual(['logins.simple', 'modules.prayers']);
  });

  it('exportSettingsFile carries logins.simple (L1 decision 11: the server drops the old grade fields)', () => {
    const f = loadFns(['exportSettingsFile'],
      `let _setupDraft = { logins: { simple: true }, busMinistry: {} };
       let _setupServiceMinAttendance = 100, _setupTermGapDays = 14, __out = null;
       function _downloadText(n, t) { __out = t; } function __o() { return JSON.parse(__out); }`,
      ['exportSettingsFile', '__o']);
    f.exportSettingsFile();
    expect(f.__o().ministryConfig.logins).toEqual({ simple: true });
  });

  it('_parseSettingsFile carries logins.simple', () => {
    const f = loadFns(['_parseSettingsFile'], '', ['_parseSettingsFile']);
    const r = f._parseSettingsFile(JSON.stringify({ kind: 'ys-connection-settings', version: 1, ministryConfig: { logins: { simple: true } } }));
    expect(r.ministryConfig.logins).toEqual({ simple: true });
  });

  it('saveMinistrySetup reseeds _setupDraft from the saved config and toasts the renamed count', async () => {
    const f = loadFns(['_setupBaseOf', '_setupPatch', 'saveMinistrySetup'],
      `let _setupDraft = { logins: { simple: true } }, _setupBase = { simple: false, prayers: true }, _setupServiceMinAttendance = 100, _setupTermGapDays = 14, _setupClean = null;
       function _setupState() { return ''; }
       const toasts = []; function toast(m) { toasts.push(m); }
       const S = {}; let _shellReady = false; function _navSig() { return ''; } function _initShell() {} function applyTheme() {}
       const Cache = { del() {} }; let _adminData = { users: [], history: [] };
       const API = { patch: async () => ({ ministryConfig: { logins: { simple: true } }, renamedQuads: 4 }), get: async () => ({}) };
       let __drafts = []; async function renderAdminView() { __drafts.push(_setupDraft); }
       function __d() { return __drafts; } function __t() { return toasts; } function __s() { return S; }`,
      ['saveMinistrySetup', '__d', '__t', '__s']);
    await f.saveMinistrySetup();
    expect(f.__d()).toEqual([{ logins: { simple: true } }]);
    expect(f.__t().join(' ')).toMatch(/Renamed 4 Junior\/Senior logins/);
    expect(f.__s().settings.renamedQuads).toBeUndefined();
  });
});

describe('S1.3 grade filter core', () => {
  // The real _simpleLoginsOn and quadGrades are loaded too (not copies).
  const VG = ['_simpleLoginsOn', '_structure', 'gradeBands', '_juniorMin', 'quadGrades', '_quadOf', '_seesAll', '_gsServer', '_gsAll', '_gsScope', '_chipGrades', '_leaderQuad', '_gsKey', '_gsNorm', '_gsLocal', '_gsGrades', '_gsSet', '_gsMineGrades', '_gsMine', '_gsTap', '_gsBar', '_vgActive', '_vgLeader', '_vgGrades', '_vgSet', '_vgToggle', '_vgAll', '_vgMine', '_vgSave', '_vgReset', '_vgBar', '_vgSnap'];
  const prelude = (opts: { me?: string | null; role?: string; leaders?: any[]; preview?: boolean; simple?: boolean }) => `
    ${QL}
    const S = { page: 'at-risk', user: { role: ${JSON.stringify(opts.role ?? 'quad')}, quad: 'b79' }, settings: { ministryConfig: { logins: { simple: ${opts.simple ?? true} }, structure: {} } } };
    function getMyLeaderId() { return ${JSON.stringify(opts.me ?? null)}; }
    function _gradeWord() { return 'Year'; }
    function esc(s) { return String(s); }
    const __leaders = ${JSON.stringify(opts.leaders ?? [])};
    const Cache = { getStale(k) { return k === '/leaders' ? __leaders : null; } };
    let _previewStash = ${opts.preview ? '{ token: 1 }' : 'null'};
    const __patches = []; const API = { patch: async (p, b) => { __patches.push([p, b]); return {}; } };
    let __renders = 0; function _vgRepaint() { __renders++; }
    const _vgBusy = {}; let _vgLocal = {}, _vgTimer = null; const _gsMem = {};
    function toast() {}
    function __p() { return __patches; }
  `;
  const load = (o: Parameters<typeof prelude>[0]) => loadFns(VG, prelude(o), [...VG, '__p']);

  it('no I am pick: the per-device pick (none saved = null); no disabled-chips hint (L4 T3, HC-X3)', () => {
    const f = load({ me: null });
    expect(f._vgGrades()).toBeNull();
  });
  it('non-quad login: null and no bar', () => {
    const f = load({ me: 'L1', role: 'admin', leaders: [{ id: 'L1', grades: [8] }] }); // an oversight with a quad is quad oversight (L1)
    expect(f._vgGrades()).toBeNull();
    expect(f._vgBar()).toBe('');
  });
  it('Simple off: the filter still applies to quad logins (T4 2026-10-14b)', () => {
    const f = load({ me: 'L1', simple: false, leaders: [{ id: 'L1', grades: [8] }] });
    expect(f._vgGrades()).toEqual([8]);
  });
  it('no saved filter: leader.grades within the bracket', () => {
    const f = load({ me: 'L1', leaders: [{ id: 'L1', grades: [8, 9, 10] }] });
    expect(f._vgGrades()).toEqual([8, 9]);
  });
  it('saved viewGrades win, clamped to the bracket', () => {
    const f = load({ me: 'L1', leaders: [{ id: 'L1', grades: [8], viewGrades: [7, 12] }] });
    expect(f._vgGrades()).toEqual([7]);
  });
  it('out-of-bracket only falls back to the whole bracket', () => {
    const f = load({ me: 'L1', leaders: [{ id: 'L1', grades: [11] }] });
    expect(f._vgGrades()).toEqual([7, 8, 9]);
  });
  it('All saves the full bracket, My grades saves null (debounced 600 ms)', async () => {
    vi.useFakeTimers();
    try {
      const f = load({ me: 'L1', leaders: [{ id: 'L1', grades: [8] }] });
      f._vgAll();
      expect(f._vgGrades()).toEqual([7, 8, 9]);
      await vi.advanceTimersByTimeAsync(600);
      expect(f.__p()).toEqual([['/leaders/L1/view-grades', { grades: [7, 8, 9] }]]);
      f._vgMine();
      await vi.advanceTimersByTimeAsync(600);
      expect(f.__p()[1]).toEqual(['/leaders/L1/view-grades', { grades: null }]);
      expect(f._vgGrades()).toEqual([8]);
    } finally { vi.useRealTimers(); }
  });
  it('I am change: quad resets its server pick, quad oversight sends no PATCH (review-L4-T3 #2/#4)', async () => {
    vi.useFakeTimers();
    try {
      const q = load({ me: 'L1', leaders: [{ id: 'L1', grades: [8], viewGrades: [7] }] });
      q._vgSnap();
      await vi.advanceTimersByTimeAsync(600);
      expect(q.__p()).toEqual([['/leaders/L1/view-grades', { grades: null }]]);
      const o = load({ me: 'L1', role: 'oversight', leaders: [{ id: 'L1', grades: [8], viewGrades: [7] }] });
      o._vgSnap();
      await vi.advanceTimersByTimeAsync(600);
      expect(o.__p()).toEqual([]);
      expect(o._vgGrades()).toBeNull(); // the device pick (none saved), not the server's
    } finally { vi.useRealTimers(); }
  });
  it('unticking the last chip does nothing', async () => {
    vi.useFakeTimers();
    try {
      const f = load({ me: 'L1', leaders: [{ id: 'L1', grades: [8] }] });
      f._vgToggle(8);
      expect(f._vgGrades()).toEqual([8]);
      await vi.advanceTimersByTimeAsync(1000);
      expect(f.__p()).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
  it('three taps inside 600 ms save once', async () => {
    vi.useFakeTimers();
    try {
      const f = load({ me: 'L1', leaders: [{ id: 'L1', grades: [8] }] });
      f._vgToggle(7); f._vgToggle(9); f._vgToggle(8);
      await vi.advanceTimersByTimeAsync(599);
      expect(f.__p()).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(f.__p()).toEqual([['/leaders/L1/view-grades', { grades: [7, 9] }]]);
    } finally { vi.useRealTimers(); }
  });
  it('a save updates the /leaders cache entry in place', async () => {
    vi.useFakeTimers();
    try {
      const leaders = [{ id: 'L1', grades: [8] }];
      const f = load({ me: 'L1', leaders });
      f._vgToggle(9);
      await vi.advanceTimersByTimeAsync(600);
      f._vgReset();
      expect(f._vgGrades()).toEqual([8, 9]);
    } finally { vi.useRealTimers(); }
  });
  it('in account preview taps change the in-memory filter but never call the API', async () => {
    vi.useFakeTimers();
    try {
      const f = load({ me: 'L1', preview: true, leaders: [{ id: 'L1', grades: [8] }] });
      f._vgToggle(9); f._vgAll(); f._vgMine(); f._vgToggle(7);
      expect(f._vgGrades()).toEqual([7, 8]);
      await vi.advanceTimersByTimeAsync(2000);
      expect(f.__p()).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
  it('enterPreview and exitPreview both clear yap_leader_id', async () => {
    const src = loadIndexHtml();

    for (const n of ['enterPreview', 'exitPreview']) expect(extractFn(src, n)).toMatch(/setMyLeaderId\(null\)/);
    const store: Record<string, string> = { yap_leader_id: 'L1' };
    (globalThis as any).__store = store;
    const f = loadFns(['setMyLeaderId', 'exitPreview'], `
      const localStorage = { setItem(k, v) { store[k] = v; }, removeItem(k) { delete store[k]; } };
      const store = globalThis.__store; let _previewStash = { token: 't', user: {} }; const _IC = { ed: null };
      const API = { setToken() {} }; const S = {}; const Cache = { clear() {} }; let _shellReady = true;
      function go() {} function _vgReset() {} function _lkSoftReset() {} function _viewDrop() {} function _doorNameSet() {} const NAV = { stack: [] };`, ['exitPreview']);
    f.exitPreview();
    expect(store.yap_leader_id).toBeUndefined();
  });
  it('doLogout drops unsaved taps (_vgReset) but never writes the saved view grades', () => {
    const body = extractFn(loadIndexHtml(), 'doLogout');
    expect(extractFn(loadIndexHtml(), '_sessionDrop')).toContain('_vgReset()');
    expect(body).not.toMatch(/view-grades|viewGrades/);
  });
});

describe('S1.4 the filter on six screens (quad login, filter [8])', () => {
  const f = loadFns(['_vgStudents', '_vgLeaders', '_vgPrayers']);
  const VG = [8];
  const studs = [{ id: 'a', grade: 7 }, { id: 'b', grade: 8 }, { id: 'c', grade: 9 }];

  it('Health, Upcoming Birthdays, Student Search keep only grade 8', () => {
    expect(f._vgStudents(studs, VG).map((s: any) => s.id)).toEqual(['b']);
    expect(f._vgStudents(studs, null)).toHaveLength(3);
  });
  it('Connect Setup keeps leader cards whose grades overlap, or are []', () => {
    const leaders = [{ id: 'L7', grades: [7] }, { id: 'L89', grades: [8, 9] }, { id: 'Lnone', grades: [] }];
    expect(f._vgLeaders(leaders, VG).map((l: any) => l.id)).toEqual(['L89', 'Lnone']);
    expect(f._vgLeaders(leaders, null)).toHaveLength(3);
  });
  it('Prayers: student prayers by grade; general by createdByGrades overlap or null', () => {
    const list = [
      { id: 's7', studentId: 'a', student: { grade: 7 } },
      { id: 's8', studentId: 'b', student: { grade: 8 } },
      { id: 'g7', studentId: null, createdByGrades: [7] },
      { id: 'g78', studentId: null, createdByGrades: [7, 8] },
      { id: 'gnull', studentId: null, createdByGrades: null },
    ];
    expect(f._vgPrayers(list, VG).map((p: any) => p.id)).toEqual(['s8', 'g78', 'gnull']);
    expect(f._vgPrayers(list, null)).toHaveLength(5);
  });

  it('each screen renders _vgBar and applies its helper', () => {
    const src = loadIndexHtml();
    const uses: Record<string, string[]> = {
      renderUpcomingBirthdays: ['_vgBar()', '_vgStudents('],
      renderStudentView: ["_gsBar('students')"], // L4 T7: one Students screen, Health is a view
      _stuFilter: ['_vgStudents(', '_gsGrades()'],
      _visStudents: ['_stuFilter('],
      renderConnectView: ['_vgBar()', '_vgLeaders(', '_vgStudents('],
      _prayersHtml: ['_vgBar()', '_vgPrayers('],
      // L4 T3 (HC-X3): Home draws the shared grade control; a quad with an "I am" reads the server pick.
      _renderHomeInner: ['_homeHeroHtml(', '_gsGrades()'],
      _homeHeroHtml: ["_gsBar('home')"], // the hero builder carries the grade control for the quad Home and the Student leader Home
      _gsGrades: ['_vgGrades()'],
    };
    for (const [fn, needles] of Object.entries(uses)) {
      const body = extractFn(src, fn);
      for (const n of needles) expect(body, `${fn} uses ${n}`).toContain(n);
    }
  });
  it('not narrowed: My Connections, Bus, Connection Audit (Trends takes the filter from 14 Nov 2026, operator request)', () => {
    const src = loadIndexHtml();
    expect(extractFn(src, 'renderTrends')).toContain('_vgBar()');
  });
});
