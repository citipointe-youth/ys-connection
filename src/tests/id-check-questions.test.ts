import { describe, it, expect } from 'vitest';
import { ID_CHECK_SECTIONS, ID_CHECK_KEYS } from '../core/id-check-questions';

describe('ID check question bank', () => {
  it('has the seven sections in order with 10, 11, 9, 3, 10, 10, 12 questions (65)', () => {
    expect(ID_CHECK_SECTIONS.map((s) => s.key)).toEqual(['faith', 'form', 'fruit', 'gifts', 'finances', 'family', 'general']);
    expect(ID_CHECK_SECTIONS.map((s) => s.questions.length)).toEqual([10, 11, 9, 3, 10, 10, 12]);
    expect(ID_CHECK_KEYS.size).toBe(65);
  });
  it('keys are <section><NN>, two-digit, in order, unique', () => {
    const all = ID_CHECK_SECTIONS.flatMap((s) => s.questions.map((q, i) => [s.key, q.key, i + 1] as const));
    for (const [sec, key, n] of all) expect(key).toBe(`${sec}${String(n).padStart(2, '0')}`);
    expect(new Set(all.map((a) => a[1])).size).toBe(all.length);
    for (const k of all.map((a) => a[1])) expect(ID_CHECK_KEYS.has(k)).toBe(true);
  });
  it('pins exact texts, titles and subtitles', () => {
    const q = (k: string) => ID_CHECK_SECTIONS.flatMap((s) => s.questions).find((x) => x.key === k)!;
    expect(q('faith01').text).toBe("How's your relationship with God?");
    expect(q('form05').text).toBe('Do you think that ___ is beneficial? What do you think about that?');
    expect(q('general12').text).toBe('Do you have any questions?');
    const faith = ID_CHECK_SECTIONS[0]!;
    expect(faith.title).toBe('FAITH');
    expect(faith.subtitle).toBe('their walk with God');
    expect(ID_CHECK_SECTIONS.map((s) => s.title)).toEqual(['FAITH', 'FORM', 'FRUIT', 'GIFTS', 'FINANCES', 'FAMILY/FRIENDS', 'GENERAL']);
  });
  it('has no retired question yet and no empty text', () => {
    for (const s of ID_CHECK_SECTIONS) for (const q of s.questions) { expect(q.retired).toBeUndefined(); expect(q.text.trim()).not.toBe(''); }
  });
  it('gifts section: keys gifts01..03, all picks, hints on the first two only', () => {
    const g = ID_CHECK_SECTIONS.find((s) => s.key === 'gifts')!;
    expect(g.subtitle).toBe('what God has given them');
    expect(g.questions.map((x) => x.key)).toEqual(['gifts01', 'gifts02', 'gifts03']);
    expect(g.questions.every((x) => x.picks === true)).toBe(true);
    expect(g.questions.map((x) => x.hint)).toEqual(["What do you find easy? What frustrates you when it's done poorly?", 'Weaker, still more, specific season.', undefined]);
    expect(g.questions[0]!.text).toBe('What primary gifts do you believe God has given you?');
    expect(g.questions[2]!.text).toBe('What gifts are you believing for, praying for, seeking more in?');
  });
  it('no other question carries picks or a hint', () => {
    for (const s of ID_CHECK_SECTIONS) if (s.key !== 'gifts') for (const q of s.questions) { expect(q.picks).toBeUndefined(); expect(q.hint).toBeUndefined(); }
  });
});
