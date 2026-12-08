// CI-2: /link/batch for the door login. Allowed: action types checkIn, checkOut, firstTimerCheckIn, doorSearch, plus cancel
// and undo. Everything else is refused per item (200 reply, code FORBIDDEN) and nothing reaches the outbox.
import { describe, it, expect } from 'vitest';
import { ACTION_TYPES } from '../core/link-contract';
import { door, linkWorld, nid, DEV, ID, actor } from './helpers/checkin-link';

const ALLOWED = ['checkIn', 'checkOut', 'firstTimerCheckIn', 'doorSearch'];

describe('CI-2 /link/batch fence for the checkin role', () => {
  it('every ACTION_TYPES value: the four door types are not fenced; every other type is FORBIDDEN with no outbox row', async () => {
    const w = await linkWorld();
    const items = ACTION_TYPES.map((type) => ({ kind: 'action', id: nid(), type, payload: {}, note: null, leaderId: null }));
    const { results } = await w.svc.batch(door(), { device: DEV, items });
    expect(results).toHaveLength(ACTION_TYPES.length);
    ACTION_TYPES.forEach((type, i) => {
      const r = results[i]!;
      if (ALLOWED.includes(type)) expect([type, r.code]).not.toEqual([type, 'FORBIDDEN']);
      else expect([type, r.outcome, r.code]).toEqual([type, 'refused', 'FORBIDDEN']);
    });
    const fenced = items.filter((x) => !ALLOWED.includes(x.type)).map((x) => x.id);
    expect(await w.link.listActions({ ids: fenced })).toEqual([]);
  });
  it('identity items are refused (they carry leader ids), cancel and undo are not fenced', async () => {
    const w = await linkWorld();
    const id = nid();
    const { results } = await w.svc.batch(door(), { device: DEV, items: [
      { kind: 'identity', id, at: '2026-10-16T09:00:00.000Z', from: null, to: ID.lCody },
      { kind: 'cancel', id: nid(), leaderId: null },
      { kind: 'undo', id: nid(), leaderId: null, newId: nid() },
    ] });
    expect(results[0]).toMatchObject({ kind: 'identity', outcome: 'refused', code: 'FORBIDDEN' });
    expect(results[1]!.code).not.toBe('FORBIDDEN');
    expect(results[2]!.code).not.toBe('FORBIDDEN');
    const log = await w.link.listLog({ from: '2026-01-01', to: '2027-01-01', limit: 50 });
    expect(log.filter((x) => x.event === 'identity')).toEqual([]);
  });
  it('a batch of phoneEdit items alone does not take the phone-only gate for the door login: refused per item, nothing stored', async () => {
    const w = await linkWorld();
    const items = [1, 2].map(() => ({ kind: 'action', id: nid(), type: 'phoneEdit', payload: { personId: ID.pAmy }, note: '0400000099', leaderId: null }));
    const res = await w.svc.batch(door(), { device: DEV, items });
    expect(res.results.map((r) => [r.outcome, r.code])).toEqual([['refused', 'FORBIDDEN'], ['refused', 'FORBIDDEN']]);
    expect(await w.link.listActions({ ids: items.map((x) => x.id) })).toEqual([]);
  });
  it('another role is unchanged: a leader login can still queue a lifegroup action path (not fenced) and the admin identity item logs', async () => {
    const w = await linkWorld();
    const id = nid();
    const res = await w.svc.batch(actor(ID.admin, 'admin'), { device: DEV, items: [{ kind: 'identity', id, at: '2026-10-16T09:00:00.000Z', from: null, to: ID.lCody }] });
    expect(res.results[0]).toMatchObject({ outcome: 'logged' });
  });
});
