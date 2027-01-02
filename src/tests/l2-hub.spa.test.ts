// L2-SPA hub half (Tasks 7-13): declines follow the server, step-0 question, date + This week, Refresh scope, calm copy,
// Visitor on the no-parent flag, unclear age. Fictional names only.
import './helpers/clock-2026';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';
import { DECLINED_REFUSAL } from '../services/link-intake.service';

const HTML = loadIndexHtml();
const STAGES = HTML.match(/^const HUB_STAGES = .*$/m)![0] + '\n' + HTML.match(/^const HUB_INACT = [\s\S]*?^};$/m)![0];
const NAMES = ['esc', '_hubFold', '_hubAddDays', '_hubFriday', '_hubStage', '_hubStray', '_hubTexted', '_hubTextNext', '_hubReasons', '_hubNext', '_hubFamilies', '_hubModel',
  '_ikAct', '_ikOpenAct', '_ikChip', '_ikReasons', '_ikAnd', '_ikFormName', 'tidyName', '_ikClSplit', '_ikFixText',
  '_hubRows', '_hubM', '_hubChip', '_hubFamRow', '_hubWhy', '_hubSvcLine', '_hubChoiceBtns', '_hubChoicePending', '_hubChoicesFor', '_hubChoiceOn', '_icJs',
  '_hubDeclBtn', '_hubDeclAsk', '_hubDeclAlsoGo', '_hubDeclForm', '_hubPersonRows', '_hubDeclAll', '_hubUndoAll', '_hubMarkRow', '_hubSaveTag', '_hubLoad', '_ikSaveAllGo', '_ikClDecl',
  '_lkCanRemove', '_lkMemOff', '_lkHubOwned'];
const RET = ['_hubFamilies', '_hubModel', '_hubM', '_hubFamRow', '_hubWhy', '_hubDeclAsk', '_hubDeclAlsoGo', '_hubDeclAll', '_hubUndoAll', '_hubMarkRow', '_hubLoad', '_ikSaveAllGo', '_hubChoicesFor', '_ik'];
const P = (n: number) => `9e000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (o: any = {}) => ({ key: P(1), status: 'ready', title: 'Sample Dummyton', reason: '', outcome: '', hasText: false, personId: P(1), family: null, actions: [], declined: false, ...o });
const CUT = (y: string) => Date.parse(y + 'T06:30:00+10:00');

type Opt = { post?: (items: any[]) => any; fresh?: (p: string) => any; queued?: (t: string, r: string, d: string) => any; pre?: string; names?: string[]; ret?: string[]; role?: string; link?: any };
function env(I: any, o: Opt = {}) {
  const calls = { posts: [] as any[], toasts: [] as string[], modals: [] as string[], draws: 0 };
  (globalThis as any).__d = { calls, post: o.post, fresh: o.fresh, queued: o.queued, role: o.role || 'admin', link: o.link || { status: { console: {} } } };
  const F = loadFns([...NAMES, ...(o.names || [])], `${STAGES}
    const __d = globalThis.__d; const __I = ${JSON.stringify(I)}; const _ik = () => __I; const _ikSt = () => ({});
    var S = { page: 'link-intake', user: { id: 'u1', role: __d.role } }; var LINK = __d.link;
    const IK_FIX_REASON = {}; const _ikSeenLine = () => ''; const _lk = {}; const _ikLk = (k) => (_lk[k] = _lk[k] || { kind: k, st: 'idle', res: null }); const _ikLkBusy = () => false;
    const _lkSeen = (x) => x; const _lkDay = (x) => x; const icS = () => ''; const _ikFormRowEnd = () => ''; const _ikClRow = () => ''; const _ikMisRow = () => '';
    const _usRows = []; const _ikLkGo = () => {}; const _ikDraw = () => { __d.calls.draws++; }; const _ikSchedule = () => {}; const _usLoad = () => Promise.resolve();
    const _lkFlowFree = () => true; const _ikModuleOn = () => true; const _lkFirstStep = () => null;
    const _intakeOn = () => true; const _ikFixRestore = () => {}; const _hubSnapApply = () => true; const _ikLkWarm = () => {}; const _lkTime = (x) => x; const _hubTitle = () => 'Consents';
    const IK_LK_KINDS = ['unlinked', 'mismatches', 'forms']; const _hubSendPoll = () => Promise.resolve();
    const toast = (m) => __d.calls.toasts.push(m); const modal = (h) => __d.calls.modals.push(h); const closeModal = () => {};
    const _lkUuid = () => 'id-' + Math.random().toString(36).slice(2);
    const _ikQFind = (t, r, d) => (__d.queued ? __d.queued(t, r, d) : null); const _ikSame = () => false; const _ikLocal = () => {};
    const _ikOutcome = (rs, id) => (rs || []).find((r) => r.id === id) || null;
    const _ikPost = (items) => { __d.calls.posts.push({ p: '/link/batch', items }); return Promise.resolve(__d.post ? __d.post(items) : items.map((i) => ({ kind: 'action', id: i.id, outcome: 'saved' }))); };
    const API = { post: (p, b) => { __d.calls.posts.push({ p, b }); return Promise.resolve(p === '/link/intake/refresh' ? { asked: true, at: new Date().toISOString() } : {}); }, fresh: (p) => Promise.resolve(__d.fresh ? __d.fresh(p) : {}) };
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
  const MSG = DECLINED_REFUSAL;
  it('merge review nit 6: the SPA matches the server refusal text exactly', () => expect(extractFn(HTML, '_ikSaveAllGo')).toContain(`r.message === '${DECLINED_REFUSAL}'`));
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

