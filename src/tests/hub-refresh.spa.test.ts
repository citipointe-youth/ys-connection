// Consent hub Refresh: one truthful "Checked" time and a count while it runs. A list has landed when its takenAt is at or
// after the ask time the server gave, so the phone's own clock never matters. Fictional names only.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const KINDS = HTML.match(/^const IK_LK_KINDS = .*$/m)![0];
const T0 = Date.parse('2026-11-27T00:00:00Z'); // Fri 27 Nov, 10 am Brisbane
const D = '2026-11-27', D2 = '2026-11-20', IN = 'intake|' + D, CO = 'consent|' + D, OLD = 'intake|' + D2;
const BEFORE = '2026-11-26T20:00:00.000Z', AFTER = '2026-11-27T00:01:00.000Z';
const ASK = '2026-11-27T00:00:00.000Z'; // the server's time of the ask
const list = (o: any = {}) => ({ takenAt: BEFORE, stale: false, refreshAskedAt: null, rows: [{ key: 'k', status: 'ready' }], ...o });
const NAMES = ['esc', '_hubLoad', '_hubRefresh', '_hubAsked', '_hubList', '_hubAskOne', '_hubCheckedAt', '_hubLanded', '_hubAskText', '_hubAge', '_hubPage', '_hubTopHtml', '_ikBanner', '_hubNewest', '_hubWk', '_hubSetWk', '_hubInWeek', '_lkWeekStart', '_lkAddDays'];

