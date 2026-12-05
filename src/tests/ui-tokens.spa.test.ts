import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadIndexHtml } from './helpers/extract-fn';

// L3 DS-X1: one token block, byte-copied into the console (spike/fixtures/ui-tokens.css) and checked there.
const lf = (t: string) => t.replace(/\r\n/g, '\n');   // the working tree may be CRLF (autocrlf); git holds LF
const html = lf(loadIndexHtml());
const fixture = lf(readFileSync(join(__dirname, 'fixtures', 'ui-tokens.css'), 'utf8'));
const END = '/* ui-tokens END */';
const rule = (sel: string) => {
  const i = html.indexOf(sel + '{');
  return i < 0 ? '' : html.slice(i, html.indexOf('}', i) + 1);
};

describe('ui tokens (L3 DS-X1, DS-Q10, DS-B8)', () => {
  it('the token block is a byte copy of the fixture', () => {
    const s = html.indexOf('/* ui-tokens START');
    const e = html.indexOf(END);
    expect(s).toBeGreaterThan(-1);
    expect(html.slice(s, e + END.length)).toBe(fixture.trimEnd());
  });
  it('no purple mix tokens', () => {
    for (const bad of ['--mix-light', '--mix-dark', '#6d28d9', '#f3e8ff', '#8b5cf6']) expect(html).not.toContain(bad);
  });
  it('senior quads one shade deeper', () => {
    expect(rule('.quad-g1012')).toContain('var(--girl-2-bg)');
    expect(rule('.quad-g1012')).toContain('var(--girl-2)');
    expect(rule('.quad-b1012')).toContain('var(--guy-2-bg)');
    expect(rule('.quad-b1012')).toContain('var(--guy-2)');
    expect(rule('.quad-g79')).toContain('var(--girl-bg)');
    expect(rule('.quad-g79')).toContain('var(--girl)');
    expect(rule('.quad-b79')).toContain('var(--guy-bg)');
    expect(rule('.quad-b79')).toContain('var(--guy)');
  });
  it('no legacy token name is used or declared (Y4)', () => {
    const LEGACY = ['paper', 'paper-card', 'paper-dark', 'ink-mid', 'ink-faint', 'accent-dark', 'accent-light', 'chip', 'danger', 'danger-light',
      'success', 'success-light', 'warn-light', 'girl-light', 'girl-dark', 'boy-light', 'boy-dark', 'radius', 'radius-sm', 'shadow', 'shadow-md',
      't-display', 't-h1', 't-h2', 't-title', 't-body', 't-sm', 't-label', 't-micro'];
    const left = LEGACY.filter((n) => new RegExp(`--${n}(?![\\w-])\\s*[:,)]`).test(html));
    expect(left).toEqual([]);
  });
  it('.preview-banner background is var(--warn-bg)', () => {
    expect(rule('.preview-banner')).toContain('background:var(--warn-bg)');
  });
});