// ---- Task 8: Decline asks about New People step 0 (CH-?1 C) ----
describe('L2-SPA T8 Decline can leave step 0', () => {
  const D = '2026-11-20', flow = { rowId: P(11), flowId: P(12), stepId: P(13), personId: P(1), consentStep: true, name: 'Dummyton, Sample' };
  const I8 = (withFlow = true) => ({ hub: { lists: { ['intake|' + D]: { date: D, rows: [row()] } }, flows: withFlow ? [flow] : [] }, hubQ: '', fixes: {} });
  const items = (c: any) => c.posts.filter((x: any) => x.p === '/link/batch').flatMap((x: any) => x.items);
  const ask = (o: Opt = {}, withFlow = true) => { const e = env(I8(withFlow), o); e.F._hubDeclAsk('intake', D, P(1), 'Sample Dummyton', 0, 0); return e; };

  it('no c.flow and no form -> no confirm (today\'s path), one intakeMark', async () => {
    const { calls } = ask({}, false);
    await Promise.resolve();
    expect(calls.modals).toHaveLength(0);
    expect(items(calls).map((i: any) => i.type)).toEqual(['intakeMark']);
  });
  it('a flow the login can remove -> the confirm has the unchecked step-0 box', () => {
    const { calls } = ask();
    expect(calls.modals).toHaveLength(1);
    expect(calls.modals[0]).toContain('Also take them off New People step 0?');
    expect(calls.modals[0]).toMatch(/<label class="pe-row"><input type="checkbox" id="hub-s0"(?! checked)/);
  });
  it('checked -> one /link/batch post with intakeMark + removeFromFlowStep from the flow row', async () => {
    const { F, calls, I } = ask();
    I.declAlso.s0 = true;
    await F._hubDeclAlsoGo();
    const b = calls.posts.filter((x: any) => x.p === '/link/batch');
    expect(b).toHaveLength(1);
    expect(b[0].items.map((i: any) => i.type)).toEqual(['intakeMark', 'removeFromFlowStep']);
    expect(b[0].items[1]).toMatchObject({ kind: 'action', payload: { rowId: P(11), flowId: P(12), stepId: P(13), personId: P(1) }, note: null, leaderId: null });
  });
  it('unchecked -> no removeFromFlowStep', async () => {
    const { F, calls } = ask();
    await F._hubDeclAlsoGo();
    expect(items(calls).map((i: any) => i.type)).toEqual(['intakeMark']);
  });
  it('Undo posts only the intakeMark undo', async () => {
    const { F, calls, I } = ask();
    I.declAlso.s0 = true;
    await F._hubDeclAlsoGo();
    calls.posts.length = 0;
    await F._hubUndoAll('intake', D, P(1));
    expect(items(calls).map((i: any) => [i.type, i.payload.mark])).toEqual([['intakeMark', 'undo']]);
  });
  it('console without removeFromFlowStep -> no box (and no confirm with no form)', () => {
    const { calls } = ask({ link: { status: { console: { lastSeenAt: '2026-11-20T00:00:00Z', capabilities: {} } } } });
    expect(calls.modals).toHaveLength(0);
  });
  it('a non-boss login -> no box', () => {
    const { calls } = ask({ role: 'quad' });
    expect(calls.modals).toHaveLength(0);
  });
  it('merge review I-1: the box uses the named row flow, not a stale family index', () => {
    const flow2 = { ...flow, rowId: P(21), personId: P(2), name: 'Codeman, Ava' };
    const I = { hub: { lists: { ['intake|' + D]: { date: D, rows: [row(), row({ key: P(2), personId: P(2), title: 'Ava Codeman' })] } }, flows: [flow, flow2] }, hubQ: '', fixes: {} };
    const e = env(I);
    expect(e.F._hubM().fams[0].kids[0].personId).toBe(P(2)); // index 0 is now Ava (sorted by title)
    e.F._hubDeclAsk('intake', D, P(1), 'Sample Dummyton', 0, 0); // indexes taken before the re-sort
    expect(e.I.declAlso.flow.personId).toBe(P(1));
  });
  it('the remove refused in the reply -> "Declined. Not taken off step 0: <message>"; the Decline stands', async () => {
    const { F, calls, I } = ask({ post: (its: any[]) => its.map((i) => ({ kind: 'action', id: i.id, ...(i.type === 'removeFromFlowStep' ? { outcome: 'refused', message: 'Step <changed>.' } : { outcome: 'saved' }) })) });
    I.declAlso.s0 = true;
    await F._hubDeclAlsoGo();
    expect(calls.toasts.at(-1)).toBe('Declined. Not taken off step 0: Step <changed>.');
    expect(I.decl[`intake|${D}|${P(1)}`]).toBe(true);
  });
});

