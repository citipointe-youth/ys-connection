// Leaders Discipleship A8: the Leaders Gifts tab. Real function bodies from public/index.html, gift list from the live GIFTS.
import { describe, it, expect } from 'vitest';
import { loadIndexHtml, extractFn } from './helpers/extract-fn';
import { GIFTS } from '../core/spiritual-gifts';

const HTML = loadIndexHtml();
const FNS = ['esc', '_isQO', '_icJs', '_icGifts', '_icGiftGrp', '_icGiftSvg', '_icGiftIn', '_icGiftMark', '_icGiftJoin', '_icGiftView', '_icGiftHeld', '_icGiftBy', '_icGiftClear', '_icGiftsHtml', '_icGiftPaint', 'renderIdCheckGifts'];
const CONSTS = ['_IC', '_IC_GROUPS'].map((n) => HTML.match(new RegExp(`^const ${n} = .*$`, 'm'))![0]).join('\n');
const painted: string[] = [];
function load(env: Record<string, any> = {}) {
  const scope = { S: { user: { id: 'u1', role: 'admin' } }, setApp: (h: string) => painted.push(h), shell: (h: string) => h, _icFrame: (h: string) => '<FRAME>' + h, _skel: () => '<SKEL>',
    _here: () => 1, _still: () => true, _icGet: () => Promise.resolve({ gifts: GIFTS, leaders: [] }), _icLoadOv: () => Promise.resolve({ leaders: [] }), ...env };
  const src = FNS.map((n) => extractFn(HTML, n)).join('\n');
  return new Function('__env', `with (__env) { ${CONSTS}\n${src}\n return { ${FNS.join(', ')}, _IC }; }`)(scope) as Record<string, any>;
}
const F = load();
F._IC.gfd = { gifts: GIFTS, leaders: [] };
const K = (g: string) => GIFTS.find((x) => x.group === g)!.key;
const [A, B, C] = [GIFTS[0]!.key, GIFTS[1]!.key, GIFTS[5]!.key]; // two LOVE, one WORD
const P = (primary: string[] = [], secondary: string[] = [], seeking: string[] = []) => ({ primary, secondary, seeking, checkedOn: '2026-11-20' });
const ovl = (id: string, name: string, groups = ['g79']) => ({ id, name, groups });
const gl = (id: string, p: any) => ({ leaderId: id, ...p });
function data(leaders: any[]) { return { gifts: GIFTS, leaders }; }
function html(ovLeaders: any[], giftLeaders: any[], opts: { group?: string; by?: any } = {}) {
  F._IC.ov = { leaders: ovLeaders }; F._IC.group = opts.group || 'all'; F._IC.gf = { by: opts.by || null }; F._IC.gfd = data(giftLeaders);
  return F._icGiftsHtml(F._IC.gfd);
}

describe('_icGiftMark', () => {
  const lbl = (h: string) => /aria-label="([^"]*)"/.exec(h)?.[1];
  it('gives each case its fixed label, empty when none', () => {
    expect(lbl(F._icGiftMark(P([A]), A))).toBe('Primary');
    expect(lbl(F._icGiftMark(P([], [A]), A))).toBe('Secondary');
    expect(lbl(F._icGiftMark(P([], [], [A]), A))).toBe('Seeking');
    expect(lbl(F._icGiftMark(P([A], [], [A]), A))).toBe('Primary, seeking more');
    expect(lbl(F._icGiftMark(P([], [A], [A]), A))).toBe('Secondary, seeking more');
    expect(F._icGiftMark(P([B]), A)).toBe('');
    expect(F._icGiftMark(null, A)).toBe('');
  });
  it('primary wins when stored data holds both; the ring only when held and seeking', () => {
    expect(lbl(F._icGiftMark(P([A], [A]), A))).toBe('Primary');
    expect(F._icGiftMark(P([A], [], [A]), A)).toContain('r="5.3"');
    expect(F._icGiftMark(P([A]), A)).not.toContain('r="5.3"');
    expect(F._icGiftMark(P([], [], [A]), A)).toContain('stroke-dasharray');
  });
  it('is a 12px inline svg coloured by the gift group', () => {
    const h = F._icGiftMark(P([C]), C);
    expect(h).toContain('<svg');
    expect(h).toContain('ic-gm');
    expect(h).toContain('ic-c-word');
    expect(F._icGiftMark(P([A]), A)).toContain('ic-c-love');
  });
});

