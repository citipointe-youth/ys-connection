import { describe, it, expect } from 'vitest';
import { loadIndexHtml, loadFns, extractFn } from './helpers/extract-fn';

// L3 FL-X4 rule 5 / DS-Q23 / LT-Q6 / IP-B1: one toast, an optional action, above the keyboard.
const html = loadIndexHtml().replace(/\r\n/g, '\n');
const css = html.slice(0, html.indexOf('</style>'));

function env() {
  const timers: Array<{ f: () => void; ms: number }> = [];
  const set = new Set<string>();
  const el: any = { innerHTML: '', classList: { add: (c: string) => set.add(c), remove: (c: string) => set.delete(c), contains: (c: string) => set.has(c) } };
  const g = { now: 0, timers, el };
  (globalThis as any).__toast = {
    document: { getElementById: () => el },
    setTimeout: (f: () => void, ms: number) => { timers.push({ f, ms }); return timers.length; },
    clearTimeout: (id: number) => { if (timers[id - 1]) timers[id - 1]!.ms = -1; },
    Date: { now: () => g.now },
  };
  const pre = 'var T = globalThis.__toast; var document = T.document; var setTimeout = T.setTimeout; var clearTimeout = T.clearTimeout; var Date = T.Date; var icS = (k) => "<i data-ic=\\"" + k + "\\"></i>";';
  const fns = loadFns(['toast', 'toastErr', 'esc'], pre);
  return { g, el, set, fns, live: () => timers.filter((t) => t.ms >= 0) };
}

