// Auto run, task 8: the SPA's bulk paths read the server picker (GET /link/hub/pick) and the hub.bulk counts; no client-side row picking.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';
import { STEPS_LEFT_TABLE } from './helpers/steps-left-table';

const D = '2026-12-11';
const flush = () => new Promise((r) => setTimeout(r, 0));
const item = (key: string, title: string, o: any = {}) => ({ key, title, outcome: '', payload: { date: D, row: key, confirmed: ['s'], one: false }, ...o });

function env(reply: any, o: { resend?: Record<string, any>; debT?: any; bulk?: any } = {}) {
  const calls = { fresh: [] as any[], modal: [] as string[], toasts: [] as string[], go: 0 };
  const I: any = { saBusy: false, resend: o.resend || {}, debT: o.debT || null, hub: { lists: {}, bulk: o.bulk || { save: { [D]: { n: 2, assume: 0 } } } } };
  (globalThis as any).__p = { calls, I, reply };
  const F = loadFns(['_hubBulkOpen', '_ikSkipLabel', '_ikSkipToast'], `const { calls, I, reply } = globalThis.__p;
    const _ik = () => I, _ikDraw = () => {}, _here = () => ({}), _still = () => true, _ikHoldReason = () => '';
    const API = { fresh: (u, q) => { calls.fresh.push([u, q]); return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply); } };
    const toast = (m) => calls.toasts.push(m), modal = (h) => calls.modal.push(h), esc = (s) => String(s);
    const _ikSaveAllGo = () => { calls.go++; }, _ikSaveAllGroups = () => '', _ikD26 = () => '';`, ['_hubBulkOpen']);
  return { F, I, calls };
}

describe('hub-pick spa: client row pickers are gone', () => {
  it('_hubBulkRows and _cwRows are absent from public/index.html', () => {
    const html = loadIndexHtml();
    expect(html).not.toMatch(/_hubBulkRows/);
    expect(html).not.toMatch(/_cwRows/);
  });
});

describe('hub-pick spa: _hubBulkOpen', () => {
  it('one API.fresh to the picker for that date; Run auto goes straight to the save', async () => {
    const e = env({ items: [item('a', 'Sample One')], skipped: [] });
    await e.F._hubBulkOpen('save', null, { date: D, auto: true });
    expect(e.calls.fresh).toEqual([['/link/hub/pick?kind=save&date=' + D, true]]);
    expect(e.calls.modal).toHaveLength(0);
    expect(e.calls.go).toBe(1);
    expect(e.I.sa.items.map((x: any) => x.key)).toEqual(['a']);
    expect(e.I.saBusy).toBe(false);
  });
  it('a week button asks wk=; a stage button asks no scope', async () => {
    let e = env({ items: [item('a', 'Sample One')], skipped: [] });
    await e.F._hubBulkOpen('text', 'cur');
    expect(e.calls.fresh[0][0]).toBe('/link/hub/pick?kind=text&wk=cur');
    e = env({ items: [item('a', 'Sample One')], skipped: [] });
    await e.F._hubBulkOpen('consent');
    expect(e.calls.fresh[0][0]).toBe('/link/hub/pick?kind=consent');
  });
  it('an item with I.resend[key] moves to skipped; I.debT drops them all', async () => {
    let e = env({ items: [item('a', 'Sample One'), item('b', 'Dummyton Two')], skipped: [] }, { resend: { b: true } });
    await e.F._hubBulkOpen('save', null, { date: D });
    expect(e.I.sa.items.map((x: any) => x.key)).toEqual(['a']);
    expect(e.calls.modal[0]).toContain('Dummyton Two');
    e = env({ items: [item('a', 'Sample One')], skipped: [] }, { debT: 1 });
    await e.F._hubBulkOpen('save', null, { date: D });
    expect(e.I.sa).toBeUndefined();
    expect(e.calls.toasts).toEqual(['1 not saved: 1 not sent yet. Retrying']);
  });
  it('Review Focus 5: 1 item + 1 skipped against bulk n 2: the modal names the skipped title and posts only the one', async () => {
    const e = env({ items: [item('a', 'Sample One')], skipped: [{ title: 'Codeman Three', why: 'need a choice' }] });
    await e.F._hubBulkOpen('save', null, { date: D });
    expect(e.calls.modal).toHaveLength(1);
    expect(e.calls.modal[0]).toContain('Not included');
    expect(e.calls.modal[0]).toContain('Codeman Three');
    expect(e.calls.modal[0]).toContain('Save 1');
    expect(e.I.sa.items).toHaveLength(1);
  });
  it('everything skipped: the toast groups the reasons; nothing at all: the plain toast; a failed read: a retry toast', async () => {
    let e = env({ items: [], skipped: [{ title: 'A', why: 'need a choice' }, { title: 'B', why: 'need a choice' }] });
    await e.F._hubBulkOpen('save', null, { date: D });
    expect(e.calls.toasts).toEqual(['2 not saved: 2 need a choice']);
    e = env({ items: [], skipped: [] });
    await e.F._hubBulkOpen('text');
    expect(e.calls.toasts[0]).toMatch(/^Nothing to do yet/);
    e = env(new Error('x'));
    await e.F._hubBulkOpen('save');
    expect(e.calls.toasts[0]).toMatch(/Try again/);
    expect(e.I.saBusy).toBe(false);
  });
  it('a second tap while one is reading does nothing', async () => {
    const e = env({ items: [item('a', 'Sample One')], skipped: [] });
    e.I.saBusy = true;
    await e.F._hubBulkOpen('save');
    expect(e.calls.fresh).toHaveLength(0);
  });
});

