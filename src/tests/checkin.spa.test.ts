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

describe('B-13 "Your name" step and per-name batches (CI-R4, CI-W1, CI-W3)', () => {
  it('the card heading is exactly "Your name", with First name and Last name and Continue; nothing explains it', () => {
    const r = extractFn(HTML, 'renderDoorName');
    expect(r).toContain('<h1>Your name</h1>');
    expect(r).toContain('>First name</label>');
    expect(r).toContain('>Last name</label>');
    expect(r).toContain('>Continue</button>');
    expect(r).not.toMatch(/<p[ >]/);
  });
  it('an empty first or last name blocks Continue; a good one is joined; markup and 61 characters are refused', () => {
    const f = loadFns(['_doorNameCheck']);
    expect(f._doorNameCheck('', 'T').err).toBeTruthy();
    expect(f._doorNameCheck('Jess', '  ').err).toBeTruthy();
    expect(f._doorNameCheck(' Jess ', ' T ')).toEqual({ name: 'Jess T' });
    expect(f._doorNameCheck('<b>', 'T').err).toBeTruthy();
    expect(f._doorNameCheck('a'.repeat(30), 'b'.repeat(30)).err).toBeTruthy(); // 61 with the space
    expect(f._doorNameCheck('a'.repeat(29), 'b'.repeat(30)).name).toHaveLength(60);
    expect(f._doorNameCheck('Jess​', 'T').err).toBeTruthy();
  });
  it('Continue stores the name (sessionStorage yap_door_name, with a memory fallback) and Change clears it', () => {
    const ss: Record<string, string> = {};
    const f = loadFns(['_doorName', '_doorNameSet', '_doorNameChange'], `var _doorMem = ''; var render = () => { globalThis.__rendered = (globalThis.__rendered || 0) + 1; };
      var sessionStorage = { getItem: (k) => globalThis.__ss[k] ?? null, setItem: (k, v) => { globalThis.__ss[k] = v; }, removeItem: (k) => { delete globalThis.__ss[k]; } };`);
    (globalThis as any).__ss = ss;
    f._doorNameSet('Jess T');
    expect(ss.yap_door_name).toBe('Jess T');
    expect(f._doorName()).toBe('Jess T');
    f._doorNameChange();
    expect(f._doorName()).toBe('');
    expect((globalThis as any).__rendered).toBeGreaterThan(0);
    // a phone that throws on sessionStorage: memory keeps it
    const g = loadFns(['_doorName', '_doorNameSet'], `var _doorMem = ''; var sessionStorage = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); }, removeItem: () => { throw new Error('no'); } };`);
    g._doorNameSet('Sam K');
    expect(g._doorName()).toBe('Sam K');
  });
  it('render() asks for the name before the shell, and every sign-in starts with none', () => {
    const r = extractFn(HTML, 'render');
    expect(r).toContain('if (_isDoor() && !_doorName()) { renderDoorName(); return; }');
    expect(r.indexOf('renderDoorName()')).toBeLessThan(r.indexOf('_initShell()'));
    expect(extractFn(HTML, 'doLogin')).toContain("_doorNameSet('')");
  });
  it('the API wrapper adds X-Door-Name (URI-encoded) for the checkin role only', () => {
    const m = HTML.match(/const hdr = \(dn\) => \{[\s\S]*?\n(?=  const _del)/)![0];
    const run = (user: unknown, dn?: string) => new Function('S', '_doorName', '_t', `${m}; return hdr(${dn === undefined ? '' : JSON.stringify(dn)});`)({ user }, () => 'Jess T', 'tok');
    expect(run({ role: 'checkin' })['X-Door-Name']).toBe('Jess%20T');
    expect(run({ role: 'checkin' }, 'Zoë H')['X-Door-Name']).toBe(encodeURIComponent('Zoë H'));
    expect(run({ role: 'leader' })['X-Door-Name']).toBeUndefined();
    expect(run(null)['X-Door-Name']).toBeUndefined();
  });
  it('queued taps keep the name from tap time; the flush sends one batch per distinct name, in order', async () => {
    const posts: { body: any; dn: string }[] = [];
    const prelude = `var LINK = { inflight: {}, flushing: null, fails: 0 }; var S = { user: { id: 'u1', role: 'checkin' } };
      var _doorName = () => globalThis.__now; var _lkResults = () => {}; var _lkFailed = () => {}; var _lkSwitchedOff = () => {};
      var _deviceId = () => 'd1'; var _deviceLabel = () => 'iPhone'; var navigator = { userAgent: 'x' };
      var _lkQSet = (q) => { globalThis.__q = q; }; var _lkQGet = () => globalThis.__q; var _lkRefreshView = () => {}; var _lkSchedule = () => {};
      var API = { post: (p, b, t, q, k, dn) => { globalThis.__posts.push({ body: b, dn }); return Promise.resolve({ results: [] }); } };`;
    const f = loadFns(['_lkPush', '_lkFlush'], prelude);
    (globalThis as any).__posts = posts; (globalThis as any).__q = [];
    (globalThis as any).__now = 'Jess T'; f._lkPush({ kind: 'action', id: 'a1', type: 'checkIn', payload: {} });
    (globalThis as any).__now = 'Sam K'; f._lkPush({ kind: 'action', id: 'a2', type: 'checkIn', payload: {} });
    (globalThis as any).__now = 'Sam K'; f._lkPush({ kind: 'action', id: 'a3', type: 'checkIn', payload: {} });
    expect((globalThis as any).__q.map((x: any) => x._dn)).toEqual(['Jess T', 'Sam K', 'Sam K']);
    await f._lkFlush();
    expect(posts).toHaveLength(1);
    expect(posts[0]!.dn).toBe('Jess T');
    expect(posts[0]!.body.items.map((i: any) => i.id)).toEqual(['a1']);
    expect(posts[0]!.body.items[0]).not.toHaveProperty('_dn'); // underscore fields stay on the phone
    (globalThis as any).__q = (globalThis as any).__q.slice(1);
    await f._lkFlush();
    expect(posts[1]!.dn).toBe('Sam K');
    expect(posts[1]!.body.items.map((i: any) => i.id)).toEqual(['a2', 'a3']);
  });
  it('the login card shows the closed-hours text unchanged', () => {
    const f = loadFns(['_plainErr'], 'var _lkBoss = () => false;');
    expect(f._plainErr('POST', 403, 'CHECKIN_CLOSED', 'Check-in opens on youth nights from 4 pm.')).toBe('Check-in opens on youth nights from 4 pm.');
    expect(extractFn(HTML, 'doLogin')).toContain('esc(e.message)');
  });
});