// ---- Task 9: date on each card and the This week button (CH-Q2, CH-Q3) ----
describe('L2-SPA T9 card date and This week', () => {
  it('card line 1 carries the family date', () => {
    const f = loadFns(['esc', 'fmtDay', '_lkDay', '_hubFamRow'], `const icS = () => ''; const _hubChip = () => ''; const _hubSaveTag = () => ''; const _hubChoicePending = () => false;
      const _hubSvcLine = () => ''; const _hubChoiceBtns = () => ''; const _hubWhy = () => ''; const IK_HOLD = {};`, ['_hubFamRow']);
    const h = f._hubFamRow({ title: 'Sample Dummyton', date: '2026-11-21', kids: [{ name: 'Sample Dummyton', reasons: [] }] }, 0);
    expect(h).toContain('<span class="lk-d">Sat 21 Nov</span>');
    expect(f._hubFamRow({ title: 'Sample Dummyton', date: '', kids: [{ name: 'Sample Dummyton', reasons: [] }] }, 0)).not.toContain('<span class="lk-d">');
  });
  const page = (lists: any) => loadFns(['esc', '_icJs', '_hubNewest', '_hubPage', '_hubTopHtml'], `const __I = { hub: { lists: ${JSON.stringify(lists)} } }; const _ik = () => __I; const _ikSt = () => ({});
    const _hubCheckedAt = () => null; const _lkDay = (x) => x; const _hubAge = () => null; const _hubAsked = () => []; const icS = () => ''; const progBar = () => ''; const _hubWk = () => 'all'; const _ikBanner = () => ''; const _hubBodyHtml = () => '';
    const _ikModuleOn = () => false; const _ikConsentHelp = () => ''; const _lkSeen = (x) => x;`, ['_hubPage'])._hubPage();
  it('This week opens the newest consent date first', () => {
    const h = page({ 'consent|2026-11-14': {}, 'consent|2026-11-21': {}, 'intake|2026-11-28': {} });
    expect(h).toContain(`_cwOpen(&quot;consent&quot;,&quot;2026-11-21&quot;)`);
    expect(h).toContain('>Open sheet: 2026-11-21</button>');
  });
  it('only intake dates -> the newest intake date', () => {
    expect(page({ 'intake|2026-11-21': {}, 'intake|2026-11-28': {} })).toContain(`_cwOpen(&quot;intake&quot;,&quot;2026-11-28&quot;)`);
  });
  it('no dates -> no button', () => {
    expect(page({})).not.toContain('Open sheet');
  });
});

