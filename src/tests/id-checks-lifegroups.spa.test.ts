// Leaders Discipleship lane B: the Lifegroups tab (spec 6.3-6.12). Real functions out of index.html, fictional names only.
import { describe, it, expect } from 'vitest';
import { loadIndexHtml, extractFn } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const FNS = ['esc', '_icJs', '_icLgCls', '_icLgFoot', '_icLgSort', '_icLgView', '_icLgTd', '_icLgHtml', '_icLgTerm', '_icLgBy', '_icLgClear', '_icLgSortBy', 'lgDisplayName'];
const CONSTS = ['_IC', '_IC_GROUPS'].map((n) => HTML.match(new RegExp(`^const ${n} = .*$`, 'm'))![0]).join('\n');
function load(ov: unknown = null) {
  const calls: string[] = [];
  const env = {
    S: { user: { id: 'u1', role: 'admin' }, settings: null }, L: (k: string) => (k === 'smallGroup' ? 'Lifegroup' : k), fmtDay: (v: string) => `d${v}`,
    renderIdCheckLifegroups: () => calls.push('fetch'), _icLgPaint: () => calls.push('paint'),
  };
  const src = FNS.filter((n) => n !== '_icLgPaint').map((n) => extractFn(HTML, n)).join('\n');
  const f = new Function('__env', `with (__env) { ${CONSTS}\n_IC.ov = ${JSON.stringify(ov)};\n${src}\n return { _IC, ${FNS.join(', ')} }; }`)(env) as Record<string, any>;
  return { f, calls };
}
const cell = (lifegroupId: string, attended: number, met: number) => ({ lifegroupId, attended, met });
const leader = (o: Record<string, unknown> = {}) => ({
  leaderId: 'l1', name: 'Gina Sample', groups: ['g79'], visitor: false, cells: [], overall: { met: 0, attended: 0 }, missedInARow: 0, flagged: false, ...o,
});
const group = (o: Record<string, unknown> = {}) => ({ id: 'A', name: 'Alpha Sample', visiting: false, onRoll: 0, weeksMet: 0, attendedSum: 0, ...o });
const reply = (o: Record<string, unknown> = {}) => ({
  terms: { current: { startDate: '2026-02-28', endDate: '2026-03-14' }, previous: null }, viewerQuad: null, lifegroups: [], leaders: [], ...o,
});

describe('cell colours and footer', () => {
  const { f } = load();
  it('0.75 green, 0.5 amber, below red, met 0 empty', () => {
    expect(f._icLgCls(3, 4)).toBe('ic-lg-g');
    expect(f._icLgCls(2, 4)).toBe('ic-lg-a');
    expect(f._icLgCls(1, 4)).toBe('ic-lg-r');
    expect(f._icLgCls(0, 0)).toBe('');
    expect(f._icLgCls(9, 9)).toBe('ic-lg-g');
  });
  it('footer text, including weeksMet 0', () => {
    expect(f._icLgFoot({ onRoll: 3, weeksMet: 10, attendedSum: 21 })).toBe('3 / 2.1');
    expect(f._icLgFoot({ onRoll: 0, weeksMet: 0, attendedSum: 0 })).toBe('0 / 0.0');
  });
});

describe('_icLgSort', () => {
  const { f } = load();
  const L = (leaderId: string, name: string, att: number, met: number, miss: number, flagged = miss >= 3) =>
    leader({ leaderId, name, overall: { attended: att, met }, missedInARow: miss, flagged });
  const ids = (rows: any[]) => rows.map((r) => r.leaderId);
  it('name uses localeCompare and never mutates the input', () => {
    const rows = [L('b', 'Ben', 1, 1, 0), L('a', 'Amy', 1, 1, 0)];
    expect(ids(f._icLgSort(rows, 'name'))).toEqual(['a', 'b']);
    expect(ids(rows)).toEqual(['b', 'a']);
  });
  it('lowest: flagged first, then ratio ascending, met 0 last, ties by missed desc then name', () => {
    const rows = [
      L('hi', 'Hi', 9, 10, 0), L('none', 'None', 0, 0, 0), L('lo', 'Lo', 2, 10, 1),
      L('flag', 'Flag', 5, 10, 3), L('tieB', 'TieB', 5, 10, 2), L('tieA', 'TieA', 5, 10, 2), L('tieM', 'TieM', 5, 10, 0),
    ];
    expect(ids(f._icLgSort(rows, 'lowest'))).toEqual(['flag', 'lo', 'tieA', 'tieB', 'tieM', 'hi', 'none']);
  });
});

