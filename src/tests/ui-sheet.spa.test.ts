import { describe, it, expect } from 'vitest';
import { loadIndexHtml, loadFns } from './helpers/extract-fn';

// L3 Y-?7 / IP-B3 / LT-Q1: a sheet below 600, a dialog with a close button from 600.
const html = loadIndexHtml().replace(/\r\n/g, '\n');
const css = html.slice(0, html.indexOf('</style>'));
const at600 = css.slice(css.indexOf('/* L3 dialog from 600 */'), css.indexOf('/* L3 dialog end */'));

function stubRoot() {
  const root: any = { innerHTML: '', _opener: null };
  const box: any = { setAttribute() {}, focus() {}, querySelector: () => null };
  root.querySelector = (s: string) => (s === '#mo-overlay' ? { addEventListener() {} } : box);
  (globalThis as any).__moDoc = { getElementById: (id: string) => (id === 'modal-root' ? root : null), activeElement: null, body: {} };
  return root;
}
const PRE = 'var document = globalThis.__moDoc; var _moFitViewport = () => {}; var LINK = null; var icN = (k) => "<svg data-ic=\\"" + k + "\\"></svg>";';

describe('L3 sheet and dialog', () => {
  it('below 600: full-width sheet with a handle, no close button', () => {
    expect(css).toMatch(/\.mo-box\{[^}]*border-radius:20px 20px 0 0;width:100%;/);
    expect(css).toMatch(/\.mo-handle\{width:40px;height:4px;/);
    expect(css).toMatch(/\.mo-x\{display:none\}/);
  });
  it('from 600: centred dialog, close button 44x44 top right, no handle', () => {
    expect(at600).toContain('@media(min-width:600px){');
    expect(at600).toContain('.mo-box{width:min(520px,calc(100vw - 48px));max-height:min(85dvh,720px);border-radius:var(--r-lg)}');
    expect(at600).toContain('.mo-box.narrow{width:min(400px,calc(100vw - 48px))}');
    expect(at600).toContain('.mo-handle{display:none}');
    expect(at600).toMatch(/\.mo-x\{display:flex;[^}]*width:44px;height:44px;[^}]*float:right/);
  });
  it('modal() puts the close button first, and narrow when asked', () => {
    const root = stubRoot();
    const { modal } = loadFns(['modal'], PRE);
    modal('<p>Hi</p>', null, { narrow: true });
    expect(root.innerHTML).toMatch(/role="dialog"[^>]*><button type="button" class="mo-x" aria-label="Close" onclick="_moDismiss\(\)">/);
    expect(root.innerHTML).toMatch(/class="mo-box [^"]*narrow/);
    stubRoot();
    const r2 = (globalThis as any).__moDoc.getElementById('modal-root');
    loadFns(['modal'], PRE).modal('<p>Hi</p>');
    expect(r2.innerHTML).not.toContain('narrow');
  });
});
