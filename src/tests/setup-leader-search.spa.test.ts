// I3 (R2 2026-10-17): Connect Setup leader search box, admin/oversight only.
import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml, extractFn } from './helpers/extract-fn';

const mk = (role: string, lq = '') => loadFns(['renderConnectView', '_chipGrades', '_csLeaderQ', '_csLeaderShows'], `
    function _newYearBanner() { return ''; } function _missingLeadersHtml() { return ''; } /* L6 T15 */ 
  let html = ''; const focused = []; const _cohortModel = () => 'grades-quads'; // L6 T10
  const _aS = { students: [], allocs: {}, gf: new Set(), df: new Set(), lq: ${JSON.stringify(lq)},
    leaders: [{ id: 'l1', fullName: 'Amy Test', grades: [8], gender: 'female' }, { id: 'l2', fullName: 'Ben Sample', grades: [9], gender: 'male' }] };
  const S = { user: { role: ${JSON.stringify(role)}, quad: 'g79' } };
  function _vgActive() { return false; } function _vgGrades() { return []; } function _vgLeaders(l) { return l; } function _vgStudents(s) { return s; }
  function _vgBar() { return ''; } function userGrades() { return [8]; } function _hasAttended() { return true; }
  function quadGrades() { return [7, 8, 9]; } function quadGender() { return null; } function _gradeList() { return [7, 8, 9]; } function _pickByFirst() { return 0; }
  function helpTip() { return ''; } function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
  function icS() { return ''; } function icEmpty() { return ''; } function _inactiveLeadersHtml() { return ''; }
  function shell(b) { return b; } function setApp(h) { html = h; }
  const studRow = (name) => { const r = { dataset: { name }, hit: false, offsetTop: 0, classList: { toggle(c, on) { r.hit = !!on; } }, closest() { return null; } }; return r; };
  const cards = [{ dataset: { name: 'amy test' }, style: { display: '' }, rows: [studRow('casey codeman')], querySelectorAll() { return this.rows; } },
    { dataset: { name: 'ben sample' }, style: { display: '' }, rows: [], querySelectorAll() { return this.rows; } }];
  const unRows = [{ dataset: { name: 'sample dummyton' }, style: { display: '' } }, { dataset: { name: 'other person' }, style: { display: '' } }];
  const ub = { classList: { add() { ub.open = true; }, remove() { ub.open = false; } }, dataset: {}, open: false, querySelectorAll() { return unRows; } };
  const document = { activeElement: null, querySelectorAll(q) { return q === '.connect-students' ? [] : cards; }, getElementById(id) { return id === 'connect-unalloc' ? ub : null; } };
  function _syncConnectThumb() {}
  function __html() { return html; } function __cards() { return cards; } function __aS() { return _aS; } function __ub() { return ub; } function __un() { return unRows; }`,
['renderConnectView', '_csLeaderQ', '__html', '__cards', '__aS', '__ub', '__un']);

describe('I3 Connect Setup leader search', () => {
  it('the box is inside the oversight/admin (+ quad, r21 L1) gate, and cards carry data-name', () => {
    const src = extractFn(loadIndexHtml(), 'renderConnectView');
    expect(src).toMatch(/showSearch \? `<div class="sbar">[^`]*id="cs-lq"/);
    expect(src).toContain('const showSearch = showGender || !!_quadOf(u);');
    expect(src).toContain('const showGender = _seesAll(u);');
    expect(src).toContain('data-name="${esc(l.fullName.toLowerCase())}"');
    expect(src).toContain('oninput="_csLeaderQ(this.value)"');
  });
  it('_csLeaderQ hides the cards that do not match', () => {
    const f = mk('admin');
    f._csLeaderQ('  AMY ');
    expect(f.__aS().lq).toBe('amy');
    expect(f.__cards().map((c: any) => c.style.display)).toEqual(['', 'none']);
    f._csLeaderQ('');
    expect(f.__cards().map((c: any) => c.style.display)).toEqual(['', '']);
  });
  it('a repaint with a search set keeps only matching leaders visible', () => {
    const f = mk('oversight', 'ben');
    f.renderConnectView();
    const h = f.__html();
    expect(h).toContain('id="cs-lq"');
    expect(h).toContain('value="ben"');
    expect(h).toMatch(/data-name="amy test" style="display:none"/);
    expect(h).toMatch(/data-name="ben sample">/);
  });
  it('a grade login has no search box and nothing hidden', () => {
    const f = mk('grade', 'ben');
    f.renderConnectView();
    expect(f.__html()).not.toContain('cs-lq');
    expect(f.__html()).not.toContain('display:none');
  });
});

describe('T14 the one search box finds leaders and students', () => {
  it('placeholder is Search... and the label names both', () => {
    const f = mk('admin');
    f.renderConnectView();
    expect(f.__html()).toContain('placeholder="Search…"');
    expect(f.__html()).toContain('aria-label="Search leaders and students"');
  });
  it('a student on a leader card keeps that card, highlights the row; the other leader hides', () => {
    const f = mk('admin');
    f._csLeaderQ('casey');
    expect(f.__cards().map((c: any) => c.style.display)).toEqual(['', 'none']);
    expect(f.__cards()[0].rows[0].hit).toBe(true);
    f._csLeaderQ('');
    expect(f.__cards()[0].rows[0].hit).toBe(false);
  });
  it('an unconnected student opens the Students not Connected box and filters it; clearing closes what search opened', () => {
    const f = mk('admin');
    f._csLeaderQ('dummy');
    expect(f.__ub().open).toBe(true);
    expect(f.__un().map((r: any) => r.style.display)).toEqual(['', 'none']);
    f._csLeaderQ('');
    expect(f.__ub().open).toBe(false);
    expect(f.__un().map((r: any) => r.style.display)).toEqual(['', '']);
  });
  it('a box the person opened themselves stays open when the search clears', () => {
    const f = mk('admin');
    f.__ub().open = true;
    f._csLeaderQ('nobody');
    f._csLeaderQ('');
    expect(f.__ub().open).toBe(true);
  });
  it('the Connect page lost its "students connected" sub-line and keeps the stat cards compact', () => {
    const src = extractFn(loadIndexHtml(), 'renderConnectView');
    expect(src).not.toContain('students connected');
    expect(src).not.toContain('class="ph-sub"');
    expect(src.match(/class="stat stat-sm"/g)).toHaveLength(2); // 2 Jan 2027: "Pending" repeated "Students not Connected"
    expect(src).toContain('class="card drop su-card" id="connect-unalloc"');
  });
});
