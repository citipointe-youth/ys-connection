// L4 T11 (HC-X2, DS-X2, DS-Q8, DS-Q11, HC-?6 C, HC-?8 A, IP-Q6, Y-?5 B, VA-R3): calm Home.
import { describe, expect, it, vi } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const SRC = loadIndexHtml();
const HOME = extractFn(SRC, '_renderHomeInner');
const HERO = extractFn(SRC, '_homeHeroHtml'); // the hero builder: shared by the quad Home and the Student leader Home
const ST = (grade: number, svc: number) => ({ grade, svcAttended: svc, svcTotal: 4, grpAttended: 0, grpTotal: 0, prevSvcAttended: 0, prevSvcTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0 });
const TRENDS = { byGrade: [{ grade: 10, averageAttendance: 5 }, { grade: 11, averageAttendance: 7 }, { grade: 12, averageAttendance: 9 }], byQuad: [{ quad: 'senior-girls', averageAttendance: 21 }], ministry: { averageAttendance: 40 } };
const LG = { overall: { current: { avgPerWeek: 30 }, previous: { avgPerWeek: 20 } }, byGrade: [
  { grade: 10, current: { avgPerWeek: 1 }, previous: { avgPerWeek: 2 } }, { grade: 11, current: { avgPerWeek: 3 }, previous: { avgPerWeek: 4 } }] };
function nums() {
  return loadFns(['_homeNums', '_hGradeAvg', '_hQuadAvg'], `function _quadOf(u) { return u.quad || null; }`);
}

