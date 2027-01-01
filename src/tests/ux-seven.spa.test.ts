// Seven screen fixes (1 Jan 2027, ysc-v241): the real functions out of public/index.html, stubbed API and document.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml(), P = 'p1', SVC = 's1';
function door(post: (p?: string, b?: any) => Promise<any>, onLine = true) {
  (globalThis as any).__u = { post, n: 0, said: [], toasts: [], onLine };
  const pre = `const U = globalThis.__u; const S = { user: { id: 'u1', role: 'quad', quad: 'b79' }, page: 'link-checkin' };
    const LINK = { svc: '${SVC}', refusals: {}, services: [], fails: 0, red: false, flushing: null, timer: null, inflight: {}, toast: null, toastT: null, gmOpen: {}, mres: {}, status: null, loadGen: 0,
      people: { '${SVC}': { people: [{ personId: '${P}', name: 'Ava Sample', grade: 7, checkedIn: false, action: null, mine: false }, { personId: 'p2', name: 'Ben Sample', grade: 7, checkedIn: false, action: null }], leaders: [] } } };
    let Q = []; const LK_FLOW_TYPES = [], LK_MEM_TYPES = []; const navigator = { userAgent: 'x', get onLine() { return U.onLine; } };
    const API = { post: (...a) => U.post(...a) }; const document = { getElementById: () => null };
    function _lkQGet() { return Q.slice(); } function _lkQSet(q) { Q = q.slice(); }
    function _lkSvc() { return { serviceTimeId: '${SVC}', serviceId: 'sv', ymd: '2026-11-02' }; } function _lkUuid() { return 'id-' + (++U.n); }
    function _lkRefreshView() {} function _lkMembersLoad() {} function _lkDoorRefocus() {} function _busLiftAsk() {} function _srSay(m) { U.said.push(m); }
    function toast(m) { U.toasts.push(m); } function getMyLeaderId() { return null; } function _deviceId() { return 'd'; } function _deviceLabel() { return 'l'; }
    function _lkSay(a, b) { return b; } function _lkTellAdmin() { return ''; }`;
  const names = ['_lkCheck', '_lkUndo', '_lkUndone', '_lkToastUndo', '_lkToastDraw', '_lkToastExpire', '_lkTapToast', '_lkPush', '_lkSchedule', '_lkTakeBack', '_lkQueuedIdx', '_lkSending', '_lkMerge', '_lkApply', '_lkFlush', '_lkFailed', '_lkResults', '_lkPill', '_stHtml', 'esc'];
  const f = loadFns(names, pre + ' function link() { return LINK; }', [...names, '_lkQGet', 'link']);
  return { ...f, U: (globalThis as any).__u } as any;
}
const saved = (b: any) => ({ results: b.items.map((i: any) => ({ id: i.id, kind: i.kind, outcome: 'saved', mine: true, action: { id: i.kind === 'undo' ? i.newId : i.id, type: i.kind === 'undo' ? 'checkOut' : i.type, status: 'pending', reason: null } })) });
const kinds = (f: any) => f._lkQGet().map((i: any) => i.kind);
afterEach(() => { vi.useRealTimers(); });

