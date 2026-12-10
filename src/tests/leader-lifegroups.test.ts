// Leaders Discipleship lane B (spec 6.3-6.10, tests d, e, f): the pure builder and lifegroupQuads. Fictional names only.
import { describe, it, expect } from 'vitest';
import { lifegroupQuads } from '../services/access-control';
import { buildLeaderLifegroups } from '../services/leader-lifegroups';
import type { LifegroupLeaderAttendance } from '../core/entities/attendance';

describe('lifegroupQuads', () => {
  it('Junior / Senior words give their band, girls/guys their gender, none gives both', () => {
    expect(lifegroupQuads('Junior Girls - Sample')).toEqual(['g79']);
    expect(lifegroupQuads('Senior Mixed - Sample').sort()).toEqual(['b1012', 'g1012']);
    expect(lifegroupQuads('Wednesday Dummyton').sort()).toEqual(['b1012', 'b79', 'g1012', 'g79']);
  });
  it('a Grade N name falls to the quads of that gender and band', () => {
    expect(lifegroupQuads('Grade 9 Guys - Dummyton')).toEqual(['b79']);
    expect(lifegroupQuads('Grade 9-10 Girls - Sample').sort()).toEqual(['g1012', 'g79']);
  });
});

const L = (id: string, gender: string | null, grades: number[]) => ({ id, name: `Leader ${id}`, gender, grades });
const G = (id: string, name: string) => ({ id, name });
const R = (leaderId: string, lifegroupId: string, weekStart: string, attended: boolean): LifegroupLeaderAttendance =>
  ({ leaderId, lifegroupId, weekStart, attended });
const W = (n: number) => `2026-03-${String(n).padStart(2, '0')}`;
const build = (o: Partial<Parameters<typeof buildLeaderLifegroups>[0]> & { rows: LifegroupLeaderAttendance[] }) =>
  buildLeaderLifegroups({ lifegroups: [], leaders: [], q: null, ...o });
const row = (r: ReturnType<typeof build>, id: string) => r.leaders.find((l) => l.leaderId === id)!;

describe('buildLeaderLifegroups: week de-dup (d)', () => {
  it('counts a week once for Overall, not once per group', () => {
    const r = build({
      lifegroups: [G('A', 'Alpha'), G('B', 'Beta')], leaders: [L('l1', 'female', [9])],
      rows: [R('l1', 'A', W(7), true), R('l1', 'B', W(7), false), R('l1', 'B', W(14), false), R('l1', 'B', W(21), true)],
    });
    const l = row(r, 'l1');
    const cell = (g: string) => l.cells.find((c) => c.lifegroupId === g)!;
    expect([cell('A').attended, cell('A').met]).toEqual([1, 1]);
    expect([cell('B').attended, cell('B').met]).toEqual([1, 3]);
    expect(l.overall).toEqual({ met: 3, attended: 2 });
  });
  it('attending both groups the same week counts that week once', () => {
    const r = build({
      lifegroups: [G('A', 'Alpha'), G('B', 'Beta')], leaders: [L('l1', 'female', [9])],
      rows: [R('l1', 'A', W(7), true), R('l1', 'B', W(7), true)],
    });
    expect(row(r, 'l1').overall).toEqual({ met: 1, attended: 1 });
  });
});

describe('buildLeaderLifegroups: missed in a row (e)', () => {
  const streak = (marks: boolean[]) => {
    // newest first in the input list: weeks descend from W(28)
    const rows = marks.map((a, i) => R('l1', 'A', W(28 - 7 * i), a));
    return row(build({ lifegroups: [G('A', 'Alpha')], leaders: [L('l1', 'female', [9])], rows }), 'l1');
  };
  it('miss, miss, miss, attend -> 3 and flagged', () => expect(streak([false, false, false, true])).toMatchObject({ missedInARow: 3, flagged: true }));
  it('miss, miss, attend -> 2, not flagged', () => expect(streak([false, false, true])).toMatchObject({ missedInARow: 2, flagged: false }));
  it('four misses -> 4', () => expect(streak([false, false, false, false])).toMatchObject({ missedInARow: 4, flagged: true }));
  it('attending B while A was missed the same week ends the streak', () => {
    const r = build({
      lifegroups: [G('A', 'Alpha'), G('B', 'Beta')], leaders: [L('l1', 'female', [9])],
      rows: [R('l1', 'A', W(28), false), R('l1', 'A', W(21), false), R('l1', 'B', W(21), true), R('l1', 'A', W(14), false), R('l1', 'A', W(7), true)],
    });
    expect(row(r, 'l1').missedInARow).toBe(1);
  });
  it('weeks with no row are not counted', () => {
    const r = build({ lifegroups: [G('A', 'Alpha')], leaders: [L('l1', 'female', [9])],
      rows: [R('l1', 'A', W(28), false), R('l1', 'A', W(7), false)] }); // W(14), W(21) absent
    expect(row(r, 'l1').missedInARow).toBe(2);
  });
});