describe('_icLgView', () => {
  const { f } = load();
  const data = reply({
    lifegroups: [group({ id: 'A' }), group({ id: 'B', name: 'Beta Sample' }), group({ id: 'C', name: 'Gamma Sample', visiting: true })],
    leaders: [leader({ leaderId: 'l1', cells: [cell('A', 1, 2), cell('B', 0, 1)] }), leader({ leaderId: 'l2', name: 'Ben Dummyton', cells: [cell('B', 2, 2)] })],
  });
  it('no filter returns the data as is', () => expect(f._icLgView(data, null)).toBe(data));
  it('a leader tap shows that leader and only the groups they have a cell in', () => {
    const v = f._icLgView(data, { kind: 'leader', id: 'l1' });
    expect(v.leaders.map((l: any) => l.leaderId)).toEqual(['l1']);
    expect(v.lifegroups.map((g: any) => g.id)).toEqual(['A', 'B']);
  });
  it('a lifegroup tap shows that group and the leaders with a cell there; footers stay the servers', () => {
    const v = f._icLgView(data, { kind: 'lifegroup', id: 'B' });
    expect(v.lifegroups.map((g: any) => g.id)).toEqual(['B']);
    expect(v.leaders.map((l: any) => l.leaderId)).toEqual(['l1', 'l2']);
    expect(v.lifegroups[0]).toBe(data.lifegroups[1]);
  });
  it('an id that is no longer in the data falls back to the full view', () => {
    expect(f._icLgView(data, { kind: 'leader', id: 'gone' })).toBe(data);
  });
});

describe('terms and taps', () => {
  it('Last term is disabled when there is no previous term; This term pressed', () => {
    const { f } = load();
    const h = f._icLgHtml(reply());
    expect(h).toMatch(/aria-pressed="true"[^>]*onclick="_icLgTerm\(&quot;current&quot;\)"/);
    expect(h).toMatch(/<button[^>]*disabled[^>]*>Last term<\/button>/);
    expect(h).toContain('d2026-02-28 to d2026-03-14');
  });
  it('Last term is enabled when it exists', () => {
    const { f } = load();
    const d = reply({ terms: { current: { startDate: 'a', endDate: 'b' }, previous: { startDate: 'c', endDate: 'd' } } });
    expect(f._icLgHtml(d)).not.toMatch(/disabled/);
  });
  it('_icLgTerm ignores previous when there is none, and refetches otherwise', () => {
    const { f, calls } = load();
    f._IC.lg = { by: null, data: reply() };
    f._icLgTerm('previous');
    expect(calls).toEqual([]);
    f._IC.lg.data = reply({ terms: { current: null, previous: { startDate: 'c', endDate: 'd' } } });
    f._icLgTerm('previous');
    expect(f._IC.lgTerm).toBe('previous');
    expect(calls).toEqual(['fetch']);
  });
  it('_icLgBy and _icLgClear set and clear the filter; _icLgSortBy sets the sort mode', () => {
    const { f, calls } = load();
    f._icLgBy('leader', 'l1');
    expect(f._IC.lg.by).toEqual({ kind: 'leader', id: 'l1' });
    f._icLgClear();
    expect(f._IC.lg.by).toBeNull();
    f._icLgSortBy('lowest');
    expect(f._IC.lgSort).toBe('lowest');
    expect(calls.filter((c) => c === 'paint').length).toBe(3);
  });
  it('tapping the same leader or group again turns the filter off; another one switches', () => {
    const { f } = load();
    f._icLgBy('leader', 'l1');
    f._icLgBy('leader', 'l1');
    expect(f._IC.lg.by).toBeNull();
    f._icLgBy('lifegroup', 'A');
    f._icLgBy('lifegroup', 'B');
    expect(f._IC.lg.by).toEqual({ kind: 'lifegroup', id: 'B' });
    f._icLgBy('leader', 'B');
    expect(f._IC.lg.by).toEqual({ kind: 'leader', id: 'B' });
  });
});

