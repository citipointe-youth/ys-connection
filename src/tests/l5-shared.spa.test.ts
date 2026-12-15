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
    function _npOpen(id) { globalThis.__l5c.push('open:' + id); } function _npStatsOpen() { globalThis.__l5c.push('stats'); }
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
  it('hero slot and the _npHomeDraw call', () => {
    const home = extractFn(html, '_renderHomeInner');
    const hook = home.split('\n').find((l) => l.includes('/*NEWP-HOOK*/')) ?? '';
    expect(hook).toContain('id="np-slot"');
    expect(home.indexOf('_npHomeDraw();')).toBeGreaterThan(home.indexOf('/*NEWP-HOOK*/'));
  });
  it('Youth Setup: newPersonEarly is a New person sub-switch with its need (S13; after L6 the card is switches)', () => {
    expect(html).toMatch(/_SETUP_NEEDS = \{[^}]*newPersonEarly: \['newYouthForms'\]/);
    expect(extractFn(html, '_setupElvantoModulesHtml')).toContain(`_setupSw('newPersonEarly'`);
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

describe('L5 fixer (review-L5-T18-T22 I1, I4, N2)', () => {
  const pre = `const S = { user: {} }; function esc(s) { return String(s); } function _gradeWord() { return 'Grade'; } function _quadOf() { return null; }
    function getMyLeaderId() { return null; } function dncChip(s) { return s && s.dnc ? '<DNC>' : ''; } function _seesAll() { return false; }
    function _isQO() { return false; } function _lkFlowShort(x) { return x; } function _npNight() { return false; }`; // the claim card
  it('I4: no name = the grade alone, the DNC chip on the card and stats rows; empty names drop out of New tonight', () => {
    const f = loadFns(['_npWho', '_npCardHtml', '_npStatsHtml', '_npTonightInner'], pre);
    const card = f._npCardHtml({ id: 'x', firstName: '', grade: 8, quads: [], onWay: [], dnc: true });
    expect(card).toContain('<strong>Grade 8</strong>');
    expect(card).toContain('<DNC>');
    expect(f._npCardHtml({ id: 'x', firstName: 'Avery', grade: 8, quads: [], onWay: [] })).toContain('<strong>Avery, Grade 8</strong>');
    const stats = f._npStatsHtml({ quads: [{ label: 'Q', people: [{ id: 'x', firstName: '', grade: 9, dnc: true }] }] });
    expect(stats).toContain('<strong>Grade 9</strong>');
    expect(stats).toContain('<DNC>');
    expect(f._npTonightInner({ tonight: { n: 3, names: ['', 'Sam', ''] } })).toContain('<p class="lk-sub">Sam</p>');
  });
  it('I1: logout clears the Let go bar and the new-people state', () => {
    expect(extractFn(html, '_npReset')).toMatch(/clearTimeout\(_npBanDraw\.t\)[\s\S]*np-ban[\s\S]*NP = \{ sum: null, stats: null, ban: null \}/);
    expect(extractFn(html, '_viewDrop')).toContain('_npReset()'); // step-6 I-1: both sign-out paths
  });
  it('N2: Remove is hidden when the allocated leader is not in the list', () => {
    expect(extractFn(html, '_sdBodyHtml')).not.toContain('_sdLeaders.find((l) => l.id === a.leaderId) || {}');
  });
});

describe('step-6 N-2, N-3', () => {
  it('N-2: a bell row is drawn as a button only when tapping it opens something', () => {
    const { _bellTarget } = loadFns(['_bellTarget'], '', ['_bellTarget']);
    expect(_bellTarget({ kind: 'newp_nudge', ref: null })).toBe(true);
    expect(_bellTarget({ kind: 'newp', ref: UUID })).toBe(true);
    expect(_bellTarget({ kind: 'newp_assign', ref: UUID })).toBe(true);
    expect(_bellTarget({ kind: 'newp_unfinished', ref: UUID })).toBe(false);
    expect(_bellTarget({ kind: 'newp', ref: null })).toBe(false);
  });
  it('N-3: a stored admin or shadow mode reads as on, as the server does (L6)', () => {
    const { _nyModeOf } = loadFns(['_nyModeOf'], '', ['_nyModeOf']);
    for (const v of [true, 'on', 'admin', 'shadow']) expect(_nyModeOf(v), String(v)).toBe('on');
    for (const v of [false, 'off', undefined, null]) expect(_nyModeOf(v), String(v)).toBe('off');
  });
});