function hub(lists: any, o: any = {}) {
  vi.useFakeTimers(); vi.setSystemTime(T0);
  const g: any = ((globalThis as any).__h = { posts: [] as any[], at: ASK as string | null, lost: [] as string[], toasts: [] as string[], view: { lists, failed: [] as string[], snap: { live: true, kinds: {} } } });
  const F = loadFns(NAMES, `${KINDS}
    const __h = globalThis.__h, __I = ${JSON.stringify({ gen: 0, hubWk: 'all', lkPre: 1, hub: { lists, snap: { live: true, kinds: {} } }, ...o })};
    const _ik = () => __I; const _ikSt = () => ({ console: { online: true, lastSeenAt: 'x' } }); const LINK = {};
    const localStorage = { getItem: () => null, setItem: () => {} };
    const _ikLk = (k) => ({ res: ((__I.hub.snap || {}).kinds || {})[k] || null });
    const API = { post: (p, b) => { __h.posts.push(p === '/link/intake/refresh' ? b.mode + '|' + b.date : p); return __h.at && !__h.lost.includes(b.mode + '|' + b.date) ? Promise.resolve({ asked: true, at: __h.at }) : Promise.reject({ status: 503 }); },
      fresh: () => { const dates = (m) => Object.keys(__h.view.lists).concat(__h.view.failed).filter((k) => k.startsWith(m + '|')).map((k) => ({ date: k.split('|')[1] }));
        return Promise.resolve({ head: {}, intake: { dates: dates('intake') }, consent: { dates: dates('consent') }, flows: null, ...__h.view }); } };
    const toast = (m) => __h.toasts.push(m); const _ikModuleOn = () => false; const _ikConsentHelp = () => ''; const _intakeOn = () => true; const _hubSnapApply = () => true; const _ikLkWarm = () => []; const _hubRows = () => null;
    const _ikQFind = () => null; const _usLoad = () => Promise.resolve(); const _ikDraw = () => {}; const _ikSchedule = () => {}; const _ikFixRestore = () => {}; const _ikLkGo = () => {};
    const _lkSeen = (x) => x; const _lkDay = (x) => x; const icS = () => ''; const progBar = () => ''; const _icJs = (x) => x; const _hubBodyHtml = () => ''; const _hubTitle = () => 'Consents';`,
    ['_hubLoad', '_hubRefresh', '_hubPage', '_hubSetWk', '_ik']);
  const poll = async (sec: number, v: any) => { Object.assign(g.view, v); vi.setSystemTime(T0 + sec * 1000); await F._hubLoad(true); };
  return { F, I: F._ik(), srv: g, posts: g.posts as string[], toasts: g.toasts as string[], poll, text: () => F._hubPage().replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ') };
}
afterEach(() => { vi.useRealTimers(); });

describe('Checked counts exactly the lists Refresh asks for', () => {
  const done = { rows: [{ key: 'k', status: 'done' }] };
  it('the oldest open list of the shown week; a done list and another week never count', async () => {
    const h = hub({ [IN]: list({ takenAt: AFTER }), [CO]: list(), [OLD]: list({ takenAt: '2026-11-20T00:00:00.000Z' }) }, { hubWk: 'cur' });
    expect(h.text()).toContain('Checked ' + BEFORE);
    await h.F._hubRefresh();
    expect(h.posts.filter((x) => x.includes('|')).sort()).toEqual([CO, IN]);
    const d = hub({ [IN]: list({ takenAt: AFTER }), [CO]: list(done) }, { hubWk: 'cur' });
    expect(d.text()).toContain('Checked ' + AFTER);
  });
  it('nothing open: the newest list is asked, so a Refresh still moves Checked', async () => {
    const h = hub({ [IN]: list(done), [OLD]: list(done) });
    await h.F._hubRefresh();
    expect(h.posts.filter((x) => x.includes('|'))).toEqual([IN]);
    await h.poll(60, { lists: { [IN]: list({ ...done, takenAt: AFTER }), [OLD]: list(done) } });
    expect(h.I.hubAsk).toBe(0);
    expect(h.text()).toContain('Checked ' + AFTER);
  });
  it('one of them never read, or not loaded: no Checked time; only never read says Not checked yet', () => {
    const never = hub({ [IN]: list({ takenAt: AFTER }), [CO]: list({ takenAt: null, rows: [] }) }).text();
    expect(never).not.toContain('Checked 2');
    expect(never).toContain('Not checked yet. Press Refresh to ask the console.');
    const lost = hub({ [IN]: list({ takenAt: AFTER }) }, { hubFailed: [CO] }).text();
    expect(lost).not.toContain('Checked 2');
    expect(lost).not.toContain('Not checked yet');
  });
  it('a refresh that finishes the last open list: Checked is that read, not the older done list of the same day', async () => {
    const h = hub({ [IN]: list(done), [CO]: list() });
    await h.F._hubRefresh();
    await h.poll(60, { lists: { [IN]: list(done), [CO]: list({ ...done, takenAt: AFTER }) } });
    expect(h.text()).toContain('Checked ' + AFTER);
  });
  it('All: asked one at a time, newest date first', async () => {
    const h = hub({ [OLD]: list(), [IN]: list(), ['consent|2026-11-13']: list() });
    await h.F._hubRefresh();
    expect(h.posts.filter((x) => x.includes('|'))).toEqual([IN, OLD, 'consent|2026-11-13']);
  });
});

describe('the words in every state', () => {
  it('never read: Not checked yet, no Checked time', () => {
    const t = hub({ [IN]: list({ takenAt: null }) }).text();
    expect(t).toContain('Not checked yet. Press Refresh to ask the console.');
    expect(t).not.toContain('Checked 2');
  });
  it('over 2 hours old stays up while a Refresh runs (nothing jumps), without the Tap Refresh', async () => {
    const h = hub({ [IN]: list({ stale: true }) });
    expect(h.text()).toContain('Over 2 hours old. Tap Refresh.');
    await h.F._hubRefresh();
    expect(h.text()).toContain('Over 2 hours old.');
    expect(h.text()).not.toContain('Tap Refresh');
    await h.poll(60, { lists: { [IN]: list({ takenAt: AFTER }) } });
    expect(h.text()).not.toContain('Over 2 hours old');
  });
  it('a Refresh that lands says Lists updated once; one that fails is amber and says no such thing', async () => {
    const h = hub({ [IN]: list() });
    await h.F._hubRefresh(); expect(h.toasts).toEqual([]);
    await h.poll(60, { lists: { [IN]: list({ takenAt: AFTER }) } });
    await h.poll(80, {});
    expect(h.toasts).toEqual(['Lists updated.']);
    const f = hub({ [IN]: list() });
    f.srv.at = null; await f.F._hubRefresh();
    expect(f.toasts).toEqual([]);
    expect(f.F._hubPage()).toContain('<span class="lk-st wait" role="status"> · Not sent. Try again.</span>');
  });
  it('a Refresh that lands while another week is shown says nothing there', async () => {
    const h = hub({ [IN]: list(), [OLD]: list() }, { hubWk: 'cur' });
    await h.F._hubRefresh(); h.F._hubSetWk('last');
    await h.poll(60, { lists: { [IN]: list({ takenAt: AFTER }), [OLD]: list() } });
    expect(h.toasts).toEqual([]);
  });
  it('one list: Updating…; done with nothing changed: Checked moves and no other message', async () => {
    const h = hub({ [IN]: list() });
    await h.F._hubRefresh();
    expect(h.text()).toContain('Updating…');
    await h.poll(60, { lists: { [IN]: list({ takenAt: AFTER }) } });
    expect(h.I.hubAsk).toBe(0);
    expect(h.I.hubMsg).toBe('');
    expect(h.text()).toMatch(/Checked 2026-11-27T00:01:00.000Z · Refresh/);
  });
  it('several: Updating list 1 of 3…, then 2 of 3… as they land', async () => {
    const h = hub({ [IN]: list(), [CO]: list(), [OLD]: list() });
    await h.F._hubRefresh();
    expect(h.text()).toContain('Updating list 1 of 3…');
    await h.poll(30, { lists: { [IN]: list({ takenAt: AFTER }), [CO]: list({ refreshAskedAt: BEFORE }), [OLD]: list({ refreshAskedAt: BEFORE }) } });
    expect(h.text()).toContain('Updating list 2 of 3…');
  });
  it('timed out: none landed, or how many did not', async () => {
    const h = hub({ [IN]: list(), [CO]: list() });
    await h.F._hubRefresh();
    await h.poll(479, {}); expect(h.I.hubAsk).not.toBe(0);
    await h.poll(481, {}); expect(h.I.hubMsg).toBe("Console didn't answer");
    const p = hub({ [IN]: list(), [CO]: list() });
    await p.F._hubRefresh();
    await p.poll(481, { lists: { [IN]: list({ takenAt: AFTER }), [CO]: list({ refreshAskedAt: BEFORE }) } });
    expect(p.I.hubMsg).toBe("1 of 2 lists didn't update");
    expect(p.text()).toContain('Checked ' + BEFORE);
  });
  it('many lists: gives up at 20 min, when the asks themselves end', async () => {
    const h = hub(Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['intake|2026-11-' + String(10 + i), list()])));
    await h.F._hubRefresh();
    await h.poll(1199, {}); expect(h.I.hubAsk).not.toBe(0);
    await h.poll(1201, {}); expect(h.I.hubMsg).toBe("Console didn't answer");
  });
  it('one landed, one unanswered, one not loaded: both are said', async () => {
    const h = hub({ [IN]: list(), [CO]: list(), [OLD]: list() });
    await h.F._hubRefresh();
    await h.poll(721, { lists: { [IN]: list({ takenAt: AFTER }), [CO]: list() }, failed: [OLD] });
    expect(h.I.hubMsg).toBe("1 of 3 lists didn't update. 1 of 3 lists didn't load");
  });
  it('a list the app could not load never holds it open, and is said', async () => {
    const h = hub({ [IN]: list(), [CO]: list() });
    await h.F._hubRefresh();
    await h.poll(60, { lists: { [IN]: list({ takenAt: AFTER }) }, failed: [CO] });
    expect(h.I.hubAsk).toBe(0);
    expect(h.I.hubMsg).toBe("1 of 2 lists didn't load");
  });
  it('another week clears the last message', async () => {
    const h = hub({ [IN]: list() }, { hubMsg: "Console didn't answer", hubAskWk: 'all' });
    h.F._hubSetWk('last');
    expect(h.I.hubMsg).toBe('');
    expect(extractFn(HTML, 'renderLinkIntake')).toContain("if (!I.hubAsk) I.hubMsg = '';");
  });
});

