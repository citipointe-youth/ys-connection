// Leaders Discipleship T0.1: leaderQuads, initialsOf, and the agreement with leaderInScope (spec 3.4). Fictional names only.
import { describe, it, expect } from 'vitest';
import { leaderInScope, leaderQuads } from '../services/access-control';
import { initialsOf, inScope } from '../services/id-check.service';
import { QUADS } from '../core/types/enums';
import type { Actor } from '../core/entities/user';

const qo = (quad: string): Actor => ({ id: `qo-${quad}`, role: 'oversight', displayName: 'Sample', grade: null, quad } as Actor);

describe('leaderQuads', () => {
  it('gender and grades pick the quads', () => {
    expect(leaderQuads({ gender: 'female', grades: [9] })).toEqual(['g79']);
    expect(leaderQuads({ gender: 'male', grades: [9, 10] })).toEqual(['b79', 'b1012']);
  });
  it('no gender or no grades = no quad', () => {
    expect(leaderQuads({ gender: null, grades: [9] })).toEqual([]);
    expect(leaderQuads({ gender: 'female', grades: [] })).toEqual([]);
  });
});

describe('initialsOf', () => {
  it('first and last word, upper-cased', () => {
    expect(initialsOf('Sample Dummyton')).toBe('SD');
    expect(initialsOf('Sample')).toBe('S');
    expect(initialsOf('  ')).toBe('?');
    expect(initialsOf('')).toBe('?');
    expect(initialsOf('Anna Bea Codeman')).toBe('AC');
    expect(initialsOf('anna codeman')).toBe('AC');
  });
});

describe('leaderInScope agrees with leaderQuads for quad oversight (spec 3.4)', () => {
  const spread: { gender: string | null; grades: number[] }[] = [];
  for (const gender of ['female', 'male', null]) {
    for (const grades of [[7], [9], [10], [12], [9, 10], [7, 12], []]) spread.push({ gender, grades });
  }
  for (const quad of QUADS) {
    it(`quad ${quad}`, () => {
      for (const l of spread) {
        expect(leaderInScope(qo(quad), { id: 'x', ...l }), JSON.stringify(l)).toBe(leaderQuads(l).includes(quad));
      }
    });
  }
});

describe('the shared inScope agrees with leaderQuads for quad oversight under every genderPolicy (S2)', () => {
  const spread: { gender: string | null; grades: number[] }[] = [];
  for (const gender of ['female', 'male', null]) {
    for (const grades of [[7], [9], [10], [12], [9, 10], [7, 12], []]) spread.push({ gender, grades });
  }
  for (const structure of [undefined, { genderPolicy: 'strict' as const }, { genderPolicy: 'soft' as const }, { genderPolicy: 'off' as const }]) {
    for (const quad of QUADS) {
      it(`${structure?.genderPolicy ?? 'default'} / quad ${quad}`, () => {
        for (const l of spread) {
          expect(inScope(qo(quad), { id: 'x', ...l }, structure), JSON.stringify(l)).toBe(leaderQuads(l, structure).includes(quad));
        }
      });
    }
  }
  it('admin and all-quad oversight still see everyone', () => {
    const all = { id: 'a', role: 'admin', displayName: 'A', grade: null, quad: null } as Actor;
    expect(inScope(all, { id: 'x', gender: null, grades: [] }, { genderPolicy: 'soft' })).toBe(true);
  });
});
