// L4 T1: the one shared L4 CSS block (rows, panes, hero, bell dot, grade picker).
import { describe, expect, it } from 'vitest';
import { loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml();
const block = (html.match(/\/\* L4 START \*\/[\s\S]*?\/\* L4 END \*\//) ?? [''])[0];

describe('L4 shared CSS', () => {
  it('has the block with every pinned grid', () => {
    expect(block).toContain('/* L4 START */');
    for (const g of ['minmax(0,1fr) 22px 44px 40px 40px', 'minmax(0,1fr) 40px 64px 64px 40px', 'minmax(0,1fr) 40px 64px 64px 64px 64px 40px',
      'minmax(0,1fr) 440px', 'minmax(0,1fr) 420px']) expect(block).toContain(g);
    expect(block).not.toContain('.hero-stats'); // D6: the hero has no stat grid (review-L4 #8 dead CSS)
    expect(block).toContain('@container (min-width:700px)');
    expect(block).toContain('container-type:inline-size');
  });
  it('only 600 / 1024 / 1366 breakpoints, tokens only (no hex)', () => {
    const widths = [...block.matchAll(/@media[^{]*?(?:min|max)-width:\s*([\d.]+)px/g)].map((m) => m[1]);
    expect(widths.length).toBeGreaterThan(0);
    for (const w of widths) expect(['600', '1024', '1366', '599.98', '1023.98', '1365.98']).toContain(w);
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
  it('flat navy hero, white Prev term header', () => {
    expect(block).toMatch(/\.hero\{[^}]*background:var\(--navy\)/);
    expect(block).not.toMatch(/\.hero\{[^}]*gradient/);
    expect(block).toMatch(/\.hero th\{[^}]*opacity:1/);
  });
});
