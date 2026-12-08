import { describe, it, expect } from 'vitest';
import { GIFTS, GIFT_KEYS, GIFT_BY_KEY, GIFT_QUESTION_ROLE, giftPicksOf } from '../core/spiritual-gifts';

describe('gift list', () => {
  it('keys are unique, lowercase letters, groups valid, 20 gifts split 5/5/9/1', () => {
    expect(new Set(GIFTS.map((x) => x.key)).size).toBe(GIFTS.length);
    for (const x of GIFTS) {
      expect(x.key).toMatch(/^[a-z]+$/);
      expect(['love', 'word', 'power', 'other']).toContain(x.group);
      expect(x.name.length).toBeGreaterThan(0);
    }
    expect(GIFTS.length).toBe(20);
    const n = (grp: string) => GIFTS.filter((x) => x.group === grp).length;
    expect([n('love'), n('word'), n('power'), n('other')]).toEqual([5, 5, 9, 1]);
    expect(GIFT_KEYS.size).toBe(20);
    expect(GIFT_BY_KEY.get('other')?.group).toBe('other');
  });
  it('question roles', () => {
    expect(GIFT_QUESTION_ROLE).toEqual({ gifts01: 'primary', gifts02: 'secondary', gifts03: 'seeking' });
  });
});

const [A, B, C, D] = GIFTS.map((x) => x.key) as [string, string, string, string];
const ans = (picks?: unknown, note = '') => ({ asked: true, note, ...(picks === undefined ? {} : { picks }) });

describe('giftPicksOf', () => {
  it('reads the three lists', () => {
    expect(giftPicksOf({ answers: { gifts01: ans([A]), gifts02: ans([B]), gifts03: ans([C]) }, nextTime: '' })).toEqual({ primary: [A], secondary: [B], seeking: [C] });
  });
  it('drops unknown keys and de-duplicates', () => {
    expect(giftPicksOf({ answers: { gifts01: ans([A, A, 'nonsense', 7 as unknown as string]) } })).toEqual({ primary: [A], secondary: [], seeking: [] });
  });
  it('secondary loses anything already primary; seeking may overlap', () => {
    expect(giftPicksOf({ answers: { gifts01: ans([A, B]), gifts02: ans([B, C]), gifts03: ans([A]) } })).toEqual({ primary: [A, B], secondary: [C], seeking: [A] });
  });
  it('null for empty and garbage', () => {
    for (const v of [null, undefined, 'x', 5, {}, { answers: 5 }, { answers: {} }, { answers: { gifts01: ans([]) } }, { answers: { gifts01: ans(['nope']) } }, { answers: { gifts01: 'x' } }]) expect(giftPicksOf(v)).toBeNull();
  });
  it('never reads a note, asked or nextTime', () => {
    const boom = (): never => { throw new Error('read'); };
    const a1 = { picks: [A] };
    Object.defineProperty(a1, 'note', { get: boom, enumerable: true });
    Object.defineProperty(a1, 'asked', { get: boom, enumerable: true });
    const content = { answers: { gifts01: a1, faith01: ans(undefined, 'SECRETNOTE-x') } };
    Object.defineProperty(content, 'nextTime', { get: boom, enumerable: true });
    expect(giftPicksOf(content)).toEqual({ primary: [A], secondary: [], seeking: [] });
  });
  it('a retired gift still decodes', () => {
    // retired gifts stay in GIFTS, so they stay in GIFT_KEYS; the decode path has no other filter
    expect(GIFT_KEYS.has(D)).toBe(true);
    expect(giftPicksOf({ answers: { gifts03: ans([D]) } })?.seeking).toEqual([D]);
  });
});
