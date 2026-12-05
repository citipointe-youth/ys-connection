import { describe, it, expect } from 'vitest';
import { loadIndexHtml, loadFns } from './helpers/extract-fn';

// L3 Y23 (LT-B4, LT-Q10): phone numbers are Tab-reachable buttons; Ctrl/Cmd+Enter in a note saves.
const html = loadIndexHtml().replace(/\r\n/g, '\n');
const css = html.slice(0, html.indexOf('</style>'));

describe('L3 phone number button', () => {
  const { phoneLink } = loadFns(['phoneLink', 'esc', 'fmtPhone']);
  it('is a button and keeps the call', () => {
    const h = phoneLink('0412345678', 'Sam', false);
    expect(h.startsWith('<button type="button"')).toBe(true);
    expect(h).toContain('class="ph-num"');
    expect(h).toContain("callPhone('0412345678','Sam',false)");
  });
  it('escapes a quote in the name as before', () => {
    expect(phoneLink('0412345678', 'a"x')).toContain("callPhone('0412345678','a&quot;x',false)");
  });
  it('CSS: looks like the old link, 44 px on touch', () => {
    expect(css).toMatch(/\.ph-num\{[^}]*color:var\(--accent-press\)[^}]*font-weight:700/);
    expect(css).toMatch(/pointer:coarse\)\{[^}]*\.ph-num\{[^}]*min-height:44px/);
  });
});

describe('L3 Ctrl/Cmd+Enter saves a note', () => {
  const { _ceSave } = loadFns(['_ceSave']);
  function ev(o: any, btn: any) {
    const box = { querySelector: (s: string) => (s === '[data-ce]' ? btn : null) };
    return { key: 'Enter', ctrlKey: false, metaKey: false, preventDefault() {}, target: { tagName: 'TEXTAREA', closest: () => box }, ...o };
  }
  const button = () => { const b: any = { n: 0, disabled: false, getAttribute: () => null, click() { b.n++; } }; return b; };
  it('Ctrl+Enter clicks the box button once; Cmd+Enter too', () => {
    const b = button();
    _ceSave(ev({ ctrlKey: true }, b)); expect(b.n).toBe(1);
    _ceSave(ev({ metaKey: true }, b)); expect(b.n).toBe(2);
  });
  it('Enter alone, no button, a disabled or busy button: nothing', () => {
    const b = button();
    _ceSave(ev({}, b)); expect(b.n).toBe(0);
    expect(() => _ceSave(ev({ ctrlKey: true }, null))).not.toThrow();
    b.disabled = true; _ceSave(ev({ ctrlKey: true }, b)); expect(b.n).toBe(0);
    b.disabled = false; b.getAttribute = (k: string) => (k === 'aria-busy' ? 'true' : null);
    _ceSave(ev({ ctrlKey: true }, b)); expect(b.n).toBe(0);
  });
  it('L3 fix N8: Ctrl+Enter mid IME composition does nothing', () => {
    const b = button();
    _ceSave(ev({ ctrlKey: true, isComposing: true }, b)); expect(b.n).toBe(0);
  });
  it('the listener is wired and three save buttons carry data-ce', () => {
    expect(html).toContain("document.addEventListener('keydown', _ceSave)");
    expect(html.match(/ data-ce[ >]/g)!.length).toBeGreaterThanOrEqual(3);
    // the report form and the note page are boxes, so the Notes .card inside does not hide the Send button
    expect(html).toContain('<div class="lk-rf" data-ce-box>');
    expect(html).toContain("shell('<div data-ce-box>' + _icEditHtml(");
  });
});
