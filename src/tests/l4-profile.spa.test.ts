// L4 T9 (FL-B2, HC-Q1, IA-14, IA-78): the profile opens at once, numbers under the chips, Change leaders folded.
import { describe, expect, it } from 'vitest';
import { loadFns } from './helpers/extract-fn';

const FNS = ['showStudentDetail', '_sdRefresh', '_sdBodyHtml', '_sdPhonesHtml', '_sdChange', '_sheetLoad', '_sheetFill', 'assignSD', 'unassignSD', 'dncBanner', 'esc'];
const STU = { id: 's1', firstName: 'Sample', lastName: 'Dummyton', grade: 11, gender: 'female', mobile: '0400000001', parentPhone: '0400000002', dnc: false,
  svcAttended: 1, svcTotal: 3, prevSvcAttended: 0, prevSvcTotal: 0, grpAttended: 0, grpTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0 };
function mk(role = 'admin') {
  (globalThis as any).__l4p = { calls: [] as string[], body: '', modal: '', pend: [] as any[], open: 0, shown: null as any };
  return loadFns(FNS, `
    var E = globalThis.__l4p;
    var S = { user: { role: '${role}' }, page: 'students' };
    var _sdStudent = null, _sdLeaders = [], _sdAssigned = new Set();
    var _sS = { students: [{ id: 's1', firstName: 'Sample', lastName: 'Dummyton' }], mine: [] };
    var API = { get: (p) => { E.calls.push(p); return new Promise((res) => E.pend.push({ p, res })); }, post: async () => ({}), del: async () => ({}) };
    var Cache = { del(...ks) { for (const k of ks) E.calls.push('DEL:' + k); }, getStale: () => null };
    function _stuSumPath() { return '/connections/leader/L1/summary'; } function renderStudents() { E.calls.push('LIST'); }
    function modal(h) { E.modal = h; E.open++; E.shown = { n: E.open }; }
    function _skel() { return '<div class="skel"></div>'; }
    function _here() { return { mo: E.shown }; }
    function _stillSheet(h) { return h.mo === E.shown; }
    var document = { querySelector: () => null, getElementById: (id) => (id === 'sd-chg' ? E.chg || (E.chg = { hidden: true }) : null) };
    function _moFill(h) { E.body = h; }
    function toast() {} function toastErr() {} function render() { E.calls.push('RENDER'); }
    function svcPct() { return 33; } function quadChip() { return ''; } function fmtBday() { return ''; } function pBar() { return ''; }
    function fmtPhone(p) { return p; } function L(k) { return k; } function icS() { return ''; } function _prayersOn() { return false; } function _contactLineHtml() { return '<div>CONSENT</div>'; }
    function sdLeaderSearch() { E.calls.push('SEARCH'); } function _syncConnectThumb() {}
    function _stuFind(id) { return _sS.students.find((x) => x.id === id) || null; }
  `, [...FNS, 'E']);
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('L4 T9 profile', () => {
  it('sheet first, titled from the cached row', async () => {
    const f = mk();
    f.showStudentDetail('s1');
    expect(f.E.modal).toContain('<div class="mo-title">Sample Dummyton</div>');
    expect(f.E.modal).toContain('skel');
    expect(f.E.body).toBe('');
  });
  it('phones under chips, before Attendance; each opens the call sheet', async () => {
    const f = mk();
    const h = f._sdBodyHtml(STU, []);
    expect(h.indexOf('Mobile')).toBeLessThan(h.indexOf('Attendance'));
    expect(h.indexOf('Mobile')).toBeLessThan(h.indexOf('CONSENT'));
    expect(h).toContain(`onclick="callSheet('s1')"`);
  });
  it('assign search folded until Change leaders', () => {
    const f = mk();
    const h = f._sdBodyHtml(STU, []);
    expect(h).toMatch(/<div id="sd-chg" hidden>[\s\S]*id="sd-lq"/);
    expect(h).toContain('onclick="_sdChange(\'s1\')">Change leaders</button>');
    f._sdChange('s1');
    expect(f.E.chg.hidden).toBe(false);
    expect(f.E.calls).toContain('SEARCH');
    expect(mk('leader')._sdBodyHtml(STU, [])).not.toContain('Change leaders');
  });
  it('stale reply dropped', async () => {
    const f = mk();
    f.showStudentDetail('s1');
    f.showStudentDetail('s1');
    for (const x of f.E.pend.slice(0, 3)) x.res(x.p.startsWith('/students/') ? { ...STU, firstName: 'Old' } : []);
    await flush();
    expect(f.E.body).toBe('');
    for (const x of f.E.pend.slice(3)) x.res(x.p.startsWith('/students/') ? STU : []);
    await flush();
    expect(f.E.body).toContain('Mobile');
  });
  it('assign repaints the body, no render()', async () => {
    const f = mk();
    f.showStudentDetail('s1');
    for (const x of f.E.pend) x.res(x.p.startsWith('/students/') ? STU : []);
    await flush();
    const p = f.assignSD('s1', 'L1');
    await flush();
    f.E.pend.at(-1).res([{ leaderId: 'L1', leaderName: 'Lee Codeman' }]);
    await p;
    expect(f.E.calls).not.toContain('RENDER');
    expect(f.E.body).toContain('Lee Codeman');
    // review-L4 #6: the list repaints from a fresh summary
    expect(f.E.calls).toContain('DEL:/connections/leader/L1/summary');
    expect(f.E.calls.at(-1)).toBe('LIST');
  });
});
