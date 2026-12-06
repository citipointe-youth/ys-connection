import { describe, it, expect } from 'vitest';
import { loadIndexHtml } from './helpers/extract-fn';

// L3 inline styles on tokens: no 7.5px, no caps, no stripes, sizes on the scale (DS-X1/B9/Q7/Q3, DS-?6).
const html = loadIndexHtml().replace(/\r\n/g, '\n');
const script = html.slice(html.indexOf('</style>'));
// Kept literals, each with its reason.
const ALLOW: RegExp[] = [
  /^#fff(fff)?$/i, // white text or icon on a solid fill
];
// Separate documents and lanes that own their colours: the CA slide deck / export CSS strings, the hero (L4 DS-Q8), the branding preview (L6).
const OWNED = [/linear-gradient\(150deg,var\(--navy\)/, /brandPreview|_brPrev/];
const styles = [...script.matchAll(/style="([^"]*)"/g)].map((m) => m[1]!).filter((s) => !OWNED.some((r) => r.test(s)));

describe('L3 inline styles', () => {
  it('no 7.5px font', () => expect(html).not.toContain('7.5px'));
  it('inline styles use tokens (hex only from ALLOW)', () => {
    const bad = styles.flatMap((s) => s.match(/#[0-9a-f]{3,6}\b/gi) ?? []).filter((h) => !ALLOW.some((r) => r.test(h)));
    expect(bad).toEqual([]);
  });
  // The CA export deck CSS string is a separate document (OWNED); only style attributes count.
  it('no uppercase inline', () => expect(styles.filter((s) => /text-transform:uppercase/.test(s))).toEqual([]));
  // Step 7 DS-Q3: no side stripe of any width, in CSS or inline. Kept: the selected student row's 3 px inset (a selection
  // mark, the orchestrator's call) and the CA export deck's .obj (a separate document).
  it('no side stripes of any width', () => {
    const KEEP = [/^\.srow\[aria-current="true"\]/, /\.obj\{border-left/];
    const hits = html.split('\n').filter((l) => /border-left:\d+px solid|inset \d+px 0 0/.test(l) && !KEEP.some((r) => r.test(l.trim())));
    expect(hits).toEqual([]);
  });
  it('font sizes on the scale', () => {
    const off = [...script.matchAll(/<(\w+)[^<>]*?style="([^"]*)"/g)].flatMap((m) => {
      const input = /^(input|textarea|select)$/i.test(m[1]!);
      return (m[2]!.match(/font-size:[^;"]*/g) ?? []).filter((f) => !/font-size:var\(--f-(12|13|15|17|22|28)\)/.test(f) && !(input && f === 'font-size:16px') && !/\$\{/.test(f));
    });
    expect(off).toEqual([]);
  });
  // Y6 (DS-Q18/Q17): tile numbers --ink, captions --ink-2, no opacity dimming; fill or border, not both.
  it('tile text is full colour', () => {
    const dim = [...script.matchAll(/style="([^"]*)"/g)].map((m) => m[1]!).filter((st) => /opacity:.(6|62|8|82|85)(;|$)/.test(st) && !st.startsWith('font-size:var(--f-12);opacity:.85;overflow:hidden')); // the branding preview (L6) keeps its own look
    expect(dim).toEqual([]);
    expect(html).not.toMatch(/.tstat-p{[^}]*opacity/);
  });
  it('fill or border, not both', () => expect(styles.filter((st) => /background:var(--surface-2)/.test(st) && /(^|;)border:/.test(st))).toEqual([]));
});
