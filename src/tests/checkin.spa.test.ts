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
  it('a checkin row is a live row with Preview, Edit and Reset password, not Retired', () => {
    const h = f._accRowHtml({ id: 'u9', displayName: 'Front Door', email: 'door', role: 'checkin', status: 'active', quad: null });
    expect(h).toContain("showEditUser('u9')");
    expect(h).toContain("showSetPassword('u9')");
    expect(h).not.toContain('Retired');
    expect(h).toContain("confirmEnterPreview('u9')");
  });
  it('a door preview skips the name step and clears the name on exit', () => {
    expect(extractFn(HTML, 'enterPreview')).toContain("_doorNameSet(res.user.role === 'checkin' ? 'Admin preview' : '');");
    expect(extractFn(HTML, 'exitPreview')).toContain("_doorNameSet('');");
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
    const store: Record<string, string> = { yap_door_name: 'Sample T' };
    const f = loadFns(['_doorName', '_doorLineHtml'], `var esc = (s) => String(s).replace(/</g, '&lt;'); var sessionStorage = { getItem: (k) => store[k] || null };`.replace('store', 'globalThis.__ss'), ['_doorName', '_doorLineHtml']);
    (globalThis as any).__ss = store;
    const h = f._doorLineHtml();
    expect(h.replace(/<[^>]+>/g, '')).toBe('Checking in as Sample T · Change · Sign out');
    expect(h).toContain('_doorNameChange()');
    expect(h).toContain('doLogout()');
    store.yap_door_name = '<b>x';
    expect(f._doorLineHtml()).toContain('&lt;b>x');
  });
  it('"Check in leaders" shows for the door login too (Student leader ruling 3); the service Change button stays hidden for it', () => {
    const d = extractFn(HTML, '_lkPaintDoor');
    expect(d).toContain("!_lkCapOff('checkIn') ?");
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
    expect(f._doorNameCheck('Sample', '  ').err).toBeTruthy();
    expect(f._doorNameCheck(' Sample ', ' T ')).toEqual({ name: 'Sample T' });
    expect(f._doorNameCheck('<b>', 'T').err).toBeTruthy();
    expect(f._doorNameCheck('a'.repeat(30), 'b'.repeat(30)).err).toBeTruthy(); // 61 with the space
    expect(f._doorNameCheck('a'.repeat(29), 'b'.repeat(30)).name).toHaveLength(60);
    expect(f._doorNameCheck('Sample​', 'T').err).toBeTruthy();
    for (let c = 0x2060; c <= 0x2069; c++) expect(f._doorNameCheck('Sample' + String.fromCharCode(c), 'T').err, c.toString(16)).toBeTruthy(); // the server's whole hidden-character range
  });
  it('Continue stores the name (sessionStorage yap_door_name, with a memory fallback) and Change clears it', () => {
    const ss: Record<string, string> = {};
    const f = loadFns(['_doorName', '_doorNameSet', '_doorNameChange'], `var _doorMem = ''; var render = () => { globalThis.__rendered = (globalThis.__rendered || 0) + 1; };
      var sessionStorage = { getItem: (k) => globalThis.__ss[k] ?? null, setItem: (k, v) => { globalThis.__ss[k] = v; }, removeItem: (k) => { delete globalThis.__ss[k]; } };`);
    (globalThis as any).__ss = ss;
    f._doorNameSet('Sample T');
    expect(ss.yap_door_name).toBe('Sample T');
    expect(f._doorName()).toBe('Sample T');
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
    const m = HTML.match(/const hdr = \(dn, pin\) => \{[\s\S]*?\n(?=  const _del)/)![0];
    const run = (user: unknown, dn?: string) => new Function('S', '_doorName', '_t', `${extractFn(HTML, '_isDoor')}; ${m}; return hdr(${dn === undefined ? '' : JSON.stringify(dn)});`)({ user }, () => 'Sample T', 'tok');
    expect(run({ role: 'checkin' })['X-Door-Name']).toBe('Sample%20T');
    expect(run({ role: 'checkin' }, 'Sämple H')['X-Door-Name']).toBe(encodeURIComponent('Sämple H'));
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
    const f = loadFns(['_lkPush', '_lkFlush', '_isDoor'], prelude);
    (globalThis as any).__posts = posts; (globalThis as any).__q = [];
    (globalThis as any).__now = 'Sample T'; f._lkPush({ kind: 'action', id: 'a1', type: 'checkIn', payload: {} });
    (globalThis as any).__now = 'Sam K'; f._lkPush({ kind: 'action', id: 'a2', type: 'checkIn', payload: {} });
    (globalThis as any).__now = 'Sam K'; f._lkPush({ kind: 'action', id: 'a3', type: 'checkIn', payload: {} });
    expect((globalThis as any).__q.map((x: any) => x._dn)).toEqual(['Sample T', 'Sam K', 'Sam K']);
    await f._lkFlush();
    expect(posts).toHaveLength(1);
    expect(posts[0]!.dn).toBe('Sample T');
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

describe('B-14 signed-in list, student row, new person host (CI-R5, CI-R7)', () => {
  const PRE14 = `var esc = (s) => String(s).replace(/</g, '&lt;'); var S = { user: { role: 'checkin' } }; var _isDoor = () => true;
    var _lkTime = (iso) => 'T:' + iso.slice(11, 16);`;
  it('the door row carries name, grade (chip), gender and the checked-in time; no "who checked in"', () => {
    const f = loadFns(['_doorMetaHtml'], PRE14);
    expect(f._doorMetaHtml({ gender: 'female', checkedIn: true, action: { at: '2026-10-16T09:12:00.000Z' } })).toBe('<div class="lk-d">Girl · T:09:12</div>');
    expect(f._doorMetaHtml({ gender: 'male', checkedIn: false })).toBe('<div class="lk-d">Boy</div>');
    expect(f._doorMetaHtml({ gender: null, checkedIn: true, action: {} })).toBe('');
    const row = extractFn(HTML, '_lkRowHtml');
    expect(row).toContain("_doorMetaHtml(p) : ''}");
    expect(row).not.toContain('leaderName');
  });
  it('"Signed in tonight (N)" for the door login; "Checked in · N" for everyone else', () => {
    const d = extractFn(HTML, '_lkDoneHtml');
    expect(d).toContain('Signed in tonight (${n})');
    expect(d).toContain('Checked in · ${n}');
    expect(d).not.toContain('leaderName');
  });
  it('newest first by at; rows without at come last, in their old order', () => {
    const f = loadFns(['_doorAtCmp']);
    const rows = [{ n: 'none1' }, { n: 'old', action: { at: '2026-10-16T08:00:00Z' } }, { n: 'none2', action: {} }, { n: 'new', action: { at: '2026-10-16T09:30:00Z' } }];
    expect(rows.sort(f._doorAtCmp).map((r) => r.n)).toEqual(['new', 'old', 'none1', 'none2']);
  });
  it('_lkLists sorts the door list with it, only for the door login', () => {
    expect(extractFn(HTML, '_lkLists')).toContain('_doorAtCmp(a, b) || byNew(a, b)');
  });
  it('a queued tap shows its tap time (merge keeps _at as action.at)', () => {
    const f = loadFns(['_lkMerge']);
    const [p] = f._lkMerge([{ personId: 'p1' }], [{ kind: 'action', id: 'a1', type: 'checkIn', payload: { serviceTimeId: 's', personId: 'p1' }, _at: '2026-10-16T09:00:00.000Z' }], 's');
    expect(p.action.at).toBe('2026-10-16T09:00:00.000Z');
    const [q] = f._lkMerge([{ personId: 'p1' }], [{ kind: 'action', id: 'a2', type: 'checkIn', payload: { serviceTimeId: 's', personId: 'p1' } }], 's');
    expect(q.action).not.toHaveProperty('at');
  });
  it('_nyHost is the door name for checkin with no "I am" picker; leaders unchanged', () => {
    const f = loadFns(['_nyHost', '_nyHostHtml', '_isDoor'], `var esc = (s) => String(s); var S = { user: { role: 'checkin' } }; var _doorName = () => 'Sample T'; var _lkMyName = () => 'Real Leader';
      var getMyLeaderId = () => null;`);
    expect(f._nyHost()).toBe('Sample T');
    const h = f._nyHostHtml();
    expect(h).toContain('Host: Sample T');
    expect(h).not.toContain('_nyPickHost');
    const g = loadFns(['_nyHost', '_isDoor'], `var S = { user: { role: 'leader', displayName: 'Lee' } }; var _doorName = () => 'Sample T'; var _lkMyName = () => 'Real Leader'; var getMyLeaderId = () => 'L1';`);
    expect(g._nyHost()).toBe('Real Leader');
  });
  it('getMyLeaderId is null for the door login whatever the device remembers', () => {
    const f = loadFns(['getMyLeaderId', '_isDoor'], `var S = { user: { role: 'checkin' } }; var localStorage = { getItem: () => 'L-old' };`);
    expect(f.getMyLeaderId()).toBeNull();
    const g = loadFns(['getMyLeaderId', '_isDoor'], `var S = { user: { role: 'quad' } }; var localStorage = { getItem: () => 'L-old' };`);
    expect(g.getMyLeaderId()).toBe('L-old');
  });
  it('newPersonEarly on/off: the form logic is the leaders\' (_nyEarlyOn reads the setting only, not the role)', () => {
    const f = loadFns(['_nyEarlyOn'], `var S = { settings: { ministryConfig: { modules: { newPersonEarly: 'on' } } }, user: { role: 'checkin' } }; var _nyOn = () => true;`);
    expect(f._nyEarlyOn()).toBe(true);
    const g = loadFns(['_nyEarlyOn'], `var S = { settings: { ministryConfig: { modules: { newPersonEarly: 'off' } } }, user: { role: 'checkin' } }; var _nyOn = () => true;`);
    expect(g._nyEarlyOn()).toBe(false);
  });
});

describe('B-15 Request drop home (CI-R6, CI-10)', () => {
  it('the button shows when Bus is on and a service is picked; under + First time here; the door row has no Lift button', () => {
    const f = loadFns(['_lkDropHomeBtn'], `var _busOn = () => globalThis.__bus; var _lkSvc = () => ({ ymd: 'x' });`);
    (globalThis as any).__bus = true;
    expect(f._lkDropHomeBtn()).toContain('Request drop home');
    expect(f._lkDropHomeBtn()).toContain('_lkDropHomeOpen()');
    (globalThis as any).__bus = false;
    expect(f._lkDropHomeBtn()).toBe('');
    const door = extractFn(HTML, '_lkPaintDoor');
    expect(door.indexOf('${_lkFirstTimeBtn()}${_lkDropHomeBtn()}')).toBeGreaterThan(0);
    expect(extractFn(HTML, '_lkRowHtml')).not.toMatch(/Lift/);
    expect(extractFn(HTML, '_lkRowHtml')).not.toContain('_busAddrConfirm');
  });
  it('the sheet is a name search over the door list (students only), 20 hits at most, names escaped, ids passed not names', () => {
    const f = loadFns(['_lkDropHomeList'], `var esc = (s) => String(s).replace(/</g, '&lt;'); var _icJs = (v) => JSON.stringify(String(v)); var _gradeWord = () => 'Grade';
      var LINK = { svc: 's1', people: { s1: { people: [{ personId: 'p1', name: 'Dummyton K', grade: 8, checkedIn: false }, { personId: 'p2', name: 'Cody Codeman', leader: true }, { personId: 'p3', name: '<b>Dummyton</b>', grade: 9, checkedIn: true }] } } };
      var _lkQGet = () => []; var _lkMerge = (a) => a; var _lkFilter = (list, q) => list.filter((p) => p.name.toLowerCase().indexOf(q.search.toLowerCase()) >= 0);`);
    expect(f._lkDropHomeList('')).toContain('Type a name');
    const h = f._lkDropHomeList('dummy');
    expect(h).toContain('_lkDropHome("p1")');
    expect(h).toContain('Dummyton K');
    expect(h).toContain('&lt;b>Dummyton&lt;/b>');
    expect(h).not.toContain('Codeman');
    expect(f._lkDropHomeList('zzz')).toContain('Nobody here');
  });
  it('a pick goes to _busAddrConfirm; not checked in asks "Check Dummyton K in too?" first (Yes checks in then lifts, No lifts only if the server allows)', () => {
    const src = extractFn(HTML, '_lkDropHome');
    expect(src).toContain('_busAddrConfirm({ personId: pid }, nm,');
    expect(src).toContain("'Check ' + (p.name || 'them') + ' in too?'");
    expect(src).toContain('_lkDropIn(');
    const yes = extractFn(HTML, '_lkDropIn');
    expect(yes.indexOf("_lkCheck(pid, 'checkIn')")).toBeLessThan(yes.indexOf('_lkDrain('));
    expect(yes.indexOf('_lkDrain(')).toBeLessThan(yes.indexOf('_lkDropHome(pid, true)'));
  });
  it('behaviour: checked in -> sheet at once; not checked in -> question; No continues; Yes checks in first', async () => {
    const calls: string[] = [];
    const prelude = `var esc = (s) => String(s); var _icJs = (v) => JSON.stringify(String(v)); var LINK = { svc: 's1', people: { s1: { people: [
        { personId: 'in1', name: 'Amy Sample', checkedIn: true }, { personId: 'out1', name: 'Dummyton K', checkedIn: false }] } } };
      var _lkQGet = () => []; var _lkMerge = (a) => a; var closeModal = () => globalThis.__c.push('close');
      var modal = (h) => globalThis.__c.push('modal:' + h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
      var _busAddrConfirm = (who, nm) => globalThis.__c.push('confirm:' + who.personId + ':' + nm); var _lkCheck = (p, t) => globalThis.__c.push('check:' + p + ':' + t);
      var _lkDrain = async () => { globalThis.__c.push('drain'); return true; }; var toast = () => {};`;
    const f = loadFns(['_lkDropHome', '_lkDropIn'], prelude);
    (globalThis as any).__c = calls;
    f._lkDropHome('in1');
    expect(calls).toEqual(['close', 'confirm:in1:Amy Sample']);
    calls.length = 0;
    f._lkDropHome('out1');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('Check Dummyton K in too?');
    calls.length = 0;
    f._lkDropHome('out1', true); // No
    expect(calls).toEqual(['close', 'confirm:out1:Dummyton K']);
    calls.length = 0;
    await f._lkDropIn('out1'); // Yes
    expect(calls).toEqual(['close', 'check:out1:checkIn', 'drain', 'close', 'confirm:out1:Dummyton K']);
  });
  it('one toast only: _busAddrConfirm leaves the message to its caller when it is given one', () => {
    const src = extractFn(HTML, '_busAddrConfirm');
    expect(src).toContain('if (onSaved) onSaved(out);');
    expect(src).toMatch(/else toast\(`\$\{nm\} added/);
  });
  it('the confirm toast offers Undo, which posts {personId, undo: true}; the server answer is shown', async () => {
    const src = extractFn(HTML, '_lkDropHome');
    expect(src).toContain("action: { label: 'Undo', onclick: '_lkDropUndo()' }");
    const posts: unknown[][] = [], toasts: string[] = [];
    const f = loadFns(['_lkDropUndo'], `var LINK = { dh: { pid: 'p1', name: 'Dummyton K' } }; var _busQs = () => 'now=x';
      var API = { post: async (u, b) => { globalThis.__p.push([u, b]); if (globalThis.__fail) throw new Error('Nothing to undo'); return { ok: true }; } };
      var toast = (m) => globalThis.__t.push(m);`);
    (globalThis as any).__p = posts; (globalThis as any).__t = toasts; (globalThis as any).__fail = false;
    await f._lkDropUndo();
    expect(posts).toEqual([['/bus/lift?now=x', { personId: 'p1', undo: true }]]);
    expect(toasts).toEqual(['Dummyton K: lift request taken back']);
    await f._lkDropUndo(); // already used: nothing sent
    expect(posts).toHaveLength(1);
  });
});