// ---- Task 10: Refresh asks only open lists and retries once (CH-Q4, R-2) ----
describe('L2-SPA T10 Refresh scope and retry', () => {
  const D = '2026-11-20', D2 = '2026-11-13', T0 = Date.parse('2026-11-21T00:00:00Z');
  const R10 = { names: ['_hubRefresh', '_hubAsked', '_hubList', '_hubAskOne', '_hubLanded', '_hubInWeek', '_lkWeekStart', '_lkAddDays', '_hubWk'], ret: ['_hubRefresh'] };
  const asks = (c: any) => c.posts.filter((x: any) => x.p === '/link/intake/refresh').map((x: any) => x.b.mode + '|' + x.b.date).sort();
  const run = async (lists: any, extra: any = {}, fresh?: any) => {
    vi.useFakeTimers(); vi.setSystemTime(T0);
    const e = env({ hub: { lists, flows: [] }, hubWk: 'all', gen: 0, ...extra }, { ...R10, fresh });
    await e.F._hubRefresh();
    return e;
  };
  it('an all-done list and an all-declined list are not asked; an open one is', async () => {
    const { calls } = await run({ ['intake|' + D]: { date: D, rows: [row({ status: 'done' })] }, ['consent|' + D]: { date: D, rows: [row()] },
      ['consent|' + D2]: { date: D2, rows: [row({ declined: true })] } });
    expect(asks(calls)).toEqual(['consent|' + D]);
  });
  it('a list that failed to load is asked', async () => {
    const { calls } = await run({ ['intake|' + D]: { date: D, rows: [row({ status: 'done' })] } }, { hubFailed: ['intake|' + D2] });
    expect(asks(calls)).toEqual(['intake|' + D2]);
  });
  it('nothing open -> the newest list and the forms refresh, so Checked still moves', async () => {
    const { calls } = await run({ ['intake|' + D]: { date: D, rows: [row({ status: 'done' })] }, ['intake|' + D2]: { date: D2, rows: [row({ status: 'done' })] } });
    expect(asks(calls)).toEqual(['intake|' + D]);
    expect(calls.posts.map((x: any) => x.p)).toEqual(['/link/consents/refresh', '/link/intake/refresh']);
  });
  const hubRead = (takenAt: string) => () => ({ head: {}, intake: { dates: [{ date: D }] }, consent: { dates: [] }, lists: { ['intake|' + D]: { date: D, takenAt, rows: [row()] } } });
  it('an unmoved takenAt at 60 s -> exactly one re-ask, then "Console didn\'t answer"', async () => {
    const { F, calls, I } = await run({ ['intake|' + D]: { date: D, takenAt: '2026-11-20T00:00:00Z', rows: [row()] } }, {}, hubRead('2026-11-20T00:00:00Z'));
    expect(asks(calls)).toEqual(['intake|' + D]);
    vi.setSystemTime(T0 + 30e3); await F._hubLoad(true);
    expect(asks(calls)).toHaveLength(1);
    vi.setSystemTime(T0 + 61e3); await F._hubLoad(true);
    vi.setSystemTime(T0 + 70e3); await F._hubLoad(true);
    expect(asks(calls)).toEqual(['intake|' + D, 'intake|' + D]);
    expect(I.hubMsg).toBe('');
    vi.setSystemTime(T0 + 241e3); await F._hubLoad(true);
    expect(asks(calls)).toHaveLength(2);
    expect(I.hubMsg).toBe("Console didn't answer");
  });
  it('a moved takenAt -> no re-ask, no message', async () => {
    const { F, calls, I } = await run({ ['intake|' + D]: { date: D, rows: [row()] } }, {}, hubRead(new Date(T0 + 1000).toISOString()));
    vi.setSystemTime(T0 + 61e3); await F._hubLoad(true);
    expect(asks(calls)).toHaveLength(1);
    expect(I.hubAsk).toBe(0);
    expect(I.hubMsg).toBe('');
  });
});

