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
  it('a group a listed leader is on the roll of is a column with their cell, even at 0 weeks (10 Dec ruling)', () => {
    const r = build({ rows: [R('jnr', 'J', W(7), true), R('jnr', 'S', W(7), false), R('jnr', 'S', W(14), false)], lifegroups, leaders, own, q: 'g79' });
    expect(r.lifegroups.map((g) => [g.id, g.visiting])).toEqual([['J', false], ['S', true]]);
    const l = row(r, 'jnr');
    expect(l.cells.map((c) => [c.lifegroupId, c.attended, c.met])).toEqual([['J', 1, 1], ['S', 0, 2]]);
    expect(l.overall).toEqual({ met: 2, attended: 1 });
  });
  it('a Snr guy on the roll of a Jnr mixed group (never ticked) shows it under Snr Guys', () => {
    const lg2 = [G('SG', 'Senior Guys - Codeman'), G('JM', 'Junior Mixed - Dummyton')];
    const guy = L('guy', 'male', [11]);
    const rows2 = [R('guy', 'SG', W(7), true), R('guy', 'JM', W(7), false), R('guy', 'JM', W(14), false)];
    const r = build({ rows: rows2, lifegroups: lg2, leaders: [guy], own: new Set(['guy']), q: 'b1012' });
    expect(r.lifegroups.map((g) => [g.id, g.visiting])).toEqual([['JM', true], ['SG', false]]);
    expect(row(r, 'guy').cells.map((c) => c.lifegroupId).sort()).toEqual(['JM', 'SG']);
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

describe('buildLeaderLifegroups: T11 allow list', () => {
  it('only allowed leaders are listed, and visited columns come from them only', () => {
    const lifegroups = [G('J', 'Junior Girls - Sample'), G('S', 'Senior Girls - Sample')];
    const leaders = [L('a', 'female', [9]), L('b', 'female', [9]), L('v', 'female', [11])];
    const rows = [R('a', 'J', W(7), true), R('b', 'J', W(7), true), R('b', 'S', W(14), true), R('v', 'J', W(7), true)];
    const r = build({ rows, lifegroups, leaders, own: new Set(['a', 'b']), q: 'g79', allow: new Set(['a']) });
    expect(r.leaders.map((l) => l.leaderId)).toEqual(['a']);
    expect(r.lifegroups.map((g) => g.id)).toEqual(['J']);
    expect(r.lifegroups[0]).toMatchObject({ onRoll: 1, attendedSum: 1 }); // I-1: footers from allowed leaders only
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
