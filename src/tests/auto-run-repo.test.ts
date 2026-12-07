import { describe, it, expect } from 'vitest';
import { InMemoryAutoRunRepository } from '../repositories/in-memory';

const seed = (over: Partial<Parameters<InMemoryAutoRunRepository['insert']>[0]> = {}) =>
  ({ kind: 'save' as const, date: '2026-12-11', state: 'warned' as const, noticedAt: '2026-12-11T09:15:00.000Z', warnedAt: '2026-12-11T09:30:00.000Z', counts: {}, ...over });

describe('InMemoryAutoRunRepository', () => {
  it('insert twice: the second tick loses', async () => {
    const r = new InMemoryAutoRunRepository();
    expect([await r.insert(seed()), await r.insert(seed())]).toEqual([true, false]);
    const row = await r.get('save', '2026-12-11');
    expect(row).toMatchObject({ state: 'warned', leaseUntil: null, ids: [], byUser: null, noticedAt: '2026-12-11T09:15:00.000Z' });
    expect(await r.get('record', '2026-12-11')).toBeNull();
  });

  it('insert can set the lease (M-1)', async () => {
    const r = new InMemoryAutoRunRepository();
    await r.insert(seed({ state: 'running', leaseUntil: '2026-12-11T09:47:00.000Z' }));
    expect((await r.get('save', '2026-12-11'))!.leaseUntil).toBe('2026-12-11T09:47:00.000Z');
  });

  it('two concurrent updates from the same state: exactly one wins', async () => {
    const r = new InMemoryAutoRunRepository();
    await r.insert(seed());
    const [a, b] = await Promise.all([
      r.update('save', '2026-12-11', { states: ['warned'] }, { state: 'running' }),
      r.update('save', '2026-12-11', { states: ['warned'] }, { state: 'running' }),
    ]);
    expect([a, b].filter((x) => x !== null)).toHaveLength(1);
    expect((await r.get('save', '2026-12-11'))!.state).toBe('running');
  });

  it('a state outside `states` loses; set fields land; unset fields stay', async () => {
    const r = new InMemoryAutoRunRepository();
    await r.insert(seed());
    expect(await r.update('save', '2026-12-11', { states: ['running'] }, { state: 'done' })).toBeNull();
    const u = await r.update('save', '2026-12-11', { states: ['warned', 'running'] }, { state: 'running', leaseUntil: '2026-12-11T09:50:00.000Z', ids: ['i1', 'i2'], counts: { picked: 2 } });
    expect(u).toMatchObject({ state: 'running', warnedAt: '2026-12-11T09:30:00.000Z', leaseUntil: '2026-12-11T09:50:00.000Z', ids: ['i1', 'i2'], counts: { picked: 2 } });
    const cleared = await r.update('save', '2026-12-11', { states: ['running'] }, { leaseUntil: null, byUser: 'u1' });
    expect(cleared).toMatchObject({ leaseUntil: null, byUser: 'u1', ids: ['i1', 'i2'] });
  });

  it('leaseBefore blocks a live lease and passes a lapsed or empty one', async () => {
    const r = new InMemoryAutoRunRepository();
    await r.insert(seed());
    await r.update('save', '2026-12-11', { states: ['warned'] }, { state: 'running', leaseUntil: '2026-12-11T10:00:00.000Z' });
    const claim = (now: string) => r.update('save', '2026-12-11', { states: ['running'], leaseBefore: now }, { leaseUntil: '2026-12-11T10:05:00.000Z' });
    expect(await claim('2026-12-11T09:59:00.000Z')).toBeNull();
    expect(await claim('2026-12-11T10:01:00.000Z')).toMatchObject({ leaseUntil: '2026-12-11T10:05:00.000Z' });
    await r.update('save', '2026-12-11', { states: ['running'] }, { leaseUntil: null });
    expect(await claim('2026-12-11T09:00:00.000Z')).not.toBeNull();
  });

  it('latest returns the newest plan date of that kind', async () => {
    const r = new InMemoryAutoRunRepository();
    await r.insert(seed({ date: '2026-12-04' }));
    await r.insert(seed({ date: '2026-12-11' }));
    await r.insert(seed({ kind: 'record', date: '2026-12-12', state: 'running' }));
    expect((await r.latest('save'))!.date).toBe('2026-12-11');
    expect((await r.latest('record'))!.date).toBe('2026-12-12');
  });

  it('returns deep clones', async () => {
    const r = new InMemoryAutoRunRepository();
    await r.insert(seed());
    const a = (await r.get('save', '2026-12-11'))!;
    a.ids.push('x'); a.counts.picked = 9;
    expect(await r.get('save', '2026-12-11')).toMatchObject({ ids: [], counts: {} });
  });

  it('prune drops rows with updatedAt before the cut', async () => {
    const r = new InMemoryAutoRunRepository();
    await r.insert(seed({ date: '2026-11-01' }));
    await new Promise((res) => setTimeout(res, 5));
    const cut = new Date().toISOString();
    await new Promise((res) => setTimeout(res, 5));
    await r.insert(seed({ date: '2026-12-11' }));
    await r.prune(cut);
    expect(await r.get('save', '2026-11-01')).toBeNull();
    expect(await r.get('save', '2026-12-11')).not.toBeNull();
  });
});
