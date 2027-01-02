// L2-SPA T4 (L2-design 5.5, T-1): phone edit on the profile. Fake numbers only (0400 000 0xx).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractFn, loadIndexHtml } from './helpers/extract-fn';

const FNS = ['esc', '_stHtml', '_sdPhonesHtml', '_peSlotHtml', '_peWords', '_peValid', '_peOpen', '_peCancel', '_peSend', '_pePoll', '_peDraw', '_peReRead', '_peList', '_peClean', '_peBad', '_csEdit', 'dncBanner'];
const EID = '11111111-2222-4333-8444-555555555555';
// Like loadFns, with the test's own stubs: storage writes land in T.store, so a test can prove nothing holds the digits.
function harness(o: { online?: boolean; post?: (p: string, b: any) => Promise<any>; acts?: any[][] } = {}) {
  const T: any = { posts: [], fresh: [], opened: [], dels: [], els: {} as Record<string, any>, acts: o.acts || [], store: { 'ysc.lkq.u1': '[]', 'ysc.ikq.u1': '[]' } };
  (globalThis as any).__T = T;
  (globalThis as any).__post = o.post || (async (_p: string, b: any) => ({ results: [{ id: b.items[0].id, kind: 'action', outcome: 'saved' }] }));
  const src = loadIndexHtml();
  const body = FNS.map((n) => extractFn(src, n)).join('\n');
  const f = new Function(`
    var T = globalThis.__T, __post = globalThis.__post;
    var S = { user: { id: 'u1', role: 'leader' } };
    let _PE = null, _sdStudent = null;
    var navigator = { onLine: ${o.online === false ? 'false' : 'true'} };
    var document = { getElementById: (id) => T.els[id] || null };
    var API = { post: (p, b) => { T.posts.push([p, JSON.parse(JSON.stringify(b))]); return __post(p, b); },
                fresh: async (p) => { T.fresh.push(p); return T.acts.shift() || []; } };
    var Cache = { del: (p) => T.dels.push(p) };
    var localStorage = { setItem: (k, v) => { T.store[k] = String(v); }, getItem: (k) => T.store[k] ?? null, removeItem: (k) => { delete T.store[k]; } };
    var sessionStorage = localStorage;
    function toast(m) { (T.toasts = T.toasts || []).push(m); }
    function _stuOpen(id) { T.opened.push(id); }
    var _sS = { sel: null, students: [], mine: [] };
    function icS() { return ''; }
    function _stuFind() { return _sS.students[0] || null; }
    function _stuPaneClose() { T.paneClosed = (T.paneClosed || 0) + 1; _sS.sel = null; }
    function _here() { return T.sheet; }
    function _stillSheet(h) { return h === T.sheet; }
    async function _sheetLoad(head, load) { T.sheet = {}; const h = T.sheet, html = await load(); if (h !== T.sheet) return; T.html = head + html; T.els = {}; for (const m of T.html.matchAll(/id="([^"]+)"/g)) T.els[m[1]] = { innerHTML: '', value: '', focus() {} }; }
    API.get = async (p) => { T.gets = (T.gets || []).concat(p); return T.profile(p); };
    Cache.getStale = () => null;
    function _lkUuid() { return 'act-1'; }
    function fmtPhone(p) { return 'F' + p; }
    function _lkTime() { return ''; }
    ${body}
    return { ${FNS.join(', ')}, S, sS: _sS, getPE: () => _PE, getStu: () => _sdStudent, setStu: (v) => { _sdStudent = v; } };
  `)();
  return { f, T };
}

const STU = (pe: any = { allowed: true, elvantoId: EID, open: {} }, extra: any = {}) =>
  ({ id: 's1', firstName: 'Sample', lastName: 'Dummyton', mobile: '0400000011', parentPhone: '0400000012', dnc: false, phoneEdit: pe, ...extra });
const el = () => ({ innerHTML: '', value: '', focus() {} });
function openWith(h: ReturnType<typeof harness>, typed: string, field = 'mobile') {
  h.T.els['pe-st-mobile'] = el(); h.T.els['pe-st-parentPhone'] = el();
  h.f.setStu(STU());
  h.f._peOpen(field);
  h.T.els['pe-in'] = { value: typed, focus() {} };
}