describe('1 a row Undo takes its toast with it', () => {
  it('still on the phone: nothing queued, toast gone, said once', async () => {
    vi.useFakeTimers();
    const f = door(() => Promise.reject(new Error('x')), false);
    f._lkCheck(P, 'checkIn'); expect(f.link().toast).not.toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    f._lkUndo(P);
    expect(kinds(f)).toEqual([]); expect(f.link().toast).toBeNull(); expect(f.link().toastT).toBeNull(); expect(f.U.said).toEqual(['Undone: Ava Sample']);
  });
  it('already sent: the undo stays queued and no toast is left that could take it back', async () => {
    vi.useFakeTimers();
    const f = door((_p, b) => Promise.resolve(saved(b)));
    f._lkCheck(P, 'checkIn'); await vi.advanceTimersByTimeAsync(1000);
    f._lkUndo(P); expect(kinds(f)).toEqual(['undo']); expect(f.link().toast).toBeNull();
    f._lkToastUndo(); // a late tap on a fading toast
    expect(kinds(f)).toEqual(['undo']);
    await vi.advanceTimersByTimeAsync(400);
    expect(f.link().people[SVC].people[0].checkedIn).toBe(false);
  });
  it('a refused Undo (still sending) keeps the toast and says nothing; its own Undo queues behind the tap', async () => {
    vi.useFakeTimers();
    const f = door(() => new Promise(() => {}));
    f._lkCheck(P, 'checkIn'); await vi.advanceTimersByTimeAsync(1000);
    f._lkUndo(P); expect(kinds(f)).toEqual(['action']); expect(f.link().toast).not.toBeNull(); expect(f.U.said).toEqual([]);
    f._lkToastUndo(); expect(kinds(f)).toEqual(['action', 'undo']);
  });
  it("another person's toast stays", async () => {
    vi.useFakeTimers();
    const f = door(() => Promise.reject(new Error('x')), false);
    f._lkCheck(P, 'checkIn'); await vi.advanceTimersByTimeAsync(800);
    f._lkCheck('p2', 'checkIn'); f._lkUndo(P);
    expect(f.link().toast.pid).toBe('p2'); expect(f._lkQGet().map((i: any) => i.payload.personId)).toEqual(['p2']);
  });
  it('a check-out on the wire, Undo on the row, then it met an unsent check-in: checked in again without the toast', async () => {
    vi.useFakeTimers();
    let release: any; const f = door((_p, b) => new Promise((res) => { release = () => res({ results: b.items.map((i: any) => ({ id: i.id, kind: i.kind, outcome: 'cancelled', action: { id: 'old', type: 'checkIn', status: 'cancelled' } })) }); }));
    Object.assign(f.link().people[SVC].people[0], { checkedIn: true, mine: true, action: { id: 'old', type: 'checkIn', status: 'pending' } });
    f._lkCheck(P, 'checkOut'); await vi.advanceTimersByTimeAsync(1000);
    f.U.onLine = false; f._lkUndo(P); // offline: the row is settled, so its Undo works
    expect(kinds(f)).toEqual(['action', 'cancel']); expect(f.link().toast).toBeNull();
    release(); await vi.advanceTimersByTimeAsync(0);
    expect(f._lkQGet()).toMatchObject([{ kind: 'action', type: 'checkIn', payload: { personId: P } }]);
  });
});

it('7 a sign-out empties the spoken line at once, and it stays empty', () => {
  vi.useFakeTimers();
  const el = ((globalThis as any).__say = { textContent: '' });
  const f = loadFns(['_srSay', '_npReset'], "const document = { getElementById: (id) => id === 'sr-say' ? globalThis.__say : null }; function _npBanDraw() {} let NP = {};") as any;
  f._srSay('Undone: Ava Sample'); vi.advanceTimersByTime(100); expect(el.textContent).toBe('Undone: Ava Sample');
  f._npReset(); expect(el.textContent).toBe(''); vi.advanceTimersByTime(6000); expect(el.textContent).toBe('');
  f._srSay('Undone: Ava Sample'); f._npReset(); vi.advanceTimersByTime(200); expect(el.textContent).toBe(''); // signed out before it was spoken
});

describe('2 no signal', () => {
  it('says not sent only with something waiting; after four failures it is still the retry button; online is as before', () => {
    const f = door(() => Promise.reject(new Error('x')), false);
    expect(f._lkPill()).toBe('');
    f._lkPush({ kind: 'action', id: 'a', type: 'checkIn', payload: { serviceTimeId: SVC, personId: P } });
    expect(f._lkPill()).toBe('<span class="st st-bad" role="status">1 not sent · no signal</span>');
    f.link().red = true; expect(f._lkPill()).toBe('<button type="button" class="st st-bad" onclick="_lkRetry()">1 not sent · no signal</button>');
    f.U.onLine = true; expect(f._lkPill()).toContain('Not sent. Tap to retry.');
    f.link().red = false; expect(f._lkPill()).toContain('1 waiting to send');
  });
  it('the line changes when the signal does', () => {
    expect(html).toMatch(/window\.addEventListener\('online', \(\) => \{ if \(S\.user\) _lkFlush\(\); sig\(\); \}\);\s+window\.addEventListener\('offline', sig\);/);
  });
});

