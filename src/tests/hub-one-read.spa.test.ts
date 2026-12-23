// W0 Y8 (CH-X4, CH-B3, I-1 fix 3): the hub makes one /link/hub read, keeps a failed date's last list, and backs off on any failure.
import { describe, it, expect } from 'vitest';
import { loadIndexHtml, loadFns } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const KINDS = HTML.match(/^const IK_LK_KINDS = .*$/m)![0];
const D = '2026-11-27';
const LIST = { date: D, takenAt: '2026-11-27T08:00:00.000Z', rows: [{ key: 'k1', title: 'Sam Dummyton', actions: [] }] };
const hubView = (o: { lists?: any; failed?: string[] } = {}) => ({ head: { console: { online: true } }, intake: { dates: [], nearPurge: 0 },
  consent: { dates: [{ date: D }], nearPurge: 1 }, lists: o.lists ?? { ['consent|' + D]: LIST }, failed: o.failed ?? [], snap: null, flows: null });

// replies: one per call, a { status } object is thrown.
function hub(replies: any[], I: any = { gen: 0 }) {
  (globalThis as any).__urls = []; (globalThis as any).__replies = replies; (globalThis as any).__I = I;
  return loadFns(['_hubLoad', '_hubLanded', '_hubAskAt', '_hubAskOne'], `${KINDS}
    const _ik = () => globalThis.__I; const _ikSt = () => ({}); const LINK = {};
    const API = { fresh: (u) => { globalThis.__urls.push(u); const r = globalThis.__replies.shift(); return r && r.status ? Promise.reject(r) : Promise.resolve(r); } };
    const _linkOn = () => false; const _ikModuleOn = () => true; const _intakeOn = () => true; const _hubSnapApply = () => true; const _ikLkWarm = () => [];
    const _usLoad = () => Promise.resolve(); const _ikDraw = () => {}; const _ikSchedule = () => {}; const _ikFixRestore = () => {};
    const _hubTitle = () => 'Consents';`, ['_hubLoad']);
}

describe('W0 Y8: the hub reads /link/hub once', () => {
  it('CH-X4: one request per load', async () => {
    const F = hub([hubView(), hubView()]);
    await F._hubLoad(true);
    expect((globalThis as any).__urls).toEqual(['/link/hub']);
    (globalThis as any).__urls.length = 0;
    await F._hubLoad(false);
    expect((globalThis as any).__urls).toEqual(['/link/hub?view=1']);
    const I = (globalThis as any).__I;
    expect(I.hub.lists['consent|' + D]).toEqual(LIST);
    expect(I.nearPurge).toBe(1);
  });
  it('CH-B3: a failed date keeps its last list', async () => {
    const F = hub([hubView(), hubView({ lists: {}, failed: ['consent|' + D] })]);
    await F._hubLoad(true);
    const first = JSON.parse(JSON.stringify((globalThis as any).__I.hub.lists['consent|' + D]));
    await F._hubLoad(true);
    expect((globalThis as any).__I.hub.lists['consent|' + D]).toEqual(first);
  });
  it('I-1 fix 3: 503 doubles the hub poll to 10, 20, 30 s and a good load resets it', async () => {
    const F = hub([{ status: 503 }, { status: 503 }, { status: 503 }, hubView()]);
    const I = (globalThis as any).__I, seen: number[] = [];
    for (let i = 0; i < 4; i++) { await F._hubLoad(true); seen.push(I.hubBack); }
    expect(seen).toEqual([10000, 20000, 30000, 0]);
  });
  it('W0-2-13: any failure (504, 502, no network) backs off, not only 503', async () => {
    const F = hub([{ status: 504 }, { status: 502 }]);
    const I = (globalThis as any).__I, seen: number[] = [];
    for (let i = 0; i < 2; i++) { await F._hubLoad(true); seen.push(I.hubBack); }
    expect(seen).toEqual([10000, 20000]);
  });
  it('W0-2-11: a Refresh-asked date kept from failed (old takenAt) does not hold "Updating" open when the other asked date is new', async () => {
    const D2 = '2026-11-28', ask = Date.now() - 1000;
    const fresh = { ...LIST, date: D2, takenAt: new Date().toISOString() };
    const view = { ...hubView({ lists: { ['consent|' + D2]: fresh }, failed: ['consent|' + D] }), consent: { dates: [{ date: D }, { date: D2 }], nearPurge: 0 } };
    const F = hub([view], { gen: 0, hubAsk: ask, hubAskDates: ['consent|' + D, 'consent|' + D2], hubAsks: { ['consent|' + D]: new Date(ask).toISOString(), ['consent|' + D2]: new Date(ask).toISOString() }, hub: { lists: { ['consent|' + D]: LIST } } });
    await F._hubLoad(true);
    expect((globalThis as any).__I.hubAsk).toBe(0);
    expect((globalThis as any).__I.hubMsg).toBe('Could not load 1 of 2');
  });
  it('a 503 keeps every list the hub had', async () => {
    const F = hub([hubView(), { status: 503 }]);
    await F._hubLoad(true);
    await F._hubLoad(true);
    expect((globalThis as any).__I.hub.lists['consent|' + D]).toEqual(LIST);
  });
});

describe('W0 Y8: _ikSchedule backs off', () => {
  it('_ikSchedule waits I.hubBack when set', () => {
    const delays: number[] = [];
    (globalThis as any).__I = { hubBack: 20000, hubAsk: 1, resend: {} }; (globalThis as any).__delays = delays;
    const F = loadFns(['_ikSchedule'], `${KINDS}
      const _ik = () => globalThis.__I; const S = { page: 'link-intake' }; const _ikOpenAct = () => false;
      const setTimeout = (f, ms) => { globalThis.__delays.push(ms); return 1; }; const clearTimeout = () => {};
      const _ikLkPoll = () => {}; const _ikFixPoll = () => {};`, ['_ikSchedule']);
    F._ikSchedule();
    expect(delays).toEqual([20000]);
    (globalThis as any).__I = { hubAsk: 1, resend: {} }; delays.length = 0;
    F._ikSchedule();
    expect(delays).toEqual([20000]); // a Refresh alone
    (globalThis as any).__I = { hubAsk: 1, resend: { k: 1 } }; delays.length = 0;
    F._ikSchedule();
    expect(delays).toEqual([5000]); // something of mine is on its way
  });
});
