import { describe, it, expect, vi, afterEach } from 'vitest';
import { loadIndexHtml, loadFns, extractFn } from './helpers/extract-fn';

// L3 Y14 (DS-X3, DS-Q19, DS-Q20, FL-Q2, FL-B3, VA-R2): press, busy, saved, error.
const html = loadIndexHtml().replace(/\r\n/g, '\n');
const css = html.slice(0, html.indexOf('</style>'));

function button() {
  const attrs: Record<string, string> = {};
  const b: any = {
    innerHTML: 'Save', nextElementSibling: null,
    setAttribute: (k: string, v: string) => { attrs[k] = v; },
    removeAttribute: (k: string) => { delete attrs[k]; },
    insertAdjacentElement: (_w: string, el: any) => { el.remove = () => { b.nextElementSibling = null; }; b.nextElementSibling = el; },
  };
  return { b, attrs };
}
function load() {
  (globalThis as any).__busyDoc = {
    createElement: () => {
      const a: Record<string, string> = {};
      return { className: '', textContent: '', setAttribute: (k: string, v: string) => { a[k] = v; }, attrs: a, classList: { contains(this: any, c: string) { return false; } } };
    },
  };
  const pre = 'var document = globalThis.__busyDoc; var icS = (k) => "<i data-ic=\\"" + k + "\\"></i>";';
  return loadFns(['busy', 'esc'], pre);
}
const after = (ms: number, v?: any, fail = false) => new Promise((res, rej) => setTimeout(() => (fail ? rej(v) : res(v)), ms));

afterEach(() => { vi.useRealTimers(); });

describe('L3 busy()', () => {
  it('fast save: no spinner; Saving… then Saved then the original', async () => {
    vi.useFakeTimers();
    const { b, attrs } = button();
    const p = load().busy(b, after(120, 1));
    expect(attrs['aria-busy']).toBe('true');
    expect(b.innerHTML).toContain('Saving…');
    await vi.advanceTimersByTimeAsync(120);
    expect(b.innerHTML).not.toContain('spin');
    expect(b.innerHTML).toContain('Saved');
    expect(await p).toBe(1);
    await vi.advanceTimersByTimeAsync(1199);
    expect(b.innerHTML).toContain('Saved');
    await vi.advanceTimersByTimeAsync(1);
    expect(b.innerHTML).toBe('Save');
    expect(attrs['aria-busy']).toBeUndefined();
  });
  it('slow save: spinner after 300, held 400', async () => {
    vi.useFakeTimers();
    const { b } = button();
    load().busy(b, () => after(350));
    await vi.advanceTimersByTimeAsync(299);
    expect(b.innerHTML).not.toContain('spin');
    await vi.advanceTimersByTimeAsync(1);
    expect(b.innerHTML).toContain('class="spin"');
    await vi.advanceTimersByTimeAsync(399);
    expect(b.innerHTML).toContain('class="spin"');
    await vi.advanceTimersByTimeAsync(1);
    expect(b.innerHTML).toContain('Saved');
  });
  it('failure: the original back, one escaped error after the button; a second replaces it', async () => {
    vi.useFakeTimers();
    const { b, attrs } = button();
    const f = load();
    const p = f.busy(b, after(50, new Error('No <b>signal</b>'), true));
    const caught = p.catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(50);
    expect(await caught).toBe('No <b>signal</b>');
    expect(b.innerHTML).toBe('Save');
    expect(attrs['aria-busy']).toBeUndefined();
    expect(b.nextElementSibling.className).toBe('btn-err');
    expect(b.nextElementSibling.attrs.role).toBe('alert');
    expect(b.nextElementSibling.textContent).toBe('No <b>signal</b>'); // textContent: never markup
    const first = b.nextElementSibling;
    first.classList.contains = (c: string) => c === 'btn-err';
    const q = f.busy(b, after(10, new Error('Again'), true)).catch(() => {});
    expect(b.nextElementSibling).toBeNull(); // removed on the next press
    await vi.advanceTimersByTimeAsync(10); await q;
    expect(b.nextElementSibling.textContent).toBe('Again');
  });
  it('_once on a button uses busy and keeps today\'s string keys', () => {
    const src = extractFn(html, '_once');
    expect(src).toContain('busy(btn');
    expect(src).not.toContain("'Saving...'");
  });
  it('Sign in: the button goes to _once with Signing in…; doLogin clears #lerr before the request', () => {
    expect(html).toMatch(/_once\(e\.submitter \|\| document\.querySelector\('#lform \[type=submit\]'\), doLogin, \{ label: 'Signing in…' \}\)/);
    const src = extractFn(html, 'doLogin');
    expect(src.indexOf("errEl.innerHTML = ''")).toBeGreaterThan(-1);
    expect(src.indexOf("errEl.innerHTML = ''")).toBeLessThan(src.indexOf("API.post('/auth/login'"));
  });
  it('CSS: press scale, no tap flash, busy keeps full opacity', () => {
    expect(css).toContain('html{-webkit-tap-highlight-color:transparent}');
    expect(css).toMatch(/\.btn:active,\.li:active,\.fc:active,\.tbbtn:active\{transform:scale\(\.97\);transition:transform var\(--t-press\)/);
    expect(css).toMatch(/\[aria-busy=true\]\{[^}]*opacity:1;[^}]*cursor:progress/);
    expect(css).toMatch(/\.btn-err\{[^}]*var\(--f-13\)[^}]*var\(--bad\)/);
    expect(css).toMatch(/\.btn\{[^}]*transition:transform var\(--t-release\)/);
  });
});

