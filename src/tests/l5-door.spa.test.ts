// L5 T12: the door's "+ First time here" button, one-word statuses, the 700 ms double-tap guard and the duplicate toast
// (CI-X1, CI-B1, CI-Q1-Q4, CI-B6, BK-Q1, BK-Q3). Real door functions, stubbed API.post, fake timers. Fixtures are invented.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml();
const strip = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
afterEach(() => { vi.useRealTimers(); });

function door(o: { svc: boolean; online?: boolean }) {
  (globalThis as any).__l5d = o;
  const f = loadFns(['_lkPaintDoor', '_lkFirstTimeBtn'], `
    var out = ''; const LK_DOOR_TYPES = [];
    const LINK = { svc: globalThis.__l5d.svc ? 's1' : null, services: globalThis.__l5d.svc ? [{}] : [], q: { search: '' },
      status: { console: { online: globalThis.__l5d.online !== false } } };
    function setApp(h) { out = h; } function shell(h) { return h; } function _lkPh() { return '<h1>Check-in</h1>'; }
    function _lkTop() { return LINK.status.console.online ? '' : '<div class="lk-alert">offline</div>'; }
    function _lkSvc() { return LINK.svc ? { ymd: '2026-12-04' } : null; } function _lkSvcLabel() { return 'Fri'; } function _lkNotToday() { return ''; }
    function _lkNoTonight() { return ''; } function _lkListHtml() { return '<p>list</p>'; } function _lkCapOff() { return false; }
    function _nyOn() { return true; } function _isDoor() { return false; } function _lkDropHomeBtn() { return ''; } function icS() { return ''; } function esc(s) { return String(s); }
    function get() { return out; }
  `, ['_lkPaintDoor', 'get']);
  f._lkPaintDoor();
  return f.get() as string;
}

describe('L5 T12 "+ First time here" (CI-X1, CI-Q2, CI-B1)', () => {
  it('first-time button above search with no service', () => {
    expect(door({ svc: false })).toContain('+ First time here');
    const out = door({ svc: true });
    expect(out.indexOf('+ First time here')).toBeGreaterThan(-1);
    expect(out.indexOf('+ First time here')).toBeLessThan(out.indexOf('id="lk-search"'));
  });
  it('first-time button drawn with the console offline (CI-B1)', () => {
    const out = door({ svc: true, online: false });
    expect(out).toContain('offline');
    expect(out).toContain('+ First time here');
  });
  it('the services load and its error screen draw it too', () => {
    const f = extractFn(html, 'renderLinkCheckin');
    expect(f.match(/_lkFirstTimeBtn\(\)/g)!.length).toBe(2);
  });
  it('no-match shows one New person button (CI-Q1)', () => {
    const list = extractFn(html, '_lkListHtml');
    expect(list).not.toContain('first time here');
    expect(list).not.toContain('nyOpen()');
    expect(list).toContain("as a new person`");
  });
});