describe('L2-SPA T4 phone edit: the control', () => {
  it('no Edit when allowed is false', () => expect(harness().f._sdPhonesHtml(STU({ allowed: false, elvantoId: null, open: {} }))).not.toContain('_peOpen'));
  it('no Edit in a hidden (DNC) phone cell', () => expect(harness().f._sdPhonesHtml(STU(undefined, { dnc: true, mobile: null, parentPhone: null }))).not.toContain('_peOpen'));
  it('no Edit when unmatched (no elvantoId)', () => expect(harness().f._sdPhonesHtml(STU({ allowed: true, elvantoId: null, open: {} }))).not.toContain('_peOpen'));
  it('no Edit from an old server (no phoneEdit); numbers still show', () => {
    const h = harness().f._sdPhonesHtml(STU(null));
    expect(h).not.toContain('_peOpen');
    expect(h).toContain('F0400000011');
  });
  it('Edit next to Mobile and Parent, also for an empty number', () => {
    const h = harness().f._sdPhonesHtml(STU(undefined, { parentPhone: null }));
    expect(h).toContain('data-f="mobile" onclick="_peOpen(this.dataset.f)"');
    expect(h).toContain('data-f="parentPhone" onclick="_peOpen(this.dataset.f)"');
    expect(h).toContain('class="pe-row"');
  });
  it('an open edit from the server draws its state without a sheet', () => {
    const h = harness().f._sdPhonesHtml(STU({ allowed: true, elvantoId: EID, open: { parentPhone: { id: 'a9', status: 'claimed' } } }));
    expect(h).toContain('Sending…');
  });
  it('the edit row is a tel input with no autocomplete', () => {
    const h = harness(); openWith(h, '');
    const html = h.T.els['pe-st-mobile'].innerHTML;
    expect(html).toMatch(/type="tel"/); expect(html).toMatch(/inputmode="tel"/); expect(html).toMatch(/autocomplete="off"/);
    expect(html).not.toContain('min-height:44px'); // 6 Dec: compact UI, no 44 px
  });
});

describe('L2-SPA T4 _peValid mirrors auMobile', () => {
  const v = harness().f._peValid;
  for (const ok of ['0412 345 678', '+61412345678', '61412345678', '412345678', '0412-345-678']) it(`accepts ${ok}`, () => expect(v(ok)).toBe(true));
  for (const bad of ['0712345678', '041234567', 'abc', '']) it(`refuses ${bad || '(empty)'}`, () => expect(v(bad)).toBe(false));
  it('invalid -> inline message and no post', async () => {
    const h = harness(); openWith(h, '0712345678');
    await h.f._peSend();
    expect(h.T.posts).toHaveLength(0);
    expect(h.T.els['pe-st-mobile'].innerHTML).toContain('Enter an Australian mobile, like 0400 000 000.');
  });
});