describe('landed', () => {
  it('a push that began before the tap does not end it, though its takenAt moved', async () => {
    const h = hub({ [IN]: list() });
    await h.F._hubRefresh();
    await h.poll(20, { lists: { [IN]: list({ takenAt: '2026-11-26T23:59:59.000Z' }) } });
    expect(h.I.hubAsk).not.toBe(0);
    await h.poll(40, { lists: { [IN]: list({ takenAt: ASK }) } });
    expect(h.I.hubAsk).toBe(0);
  });
  it('one of two asks did not get through: a moved takenAt is not a landing; asked again at 60 s, even while the app shows an ask', async () => {
    const h = hub(fri), co = list({ refreshAskedAt: ASK });
    h.srv.lost = [IN]; await h.F._hubRefresh();
    const n = h.posts.length;
    await h.poll(20, { lists: { [IN]: list({ takenAt: AFTER, refreshAskedAt: BEFORE }), [CO]: co } });
    expect(h.text()).toContain('Updating list 1 of 2…');
    h.srv.lost = []; h.srv.at = '2026-11-27T00:01:01.000Z';
    await h.poll(61, {}); expect(h.posts.slice(n)).toEqual([IN]); expect(h.I.hubAsk).not.toBe(0);
    await h.poll(81, { lists: { [IN]: list({ takenAt: '2026-11-27T00:01:10.000Z' }), [CO]: list({ takenAt: '2026-11-27T00:01:10.000Z' }) } });
    expect(h.I.hubAsk).toBe(0);
  });
  it('a phone clock 5 min fast changes nothing', async () => {
    const h = hub({ [IN]: list() });
    vi.setSystemTime(T0 + 300e3); await h.F._hubRefresh();
    await h.poll(360, { lists: { [IN]: list({ takenAt: AFTER }) } });
    expect(h.I.hubAsk).toBe(0);
  });
  it('60 s with the ask not held by the app: asked once more; held: not', async () => {
    const h = hub({ [IN]: list(), [CO]: list() });
    await h.F._hubRefresh();
    const n = h.posts.length;
    for (const s of [61, 70]) await h.poll(s, { lists: { [IN]: list({ refreshAskedAt: '2026-11-27T00:00:00.000Z' }), [CO]: list() } });
    expect(h.posts.slice(n)).toEqual([CO]);
  });
  it('no list in the week: waits for the consent lists alone, or not at all on an older console', async () => {
    const k = (t: string) => ({ unlinked: { takenAt: t }, mismatches: { takenAt: t }, forms: null });
    const h = hub({}, { hub: { lists: {}, snap: { live: true, kinds: k(BEFORE) } } });
    await h.F._hubRefresh();
    await h.poll(20, { snap: { live: true, kinds: k(BEFORE) } }); expect(h.I.hubAsk).not.toBe(0);
    await h.poll(40, { snap: { live: true, kinds: k(AFTER) } }); expect(h.I.hubAsk).toBe(0); expect(h.I.hubMsg).toBe('');
    const o = hub({}, { hub: { lists: {}, snap: { live: false } } });
    await o.F._hubRefresh();
    expect(o.I.hubAsk).toBe(0);
  });
});

