// Leaders Discipleship shell (T0.2 css + reserved blocks, T0.3 tabs/group bar/chips).
import { describe, it, expect } from 'vitest';
import { loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();

describe('reserved blocks and shared css (T0.2)', () => {
  it('markers appear in order', () => {
    const order = ['/*IC-LIST*/', '/*IC-EDIT*/', '/*IC-GRID*/', '/*IC-EXPORT*/', '/*IC-GIFTS*/', '/*IC-GIFTS-END*/', '/*IC-LG*/', '/*IC-LG-END*/', 'END ID CHECKS'];
    const at = order.map((m) => HTML.indexOf(m));
    expect(at.every((i) => i >= 0), at.join()).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it('tokens and classes exist; no ic- rule in a dark-mode query', () => {
    for (const s of ['--ic-love', '--ic-word', '--ic-power', '--ic-other', '.ic-mx', '.ic-lg-visit', '.ic-lg-g', '.ic-gp', '.ic-bar']) {
      expect(HTML, s).toContain(s);
    }
    const css = HTML.slice(HTML.indexOf('<style>'), HTML.indexOf('</style>'));
    expect(css).not.toContain('prefers-color-scheme');
  });
  it('phone: the group bar sticks under the header and the matrix column labels stick in their frame (23 Dec)', () => {
    expect(extractFn(HTML, '_icGroupBar')).toContain('class="gs-seg ic-bar lk-sticky"');
    expect(HTML).toMatch(/\.ic-mx,#ic-grid\{max-height:calc\(100dvh[^}]*overflow-y:auto\}/);
    expect(HTML).toMatch(/\.ic-mx thead,#ic-grid thead\{position:sticky;top:0/);
  });
});

// ── T0.3: labels, three tabs, group bar, initials chips ──
import { extractFn } from './helpers/extract-fn';

const FNS = ['esc', '_icTabsHtml', '_icGroupBar', '_icFrame', '_icMine', '_icSetGroup', '_icSetTab', '_icListHtml', '_icRows', '_icJs', '_isQO', '_seesAll'];
const CONSTS = ['_IC', '_IC_GROUPS', '_IC_PILL', '_IC_BTN'].map((n) => HTML.match(new RegExp(`^const ${n} = .*$`, 'm'))![0]).join('\n');
function load(user: Record<string, unknown>) {
  const calls: string[] = [];
  const env = { S: { user }, quadGrades: () => [], quadGender: () => null, fmtDay: (v: string) => v, _icRepaint: () => calls.push('repaint'), renderIdCheckGifts() {}, renderIdCheckLifegroups() {} };
  const src = [...new Set(FNS)].map((n) => extractFn(HTML, n)).join('\n');
  const f = new Function('__env', `with (__env) { ${CONSTS}\n${src}\n return { _IC, ${FNS.join(', ')} }; }`)(env) as Record<string, any>;
  return { f, calls, env };
}
const ADMIN = { id: 'u-admin', role: 'admin' };
const QO = { id: 'u-qo', role: 'oversight', quad: 'g79' };
const buttons = (h: string) => [...h.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

describe('labels (T0.3 a)', () => {
  it('nav entry and Setup toggle say Leaders Discipleship; the kept strings stay', () => {
    expect(HTML).toMatch(/id:'idchecks', ic:'id', label:'Leaders Discipleship', mbl:'Leaders Discipleship', open:"go\('idchecks'\)"/);
    expect(HTML).toMatch(/_setupSw\('idchecks', 'Leaders Discipleship'/);
    expect(HTML).toContain('ID checks due this term');
    expect(HTML).toContain('Open ID Checks');
    expect(HTML).toContain('Archived leaders history');
  });
});

describe('tabs (T0.3 b)', () => {
  it('three buttons in order, the active one aria-pressed', () => {
    const { f } = load(ADMIN);
    const h = f._icTabsHtml();
    expect(buttons(h)).toEqual(['ID Checks', 'Leaders Gifts', 'Lifegroups']);
    expect([...h.matchAll(/aria-pressed="(\w+)"/g)].map((m) => m[1])).toEqual(['true', 'false', 'false']);
    f._IC.tab = 'lg';
    expect([...f._icTabsHtml().matchAll(/aria-pressed="(\w+)"/g)].map((m) => m[1])).toEqual(['false', 'false', 'true']);
  });
  it('_icSetTab sets the tab and repaints; sets the tab', () => {
    const { f, calls } = load(ADMIN);
    f._icSetTab('gifts'); expect(f._IC.tab).toBe('gifts'); expect(calls).toEqual(['repaint']);
  });
});

describe('group bar (T0.3 c, f)', () => {
  it('admin and all-quad oversight get five buttons in order, one line class', () => {
    for (const u of [ADMIN, { id: 'o1', role: 'oversight' }]) {
      const h = load(u).f._icGroupBar();
      expect(buttons(h)).toEqual(['All', 'Jnr Girls', 'Jnr Guys', 'Snr Girls', 'Snr Guys']);
      expect(h).toContain('ic-bar');
      expect(h.match(/type="button"/g)).toHaveLength(5);
    }
  });
  it('quad oversight gets no buttons and no own-group line (T11)', () => {
    expect(load(QO).f._icGroupBar()).toBe('');
  });
  it('admin sets a group and repaints', () => {
    const { f, calls } = load(ADMIN);
    f._icSetGroup('b79'); expect(f._IC.group).toBe('b79'); expect(calls).toEqual(['repaint']);
    f._icSetGroup('zzz'); expect(f._IC.group).toBe('b79');
  });
});


describe('state reset and frame (T0.3 e)', () => {
  it('_icMine clears tab, group, ov and the tab state on a login change', () => {
    const { f, env } = load(ADMIN);
    f._icMine();
    Object.assign(f._IC, { tab: 'lg', group: 'b79', ov: { leaders: [] }, gfd: { gifts: [], leaders: [] }, lgTerm: 'last', lgSort: 'overall' });
    f._icMine(); expect(f._IC.tab).toBe('lg');
    env.S.user = { id: 'u-other', role: 'admin' };
    f._icMine();
    expect(f._IC).toMatchObject({ tab: 'ic', group: 'all', ov: null, gfd: null, lgTerm: 'current', lgSort: 'name', gf: { by: null }, lg: { by: null } });
  });
  it('a quad login shows every leader the server sent: one ticked for it may sit in another quad', () => {
    const { f } = load(QO);
    f._icMine();
    expect(f._IC.group).toBe('all');
  });
  it('the framed page has exactly one heading', () => {
    const { f } = load(ADMIN);
    const list = { leaders: [], rhythm: { cycleStart: '2026-10-01', intervalMonths: 6 } };
    const h = f._icFrame(f._icListHtml(list, true));
    expect(h.match(/class="sh"/g)).toHaveLength(1);
    expect(h).toContain('>Leaders Discipleship</div>');
  });
});
