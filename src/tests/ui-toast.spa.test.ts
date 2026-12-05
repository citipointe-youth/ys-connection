import { describe, it, expect } from 'vitest';
import { loadIndexHtml, loadFns } from './helpers/extract-fn';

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
    expect(t.el.innerHTML).toContain('<button type="button" class="toast-act" onclick="f()">Undo</button>');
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