describe('4 and 5 New person', () => {
  function form(vals: Record<string, string>) {
    const els: any = {}; const el = (id: string) => (els[id] ||= { value: vals[id.slice(3)] ?? '', textContent: '', attr: {}, style: {}, setAttribute(k: string, v: string) { this.attr[k] = v; }, getAttribute(k: string) { return this.attr[k]; }, scrollIntoView() { els.__to = id; }, focus() { els.__focus = id; } });
    (globalThis as any).__f = { el, toasts: [] as string[], posts: [] as any[] };
    const pre = `const F = globalThis.__f; const S = { user: { id: 'u' }, page: 'new-youth' }; let NY = { sending: false }; const LINK = { ldrs: [] }; const navigator = { onLine: true };
      const document = { getElementById: (id) => F.el(id), querySelectorAll: () => [], querySelector: () => null }; const matchMedia = () => ({ matches: false });
      const NY_ERR_IDS = ['mobile', 'parentMobile', 'postcode', 'parentFirst', 'parentLast'];
      function _nyHost() { return 'Host Sample'; } function getMyLeaderId() { return 'l'; } function _nyToday() { return '2027-01-01'; } function toast(m) { F.toasts.push(m); } function _nyEarlyCheck() {}
      const API = { post: async (...a) => { F.posts.push(a); return { student: 'sent', parent: 'sent' }; } }; const localStorage = { getItem: () => null, setItem() {}, removeItem() {} }; function renderNewYouth() {}`;
    return { ...loadFns(['nySend', '_nyRead', '_nyRaw', '_nyInput', '_nyMarkMissing', '_nyDobProblem', '_nyDobError', '_nyDobIso', '_nyFieldMsgs', '_nyShowMsgs', 'tidyName', 'toAuMobile'], pre), els, F: (globalThis as any).__f } as any;
  }
  const ok = { firstName: 'sam', lastName: 'SAMPLE', dob: '01/02/2013', gender: 'm', grade: '8', school: 'Demo', mobile: '0400 000 001', parentFirst: 'pat', parentLast: 'sample', parentMobile: '61400000002' };
  it.each([['31/02/2013', 'That date does not exist. Write it as DD/MM/YYYY.'], ['01/01/2030', 'The date of birth is in the future.'], ['1/2', 'Write the date of birth as DD/MM/YYYY.']])('%s is marked on the field and never sent', async (dob, msg) => {
    const f = form({ ...ok, dob }); await f.nySend();
    expect(f.F.posts).toEqual([]); expect(f.F.toasts).toEqual([msg]); expect(f.els['ny-dob-err'].textContent).toBe(msg); expect(f.els['ny-dob'].attr['aria-invalid']).toBe('true');
    expect(f.els.__to).toBe('ny-dob'); expect(f.els.__focus).toBeUndefined(); // no keyboard pop on a phone (LT-Q4)
  });
  it('a bad date and an empty field are both marked in one tap; the page goes to the first', async () => {
    const f = form({ ...ok, dob: '31/02/2013', lastName: '' }); await f.nySend();
    expect(f.els['ny-lastName-err'].textContent).toBe('Add the last name.'); expect(f.els['ny-dob-err'].textContent).toMatch(/does not exist/); expect(f.els.__to).toBe('ny-lastName'); expect(f.F.toasts).toEqual(['Add the last name']);
  });
  it('a send with no blur first still posts tidied values', async () => {
    const f = form(ok); await f.nySend();
    expect(f.F.posts[0][1]).toMatchObject({ firstName: 'Sam', lastName: 'Sample', parentFirst: 'Pat', parentLast: 'Sample', mobile: '0400000001', parentMobile: '0400000002' });
  });
  it('the same-mobile line shows as the number is finished, before Send', () => {
    const f = form({ ...ok, parentMobile: '0400000001' }); f._nyInput({ target: Object.assign(f.F.el('ny-parentMobile'), { id: 'ny-parentMobile' }) });
    expect(f.els['ny-parentMobile-err'].textContent).toContain('the same as the student mobile');
  });
  it('Send keeps its place under the finger', () => { expect(html).toContain(`id="ny-send" type="submit" onmousedown="event.preventDefault()" onclick="this.focus({preventScroll:true})"`); });
});