describe('_icGiftsHtml leader filter outside the group (N2)', () => {
  it('the Showing chip still names the leader when the group hides them', () => {
    const h = html([ovl('l1', 'Amy Sample', ['g79']), ovl('l2', 'Bob Dummyton', ['b79'])], [gl('l2', P([A]))], { group: 'g79', by: { kind: 'leader', id: 'l2' } });
    expect(h).toContain('Showing: Bob Dummyton');
  });
});

describe('_icGiftView', () => {
  const rows = [
    { id: 'l1', name: 'Amy', p: P([A], [], [B]) },
    { id: 'l2', name: 'Bea', p: P([], [B]) },
    { id: 'l3', name: 'Cat', p: P([], [], [B]) },
    { id: 'l4', name: 'Abe', p: P([B]) },
    { id: 'l5', name: 'Dee', p: null },
  ];
  it('no filter: everything', () => {
    const v = F._icGiftView(rows, GIFTS, null);
    expect(v.rows).toHaveLength(5);
    expect(v.cols).toHaveLength(GIFTS.length);
  });
  it('leader: that row and only the columns where it has any role', () => {
    const v = F._icGiftView(rows, GIFTS, { kind: 'leader', id: 'l1' });
    expect(v.rows.map((r: any) => r.id)).toEqual(['l1']);
    expect(v.cols.map((g: any) => g.key)).toEqual([A, B]);
  });
  it('gift: leaders with it in any list, primary then secondary then seeking then name, all columns', () => {
    const v = F._icGiftView(rows, GIFTS, { kind: 'gift', id: B });
    expect(v.rows.map((r: any) => r.id)).toEqual(['l4', 'l2', 'l1', 'l3']);
    expect(v.cols).toHaveLength(GIFTS.length);
  });
  it('group: that group columns, every row', () => {
    const v = F._icGiftView(rows, GIFTS, { kind: 'group', id: 'word' });
    expect(v.cols.every((g: any) => g.group === 'word')).toBe(true);
    expect(v.cols.length).toBe(GIFTS.filter((g) => g.group === 'word').length);
    expect(v.rows).toHaveLength(5);
  });
});

describe('_icGiftHeld', () => {
  const rows = [{ id: 'l1', name: 'a', p: P([A], [B]) }, { id: 'l2', name: 'b', p: P([], [A], [C]) }, { id: 'l3', name: 'c', p: null }];
  it('counts primary + secondary holders in the shown rows, never seeking or no-answer leaders', () => {
    const h = F._icGiftHeld(rows, GIFTS);
    expect(h[A]).toBe(2);
    expect(h[B]).toBe(1);
    expect(h[C]).toBe(0);
  });
  it('follows the rows it is given (a filtered view counts fewer)', () => {
    expect(F._icGiftHeld(rows.slice(0, 1), GIFTS)[A]).toBe(1);
  });
});