describe('buildLeaderLifegroups: a quad view (operator 2026-12-10)', () => {
  // Snr Guys view. SG/SG2 are its groups, JM a junior mixed group, JG a junior girls group.
  const lifegroups = [G('SG', 'Senior Guys - Codeman'), G('SG2', 'Senior Guys - Dummyton'), G('JM', 'Junior Mixed - Sample'), G('JG', 'Junior Girls - Sample')];
  const graded = L('graded', 'male', [11]);   // senior by grades
  const nostu = L('nostu', 'male', []);        // no students, no grades: senior by being in a senior guys group
  const jnrGuy = L('jnrguy', 'male', [8]);     // junior guy in the mixed group: outside, grey row
  const girl = L('girl', 'female', [8]);       // junior girl in the mixed group: outside, grey row
  const girlJG = L('girljg', 'female', [8]);   // only in JG, which is no column: not listed at all
  const leaders = [graded, nostu, jnrGuy, girl, girlJG];
  const rows = [
    R('graded', 'SG', W(7), true), R('graded', 'JM', W(7), false), R('graded', 'JM', W(14), false),
    R('nostu', 'SG2', W(7), true),
    R('jnrguy', 'JM', W(7), true), R('girl', 'JM', W(14), true), R('girljg', 'JG', W(7), true),
  ];
  const view = (o: Partial<Parameters<typeof buildLeaderLifegroups>[0]> = {}) => build({ rows, lifegroups, leaders, q: 'b1012', ...o });

  it('lists every leader of the quad, students or not, then the others in its groups as grey rows at the bottom', () => {
    expect(view().leaders.map((l) => [l.leaderId, l.visitor])).toEqual([
      ['graded', false], ['nostu', false], ['girl', true], ['jnrguy', true],
    ]);
  });
  it('columns are the quad groups plus every group a listed leader is in (grey), 0 weeks included', () => {
    const r = view();
    expect(r.lifegroups.map((g) => [g.id, g.visiting])).toEqual([['JM', true], ['SG', false], ['SG2', false]]);
    expect(row(r, 'graded').cells.map((c) => [c.lifegroupId, c.attended, c.met]).sort()).toEqual([['JM', 0, 2], ['SG', 1, 1]]);
  });
  it('footers count every leader in the group, grey rows included', () => {
    expect(view().lifegroups.find((g) => g.id === 'JM')).toMatchObject({ onRoll: 3, weeksMet: 2, attendedSum: 2 });
  });
  it('a female leader in a senior mixed group is not listed under Snr Guys', () => {
    const r = build({ rows: [R('girl', 'SM', W(7), true), R('graded', 'SM', W(7), true)], lifegroups: [G('SM', 'Senior Mixed - Sample')], leaders, q: 'b1012' });
    expect(r.leaders.map((l) => [l.leaderId, l.visitor])).toEqual([['graded', false], ['girl', true]]);
  });
  it('quad oversight also lists its ticked leaders outside the quad, with their groups', () => {
    const r = view({ ticked: new Set(['girljg']) });
    expect(row(r, 'girljg')).toMatchObject({ visitor: false });
    expect(r.lifegroups.find((g) => g.id === 'JG')).toMatchObject({ visiting: true });
  });
  it('a leader whose grades span both brackets is listed once', () => {
    const both = L('both', 'female', [10, 9]);
    const r = build({ rows: [R('both', 'J', W(7), true)], lifegroups: [G('J', 'Junior Girls - Sample')], leaders: [both], q: 'g79' });
    expect(r.leaders.length).toBe(1);
    expect(row(r, 'both').groups.sort()).toEqual(['g1012', 'g79']);
  });
  it('overall and cells are the same with the filter on and off', () => {
    const f = view(), a = build({ rows, lifegroups, leaders });
    for (const l of f.leaders) {
      const o = row(a, l.leaderId);
      expect(l.overall).toEqual(o.overall);
      for (const c of l.cells) expect(o.cells.find((x) => x.lifegroupId === c.lifegroupId)).toEqual(c);
    }
  });
});

describe('buildLeaderLifegroups: on the roll counts (10 Dec ruling replaces T16)', () => {
  const lifegroups = [G('A', 'Alpha'), G('B', 'Beta')];
  const leaders = [L('l1', 'male', [9]), L('l2', 'male', [9])];
  // l1 is on the A roll but goes to B; l2 attends A once
  const rows = [R('l1', 'A', W(7), false), R('l1', 'A', W(14), false), R('l1', 'B', W(10), true), R('l1', 'B', W(17), true), R('l2', 'A', W(7), true)];
  it('keeps the 0-attended cell and counts it in Overall', () => {
    const l = row(build({ rows, lifegroups, leaders }), 'l1');
    expect(l.cells.map((c) => [c.lifegroupId, c.attended, c.met])).toEqual([['A', 0, 2], ['B', 2, 2]]);
    expect(l.overall).toEqual({ met: 4, attended: 2 });
  });
  it('footer roll counts every membership', () => {
    const r = build({ rows, lifegroups, leaders });
    expect(r.lifegroups.find((g) => g.id === 'A')).toMatchObject({ onRoll: 2, weeksMet: 2, attendedSum: 1 });
  });
});

describe('buildLeaderLifegroups: empty input', () => {
  it('no rows gives empty arrays, no NaN', () => {
    expect(build({ rows: [] })).toEqual({ lifegroups: [], leaders: [] });
    expect(build({ rows: [], q: 'g79' })).toEqual({ lifegroups: [], leaders: [] });
  });
  it('rows of a leader outside the pool are dropped', () => {
    const r = build({ rows: [R('ghost', 'A', W(7), true)], lifegroups: [G('A', 'Alpha')], leaders: [] });
    expect(r).toEqual({ lifegroups: [], leaders: [] });
  });
});