const UPD = 'Updating';
const fri = { [IN]: list(), [CO]: list() };

describe('a finished message is taken back', () => {
  it('timed out, then the list lands: the time moves and the message goes', async () => {
    const h = hub(fri);
    await h.F._hubRefresh();
    await h.poll(481, { lists: { [IN]: list({ takenAt: AFTER }), [CO]: list({ refreshAskedAt: BEFORE }) } });
    expect(h.text()).toContain("Refresh · 1 of 2 lists didn't update");
    await h.poll(540, { lists: { [IN]: list({ takenAt: AFTER }), [CO]: list({ takenAt: AFTER }) } });
    expect(h.text()).toContain('Checked ' + AFTER + ' · Refresh');
    expect(h.text()).not.toContain("didn't answer");
  });
  it('one read may take 4 min a list before it counts as unanswered', async () => {
    const h = hub({ [IN]: list() });
    await h.F._hubRefresh();
    await h.poll(61, {});
    await h.poll(239, {}); expect(h.text()).toContain('Updating…');
    await h.poll(241, {}); expect(h.text()).toContain("Refresh · Console didn't answer");
  });
  it('a list that did not load, then loads freshly read: the message goes', async () => {
    const h = hub(fri);
    await h.F._hubRefresh();
    await h.poll(20, { lists: { [IN]: list({ takenAt: AFTER }) }, failed: [CO] });
    expect(h.text()).toContain("Refresh · 1 of 2 lists didn't load");
    await h.poll(80, { lists: { [IN]: list({ takenAt: AFTER }), [CO]: list({ takenAt: AFTER }) }, failed: [] });
    expect(h.text()).not.toContain("didn't load");
  });
  it('a list that did not load, then loads not yet read: the wait goes on, nobody is blamed', async () => {
    const h = hub(fri);
    await h.F._hubRefresh();
    await h.poll(20, { lists: { [IN]: list({ takenAt: AFTER }) }, failed: [CO] });
    await h.poll(40, { lists: { [IN]: list({ takenAt: AFTER }), [CO]: list({ refreshAskedAt: BEFORE }) }, failed: [] });
    expect(h.text()).toContain('Updating list 2 of 2…');
    expect(h.text()).not.toMatch(/didn't|Not sent/);
    await h.poll(100, { lists: { [IN]: list({ takenAt: AFTER }), [CO]: list({ takenAt: AFTER }) } });
    expect(h.text()).toContain('Checked ' + AFTER + ' · Refresh');
    expect(h.text()).not.toMatch(/Updating|didn't/);
  });
});

describe('a refresh belongs to its week', () => {
  const last = { rows: [{ key: 'k', status: 'ready' }], stale: true };
  const both = { [IN]: list(), [OLD]: list(last) };
  it('another week shows plain Refresh and its own age warning, and can start its own', async () => {
    const h = hub(both, { hubWk: 'cur' });
    await h.F._hubRefresh();
    expect(h.text()).toContain(UPD);
    h.F._hubSetWk('last');
    expect(h.text()).not.toContain(UPD);
    expect(h.text()).toContain('Over 2 hours old. Tap Refresh.');
    expect(h.F._hubPage()).not.toContain(' disabled');
    const n = h.posts.length;
    await h.F._hubRefresh();
    expect(h.posts.slice(n).filter((x) => x.includes('|'))).toEqual([OLD]);
    expect(h.text()).toContain(UPD);
  });
  it('back on the asked week it is still running', async () => {
    const h = hub(both, { hubWk: 'cur' });
    await h.F._hubRefresh();
    h.F._hubSetWk('last'); h.F._hubSetWk('cur');
    expect(h.text()).toContain(UPD);
  });
  it('timed out while another week is shown: said on its own week, not this one; a late landing takes it back', async () => {
    const h = hub(both, { hubWk: 'cur' });
    await h.F._hubRefresh();
    h.F._hubSetWk('last');
    await h.poll(61, {}); await h.poll(241, {});
    expect(h.text()).not.toMatch(/didn't answer|Updating/);
    h.F._hubSetWk('all'); h.F._hubSetWk('cur');
    expect(h.text()).toContain("Refresh · Console didn't answer");
    h.F._hubSetWk('last');
    expect(h.text()).not.toContain("didn't answer");
    await h.poll(300, { lists: { [IN]: list({ takenAt: AFTER }), [OLD]: list(last) } });
    h.F._hubSetWk('cur');
    expect(h.text()).toContain('Checked ' + AFTER + ' · Refresh');
    expect(h.text()).not.toContain("didn't answer");
  });
  it('seen, then another week, then the late landing: nothing left to say', async () => {
    const h = hub(both, { hubWk: 'cur' });
    await h.F._hubRefresh();
    await h.poll(61, {}); await h.poll(241, {});
    expect(h.text()).toContain("Console didn't answer");
    h.F._hubSetWk('last');
    expect(h.text()).not.toContain("didn't answer");
    await h.poll(300, { lists: { [IN]: list({ takenAt: AFTER }), [OLD]: list(last) } });
    expect(h.text()).not.toMatch(/didn't answer|Updating/);
    h.F._hubSetWk('cur');
    expect(h.text()).toContain('Checked ' + AFTER + ' · Refresh');
    expect(h.text()).not.toContain("didn't answer");
  });
});

describe('a list that does not load says so before any tap', () => {
  it('Could not load beside Refresh, gone once it loads', async () => {
    const h = hub({ [IN]: list() }, { hubFailed: [CO] });
    expect(h.text()).toContain("Refresh · 1 of 2 lists didn't load");
    await h.poll(60, { lists: fri });
    expect(h.text()).not.toContain("didn't load");
    expect(h.text()).toContain('Checked ' + BEFORE);
  });
});

describe('a tap that never reached the server', () => {
  it('says Not sent, not that the console did not answer', async () => {
    const h = hub(fri);
    h.srv.at = null; await h.F._hubRefresh();
    expect(h.text()).toContain('Refresh · Not sent. Try again.'); // at once, not after the wait
    await h.poll(61, {}); await h.poll(481, {});
    expect(h.text()).toContain('Refresh · Not sent. Try again.');
    expect(h.text()).not.toContain('Console');
    h.srv.at = ASK; vi.setSystemTime(T0); await h.F._hubRefresh(); // the next tap gets through
    expect(h.text()).toContain('Updating list 1 of 2…');
    expect(h.text()).not.toContain('Not sent');
  });
  it('says so at once when the page itself cannot load either', async () => {
    const h = hub(fri);
    h.srv.at = null; Object.defineProperty(h.srv, 'view', { get() { throw new Error('offline'); } });
    await h.F._hubRefresh();
    expect(h.text()).toContain('Refresh · Not sent. Try again.');
  });
  it('with a list that did not load: both, one full stop', async () => {
    const h = hub(fri);
    h.srv.at = null; await h.F._hubRefresh();
    await h.poll(61, {}); await h.poll(481, { lists: { [IN]: list() }, failed: [CO] });
    expect(h.text()).toContain("Refresh · Not sent. Try again. 1 of 2 lists didn't load");
  });
});

it('a consent week with no rows is asked for once its cut-off has passed (it may have been emptied); before that, or an intake one, it is not', async () => {
  const e = list({ rows: [] }), asks = async (lists: any) => { const h = hub(lists); await h.F._hubRefresh(); return h.posts.filter((x) => x.includes('|')).sort(); };
  expect(await asks({ [IN]: list(), ['consent|' + D2]: e })).toEqual(['consent|' + D2, IN]);
  expect(await asks({ [IN]: list(), ['consent|2026-12-04']: e, [OLD]: e })).toEqual([IN]);
});
