// CI-R1..R7 SPA half for the door login (role `checkin`).
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const PRE = `var esc = (s) => String(s); var icS = (k) => '<i ' + k + '>'; var statusChip = (s) => '[' + s + ']'; var quadLabel = (q) => q;
  var _loginGender = () => null; var _isQO = (u) => u.role === 'oversight' && !!u.quad;
  var S = { settings: { ministryConfig: { roles: { enabled: { quad: true, leader: true } } } } };
  const _ROLE_LABEL_DEFAULTS = { admin: 'Admin', oversight: 'Oversight', leader: 'Leader', quad: 'Junior/Senior', checkin: 'Check-in' };
  function _roleLabel(role) { return _ROLE_LABEL_DEFAULTS[role] || role; }`;

describe('B-11 Accounts offers the Check-in role (CI-R1, D9)', () => {
  const f = loadFns(['_accRowHtml', '_accRoleOptions'], PRE);
  it('a checkin row is a live row with Edit and Reset password, not Retired', () => {
    const h = f._accRowHtml({ id: 'u9', displayName: 'Front Door', email: 'door', role: 'checkin', status: 'active', quad: null });
    expect(h).toContain("showEditUser('u9')");
    expect(h).toContain("showSetPassword('u9')");
    expect(h).not.toContain('Retired');
    expect(h).not.toContain('confirmEnterPreview(');
  });
  it('the role dropdown offers Check-in', () => {
    expect(f._accRoleOptions('')).toContain('<option value="checkin" >Check-in</option>');
  });
  it('the Accounts list groups checkin accounts (roleOrder) so they never land in Retired', () => {
    const src = extractFn(HTML, 'renderAdminView');
    expect(src).toMatch(/roleOrder = \[[^\]]*'checkin'/);
  });
});

describe('B-12 the door login is locked to Check-in (CI-R2, CI-R3)', () => {
  it('_doorBounce: every page but link-checkin and new-youth lands on link-checkin', () => {
    const f = loadFns(['_doorBounce']);
    for (const p of ['home', 'bus', 'students', 'admin', 'leaders', 'link-groups', 'tonight']) expect(f._doorBounce(p), p).toBe('link-checkin');
    expect(f._doorBounce('link-checkin')).toBeNull();
    expect(f._doorBounce('new-youth')).toBeNull();
  });
  it('render() applies the bounce for this role only, before any other page rule can send the door to Home', () => {
    const r = extractFn(HTML, 'render');
    expect(r).toContain('if (_isDoor()) {');
    expect(r.indexOf('_doorBounce(p)')).toBeGreaterThan(0);
    expect(r.indexOf('_doorBounce(p)')).toBeLessThan(r.indexOf("if (S.user.role === 'leader' &&"));
  });
  it('the shell for this role has no bottom bar, menu or bell; the nav list is empty for the role', () => {
    const sh = extractFn(HTML, '_initShell');
    expect(sh).toContain("${door ? '' : `<nav class=\"bot-nav\">");
    expect(sh).toContain('if (door) return;');
    const nav = loadFns(['_navItemsBase'], 'var S = {}; var _isQO = () => false; var _linkOn = () => false;');
    expect(nav._navItemsBase({ role: 'checkin' })).toEqual([]);
  });
  it('the header line reads "Checking in as <name> · Change · Sign out", name escaped', () => {
    const store: Record<string, string> = { yap_door_name: 'Jess T' };
    const f = loadFns(['_doorName', '_doorLineHtml'], `var esc = (s) => String(s).replace(/</g, '&lt;'); var sessionStorage = { getItem: (k) => store[k] || null };`.replace('store', 'globalThis.__ss'), ['_doorName', '_doorLineHtml']);
    (globalThis as any).__ss = store;
    const h = f._doorLineHtml();
    expect(h.replace(/<[^>]+>/g, '')).toBe('Checking in as Jess T · Change · Sign out');
    expect(h).toContain('_doorNameChange()');
    expect(h).toContain('doLogout()');
    store.yap_door_name = '<b>x';
    expect(f._doorLineHtml()).toContain('&lt;b>x');
  });
  it('"Check in leaders" and the service Change button are hidden for the door login only', () => {
    const d = extractFn(HTML, '_lkPaintDoor');
    expect(d).toContain("!_lkCapOff('checkIn') && !_isDoor() ?");
    expect(d).toContain("${_isDoor() ? '' : `<button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"_lkPickService()\">");
  });
});
