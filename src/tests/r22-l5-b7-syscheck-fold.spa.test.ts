// Round 2026-10-22 admin lane L5, B7: the System check shows fix rows first and folds the rest.
import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml();
const ST = { checks: [
  { id: 'db', label: 'Database connection', state: 'ok' },
  { id: 'google', label: 'Google: not set up', state: 'optional' },
  { id: 'sessionSecret', label: 'SESSION_SECRET', state: 'fix', fix: 'Set it in Vercel.' },
] };

describe('B7 System check fold', () => {
  const { _setupChecklistHtml } = loadFns(['_setupChecklistHtml'],
    'const SETUP = { generated: {} }; function esc(s) { return String(s); } function icS(k) { return "[" + k + "]"; }');
  // Admin health round (10 Dec 2026): the System check is its own sheet, so "fold" now only orders it (fix rows first) and
  // drops the "Show all checks" fold: every row is drawn, no <details>.
  it('with fold: fix rows first, then ok and optional rows; no <details>, no Show all checks', () => {
    const h = _setupChecklistHtml(ST, { generate: true, fold: true });
    expect(h).not.toContain('<details');
    expect(h).not.toContain('Show all checks');
    expect(h.indexOf('SESSION_SECRET')).toBeLessThan(h.indexOf('Database connection'));
    expect(h.indexOf('Database connection')).toBeLessThan(h.indexOf('Google: not set up'));
  });
  it('with fold and nothing to fix: one line says so, the rows follow', () => {
    const h = _setupChecklistHtml({ checks: ST.checks.filter((c) => c.state !== 'fix') }, { fold: true });
    expect(h).toContain('Nothing to fix.');
    expect(h).toContain('Database connection');
  });
  it('without fold (first-run Set up page): every row in order, no <details>', () => {
    const h = _setupChecklistHtml(ST, { generate: true });
    expect(h).not.toContain('<details');
    expect(h.indexOf('Database connection')).toBeLessThan(h.indexOf('SESSION_SECRET'));
  });
  it('the System check sheet and its Generate repaint use the fold; renderSetup does not', () => {
    expect(html).toMatch(/function _sysPaint[\s\S]*?_setupChecklistHtml\(SETUP\.status, \{ generate: true, fold: true \}\)/);
    expect(html).toMatch(/function renderSystemCheck[\s\S]*?_sysPaint\(\)/);
    expect(html).toMatch(/function setupGenerate[\s\S]*?_sysPaint\(\)/);
    expect(html).toMatch(/function renderSetup[\s\S]*?_setupChecklistHtml\(st, \{ generate: true \}\)/);
  });
});

describe('L3-3 (C7): env rows draw only when failing', () => {
  const { _setupChecklistHtml } = loadFns(['_setupChecklistHtml'],
    'const SETUP = { generated: {} }; function esc(s) { return String(s); } function icS(k) { return "[" + k + "]"; }');
  const env = (state: string) => ['sessionSecret', 'encryptionKey', 'appOrigin', 'setupCode', 'link'].map((id) => ({ id, label: 'ENV_' + id, state, fix: 'Set ' + id }));
  const ok = [{ id: 'database', label: 'Database connection', state: 'ok' }, ...env('ok')];
  it('ok env rows are not drawn; other ok rows still are', () => {
    const h = _setupChecklistHtml({ checks: ok }, { fold: true });
    for (const id of ['sessionSecret', 'encryptionKey', 'appOrigin', 'setupCode', 'link']) expect(h).not.toContain('ENV_' + id);
    expect(h).toContain('Database connection');
  });
  it('a failing env row is drawn first; an optional link row (not needed) is not drawn', () => {
    const checks = [{ id: 'database', label: 'Database connection', state: 'ok' }, { id: 'sessionSecret', label: 'ENV_sessionSecret', state: 'fix', fix: 'Set it' },
      { id: 'link', label: 'ENV_link', state: 'optional' }];
    const h = _setupChecklistHtml({ checks }, { fold: true });
    expect(h.indexOf('ENV_sessionSecret')).toBeGreaterThan(-1);
    expect(h.indexOf('ENV_sessionSecret')).toBeLessThan(h.indexOf('Database connection'));
    expect(h).not.toContain('ENV_link');
  });
  it('the first-run Set up page (no fold) still lists every row', () => {
    expect(_setupChecklistHtml({ checks: ok }, { generate: true })).toContain('ENV_sessionSecret');
  });
});