describe('hub-pick spa: button counts read hub.bulk', () => {
  const kid = (date: string) => ({ intake: { date, row: {} } });
  afterEach(() => vi.useRealTimers());
  it('sums the dates in M; the week filter drops the other weeks', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-09T02:00:00Z')); // a Wednesday, site time
    (globalThis as any).__b = { hub: { bulk: { save: { '2026-12-11': { n: 2, assume: 0 }, '2026-11-20': { n: 3, assume: 0 } }, text: { '2026-12-11': { n: 1, assume: 0 } } } }, saBusy: false };
    const B = loadFns(['esc', '_hubBulkAt', '_hubBulkN', '_hubBulkBtn', '_hubTextAll', '_hubBulkHtml', '_hubInWeek', '_lkWeekStart', '_lkAddDays'],
      `const I = globalThis.__b, _ik = () => I, _hubNrBtn = () => '', _hubWk = () => 'all';`, ['_hubBulkBtn', '_hubBulkHtml', '_hubBulkN']);
    const M = { fams: [{ kids: [kid('2026-12-11'), kid('2026-11-20')] }] };
    expect(B._hubBulkN(M, 'save')).toBe(5);
    expect(B._hubBulkN(M, 'save', 'cur')).toBe(2);
    expect(B._hubBulkN(M, 'save', 'last')).toBe(0);
    expect(B._hubBulkN({ fams: [{ kids: [kid('2026-12-11')] }] }, 'save')).toBe(2);
    expect(B._hubBulkBtn(M, 'save', (n: number) => 'Save all ' + n, 'cur')).toContain("_hubBulkOpen('save', 'cur')");
    expect(B._hubBulkBtn(M, 'save', (n: number) => 'Save all ' + n, 'last')).toBe('');
    const h = B._hubBulkHtml('elvanto', M).replace(/<[^>]*>/g, '|');
    expect(h).toContain('Save all 5'); expect(h).not.toContain('Text all'); // the strip above the lists has it
    expect(B._hubBulkHtml('decided', M)).toBe('');
  });
});

describe('hub-pick spa: the stepsLeft table, the same rows as the server (hub-pick.test.ts)', () => {
  const T = loadFns(['_hubStage', '_hubNext', '_hubStray', '_hubTexted', '_hubTextNext', '_hubFriday', '_hubAddDays', '_hubFriAfter', '_hubMarkOk']);
  it.each(STEPS_LEFT_TABLE)('stepsLeft %s, newest save %s: (save %s) the card offers the text %s', (stepsLeft, s, _save, wantText, over) => {
    const ir = { key: 'r1', status: 'ready', title: 'Sample, Codeman', reason: '', outcome: '', hasText: true, stepsLeft, actions: s ? [{ type: 'intakeSave', status: s }] : [], ...over };
    const c: any = { name: 'Codeman Sample', personId: 'p', intake: { date: D, row: ir }, consent: null, flow: null, mis: null };
    c.stage = T._hubStage(c, 0, () => 1, true);
    expect((T._hubNext(c) || [])[0] === 'text').toBe(wantText);
  });
});
