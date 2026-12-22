// January round Y8: every name search compares folded text (accents, apostrophes, spaces, dots, hyphens).
import { describe, expect, it } from 'vitest';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';
import { matchFold } from '../services/link-rules';

const NAMES = ["Sam O'Brien", 'Zoë Sample'];
const ESC = 'function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;"); }';
/** Only Sam for "obrien", only Zoë for "zoe": the two checks every search below gets. */
const onlySam = (s: string) => { expect(s).toMatch(/Brien/i); expect(s).not.toContain('Sample'); };
const onlyZoe = (s: string) => { expect(s).toContain('Zoë'); expect(s).not.toMatch(/Brien/i); };
const both = (run: (q: string) => string) => { onlySam(run('obrien')); onlyZoe(run('zoe')); };
const row = (name: string) => ({ dataset: { name: name.toLowerCase() }, style: { display: '' } });
const shown = (rows: { dataset: { name: string }; style: { display: string } }[]) => rows.filter((r) => r.style.display === '').map((r) => r.dataset.name);

const { _foldName, _matchesQuery } = loadFns(['_foldName', '_matchesQuery'], '', ['_foldName', '_matchesQuery']);

describe('Y8 the one match helper', () => {
  it.each([["Sam O'Brien", 'obrien'], ['Sam O’Brien', "o'brien"], ["Sam O'Brien", 'o brien'], ['Zoë Sample', 'zoe'], ['Mary Jane Dummyton', 'mary jane'], ['Mary-Jane Dummyton', 'maryjane d']])('%s is found by %s', (n, q) => expect(_matchesQuery(n, q)).toBe(true));
  it('blank or punctuation shows all; a wrong word hides', () => {
    expect(_matchesQuery('Zoë Sample', '  ')).toBe(true); expect(_matchesQuery('Zoë Sample', "'")).toBe(true); expect(_matchesQuery('Zoë Sample', 'zoe x')).toBe(false);
  });
  it('the client folds as the server does', () => { for (const s of ["O'Brien", 'O’Brien', 'Zoë', 'Mary-Jane', 'St. John']) expect(_foldName(s)).toBe(matchFold(s)); });
});

