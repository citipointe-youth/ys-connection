// Consent hub tidy (2 Jan 2027): the not-received mark says so, bulk buttons keep to the chosen week, one automatic Refresh per open.
// Fictional names only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
afterEach(() => { vi.useRealTimers(); });

describe('a "Consent not received" mark is never labelled Mark consent', () => {
  const F = loadFns(['_hubNext', '_hubStray', '_hubTexted', '_hubTextNext', '_hubMarkOk', '_hubFriday', '_hubFriAfter', '_hubAddDays'],
    'var S = {};', ['_hubNext']);
  const flow = { consentStep: true, consentFriday: '2026-01-02', notReceivedOk: true, dnc: false, consent: 'unknown' };
  it('no consent row, Friday passed: Mark not received', () => {
    expect(F._hubNext({ name: 'Ava Sample', stage: 'decided', intake: null, consent: null, flow, mis: null })).toEqual(['mark', 'Mark not received']);
  });
  it('a consent row to record keeps Mark consent', () => {
    const consent = { date: '2026-01-02', row: { status: 'ready', outcome: 'Contact allowed' } };
    expect(F._hubNext({ name: 'Ava Sample', stage: 'decided', intake: null, consent, flow, mis: null })).toEqual(['consent', 'Mark consent']);
  });
  it('the explaining sentence is gone', () => { expect(HTML).not.toContain('Mark consent records'); });
});

describe('stage bulk buttons keep to the chosen week', () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-18T02:00:00Z')); // Fri 18 Dec
  const CUR = '2026-12-18', OLD = '2026-12-04';
  const kid = (d: string, rowId: string) => ({ intake: null, consent: { date: d }, flow: { rowId } });
  const model = { fams: [{ date: CUR, kids: [kid(CUR, 'r-cur')] }, { date: OLD, kids: [kid(OLD, 'r-old')] }] };
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-18T02:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });
  const env = (wk: string) => {
    const g: any = ((globalThis as any).__w = { wk, modal: '', pushed: [] as string[], model });
    const F = loadFns(['esc', '_hubBulkAt', '_hubBulkN', '_hubBulkBtn', '_hubTextAll', '_hubBulkHtml', '_hubNrRows', '_hubNrBtn', '_hubNrWeek', '_hubNrOpen', '_hubNrGo', '_lkFlowFree', '_hubInWeek', '_hubWk', '_lkWeekStart', '_lkAddDays'],
      `const __w = globalThis.__w, IK_UNDO = ''; const _ikFormName = (s) => s, _hubM = () => __w.model;
      const I = { hubWk: __w.wk, hub: { bulk: { consent: { '${CUR}': { n: 1 }, '${OLD}': { n: 4 } } }, nr: { ids: ['r-cur', 'r-old'], left: ['r-cur', 'r-old'] } } };
      const _ik = () => I, _ikDraw = () => {}, _lkCapOff = () => false, _lkFlowAct = () => null, getMyLeaderId = () => 'me', _lkIamPick = () => {};
      const _lkFlowRow = (id) => ({ rowId: id, name: 'Name ' + id });
      const modal = (h) => { __w.modal = h; }, closeModal = () => {}, toast = () => {}, LINK = {}, _lkUuid = () => 'u', _lkPush = (a) => __w.pushed.push(a.payload.rowId);`,
      ['_hubBulkHtml', '_hubNrOpen', '_hubNrGo']);
    return { F, g };
  };
  it('count and onclick carry the week', () => {
    expect(env('cur').F._hubBulkHtml('decided', model)).toContain(`_hubBulkOpen('consent', 'cur')">Save all 1<`);
    expect(env('all').F._hubBulkHtml('decided', model)).toContain(`_hubBulkOpen('consent', 'all')">Save all 5<`);
  });
  it('Mark all not received: button, confirm and what is sent are the chosen week only', () => {
    const e = env('cur');
    expect(e.F._hubBulkHtml('decided', model)).toContain('Mark all 1 not received');
    e.F._hubNrOpen();
    expect(e.g.modal).toContain('Name r-cur');
    expect(e.g.modal).not.toContain('Name r-old');
    e.F._hubNrGo();
    expect(e.g.pushed).toEqual(['r-cur']);
    expect(env('all').F._hubBulkHtml('decided', model)).toContain('Mark all 2 not received');
  });
});

describe('one automatic Refresh when the hub opens on an old list', () => {
  const open = (o: any = {}) => {
    const g: any = ((globalThis as any).__a = { asks: 0, age: { stale: true }, online: true, I: { key: null, hubAsk: 0 }, ...o });
    const F = loadFns(['renderLinkIntake', '_hubAutoRefresh'],
      `const __a = globalThis.__a; const S = { page: 'link-intake' }; const _ik = () => __a.I, _hubAge = () => __a.age, _ikSt = () => ({ console: { online: __a.online } });
      const _hubRefresh = () => { __a.asks++; __a.I.hubAsk = 1; }; const setApp = () => {}, shell = (x) => x, esc = (s) => s, _hubTitle = () => '', _ikPageHtml = () => '', _ikLoad = async () => {}, _hubLoad = async () => {};`,
      ['renderLinkIntake']);
    return { F, g };
  };
  it('asks once, and not again while that one runs', async () => {
    const e = open(); await e.F.renderLinkIntake(); await e.F.renderLinkIntake();
    expect(e.g.asks).toBe(1);
  });
  it('not for a fresh list, an offline console, a running ask or an open family', async () => {
    for (const o of [{ age: { stale: false } }, { age: null }, { online: false }, { I: { hubAsk: 5 } }, { I: { key: 'k', hubAsk: 0 } }]) {
      const e = open(o); await e.F.renderLinkIntake();
      expect(e.g.asks, JSON.stringify(o)).toBe(0);
    }
  });
});