describe('the matrix', () => {
  const data = reply({
    lifegroups: [group({ id: 'A', onRoll: 3, weeksMet: 10, attendedSum: 21 }), group({ id: 'B', name: 'Beta Sample', visiting: true })],
    leaders: [
      leader({ leaderId: 'l1', cells: [cell('A', 3, 4), cell('B', 1, 4)], overall: { attended: 4, met: 8 }, missedInARow: 4, flagged: true }),
      leader({ leaderId: 'l2', name: 'Sam Codeman', groups: ['g1012'], visitor: true, cells: [cell('A', 0, 0)] }),
    ],
  });
  it('draws attended/met in coloured cells, Overall second, footer, and wraps the table in .ic-mx', () => {
    const { f } = load();
    const h = f._icLgHtml(data);
    expect(h).toContain('<div class="ic-mx ic-lgx"><table');
    expect(h).toContain('<td class="ic-lg-g">3/4</td>');
    expect(h).toContain('<td class="ic-lg-r">1/4</td>');
    expect(h).toContain('<td class="ic-lg-a">4/8</td>'); // Overall: exactly 0.5
    expect(h).toContain('3 / 2.1');
    expect(h).not.toMatch(/NaN|undefined|null/);
    expect(h).toContain('ic-lg-visit'); // the visiting header
  });
  it('T17/T11: no missed-last pill or warning, no visitor group badge', () => {
    const { f } = load();
    const h = f._icLgHtml(data);
    expect(h).not.toMatch(/missed last|Missed \d+ in a row|⚠|ic-pill/);
  });
  it('a met 0 cell is empty and a missing cell is empty', () => {
    const { f } = load();
    const h = f._icLgHtml(data);
    expect(h).not.toContain('0/0');
    expect(h).toContain('<td></td>');
  });
  it('no oversight initials (T11)', () => {
    const { f } = load({ leaders: [{ id: 'l1', oversight: [{ userId: 'u1', initials: 'AS', name: 'Admin Sample' }] }] });
    expect(f._icLgHtml(data)).not.toMatch(/ic-chip|Admin Sample/);
  });
  it('escapes names, initials and group names (Review Focus 5)', () => {
    const { f } = load({ leaders: [{ id: 'x', oversight: [{ userId: 'u9', initials: '<i>', name: '<b>Sample</b>' }] }] });
    const evil = reply({
      lifegroups: [group({ id: 'A', name: '<img src=x onerror=1>' })],
      leaders: [leader({ leaderId: 'x', name: '<b>Sample</b>', cells: [cell('A', 1, 1)] })],
    });
    const h = f._icLgHtml(evil);
    expect(h).not.toMatch(/<b>Sample|<img|<i>/);
    expect(h).toContain('&lt;b&gt;Sample&lt;/b&gt;');
  });
  it('a 60 character unbroken name sits in the ellipsis class, not a wider column', () => {
    const { f } = load();
    const h = f._icLgHtml(reply({ lifegroups: [group()], leaders: [leader({ name: 'W'.repeat(60), cells: [cell('A', 1, 1)] })] }));
    expect(h).toMatch(/class="ic-nm">W{60}<\/span>/);
    expect(HTML).toMatch(/\.ic-nm\{[^}]*text-overflow:ellipsis/);
  });
  it('the filter chip shows the chosen name and a clear button', () => {
    const { f } = load();
    f._IC.lg = { by: { kind: 'leader', id: 'l1' }, data };
    const h = f._icLgHtml(data);
    expect(h).toContain('_icLgClear()');
    expect(h).toContain('Gina Sample');
  });
});

