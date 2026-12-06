// L4 T4 (RW-X1, RW-Q1-Q5, RW-B1, RW-?3, RW-?4, LT-B2, LT-B3, LT-X2, IP-?4): one student row renderer.
import { describe, expect, it } from 'vitest';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';

const FNS = ['studentRow', 'studentListHtml', '_studentResultsHtml', '_sortedStudents', 'sortStud', '_streamQual', '_lgAbbr', 'dncChip'];
function mk(opts: { lgOn?: boolean; grades?: number[] | null; bday?: boolean } = {}) {
  return loadFns(FNS, `
    var S = { user: { role: 'admin' } };
    var _sS = { sort: { key: '', dir: 1 } };
    const _STUD_SORT_KEYS = { name: s => (s.firstName + ' ' + s.lastName).toLowerCase(), gr: s => s.grade, youth: s => s.svcTotal ? s.svcAttended / s.svcTotal : -1, lifegroup: s => s.grpTotal ? s.grpAttended / s.grpTotal : -1 };
    function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
    function L(k) { return k === 'service' ? 'Youth' : k === 'smallGroup' ? 'Lifegroup' : k; }
    function icS(k) { return '<svg data-ic="' + k + '"></svg>'; }
    function _lifegroupsOn() { return ${opts.lgOn ?? true}; }
    function _gsGrades() { return ${JSON.stringify(opts.grades ?? null)}; }
    function _isBirthdayInWeek() { return ${!!opts.bday}; }
    function fmtBday() { return '4 Mar'; }
    var __res = { innerHTML: '' }; var document = { getElementById: () => __res };
    function _visStudents() { return [st({ firstName: 'Bea' }), st({ firstName: 'Abe' })]; }
    function st(o) { return Object.assign({ id: 's1', firstName: 'Sample', lastName: 'Dummyton', grade: 11, gender: 'female', dnc: false, mobile: '0400000000', parentPhone: null, dateOfBirth: '2010-03-04',
      svcAttended: 3, svcTotal: 10, prevSvcAttended: 8, prevSvcTotal: 10, grpAttended: 1, grpTotal: 6, prevGrpAttended: 5, prevGrpTotal: 6 }, o); }
  `, [...FNS, 'st', '__res', '_sS']);
}

describe('L4 T4 studentRow', () => {
  it('one renderer: no desk table', () => {
    const f = mk();
    const h = f._studentResultsHtml([f.st({})]);
    expect(h).not.toContain('class="desk"');
    expect(h).not.toContain('<table');
    expect(h).not.toContain('View');
  });
  it('row is a button + separate icon with aria-label', () => {
    const f = mk();
    const h = f.studentRow(f.st({}), 'line');
    expect(h).toMatch(/<button type="button" class="srow[^"]*"[^>]*onclick="_stuOpen\('s1'\)"/);
    expect(h).toContain('<button type="button" class="srow-ic" aria-label="Call or message Sample Dummyton" onclick="event.stopPropagation();callSheet(\'s1\')"');
    expect(h.indexOf('srow-ic')).toBeGreaterThan(h.indexOf('</button>')); // a sibling, never nested
    expect(h).toContain('<svg data-ic="phoneMsg">'); // step 7 HC-?1: the ruled phone-with-message icon
    expect(loadIndexHtml()).toMatch(/\n  phoneMsg: +'<g /);
    expect(f.studentRow(f.st({ mobile: null, parentPhone: null }), 'line')).not.toContain('srow-ic');
  });
  it('no DOB', () => {
    const f = mk();
    for (const m of ['line', 'two', 'reason']) {
      const h = f.studentRow(f.st({}), m);
      expect(h).not.toContain('2010');
      expect(h).not.toContain('4 Mar');
    }
  });
  it('cake only in birthday week', () => {
    expect(mk().studentRow(mk().st({}), 'line')).not.toContain('data-ic="cake"');
    const f = mk({ bday: true });
    expect(f.studentRow(f.st({}), 'line')).toContain('data-ic="cake"');
    expect(f.studentRow(f.st({}), 'line')).toContain('aria-label="Birthday this week"');
  });
  it('Gr hidden when one grade selected; LG hidden when lifegroups off', () => {
    expect(mk({ grades: [11] }).studentListHtml([mk().st({})], 'line')).not.toContain('>Gr<');
    expect(mk({ grades: [10, 11] }).studentListHtml([mk().st({})], 'line')).toContain('>Gr<');
    const off = mk({ lgOn: false });
    expect(off.studentListHtml([off.st({})], 'line')).not.toContain('>LG<');
    expect(off.studentRow(off.st({}), 'reason')).not.toContain('LG');
  });
  it('DNC chip on line mode', () => {
    const f = mk();
    expect(f.studentRow(f.st({ dnc: true }), 'line')).toContain('c-dnc');
    expect(f.studentRow(f.st({ dnc: true }), 'two')).toContain('c-dnc');
  });
  it('sort header is a button with aria-sort, and toggles direction', () => {
    const f = mk();
    const h = f.studentListHtml([f.st({})], 'line');
    expect(h).toContain('<button type="button" aria-sort="ascending" onclick="sortStud(\'name\')">Name</button>');
    expect(h).toContain('aria-sort="none" onclick="sortStud(\'youth\')"');
    f.sortStud('name');
    expect(f._sS.sort).toEqual({ key: 'name', dir: -1 }); // default name A-Z; a second tap reverses
    expect(f.__res.innerHTML.indexOf('Bea')).toBeLessThan(f.__res.innerHTML.indexOf('Abe'));
    f.sortStud('youth');
    expect(f._sS.sort).toEqual({ key: 'youth', dir: 1 });
  });
  it('trend arrow and low rate; screen-reader name', () => {
    const f = mk();
    const h = f.studentRow(f.st({}), 'line');
    expect(h).toContain('data-ic="arrd"');
    expect(h).toContain('s-n low');
    expect(h).toContain('Youth 3 of 10, down');
  });
  it('reason line text', () => {
    const f = mk();
    expect(f.studentRow(f.st({}), 'reason')).toContain('Youth 3/10, was 8/10 · LG 1/6, was 5/6');
    expect(f.studentRow(f.st({}), 'two')).toContain('Youth 3/10 · LG 1/6');
  });
  it('escapes name', () => {
    const f = mk();
    const h = f.studentRow(f.st({ firstName: '<b>' }), 'line');
    expect(h).toContain('&lt;b&gt;');
    expect(h).not.toContain('<b>');
  });
});

// Step 7 re-run (students-list 1366): the sort buttons' text-align:inherit (0,2,1) beat the right-align rule (0,2,0),
// so Gr / Youth / LG sat 25-50 px left of their values. The right-align rule now names the buttons too.
it('step 7: header sort labels right-align over their values', () => {
  expect(loadIndexHtml()).toContain('.stu-hdr>*:not(:first-child),.stu-hdr>button[aria-sort]:not(:first-child){text-align:right}');
});
