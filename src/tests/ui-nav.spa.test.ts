import { describe, it, expect } from 'vitest';
import { loadIndexHtml, extractFn, loadFns } from './helpers/extract-fn';

// L3 LT-B1 / IP-X1 / DS-Q4 / IP-Q5: nav reachable by Tab, aria-current, the plain role line.
const html = loadIndexHtml().replace(/\r\n/g, '\n');
const css = html.slice(0, html.indexOf('</style>'));

describe('L3 nav shell', () => {
  it('nav items and Sign out are buttons', () => {
    const src = extractFn(html, '_initShell');
    expect(src).toContain('`<button type="button" data-nav-page="${it.id}"');
    expect(src).not.toContain('<a data-nav-page');
    expect(src).toMatch(/<button type="button" class="btn-icon"[^>]*aria-label="Sign out"/);
  });
  it('_updateNavActive sets aria-current on the current page only', () => {
    const mk = (page: string) => {
      const attrs: Record<string, string> = {};
      const cls = new Set<string>();
      return {
        dataset: { navPage: page }, attrs, parentElement: null,
        classList: { toggle: (c: string, on: boolean) => (on ? cls.add(c) : cls.delete(c)), contains: (c: string) => cls.has(c) },
        setAttribute: (k: string, v: string) => { attrs[k] = v; },
        removeAttribute: (k: string) => { delete attrs[k]; },
      };
    };
    const els = [mk('home'), mk('prayer'), mk('home')];
    (globalThis as any).__navDoc = { querySelectorAll: () => els, getElementById: () => null };
    const fns = loadFns(['_updateNavActive'], "var S = { page: 'home' }; var moreItems = () => []; var _hdrBrandHtml = () => ''; var document = globalThis.__navDoc;");
    els[1]!.attrs['aria-current'] = 'page';
    fns._updateNavActive();
    expect(els[0]!.attrs['aria-current']).toBe('page');
    expect(els[2]!.attrs['aria-current']).toBe('page');
    expect(els[1]!.attrs['aria-current']).toBeUndefined();
  });
  it('the role line is plain text under the title', () => {
    expect(css).toMatch(/\.role-line\{[^}]*font-size:var\(--f-13\);font-weight:600;color:rgba\(255,255,255,\.72\)/);
    expect(css).not.toMatch(/\.role-line\{[^}]*(text-transform|background:rgba)/);
    expect(css).toMatch(/@media\(pointer:coarse\)\{[^@]*\.role-line::after\{[^}]*inset:/);
    expect(extractFn(html, 'roleBadge')).toContain('class="role-line"');
    expect(extractFn(html, '_initShell')).toMatch(/<h1>[^]*?<\/h1>\$\{roleBadge\(u\)\}/);
  });
  it('bottom bar at 600-1023: items max 120px, centred', () => {
    expect(css).toContain('@media(min-width:600px) and (max-width:1023.98px){.bot-nav{justify-content:center}.bot-nav>button{max-width:120px}}');
  });
  it('desk nav: 36 px on a fine pointer, 44 on coarse; hidden with the keyboard up on touch', () => {
    expect(css).toMatch(/@media\(pointer:fine\) and \(min-width:1024px\)\{\.desk-nav>button\{min-height:36px\}\}/);
    expect(css).toMatch(/@media\(pointer:coarse\) and \(min-width:1024px\)\{\.desk-nav>button\{min-height:44px\}html\.kb \.desk-nav\{display:none\}\}/);
    expect(css).not.toContain('.desk-nav{flex-wrap:nowrap;overflow-x:auto');
    expect(extractFn(html, '_updateNavActive')).not.toContain('scrollLeft');
  });
});

// L3 Y18 (FL-X2, FL-B1, BK-Q4): Back keeps your place; Forward closes a stale sheet.
describe('L3 back keeps the scroll', () => {
  function env(opts: { y?: number; stack?: any[]; sheet?: boolean; height?: number } = {}) {
    const calls: any = { scroll: [] as number[][], pushes: 0, renders: 0, closes: 0, dismiss: 0 };
    const rafs: Array<() => void> = [];
    const G: any = {
      S: { user: { id: 'u1' }, page: 'students' }, LINK: {}, NAV: { stack: opts.stack || [] }, calls, rafs,
      window: { scrollY: opts.y || 0, innerHeight: 800, requestAnimationFrame: (f: () => void) => rafs.push(f), scrollTo: (x: number, y: number) => calls.scroll.push([x, y]) },
      document: { querySelector: (q: string) => (q.startsWith('#modal-root .mo') && opts.sheet ? {} : null), documentElement: { scrollHeight: opts.height ?? 3000 } },
      history: { pushState: () => { calls.pushes++; }, back: () => {} },
    };
    (globalThis as any).__nv = G;
    const pre = 'var G = globalThis.__nv, S = G.S, LINK = G.LINK, NAV = G.NAV, window = G.window, document = G.document, history = G.history;'
      + ' var render = () => { G.calls.renders++; }, closeModal = () => { G.calls.closes++; }, _moDismiss = () => { G.calls.dismiss++; }, _setupDirty = () => false, _nyRaw = () => ({}), _lkGroup = () => null;';
    const f = loadFns(['_navSnap', '_navSame', '_navPop', '_navRestore', 'navPush'], pre);
    const flush = () => { while (rafs.length) rafs.shift()!(); };
    return { G, f, calls, flush };
  }
  it('a pushed snap carries y; same-ness ignores it', () => {
    const t = env({ y: 900 });
    t.f.navPush();
    const a = t.G.NAV.stack[0];
    expect(a.y).toBe(900);
    expect(t.f._navSame(a, { ...a, y: 0 })).toBe(true);
  });
  it('Back restores y after the paint, clamped to the page height', () => {
    const t = env({ stack: [{ p: 'students', g: 0, gid: null, i: 0, t: null, d: null, c: null, y: 900 }] });
    t.G.S.page = 'home';
    t.f._navPop({ state: { ysnav: 0 } });
    expect(t.calls.renders).toBe(1);
    t.f._navRestore();
    t.flush();
    expect(t.calls.scroll.at(-1)).toEqual([0, 900]);
    expect(t.G.NAV.restore).toBeNull();
    const u = env({ height: 1200, stack: [{ p: 'students', g: 0, gid: null, i: 0, t: null, d: null, c: null, y: 900 }] });
    u.G.S.page = 'home';
    u.f._navPop({ state: { ysnav: 0 } });
    u.f._navRestore(); u.flush();
    expect(u.calls.scroll.at(-1)).toEqual([0, 400]);
  });
  it('a restore meant for another page is dropped (Forward starts at 0)', () => {
    const t = env();
    t.G.S.page = 'home';
    t.G.NAV.restore = { p: 'students', y: 900, until: Date.now() + 3000 };
    t.f._navRestore(); t.flush();
    expect(t.calls.scroll).toEqual([]);
    expect(t.G.NAV.restore).toBeNull();
  });
  it('Forward with a sheet open only closes the sheet, through the typed guard (L3 fix N9)', () => {
    const t = env({ sheet: true, stack: [{ p: 'home' }, { p: 'students' }] });
    t.f._navPop({ state: { ysnav: 3 } });
    expect(t.calls.dismiss).toBe(1); expect(t.calls.closes).toBe(0);
    expect(t.calls.pushes).toBe(0);
    expect(t.calls.renders).toBe(0);
  });
  it('setApp calls _navRestore after painting', () => expect(extractFn(html, 'setApp')).toContain('_navRestore()'));
});
