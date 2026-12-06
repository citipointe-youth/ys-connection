// L2-SPA hub half (Tasks 7-13): declines follow the server, step-0 question, date + This week, Refresh scope, calm copy,
// Visitor on the no-parent flag, unclear age. Fictional names only.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const STAGES = HTML.match(/^const HUB_STAGES = .*$/m)![0] + '\n' + HTML.match(/^const HUB_INACT = [\s\S]*?^};$/m)![0];
const NAMES = ['esc', '_hubFold', '_hubAddDays', '_hubFriday', '_hubStage', '_hubStray', '_hubTextNext', '_hubReasons', '_hubNext', '_hubFamilies', '_hubModel',
  '_ikAct', '_ikOpenAct', '_ikChip', '_ikReasons', '_ikAnd', '_ikFormName', 'tidyName', '_ikClSplit', '_ikFixText',
  '_hubRows', '_hubM', '_hubChip', '_hubFamRow', '_hubSvcLine', '_hubChoiceBtns', '_hubChoicePending', '_hubChoicesFor', '_hubChoiceOn', '_icJs',
  '_hubDeclBtn', '_hubDeclAsk', '_hubDeclAlsoGo', '_hubDeclForm', '_hubPersonRows', '_hubDeclAll', '_hubUndoAll', '_hubMarkRow', '_hubSaveTag', '_hubLoad', '_ikSaveAllGo', '_ikClDecl'];
