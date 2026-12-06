// L1 T8 (F-02): notices carry the in-app feed rows (0063): kind, one recipient, dedupe key, ref.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { InMemoryNoticeRepository } from '../repositories/in-memory';
import { feedNotice, FEED_KINDS, FEED_REF_MAX_IDS, SYSTEM_SENDER } from '../core/entities/notice';

const NOW = new Date('2026-12-05T00:00:00.000Z');
const L1 = '00000000-0000-4000-8000-000000000301', L2 = '00000000-0000-4000-8000-000000000302';
const U1 = '00000000-0000-4000-8000-000000000011';

async function repo() { const r = new InMemoryNoticeRepository(); await r.init(); return r; }
const row = (o: Partial<Parameters<typeof feedNotice>[0]> = {}, at = NOW) =>
  feedNotice({ kind: 'dnc', title: 'Sample', body: 'Do not contact', ...o }, at);

describe('feedNotice', () => {
  it('is a system row with the five feed fields', () => {
    const n = row({ toLeaderId: L1, key: 'k1', ref: 's1' });
    expect(n).toMatchObject({ kind: 'dnc', toLeaderId: L1, toUserId: null, key: 'k1', ref: 's1', recipients: [],
      senderId: SYSTEM_SENDER, senderName: '', createdAt: NOW.toISOString() });
    expect(FEED_KINDS).toEqual(['dnc', 'dnc_lift', 'newp', 'newp_assign', 'newp_nudge', 'newp_unfinished']); // L5 T2
  });
  it('joins a ref list with commas; more than 50 ids is a text-only row', () => {
    expect(row({ kind: 'dnc_lift', toUserId: U1, ref: ['a', 'b', 'c'] }).ref).toBe('a,b,c');
    const ids = Array.from({ length: FEED_REF_MAX_IDS + 1 }, (_, i) => `id${i}`);
    expect(row({ kind: 'dnc_lift', toUserId: U1, ref: ids }).ref).toBeNull();
    expect(row({ kind: 'dnc_lift', toUserId: U1, ref: ['x'.repeat(1001), 'y'.repeat(1000)] }).ref).toBeNull(); // review N3: over 2000 chars
  });
  it('refuses two recipients', () => {
    expect(() => row({ toLeaderId: L1, toUserId: U1 })).toThrow();
  });
});

describe('INoticeRepository feed methods (in-memory)', () => {
  it('add is idempotent on kind + recipient + key; a null key never dedupes', async () => {
    const r = await repo();
    expect(await r.add(row({ toLeaderId: L1, key: 'k' }))).toBe(true);
    expect(await r.add(row({ toLeaderId: L1, key: 'k' }))).toBe(false);
    expect(await r.add(row({ toLeaderId: L2, key: 'k' }))).toBe(true);
    expect(await r.add(row({ toLeaderId: L1 }))).toBe(true);
    expect(await r.add(row({ toLeaderId: L1 }))).toBe(true);
    expect((await r.findAll()).length).toBe(4);
  });
  it('updateByRef / deleteByRef match the whole ref and the kinds only', async () => {
    const r = await repo();
    await r.add(row({ kind: 'newp', ref: 's1', recipients: ['b79'] }));
    await r.add(row({ kind: 'newp', ref: 's1,s2', recipients: ['b79'] }));
    await r.add(row({ kind: 'dnc', toLeaderId: L1, ref: 's1' }));
    expect(await r.updateByRef('s1', ['newp'], { title: 'T2', body: 'B2' })).toBe(1);
    let all = await r.findAll();
    expect(all.filter((n) => n.title === 'T2').map((n) => [n.kind, n.ref, n.recipients])).toEqual([['newp', 's1', ['b79']]]);
    expect(await r.updateByRef('s1', ['newp'], { title: 'T3', body: 'B3', recipients: ['g79'] })).toBe(1);
    all = await r.findAll();
    expect(all.find((n) => n.title === 'T3')!.recipients).toEqual(['g79']);
    expect(await r.deleteByRef('s1', ['newp'])).toBe(1);
    all = await r.findAll();
    expect(all.map((n) => `${n.kind}:${n.ref}`).sort()).toEqual(['dnc:s1', 'newp:s1,s2']);
  });
  it('deleteBefore removes older rows of every kind and returns the count', async () => {
    const r = await repo();
    const old = new Date('2026-10-01T00:00:00.000Z');
    await r.add(row({ toLeaderId: L1 }, old));
    await r.save({ ...row({}, old), kind: 'notice', recipients: ['g79'], senderId: U1, senderName: 'Admin' });
    await r.add(row({ toLeaderId: L1 }));
    expect(await r.deleteBefore('2026-11-05T00:00:00.000Z')).toBe(2);
    expect((await r.findAll()).length).toBe(1);
  });
});

describe('supabase.notices.ts SQL', () => {
  const src = readFileSync(join(__dirname, '../repositories/supabase/supabase.notices.ts'), 'utf8');
  it('add inserts with on conflict do nothing; deleteBefore filters on created_at <', () => {
    expect(src).toMatch(/async add\([\s\S]*?on conflict do nothing/);
    expect(src).toMatch(/async deleteBefore\([\s\S]*?created_at < /);
    expect(src).toMatch(/to_leader_id[\s\S]*to_user_id[\s\S]*key[\s\S]*ref/);
  });
});