describe('Y8 each search with its own filter', () => {
  it('Check-in list (_lkFilter)', () => {
    const { _lkFilter } = loadFns(['_lkFilter']);
    both((q) => _lkFilter(NAMES.map((name) => ({ name })), { search: q }).map((p: any) => p.name).join());
  });
  it('youth picker (_lkYouthFilter)', () => {
    const { _lkYouthFilter } = loadFns(['_lkYouthFilter']);
    both((q) => _lkYouthFilter(NAMES.map((name, i) => ({ personId: 'p' + i, name })), q, '', {}).map((p: any) => p.name).join());
  });
  it('"I am" list', () => {
    const { _lkIamListHtml } = loadFns(['_lkIamListHtml'], `${ESC} var S = { user: { role: 'admin' } }; var LINK = {};`);
    both((q) => _lkIamListHtml(q, NAMES.map((fullName, i) => ({ id: 'l' + i, fullName }))));
  });
  it('Connect leader cards, rows and the not-connected box (_csLeaderQ)', () => {
    const card = (name: string, rows: any[]) => ({ ...row(name), querySelectorAll: () => rows });
    const stud = (name: string) => ({ ...row(name), hit: false, offsetTop: 0, classList: { toggle(_c: string, on: boolean) { (this as any).on = on; } }, closest: () => null });
    const cards = [card("Sam O'Brien", []), card('Zoë Sample', [])], un = NAMES.map(row), studs = [stud('Zoë Sample')];
    const holder = card('Lee Codeman', studs);
    const ub = { classList: { add() {}, remove() {} }, dataset: {}, querySelectorAll: () => un };
    (globalThis as any).__csd = { querySelectorAll: () => [...cards, holder], getElementById: () => ub };
    const g = loadFns(['_csLeaderQ', '_csLeaderShows'], `var _aS = {}; var document = globalThis.__csd; function _syncConnectThumb() {}`);
    g._csLeaderQ('obrien');
    expect(shown(cards)).toEqual(["sam o'brien"]);
    expect(shown(un)).toEqual(["sam o'brien"]);
    g._csLeaderQ('zoe');
    expect(shown(cards)).toEqual(['zoë sample']);
    expect(holder.style.display).toBe(''); // a student on the card matched
    expect((studs[0]!.classList as any).on).toBe(true);
    g._csLeaderQ("'"); // punctuation is an empty search: everyone, nothing highlighted
    expect(shown(cards)).toHaveLength(2);
    expect(shown(un)).toHaveLength(2);
    expect((studs[0]!.classList as any).on).toBe(false);
  });
  it('Connect "Add Students" (filterPicker), grade still searchable', () => {
    const E: any = { q: '', html: '' };
    (globalThis as any).__pick = E;
    const { filterPicker } = loadFns(['filterPicker'], `${ESC} var __E = globalThis.__pick; var _pickerCtx = null;
      var window = { _pickerPool: [{ id: 'a', firstName: 'Sam', lastName: "O'Brien", grade: 9 }, { id: 'b', firstName: 'Zoë', lastName: 'Sample', grade: 8 }], _pickerGrades: new Set() };
      var document = { getElementById: (id) => (id === 'picker-q' ? { value: __E.q } : { set innerHTML(h) { __E.html = h; } }) };
      function pickerRow(s) { return s.firstName + ' ' + s.lastName + ';'; } function _pickByOwnGradeFirst() { return 0; }`);
    const run = (q: string) => { E.q = q; filterPicker(); return E.html; };
    both(run);
    onlyZoe(run('zoe 8'));
    expect(run("'")).toContain('No students found'); // as an empty search: these have no gender, so the default list is empty
  });
  it('prayer picker', () => {
    const E: any = { q: '', html: '' };
    (globalThis as any).__pray = E;
    const { _prayerFilterStudents } = loadFns(['_prayerFilterStudents'], `${ESC} var __E = globalThis.__pray;
      var Cache = { getStale: () => [{ id: 'a', firstName: 'Sam', lastName: "O'Brien", grade: 9 }, { id: 'b', firstName: 'Zoë', lastName: 'Sample', grade: 8 }] };
      var document = { getElementById: (id) => (id === 'pr-student-q' ? { value: __E.q } : { set innerHTML(h) { __E.html = h; } }) };
      function _gradeWord() { return 'Gr'; }`);
    const run = (q: string) => { E.q = q; _prayerFilterStudents(); return E.html; };
    both(run);
    expect(run("'")).toBe('');
  });
  it('leader search on a student (sdLeaderSearch)', () => {
    const E: any = { q: '', html: '' };
    (globalThis as any).__sd = E;
    const { sdLeaderSearch } = loadFns(['sdLeaderSearch'], `${ESC} var __E = globalThis.__sd;
      function sdEligibleLeaders() { return [{ id: 'a', fullName: "Sam O'Brien" }, { id: 'b', fullName: 'Zoë Sample' }]; } function _syncConnectThumb() {}
      var document = { getElementById: (id) => (id === 'sd-lq' ? { value: __E.q } : { set innerHTML(h) { __E.html = h; } }) };`);
    both((q) => { E.q = q; sdLeaderSearch('s1'); return E.html; });
  });
  it('car leader ticks (_busFilterChecks)', () => {
    const rows = NAMES.map(row);
    (globalThis as any).__chk = rows;
    const { _busFilterChecks } = loadFns(['_busFilterChecks'], `var document = { querySelectorAll: () => globalThis.__chk };`);
    both((q) => { _busFilterChecks('x', q); return shown(rows).map((n) => (n.startsWith('zo') ? 'Zoë Sample' : "Sam O'Brien")).join(); });
  });
  it('drop home consent forms (_busFormHits)', () => {
    const { _busFormHits } = loadFns(['_busFormHits']);
    both((q) => _busFormHits(NAMES.map((name) => ({ name })), q).map((r: any) => r.name).join());
  });
  it('Flows search (_lkFqHit)', () => {
    const { _lkFqHit } = loadFns(['_lkFqHit']);
    both((q) => NAMES.filter((name) => _lkFqHit({ name }, q)).join());
    const r = { name: 'Jo Lee', assignedTo: 'Anna Park' };
    expect(['jo', 'anna jo', 'lean'].map((q) => _lkFqHit(r, q))).toEqual([true, true, false]); // never across the two names
  });
  it('Consents hub (_hubSearch)', () => {
    const { _hubSearch } = loadFns(['_hubSearch', '_hubFold'], `var _ikFormName = (n) => n; var _ikClSplit = () => null;`);
    const M = { fams: NAMES.map((name) => ({ kids: [{ name }] })) };
    both((q) => _hubSearch(M, [], q).fams.map((f: any) => f.kids[0].name).join());
    expect(_hubSearch(M, [], "'")).toBeNull();
    expect(_hubSearch(M, [], 'Sample, Zoe').fams).toHaveLength(1);
  });
  it('Connection Audit people and the Add leader toast use the same helper', () => {
    const src = loadIndexHtml();
    expect(src).toContain('list=m.people.filter(p=>_matchesQuery(p.name,PF.q));');
    expect(src).toContain('!_matchesQuery(name, _aS.lq)');
  });
});