// ---- Task 11: calm sending copy, busy and stale rules (CH-Q5, CH-B5, CH-B6, CH-Q6) ----
describe('L2-SPA T11 sending copy and busy rules', () => {
  it('CH-Q5: a choice says "Sent. This card updates by itself."', async () => {
    const { F, calls } = env(hub({ 'consent|2026-11-20': { date: '2026-11-20', rows: [row()] } }));
    await F._hubMarkRow('consent', '2026-11-20', P(1), 'visitor', 'consentChoice');
    expect(calls.toasts.at(-1)).toBe('Sent. This card updates by itself.');
  });
  it('CH-Q5: no "one at a time" in the mark, group confirm or Save all; "Nothing was saved" stays', () => {
    for (const n of ['_hubMarkRow', '_hubBulkOpen', '_ikSaveAllGo']) expect(extractFn(HTML, n), n).not.toContain('one at a time');
    expect(extractFn(HTML, '_ikSaveAllGo')).toContain("'Nothing was saved. See each row.'");
  });
  it('CH-Q5: Save all success says "Saving n."', async () => {
    const { F, calls } = env({ sa: { type: 'intakeSave', items: [{ key: P(1), title: 'Sample Dummyton', payload: { date: '2026-11-20', row: P(1) } }] } });
    await F._ikSaveAllGo();
    expect(calls.toasts.at(-1)).toBe('Saving 1.');
  });
  const sched = (I: any) => {
    const F = loadFns(['_ikSchedule', '_hubChoicePending'], `const IK_LK_KINDS = []; const S = { page: 'link-intake' }; const __I = ${JSON.stringify({ resend: {}, fixPoll: 1, ...I })};
      const _ik = () => __I; const _ikOpenAct = () => false; const _ikLkPoll = () => {}; const _ikFixPoll = () => {};
      const _hubM = () => ({ fams: (__I.fams || []) });`, ['_ikSchedule', '_ik']);
    F._ikSchedule(); const on = !!F._ik().poll; clearTimeout(F._ik().poll); return on;
  };
  it('CH-B5: busy with a pending choice card or an open mark; idle without', () => {
    const kid = (status: string) => ({ consent: { date: 'd', row: { actions: [{ type: 'consentChoice', status }] } } });
    expect(sched({ hub: {}, fams: [{ kids: [kid('pending')] }] })).toBe(true);
    expect(sched({ hub: {}, fams: [{ kids: [kid('sent')] }] })).toBe(false);
    expect(sched({ hub: {}, mk: { 'intake|d|k': true } })).toBe(true);
    expect(sched({ hub: {}, mk: {} })).toBe(false);
  });
  const stale = async (seenAgo: number | null) => {
    const link = { status: { console: seenAgo === null ? {} : { lastSeenAt: new Date(Date.now() - seenAgo).toISOString() } } };
    const F = loadFns(['_hubSendPoll'], `const __I = { hubSend: { verb: 'Saving', ids: ['a', 'b'], done: 0 } }; const _ikSt = () => (${JSON.stringify(link)}).status;
      const API = { fresh: () => Promise.resolve([{ id: 'a', status: 'sent' }]) };`, ['_hubSendPoll', '__I']);
    await F._hubSendPoll(F.__I);
    return F.__I.hubSend.stale;
  };
  it('CH-B6: Still… only when the console was last seen over 10 min ago, or never', async () => {
    expect(await stale(4 * 60e3)).toBe(false);
    expect(await stale(11 * 60e3)).toBe(true);
    expect(await stale(null)).toBe(true);
  });
  it('CH-Q6: the Contact allowed group line names the next sync', () => {
    const f = loadFns(['esc', '_ikSaveAllGroups'], '', ['_ikSaveAllGroups']);
    expect(f._ikSaveAllGroups([{ title: 'Sample Dummyton', outcome: 'Contact allowed' }])).toContain('leaders can then contact them after the next sync, about 3 hours</div>');
  });
});

// ---- Task 12: Visitor on the no-parent flag; HUB_DEFAULT out (CH-?2 B, CH-Q9) ----
describe('L2-SPA T12 Visitor on the flag; no HUB_DEFAULT', () => {
  const kid = (reason: string, status = 'needs-you') => ({ intake: null, consent: { date: 'd', row: row({ status, reason }) } });
  it('the console flag "Inactive: no parent in the consent flow" -> [visitor]', () => {
    expect(env({}).F._hubChoicesFor(kid('Inactive: no parent in the consent flow'))).toEqual(['visitor']);
  });
  it('the Profile is Inactive hold is unchanged', () => {
    expect(env({}).F._hubChoicesFor(kid('Profile is Inactive: leave it, or pick Visitor, Leave inactive but update or Church member'))).toEqual(['visitor', 'keepInactive', 'churchMember']);
  });
  it('a ready row with the old default reason gets no special buttons', () => {
    expect(env({}).F._hubChoicesFor(kid('Stays Inactive after the save', 'ready'))).toEqual([]);
  });
  it('the source has no HUB_DEFAULT', () => expect(HTML.includes('HUB_DEFAULT')).toBe(false));
});

