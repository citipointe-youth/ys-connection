import { describe, it, expect } from 'vitest';
import { loadIndexHtml } from './helpers/extract-fn';

// L3 calm chrome: flat navy, no glows, lifts or stripes (DS-Q1/Q2/Q3/Q9, DS-?2).
const html = loadIndexHtml().replace(/\r\n/g, '\n');
const style = html.slice(0, html.indexOf('</style>'));
const rule = (sel: string) => {
  const i = style.indexOf('\n' + sel + '{');
  return i < 0 ? '' : style.slice(i + 1, style.indexOf('}', i) + 1);
};

describe('L3 calm chrome', () => {
  it('no decorative gradients (masks, the iridescent layer and the matrix scroll cue excepted)', () => {
    const lines = style.split('\n').filter((l) => l.includes('linear-gradient(') && !/mask-image/.test(l) && !/body::before/.test(l) && !/\.ic-mx::after/.test(l)); // the ID Checks matrix scroll cue is functional, not decorative
    expect(lines).toEqual([]);
  });
  it('no accent glows', () => {
    for (const g of ['rgba(26,26,242,.55)', 'rgba(26,26,242,.4)', 'rgba(26,26,242,.32)']) expect(style).not.toContain(g);
  });
  it('no hover lifts', () => expect(style).not.toContain('translateY(-1px)'));
  it('no 4 px stripes', () => {
    expect(style).not.toContain('border-left:4px');
    expect(style).not.toContain('border-top:4px');
  });
  it('.hdr is flat navy with no glow shadow', () => {
    expect(rule('.hdr')).toContain('background:var(--navy)');
    expect(rule('.hdr')).not.toContain('box-shadow:0 2px 12px');
  });
  it('the quad card says its quad with a dot on its title', () => {
    expect(style).toMatch(/\.qcard-title::before\{[^}]*width:8px;height:8px/);
  });
});

// L3 Y17 (DS-X4, open point 5 A): a subtle iridescent layer that stands still on old phones and under reduced motion.
describe('L3 iridescent background', () => {
  it('_stillBg', async () => {
    const { loadFns } = await import('./helpers/extract-fn');
    const { _stillBg } = loadFns(['_stillBg']);
    expect(_stillBg({ deviceMemory: 2 }, false)).toBe(true);
    expect(_stillBg({ hardwareConcurrency: 2 }, false)).toBe(true);
    expect(_stillBg({ hardwareConcurrency: 8, deviceMemory: 8 }, false)).toBe(false);
    expect(_stillBg({}, true)).toBe(true);
    expect(_stillBg({}, false)).toBe(false);
  });
  it('CSS: a fixed layer behind the page, transform-only drift, still when html.still', () => {
    expect(style).toMatch(/body::before\{content:"";position:fixed;inset:-30%;z-index:-1;pointer-events:none;background:radial-gradient\(/);
    expect(style).toContain('animation:iri 60s ease-in-out infinite alternate');
    expect(style).toContain('@keyframes iri{to{transform:translate3d(5%,-4%,0) rotate(6deg)}}');
    expect(style).toContain('html.still body::before{animation:none}');
    expect(rule('body')).toContain('background:var(--page)');
  });
  it('boot marks html.still', () => {
    expect(html).toMatch(/_stillBg\(navigator, [^)]*prefers-reduced-motion: reduce[^)]*\)[^;]*\) document\.documentElement\.classList\.add\('still'\)/);
  });
});