const P = 'p1', SVC = 's1';
function setup(post: (p?: string, b?: any) => Promise<any>, person: Record<string, unknown> = {}) {
  const prelude = `
    const S = { user: { id: 'u1', role: 'quad', quad: 'b79' }, page: 'link-checkin' };
    const LINK = { svc: '${SVC}', refusals: {}, services: [], fails: 0, flushing: null, timer: null, inflight: {}, toast: null, toastT: null, gmOpen: {}, mres: {}, status: null, loadGen: 0,
      people: { '${SVC}': { people: [Object.assign({ personId: '${P}', name: 'Ava Sample', grade: 8, checkedIn: false, action: null, mine: false }, ${JSON.stringify(person)})], leaders: [] } } };
    let Q = [];
    const LK_FLOW_TYPES = [], LK_MEM_TYPES = [];
    const navigator = { userAgent: 'x', onLine: true };
    const API = { post: (...a) => globalThis.__post(...a) };
    const document = { getElementById() { return null; }, activeElement: null };
    function _lkQGet() { return Q.slice(); }
    function _lkQSet(q) { Q = q.slice(); }
    function _lkSvc() { return { serviceTimeId: '${SVC}', serviceId: 'sv', ymd: '2026-11-02' }; }
    function _lkUuid() { return 'id-' + (++globalThis.__n.n); }
    function _lkRefreshView() {} function _lkMembersLoad() {} function _lkSelSearch() {} function _lkDoorRefocus() {}
    function toast(m, o) { globalThis.__toasts.push([m, o]); }
    function getMyLeaderId() { return null; } function _deviceId() { return 'd'; } function _deviceLabel() { return 'l'; }
    function _gradeWord() { return 'Grade'; } function _lkCapOff() { return false; } function _lkLastSeen() { return ''; } function _lkOutsideWindow() { return false; } function _lkSvcDay() { return '2026-11-02'; }
    function esc(s) { return String(s); } function icS() { return ''; }
    function row() { return _lkRowHtml(_lkMerge(LINK.people['${SVC}'].people, Q, '${SVC}')[0]); }
  `;
  const names = ['_lkCheck', '_lkUndo', '_lkPush', '_lkSchedule', '_lkTakeBack', '_lkQueuedIdx', '_lkMerge', '_lkApply', '_lkFlush', '_lkFailed', '_lkResults',
    '_lkRowHtml', '_lkStatusTone', '_lkStatusText', '_lkTellAdmin', '_lkStatusHtml', '_stHtml', '_lkTapToast', '_lkToastExpire', '_lkToastDraw'];
  (globalThis as any).__post = post; (globalThis as any).__n = { n: 0 }; (globalThis as any).__toasts = [];
  return loadFns(names, prelude, ['_lkCheck', '_lkUndo', '_lkQGet', 'row', '_lkRowHtml']);
}
const answer = (outcome: string, extra: Record<string, unknown> = {}) => (_p?: string, b?: any) => Promise.resolve({ results: b.items.map((i: any) => (
  { id: i.id, kind: i.kind, outcome, mine: true, action: { id: i.id, type: i.type, status: 'pending', reason: null }, ...extra })) });

describe('L5 T12 door rows (CI-Q3, CI-Q4, CI-B6)', () => {
  it('queued row says Checking in…', async () => {
    vi.useFakeTimers();
    const f = setup(() => new Promise(() => {}));
    f._lkCheck(P, 'checkIn');
    expect(strip(f.row())).toContain('Checking in…');
    expect(f.row()).not.toMatch(/Waiting to send|Sending…/);
  });
  it('pending row has Undo and no Check out, keeps grade chip', () => {
    const f = setup(() => new Promise(() => {}), { checkedIn: true, mine: true, action: { id: 'a1', type: 'checkIn', status: 'pending', reason: null } });
    const r = f.row();
    expect(strip(r)).toContain('Checking in…');
    expect(r).toContain('>Undo<');
    expect(r).not.toContain('Check out');
    expect(r).toContain('Grade 8');
  });
  it('a landed row says Checked in with a tick, no time, and offers Check out', () => {
    const f = setup(() => new Promise(() => {}), { checkedIn: true, mine: true, action: { id: 'a1', type: 'checkIn', status: 'sent', reason: null, resultAt: '2026-11-02T09:14:00Z' } });
    const r = f.row();
    expect(r).toContain('<span class="st st-ok">Checked in</span>');
    expect(r).not.toMatch(/\d:\d\d/);
    expect(r).toContain('Check out');
    expect(r).not.toContain('>Undo<');
  });
});

describe('L5 T12 taps (BK-Q1, BK-Q3)', () => {
  it('700 ms double tap ignored', async () => {
    vi.useFakeTimers();
    const f = setup(() => new Promise(() => {}));
    f._lkCheck(P, 'checkIn');
    await vi.advanceTimersByTimeAsync(650);
    f._lkCheck(P, 'checkIn');
    expect(f._lkQGet().map((i: any) => i.type)).toEqual(['checkIn']);
    expect(extractFn(html, '_lkRowHtml')).toContain('<700))_lkUndo(');
  });
  it('duplicate tap toast has no Undo', async () => {
    vi.useFakeTimers();
    const f = setup(answer('duplicate', { mine: false, existingId: 'other' }));
    f._lkCheck(P, 'checkIn');
    await vi.advanceTimersByTimeAsync(2000);
    const t = (globalThis as any).__toasts as any[][];
    expect(t[0]![1].action.label).toBe('Undo');
    expect(t[t.length - 1]![0]).toBe('Already checked in');
    expect(JSON.stringify(t[t.length - 1]![1] || {})).not.toContain('Undo');
  });
  it('_lkCheck source calls _lkTapToast once', () => {
    expect(extractFn(html, '_lkCheck').match(/_lkTapToast\(/g)!.length).toBe(1);
  });
});