describe('_icGiftsHtml', () => {
  const OV = [ovl('l1', 'Zed Sample'), ovl('l2', 'Amy Dummyton', ['b79']), ovl('l3', 'Cy Codeman', ['g79']), ovl('l4', 'Bob Sample', ['g1012'])];
  const GL = [gl('l1', P([A])), gl('l2', P([], [B], [C]))];
  it('answered leaders by name, then no-answer leaders by name, greyed, no label (T17)', () => {
    const h = html(OV, GL);
    const at = (n: string) => h.indexOf('>' + n + '<');
    expect([at('Amy Dummyton'), at('Zed Sample'), at('Bob Sample'), at('Cy Codeman')].every((i) => i > 0)).toBe(true);
    expect(at('Amy Dummyton')).toBeLessThan(at('Zed Sample'));
    expect(at('Zed Sample')).toBeLessThan(at('Bob Sample'));
    expect(at('Bob Sample')).toBeLessThan(at('Cy Codeman'));
    expect(h).not.toContain('no answers yet');
    expect(h).toContain('class="ic-na"');
  });
  it('the group button filters the rows', () => {
    const h = html(OV, GL, { group: 'g79' });
    expect(h).toContain('Zed Sample');
    expect(h).toContain('Cy Codeman');
    expect(h).not.toContain('Amy Dummyton');
    expect(h).not.toContain('Bob Sample');
  });
  it('sits in the scroll wrapper, with a legend above, full gift names, and the four group headings', () => {
    const h = html(OV, GL);
    expect(h.indexOf('class="ic-lgd"')).toBeLessThan(h.indexOf('class="ic-mx'));
    expect(h).toContain('<div class="ic-mx');
    for (const g of GIFTS) expect(h).toContain(g.name.replace('&', '&amp;'));
    for (const t of ['LOVE', 'WORD', 'POWER', 'OTHER']) expect(h).toContain('>' + t + '<');
  });
  it('the footer is Held (primary + secondary); a zero is plain: no red class, no missing label', () => {
    const h = html(OV, GL);
    expect(h).toContain('Held (primary + secondary)');
    expect(h).not.toMatch(/ic-zero|missing|ic-lg-r|var\(--bad\)/);
    expect(h).toMatch(/<td>0<\/td>/);
  });
  it('no oversight chips (T11), the legend is one row and the name is escaped', () => {
    const h = html([ovl('l1', '<b>Sample</b>', ['g79'])], [gl('l1', P([A]))]);
    expect(h).not.toContain('ic-chip');
    expect(h).toMatch(/<div class="ic-lgd">(?:(?!<\/div>).)*Primary(?:(?!<\/div>).)*Has it, seeking more<\/span><\/div>/); // legend: one row
    expect(HTML).toMatch(/.ic-lgd{[^}]*white-space:nowrap/);
    expect(h).toContain('&lt;b&gt;Sample&lt;/b&gt;');
    expect(h).not.toContain('<b>Sample</b>');
  });
  it('taps go through _icJs: leader, gift and group', () => {
    const h = html(OV, GL);
    expect(h).toContain(`onclick="_icGiftBy(&quot;leader&quot;, &quot;l1&quot;)"`);
    expect(h).toContain(`onclick="_icGiftBy(&quot;gift&quot;, &quot;${A}&quot;)"`);
    expect(h).toContain(`onclick="_icGiftBy(&quot;group&quot;, &quot;love&quot;)"`);
  });
  it('a no-answer leader name is a button too (10 Dec: focus to add their first gifts)', () => {
    const h = html(OV, GL);
    expect(h).toContain('_icGiftBy(&quot;leader&quot;, &quot;l3&quot;)');
  });
  it('an active filter shows its chip with a clear button, and highlights the leader row', () => {
    const h = html(OV, GL, { by: { kind: 'leader', id: 'l1' } });
    expect(h).toContain('_icGiftClear()');
    expect(h).toContain('Zed Sample');
    expect(h).toContain('class="ic-hl"');
    expect(h).not.toContain('Amy Dummyton</');
  });
  it('a gift chip names the gift, a group chip names the group', () => {
    expect(html(OV, GL, { by: { kind: 'gift', id: A } })).toContain('Showing: ' + GIFTS[0]!.name.replace('/', '/'));
    expect(html(OV, GL, { by: { kind: 'group', id: 'power' } })).toContain('Showing: POWER');
  });
  it('M-1: quad oversight with no ticks gets the ask-the-admin text', () => {
    const qo = load({ S: { user: { id: 'u1', role: 'oversight', quad: 'g79' } } });
    qo._IC.ov = { leaders: [] }; qo._IC.group = 'g79';
    expect(qo._icGiftsHtml({ gifts: GIFTS, leaders: [] })).toContain('No leaders are ticked for you yet. Ask the admin.');
  });
  it('empty roster and empty picks are plain text, never NaN or undefined', () => {
    const none = html([], []);
    expect(none).toContain('No leaders yet.');
    expect(html(OV, [], { group: 'b79' })).not.toContain('No gift answers yet'); // T11
    expect(html([], [], { group: 'g79' })).toContain('No leaders in this group.');
    for (const h of [none, html(OV, []), html(OV, GL, { by: { kind: 'gift', id: K('power') } })]) expect(h).not.toMatch(/NaN|undefined|null/);
  });
  it('a filter that matches nobody says so and still offers the clear chip', () => {
    const h = html(OV, GL, { by: { kind: 'gift', id: K('power') } });
    expect(h).toContain('Nobody');
    expect(h).toContain('_icGiftClear()');
  });
});