describe('L2-SPA T4 send', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('posts exactly one phoneEdit item straight to /link/batch', async () => {
    const h = harness(); openWith(h, '0400 000 013');
    await h.f._peSend();
    expect(h.T.posts).toHaveLength(1);
    const [path, body] = h.T.posts[0];
    expect(path).toBe('/link/batch');
    expect(body.items).toEqual([{ kind: 'action', id: 'act-1', type: 'phoneEdit', payload: { personId: EID, field: 'mobile' }, note: '0400 000 013', leaderId: null }]);
    expect(body.items[0].leaderId).toBeNull();
  });
  it('offline -> no post, Not sent. Tap to retry.', async () => {
    const h = harness({ online: false }); openWith(h, '0400000013');
    await h.f._peSend();
    expect(h.T.posts).toHaveLength(0);
    expect(h.T.els['pe-st-mobile'].innerHTML).toContain('Not sent. Tap to retry.');
  });
  it('post failure -> Not sent. Tap to retry.; a 400 message is shown escaped', async () => {
    const h = harness({ post: async () => { const e: any = new Error('Bad <img src=x>'); e.status = 400; throw e; } });
    openWith(h, '0400000013');
    await h.f._peSend();
    const html = h.T.els['pe-st-mobile'].innerHTML;
    expect(html).toContain('Not sent. Tap to retry.');
    expect(html).toContain('Bad &lt;img src=x&gt;');
    expect(html).not.toContain('<img');
  });
  it('review I2: a 403 shows its message; a timeout (no status) says Check your connection.', async () => {
    const h = harness({ post: async () => { const e: any = new Error('Not allowed <b>'); e.status = 403; throw e; } });
    openWith(h, '0400000013');
    await h.f._peSend();
    expect(h.T.els['pe-st-mobile'].innerHTML).toContain('Not allowed &lt;b&gt;');
    const h2 = harness({ post: async () => { throw new Error('Request timed out'); } });
    openWith(h2, '0400000013');
    await h2.f._peSend();
    expect(h2.T.els['pe-st-mobile'].innerHTML).toContain('Check your connection.');
  });
  it('review I1: Edit on either field while an edit is pending or claimed keeps _PE', async () => {
    const h = harness({ acts: Array.from({ length: 5 }, () => [{ id: 'act-1', status: 'claimed' }]) });
    openWith(h, '0400000013');
    await h.f._peSend();
    const P = h.f.getPE();
    expect(P.state).toBe('pending');
    h.f._peOpen('parentPhone'); h.f._peOpen('mobile');
    expect(h.f.getPE()).toBe(P);
    await vi.advanceTimersByTimeAsync(3000);
    expect(P.state).toBe('claimed');
    h.f._peOpen('parentPhone');
    expect(h.f.getPE()).toBe(P);
  });
  it('review nit 3: a 403 from /link/actions ends the poll as Not sent and re-reads', async () => {
    const h = harness();
    h.T.acts = { shift: () => { const e: any = new Error('Forbidden'); e.status = 403; throw e; } };
    openWith(h, '0400000013');
    await h.f._peSend();
    await vi.advanceTimersByTimeAsync(3000 * 3);
    expect(h.T.fresh).toHaveLength(1);
    expect(h.T.els['pe-st-mobile'].innerHTML).toContain('Not sent. Tap to retry.');
    expect(h.T.opened).toEqual(['s1']);
  });
  it('a refused item -> Not sent, server text escaped', async () => {
    const h = harness({ post: async (_p, b) => ({ results: [{ id: b.items[0].id, kind: 'action', outcome: 'refused', message: 'No <b>' }] }) });
    openWith(h, '0400000013');
    await h.f._peSend();
    expect(h.T.els['pe-st-mobile'].innerHTML).toContain('No &lt;b&gt;');
  });
  it('the four state texts: pending, claimed, sent, refused', async () => {
    const h = harness({ acts: [[{ id: 'act-1', status: 'claimed' }], [{ id: 'act-1', status: 'sent' }]] });
    openWith(h, '0400000013');
    await h.f._peSend();
    expect(h.T.els['pe-st-mobile'].innerHTML).toContain('Waiting to send');
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.T.els['pe-st-mobile'].innerHTML).toContain('Sending…');
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.T.els['pe-st-mobile'].innerHTML).toContain('Saved');
    expect(h.T.opened).toEqual(['s1']); // sent: the profile re-reads (new number)
    expect(h.T.dels).toContain('/students/s1');
    const w = h.f._peWords;
    expect(w('refused')).toEqual(['bad', 'Not sent. Tap to retry.']);
    expect(w('unclear')).toEqual(['bad', 'Not sent. Tap to retry.']);
    expect(w('cancelled')).toEqual(['bad', 'Not sent. Tap to retry.']);
  });
  it('Review Focus 2: a refused (locked) result re-reads the profile; the re-read with allowed:false draws no Edit', async () => {
    const h = harness({ acts: [[{ id: 'act-1', status: 'refused', reason: 'locked' }]] });
    openWith(h, '0400000013');
    await h.f._peSend();
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.T.els['pe-st-mobile'].innerHTML).toContain('Not sent. Tap to retry.');
    expect(h.T.opened).toEqual(['s1']);
    const again = h.f._sdPhonesHtml(STU({ allowed: false, elvantoId: null, open: {} }, { dnc: true, mobile: null, parentPhone: null }));
    expect(again).not.toContain('_peOpen');
    expect(again).not.toContain('Not sent');
  });
  it('retry opens the input EMPTY (nothing kept)', async () => {
    const h = harness({ online: false }); openWith(h, '0400000013');
    await h.f._peSend();
    h.f._peOpen('mobile');
    const html = h.T.els['pe-st-mobile'].innerHTML;
    expect(html).toContain('id="pe-in"');
    expect(html).not.toContain('0400000013');
    expect(JSON.stringify(h.f.getPE())).not.toContain('0400000013');
  });
  it('the poll stops after logout (S.user = null) and gives up after 60 tries', async () => {
    const h = harness({ acts: Array.from({ length: 80 }, () => [{ id: 'act-1', status: 'pending' }]) });
    openWith(h, '0400000013');
    await h.f._peSend();
    await vi.advanceTimersByTimeAsync(3000);
    const n = h.T.fresh.length;
    h.f.S.user = null;
    await vi.advanceTimersByTimeAsync(30000);
    expect(h.T.fresh.length).toBe(n);
    const h2 = harness({ acts: Array.from({ length: 80 }, () => [{ id: 'act-1', status: 'pending' }]) });
    openWith(h2, '0400000013');
    await h2.f._peSend();
    await vi.advanceTimersByTimeAsync(3000 * 70);
    expect(h2.T.fresh.length).toBe(60);
    expect(h2.T.els['pe-st-mobile'].innerHTML).toContain('Waiting to send');
  });
});

