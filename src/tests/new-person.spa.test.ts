// L5 T19-T21: the new-people SPA (G1-4, G1-6, G1-7, G1-14, G1-15, G1-19, CI-?5). Runs the REAL functions against stubs.
import { describe, it, expect, vi } from 'vitest';
import { extractFn, loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml();
const FNS = ['_npWho', 'dncChip', '_npHomeDraw', '_npBanRestore', '_npBanKey', '_npBanDraw', '_npHomeCardHtml', '_npStatsOpen', '_npStatsHtml', '_npAssignable', '_npAssignHtml', '_npAssignOpen', '_npAssign',
  '_npSumLoad', '_npTonightHtml', '_npTonightInner', '_npFind'];

function harness(o: { get?: (p: string) => Promise<any>; role?: string; quad?: string | null; nyOn?: boolean } = {}) {
  const S: any = { user: { id: 'u1', role: o.role ?? 'admin', quad: o.quad ?? null } };
  const els: Record<string, any> = { 'np-slot': { innerHTML: '' }, 'np-tonight': { innerHTML: '' } };
  const gets: string[] = [], posts: Array<[string, any]> = [], sheets: string[] = [], cacheDel: string[] = [];
  const API = { get: (p: string) => { gets.push(p); return o.get ? o.get(p) : Promise.resolve(null); },
    post: (p: string, b: any) => { posts.push([p, b]); return Promise.resolve({}); } };
  const doc = { getElementById: (id: string) => els[id] ?? null };
  const sheetLoad = async (head: string, load: () => Promise<string>) => { let h: string | null = null; try { h = await load(); } catch { h = null; } sheets.push(head + (h ?? 'FAILED')); };
  const busy = (_b: any, w: () => Promise<any>) => w();
  const roleFns = ['_isQO', '_seesAll', '_quadOf', '_leaderEditable'].map((n) => extractFn(html, n)).join('\n');
  const f = new Function('S', 'API', 'document', '_sheetLoad', 'busy', 'Cache', '_nyOn', 'esc',
    `const NP_BANNER_MS = 180000; let NP = { sum: null, stats: null, ban: null };
    function quadGrades(q) { return q.endsWith('79') ? [7, 8, 9] : [10, 11, 12]; }
    function quadGender(q) { return q.startsWith('g') ? 'female' : 'male'; }
    function _gradeWord() { return 'Grade'; }
    function _npNight() { return false; } function _npNightDraw() {} function _npNightLeadersLoad() {} // claims mode: these tests are the claim card (End of night has its own file)
    function _lkFlowShort(n) { return String(n).replace(/^[^-]+ - Youth - /, ''); }
    ${roleFns}
    ${FNS.map((n) => extractFn(html, n)).join('\n')}
    return { ${FNS.join(', ')}, get NP() { return NP; } };`);
  const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const h = f(S, API, doc, sheetLoad, busy, { del: (k: string) => cacheDel.push(k) }, () => o.nyOn !== false, esc);
  return { h, S, els, gets, posts, sheets, cacheDel };
}
const q = (quad: string, label: string, x: any = {}) => ({ quad, label, lastWeek: 2, term: 9, returning: 0, notConnected: 0, ...x });
const person = (x: any = {}) => ({ id: 'p1', firstName: 'Avery', grade: 8, quads: ['g79'], state: 'sent', returning: false, createdAt: '2026-12-04T09:00:00Z', onWay: [], flows: [], ...x });
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('L5 T19 G1-6 / G1-14 hero card', () => {
  it('one quad: last week, term, returning and not connected when above 0; taps open the stats', async () => {
    const t = harness({ role: 'quad', quad: 'g79', get: async () => ({ quads: [q('g79', 'Junior girls', { returning: 1, notConnected: 3 })], tonight: { n: 0, names: [] } }) });
    await t.h._npHomeDraw();
    const o = t.els['np-slot'].innerHTML;
    expect(t.gets).toEqual(['/intake/new-people']);
    expect(o).toContain('_npStatsOpen()');
    expect(o).toMatch(/2<\/strong> last week/);
    expect(o).toMatch(/9<\/strong> this term/);
    expect(o).toContain('1 returning');
    expect(o).toContain('3 not connected');
  });
  it('one quad with zeros: no returning / not connected words', () => {
    const t = harness();
    const o = t.h._npHomeCardHtml({ quads: [q('g79', 'Junior girls')], tonight: { n: 0, names: [] } });
    expect(o).not.toMatch(/returning|not connected/);
  });
  it('four quads (admin): a small card, one .np-q line per quad', () => {
    const t = harness();
    const o = t.h._npHomeCardHtml({ quads: [q('b79', 'Junior boys'), q('g79', 'Junior girls'), q('b1012', 'Senior boys'), q('g1012', 'Senior girls')], tonight: { n: 0, names: [] } });
    expect(o.match(/class="np-q"/g)?.length).toBe(4);
    expect(o).toContain('class="np-grid"'); // T9: label | last week | this term as grid columns
    expect(o.match(/last week<\/span><span>/g)?.length).toBe(4);
    expect(o).toContain('Senior girls');
  });
  it('no card for a junior leader (no quads), nor with New person off, nor without the slot', async () => {
    const t = harness({ role: 'leader', get: async () => ({ quads: [], tonight: { n: 1, names: [] } }) });
    t.els['np-slot'].innerHTML = 'x';
    await t.h._npHomeDraw();
    expect(t.els['np-slot'].innerHTML).toBe('');
    const off = harness({ nyOn: false }); await off.h._npHomeDraw();
    expect(off.gets).toEqual([]);
    const none = harness(); delete none.els['np-slot']; await none.h._npHomeDraw();
    expect(none.gets).toEqual([]);
  });
  it('a failed read leaves the slot empty', async () => {
    const t = harness({ get: async () => { throw new Error('x'); } });
    await t.h._npHomeDraw();
    expect(t.els['np-slot'].innerHTML).toBe('');
  });
});

describe('L5 T19 stats popup', () => {
  it('rows: first name + grade, Returning, who is connected or Not connected, flow steps, row tap opens the card', () => {
    const t = harness({ role: 'leader' });
    const o = t.h._npStatsHtml({ quads: [{ ...q('g79', 'Junior girls'), people: [
      person(), person({ id: 'p2', firstName: '<b>Codeman', returning: true, onWay: [{ leaderId: 'l1', name: 'Sam Dummyton', how: 'accept' }],
        flows: [{ flowName: 'Brisbane - Youth - New People', stepName: 'Call or text' }] })] }] });
    expect(o).toContain('Avery, Grade 8');
    expect(o).toContain('Not connected');
    expect(o).toContain('&lt;b&gt;Codeman');
    expect(o).not.toContain('<b>Codeman');
    expect(o).toContain('Returning');
    expect(o).toContain('Sam Dummyton');
    expect(o).toContain('New People: Call or text');
    expect(o).toContain(`_npOpen('p1')`);
    expect(o).not.toContain('Assign'); // a junior leader never assigns
  });
  it('Assign on each row for all-quad oversight / admin and for quad oversight; not for a quad login', () => {
    const d = { quads: [{ ...q('g79', 'Junior girls'), people: [person()] }] };
    expect(harness({ role: 'admin' }).h._npStatsHtml(d)).toContain(`_npAssignOpen('p1')`);
    expect(harness({ role: 'oversight', quad: 'g79' }).h._npStatsHtml(d)).toContain(`_npAssignOpen('p1')`);
    expect(harness({ role: 'quad', quad: 'g79' }).h._npStatsHtml(d)).not.toContain('_npAssignOpen');
  });
  it('opens as a sheet from GET /intake/new-people/stats', async () => {
    const t = harness({ get: async () => ({ quads: [] }) });
    await t.h._npStatsOpen();
    expect(t.gets).toEqual(['/intake/new-people/stats']);
    expect(t.sheets[0]).toContain('New people');
  });
});

describe('L5 T19 Assign', () => {
  const ls = [
    { id: 'a', fullName: 'Ann Sample', gender: 'female', grades: [8], active: true },
    { id: 'b', fullName: 'Ben Sample', gender: 'male', grades: [8], active: true },
    { id: 'c', fullName: 'Cat Sample', gender: 'female', grades: [11], active: true },
    { id: 'd', fullName: 'Dee Sample', gender: 'female', grades: [7], active: false },
    { id: 'e', fullName: 'Eve Sample', gender: 'female', grades: [], active: true },
  ];
  it('the list is filtered by the record quad (gender + band), active only, like the server assignable rule', () => {
    const t = harness();
    const o = t.h._npAssignHtml('p1', ls, ['g79']);
    expect(o).toContain('Ann Sample');
    for (const n of ['Ben', 'Cat', 'Dee', 'Eve']) expect(o).not.toContain(n + ' Sample');
    expect(o).toContain(`_npAssign(this,'p1','a')`);
    expect(t.h._npAssignHtml('p1', ls, [])).toContain('No leader fits');
  });
  it('quad oversight: only its own (editable) leaders', () => {
    const t = harness({ role: 'oversight', quad: 'b79' });
    expect(t.h._npAssignHtml('p1', ls, ['g79', 'b79'])).not.toContain('Ann Sample');
    expect(t.h._npAssignHtml('p1', ls, ['g79', 'b79'])).toContain('Ben Sample');
  });
  it('the open reads /leaders?pick=1 with the record quads from the stats', async () => {
    const t = harness({ get: async (p) => (p.includes('stats') ? { quads: [{ ...q('g79', 'x'), people: [person()] }] } : ls) });
    await t.h._npStatsOpen();
    await t.h._npAssignOpen('p1');
    expect(t.gets).toContain('/leaders?pick=1');
    expect(t.sheets[1]).toContain('Ann Sample');
  });
  it('Assign posts through busy (DS-Q20) and drops the cached summary', async () => {
    expect(extractFn(html, '_npAssign')).toContain('busy(btn, () => API.post(');
    const t = harness();
    await t.h._npAssign({}, 'p1', 'a');
    expect(t.posts).toEqual([['/intake/new-people/p1/assign', { leaderId: 'a' }]]);
    expect(t.cacheDel).toContain('/intake/new-people');
  });
});

describe('L5 T19 CI-?5 New tonight', () => {
  it('hidden at 0; names escaped and shown on tap', () => {
    const t = harness();
    expect(t.h._npTonightInner({ tonight: { n: 0, names: [] } })).toBe('');
    const o = t.h._npTonightInner({ tonight: { n: 2, names: ['Avery', '<i>Sam'] } });
    expect(o).toContain('<summary>New tonight · 2</summary>');
    expect(o).toContain('&lt;i&gt;Sam');
    expect(o).not.toContain('<i>Sam');
    expect(t.h._npTonightHtml()).toBe('<div id="np-tonight"></div>');
  });
  it('the door load re-reads the summary and fills #np-tonight', async () => {
    const t = harness({ get: async () => ({ quads: [], tonight: { n: 1, names: ['Avery'] } }) });
    await t.h._npSumLoad();
    expect(t.els['np-tonight'].innerHTML).toContain('New tonight · 1');
    expect(extractFn(html, 'renderLinkCheckin')).toContain('_npSumLoad()');
    expect(extractFn(html, '_lkDoneHtml')).toContain('_npTonightHtml()');
  });
});

describe('L5 T19 lane-seams: student detail Remove', () => {
  it('a ticked out-of-quad leader shows no Remove to quad oversight (IA-78)', () => {
    expect(extractFn(html, '_sdBodyHtml')).toMatch(/canEdit && _leaderEditable\(/);
  });
});

// ── T20: card, Accept, Let go bar, push clear, feed open ──
const FNS20 = ['_npWho', 'dncChip', '_npOpen', '_npCardHtml', '_npAccept', '_npBanKey', '_npBanner', '_npBanDraw', '_npBanRestore', '_npLetGo', '_npClearPush', '_npFeedOpen', '_npLeaders', '_npReassign'];
function h20(o: { me?: string | null; quad?: string | null; uid?: string; store?: Map<string, string>; get?: (p: string) => Promise<any>; leaders?: any[]; post?: (p: string, b: any) => Promise<any> } = {}) {
  const S: any = { user: { id: o.uid ?? 'u1', role: 'quad', quad: o.quad === undefined ? 'g79' : o.quad } };
  const store = o.store ?? new Map<string, string>();
  const ls = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  const body: any[] = [];
  const mk = () => ({ id: '', className: '', innerHTML: '', remove() { const i = body.indexOf(this); if (i >= 0) body.splice(i, 1); } });
  const calls: any = { gets: [] as string[], posts: [] as Array<[string, any]>, sheets: [] as string[], fills: [] as string[], picks: 0, stats: 0, tags: [] as string[], closed: 0, dels: [] as string[], homes: 0, sheetHtml: '' };
  const doc = { getElementById: (id: string) => body.find((e) => e.id === id) ?? null, createElement: mk, body: { appendChild: (e: any) => body.push(e) },
    querySelector: (s: string) => { const m = /data-np="([^"]+)"/.exec(s); return m && calls.sheetHtml.includes(`data-np="${m[1]}"`) ? {} : null; } };
  const API = { get: (p: string) => { calls.gets.push(p); return Promise.resolve(o.leaders ?? []); }, fresh: (p: string) => { calls.gets.push(p); return o.get ? o.get(p) : Promise.resolve(null); },
    post: (p: string, b: any) => { calls.posts.push([p, b]); return o.post ? o.post(p, b) : Promise.resolve({ id: 'p1', firstName: 'Avery', grade: 8, quads: ['g79'], onWay: [{ leaderId: 'L1', name: 'Sam', how: 'accept' }] }); } };
  const nav = { serviceWorker: { ready: Promise.resolve({ getNotifications: (f: any) => { calls.tags.push(f.tag); return Promise.resolve([{ close: () => calls.closed++ }]); } }) } };
  const sheetLoad = async (head: string, load: () => Promise<string>) => { let x: string | null = null; try { x = await load(); } catch { x = null; } calls.sheets.push(head + (x ?? 'FAILED')); };
  const ref: any = { me: o.me === undefined ? 'L1' : o.me };
  const f = new Function('S', 'API', 'document', 'localStorage', 'navigator', '_sheetLoad', '_moFill', 'busy', 'getMyLeaderId', '_lkIamPick', '_npStatsOpen', 'esc', 'toastErr', 'Cache', '_npHomeDraw',
    `const NP_BANNER_MS = 180000; let NP = { sum: null, stats: null, ban: null };
    function _gradeWord() { return 'Grade'; }
    function _npNight() { return false; } function _npNightDraw() {} function _npNightLeadersLoad() {} // claims mode: these tests are the claim card (End of night has its own file)
    function _npAssignable(l) { return l.fit !== false; }
    function _leaderEditable() { return true; }
    ${['_quadOf'].map((n) => extractFn(html, n)).join('\n')}
    ${FNS20.map((n) => extractFn(html, n)).join('\n')}
    return { ${FNS20.join(', ')}, get NP() { return NP; }, set NP(v) { NP = v; } };`);
  const h = f(S, API, doc, ls, nav, sheetLoad, (x: string) => calls.fills.push(x), (_b: any, w: () => Promise<any>) => w(), () => ref.me,
    (then: () => void) => { calls.picks++; ref.me = 'L1'; then(); }, () => { calls.stats++; }, (s: any) => String(s ?? '').replace(/</g, '&lt;'), () => {},
    { del: (k: string) => calls.dels.push(k) }, () => { calls.homes++; });
  return { h, S, store, body, calls, ref };
}
const card = (x: any = {}) => ({ id: 'p1', firstName: 'Avery', grade: 8, quads: ['g79'], state: 'sent', returning: false, createdAt: '', onWay: [], ...x });

describe('L5 T20 G1-4 / G1-15 card', () => {
  it('first and second acceptor wording', () => {
    const t = h20({ me: 'L9' });
    const o = t.h._npCardHtml(card({ onWay: [{ leaderId: 'L1', name: 'Sam Sample', how: 'accept' }, { leaderId: 'L2', name: 'Jo Codeman', how: 'assign' }] }));
    expect(o).toContain('Sam Sample is on their way');
    expect(o).toContain('Jo Codeman is also on their way');
    expect(o).toContain('Avery, Grade 8');
    expect(o).toContain(`_npAccept(this,'p1')`);
  });
  it('no Accept when this device leader already holds a live row, nor for a login outside the record quad', () => {
    expect(h20({ me: 'L1' }).h._npCardHtml(card({ onWay: [{ leaderId: 'L1', name: 'Sam', how: 'accept' }] }))).not.toContain('_npAccept');
    expect(h20({ quad: 'b79' }).h._npCardHtml(card())).not.toContain('_npAccept');
    expect(h20({ quad: null }).h._npCardHtml(card())).not.toContain('_npAccept');
  });
  it('a 404 says "This person is no longer on the list."; the open clears its own push first (G1-19)', async () => {
    const t = h20({ get: async () => { throw Object.assign(new Error('x'), { status: 404 }); } });
    await t.h._npOpen('p1'); await tick();
    expect(t.calls.sheets[0]).toContain('This person is no longer on the list.');
    expect(t.calls.gets).toEqual(['/intake/new-people/p1']);
    expect(t.calls.tags).toEqual(['newp-p1']);
    expect(t.calls.closed).toBe(1);
  });
});

describe('L5 T20 Accept and the Let go bar', () => {
  it('accept without an "I am" leader opens the picker first, then accepts as that leader', async () => {
    const t = h20({ me: null });
    await t.h._npAccept(null, 'p1'); await tick();
    expect(t.calls.picks).toBe(1);
    expect(t.calls.posts[0]).toEqual(['/intake/new-people/p1/accept', { leaderId: 'L1' }]);
  });
  it('accept posts through busy, redraws the card and shows Let go for 180 s, then it goes', async () => {
    vi.useFakeTimers();
    try {
      const t = h20();
      expect(extractFn(html, '_npAccept')).toContain('busy(btn, go)');
      await t.h._npAccept({}, 'p1');
      expect(t.calls.fills[0]).toContain('Sam is on their way');
      expect(t.body[0].className).toBe('np-ban');
      expect(t.body[0].innerHTML).toContain('Undo');
      vi.advanceTimersByTime(179000);
      expect(t.body).toHaveLength(1);
      vi.advanceTimersByTime(2000);
      expect(t.body).toHaveLength(0);
      expect(t.store.size).toBe(0);
    } finally { vi.useRealTimers(); }
  });
  it('banner storage holds ids and a time only, never a name; another uid on the same phone sees none', async () => {
    const t = h20();
    await t.h._npAccept({}, 'p1');
    const v = t.store.get('ysc.npBan.u1')!;
    expect(Object.keys(JSON.parse(v)).sort()).toEqual(['id', 'leaderId', 'until']);
    expect(v).not.toContain('Avery');
    const other = h20({ uid: 'u2', store: t.store });
    other.h._npBanRestore();
    expect(other.body).toHaveLength(0);
  });
  it('a reload inside 180 s restores the bar; Let go posts let-go and removes it', async () => {
    const store = new Map([['ysc.npBan.u1', JSON.stringify({ id: 'p1', leaderId: 'L1', until: Date.now() + 60000 })]]);
    const t = h20({ store });
    t.h._npBanRestore();
    expect(t.body[0].innerHTML).toContain('Undo');
    await t.h._npLetGo({});
    expect(t.calls.posts).toEqual([['/intake/new-people/p1/let-go', { leaderId: 'L1' }]]);
    expect(t.body).toHaveLength(0);
    expect(store.size).toBe(0);
    const old = h20({ store: new Map([['ysc.npBan.u1', JSON.stringify({ id: 'p1', leaderId: 'L1', until: Date.now() - 1 })]]) });
    old.h._npBanRestore();
    expect(old.body).toHaveLength(0);
  });
});

describe('L5 T20 feed open', () => {
  it('nudge opens stats, unfinished opens nothing, newp (row or ref) opens the card', async () => {
    const t = h20({ get: async () => card() });
    t.h._npFeedOpen({ kind: 'newp_nudge', ref: null });
    expect(t.calls.stats).toBe(1);
    t.h._npFeedOpen({ kind: 'newp_unfinished', ref: null });
    expect(t.calls.gets).toEqual([]);
    await t.h._npFeedOpen({ kind: 'newp', ref: 'p1' });
    await t.h._npFeedOpen('p2');
    expect(t.calls.gets).toEqual(['/intake/new-people/p1', '/intake/new-people/p2']);
  });
});

// ── T21: admin "Link this new person" (G1-7) ──
describe('L5 T21 admin link list', () => {
  const F = ['_npUnmatchedHtml', '_npUnmatchedLoad', '_npLink'];
  function h21(get: () => Promise<any>) {
    const drawn: Array<[string, string]> = [], posts: Array<[string, any]> = [];
    const f = new Function('API', 'busy', '_lkAdmDraw', 'esc',
      `function _gradeWord() { return 'Grade'; } function fmtDay(d) { return String(d).slice(0, 10); }
      ${F.map((n) => extractFn(html, n)).join('\n')} return { ${F.join(', ')} };`);
    const h = f({ fresh: () => get(), post: (p: string, b: any) => { posts.push([p, b]); return Promise.resolve({}); } }, (_b: any, w: () => Promise<any>) => w(),
      (id: string, x: string) => drawn.push([id, x]), (s: any) => String(s ?? '').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
    return { h, drawn, posts };
  }
  const row = (x: any = {}) => ({ id: 'n1', firstName: 'Avery', grade: 8, gender: 'f', sentAt: '2026-12-04T09:00:00Z', candidates: [], ...x });
  it('rows with candidates (name, grade), escaped', () => {
    const o = h21(async () => null).h._npUnmatchedHtml([row({ firstName: '<b>Ann', candidates: [{ personId: 'e1', name: '<i>Ann Sample', grade: 8 }, { personId: 'e2', name: 'Ann Dummyton', grade: null }] })]);
    expect(o).toContain('Link this new person');
    expect(o).toContain('&lt;b&gt;Ann, Grade 8');
    expect(o).toContain('&lt;i&gt;Ann Sample, Grade 8');
    expect(o).toContain(`_npLink(this,'n1','e1')`);
    expect(o).toContain('Ann Dummyton</button>');
    expect(o).toContain('2026-12-04');
    expect(o).not.toContain('<b>Ann');
  });
  it('no candidates: "Waiting for Elvanto." and nothing to tap; no rows: nothing', () => {
    const t = h21(async () => null);
    const o = t.h._npUnmatchedHtml([row()]);
    expect(o).toContain('Waiting for Elvanto.');
    expect(o).not.toContain('_npLink');
    expect(t.h._npUnmatchedHtml([])).toBe('');
  });
  it('a candidate tap posts link with the personId through busy and reloads the block', async () => {
    const t = h21(async () => ({ rows: [] }));
    expect(extractFn(html, '_npLink')).toContain('busy(btn, () => API.post(');
    await t.h._npLink({}, 'n1', 'e1');
    expect(t.posts).toEqual([['/intake/new-people/n1/link', { personId: 'e1' }]]);
    expect(t.drawn).toEqual([['lk-adm-newp', '']]);
  });
  it('loaded with the matching section, drawn under it', () => {
    expect(extractFn(html, '_lkAdmLoadRoster')).toContain('_npUnmatchedLoad()');
    expect(extractFn(html, '_lkAdminHtml')).toContain('<div id="lk-adm-newp"></div>');
  });
});

// Step 7 G1-4: after Let go the open card redraws (no stale "is on their way"), and the summary and Home re-read.
describe('step 7 G1-4 Let go redraws the open card', () => {
  const store = () => new Map([['ysc.npBan.u1', JSON.stringify({ id: 'p1', leaderId: 'L1', until: Date.now() + 60000 })]]);
  it('the sheet showing that record is refilled from the let-go answer; the cache drops and Home redraws', async () => {
    const t = h20({ store: store(), post: async () => card({ onWay: [] }) });
    t.calls.sheetHtml = t.h._npCardHtml(card({ onWay: [{ leaderId: 'L1', name: 'Sam', how: 'accept' }] }));
    expect(t.calls.sheetHtml).toContain('data-np="p1"');
    t.h._npBanRestore();
    await t.h._npLetGo({});
    expect(t.calls.fills).toHaveLength(1);
    expect(t.calls.fills[0]).not.toContain('on their way');
    expect(t.calls.dels).toContain('/intake/new-people');
    expect(t.calls.homes).toBe(1);
  });
  it('no sheet for that record: nothing is filled', async () => {
    const t = h20({ store: store(), post: async () => card({ id: 'p1' }) });
    t.calls.sheetHtml = t.h._npCardHtml(card({ id: 'p9' }));
    t.h._npBanRestore();
    await t.h._npLetGo({});
    expect(t.calls.fills).toHaveLength(0);
  });
  it('Accept also drops the cached summary and redraws Home', async () => {
    const t = h20();
    await t.h._npAccept({}, 'p1');
    expect(t.calls.dels).toContain('/intake/new-people');
    expect(t.calls.homes).toBe(1);
  });
});

it('step 7 re-run: under 1024 the Let go bar is no wider than the 680 column (648 inside its gutters)', () => {
  expect(html).toContain('@media(max-width:1023.98px){.np-ban{max-width:648px;margin-inline:auto}}');
});

describe('T12 Accept wording, Undo bar and Connected with', () => {
  const L = [{ id: 'L1', fullName: 'Sam Sample' }, { id: 'L2', fullName: 'Jo Codeman' }, { id: 'LX', fullName: 'Far Away', fit: false }];
  it('the button says I am on my way and the bar button says Undo', async () => {
    const t = h20();
    expect(t.h._npCardHtml(card())).toContain("I'm on my way…");
    await t.h._npAccept({}, 'p1');
    expect(t.body[0].innerHTML).toContain('>Undo<');
    expect(t.body[0].innerHTML).not.toContain('Let go');
  });
  it('after accepting, the card lists the quad leaders with me selected; no list before accepting', async () => {
    const t = h20({ leaders: L });
    await t.h._npAccept({}, 'p1');
    const o = t.calls.fills[0]!;
    expect(o).toContain('Connected with:');
    expect(o).toContain('<option value="L1" selected>Sam Sample</option>');
    expect(o).toContain('<option value="L2">Jo Codeman</option>');
    expect(o).not.toContain('Far Away');
    expect(h20({ leaders: L, me: 'L9' }).h._npCardHtml(card())).not.toContain('Connected with');
  });
  it('my leader is not in the filtered list: no select, so it never shows someone else as me', async () => {
    const t = h20({ leaders: [{ id: 'L2', fullName: 'Jo Codeman' }] });
    await t.h._npAccept({}, 'p1');
    expect(t.calls.fills[0]!).not.toContain('Connected with');
  });
  it('my leader holds the live row but fits no quad grade: the picker still shows, with me selected', async () => {
    const t = h20({ leaders: [{ id: 'L1', fullName: 'Sam Sample', fit: false }, { id: 'L2', fullName: 'Jo Codeman' }, { id: 'LX', fullName: 'Far Away', fit: false }] });
    await t.h._npAccept({}, 'p1');
    const o = t.calls.fills[0]!;
    expect(o).toContain('<option value="L1" selected>Sam Sample</option>');
    expect(o).toContain('Jo Codeman');
    expect(o).not.toContain('Far Away');
  });
  it('picking a leader posts reassign, hides the Undo bar and redraws the card', async () => {
    const t = h20({ leaders: L, post: async (p) => (p.endsWith('/accept') ? card({ onWay: [{ leaderId: 'L1', name: 'Sam', how: 'accept' }] }) : card({ onWay: [{ leaderId: 'L2', name: 'Jo', how: 'accept' }] })) });
    await t.h._npAccept({}, 'p1');
    const sel: any = { value: 'L2', disabled: false };
    await t.h._npReassign(sel, 'p1');
    expect(t.calls.posts[1]).toEqual(['/intake/new-people/p1/reassign', { fromLeaderId: 'L1', leaderId: 'L2' }]);
    expect(t.h.NP.ban).toBeNull();
    expect(t.store.has('ysc.npBan.u1')).toBe(false);
    expect(t.body.some((e: any) => e.id === 'np-ban')).toBe(false);
    expect(t.calls.fills.at(-1)).toContain('Jo is on their way');
  });
  it('picking myself does nothing', async () => {
    const t = h20({ leaders: L });
    await t.h._npReassign({ value: 'L1' }, 'p1');
    expect(t.calls.posts).toEqual([]);
  });
});
