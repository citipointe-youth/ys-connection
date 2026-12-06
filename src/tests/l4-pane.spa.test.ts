// L4 T10 (Y-?2 A, IP-X2, IP-?2, LT-X1, LT-?2): from 1024 a row tap fills the side pane; narrower, the sheet.
import { describe, expect, it } from 'vitest';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';

const FNS = ['_stuWide', '_stuOpen', '_stuPaneSet', '_stuMark', '_stuPaneFill', '_stuPaneClose', '_stuKey', '_sdBodyHtml', '_sdPhonesHtml', 'dncBanner', 'esc', 'studentRow'];
const STU = (id: string, dnc = false) => ({ id, firstName: 'Sample', lastName: 'Dummyton' + id, grade: 11, gender: 'female', mobile: '0400000001', dnc,
  svcAttended: 1, svcTotal: 3, prevSvcAttended: 0, prevSvcTotal: 0, grpAttended: 0, grpTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0 });
function mk(wide = true, opts: { modal?: boolean; fine?: boolean } = {}) {
  const rows = ['s1', 's2', 's3'].map((id) => ({ dataset: { sid: id }, attrs: {} as any, setAttribute(k: string, v: string) { this.attrs[k] = v; }, removeAttribute(k: string) { delete this.attrs[k]; }, focus() {} }));
  const pane = { innerHTML: '' };
  (globalThis as any).__l4pn = { calls: [] as string[], rows, pane, modal: !!opts.modal, wide, fine: opts.fine !== false, dnc: false };
  return loadFns(FNS, `
    var E = globalThis.__l4pn;
    var S = { user: { role: 'admin' }, page: 'students' };
    var _sdStudent = null, _sdLeaders = [], _sdAssigned = new Set();
    var _sS = { students: [], mine: [], sel: null, pane: null };
    var window = { matchMedia: true };
    function matchMedia(q) { return { matches: q.includes('1024') ? E.wide : q.includes('fine') ? E.fine : false }; }
    var API = { get: async (p) => { E.calls.push(p); if (E.refuse) throw Object.assign(new Error('Not found'), { status: E.refuse }); return p.startsWith('/students/') ? Object.assign(${JSON.stringify(STU('x'))}, { id: p.split('/')[2], dnc: E.dnc }) : []; } };
    var document = {
      querySelector: (q) => (q.includes('modal-root') && E.modal ? {} : null),
      querySelectorAll: () => E.rows,
      getElementById: (id) => (id === 'stu-pane' ? E.pane : null),
    };
    function showStudentDetail(id) { E.calls.push('SHEET:' + id); }
    function _skel() { return '<div class="skel"></div>'; }
    function _stuFind(id) { return { id, firstName: 'Sample', lastName: 'Dummyton' }; }
    function svcPct() { return 33; } function quadChip() { return ''; } function fmtBday() { return ''; } function pBar() { return ''; }
    function fmtPhone(p) { return p; } function L(k) { return k; } function icS() { return ''; } function icN() { return ''; } function _prayersOn() { return false; } function _contactLineHtml() { return ''; }
    function _lifegroupsOn() { return true; } function _lgAbbr() { return 'LG'; } function _streamQual() { return ''; } function dncChip() { return ''; } function _isBirthdayInWeek() { return false; }
  `, [...FNS, 'E', '_sS']);
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('L4 T10 two panes', () => {
  it('wide opens pane, narrow opens sheet', async () => {
    const w = mk(true);
    w._stuOpen('s2');
    await flush();
    expect(w.E.calls).not.toContain('SHEET:s2');
    expect(w.E.pane.innerHTML).toContain('Sample Dummyton');
    expect(w.E.pane.innerHTML).toContain('aria-label="Close"');
    const n = mk(false);
    n._stuOpen('s2');
    expect(n.E.calls).toContain('SHEET:s2');
    expect(n.E.pane.innerHTML).toBe('');
  });
  it('empty text', () => {
    const f = mk();
    f._stuPaneClose();
    expect(f.E.pane.innerHTML).toContain('Pick a student to see them here.');
    expect(f.E.pane.innerHTML).toContain('stu-pane-empty');
    expect(f._sS.sel).toBe(null);
  });
  it('aria-current on selected', async () => {
    const f = mk();
    f._stuOpen('s2');
    expect(f.E.rows[1].attrs['aria-current']).toBe('true');
    expect(f.E.rows[0].attrs['aria-current']).toBeUndefined();
    expect(f.studentRow(STU('s2'), 'line', { sel: true })).toContain('aria-current="true"');
    expect(f.studentRow(STU('s2'), 'line', {})).toContain('data-sid="s2"');
  });
  it('Esc closes pane', async () => {
    const f = mk();
    await f._stuPaneFill('s1');
    f._stuKey({ key: 'Escape', target: {}, preventDefault() {} });
    expect(f._sS.sel).toBe(null);
    expect(f.E.pane.innerHTML).toContain('Pick a student');
    const m = mk(true, { modal: true });
    await m._stuPaneFill('s1');
    m._stuKey({ key: 'Escape', target: {}, preventDefault() {} });
    expect(m._sS.sel).toBe('s1');
  });
  it('ArrowDown moves selection', async () => {
    const f = mk();
    await f._stuPaneFill('s1');
    f._stuKey({ key: 'ArrowDown', target: { tagName: 'BUTTON' }, preventDefault() {} });
    expect(f._sS.sel).toBe('s2');
    f._stuKey({ key: 'ArrowUp', target: { tagName: 'BUTTON' }, preventDefault() {} });
    expect(f._sS.sel).toBe('s1');
    f._stuKey({ key: 'ArrowDown', target: { tagName: 'INPUT' }, preventDefault() {} });
    expect(f._sS.sel).toBe('s1');
    const c = mk(true, { fine: false });
    await c._stuPaneFill('s1');
    c._stuKey({ key: 'ArrowDown', target: { tagName: 'BUTTON' }, preventDefault() {} });
    expect(c._sS.sel).toBe('s1');
  });
  it('step 7 (G1-20): a 403 or 404 (out of scope; the server hides that the student exists) shows one line, with no Try again', async () => {
    for (const st of [403, 404]) {
      const f = mk();
      f.E.refuse = st;
      await f._stuPaneFill('s1');
      expect(f.E.pane.innerHTML).toMatch(/This student isn(&#39;|')t available to you./);
      expect(f.E.pane.innerHTML).not.toContain('Try again');
    }
  });
  it('DNC banner in pane', async () => {
    const f = mk();
    f.E.dnc = true;
    await f._stuPaneFill('s1');
    expect(f.E.pane.innerHTML).toContain('dnc-banner');
    expect(f.E.pane.innerHTML.indexOf('dnc-banner')).toBeLessThan(f.E.pane.innerHTML.indexOf('Attendance'));
  });
  it('older reply dropped when another row is picked', async () => {
    const f = mk();
    const a = f._stuPaneFill('s1');
    const b = f._stuPaneFill('s2');
    await Promise.all([a, b]);
    expect(f._sS.sel).toBe('s2');
    expect(f.E.pane.innerHTML).toContain("callSheet('s2')");
    expect(f.E.pane.innerHTML).not.toContain("callSheet('s1')");
  });
});
describe('L4 Students layout CSS (review-L4 #1, #5)', () => {
  const css = loadIndexHtml();
  it('the page widens to the two-pane width from 1024 and 1366', () => {
    expect(css).toContain('@media(min-width:1024px){.pg:has(.stu-two){max-width:1148px}}');
    expect(css).toContain('@media(min-width:1366px){.pg:has(.stu-two){max-width:1304px}}');
  });
  it('the card clips instead of hiding overflow, so the sort strip can stick', () => {
    const card = css.match(/\.stu-card\{[^}]*\}/)![0];
    expect(card).toContain('overflow:clip');
    expect(card).not.toContain('overflow:hidden');
  });
});
