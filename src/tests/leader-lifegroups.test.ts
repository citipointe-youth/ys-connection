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
  buildLeaderLifegroups({ lifegroups: [], leaders: [], own: new Set(), q: null, ...o });
const row = (r: ReturnType<typeof build>, id: string) => r.leaders.find((l) => l.leaderId === id)!;

describe('buildLeaderLifegroups: week de-dup (d)', () => {
  it('counts a week once for Overall, not once per group', () => {
    const r = build({
      lifegroups: [G('A', 'Alpha'), G('B', 'Beta')], leaders: [L('l1', 'female', [9])],
      rows: [R('l1', 'A', W(7), true), R('l1', 'B', W(7), false), R('l1', 'B', W(14), false)],
    });
    const l = row(r, 'l1');
    const cell = (g: string) => l.cells.find((c) => c.lifegroupId === g)!;
    expect([cell('A').attended, cell('A').met]).toEqual([1, 1]);
    expect([cell('B').attended, cell('B').met]).toEqual([0, 2]);
    expect(l.overall).toEqual({ met: 2, attended: 1 });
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
      rows: [R('l1', 'A', W(28), false), R('l1', 'A', W(21), false), R('l1', 'B', W(21), true), R('l1', 'A', W(14), false)],
    });
    expect(row(r, 'l1').missedInARow).toBe(1);
  });
  it('weeks with no row are not counted', () => {
    const r = build({ lifegroups: [G('A', 'Alpha')], leaders: [L('l1', 'female', [9])],
      rows: [R('l1', 'A', W(28), false), R('l1', 'A', W(7), false)] }); // W(14), W(21) absent
    expect(row(r, 'l1').missedInARow).toBe(2);
  });
});

describe('buildLeaderLifegroups: visits and filter (f)', () => {
  // Jnr girls group "Junior Girls - Sample" (g79) and Snr girls "Senior Girls - Sample" (g1012).
  const lifegroups = [G('J', 'Junior Girls - Sample'), G('S', 'Senior Girls - Sample')];
  const jnr = L('jnr', 'female', [9]), snr = L('snr', 'female', [11]), nogrp = L('none', null, []);
  const rows = [
    R('jnr', 'J', W(7), true), R('jnr', 'J', W(14), false),
    R('snr', 'S', W(7), true), R('snr', 'S', W(14), true), R('snr', 'J', W(14), true), // Snr visits Jnr group
    R('none', 'J', W(7), true), // no gender/grades, attended a Jnr group
  ];
  const leaders = [jnr, snr, nogrp];
  const own = new Set(['jnr']); // scopedActive under g79
  const filtered = () => build({ rows, lifegroups, leaders, own, q: 'g79' });
  const all = () => build({ rows, lifegroups, leaders, own: new Set(['jnr', 'snr', 'none']), q: null });

  it('a Snr leader with an attended row in a Jnr group is a visitor with their own groups', () => {
    const r = filtered();
    expect(row(r, 'snr')).toMatchObject({ visitor: true, groups: ['g1012'] });
    expect(row(r, 'jnr')).toMatchObject({ visitor: false, groups: ['g79'] });
  });
  it('a visitor with no quads keeps visitor true and groups []', () => {
    expect(row(filtered(), 'none')).toMatchObject({ visitor: true, groups: [] });
  });
  it('on the roll but never attended is not a visitor', () => {
    const r = build({ rows: [R('jnr', 'J', W(7), true), R('snr', 'J', W(7), false)], lifegroups, leaders, own, q: 'g79' });
    expect(r.leaders.map((l) => l.leaderId)).toEqual(['jnr']);
  });
  it('the visited group is a visiting column only when a listed leader attended it', () => {
    const r = filtered();
    // snr attended S as well, and snr is listed, so S is a visiting column; with only a Jnr leader it is absent
    expect(r.lifegroups.map((g) => [g.id, g.visiting])).toEqual([['J', false], ['S', true]]);
    const r2 = build({ rows: [R('jnr', 'J', W(7), true), R('snr', 'S', W(7), true)], lifegroups, leaders, own, q: 'g79' });
    expect(r2.lifegroups.map((g) => g.id)).toEqual(['J']);
  });
  it('overall and flag are identical with the filter on and off; cells agree on shared columns', () => {
    const f = filtered(), a = all();
    for (const l of f.leaders) {
      const o = row(a, l.leaderId);
      expect(l.overall).toEqual(o.overall);
      expect([l.missedInARow, l.flagged]).toEqual([o.missedInARow, o.flagged]);
      for (const c of l.cells) expect(o.cells.find((x) => x.lifegroupId === c.lifegroupId)).toEqual(c);
    }
  });
  it('cells are trimmed to the returned columns while overall is not', () => {
    const r = build({ rows: [R('jnr', 'J', W(7), true), R('jnr', 'S', W(7), false), R('jnr', 'S', W(14), false)], lifegroups, leaders, own, q: 'g79' });
    const l = row(r, 'jnr');
    expect(l.cells.map((c) => c.lifegroupId)).toEqual(['J']); // S is not attended by a listed leader, so not a column
    expect(l.overall).toEqual({ met: 2, attended: 1 });
  });
  it('footers come from all rows whatever the filter', () => {
    const f = filtered(), a = all();
    const foot = (r: ReturnType<typeof build>, id: string) => r.lifegroups.find((g) => g.id === id)!;
    expect(foot(f, 'J')).toMatchObject({ onRoll: 3, weeksMet: 2, attendedSum: 3 });
    expect(foot(f, 'J')).toEqual({ ...foot(a, 'J'), visiting: false });
  });
  it('a leader whose grades span both brackets is listed once', () => {
    const both = L('both', 'female', [10, 9]);
    const r = build({ rows: [R('both', 'J', W(7), true)], lifegroups, leaders: [both], own: new Set(['both']), q: 'g79' });
    expect(r.leaders.length).toBe(1);
    expect(row(r, 'both').groups.sort()).toEqual(['g1012', 'g79']);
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
