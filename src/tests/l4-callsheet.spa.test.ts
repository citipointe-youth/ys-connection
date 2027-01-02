// L4 T5 (RW-Q4, RW-?2 B, LT-Q3 amended, Y-?8 A): the call-or-message sheet with both numbers, DNC first.
import { describe, expect, it } from 'vitest';
import { loadFns } from './helpers/extract-fn';

const FNS = ['callSheet', '_callSheetHtml', '_callRowHtml', '_smsGreeting', '_smsTplFirst', '_stuFind', '_smsHref', '_fillSmsTemplate', 'dncBanner', 'callPhone', 'studentRow', '_streamQual', '_lgAbbr', 'dncChip'];
function mk(tpl: string | null = null) {
  return loadFns(FNS, `
    var __m = { html: '', tplCalls: 0 }; var _callNames = {};
    var _sS = { students: [], mine: [] };
    var Cache = { getStale: () => null };
    function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
    function modal(h) { __m.html = h; }
    function closeModal() {}
    function fmtPhone(p) { return 'F' + p; }
    function icS(k) { return '<svg data-ic="' + k + '"></svg>'; }
    function L(k) { return k === 'service' ? 'Youth' : 'Lifegroup'; }
    function _lifegroupsOn() { return true; }
    function _isBirthdayInWeek() { return false; }
    function _myCustomSmsTemplate() { return ${JSON.stringify(tpl)}; }
    function openSmsTemplate() { __m.tplCalls++; }
  `, [...FNS, '__m', '_sS', '_callNames']);
}
const S1 = { id: 's1', firstName: 'Sample', lastName: 'Dummyton', mobile: '0400000001', parentPhone: '0400000002', parentName: 'Pat <Dummyton>', dnc: false,
  svcAttended: 1, svcTotal: 2, prevSvcAttended: 0, prevSvcTotal: 0, grpAttended: 0, grpTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0 };

