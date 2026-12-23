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
const NAMES = ['esc', '_hubLoad', '_hubRefresh', '_hubAsked', '_hubAskAt', '_hubAskOne', '_hubCheckedAt', '_hubLanded', '_hubAskText', '_hubAge', '_hubPage', '_hubTopHtml', '_ikBanner', '_hubNewest', '_hubWk', '_hubSetWk', '_hubInWeek', '_lkWeekStart', '_lkAddDays'];

function hub(lists: any, o: any = {}) {
  vi.useFakeTimers(); vi.setSystemTime(T0);
  const g: any = ((globalThis as any).__h = { posts: [] as any[], at: ASK as string | null, view: { lists, failed: [] as string[], snap: { live: true, kinds: {} } } });
  const F = loadFns(NAMES, `${KINDS}
    const __h = globalThis.__h, __I = ${JSON.stringify({ gen: 0, hubWk: 'all', lkPre: 1, hub: { lists, snap: { live: true, kinds: {} } }, ...o })};
    const _ik = () => __I; const _ikSt = () => ({ console: { online: true, lastSeenAt: 'x' } }); const LINK = {};
    const localStorage = { getItem: () => null, setItem: () => {} };
    const _ikLk = (k) => ({ res: ((__I.hub.snap || {}).kinds || {})[k] || null });
    const API = { post: (p, b) => { __h.posts.push(p === '/link/intake/refresh' ? b.mode + '|' + b.date : p); return __h.at ? Promise.resolve({ asked: true, at: __h.at }) : Promise.reject({ status: 503 }); },
      fresh: () => { const dates = (m) => Object.keys(__h.view.lists).concat(__h.view.failed).filter((k) => k.startsWith(m + '|')).map((k) => ({ date: k.split('|')[1] }));
        return Promise.resolve({ head: {}, intake: { dates: dates('intake') }, consent: { dates: dates('consent') }, flows: null, ...__h.view }); } };
    const _ikModuleOn = () => false; const _ikConsentHelp = () => ''; const _intakeOn = () => true; const _hubSnapApply = () => true; const _ikLkWarm = () => []; const _hubRows = () => null;
    const _ikQFind = () => null; const _usLoad = () => Promise.resolve(); const _ikDraw = () => {}; const _ikSchedule = () => {}; const _ikFixRestore = () => {}; const _ikLkGo = () => {};
    const _lkSeen = (x) => x; const icS = () => ''; const progBar = () => ''; const _icJs = (x) => x; const _hubBodyHtml = () => ''; const _hubTitle = () => 'Consents';`,
    ['_hubLoad', '_hubRefresh', '_hubPage', '_hubSetWk', '_ik']);
  const poll = async (sec: number, v: any) => { Object.assign(g.view, v); vi.setSystemTime(T0 + sec * 1000); await F._hubLoad(true); };
  return { F, I: F._ik(), srv: g, posts: g.posts as string[], poll, text: () => F._hubPage().replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ') };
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
  it('over 2 hours old says so, but not while a Refresh runs', async () => {
    const h = hub({ [IN]: list({ stale: true }) });
    expect(h.text()).toContain('Over 2 hours old. Tap Refresh.');
    await h.F._hubRefresh();
    expect(h.text()).not.toContain('Over 2 hours old');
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
  it('several: Updating 1 of 3…, then 2 of 3… as they land', async () => {
    const h = hub({ [IN]: list(), [CO]: list(), [OLD]: list() });
    await h.F._hubRefresh();
    expect(h.text()).toContain('Updating 1 of 3…');
    await h.poll(30, { lists: { [IN]: list({ takenAt: AFTER }), [CO]: list({ refreshAskedAt: BEFORE }), [OLD]: list({ refreshAskedAt: BEFORE }) } });
    expect(h.text()).toContain('Updating 2 of 3…');
  });
  it('timed out: none landed, or how many did not', async () => {
    const h = hub({ [IN]: list(), [CO]: list() });
    await h.F._hubRefresh();
    await h.poll(359, {}); expect(h.I.hubAsk).not.toBe(0);
    await h.poll(361, {}); expect(h.I.hubMsg).toBe("Console didn't answer");
    const p = hub({ [IN]: list(), [CO]: list() });
    await p.F._hubRefresh();
    await p.poll(361, { lists: { [IN]: list({ takenAt: AFTER }), [CO]: list({ refreshAskedAt: BEFORE }) } });
    expect(p.I.hubMsg).toBe("Console didn't answer for 1 of 2");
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
    await h.poll(541, { lists: { [IN]: list({ takenAt: AFTER }), [CO]: list() }, failed: [OLD] });
    expect(h.I.hubMsg).toBe("Console didn't answer for 1 of 3. Could not load 1 of 3");
  });
  it('a list the app could not load never holds it open, and is said', async () => {
    const h = hub({ [IN]: list(), [CO]: list() });
    await h.F._hubRefresh();
    await h.poll(60, { lists: { [IN]: list({ takenAt: AFTER }) }, failed: [CO] });
    expect(h.I.hubAsk).toBe(0);
    expect(h.I.hubMsg).toBe('Could not load 1 of 2');
  });
  it('another week clears the last message', async () => {
    const h = hub({ [IN]: list() }, { hubMsg: "Console didn't answer" });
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
  it('an ask that did not get through: a moved takenAt is not a landing; asked again at 60 s, even while the app shows an ask', async () => {
    const h = hub({ [IN]: list() });
    h.srv.at = null; await h.F._hubRefresh();
    const n = h.posts.length;
    await h.poll(20, { lists: { [IN]: list({ takenAt: AFTER, refreshAskedAt: BEFORE }) } });
    expect(h.I.hubAsk).not.toBe(0);
    h.srv.at = '2026-11-27T00:01:01.000Z';
    await h.poll(61, {}); expect(h.posts.slice(n)).toEqual([IN]); expect(h.I.hubAsk).not.toBe(0);
    await h.poll(81, { lists: { [IN]: list({ takenAt: '2026-11-27T00:01:10.000Z' }) } });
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