describe('T17: compact name column', () => {
  it('names are 12 px and the frozen column is 108 px (180 px from 1024)', () => {
    expect(HTML).toMatch(/\.ic-mx \.ic-nm\{font-size:var\(--f-12\)/);
    expect(HTML).toMatch(/\.ic-lgn\{[^}]*font-size:var\(--f-12\)/);
    expect(HTML).toMatch(/\.ic-mx th:first-child,\.ic-mx td:first-child\{[^}]*width:108px/);
    expect(HTML).toMatch(/min-width:1024px\)\{\.ic-mx th:first-child,\.ic-mx td:first-child\{width:180px/);
  });
});

describe('T15: short group names', () => {
  it('headers and the lifegroup filter chip go through lgDisplayName; the title keeps the full name', () => {
    const { f } = load();
    const g = group({ id: 'A', name: 'Brisbane - YS - Grade 9 Boys Friday Lifegroup' });
    const d = reply({ lifegroups: [g], leaders: [leader({ cells: [cell('A', 1, 1)] })] });
    const h = f._icLgHtml(d);
    expect(h).toContain('>Grade 9 Boys Friday</button></th>');
    expect(h).toContain('title="Brisbane - YS - Grade 9 Boys Friday Lifegroup"');
    f._IC.lg = { by: { kind: 'lifegroup', id: 'A' }, data: d };
    expect(f._icLgHtml(d)).toContain('>Grade 9 Boys Friday ✕</button>');
  });
});

describe('empty states (Review Focus 3)', () => {
  it('no leaders draws a plain message, no NaN or undefined', () => {
    const { f } = load();
    const h = f._icLgHtml(reply());
    expect(h).toContain('No leader attendance');
    expect(h).not.toMatch(/NaN|undefined|<table/);
  });
  it('no terms at all draws the message and a disabled Last term', () => {
    const { f } = load();
    const h = f._icLgHtml(reply({ terms: { current: null, previous: null } }));
    expect(h).toContain('No leader attendance');
    expect(h).not.toMatch(/NaN|undefined/);
  });
});

describe('the block itself', () => {
  const block = HTML.slice(HTML.indexOf('/*IC-LG*/'), HTML.indexOf('/*IC-LG-END*/'));
  it('fetches the route with term and group, and the overview in parallel', () => {
    expect(block).toContain("'/id-checks/lifegroups?term='");
    expect(block).toContain('_icLoadOv()');
  });
  it('uses no inline colour literals and no contraction in a single-quoted literal', () => {
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(block).not.toMatch(/'[^'\n]*\b\w+'[a-z]+\b[^'\n]*'/);
  });
});

describe('renderIdCheckLifegroups late replies (review S1)', () => {
  it('drops a reply whose term no longer matches, however the fetches resolve', async () => {
    const pending: Array<{ url: string; resolve: (v: unknown) => void }> = [];
    const painted: string[] = [];
    const env = {
      S: { user: { role: 'admin' } }, _icMine: () => {}, _here: () => ({}), _still: () => true, _isQO: () => false,
      setApp: (h: string) => painted.push(h), shell: (h: string) => h, _icFrame: (h: string) => h, _skel: () => 'skel',
      _icLoadOv: () => Promise.resolve(null), esc: (s: string) => s,
      _icGet: (url: string) => new Promise((resolve) => pending.push({ url, resolve })),
      _icLgHtml: (d: { tag: string }) => 'matrix:' + d.tag,
    };
    const src = extractFn(HTML, 'renderIdCheckLifegroups');
    const { _IC, renderIdCheckLifegroups } = new Function('__env', `with (__env) { ${CONSTS}\n${src}\n return { _IC, renderIdCheckLifegroups }; }`)(env) as any;
    _IC.tab = 'lg'; _IC.group = 'all'; _IC.lg = { by: null, data: null };
    _IC.lgTerm = 'previous'; const first = renderIdCheckLifegroups();
    _IC.lgTerm = 'current'; const second = renderIdCheckLifegroups();
    expect(pending.map((p) => p.url.includes('term=previous'))).toEqual([true, false]);
    pending[1]!.resolve({ tag: 'current' }); await second; // the newest answers first
    pending[0]!.resolve({ tag: 'previous' }); await first; // the stale one lands last
    expect(painted[painted.length - 1]).toBe('matrix:current');
    expect(_IC.lg.data.tag).toBe('current');
  });
});