describe('L4 T5 call sheet', () => {
  it('both numbers, Mobile first', () => {
    const f = mk();
    const h = f._callSheetHtml(S1);
    expect((h.match(/class="call-row"/g) || []).length).toBe(2);
    expect(h.indexOf('Mobile')).toBeLessThan(h.indexOf('Parent'));
    expect(h.indexOf('F0400000001')).toBeLessThan(h.indexOf('F0400000002'));
    expect(h).toContain('href="tel:0400000001"');
  });
  it('Edit phone number top right edits in the popup (2 Jan 2027); none for a DNC student', () => {
    const h = mk()._callSheetHtml(S1);
    expect(h).toContain(`onclick="_csEdit('s1')">Edit phone number</button>`);
    expect(h.indexOf('Edit phone')).toBeLessThan(h.indexOf('call-row'));
    expect(mk()._callSheetHtml({ ...S1, dnc: true })).not.toContain('Edit phone');
  });
  it('callSheet finds the student and opens the sheet', () => {
    const f = mk();
    f._sS.students.push(S1);
    f.callSheet('s1');
    expect(f.__m.html).toContain('call-row');
  });
  it('links never close the sheet synchronously (Reduce Motion would detach the <a> before it navigates, T5 #1)', () => {
    const h = mk('Hi <first name>')._callSheetHtml(S1);
    const links = h.match(/<a [^>]*>/g) || [];
    expect(links.length).toBeGreaterThan(0);
    for (const l of links) expect(l).toContain('onclick="setTimeout(closeModal)"');
  });
  it('T5 nit 6: no numbers -> no sheet; quote/amp in name keeps the href; DNC via callSheet keeps its buttons', () => {
    const f = mk();
    f._sS.students.push({ ...S1, id: 's2', mobile: null, parentPhone: null });
    f.callSheet('s2');
    expect(f.__m.html).toBe('');
    const h = mk('Hi <first name> & "co"')._callSheetHtml({ ...S1, firstName: "O'Dummy" });
    const m = h.match(/href="(sms:[^"]*)"[^>]*>Msg template</);
    expect(decodeURIComponent(m![1].replace(/&amp;/g, '&'))).toContain(`Hi O'Dummy & "co"`);
    const g = mk();
    g._sS.students.push({ ...S1, dnc: true });
    g.callSheet('s1');
    expect(g.__m.html).toContain('Do not contact');
    expect((g.__m.html.match(/class="call-row"/g) || []).length).toBe(2);
  });
  it('dnc warning first', () => {
    const h = mk()._callSheetHtml({ ...S1, dnc: true });
    expect(h).toContain('Do not contact');
    expect(h.indexOf('Do not contact')).toBeLessThan(h.indexOf('Mobile'));
  });
  it('no numbers -> no icon', () => {
    const f = mk();
    expect(f.studentRow({ ...S1, mobile: null, parentPhone: null }, 'line')).not.toContain('srow-ic');
    expect(f.studentRow(S1, 'line')).toContain('srow-ic');
  });
  it('template saved -> one press', () => {
    const h = mk('Hi <first name>, see you Friday')._callSheetHtml(S1);
    const m = h.match(/href="(sms:[^"]*)"[^>]*>Msg template</);
    expect(m).toBeTruthy();
    expect(decodeURIComponent(m![1])).toContain('Hi Sample, see you Friday');
  });
  it('no template -> popup', () => {
    const f = mk();
    const h = f._callSheetHtml(S1);
    expect(h).toMatch(/onclick="_smsTplFirst\('0400000001'\)">Msg template</);
    f._smsTplFirst('0400000001');
    expect(f.__m.tplCalls).toBe(1);
  });
  it('no Copy; callPhone keeps its signature with the same row', () => {
    const f = mk();
    expect(f._callSheetHtml(S1)).not.toContain('Copy');
    f.callPhone('0400 000 003', 'Sample', false);
    expect(f.__m.html).toContain('class="call-row"');
    expect(f.__m.html).not.toContain('Message Custom');
    expect(f.__m.html).not.toContain('Cancel');
  });
  it('T11: the parent row label shows the parent name; no name, no dot', () => {
    const h = mk()._callSheetHtml(S1);
    expect(h).toContain('<b>Parent · Pat &lt;Dummyton&gt;</b>');
    expect(mk()._callSheetHtml({ ...S1, parentName: null })).toContain('<b>Parent</b>');
  });
  const href = (h: string, n: number) => decodeURIComponent((h.match(/href="(sms:[^"]*)"[^>]*>Msg template</g) || [])[n]!.match(/href="([^"]*)"/)![1]!.replace(/&amp;/g, '&'));
  it('T12/T13: <first name> is the recipient (parent on the parent row, student on the mobile row); the other two are fixed', () => {
    const h = mk('Hi <first name>|<STUDENT name>|<Parent Name>')._callSheetHtml({ ...S1, firstName: 'Sam', parentName: 'Pat Dummyton' });
    expect(href(h, 0)).toContain('Hi Sam|Sam|Pat');
    expect(href(h, 1)).toContain('Hi Pat|Sam|Pat');
  });
  it('T12: no parent name -> the parent row falls back to the student; <parent name> is empty', () => {
    const h = mk('Hi <first name>|<student name>|<parent name>.')._callSheetHtml({ ...S1, firstName: 'Sam', parentName: null });
    expect(href(h, 1)).toContain('Hi Sam|Sam|.');
  });
  it('T13: the popup route fills the same names; callPhone with one name = student only', () => {
    const f = mk();
    f._callSheetHtml({ ...S1, firstName: 'Sam', parentName: 'Pat Dummyton' });
    expect(f._callNames['0400000002']).toEqual({ first: 'Pat', student: 'Sam', parent: 'Pat' });
    expect(f._fillSmsTemplate('<first name>/<student name>/<parent name>', 'Sam')).toBe('Sam/Sam/');
    f.callPhone('0400000009', 'Lee', true);
    expect(f._callNames['0400000009']).toEqual({ first: 'Lee', student: 'Lee', parent: '' });
  });
  it('T13: the template popup names all three placeholders', () => {
    const f = loadFns(['openSmsTemplate'], `var __m = { html: '' }; var _smsTplThen = null;
      function getMyLeaderId() { return 'L1'; } function _myCustomSmsTemplate() { return null; }
      function esc(s) { return String(s).replace(/</g, '&lt;').replace(/>/g, '&gt;'); } function modal(h) { __m.html = h; }`, ['openSmsTemplate', '__m']);
    f.openSmsTemplate();
    expect(f.__m.html).toMatch(/&lt;first name&gt;[^]*&lt;student name&gt;[^]*&lt;parent name&gt;/);
  });
  it('escapes parent name', () => {
    const h = mk()._callSheetHtml(S1);
    expect(h).toContain('Pat &lt;Dummyton&gt;');
    expect(h).not.toContain('<Dummyton>');
  });
});
