// T3 (7 Dec): quad Trends > Lifegroups follows the shared grade pick like Fridays.
import { describe, it, expect } from 'vitest';
import { loadIndexHtml, loadFns } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const { _lgQuadView } = loadFns(['_lgQuadView']);
const agg = (u: number, a: number, w = 2) => ({ uniqueAttenders: u, avgPerWeek: a, weeksRan: w, members: u, totalVisits: u });
const lgs = (n: string, u: number) => ({ lifegroupId: n, name: n, current: agg(u, u), previous: agg(0, 0, 0) });
const stats = {
  byGrade: [
    { grade: 7, current: agg(5, 3), previous: agg(4, 2), weekly: [{ weekStart: '2026-04-11', attended: 3 }, { weekStart: '2026-04-18', attended: 2 }], lifegroups: [lgs('Seven A', 5)] },
    { grade: 8, current: agg(6, 4), previous: agg(0, 0, 0), weekly: [{ weekStart: '2026-04-11', attended: 4 }], lifegroups: [lgs('Eight A', 6), lgs('Eight B', 1)] },
    { grade: 9, current: agg(2, 1), previous: agg(0, 0, 0), weekly: [], lifegroups: [lgs('Nine A', 2)] },
  ],
};

describe('T3 _lgQuadView', () => {
  it('sums the picked grades only (Seen, Weekly, weekly series by weekStart, flat list)', () => {
    const v = _lgQuadView(stats, [7, 8]);
    expect([v.seen, v.avg, v.pSeen, v.pAvg, v.pRan]).toEqual([11, 7, 4, 2, true]);
    expect(v.weekly).toEqual([{ weekStart: '2026-04-11', attended: 7 }, { weekStart: '2026-04-18', attended: 2 }]);
    expect(v.groups.map((g: any) => g.name)).toEqual(['Eight A', 'Seven A', 'Eight B']);
  });
  it('one grade, and a pick with no data', () => {
    expect(_lgQuadView(stats, [9]).seen).toBe(2);
    const e = _lgQuadView(stats, [12]);
    expect([e.seen, e.groups.length, e.weekly.length, e.pRan]).toEqual([0, 0, 0, false]);
  });
  it('renderTrends quad branch uses the shared pick, a Weekly Attendance card and no By Grade', () => {
    const grp = HTML.slice(HTML.indexOf('Lifegroups tab'), HTML.indexOf('// VA-R3: the button shows Exported'));
    const q = grp.slice(grp.indexOf('if (_quadOf(u) || lq) {'), grp.indexOf('} else {\n      const oc'));
    expect(q).toContain('_vgGrades() || quadGrades(u.quad)');
    expect(q).toContain('_vgBar()');
    expect(q).toContain('Weekly Attendance</div>');
    expect(q).toContain('_lgGroupRow');
    expect(q).not.toContain('By Grade');
  });
});