describe('L4 T11 calm Home', () => {
  it('flat hero, Trends icon-only, grade control inside the hero', () => {
    expect(HOME).not.toContain('linear-gradient(150deg');
    expect(HERO).toContain('<div class="hero">'); expect(HOME).toContain('_homeHeroHtml(');
    // L3-10: the name shows only for a quad-scoped login, behind _quadOf( (42240976 removed it for everyone).
    expect(HERO.split('u.displayName')).toHaveLength(2);
    expect(HERO).toContain('const heroName = quad ? `<div');
    expect(HERO).toContain("${esc(u.displayName)}</div>` : '';");
    expect(HERO).toMatch(/onclick="go\('trends'\)"[^>]*>Trends ›<\/button>/); // T1: text button beside Prev term
    const hero = HERO;
    expect(HERO).toContain("const gsb = _gsBar('home');"); expect(hero).toContain('gsb'); // L3-10: the call moved above the hero so the name can share its row
  });
  it('L3-10: the hero row holds the name (ellipsis) then the chips; no name when the login is not quad-scoped', () => {
    const f = loadFns(['_quadOf'], 'var S = { user: null };');
    const name = (u: any) => { const heroName = f._quadOf(u) ? 'NAME:' + u.displayName : ''; return heroName; };
    expect(name({ role: 'quad', quad: 'junior-girls', displayName: 'Junior Girls' })).toBe('NAME:Junior Girls');
    expect(name({ role: 'oversight', quad: 'senior-guys', displayName: 'Sample Dummyton' })).toBe('NAME:Sample Dummyton');
    expect(name({ role: 'oversight', quad: null, displayName: 'Sample Dummyton' })).toBe('');
    expect(name({ role: 'admin', quad: null, displayName: 'Sample Dummyton' })).toBe('');
    expect(name({ role: 'leader', displayName: 'Sample Dummyton' })).toBe('');
    const hero = HERO.slice(HERO.indexOf('const gsb = _gsBar'), HERO.indexOf('body += `<table'));
    for (const css of ['margin:0 0 var(--s2)', 'min-width:0', 'flex:1 1 0', 'flex:none', 'overflow:hidden', 'white-space:nowrap', 'text-overflow:ellipsis', 'font-family:var(--font-display);font-weight:700', 'font-size:var(--f-17)']) expect(hero).toContain(css);
    expect(hero.indexOf('${heroName}')).toBeLessThan(hero.indexOf('${gsb}')); // name first, chips after (operator 8 Dec)
    expect(hero).not.toContain('text-align:right');
    expect(hero).toContain(': gsb);'); // no chips and no name: the hero is as it was; chips only: just the chips
    expect(hero).not.toContain('icN('); // no icon
  });
  it('slot under hero, then the attention line', () => {
    const i = HOME.indexOf('/*NEWP-HOOK*/');
    expect(HOME.indexOf('_homeHeroHtml(')).toBeLessThan(i);
    expect(HOME.slice(i, i + 100)).toContain('_busNewPeopleCard()'); // L5 T1: the np-slot div sits first on this line
    expect(i).toBeLessThan(HOME.indexOf('_attnSlot('));
    expect(i).toBeLessThan(HOME.indexOf("const followup"));
    expect((SRC.match(/\/\*NEWP-HOOK\*\//g) || []).length).toBe(1);
  });
  it('no notices on Home', () => {
    expect(HOME).not.toContain('_noticeHomeHtml');
    expect(HOME).not.toContain("'/notices'");
  });
  it('T4: a birthday row reads "Name Gr 9"; the Not seen lists stay name only; the quad list carries the grade', () => {
    const f = loadFns(['_followupListHtml', '_scopedWeeklyBirthdays', '_bdayWhen', '_nextBirthday', '_fmtUpcoming'], `const esc = (x) => String(x); const dncChip = () => ''; const phoneLink = () => ''; const _hasAttended = () => true; const _isBirthdayInWeek = () => true;`);
    const kids = [{ fullName: 'Sample Dummyton', firstName: 'Sample', grade: 9 }, { fullName: 'Codeman Two', firstName: 'Codeman' }];
    const bd = f._followupListHtml('Birthdays Next 7 Days', kids, 'none', true, '<b>All</b>');
    expect(bd).toContain('Sample Dummyton <small>Gr 9</small>');
    expect(bd).toContain('<small>2</small></span><b>All</b></div>'); // count, then the heading row's button
    expect(bd).not.toContain('Codeman Two <small>'); // no grade on file: nothing after the name
    expect(f._followupListHtml('Not Seen', kids, 'none')).not.toContain('Gr 9');
    expect(f._followupListHtml('Not seen', [], 'Everyone was seen')).toBe('<div class="hs"><div class="hs-h"><span class="g"><span role="heading" aria-level="2">Not seen</span></span><small>Everyone was seen</small></div></div>'); // empty: one line
    const q = f._scopedWeeklyBirthdays([{ id: 1, firstName: 'Sample', lastName: 'Dummyton', grade: 9, dateOfBirth: '2010-12-12' }]);
    expect(q[0].grade).toBe(9);
    // "Mon (6th)" sits before the phone, on Birthdays only.
    vi.useFakeTimers({ now: new Date(2027, 8, 1) }); // Wed 1 Sep 2027
    try {
      const day = (d: number) => f._followupListHtml('B', [{ fullName: 'S D', dateOfBirth: `2010-09-${String(d).padStart(2, '0')}` }], 'none', true);
      for (const [d, t] of [[1, 'Wed (1st)'], [2, 'Thu (2nd)'], [3, 'Fri (3rd)'], [6, 'Mon (6th)'], [11, 'Sat (11th)'], [13, 'Mon (13th)'], [22, 'Wed (22nd)']] as const) expect(day(d)).toContain(`</span><small class="bd-when">${t}</small>`);
      expect(f._followupListHtml('Not seen', [{ fullName: 'S D', dateOfBirth: '2010-09-06' }], 'none')).not.toContain('bd-when');
    } finally { vi.useRealTimers(); }
  });
  it('T5 quad order: tiles row, Follow Up, New people, Needs attention, Birthdays, Attendance table (one .home-grid; one column on a phone)', () => {
    const q = HOME.slice(HOME.indexOf('if (quad) {'), HOME.indexOf('} else if (stats && wide)'));
    expect(q).toContain('class="home-grid"');
    expect(HOME.indexOf('_homeTilesRow(u)')).toBeLessThan(HOME.indexOf('const followup'));
    expect(q).toContain('${nn}${followup}${np}${attn}'); // End of night cards, Follow Up, then New people, then Needs attention
    expect(q.indexOf('${nn}${followup}${np}${attn}')).toBeLessThan(q.indexOf("'Birthdays Next 7 Days'"));
    expect(q.indexOf("'Birthdays Next 7 Days'")).toBeLessThan(q.indexOf('_homeAttTbl('));
    expect(q.indexOf('_homeAttTbl(')).toBeLessThan(q.indexOf('Connection by grade'));
  });
  it('T5 admin/oversight order: tiles row, quick tiles, Follow Up, New people, Needs attention, Connection, Youth by quad, Lifegroups by quad', () => {
    const at = (x: string) => { const i = HOME.indexOf(x); expect(i, x).toBeGreaterThan(-1); return i; };
    const order = ['_homeTilesRow(u)', 'class="qa-grid"', 'if (!quad) body += nn + followup + np + attn;', "aria-label=\"Connection by grade\">Connection by grade ' + connTip", "' by quad</div><div style=\"display:grid", "L('smallGroupPlural') + ' by quad</div>"].map(at);
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(HOME).not.toContain('if (!quad) body += followup;');
  });
  it('T2: the lifegroup tiles are the same _hAttTile as Youth, with one flat list of short names', () => {
    const lg = HOME.slice(HOME.indexOf("L('smallGroupPlural') + ' by quad</div>"));
    expect(lg).toContain('_hAttTile(quadLabel(q.quad), [], q.current.avgPerWeek');
    expect(lg).toContain('rowLabel: L(');
    const f = loadFns(['_hLgFlatRows'], `const esc = (x) => String(x); const lgDisplayName = (n) => n.replace('YS - ', '');`);
    const q = { grades: [{ grade: 7, lifegroups: [{ name: 'YS - G7 Friday', current: { uniqueAttenders: 13, avgPerWeek: 8 } }] }, { grade: 8, lifegroups: [{ name: 'YS - G8 Sunday', current: { uniqueAttenders: 2, avgPerWeek: 2 } }] }] };
    const h = f._hLgFlatRows(q, [7, 8]);
    expect(h).toContain('G7 Friday'); expect(h).toContain('13 seen · 8 weekly'); expect(h).not.toContain('YS - ');
    expect(h.indexOf('G7 Friday')).toBeLessThan(h.indexOf('G8 Sunday'));
    expect(f._hLgFlatRows({ grades: [] }, [7])).toContain('No lifegroups ran this term');
  });
  it('admin, grade 10 picked: group tile weekly comes from the grade-10 students; whole-group lifegroups hide (review-L4 #4)', () => {
    const grp = HOME.slice(HOME.indexOf("' by quad</div><div style=\"display:grid"), HOME.length);
    expect(grp).toContain('if (gs && !qStud.length) continue;');
    expect(grp).toContain('gs ? _hGradeSvcAvg(qStud) : _hQuadAvg(trends, q.quad)');
    expect(grp).toContain('if (lifegroupsOn && lgStats && !gs)');
    const f = loadFns(['_hGradeSvcAvg'], '');
    expect(f._hGradeSvcAvg([ST(10, 2), ST(10, 4)])).toBe(2); // 6 visits over 4 weeks: grade-10 weekly, not the quad's 21
  });
  it('grade 11 picked sums byGrade 11 only', () => {
    const f = nums();
    const n = f._homeNums([ST(11, 2)], TRENDS, LG, [11], { role: 'quad', quad: 'senior-girls' });
    expect(n.svcAvg).toBe(7);
    expect(n.grpAvgWk).toBe(3);
    expect(n.pGrpAvg).toBe(4);
    expect(n.svcUniq).toBe(1);
  });
  it('two grades picked sum both (T3 review #1: Home honours a multi-grade pick)', () => {
    const f = nums();
    const n = f._homeNums([ST(10, 1), ST(11, 2)], TRENDS, LG, [10, 11], { role: 'quad', quad: 'senior-girls' });
    expect(n.svcAvg).toBe(12);
    expect(n.grpAvgWk).toBe(4);
    expect(n.svcUniq).toBe(2);
    expect(f._homeNums([], TRENDS, LG, null, { role: 'quad', quad: 'senior-girls' }).svcAvg).toBe(21);
    expect(f._homeNums([], TRENDS, LG, null, { role: 'admin' }).svcAvg).toBe(40);
    // Home filters its students by every picked grade, not by one.
    expect(HOME).toMatch(/const gs = _gsGrades\(\);\s*if \(gs\) sc = sc\.filter\(s => gs\.includes\(s\.grade\)\)/);
    expect(HOME).not.toMatch(/gs\.length === 1/);
  });
  it('one header row table, bare numbers', () => {
    const f = loadFns(['_homeAttTbl', '_hGradeAvg', 'esc'], `function _gradeWord() { return 'Grade'; } function L(k) { return k === 'service' ? 'Youth' : k; } function _lgAbbr() { return 'LG'; }`);
    const h = f._homeAttTbl([ST(11, 2), ST(11, 0), ST(12, 1)], TRENDS, LG, [11, 12], true);
    expect((h.match(/<thead>/g) || []).length).toBe(1);
    expect((h.match(/<tr>/g) || []).length).toBe(3);
    expect(h).toContain('<tr><td>11</td><td>1</td><td>7</td><td>0</td><td>3</td></tr>');
    expect(h).toContain('class="att-tbl"');
    expect(f._homeAttTbl([], TRENDS, LG, [11], false)).not.toContain('LG seen');
  });
  it('no quick tiles for quad; Follow Up header has the template button', () => {
    const f = loadFns(['_homeTiles'], `function _quadOf(u) { return u.quad || null; } function quickActionItems() { return [{ id: 'prayers' }, { id: 'trends' }, { id: 'import' }]; }`);
    expect(f._homeTiles({ role: 'quad', quad: 'senior-girls' })).toEqual([]);
    expect(f._homeTiles({ role: 'oversight' }).map((x: any) => x.id)).toEqual(['prayers', 'trends']);
    expect(f._homeTiles({ role: 'admin' }).map((x: any) => x.id)).toEqual(['prayers']);
    expect(extractFn(SRC, 'renderHomeFollowup')).toContain('${changeBtn}${_smsTplBtn()}');
  });
  it('export shows Exported tick', async () => {
    (globalThis as any).__l4x = { wrote: 0, busy: null as any };
    const f = loadFns(['exportTrendsCSV'], `
      var E = globalThis.__l4x;
      var API = { get: async () => [{ grade: 11, svcAttended: 1, grpTotal: 0, grpAttended: 0 }] };
      function _lifegroupsOn() { return false; } function _gradeWord() { return 'Grade'; } function _gradeList() { return [11]; } function L(k) { return k; }
      async function _ensureXlsx() {}
      var XLSX = { utils: { aoa_to_sheet: () => ({}), book_new: () => ({}), book_append_sheet() {} }, writeFile() { E.wrote++; } };
      function busy(btn, work, o) { E.busy = o; return Promise.resolve().then(work); }
      function toast() { E.toast = true; }
    `);
    await f.exportTrendsCSV({});
    expect((globalThis as any).__l4x.wrote).toBe(1);
    expect((globalThis as any).__l4x.busy.done).toBe('Exported');
    expect(SRC).toContain('onclick="exportTrendsCSV(this)"');
  });
  it('homeReady called once after paint', () => {
    expect((HOME.match(/_homeReady\(\)/g) || []).length).toBe(1);
    expect(HOME.indexOf('_homeReady()')).toBeGreaterThan(HOME.indexOf('setApp(shell(body))'));
    expect(HOME).not.toContain('_skel(');
  });
  it('no grade-role branches or _homeViewUser left in Home', () => {
    expect(SRC).not.toContain('_homeViewUser');
    expect(HOME).not.toMatch(/role === 'grade'/);
  });
});
