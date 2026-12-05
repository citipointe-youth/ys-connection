import { describe, it, expect } from 'vitest';
import { loadIndexHtml } from './helpers/extract-fn';

// L3 visible edges, one focus ring, sentence case (DS-Q16/Q17/B5/B7/Q7, LT-Q9, DS-?6).
const html = loadIndexHtml().replace(/\r\n/g, '\n');
const style = html.slice(0, html.indexOf('</style>'));
const rule = (sel: string) => {
  const i = style.indexOf('\n' + sel + '{');
  return i < 0 ? '' : style.slice(i + 1, style.indexOf('}', i) + 1);
};

describe('L3 edges and focus', () => {
  it('cards and rows: --line-2 edge + --sh-1', () => {
    for (const sel of ['.card', '.li']) {
      expect(rule(sel)).toContain('border:1px solid var(--line-2)');
      expect(rule(sel)).toContain('box-shadow:var(--sh-1)');
    }
  });
  it('inputs: --field edge, focus = accent + ring', () => {
    expect(rule('.fi,.fs,.ft')).toContain('border:1px solid var(--field)');
    expect(rule('.fi:focus,.fs:focus,.ft:focus')).toContain('border-color:var(--accent);box-shadow:var(--ring)');
    expect(html).not.toContain('rgba(37,99,235,');
  });
  it('one keyboard focus ring', () => {
    const m = style.match(/\n([^\n{]*):focus-visible\{outline:2px solid var\(--accent\);outline-offset:1px\}/);
    expect(m).toBeTruthy();
    for (const s of ['.fi', '.fs', '.ft', '.lk-big', 'button', '.desk-nav>*']) expect(m![0]).toContain(s + ':focus-visible');
  });
  it('sentence case: no uppercase in the style block', () => {
    expect(style.match(/text-transform:uppercase/g) ?? []).toEqual([]);
  });
  it('tiles in cards fill, no border', () => {
    expect(style).toMatch(/\n\.card \.stat,\.card \.tstat-cell,\.card \.li\{background:var\(--surface-2\);border:0;box-shadow:none\}/);
  });
});
