// L5 T1 (shared): the newp push route, More's New person and leader Lifegroups entries, the hero slot, the Youth Setup row, CSS.
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml();
const UUID = '0b9f3c1e-1a2b-4c3d-8e4f-5a6b7c8d9e0f';

function route(params: any) {
  const calls: string[] = [];
  (globalThis as any).__l5c = calls;
  const f = loadFns(['_navRoute'], `
    var location = { search: '', pathname: '/' }; var history = { replaceState() {} };
    function go(p) { globalThis.__l5c.push('go:' + p); }
    var window = { _npOpen(id) { globalThis.__l5c.push('open:' + id); }, _npStatsOpen() { globalThis.__l5c.push('stats'); } };
    function _bdayList() {} function _lgremOpen() {} function _cwOpen() {}
  `);
  return { r: f._navRoute(params), calls };
}
function more(user: any, on: { ny: boolean; checkin: boolean; lg: boolean }) {
  (globalThis as any).__l5u = user; (globalThis as any).__l5on = on;
  return loadFns(['moreItems'], `
    var S = { user: globalThis.__l5u, settings: { ministryConfig: { modules: {} } } };
    function _prayersOn() { return false; } function _busOn() { return false; } function _canImport() { return false; }
    function _nyOn() { return globalThis.__l5on.ny; } function L(k) { return k; }
    function _linkOn(f) { return f === 'checkin' ? globalThis.__l5on.checkin : f === 'lifegroupReport' ? globalThis.__l5on.lg : false; }
  `).moreItems().map((m: any) => m.id);
}

describe('L5 T1 shared', () => {
  it('navRoute newp: id opens the card, no id opens the stats, a bad id goes to Notices', () => {
    expect(route({ screen: 'newp', id: UUID })).toEqual({ r: true, calls: ['open:' + UUID] });
    expect(route({ screen: 'newp' })).toEqual({ r: true, calls: ['stats'] });
    const bad = route({ screen: 'newp', id: 'x' });
    expect(bad.r).toBe(false);
    expect(bad.calls).toEqual(['go:notices']);
  });
  it('More keeps New person only when Check-in is off (CI-X1)', () => {
    const q = { role: 'quad', quad: 'g79' };
    expect(more(q, { ny: true, checkin: true, lg: false })).not.toContain('new-youth');
    expect(more(q, { ny: true, checkin: false, lg: false })).toContain('new-youth');
    expect(more(q, { ny: false, checkin: false, lg: false })).not.toContain('new-youth');
  });
  it('leader Lifegroups entry follows lifegroupReport (CI-?4 B); render() lets a leader open link-groups', () => {
    const l = { role: 'leader', leaderId: 'L1' };
    expect(more(l, { ny: false, checkin: false, lg: true })).toContain('link-groups');
    expect(more(l, { ny: false, checkin: false, lg: false })).not.toContain('link-groups');
    const r = extractFn(html, 'render');
    const allow = r.slice(r.indexOf("S.user.role === 'leader' && !["), r.indexOf("go('home'); return; }", r.indexOf("S.user.role === 'leader' && ![")));
    expect(allow).toContain("'link-groups'");
  });
  it('hero slot and the guarded _npHomeDraw call', () => {
    const home = extractFn(html, '_renderHomeInner');
    const hook = home.split('\n').find((l) => l.includes('/*NEWP-HOOK*/')) ?? '';
    expect(hook).toContain('id="np-slot"');
    expect(home.indexOf("typeof window._npHomeDraw === 'function'")).toBeGreaterThan(home.indexOf('/*NEWP-HOOK*/'));
  });
  it('Youth Setup row newPersonEarly sits right after New person', () => {
    expect(html).toContain("const _SETUP_NP_EARLY = ['newPersonEarly', 'Grade and gender first', 'New person opens with grade and gender first, and leaders hear straight away.'];");
    const draw = (mode: string, early?: string) => loadFns(['_setupElvantoModulesHtml', '_setupNpEarlyHtml', '_setupModuleMode', '_nyModeOf'],
      `const _SETUP_SWITCHES = []; ${html.match(/^const _SETUP_NP_EARLY = .*$/m)![0]} function esc(s) { return String(s); } function helpTip() { return ''; }`)
      ._setupElvantoModulesHtml({ newYouthForms: mode, checkin: 'off', lifegroupReport: 'off', flows: 'off', newPersonEarly: early });
    const h = draw('on', 'on');
    expect(h.indexOf('setup-newPersonEarly')).toBeGreaterThan(h.indexOf('setup-newYouthForms'));
    expect(h.indexOf('setup-newPersonEarly')).toBeLessThan(h.indexOf('setup-checkin'));
    expect(h).toMatch(/<option value="on" selected>/);
    expect(draw('off', 'on')).toMatch(/id="setup-newPersonEarly" disabled/);
  });
  it('CSS: door, banner, early-off; 56px coarse rows, 1px dividers from 600; only 600/1024/1366', () => {
    const css = (html.match(/\/\* L5 START[\s\S]*?\/\* L5 END \*\//) ?? [''])[0];
    for (const c of ['.lk-door{', '.lk-door-side{', 'html.kb .lk-svc-strip', '.lk-hint-kb', '.np-hero', '.np-q', '.np-ban{', '.ny-early-off{']) expect(css).toContain(c);
    expect(css).toMatch(/@media\(pointer:coarse\)\{[^}]*\.lk-row\{[^}]*min-height:56px/);
    expect(css).toMatch(/@media\(min-width:600px\)\{[^@]*\.lk-row\+\.lk-row\{border-top:1px solid/);
    const widths = [...css.matchAll(/@media[^{]*?(?:min|max)-width:\s*([\d.]+)px/g)].map((m) => m[1]);
    expect(widths.length).toBeGreaterThan(0);
    for (const w of widths) expect(['600', '1024', '1366', '599.98', '1023.98', '1365.98']).toContain(w);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
});
