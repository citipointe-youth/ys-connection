import { describe, it, expect } from 'vitest';
import { loadIndexHtml, loadFns, extractFn } from './helpers/extract-fn';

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

// L3 Y11 (DS-Q22, FL-X4 rules 3-4, FL-B7, FL-B8, FL-?2): sheets slide in and out, replaced sheets do not, swipe down closes.
describe('L3 sheet motion', () => {
  function env(reduced: boolean) {
    const timers: Array<() => void> = [];
    const cls = (init: string[]) => { const set = new Set(init); return { add: (c: string) => set.add(c), remove: (c: string) => set.delete(c), contains: (c: string) => set.has(c), set }; };
    const mo: any = { classList: cls(['mo', 'in']) };
    const box: any = { classList: cls(['mo-box', 'in']), scrollTop: 140, setAttribute() {}, focus() {}, querySelector: () => null };
    let inner = '<div class="mo">sheet</div>';
    const root: any = { _opener: null, _onClose: null };
    Object.defineProperty(root, 'innerHTML', { get: () => inner, set: (v: string) => { inner = v; box.scrollTop = 0; } }); // a rewrite resets the scroll, as in a browser
    root.querySelector = (q: string) => (q === '#mo-overlay' ? Object.assign(mo, { addEventListener() {} }) : q === '.mo-box' ? box : null);
    (globalThis as any).__mo2 = {
      document: { getElementById: (id: string) => (id === 'modal-root' ? root : null), activeElement: null, body: {} },
      matchMedia: () => ({ matches: reduced }),
      setTimeout: (f: () => void) => { timers.push(f); return timers.length; },
    };
    const pre = 'var document = globalThis.__mo2.document; var matchMedia = globalThis.__mo2.matchMedia; var setTimeout = globalThis.__mo2.setTimeout; var clearTimeout = () => {}; var window = { matchMedia }; var _moFitViewport = () => {}; var LINK = null; var icN = () => "";';
    const fns = loadFns(['modal', 'closeModal'], pre);
    return { fns, root, mo, box, timers };
  }
  it('close slides out, then clears; no #app pointer-events lock', () => {
    const t = env(false);
    t.fns.closeModal();
    expect(t.mo.classList.contains('out')).toBe(true);
    expect(t.root.innerHTML).not.toBe('');
    t.timers.forEach((f) => f());
    expect(t.root.innerHTML).toBe('');
    expect(html).not.toContain("pointerEvents = 'none'");
  });
  it('reduced motion clears at once', () => {
    const t = env(true);
    t.fns.closeModal();
    expect(t.root.innerHTML).toBe('');
  });
  it('a replaced sheet does not rise, and keeps its scroll when asked', () => {
    const t = env(false);
    t.fns.modal('<p>Two</p>', null, { keepScroll: true });
    expect(t.root.innerHTML).not.toMatch(/class="mo-box [^"]*\bin\b/);
    expect(t.box.scrollTop).toBe(140);
  });
  it('a fresh sheet rises', () => {
    const t = env(false);
    t.root.innerHTML = '';
    t.fns.modal('<p>One</p>');
    expect(t.root.innerHTML).toMatch(/class="mo-box [^"]*\bin\b/);
  });
  it('swipe down uses the typed guard (_moDismiss), on the handle area only', () => {
    const src = extractFn(html, '_moSwipe');
    expect(src).toContain('_moDismiss()');
    expect(src).not.toContain('closeModal(');
    expect(src).toMatch(/> 80|0\.5|\.5/);
    expect(css).toMatch(/\.mo-handle\{[^}]*touch-action:none/);
  });
  it('CSS: sheet-in keyframes, overlay fade, no rise', () => {
    expect(css).toContain('@keyframes sheet-in{from{transform:translateY(100%)}}');
    expect(css).toContain('animation:sheet-in var(--t-sheet-in) var(--ease-out)');
    expect(css).toMatch(/\.mo\.in\{animation:mo-fade var\(--t-fade\)/);
    expect(css).not.toContain('animation:rise');
    expect(css).toMatch(/\.mo\.out \.mo-box\{transform:translateY\(100%\);transition:transform var\(--t-sheet-out\) var\(--ease-in\)\}/);
  });
});
