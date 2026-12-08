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
