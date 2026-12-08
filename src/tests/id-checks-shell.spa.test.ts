// Leaders Discipleship shell (T0.2 css + reserved blocks, T0.3 tabs/group bar/chips).
import { describe, it, expect } from 'vitest';
import { loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();

describe('reserved blocks and shared css (T0.2)', () => {
  it('markers appear in order', () => {
    const order = ['/*IC-LIST*/', '/*IC-EDIT*/', '/*IC-GRID*/', '/*IC-EXPORT*/', '/*IC-GIFTS*/', '/*IC-GIFTS-END*/', '/*IC-LG*/', '/*IC-LG-END*/', 'END ID CHECKS'];
    const at = order.map((m) => HTML.indexOf(m));
    expect(at.every((i) => i >= 0), at.join()).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  it('slots keep three untouched lines between adjacent markers', () => {
    const lines = HTML.split('\n');
    const row = (m: string) => lines.findIndex((l) => l.startsWith(m));
    expect(row('/*IC-GIFTS*/') - row('/*IC-EXPORT*/')).toBeGreaterThanOrEqual(4);
    expect(row('/*IC-LG*/') - row('/*IC-GIFTS-END*/')).toBeGreaterThanOrEqual(4);
    expect(row('/* IC-LG CSS */') - row('/* IC-GIFTS CSS */')).toBeGreaterThanOrEqual(4);
  });
  it('tokens and classes exist; no ic- rule in a dark-mode query', () => {
    for (const s of ['--ic-love', '--ic-word', '--ic-power', '--ic-other', '.ic-mx', '.ic-lg-visit', '.ic-lg-g', '.ic-chip.me', '.ic-gp', '.ic-bar']) {
      expect(HTML, s).toContain(s);
    }
    const css = HTML.slice(HTML.indexOf('<style>'), HTML.indexOf('</style>'));
    expect(css).not.toContain('prefers-color-scheme');
  });
});