describe('L3 toast', () => {
  it('toast(msg) shows it with a 2500 ms timer; a number is the duration', () => {
    const t = env();
    t.fns.toast('Hi');
    expect(t.el.innerHTML).toContain('Hi');
    expect(t.set.has('show')).toBe(true);
    expect(t.live().at(-1)!.ms).toBe(2500);
    t.fns.toast('x', 4000);
    expect(t.live().at(-1)!.ms).toBe(4000);
  });
  it('bad tone escapes, has no timer, and a click hides it', () => {
    const t = env();
    t.fns.toastErr('<b>');
    expect(t.el.innerHTML).toContain('&lt;b&gt;');
    expect(t.el.innerHTML).toContain('data-ic="xmark"');
    expect(t.live()).toEqual([]);
    t.el.onclick({ target: {} });
    expect(t.set.has('show')).toBe(false);
  });
  it('an action renders a button and gets 5000 ms', () => {
    const t = env();
    t.fns.toast('Removed', { action: { label: 'Undo', onclick: 'f()' } });
    // Step 7 re-check FL-B5: a tap on the action (touch compat mousedown) does not take focus from the door search; Tab still reaches it.
    expect(t.el.innerHTML).toContain('<button type="button" class="toast-act" onmousedown="event.preventDefault()" onclick="f()">Undo</button>');
    expect(t.live().at(-1)!.ms).toBe(5000);
  });
  it('pauses on hover and resumes with the time left', () => {
    const t = env();
    t.fns.toast('Hi');
    t.g.now = 1000;
    t.el.onmouseenter();
    expect(t.live()).toEqual([]);
    t.el.onmouseleave();
    expect(t.live().at(-1)!.ms).toBe(1500);
  });
  it('_kbSync sets --kb and html.kb', () => {
    const props: Record<string, string> = {};
    const cls = new Set<string>();
    const de = { style: { setProperty: (k: string, v: string) => { props[k] = v; } }, classList: { toggle: (c: string, on: boolean) => (on ? cls.add(c) : cls.delete(c)) } };
    const win: any = { innerHeight: 800, visualViewport: { height: 450 } };
    (globalThis as any).__kb = { win, de };
    const { _kbSync } = loadFns(['_kbSync', '_kbOpen'], 'var window = globalThis.__kb.win; var document = { documentElement: globalThis.__kb.de };');
    _kbSync();
    expect(props['--kb']).toBe('350px');
    expect(cls.has('kb')).toBe(true);
    win.visualViewport.height = 800;
    _kbSync();
    expect(props['--kb']).toBe('0px');
    expect(cls.has('kb')).toBe(false);
  });
  it('CSS: above the bar and the keyboard, radius --r, 8 px rise over --t-toast, action takes taps', () => {
    expect(css).toMatch(/#toast\{[^}]*bottom:calc\(var\(--nav-h\) \+ 12px \+ var\(--safe-b\) \+ var\(--kb,0px\)\);[^}]*max-width:calc\(100vw - 32px\)/);
    expect(css).toMatch(/#toast\{[^}]*border-radius:var\(--r\)/);
    expect(css).toMatch(/#toast\{[^}]*translateY\(8px\)[^}]*transition:opacity var\(--t-toast\)/);
    expect(css).toContain('@media(min-width:1024px){#toast{bottom:calc(24px + var(--kb,0px));max-width:480px}}');
    expect(css).toMatch(/\.toast-act\{pointer-events:auto/);
  });
});

// L3 Y13 (FL-B10, FL-Q5, WD-X3): the door and undo use the one toast; toasts never repeat the screen.
describe('L3 one toast everywhere', () => {
  it('no second toast element or CSS is left', () => {
    expect(html).not.toContain('undo-toast');
    expect(html).not.toContain('lk-toast');
    expect(html).not.toContain('body:has(.lk-toast');
  });
  function lk() {
    const calls: any[] = [];
    const el: any = { classList: { s: new Set(['show']), remove(c: string) { this.s.delete(c); } }, innerHTML: '_lkToastUndo()' };
    (globalThis as any).__lk = {
      toast: (...a: any[]) => calls.push(a),
      LINK: { people: { s1: { people: [{ personId: 'p1', name: 'Sample Dummyton' }] } }, toast: null, toastT: null },
      document: { getElementById: () => el },
    };
    const fns = loadFns(['_lkTapToast', '_lkToastExpire', '_lkToastDraw', 'esc'], 'var G = globalThis.__lk; var toast = G.toast; var LINK = G.LINK; var document = G.document; var setTimeout = () => 1; var clearTimeout = () => {};');
    return { calls, el, LINK: (globalThis as any).__lk.LINK, fns };
  }
  it('a door tap is one toast with Undo; clearing it hides the toast', () => {
    const t = lk();
    t.fns._lkTapToast('s1', 'p1', 'checkIn', 'a1');
    expect(t.calls).toEqual([['Checked in Sample Dummyton', { action: { label: 'Undo', onclick: '_lkToastUndo()' } }]]);
    t.LINK.toast = null;
    t.fns._lkToastDraw();
    expect(t.el.classList.s.has('show')).toBe(false);
  });
  it('showUndoToast uses the one toast with an Undo wired to execUndo()', () => {
    const calls: any[] = [];
    (globalThis as any).__ut = (...a: any[]) => calls.push(a);
    const src = extractFn(html, 'showUndoToast') + '\n' + extractFn(html, 'execUndo');
    const f = new Function('toast', `const _undo = { pending: null }; ${src}; return { showUndoToast, execUndo };`)((globalThis as any).__ut);
    let undone = 0;
    f.showUndoToast('Removed', () => undone++);
    expect(calls).toEqual([['Removed', { action: { label: 'Undo', onclick: 'execUndo()' } }]]);
    f.execUndo(); f.execUndo();
    expect(undone).toBe(1);
  });
  it('FL-Q5: the page clears a showing toast', () => {
    expect(css).toMatch(/body\.toast-on \.pg\{padding-bottom:calc\([^}]*var\(--toast-h,0px\)\)\}/);
    const src = extractFn(html, 'toast');
    expect(src).toContain('--toast-h');
    expect(src).toContain("'toast-on'");
  });
  it('WD-X3: a New person result off the screen toasts two words at most; no "All saved" pill', () => {
    const src = extractFn(html, 'nySend');
    expect(src).not.toContain(".lines.join(' ')");
    expect(src).toMatch(/'Sent'/);
    expect(src).toMatch(/'Not sent'/);
    expect(extractFn(html, '_lkPill')).not.toContain('All saved');
    expect(html).not.toContain('LINK.flash');
  });
});

// Step 7 LT-Q6 (N1 carry-over): the door's Undo toast pauses on hover/focus like every toast; its own 5 s clear
// (LINK.toastT) waits too, so the Undo is still there when the pointer leaves.
describe('step 7 LT-Q6 door toast pauses on hover', () => {
  it('hovered past 5 s the door Undo stays; after leaving it runs out its remaining time', () => {
    const t = env();
    (globalThis as any).__toast.LINK = { people: { s1: { people: [{ personId: 'p1', name: 'Sample Dummyton' }] } }, toast: null, toastT: null };
    const pre = 'var T = globalThis.__toast; var document = T.document; var setTimeout = T.setTimeout; var clearTimeout = T.clearTimeout; var Date = T.Date; var LINK = T.LINK; var icS = () => "";';
    const f = loadFns(['toast', 'esc', '_lkTapToast', '_lkToastDraw', '_lkToastExpire'], pre);
    const LINK = (globalThis as any).__toast.LINK;
    const fire = (now: number) => { t.g.now = now; for (const x of t.live().filter((x) => x.ms >= 0)) { x.ms = -1; x.f(); } };
    f._lkTapToast('s1', 'p1', 'checkIn', 'a1');
    t.g.now = 3000; t.el.onmouseenter();
    fire(5000);
    expect(LINK.toast).not.toBeNull();
    expect(t.set.has('show')).toBe(true);
    t.g.now = 9000; t.el.onmouseleave();
    fire(10000); fire(11000);
    expect(LINK.toast).toBeNull();
    expect(t.set.has('show')).toBe(false);
  });
});
