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
