// L6 T9 (AD-Q1, LT-Q5, AD-Q6, N8): Accounts rows keep Preview, Edit, Reset password; Deactivate and Delete live in the Edit sheet.
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const PRE = `var esc = (s) => String(s); var icS = (k) => '<i ' + k + '>'; var statusChip = (s) => '[' + s + ']'; var quadLabel = (q) => q;
  var _loginGender = () => null; var _isQO = (u) => u.role === 'oversight' && !!u.quad;
  var _isProtectedAdmin = (u) => u.role === 'admin' && u.displayName === 'Admin';`;
const f = loadFns(['_accRowHtml', '_accDangerHtml', '_laFilterUsers', '_laLastMs'], PRE);
const user = (o: Record<string, unknown>) => ({ id: 'u1', displayName: 'Sample Dummyton', email: 'sample', role: 'leader', status: 'active', quad: null, ...o });

describe('L6 Accounts', () => {
  it('an active leader row: Edit, Reset password and Preview as labelled buttons; no Deactivate or Delete', () => {
    const h = f._accRowHtml(user({}));
    expect(h).toContain('acc-row');
    expect(h).toContain("showEditUser('u1')");
    expect(h).toContain("showSetPassword('u1')");
    expect(h).toContain('<span class="acc-lbl">Edit</span>');
    expect(h).toContain('<span class="acc-lbl">Reset password</span>');
    expect(h).toContain('aria-label="Edit Sample Dummyton"');
    expect(h).toContain("confirmEnterPreview('u1')"); // 17 Dec 2026: a Student leader can be previewed
    expect(h).not.toContain('toggleUserStatus(');
    expect(h).not.toContain('confirmDelUser(');
  });
  it('an active quad login keeps Preview', () => {
    expect(f._accRowHtml(user({ role: 'quad', quad: 'g79' }))).toContain("confirmEnterPreview('u1')");
  });
  it('the Edit sheet carries Deactivate and Delete; the protected Admin has neither', () => {
    const d = f._accDangerHtml(user({}));
    expect(d).toContain("toggleUserStatus('u1','active')");
    expect(d).toContain('Deactivate');
    expect(d).toContain("confirmDelUser('u1')");
    expect(f._accDangerHtml(user({ status: 'inactive' }))).toContain('Activate');
    expect(f._accDangerHtml(user({ role: 'admin', displayName: 'Admin' }))).toBe('');
    const s = extractFn(HTML, 'showEditUser');
    expect(s).toContain('_accDangerHtml(u)');
  });
  it('a retired role (a stored grade row) shows Retired and no actions (N8)', () => {
    const h = f._accRowHtml(user({ role: 'grade', status: 'inactive' }));
    expect(h).toContain('Retired');
    expect(h).not.toContain('showEditUser(');
    expect(h).not.toContain('showSetPassword(');
  });
  it('login activity counts personal active logins only', () => {
    const us = [user({ id: 'a' }), user({ id: 'b', role: 'quad', quad: 'g79' }), user({ id: 'c', status: 'inactive' })];
    expect(f._laFilterUsers(us, 'never', Date.now()).map((u: { id: string }) => u.id)).toEqual(['a']);
    expect(f._laFilterUsers(us, 'quiet', Date.now()).map((u: { id: string }) => u.id)).toEqual(['a']);
  });
  it('step 7 AD-Q6: the "N of M" header counts the personal list; no shared-accounts sentence', () => {
    const b = extractFn(HTML, '_loginActivityBodyHtml');
    expect(b).toContain("${never} of ${_laFilterUsers(users, 'all', now).length} accounts never logged in");
    expect(b).not.toContain('accounts are shared');
  });
  it('the edit sheet still posts quad for oversight and refuses a quad login with no group', () => {
    const s = extractFn(HTML, 'submitEditUser');
    expect(s).toContain("role==='quad' || role==='oversight' ? (document.getElementById('u-quad')?.value || null) : null");
    expect(s).toContain('A Junior/Senior login needs a group.');
  });
});

describe('AR-1 Retired is folded', () => {
  it('the Retired group is a native details with the count in its summary, no open attribute and no JS state; rows unchanged inside', () => {
    const v = extractFn(HTML, 'renderAdminView');
    expect(v).toContain('<details class="role-group"><summary class="role-group-header">Retired (${retired.length})</summary>${retired.map(_accRowHtml).join(\'\')}</details>');
    expect(v).not.toMatch(/<details class="role-group"[^>]*\bopen\b/);
    expect(f._accRowHtml(user({ role: 'grade', status: 'inactive' }))).toContain('Retired');
  });
  it('the other role groups stay open divs', () => {
    expect(extractFn(HTML, 'renderAdminView')).toContain('<div class="role-group">');
  });
});
