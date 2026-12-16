// r22 U1 (RV2): Trends fixes, Home Import tile, My Connections restyle.
import { describe, it, expect } from 'vitest';
import { loadIndexHtml, extractFn, loadFns } from './helpers/extract-fn';

const html = loadIndexHtml();

function trends(sessions: string[], noTerm = false) {
  const prelude = `
    var S = { user: { role: 'admin' }, page: 'trends', settings: { ministryConfig: { modules: {} } } };
    let _trTab = 'svc'; var out = '';
    const TREND_PATHS = ['/students', '/overview', '/trends', '/lifegroups/stats'];
    var data = {
      '/students': [], '/overview': {},
      '/trends': { terms: ${noTerm ? '{}' : "{ current: { startDate: '2026-10-03', endDate: '2026-10-10' } }"},
        ministry: { uniqueAttenders: 335, averageAttendance: 247, prevUniqueAttenders: 300, prevAverageAttendance: 206,
          peakAttendance: 264, recentTrend: 'stable',
          sessions: ${JSON.stringify(sessions)}.map((d, i) => ({ sessionDate: d, totalAttended: 230 + i, totalPresent: 240, isOutlier: false })) } },
      '/lifegroups/stats': { overall: { current: { uniqueAttenders: 5, avgPerWeek: 4, weeksRan: 1 }, previous: { weeksRan: 0 },
        weekly: [{ weekStart: '2026-10-03', attended: 4 }] }, byQuad: [] },
    };
    var Cache = { get: (p) => (p in data ? data[p] : null), getStale: (p) => (p in data ? data[p] : null) };
    function _revalidateTrends() {} function _allCached() { return true; }
    function setApp(h) { out = h; } function shell(x) { return x; }
    function L(k) { return k; } function esc(x) { return String(x); } function icS() { return ''; }
    function _gradeList() { return []; } function quadLabel(q) { return q; }
    function setTab(t) { _trTab = t; } function html() { return out; }`;
  return loadFns(['renderTrends', '_trLeaderQuad', '_trendPaths', 'colChart', 'trendBadge', 'statCard', 'fmtDay', 'fmtDM', '_fridayLabel'], prelude,
    ['renderTrends', 'setTab', 'html']);
}

describe('Trends (RV2 A)', () => {
  it('SEEN prev reads prevUniqueAttenders', async () => {
    const t = trends(['2026-10-09', '2026-10-16']);
    await t.renderTrends();
    expect(t.html()).toContain('prev: 300');
    expect(html).not.toContain('prevSeenAttenders');
  });

  it('the term label shows the first and last service dates, not week starts', async () => {
    const t = trends(['2026-10-09', '2026-10-16']);
    await t.renderTrends();
    expect(t.html()).toMatch(/Fri 9 Oct( 2026)? – Fri 16 Oct/);
    expect(t.html()).not.toContain('Sat 3 Oct');
  });

  it('no sessions and no term: the label says "this term" once', async () => {
    const t = trends([], true);
    await t.renderTrends();
    expect(t.html()).toContain('Whole-ministry service attendance · this term</div>');
    expect(t.html()).not.toContain('this term (this term)');
  });

  it('plain wording; the Stable badge only shows with 4+ services', async () => {
    const t2 = trends(['2026-10-09', '2026-10-16']);
    await t2.renderTrends();
    expect(t2.html()).toContain('2 Fridays this term · average 247 · highest 264');
    expect(t2.html()).not.toContain('tr-st');
    expect(t2.html()).not.toContain('valid services');
    const t4 = trends(['2026-09-25', '2026-10-02', '2026-10-09', '2026-10-16']);
    await t4.renderTrends();
    expect(t4.html()).toContain('tr-st');
  });

  it('Lifegroups bars are labelled by their Friday', async () => {
    const t = trends(['2026-10-09']);
    t.setTab('grp');
    await t.renderTrends();
    expect(t.html()).toContain('>9/10<');
    expect(t.html()).not.toContain('>3/10<');
  });

  it('bars are capped at 28px and centred', () => {
    expect(html).toMatch(/\.ccol-bar\{[^}]*max-width:28px/);
    expect(html).toMatch(/\.ccol\{[^}]*align-items:center/);
  });
});

describe('Import tile (RV2 B)', () => {
  const nav = (role: string, mods: { prayers: boolean; bus: boolean }) => loadFns(
    ['moreItems', '_navSlots', '_navItemsBase', 'navItems', 'quickActionItems', '_homeTiles'],
    `var S = { user: { role: '${role}' }, settings: { ministryConfig: { modules: {} } } };
     function L(k) { return k; } function _prayersOn() { return ${mods.prayers}; } function _busOn() { return ${mods.bus}; }
     function _nyOn() { return false; } function _linkOn() { return false; }`,
    ['moreItems', 'navItems', '_homeTiles']);
  const ids = (xs: any[]) => xs.map((x) => x.id);

  for (const role of ['admin', 'oversight']) {
    it(`${role}: no Import tile on Home, but navItems (the sidebar the console clicks) keeps Import`, () => {
      const n = nav(role, { prayers: true, bus: true });
      expect(ids(n._homeTiles({ role }))).not.toContain('import');
      // L4 T8: Students is a nav tab now, not a Home quick tile
      expect(n.navItems().find((x: any) => x.id === 'import')).toMatchObject({ id: 'import', label: 'Import' });
    });
  }

  it("oversight's More sheet always has Import, and an oversight always gets More; admin's has no Import", () => {
    expect(nav('oversight', { prayers: true, bus: true }).moreItems().find((x: any) => x.id === 'import'))
      .toMatchObject({ label: 'Import', open: "go('import')" });
    expect(ids(nav('oversight', { prayers: true, bus: false }).moreItems())).toEqual(['prayers', 'import']);
    expect(ids(nav('oversight', { prayers: false, bus: false }).moreItems())).toEqual(['import']);
    for (const m of [{ prayers: false, bus: false }, { prayers: true, bus: false }, { prayers: false, bus: true }])
      expect(nav('oversight', m).navItems().find((x: any) => x.id === 'more'), JSON.stringify(m)).toMatchObject({ action: 'openMore()' });
    expect(nav('oversight', { prayers: false, bus: false }).navItems().filter((x: any) => x.id === 'import')).toHaveLength(1);
    expect(ids(nav('admin', { prayers: true, bus: true }).moreItems())).not.toContain('import');
  });

  it('the import route and the drop-zone ids are unchanged', () => {
    expect(html).toContain("else if (p==='import') await renderImport();");
    expect(html).toContain('<div id="drop-zone"');
  });
});
// L4 T7: the My Connections restyle tests went with renderMyStudents (now a Students view, l4-students.spa).