describe('L2-SPA T4 storage and logout (Review Focus 1)', () => {
  it('the phone-edit code never touches storage or the persisted link queues', () => {
    const src = loadIndexHtml();
    const code = ['_peOpen', '_peCancel', '_peSend', '_pePoll', '_peDraw', '_peReRead', '_peSlotHtml'].map((n) => extractFn(src, n)).join('\n');
    expect(code).not.toMatch(/localStorage|sessionStorage|_lkPush|_ikPost|_lkQSet|_ikQSet/);
  });
  it('after send + logout no storage value holds the digits; the queues hold no phoneEdit', async () => {
    const h = harness(); openWith(h, '0400 000 019');
    await h.f._peSend();
    const store = h.T.store as Record<string, string>;
    const all = Object.values(store).join('|');
    expect(all).not.toContain('000 019'); expect(all).not.toContain('000019');
    expect(store['ysc.lkq.u1']).not.toContain('phoneEdit'); expect(store['ysc.ikq.u1']).not.toContain('phoneEdit');
    expect(JSON.stringify(h.f.getPE())).not.toMatch(/0400 ?000 ?019/);
  });
  it('sign-out clears _PE (step-6 I-1: in the drop both paths share)', () => {
    expect(extractFn(loadIndexHtml(), '_viewDrop')).toContain('_PE = null');
  });
});

