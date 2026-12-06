// L5 T19-T21: the new-people SPA (G1-4, G1-6, G1-7, G1-14, G1-15, G1-19, CI-?5). Runs the REAL functions against stubs.
import { describe, it, expect } from 'vitest';
import { extractFn, loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml();
const FNS = ['_npHomeDraw', '_npHomeCardHtml', '_npStatsOpen', '_npStatsHtml', '_npAssignable', '_npAssignHtml', '_npAssignOpen', '_npAssign',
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
