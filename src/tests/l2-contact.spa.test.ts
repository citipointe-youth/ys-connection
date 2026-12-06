// L2-SPA: contact line, contact dot, DNC routing, No consent mark (Tasks 1, 2, 3, 5, 6).
import { describe, expect, it } from 'vitest';
import { loadIndexHtml } from './helpers/extract-fn';

const STYLE = loadIndexHtml().match(/<style>([\s\S]*?)<\/style>/)![1];

describe('L2-SPA T1 shared CSS', () => {
  it('style block defines ct-line, ct-dot and its four tones, pe-row', () => {
    for (const c of ['ct-line', 'ct-dot', 'ct-ok', 'ct-wait', 'ct-none', 'ct-dnc', 'pe-row']) {
      expect(STYLE, c).toMatch(new RegExp(`\\.${c}\\b[^{]*\\{`));
    }
    expect(STYLE).toMatch(/\.pe-row\{[^}]*min-height:44px/);
  });
});
