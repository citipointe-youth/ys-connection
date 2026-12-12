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
  it('below 600: full-width sheet with a handle and a floating close button (12 Dec)', () => {
    expect(css).toMatch(/\.mo-box\{[^}]*border-radius:20px 20px 0 0;width:100%;/);
    expect(css).toMatch(/\.mo-handle\{width:40px;height:4px;/);
    expect(css).toMatch(/\.mo-x\{display:flex;[^}]*width:36px;height:36px;[^}]*float:right;position:sticky/);
    expect(css).not.toMatch(/\.mo-x\{display:none\}/);
  });
  it('from 600: centred dialog, no handle (the close button is the same at every width)', () => {
    expect(at600).toContain('@media(min-width:600px){');
    expect(at600).toContain('.mo-box{width:min(520px,calc(100vw - 48px));max-height:min(85dvh,720px);border-radius:var(--r-lg)}');
    expect(at600).toContain('.mo-box.narrow{width:min(400px,calc(100vw - 48px))}');
    expect(at600).toContain('.mo-handle{display:none}');
    expect(at600).not.toContain('.mo-x{');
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

// L3 Y19 (FL-X1): the sheet opens at once with a skeleton; the data fills it in place.
describe('L3 sheet first, data second', () => {
  function env() {
    const log: string[] = [];
    let body = '';
    const mo = {};
    let open: any = mo;
    const G: any = {
      log,
      modal: (h: string, _c: any, _o: any) => { log.push('modal'); body = h.includes('mo-body') ? 'skel' : h; open = mo; },
      document: { querySelector: (q: string) => (q === '#modal-root .mo' ? open : q === '#modal-root .mo-body' ? { set innerHTML(v: string) { body = v; log.push('fill'); } } : null) },
      close: () => { open = null; },
      body: () => body,
    };
    (globalThis as any).__sl = G;
    const pre = 'var G = globalThis.__sl, modal = G.modal, document = G.document; var _skel = () => "<i>skel</i>"; var _here = () => ({ mo: document.querySelector("#modal-root .mo") }); var _stillSheet = (h) => !!h && !!h.mo && h.mo === document.querySelector("#modal-root .mo");';
    return { G, f: loadFns(['_sheetLoad', '_sheetFill', '_moFill', 'esc'], pre) };
  }
  it('opens before the load resolves, then fills', async () => {
    const t = env();
    let res!: (v: string) => void;
    const p = t.f._sheetLoad('<div class="mo-title">T</div>', () => new Promise<string>((r) => { res = r; }));
    expect(t.G.log).toEqual(['modal']);
    res('<p>Data</p>');
    await p;
    expect(t.G.log).toEqual(['modal', 'fill']);
    expect(t.G.body()).toBe('<p>Data</p>');
  });
  it('a failed load says so, with Try again', async () => {
    const t = env();
    await t.f._sheetLoad('<h2>T</h2>', () => Promise.reject(new Error('x')));
    expect(t.G.body()).toContain("Couldn't load. Try again.");
    expect(t.G.body()).toContain('>Try again</button>');
  });
  it('step 7 (G1-20): a 403 out-of-scope refusal shows its message, with no Try again', async () => {
    const t = env();
    await t.f._sheetLoad('<h2>T</h2>', () => Promise.reject(Object.assign(new Error('This is not in your group.'), { status: 403 })));
    expect(t.G.body()).toContain('This is not in your group.');
    expect(t.G.body()).not.toContain('Try again');
  });
  it('step 7 re-check (G1-20): a sheet with opts.gone shows that line for a 403 or a 404, with no Try again', async () => {
    for (const status of [403, 404]) {
      const t = env();
      await t.f._sheetLoad('<h2>T</h2>', () => Promise.reject(Object.assign(new Error('Not found'), { status })), { gone: 'Gone line' });
      expect(t.G.body()).toContain('Gone line');
      expect(t.G.body()).not.toContain('Try again');
    }
  });
  it('step 7 re-check: the student sheet passes the gone line', () => {
    expect(extractFn(html, 'showStudentDetail')).toContain("{ boxClass: two ? 'mo-two' : undefined, gone: \"This student isn't available to you.\" });");
  });
  it('a sheet closed meanwhile is not filled', async () => {
    const t = env();
    let res!: (v: string) => void;
    const p = t.f._sheetLoad('<h2>T</h2>', () => new Promise<string>((r) => { res = r; }));
    t.G.close();
    res('<p>Data</p>');
    await p;
    expect(t.G.log).toEqual(['modal']);
  });
  it('Edit Account and Who are you open through _sheetLoad', () => {
    expect(extractFn(html, 'showEditUser')).toContain("_sheetLoad('<div class=\"mo-title\">Edit Account</div>'");
    expect(extractFn(html, '_lkIamPick')).toContain("_sheetLoad('<div class=\"mo-title\">Who are you?</div>'");
  });
});

// L3 fix S2/N9: a sheet sliding out (.mo.out) counts as closed for Back; Forward closes through the typed guard.
describe('L3 fix: Back while a sheet closes', () => {
  function navKit(open: 'closing' | 'open') {
    const calls: string[] = [];
    (globalThis as any).__navDoc = { querySelector: (s: string) => (open === 'open' || !s.includes(':not(.out)') ? {} : null) };
    (globalThis as any).__navCalls = calls;
    const pre = `var document = globalThis.__navDoc; var calls = globalThis.__navCalls;
      var history = { pushState() { calls.push('push'); }, back() { calls.push('back'); } };
      var S = { user: {}, page: 'students' }; var NAV = { stack: [{ p: 'home' }] }; var LINK = {};
      var _moDismiss = () => calls.push('dismiss'); var closeModal = () => calls.push('close');
      var _nyRaw = () => ({}); var _setupDirty = () => false; var _lkGroup = () => null;
      var _navSnap = () => ({}); var _navSame = () => false; var render = () => calls.push('render');`;
    return { calls, f: loadFns(['_navPop'], pre) };
  }
  it('Back with a closing sheet goes back (no dismiss, no extra entry)', () => {
    const { calls, f } = navKit('closing');
    f._navPop({ state: { ysnav: 0 } });
    expect(calls).toEqual(['render']);
  });
  it('Back with an open sheet only dismisses it', () => {
    const { calls, f } = navKit('open');
    f._navPop({ state: { ysnav: 0 } });
    expect(calls).toEqual(['dismiss', 'push']);
  });
  it('Forward with an open sheet uses the typed guard', () => {
    const { calls, f } = navKit('open');
    f._navPop({ state: { ysnav: 5 } });
    expect(calls).toEqual(['dismiss']);
  });
  it('_here/_stillSheet ignore a closing sheet', () => {
    expect(extractFn(html, '_here')).toContain("#modal-root .mo:not(.out)");
    expect(extractFn(html, '_stillSheet')).toContain("#modal-root .mo:not(.out)");
  });
});

// L3 fix S3: the top strip only swipes when the sheet is at its top; capture waits for a real drag (taps stay taps).
describe('L3 fix: swipe does not eat taps', () => {
  function swipeKit(scrollTop: number) {
    const h: Record<string, (e: any) => void> = {}, cap: number[] = [];
    const box: any = { scrollTop, style: {}, getBoundingClientRect: () => ({ top: 100 }), setPointerCapture: (id: number) => cap.push(id),
      addEventListener: (k: string, f: any) => { h[k] = f; }, removeEventListener: () => {} };
    const target = { closest: (s: string) => (s.includes('mo-box') ? box : null) };
    const f = loadFns(['_moSwipe'], 'var innerWidth = 400; var _moDismiss = () => {};');
    return { h, cap, f, down: () => f._moSwipe({ target, clientY: 110, pointerType: 'touch', pointerId: 7 }) };
  }
  it('a tap in the top strip is not captured', () => {
    const t = swipeKit(0); t.down();
    expect(t.cap).toEqual([]);
    t.h.pointermove!({ clientY: 113, pointerId: 7 });
    expect(t.cap).toEqual([]);
    t.h.pointermove!({ clientY: 125, pointerId: 7 });
    expect(t.cap).toEqual([7]);
  });
  it('a scrolled sheet: the top strip is content, no swipe', () => {
    const t = swipeKit(40); t.down();
    expect(t.h.pointermove).toBeUndefined();
  });
});

// L3 fix S1: from 600 every block after the title starts below the close disc (no overlap with a full-width button).
describe('L3 fix: close button does not cover the first block', () => {
  it('blocks after the title clear the float; sticky top matches the -8px margin (every width, 12 Dec)', () => {
    expect(css).toContain('.mo-handle ~ :not(.mo-title){clear:right}');
    expect(css).toContain('margin:-8px -8px 0 8px;float:right;position:sticky;top:-8px');
  });
});