const RET = ['_hubFamilies', '_hubModel', '_hubM', '_hubFamRow', '_hubDeclAsk', '_hubDeclAlsoGo', '_hubDeclAll', '_hubUndoAll', '_hubMarkRow', '_hubLoad', '_ikSaveAllGo', '_hubChoicesFor', '_ik'];
const P = (n: number) => `9e000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (o: any = {}) => ({ key: P(1), status: 'ready', title: 'Sample Dummyton', reason: '', outcome: '', hasText: false, personId: P(1), family: null, actions: [], declined: false, ...o });
const CUT = (y: string) => Date.parse(y + 'T06:30:00+10:00');

type Opt = { post?: (items: any[]) => any; fresh?: (p: string) => any; queued?: (t: string, r: string, d: string) => any; pre?: string; names?: string[]; ret?: string[] };
function env(I: any, o: Opt = {}) {
  const calls = { posts: [] as any[], toasts: [] as string[], modals: [] as string[], draws: 0 };
  (globalThis as any).__d = { calls, post: o.post, fresh: o.fresh, queued: o.queued };
  const F = loadFns([...NAMES, ...(o.names || [])], `${STAGES}
    const __d = globalThis.__d; const __I = ${JSON.stringify(I)}; const _ik = () => __I; const _ikSt = () => ({});
    var S = { page: 'link-intake', user: { id: 'u1', role: 'admin' } }; var LINK = { status: { console: {} } };
    const IK_FIX_REASON = {}; const _ikSeenLine = () => ''; const _lk = {}; const _ikLk = (k) => (_lk[k] = _lk[k] || { kind: k, st: 'idle', res: null }); const _ikLkBusy = () => false;
    const _lkSeen = (x) => x; const _lkDay = (x) => x; const icS = () => ''; const _ikFormRowEnd = () => ''; const _ikClRow = () => ''; const _ikMisRow = () => '';
    const _usRows = []; const _ikLkGo = () => {}; const _ikDraw = () => { __d.calls.draws++; }; const _ikSchedule = () => {}; const _usLoad = () => Promise.resolve();
    const _intakeOn = () => true; const _ikFixRestore = () => {}; const _hubSnapApply = () => true; const _ikLkWarm = () => {}; const _lkTime = (x) => x; const _hubTitle = () => 'Consents';
    const IK_LK_KINDS = ['unlinked', 'mismatches', 'forms']; const _hubSendPoll = () => Promise.resolve();
    const toast = (m) => __d.calls.toasts.push(m); const modal = (h) => __d.calls.modals.push(h); const closeModal = () => {};
    const _lkUuid = () => 'id-' + Math.random().toString(36).slice(2);
    const _ikQFind = (t, r, d) => (__d.queued ? __d.queued(t, r, d) : null); const _ikSame = () => false; const _ikLocal = () => {};
    const _ikOutcome = (rs, id) => (rs || []).find((r) => r.id === id) || null;
    const _ikPost = (items) => { __d.calls.posts.push({ p: '/link/batch', items }); return Promise.resolve(__d.post ? __d.post(items) : items.map((i) => ({ kind: 'action', id: i.id, outcome: 'saved' }))); };
    const API = { post: (p, b) => { __d.calls.posts.push({ p, b }); return Promise.resolve({}); }, fresh: (p) => Promise.resolve(__d.fresh ? __d.fresh(p) : {}) };
    ${o.pre || ''}`, [...RET, ...(o.ret || [])]);
  return { F, calls, I: F._ik() };
}
const hub = (lists: any, extra: any = {}) => ({ hub: { lists, flows: [] }, hubQ: '', fixes: {}, ...extra });

afterEach(() => { vi.useRealTimers(); });

// ---- Task 7: declines follow the server (CH-B1, CH-B2, CH-X2) ----
describe('L2-SPA T7 declines follow the server', () => {
  const flow = { rowId: 'r1', flowId: 'f1', stepId: 's1', personId: P(1), consentStep: true, name: 'Dummyton, Sample' };
  const mis = { personId: P(1), submitted: '2026-11-20' };
  const src = (declined: boolean) => ({ lists: { 'intake|2026-11-20': { date: '2026-11-20', rows: [row({ declined })] } }, flows: [flow], mis: [mis] });

  it('CH-B1: a declined person\'s step-0 flow and mis rows are not in _hubFamilies', () => {
    const { F } = env({});
    const r = F._hubFamilies(src(true));
    expect(r.fams).toHaveLength(0);
    expect(r.loose).toEqual([]);
    expect(r.declined).toHaveLength(1);
  });
  it('CH-B1: a consent-row decline (key = person) hides the flow too', () => {
    const { F } = env({});
    const r = F._hubFamilies({ lists: { 'consent|2026-11-20': { date: '2026-11-20', rows: [row({ declined: true })] } }, flows: [flow], mis: [mis] });
    expect(r.fams).toHaveLength(0);
    expect(r.loose).toEqual([]);
  });
  it('CH-B1: an undone decline brings the flow and mis back', () => {
    const { F } = env({ decl: { [`intake|2026-11-20|${P(1)}`]: false } });
    const r = F._hubFamilies(src(true));
    expect(r.fams).toHaveLength(1);
    expect(r.fams[0].kids[0].flow).toBe(flow);
    expect(r.fams[0].kids[0].mis).toEqual({ row: mis, i: 0 });
  });

  // Review Focus 4: the server put declined back to false (a refused Decline), nothing queued.
  const k = `intake|2026-11-20|${P(1)}`;
  const load = async (age: number, queued = false, inFlight = false) => {
    const now = Date.parse('2026-11-21T00:00:00Z');
    vi.useFakeTimers(); vi.setSystemTime(now);
    const { F, I } = env({ decl: { [k]: true }, declAt: { [k]: now - age }, mk: inFlight ? { [k]: true } : {}, gen: 0 },
      { fresh: () => ({ head: {}, intake: { dates: [{ date: '2026-11-20' }] }, consent: { dates: [] }, lists: { 'intake|2026-11-20': { date: '2026-11-20', rows: [row({ declined: false })] } } }),
        queued: (t) => (queued && t === 'intakeMark' ? { id: 'q' } : null) });
    await F._hubLoad(true);
    return I;
  };
  it('server declined:false, no queued mark, reply 6 s old -> I.decl entry dropped (and declAt with it)', async () => {
    const I = await load(6000);
    expect(I.decl[k]).toBeUndefined();
    expect(I.declAt[k]).toBeUndefined();
  });
  it('same at 1 s old -> kept (the hub cache may predate the tap)', async () => {
    const I = await load(1000);
    expect(I.decl[k]).toBe(true);
  });
  it('with a queued mark -> kept', async () => {
    expect((await load(6000, true)).decl[k]).toBe(true);
  });
  it('with the mark still in flight -> kept', async () => {
    expect((await load(6000, false, true)).decl[k]).toBe(true);
  });
  it('_hubMarkRow stamps declAt when the reply arrives', async () => {
    const { F, I } = env(hub({ 'intake|2026-11-20': { date: '2026-11-20', rows: [row()] } }));
    await F._hubMarkRow('intake', '2026-11-20', P(1), 'decline');
    expect(typeof I.declAt[k]).toBe('number');
  });

  // Review Focus 3: Save all started on a declined row.
  const MSG = 'This one is declined. Undo the decline first.';
  const sa = (titles: string[]) => ({ sa: { type: 'intakeSave', items: titles.map((t, i) => ({ key: P(i + 1), title: t, payload: { date: '2026-11-20', row: P(i + 1) } })) } });
  const refuse = (items: any[]) => items.map((i) => ({ kind: 'action', id: i.id, outcome: 'refused', code: 'BAD_REQUEST', message: MSG }));
  it('a Save all refused as declined says "<name> is declined. Undo first."', async () => {
    const { F, calls } = env(sa(['Sample Dummyton']), { post: refuse });
    await F._ikSaveAllGo();
    expect(calls.toasts.at(-1)).toBe('Sample Dummyton is declined. Undo first.');
    expect(calls.toasts.join('|')).not.toContain(MSG);
  });
  it('several: up to 3 names, then "and n more"', async () => {
    const { F, calls } = env(sa(['Ann Codeman', 'Bo Codeman', 'Cy Codeman', 'Di Codeman', 'Ed Codeman']), { post: refuse });
    await F._ikSaveAllGo();
    expect(calls.toasts.at(-1)).toBe('Ann Codeman, Bo Codeman, Cy Codeman and 2 more are declined. Undo first.');
  });
});
