// L5 T4: the pure new person rules.
import { describe, it, expect } from 'vitest';
import { newPersonQuads, isExpired, nameKeyHash, canSeeNewPerson, assignable, weekStart, quadStats } from '../services/new-person-rules';
import { computeQuad } from '../core/types/enums';
import type { NewPerson, NewPersonLeader } from '../core/entities/new-person';
import type { Actor } from '../core/entities/user';
import type { Leader } from '../core/entities/leader';

const TZ = 'Australia/Brisbane';
const actor = (o: Partial<Actor>): Actor => ({ id: 'u1', role: 'quad', displayName: 'x', grade: null, quad: null, ...o }) as Actor;
const leader = (o: Partial<Leader> = {}): Leader => ({ id: 'L1', fullName: 'Dana Dummyton', gender: 'female', grades: [7, 8], active: true,
  createdByGrade: null, smsTemplate: null, createdAt: '', updatedAt: '', ...o }) as Leader;
let n = 0;
const rec = (o: Partial<NewPerson> = {}): NewPerson => ({ id: 'r' + ++n, firstName: 'Avery', grade: 8, gender: 'f', nameKey: 'k', createdBy: 'u1',
  createdAt: '2026-11-27T09:00:00.000Z', sentAt: '2026-11-27T09:05:00.000Z', personId: null, studentId: null, matchedAt: null,
  returning: false, nudgedAt: null, ...o });
const row = (r: NewPerson, o: Partial<NewPersonLeader> = {}): NewPersonLeader => ({ newPersonId: r.id, leaderId: 'L1', how: 'accept', byUser: 'u2',
  byRole: 'quad', createdAt: r.createdAt, letGoAt: null, connectedAt: null, ...o });

describe('newPersonQuads', () => {
  it('one quad by gender, both for null, none outside the bands', () => {
    expect(newPersonQuads(8, 'f')).toEqual(['g79']);
    expect(newPersonQuads(11, 'm')).toEqual(['b1012']);
    expect(newPersonQuads(8, null)).toEqual(['b79', 'g79']);
    expect(newPersonQuads(6, 'm', { gradeMin: 7 })).toEqual([]);
    expect(computeQuad(8, '')).toBe('b79'); // unchanged
  });
});

describe('isExpired', () => {
  it('early records die at midnight site time; sent ones never', () => {
    const r = { createdAt: '2026-12-04T13:59:00Z', sentAt: null };
    expect(isExpired(r, new Date('2026-12-04T13:59:59Z'), TZ)).toBe(false);
    expect(isExpired(r, new Date('2026-12-04T14:00:00Z'), TZ)).toBe(true);
    expect(isExpired({ ...r, sentAt: '2026-12-04T13:59:30Z' }, new Date('2027-06-01T00:00:00Z'), TZ)).toBe(false);
  });
});

describe('nameKeyHash', () => {
  it('folds case, spaces and punctuation; 64 hex', () => {
    const k = nameKeyHash('Avery', 'Sample');
    expect(k).toBe(nameKeyHash(' avery ', 'SAMPLE'));
    expect(k).toBe(nameKeyHash('A-very', "Sam'ple"));
    expect(k).not.toBe(nameKeyHash('Avery', 'Codeman'));
    expect(k).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('assignable', () => {
  it('active, gender and grades fit one quad', () => {
    expect(assignable(leader(), ['g79'])).toBe(true);
    expect(assignable(leader({ gender: 'male' }), ['g79'])).toBe(false);
    expect(assignable(leader({ active: false }), ['g79'])).toBe(false);
    expect(assignable(leader({ grades: [11] }), ['g79'])).toBe(false);
    expect(assignable(leader({ gender: 'male' }), ['b79', 'g79'])).toBe(true);
    expect(assignable(leader({ grades: [] }), ['g79'])).toBe(false);
  });
});

describe('canSeeNewPerson', () => {
  it('quad by its quad, oversight by its quad, admin and all-quad all, junior leader only with a live row', () => {
    expect(canSeeNewPerson(actor({ quad: 'g79' }), ['g79'], false)).toBe(true);
    expect(canSeeNewPerson(actor({ quad: 'g79' }), ['b79'], false)).toBe(false);
    expect(canSeeNewPerson(actor({ role: 'oversight', quad: 'b79' }), ['b79', 'g79'], false)).toBe(true);
    expect(canSeeNewPerson(actor({ role: 'oversight', quad: 'b1012' }), ['g79'], false)).toBe(false);
    expect(canSeeNewPerson(actor({ role: 'admin' }), ['b1012'], false)).toBe(true);
    expect(canSeeNewPerson(actor({ role: 'oversight' }), ['b1012'], false)).toBe(true);
    expect(canSeeNewPerson(actor({ role: 'leader', leaderId: 'L1' }), ['g79'], false)).toBe(false);
    expect(canSeeNewPerson(actor({ role: 'leader', leaderId: 'L1' }), ['g79'], true)).toBe(true);
  });
});

describe('weekStart', () => {
  it('the day after the service day', () => {
    expect(weekStart('2026-11-27', 5)).toBe('2026-11-21');
    expect(weekStart('2026-11-28', 5)).toBe('2026-11-28');
  });
});

describe('quadStats', () => {
  const at = (iso: string) => new Date(iso);
  it('lastWeek is the service week before the current one', () => {
    const r = rec(); // Fri 27 Nov 19:00 site time
    const stat = (now: string) => quadStats([r], [row(r)], at(now), TZ, [], 14, 5)[0]!.lastWeek;
    expect(stat('2026-11-28T02:00:00Z')).toBe(1); // Sat 28 Nov
    expect(stat('2026-12-04T02:00:00Z')).toBe(1); // Fri 4 Dec
    expect(stat('2026-12-05T02:00:00Z')).toBe(0); // Sat 5 Dec
  });
  it('term counts only inside the current term; no term = all; returning of term', () => {
    const old = rec({ createdAt: '2026-08-07T09:00:00.000Z', sentAt: '2026-08-07T09:01:00.000Z' });
    const now = rec({ returning: true });
    const rows = [row(old), row(now)];
    const dates = ['2026-07-17', '2026-07-24', '2026-08-07', '2026-10-09', '2026-10-16', '2026-11-20', '2026-11-27'];
    const s = quadStats([old, now], rows, at('2026-11-28T02:00:00Z'), TZ, dates, 14, 5)[0]!;
    expect(s).toMatchObject({ quad: 'g79', term: 1, returning: 1 });
    expect(typeof s.label).toBe('string');
    expect(quadStats([old, now], rows, at('2026-11-28T02:00:00Z'), TZ, [], 14, 5)[0]!.term).toBe(2);
  });
  it('notConnected = sent with no live row; a let-go row is not connected; a two-quad record counts in both', () => {
    const a = rec(), b = rec(), early = rec({ sentAt: null }), both = rec({ gender: null });
    const out = quadStats([a, b, early, both], [row(a), row(b, { letGoAt: '2026-11-27T10:00:00.000Z' })], at('2026-11-28T02:00:00Z'), TZ, [], 14, 5);
    const g = out.find((q) => q.quad === 'g79')!, bq = out.find((q) => q.quad === 'b79')!;
    expect(g).toMatchObject({ term: 1, notConnected: 2 });
    expect(bq).toMatchObject({ term: 0, notConnected: 1 });
  });
});
