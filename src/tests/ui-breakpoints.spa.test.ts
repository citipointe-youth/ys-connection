import { describe, it, expect } from 'vitest';
import { loadIndexHtml } from './helpers/extract-fn';

// L3 Y table: breakpoints 600 / 1024 / 1366 only (Y-?1, IP-B2).
const html = loadIndexHtml().replace(/\r\n/g, '\n');
const css = html.slice(0, html.indexOf('</style>'));
const OK = new Set(['600px', '1024px', '1366px', '599.98px', '1023.98px', '1365.98px']);

describe('L3 breakpoints', () => {
  it('every @media width is 600 / 1024 / 1366', () => {
    const bad = [...css.matchAll(/@media[^{]*/g)].flatMap((m) => [...m[0].matchAll(/(?:min|max)-width:\s*([\d.]+px)/g)].map((x) => x[1]!)).filter((v) => !OK.has(v));
    expect(bad).toEqual([]);
  });
  it('desk nav from 1024, bottom bar below it', () => {
    expect(css).toContain('@media(min-width:1024px){.desk-nav{display:flex');
    expect(css).toContain('@media(min-width:1024px){.bot-nav{display:none}}');
    expect(css).toContain('@media(min-width:1024px){.mob{display:none}.desk{display:block}}');
  });
  it('.mo is a centred dialog from 600', () => expect(css).toContain('@media(min-width:600px){.mo{align-items:center'));
  it('landscape phone rule is max-height 500 and below 1024', () => expect(css).toContain('@media(max-height:500px) and (max-width:1023.98px){'));
  it('.pg widths and gutters', () => {
    expect(css).toMatch(/@media\(min-width:600px\)\{\.pg\{padding-inline:24px;max-width:720px\}\}/);
    expect(css).toMatch(/@media\(min-width:1024px\)\{\.pg\{padding:20px 24px;max-width:1000px\}\}/);
    expect(css).toMatch(/@media\(min-width:1366px\)\{\.pg\{padding-inline:32px\}\}/);
  });
  it('content widths for forms and lists', () => {
    expect(css).toContain('.w-form{max-width:680px;margin-inline:auto}');
    expect(css).toContain('.w-list{max-width:720px;margin-inline:auto}');
  });
  it('root font 16 / 17 from 1024 / 18 from 1366 (open point 2 A)', () => {
    expect(css).toContain('@media(min-width:1024px){html{font-size:17px}}');
    expect(css).toContain('@media(min-width:1366px){html{font-size:18px}}');
  });
  // Y9 (IP-B4): hover only where it exists; 44 on touch, 32 on a fine pointer (.btn keeps 44).
  it('every :hover rule sits inside @media(hover:hover)', () => {
    const body = css.slice(css.indexOf('<style>') + 7).replace(/\/\*[\s\S]*?\*\//g, '');
    const stack: string[] = [];
    const bad: string[] = [];
    let buf = '';
    for (const ch of body) {
      if (ch === '{') {
        const sel = buf.trim();
        if (/:hover/.test(sel) && !sel.startsWith('@') && !stack.some((a) => a.startsWith('@media(hover:hover)'))) bad.push(sel);
        stack.push(sel); buf = '';
      } else if (ch === '}') { stack.pop(); buf = ''; }
      else if (ch === ';') buf = '';
      else buf += ch;
    }
    expect(bad).toEqual([]);
  });
  it('fine pointer: chips and icon buttons 32; touch: no 44 px min-height (step-6, compact UI ruling 6 Dec)', () => {
    expect(css).toContain('@media(pointer:fine){.fc,.tbbtn,.btn-icon{min-height:32px;min-width:32px}}');
    const at = css.indexOf('@media(pointer:coarse){\n');
    const coarse = css.slice(at, css.indexOf('\n}', at));
    expect(coarse).not.toContain('details>summary{min-height:44px}');
    expect(coarse).toContain('.btn-sm,.btn-icon{min-width:44px}');
    expect(coarse).not.toMatch(/:40px/);
  });
});