// ---- Task 13: unclear row age (RB-?3 A); LT-B7 ----
describe('L2-SPA T13 unclear age; LT-B7', () => {
  const age = (ago: number) => { vi.useFakeTimers(); vi.setSystemTime(Date.parse('2026-12-06T00:00:00Z'));
    return loadFns(['_lkAge'], '', ['_lkAge'])._lkAge(new Date(Date.now() - ago).toISOString()); };
  it('today, n days, n weeks', () => {
    expect(age(3 * 3600e3)).toBe('today');
    expect(age(864e5)).toBe('1 day');
    expect(age(3 * 864e5)).toBe('3 days');
    expect(age(13 * 864e5)).toBe('13 days');
    expect(age(35 * 864e5)).toBe('5 weeks');
    expect(loadFns(['_lkAge'], '', ['_lkAge'])._lkAge('nope')).toBe('');
  });
  it('each unclear row carries its muted age', () => {
    expect(extractFn(HTML, '_lkAdmSavesHtml')).toContain('<span class="lk-d lk-age">${esc(_lkAge(a.createdAt))}</span>');
  });
  // LT-B7 repro (fake-console shape): a needs-you intake row with no person yet, held on two dates, keeps the same row key.
  const r7 = row({ personId: null, status: 'needs-you', reason: 'Waiting for parent form', title: 'Sample Dummyton (Grade 9)' });
  const L7 = { 'intake|2026-11-27': { date: '2026-11-27', rows: [r7] }, 'intake|2026-12-04': { date: '2026-12-04', rows: [r7] } };
  it('LT-B7 (merge review I-2): one kid, the newer date, one Decline; the Decline marks both dates', async () => {
    const { F, calls } = env({ hub: { lists: L7, flows: [] }, hubQ: '', fixes: {} });
    const M = F._hubModel({ lists: L7, flows: [], mis: [] }, 0, CUT, {}, {});
    expect(M.fams).toHaveLength(1);
    expect(M.fams[0].kids).toHaveLength(1);
    expect(M.fams[0].kids[0].intake.date).toBe('2026-12-04');
    expect(M.fams[0].title).toBe('Sample Dummyton (Grade 9)');
    await F._hubDeclAll('intake', '2026-12-04', r7.key);
    const marks = calls.posts.flatMap((x: any) => x.items || []).map((i: any) => i.payload.date).sort();
    expect(marks).toEqual(['2026-11-27', '2026-12-04']);
  });
  it('merge review nit 4: a person declined on an older date with a live newer row keeps the step-0 flow', () => {
    const { F } = env({});
    const fl = { rowId: 'r1', flowId: 'f1', stepId: 's1', personId: P(1), consentStep: true, name: 'Dummyton, Sample' };
    const r = F._hubFamilies({ lists: { 'intake|2026-11-20': { date: '2026-11-20', rows: [row({ declined: true })] }, 'intake|2026-11-27': { date: '2026-11-27', rows: [row()] } }, flows: [fl], mis: [] });
    expect(r.fams[0].kids[0].flow).toBe(fl);
  });
});

// Step 7 Y-?6 B: from 1024 a hub card's actions (one or several) sit in the right column, in one row; an unlinked
// form's per-child Decline / Leave pending are compact buttons, not half-width bands.
describe('step 7 Y-?6 B hub actions on the right', () => {
  const css = HTML.slice(0, HTML.indexOf('</style>'));
  it('the hub card is a two-column grid from 1024 with the actions in column 2, no wrap', () => {
    const m = /@media\(min-width:1024px\)\{(#hub-res \.rc:has\(>\.hub-acts\)[^\n]*)\}\n/.exec(css);
    expect(m).not.toBeNull();
    expect(m![1]).toContain('grid-template-columns:minmax(0,1fr) auto');
    expect(m![1]).toMatch(/#hub-res \.rc>\.hub-acts\{grid-column:2;flex-wrap:nowrap/);
    expect(extractFn(HTML, '_hubFamRow')).toContain('class="li lk-row rc"');
  });
  it('block buttons keep their own width', () => {
    expect(css.indexOf('.lk-blk .rc-foot>.btn{flex:0 0 auto}')).toBeGreaterThan(css.indexOf('.rc-foot>.btn:not(:only-of-type){flex:1 1 140px}'));
  });
});
