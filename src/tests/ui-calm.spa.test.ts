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
  it('no decorative gradients (masks and the iridescent layer excepted)', () => {
    const lines = style.split('\n').filter((l) => l.includes('linear-gradient(') && !/mask-image/.test(l) && !/body::before/.test(l));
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
