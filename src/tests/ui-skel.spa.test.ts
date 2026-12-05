import { describe, it, expect } from 'vitest';
import { loadIndexHtml, loadFns } from './helpers/extract-fn';

// L3 Y16 (FL-Q1): a skeleton instead of a blank page; the top bar waits 150 ms.
const html = loadIndexHtml().replace(/\r\n/g, '\n');
const css = html.slice(0, html.indexOf('</style>'));

describe('L3 skeleton', () => {
  it('no cold page paints a blank shell outside the hub module', () => {
    const hub = html.indexOf('async function _hubLoad('), end = html.indexOf('function _ikSchedule(');
    const outside = html.slice(0, hub) + html.slice(end);
    expect(outside).not.toContain("setApp(shell(''))");
  });
  it('_skel(title) has the title once, 4 rows, and is busy; it escapes', () => {
    const { _skel } = loadFns(['_skel', 'esc']);
    const h = _skel('Students');
    expect(h.split('Students').length - 1).toBe(1);
    expect(h.split('skel-row').length - 1).toBe(4);
    expect(h).toContain('aria-busy="true"');
    expect(_skel('<b>')).toContain('&lt;b&gt;');
    expect(_skel()).not.toContain('<h1>');
  });
  it('the bar shows only after 150 ms', () => {
    const timers: Array<{ f: () => void; ms: number }> = [];
    const set = new Set<string>();
    const el: any = { style: {}, classList: { add: (c: string) => set.add(c), remove: (c: string) => set.delete(c) } };
    (globalThis as any).__np = { el, timers };
    const pre = 'var document = { getElementById: () => globalThis.__np.el }; var setTimeout = (f, ms) => { globalThis.__np.timers.push({ f, ms }); return globalThis.__np.timers.length; }; var clearTimeout = (i) => { const t = i && globalThis.__np.timers[i - 1]; if (t) t.ms = -1; }; var setInterval = () => 0; var clearInterval = () => {}; var _npCount = 0, _npTimer = null, _npVal = 0, _npFadeTimer = null, _npResetTimer = null, _npShowT = null;';
    const { _npStart, _npDone } = loadFns(['_npStart', '_npDone'], pre);
    _npStart();
    expect(set.has('on')).toBe(false);
    const t = timers.find((x) => x.ms === 150)!;
    expect(t).toBeTruthy();
    t.f();
    expect(set.has('on')).toBe(true);
    _npDone();
    // a fast request: done before 150 ms never shows the bar
    set.clear(); timers.length = 0;
    _npStart(); _npDone();
    expect(timers.some((x) => x.ms === 150)).toBe(false); // the 150 ms timer was cleared
    expect(set.has('on')).toBe(false);
  });
  it('CSS: 52 px rows that pulse by opacity only', () => {
    expect(css).toMatch(/\.skel-row\{[^}]*height:52px[^}]*animation:skel 1\.2s/);
    expect(css).toMatch(/@keyframes skel\{[^}]*opacity/);
    expect(css).not.toMatch(/@keyframes skel\{[^}]*background/);
  });
});
