// L4 T4 (RW-X1, RW-Q1-Q5, RW-B1, RW-?3, RW-?4, LT-B2, LT-B3, LT-X2, IP-?4): one student row renderer.
import { describe, expect, it } from 'vitest';
import { loadFns } from './helpers/extract-fn';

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
  it('row is a button + a separate Call/text button', () => {
    const f = mk();
    const h = f.studentRow(f.st({}), 'line');
    expect(h).toMatch(/<button type="button" class="srow[^"]*"[^>]*onclick="_stuOpen\('s1'\)"/);
    expect(h).toContain('<button type="button" class="srow-ic" aria-label="Call/text Sample Dummyton" onclick="event.stopPropagation();callSheet(\'s1\')"');
    expect(h.indexOf('srow-ic')).toBeGreaterThan(h.indexOf('</button>')); // a sibling, never nested
    expect(h).toContain('>Call/text</button>'); // 2 Jan 2027: words, not the phone icon
    expect(f.studentRow(f.st({ mobile: null, parentPhone: null }), 'line')).not.toContain('srow-ic');
  });
  it('no DOB', () => {
    const f = mk();
    for (const m of ['line', 'reason']) {
      const h = f.studentRow(f.st({}), m);
      expect(h).not.toContain('2010');
      expect(h).not.toContain('4 Mar');
    }
  });
  it('cake only in birthday week', () => {
    expect(mk().studentRow(mk().st({}), 'line')).not.toContain('data-ic="cake"');
    const f = mk({ bday: true });
    expect(f.studentRow(f.st({}), 'line')).toContain('data-ic="cake"');
    expect(f.studentRow(f.st({}), 'line')).toContain('aria-label="Birthday in the next 7 days"');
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
    expect(f.studentRow(f.st({ dnc: true }), 'reason')).toContain('c-dnc');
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
    expect(f.studentRow(f.st({}), 'reason').replace(/<[^>]+>/g, '')).toContain('Youth 3/10, was 8/10 · LG 1/6, was 5/6');
    expect(f.studentRow(f.st({}), 'reason')).not.toContain('Gr 11'); // Health and My connections show no grade, as before
  });
  it('2 Jan 2027: All is the Health row, and keeps its grade, red, arrows and last term', () => {
    const f = mk(), strip = (h: string) => h.replace(/<[^>]+>/g, '');
    expect(strip(f.studentRow(f.st({}), 'line'))).toContain('Youth 3/10, was 8/10 · LG 1/6, was 5/6');
    expect(f.studentRow(f.st({}), 'line')).toContain('<span class="s-gr">Gr 11</span>');
    expect(f.studentRow(f.st({}), 'line', { hideGr: true })).not.toContain('Gr 11');
    expect(f.studentRow(f.st({}), 'line')).toContain('class="srow two"');
  });
  it('escapes name', () => {
    const f = mk();
    const h = f.studentRow(f.st({ firstName: '<b>' }), 'line');
    expect(h).toContain('&lt;b&gt;');
    expect(h).not.toContain('<b>');
  });
});
