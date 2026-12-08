// Leaders Discipleship A4: the picks-only reader (spec 5.6-5.7). No DB: the memory twin and the pure row helper.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { InMemoryIdCheckRepository } from '../repositories/in-memory/id-checks.repository';
import { giftPicksFromRow, toRow } from '../repositories/supabase/supabase.id-checks';
import { GIFTS } from '../core/spiritual-gifts';
import type { IdCheckEntry } from '../core/entities/id-check';

const [A, B] = GIFTS.map((g) => g.key) as [string, string];
const SECRET = 'SECRETNOTE-picks';
const entry = (leaderId: string, over: Partial<IdCheckEntry> = {}): IdCheckEntry => ({
  id: randomUUID(), leaderId, leaderName: 'Sample Dummyton', kind: 'check', heldOn: '2026-10-20', finished: false, authorId: randomUUID(),
  authorName: 'Ovie Codeman', createdAt: '2026-10-20T01:00:00.000Z', updatedAt: '2026-10-20T01:00:00.000Z',
  content: { answers: { gifts01: { asked: true, note: SECRET, picks: [A] }, faith01: { asked: true, note: SECRET } }, nextTime: SECRET }, ...over,
});

beforeAll(() => { process.env['FIELD_ENCRYPTION_KEY'] ??= randomBytes(32).toString('base64'); });
afterEach(() => vi.restoreAllMocks());

describe('memory giftPicks', () => {
  it('only the five keys, never a note or nextTime, a retired or unknown key dropped, leader without picks absent', async () => {
    const L = randomUUID(), N = randomUUID();
    const repo = new InMemoryIdCheckRepository(async () => true);
    await repo.upsert(entry(L, { content: { answers: { gifts01: { asked: true, note: SECRET, picks: [A, 'retiredgone'] }, gifts02: { asked: true, note: SECRET, picks: [A, B] } }, nextTime: SECRET } }));
    await repo.upsert(entry(N, { content: { answers: { faith01: { asked: true, note: SECRET } }, nextTime: SECRET } }));
    const got = await repo.giftPicks([L, N]);
    expect([...got.keys()]).toEqual([L]);
    expect(got.get(L)).toEqual({ primary: [A], secondary: [B], seeking: [], checkedOn: '2026-10-20' });
    expect(JSON.stringify([...got])).not.toContain('SECRETNOTE');
  });
  it('a draft saved before picks existed gives nothing, no throw', async () => {
    const L = randomUUID();
    const repo = new InMemoryIdCheckRepository(async () => true);
    await repo.upsert(entry(L, { content: { answers: { gifts01: { asked: true, note: 'x' } }, nextTime: '' } }));
    expect((await repo.giftPicks([L])).size).toBe(0);
  });
  it('ids outside the request are not read', async () => {
    const L = randomUUID(), O = randomUUID();
    const repo = new InMemoryIdCheckRepository(async () => true);
    await repo.upsert(entry(L)); await repo.upsert(entry(O));
    expect([...(await repo.giftPicks([L])).keys()]).toEqual([L]);
  });
});

describe('giftPicksFromRow', () => {
  it('decodes a good encrypted row to picks only', () => {
    const e = entry(randomUUID());
    const w = toRow(e);
    expect(w.content.startsWith('v1.')).toBe(true);
    expect(giftPicksFromRow({ id: e.id, content: w.content })).toEqual({ primary: [A], secondary: [], seeking: [] });
  });
  it('null, no throw and no log for a wrong-AAD row, a row under another key, and bad plaintext', () => {
    const spies = [vi.spyOn(console, 'error').mockImplementation(() => {}), vi.spyOn(console, 'warn').mockImplementation(() => {}), vi.spyOn(console, 'log').mockImplementation(() => {})];
    const e = entry(randomUUID());
    const good = toRow(e).content;
    expect(giftPicksFromRow({ id: randomUUID(), content: good })).toBeNull(); // wrong AAD
    const saved = process.env['FIELD_ENCRYPTION_KEY'];
    process.env['FIELD_ENCRYPTION_KEY'] = randomBytes(32).toString('base64'); // a fake other key
    try { expect(giftPicksFromRow({ id: e.id, content: good })).toBeNull(); } finally { process.env['FIELD_ENCRYPTION_KEY'] = saved; }
    expect(giftPicksFromRow({ id: e.id, content: '{not json SECRETNOTE' })).toBeNull();
    expect(giftPicksFromRow({ id: e.id, content: 'v1.garbage' })).toBeNull();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });
});
