import { describe, it, expect } from 'vitest';
import { loadIndexHtml, loadFns } from './helpers/extract-fn';

// L3 Y21 (DS-X5, DS-Q6, DS-?1): one status line, a dot and text.
const html = loadIndexHtml().replace(/\r\n/g, '\n');
const css = html.slice(0, html.indexOf('</style>'));
const PRE = 'var _siteHHMM = () => "09:14";';

describe('L3 status line', () => {
  const { _stHtml } = loadFns(['_stHtml', 'esc', '_lkTime'], PRE);
  it('wait, offline', () => {
    const h = _stHtml('wait', 'Waiting to send', { offline: true });
    expect(h).toMatch(/^<span class="st st-wait" role="status">/);
    expect(h).toContain('Waiting to send · console offline');
  });
  it('ok with a time', () => {
    const h = _stHtml('ok', 'Saved', { at: '2026-12-05T09:14:00Z' });
    expect(h).toContain('Saved');
    expect(h).toContain('9:14');
  });
  it('bad with onclick is a button; text is escaped', () => {
    expect(_stHtml('bad', 'Not sent. Tap to retry.', { onclick: '_lkRetry()' })).toBe('<button type="button" class="st st-bad" onclick="_lkRetry()">Not sent. Tap to retry.</button>');
    expect(_stHtml('send', '<b>')).toContain('&lt;b&gt;');
  });
  it('no lk-pill left; pills are --r-sm', () => {
    expect(html).not.toContain('lk-pill');
    expect(css).toMatch(/\.pill,\.chip,\.lk-tag,\.lk-nl,\.lk-od,\.lk-chip,\.badge\{[^}]*border-radius:var\(--r-sm\)/);
    expect(css).toMatch(/\.st::before\{[^}]*border-radius:50%/);
    expect(css).toMatch(/\.st-send::before\{animation:/);
  });
  function pill(link: any, q: any[] = []) {
    (globalThis as any).__pl = { link, q };
    return loadFns(['_lkPill', '_stHtml', 'esc', '_lkTime'], PRE + ' var LINK = globalThis.__pl.link; var _lkQGet = () => globalThis.__pl.q;')._lkPill();
  }
  it('_lkPill: bad button when red, wait with the count, send while a row is pending', () => {
    expect(pill({ red: true }, [{ kind: 'checkIn' }])).toContain('<button type="button" class="st st-bad" onclick="_lkRetry()">Not sent. Tap to retry.</button>');
    expect(pill({}, [{ kind: 'checkIn' }, { kind: 'checkIn' }])).toContain('class="st st-wait"');
    expect(pill({}, [{ kind: 'checkIn' }, { kind: 'checkIn' }])).toContain('2 waiting to send');
    expect(pill({ people: { s: { people: [{ mine: true, action: { status: 'claimed' } }] } } })).toContain('class="st st-send"');
    expect(pill({})).toBe('');
  });
});
