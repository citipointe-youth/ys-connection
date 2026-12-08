// Spiritual gifts for the ID check gifts section (spec 2026-12-08 §5.8, final list, Thomas's gate 8 Dec 2026).
// Keys are permanent once shipped (same rule as the question keys): re-word the name, never the key. A dropped gift stays
// with retired: true so old checks still decode. Order here = dropdown and matrix column order.
export type GiftGroup = 'love' | 'word' | 'power' | 'other';
export interface GiftDef { key: string; name: string; group: GiftGroup; retired?: true }

const g = (group: GiftGroup, key: string, name: string): GiftDef => ({ key, name, group });

export const GIFTS: readonly GiftDef[] = [
  g('love', 'administration', 'Administration / guidance'),
  g('love', 'helps', 'Helps / serving'),
  g('love', 'mercy', 'Mercy'),
  g('love', 'giving', 'Giving'),
  g('love', 'shepherding', 'Shepherding / pastoral care'),
  g('word', 'teaching', 'Teaching'),
  g('word', 'exhortation', 'Exhortation / encouragement'),
  g('word', 'apostleship', 'Apostleship / pioneering'),
  g('word', 'leadership', 'Leadership'),
  g('word', 'evangelism', 'Evangelism'),
  g('power', 'prophecy', 'Prophecy'),
  g('power', 'tongues', 'Tongues'),
  g('power', 'interpretation', 'Interpretation'),
  g('power', 'intercession', 'Prayer / intercession'),
  g('power', 'faith', 'Faith'),
  g('power', 'discernment', 'Discernment of spirits'),
  g('power', 'wisdom', 'Words of wisdom / knowledge'),
  g('power', 'healing', 'Healing'),
  g('power', 'miracles', 'Miracles'),
  g('other', 'other', 'Other') // ponytail: the spec's parenthetical (areas God empowers in unexpected ways) is the note's job, not a 70-char column header,
];

export const GIFT_KEYS: ReadonlySet<string> = new Set(GIFTS.map((x) => x.key));
export const GIFT_BY_KEY: ReadonlyMap<string, GiftDef> = new Map(GIFTS.map((x) => [x.key, x]));

/** Which gift question holds which list. */
export const GIFT_QUESTION_ROLE = { gifts01: 'primary', gifts02: 'secondary', gifts03: 'seeking' } as const;
export type GiftPicks = { primary: string[]; secondary: string[]; seeking: string[] };

const known = (v: unknown): string[] => {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const k of v) if (typeof k === 'string' && GIFT_KEYS.has(k) && !out.includes(k)) out.push(k);
  return out;
};

/**
 * The picks of one stored check (spec §5.6). Reads ONLY content.answers.gifts01|02|03.picks, never a note, `asked`, `nextTime`
 * or any other property, so nothing that decrypts for a non-ticked viewer can leak a note through here.
 * Null when all three lists are empty (or the content is not a check).
 */
export function giftPicksOf(content: unknown): GiftPicks | null {
  if (!content || typeof content !== 'object') return null;
  const answers = (content as { answers?: unknown }).answers;
  if (!answers || typeof answers !== 'object') return null;
  const pick = (k: string): string[] => {
    const a = (answers as Record<string, unknown>)[k];
    return a && typeof a === 'object' ? known((a as { picks?: unknown }).picks) : [];
  };
  const primary = pick('gifts01');
  const secondary = pick('gifts02').filter((k) => !primary.includes(k));
  const seeking = pick('gifts03');
  return primary.length || secondary.length || seeking.length ? { primary, secondary, seeking } : null;
}