describe('2 Jan 2027: Edit phone number edits in the call/text popup, through the same path', () => {
  const open = async (profile: any) => { const h = harness(); h.T.profile = () => profile; await h.f._csEdit('s1'); return h; };
  it('opens with the mobile box ready; the send is the profile\'s own post', async () => {
    const h = await open(STU());
    expect(h.f.getPE()).toMatchObject({ sid: 's1', eid: EID, field: 'mobile', state: 'edit' });
    expect(h.T.html).toContain('data-f="parentPhone"'); // the parent's number has its own Edit
    h.T.els['pe-in'] = { value: '0400 000 099', focus() {} };
    await Promise.race([h.f._peSend(), Promise.resolve()]);
    expect(h.T.posts).toHaveLength(1);
    expect(h.T.posts[0][1].items[0]).toMatchObject({ type: 'phoneEdit', payload: { personId: EID, field: 'mobile' }, note: '0400 000 099' });
  });
  it('only a parent number: that box opens', async () => expect((await open(STU(undefined, { mobile: null }))).f.getPE().field).toBe('parentPhone'));
  it('a login or student the server refuses gets no box, and is told', async () => {
    for (const p of [STU({ allowed: false, elvantoId: null, open: {} }), STU(null)]) {
      const h = await open(p);
      expect(h.f.getPE()).toBeNull();
      expect(h.T.html).toContain('only be changed in Elvanto');
      expect(h.T.html).not.toContain('_peOpen');
    }
  });
  it('do not contact: the banner, no box', async () => {
    const h = await open(STU(undefined, { dnc: true, mobile: null, parentPhone: null }));
    expect(h.f.getPE()).toBeNull();
    expect(h.T.html).toContain('Do not contact');
  });
  it('an edit already on its way opens no second one', async () => expect((await open(STU({ allowed: true, elvantoId: EID, open: { mobile: { id: 'a', status: 'pending' } } }))).f.getPE()).toBeNull());
  it('a reply after the popup was closed never swaps the student under another profile', async () => {
    const h = harness(); let go: any; h.T.profile = () => new Promise((ok) => { go = ok; });
    const other = STU(undefined, { id: 's2' }); h.f.setStu(other);
    const p = h.f._csEdit('s1'); h.T.sheet = {}; go(STU()); await p;
    expect(h.f.getStu()).toBe(other);
    expect(h.f.getPE()).toBeNull();
  });
  it('the side pane closes first, and the list shows the new number', async () => {
    const h = harness(); h.T.profile = () => STU(undefined, { mobile: '0400000077' });
    h.f.sS.sel = 's2'; h.f.sS.students.push({ id: 's1', mobile: '0400000011' });
    await h.f._csEdit('s1');
    expect(h.T.paneClosed).toBe(1);
    expect(h.f.sS.students[0].mobile).toBe('0400000077');
  });
  it('popup closed before the save lands: the list still takes the new number', async () => {
    vi.useFakeTimers();
    const h = harness({ acts: [[{ id: 'act-1', status: 'sent' }]] }); h.T.profile = () => STU(undefined, { mobile: '0400000077' });
    h.f.sS.students.push({ id: 's1', mobile: '0400000011' });
    openWith(h, '0400000077'); await h.f._peSend(); h.T.els = {};
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.f.sS.students[0].mobile).toBe('0400000077'); expect(h.T.opened).toEqual([]);
    vi.useRealTimers();
  });
  it('an edit still on its way never blocks another student; its failure is said by name', async () => {
    vi.useFakeTimers();
    const h = harness({ acts: [[{ id: 'act-1', status: 'refused' }]] }); h.T.profile = () => STU();
    openWith(h, '0400000013'); await h.f._peSend();
    h.f.setStu(STU(undefined, { id: 's2' })); h.f._peOpen('mobile');
    expect(h.f.getPE()).toMatchObject({ sid: 's2', state: 'edit' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(h.T.toasts).toEqual(['The new number for Sample was not sent.']);
    expect(h.f.getPE()).toMatchObject({ sid: 's2', state: 'edit' });
    vi.useRealTimers();
  });
  it('a mistyped number stays in the box; once sent, closing the popup asks nothing', async () => {
    const h = harness(); openWith(h, '04000'); await h.f._peSend();
    expect(h.T.els['pe-in'].value).toBe('04000'); expect(h.T.posts).toEqual([]);
    h.T.els['cs-edit'] = el(); h.T.els['modal-root'] = { _typed: true }; h.T.els['pe-in'].value = '0400000013';
    h.f.S.user = { id: 'u1', role: 'leader' }; await h.f._peSend();
    expect(h.T.posts).toHaveLength(1); expect(h.T.els['modal-root']._typed).toBe(false);
    h.f.S.user = null; // ends the poll
  });
  it('a final status re-reads the popup, not the profile, and opens no new edit', async () => {
    const h = await open(STU());
    const P = h.f.getPE(); P.state = 'sent';
    h.f._peReRead(P); await new Promise((ok) => setTimeout(ok, 0));
    expect(h.T.opened).toEqual([]);
    expect(h.T.gets).toHaveLength(2);
    expect(h.f.getPE().state).toBe('sent');
  });
});