describe('taps and render', () => {
  it('_icGiftBy replaces the filter, a repeat tap on the same one clears it, _icGiftClear clears', () => {
    const f = load();
    f._IC.ov = { leaders: [] }; f._IC.gfd = data([]); f._IC.tab = 'gifts';
    f._icGiftBy('leader', 'l1');
    expect(f._IC.gf.by).toEqual({ kind: 'leader', id: 'l1' });
    f._icGiftBy('gift', A);
    expect(f._IC.gf.by).toEqual({ kind: 'gift', id: A });
    f._icGiftBy('gift', A);
    expect(f._IC.gf.by).toBeNull();
    f._icGiftBy('group', 'love');
    f._icGiftClear();
    expect(f._IC.gf.by).toBeNull();
  });
  it('renderIdCheckGifts fetches the gifts reply and the overview, then paints once', async () => {
    const calls: string[] = [];
    const pg: string[] = [];
    // like the real _icLoadOv, the stub stores the overview itself
    const f: any = load({ _icGet: (p: string) => { calls.push(p); return Promise.resolve(data([gl('l1', P([A]))])); }, _icLoadOv: () => Promise.resolve(f._IC.ov = { leaders: [ovl('l1', 'Sample Dummyton')] }), setApp: (h: string) => pg.push(h) });
    f._IC.tab = 'gifts';
    await f.renderIdCheckGifts();
    expect(calls).toEqual(['/id-checks/gifts']);
    expect(pg[pg.length - 1]).toContain('Sample Dummyton');
  });
  it('a failed read shows the message in the frame, not an empty matrix', async () => {
    const pg: string[] = [];
    const f = load({ _icGet: () => Promise.reject(new Error('Nope')), setApp: (h: string) => pg.push(h) });
    f._IC.tab = 'gifts';
    await f.renderIdCheckGifts();
    expect(pg[pg.length - 1]).toContain('Nope');
  });
  it('a tab switched away while loading is not repainted over', async () => {
    const pg: string[] = [];
    const f = load({ setApp: (h: string) => pg.push(h) });
    f._IC.tab = 'gifts';
    const p = f.renderIdCheckGifts();
    f._IC.tab = 'ic';
    const n = pg.length;
    await p;
    expect(pg.length).toBe(n);
  });
});

describe('Add / edit gifts (10 Dec)', () => {
  it('shows on a focused leader only, never on a gift focus', () => {
    expect(html([ovl('l1', 'Sample Dummyton')], [], { by: { kind: 'leader', id: 'l1' } })).toContain('_icGiftUpdate(&quot;l1&quot;)');
    expect(html([ovl('l1', 'Sample Dummyton')], [])).not.toContain('_icGiftUpdate');
    expect(html([ovl('l1', 'Sample Dummyton')], [gl('l1', P([A]))], { by: { kind: 'gift', id: A } })).not.toContain('_icGiftUpdate');
  });
});
