// L5 T14: one result poll by id for the door, Lifegroups and Flows (CI-X2, CI-B4, BK-Q2). Real functions, stub timers.
import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml, extractFn } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const FNS = ['_lkApply', '_lkCiWaiting', '_lkWaitMap', '_lkResultPoll', '_lkWithAdmin'];
const prelude = `
  const __c = globalThis.__l5p;
  const S = { user: { id: 'u1', role: 'quad', quad: 'b79' }, get page() { return __c.page; } };
  let LINK = null;
  function __link(v) { if (v !== undefined) LINK = v; return LINK; }
  const document = { get visibilityState() { return __c.vis; } };
  const Date = { now: () => __c.now };
  const setTimeout = (f, ms) => { __c.timers.push({ f, ms, live: true }); return __c.timers.length; };
  const clearTimeout = (n) => { if (__c.timers[n - 1]) __c.timers[n - 1].live = false; };
  const API = { fresh: async (url) => { __c.urls.push(url); return __c.reply; } };
  const _lkLoadPeople = async (svc) => { __c.loads.push(svc); return true; };
  const _lkRefreshView = () => { __c.refresh++; };
  const _lkLoadGroups = async () => { __c.gloads = (__c.gloads || 0) + 1; return true; }; // L5 T16
  const _lkPaintGroups = () => {};
`;
const id = (n: number) => `0b000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function env(page: string, link: Record<string, unknown>) {
  const c: any = { page, vis: 'visible', now: 0, timers: [], urls: [], loads: [], refresh: 0, reply: [] };
  (globalThis as any).__l5p = c;
  const f = loadFns(FNS, prelude, [...FNS, '__link']);
  f.__link({ svc: 'S1', people: {}, loadGen: 0, resGen: 0, ...link });
  return { f, c, L: () => f.__link() };
}
const live = (c: any) => c.timers.filter((t: any) => t.live);

describe('L5 T14 one result poll', () => {
  it('groups page polls /link/actions?ids= at 5 s', async () => {
    const { f, c, L } = env('link-groups', { groups: [{ groupId: 'g1', openAction: { id: id(1), type: 'submitReport', status: 'pending' } }, { groupId: 'g2', openAction: null }],
      gres: {}, mres: { m1: { id: id(2), type: 'addGroupMember', status: 'claimed', groupId: 'g1' } } });
    c.reply = [{ id: id(1), type: 'submitReport', status: 'sent', reason: null, resultAt: '2026-12-04T09:00:00Z' }, { id: id(2), type: 'addGroupMember', status: 'sent', reason: null }];
    f._lkResultPoll();
    expect(live(c).map((t: any) => t.ms)).toEqual([5000]);
    await c.timers[0].f();
    expect(c.urls[0]).toBe('/link/actions?ids=' + [id(1), id(2)].join(','));
    expect(L().gres.g1).toMatchObject({ id: id(1), status: 'sent', resultAt: '2026-12-04T09:00:00Z' });
    expect(L().mres.m1).toMatchObject({ status: 'sent', groupId: 'g1' });
    expect(c.gloads).toBe(1); // L5 T16 CI-Q7: Saved reloads the groups so the report (and Edit) shows
    expect(c.refresh).toBe(1);
  });
  it('flows page too', async () => {
    const { f, c, L } = env('link-flows', { flows: [{ rowId: 'r1', openAction: { id: id(3), type: 'completeStep', status: 'claimed' } }], fres: {} });
    c.reply = [{ id: id(3), type: 'completeStep', status: 'refused', reason: 'step-moved' }];
    f._lkResultPoll();
    await c.timers[0].f();
    expect(L().fres.r1).toMatchObject({ id: id(3), status: 'refused', reason: 'step-moved' });
  });
  it('fixer I-1: a flow step the poll answers sent stays hidden (flowGone) until the console push drops it', async () => {
    const { f, c, L } = env('link-flows', { flows: [{ rowId: 'r1', openAction: { id: id(8), type: 'completeStep', status: 'pending' } }], fres: {} });
    c.reply = [{ id: id(8), type: 'completeStep', status: 'sent', reason: null }];
    f._lkResultPoll();
    await c.timers[0].f();
    expect(L().flowGone).toEqual({ r1: true });
    expect(extractFn(HTML, '_lkLoadFlows')).toContain('LINK.flowGone');
  });
  it('fixer N-3: a report the poll answers sent drops its kept form', async () => {
    const { f, c, L } = env('link-groups', { groups: [{ groupId: 'g1', openAction: { id: id(9), type: 'submitReport', status: 'pending' } }], gres: {}, rfKept: { g1: { note: 'x' } } });
    c.reply = [{ id: id(9), type: 'submitReport', status: 'sent', reason: null }];
    f._lkResultPoll();
    await c.timers[0].f();
    expect(L().rfKept).toEqual({});
  });
  it('fixer I-2: a refusal straight back from /link/batch reopens the form on the open group', () => {
    expect(extractFn(HTML, '_lkResults')).toMatch(/S\.page === 'link-groups' && LINK\.gid && _lkRfRestore\(LINK\.gid\)\) _lkPaintGroups\(\)/);
  });
  it('fixer N-1: the step sheet Call / Text row is two columns', () => {
    expect(HTML).toContain('<div class="call-row lk-mb" style="grid-template-columns:1fr 1fr">');
  });
  it('one timer when switching pages', () => {
    const { f, c, L } = env('link-checkin', { people: { S1: { people: [{ personId: 'p1', mine: true, checkedIn: true, action: { id: id(4), type: 'checkIn', status: 'pending' } }], leaders: [] } },
      flows: [{ rowId: 'r1', openAction: { id: id(5), status: 'pending' } }] });
    f._lkResultPoll();
    c.page = 'link-flows';
    f._lkResultPoll(); f._lkResultPoll();
    expect(live(c)).toHaveLength(1);
    expect(L().ciPage).toBe('link-flows');
  });
  it('stops after 10 min', () => {
    const { f, c, L } = env('link-flows', { flows: [{ rowId: 'r1', openAction: { id: id(6), status: 'pending' } }] });
    f._lkResultPoll();
    c.now = 120_001; L().ciT = null; f._lkResultPoll();
    c.now = 600_001; L().ciT = null; f._lkResultPoll();
    expect(c.timers.map((t: any) => t.ms)).toEqual([5000, 15000]);
  });
  it('a door result that lands reloads the people (BK-Q2: the other phone sees it within one poll)', async () => {
    const { f, c } = env('link-checkin', { people: { S1: { people: [{ personId: 'p1', mine: true, checkedIn: true, action: { id: id(7), type: 'checkIn', status: 'pending' } }], leaders: [] } } });
    c.reply = [{ id: id(7), type: 'checkIn', status: 'sent', reason: null }];
    f._lkResultPoll();
    await c.timers[0].f();
    expect(c.loads).toEqual(['S1']);
  });
  it('door refreshes people on visibility return, and every link repaint and page paint arms the poll', () => {
    expect(HTML).toMatch(/else if \(S\.page === 'link-checkin' && LINK\.svc\) \{ const L = LINK; _lkLoadPeople\(LINK\.svc, true\)/);
    expect(extractFn(HTML, '_lkRefreshView')).toContain('_lkResultPoll();');
    for (const fn of ['_lkPaintGroups', '_lkPaintFlows']) expect(extractFn(HTML, fn)).toContain('_lkResultPoll()');
    expect(HTML).not.toContain('_lkCiPoll');
  });
});
