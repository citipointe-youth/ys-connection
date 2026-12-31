// Quad leader PIN screens: which calls carry the PIN proof, what a refused one does, the PIN sheets, Exit, drafts, the Accounts controls.
// The shipped functions and the shipped API wrapper run against a stub fetch; fictional data.
import { describe, expect, it } from 'vitest';
import { extractFn, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const api = HTML.slice(HTML.indexOf('const API = (() => {'), HTML.indexOf('\n})();', HTML.indexOf('const API = (() => {')) + 6);
const one = (n: string) => HTML.match(new RegExp(`^const ${n} = .*$`, 'm'))![0];
const FNS = ['esc', '_icJs', '_icOn', '_icModOn', '_pinTok', '_pinSave', '_pinLost', '_pinField', '_pinErr', '_pinLocked', 'showPinLogin', 'submitPinLogin', '_pinOpened', 'showPinChange', 'submitPinChange', '_pinClosed',
  '_pinLeave', 'pinExit', '_pinBarHtml', '_pinBtnHtml', '_loadPinSet', '_icClearLocal', '_icDraftKey', '_icDraftGet', '_icDraftSave', '_icDraftDrop', '_icDraftDropIf', '_icLetGo', '_icEd', '_icPaint', '_icStatusText', '_autosaveLine', '_icFlush', '_icSchedule',
  '_icWaitFlying', '_icResendDrafts', '_icLogout', '_icClose', '_logoutLostText', 'exitPreview', '_accRowHtml', 'showSetPassword', 'submitSetPassword', 'clearAccPin', '_accPinSaved', '_sharedPwWarn'];
const CONSTS = ['_IC', '_IC_GROUPS', '_IC_BACKOFF', '_IC_BTN', 'QUAD_LABELS'].map(one).join('\n');

type Reply = { status: number; body?: any };
function setup(reply: (method: string, path: string, body: any, pin: string | undefined) => Reply = () => ({ status: 200, body: {} }), user: Record<string, unknown> = { id: 'q1', role: 'quad', quad: 'g79' }) {
  const calls: { m: string; p: string; auth: string; pin?: string; body: any }[] = [], log: string[] = [], store = new Map<string, string>();
  const fields: Record<string, any> = {}, sheet = { html: '', onClose: null as null | (() => void) };
  const el = (id: string) => (sheet.html.includes(`id="${id}"`) ? (fields[id] ||= { value: '', innerHTML: '', focus() {}, addEventListener() {} }) : null);
  const env: Record<string, any> = {
    S: { user, page: 'leaders', settings: { ministryConfig: { modules: { idChecks: 'on' } } } }, _previewStash: null, _aS: { pinSet: true }, _adminData: { users: [], settings: {} },
    fetch: async (p: string, o: any) => {
      const auth = o.headers.Authorization, pin = o.headers['X-Quad-Pin'], body = o.body ? JSON.parse(o.body) : undefined;
      calls.push({ m: o.method, p, auth, pin, body });
      const r = reply(o.method, p, body, pin);
      return { ok: r.status < 400, status: r.status, statusText: '', json: async () => r.body ?? {} };
    },
    localStorage: { get length() { return store.size; }, key: (i: number) => [...store.keys()][i] ?? null, getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } },
    Cache: { gen: 0, failed: new Set(), servedStale: new Set(), get: () => null, getStale: () => null, set() {}, del() {} }, SECTION_OF: {},
    _lsGet: (k: string) => (k === 'yap_token' ? 'shared' : store.get(k) ?? null), _deviceSays: () => ({}), _isDoor: () => false, _doorName: () => '', _npStart() {}, _npDone() {}, _errReport() {}, _errRoute: () => '', _validationText: () => null, _plainErr: (_m: string, _s: number, _c: string, t: string) => t,
    _handleAuthExpired: () => log.push('expired'), _moduleOffHit() {}, _moduleDisabledRefresh() {}, _accStudentPickText: () => '',
    modal: (h: string, onClose?: () => void) => { for (const k in fields) delete fields[k]; sheet.html = h; sheet.onClose = onClose ?? null; }, closeModal: () => { const cb = sheet.onClose; sheet.onClose = null; sheet.html = ''; cb?.(); },
    document: { getElementById: el }, _once: (_b: unknown, fn: () => unknown) => fn(),
    go: (p: string) => { env.S.page = p; log.push('go ' + p); }, render: () => log.push('render'), NAV: { stack: ['home', 'leaders', 'idchecks', 'idcheck-leader'].map((p) => ({ p })) }, navBack: () => log.push('back'), toast: (t: string) => log.push('toast ' + t), toastErr: (t: string) => log.push('err ' + t),
    _here: () => ({ html: sheet.html }), _still: () => true, _stillSheet: () => sheet.html !== '', renderAdminView: () => log.push('accounts'),
    icS: (k: string) => `<i ${k}>`, quadLabel: (q: string) => ({ g79: 'Junior Girls', b79: 'Junior Guys' } as any)[q] || q, statusChip: (s: string) => `[${s}]`, _loginGender: () => null, _isQO: (u: any) => u.role === 'oversight' && !!u.quad,
    _siteHHMM: () => '14:14', _lkUuid: () => 'e1', _icGet: (p: string) => f.API.get(p),
  };
  const src = FNS.map((n) => extractFn(HTML, n)).join('\n');
  const f = new Function('__env', `with (__env) { let _icLeaving = false; ${CONSTS}\n${src}\n${api}\n return { API, _IC, ${FNS.join(', ')} }; }`)(env) as Record<string, any>;
  f._IC.uid = 'q1';
  const open = (tok = 'PINTOK', uid = 'q1') => store.set('yap_pin', JSON.stringify({ uid, token: tok }));
  const type = (id: string, v: string) => { el(id)!.value = v; };
  const draft = () => { f._IC.leaderId = 'l1'; f._IC.ed = f._icEd({ id: 'e1', kind: 'note', heldOn: '2026-12-01', content: { text: 'Sample words' } }); f._IC.ed.ver = 1; f._icDraftSave(f._IC.ed); return f._IC.ed; };
  return { f, env, calls, log, store, sheet, fields, open, type, draft };
}
const KEY = 'ysc.ic.q1.e1';
const needPin: Reply = { status: 403, body: { code: 'PIN_REQUIRED', message: 'Enter the quad leader PIN.' } };

describe('which calls carry the PIN proof', () => {
  it('only /id-checks calls that are not the PIN routes, in X-Quad-Pin; the shared session is the Bearer token on every call', async () => {
    const t = setup(); t.open();
    for (const p of ['/id-checks', '/id-checks/overview', '/id-checks/leaders/l1']) await t.f.API.get(p);
    for (const p of ['/id-checks/pin', '/students', '/connections']) await t.f.API.get(p);
    expect(t.calls.map((c) => c.pin)).toEqual([...Array(3).fill('PINTOK'), ...Array(3).fill(undefined)]);
    expect(t.calls.map((c) => c.auth)).toEqual(Array(6).fill('Bearer shared'));
  });
  it('a token of another login, or under another role, is never used', async () => {
    const t = setup(); t.open('PINTOK', 'other');
    await t.f.API.get('/id-checks');
    t.open(); t.env.S.user = { id: 'q1', role: 'leader', quad: 'g79' };
    await t.f.API.get('/id-checks');
    expect(t.calls.map((c) => [c.auth, c.pin])).toEqual(Array(2).fill(['Bearer shared', undefined]));
  });
  it('an admin previewing the login reads the PIN state and opens it with the PIN, as that login does', async () => {
    const t = setup((_m, p) => ({ status: 200, body: p === '/id-checks/pin' ? { set: true, name: 'Quinn Sample' } : { token: 'PREVIEWPIN' } }));
    t.env._previewStash = {}; t.env._aS.pinSet = false;
    await t.f._loadPinSet();
    expect(t.f._pinBtnHtml()).toContain('Quad leader login');
    t.f.showPinLogin(); t.type('pin-in', '2468'); await t.f.submitPinLogin();
    expect(t.f._icOn()).toBe(true);
    await t.f.API.get('/id-checks');
    expect(t.calls.at(-1)).toMatchObject({ auth: 'Bearer shared', pin: 'PREVIEWPIN' });
  });
  it('Exit Preview sends an open editor as the previewed login first, then goes back to the admin with no PIN session', async () => {
    const t = setup(); t.env._previewStash = { token: 'admin', user: { id: 'a1', role: 'admin' } }; t.open(); t.draft();
    Object.assign(t.env, { setMyLeaderId() {}, _vgReset() {}, _lkSoftReset() {}, _doorNameSet() {}, _shellReady: true, _viewDrop: () => t.f._pinSave(null) });
    t.env.Cache.clear = () => {};
    await t.f.exitPreview();
    expect(t.calls.map((c) => [c.m, c.p, c.pin])).toContainEqual(['PUT', '/id-checks/entries/e1', 'PINTOK']);
    expect([...t.store.keys()]).toEqual(['yap_token']); // the admin's own; no draft, no PIN session
    expect([t.env.S.user.id, t.env.S.page, t.env._previewStash]).toEqual(['a1', 'home', null]);
  });
  it('starting or ending a preview, by Exit or by expiry, drops the PIN session', () => {
    expect(extractFn(HTML, '_viewDrop')).toContain('_pinSave(null)');
    for (const n of ['enterPreview', 'exitPreview', '_handleAuthExpired']) expect(extractFn(HTML, n), n).toContain('_viewDrop()');
  });
  it('Leaders Discipleship opens for a quad login only with the PIN open and the module on', () => {
    const t = setup();
    expect(t.f._icOn()).toBe(false);
    t.open();
    expect(t.f._icOn()).toBe(true);
    t.env.S.settings.ministryConfig.modules.idChecks = 'off';
    expect(t.f._icOn()).toBe(false);
  });
});

describe('a refused PIN session', () => {
  it('asks for the PIN over the page and never signs the shared login out', async () => {
    const t = setup(() => needPin); t.open(); t.env.S.page = 'idcheck-edit';
    await expect(t.f.API.get('/id-checks')).rejects.toMatchObject({ code: 'PIN_REQUIRED' });
    expect(t.log).toEqual([]);
    expect(t.store.has('yap_pin')).toBe(false);
    expect(t.sheet.html).toContain('Quad leader login');
  });
  it('a 401 on /id-checks is the session ending, not the PIN: the session handler runs, the proof stays and no PIN is asked', async () => {
    const t = setup(() => ({ status: 401, body: { code: 'UNAUTHORIZED' } })); t.open(); t.env.S.page = 'idcheck-edit';
    await expect(t.f.API.get('/id-checks')).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
    expect(t.log).toEqual(['expired']);
    expect(t.f._pinTok()).toBe('PINTOK');
    expect(t.sheet.html).toBe('');
  });
  it('a 401 on the shared session still signs out', async () => {
    const t = setup(() => ({ status: 401, body: {} }));
    await expect(t.f.API.get('/students')).rejects.toBeTruthy();
    expect(t.log).toEqual(['expired']);
  });
  it('a late refusal of an old token leaves the new PIN session alone', async () => {
    const t = setup(() => { t.open('NEW'); return needPin; }); t.open('OLD'); t.env.S.page = 'idchecks';
    await expect(t.f.API.get('/id-checks')).rejects.toBeTruthy();
    expect(t.f._pinTok()).toBe('NEW');
    expect(t.sheet.html).toBe('');
  });
  it('no sheet opens away from Leaders Discipleship', async () => {
    const t = setup(() => needPin); t.open(); t.env.S.page = 'home';
    await expect(t.f.API.get('/id-checks')).rejects.toBeTruthy();
    expect(t.sheet.html).toBe('');
  });
  it('a save refused for the PIN keeps the editor and the draft; the right PIN sends it', async () => {
    const t = setup((_m, p, _b, pin) => (p === '/id-checks/pin/open' ? { status: 200, body: { token: 'NEW' } } : pin === 'NEW' ? { status: 200, body: {} } : needPin));
    t.open('OLD'); t.env.S.page = 'idcheck-edit'; const ed = t.draft();
    expect(await t.f._icFlush(ed)).toBe(false);
    expect(t.store.has(KEY)).toBe(true);
    expect(t.f._IC.ed).toBe(ed);
    t.type('pin-in', '2580'); await t.f.submitPinLogin();
    await new Promise((r) => setTimeout(r, 0));
    expect(t.calls.at(-1)).toMatchObject({ m: 'PUT', auth: 'Bearer shared', pin: 'NEW', body: { content: { text: 'Sample words' } } });
    expect(t.store.has(KEY)).toBe(false);
    expect(t.log).toEqual([]); // the page under the sheet was not redrawn
  });
  it('closing that sheet leaves the page and keeps the draft on the phone', async () => {
    const t = setup(() => needPin); t.open(); t.env.S.page = 'idcheck-edit'; t.draft();
    await t.f._icFlush(t.f._IC.ed);
    t.env.closeModal();
    expect(t.env.S.page).toBe('leaders');
    expect(t.env.NAV.stack).toEqual([{ p: 'home' }]);
    expect(t.f._IC.ed).toBe(null);
    expect(t.store.has(KEY)).toBe(true);
  });
  it('Save and close stays on the editor while the PIN is asked', async () => {
    const t = setup(() => needPin); t.open(); t.env.S.page = 'idcheck-edit'; t.draft();
    const btn = { disabled: false, textContent: 'Done' };
    await t.f._icClose(btn);
    expect(t.log).toEqual([]);
    expect(btn).toEqual({ disabled: false, textContent: 'Done' });
  });
  it('drafts sent from the leader page are kept when the PIN is refused', async () => {
    const t = setup(() => needPin); t.open(); t.env.S.page = 'idcheck-leader'; t.draft(); t.f._icLetGo();
    expect(await t.f._icResendDrafts('l1', [])).toBe(0);
    expect(t.store.has(KEY)).toBe(true);
  });
});

describe('the PIN sheet', () => {
  it('four digits only; the right PIN opens the page and touches nothing else on the phone', async () => {
    const t = setup(() => ({ status: 200, body: { token: 'NEW' } }));
    t.store.set('yap_leader_id', 'l9'); t.store.set('yap_lk_queue', '[1]');
    t.f.showPinLogin();
    expect(t.sheet.html).toContain('Junior Girls PIN');
    expect(t.sheet.html).toContain('id="pin-err" role="alert"'); // a wrong PIN is read out
    expect(t.sheet.html).not.toContain('type="password"'); // no browser offer to save it over the shared password
    t.type('pin-in', '25a'); await t.f.submitPinLogin();
    expect(t.calls).toEqual([]);
    expect(t.fields['pin-err'].innerHTML).toContain('Enter the 4-digit PIN.');
    t.type('pin-in', '2580'); await t.f.submitPinLogin();
    expect(t.calls[0]).toMatchObject({ m: 'POST', p: '/id-checks/pin/open', auth: 'Bearer shared', body: { pin: '2580' } });
    expect(t.f._pinTok()).toBe('NEW');
    expect(t.log).toEqual(['go idchecks']);
    expect([...t.store.keys()].sort()).toEqual(['yap_leader_id', 'yap_lk_queue', 'yap_pin']);
    expect(JSON.stringify([...t.store])).not.toContain('2580');
  });
  it('a wrong PIN shows the tries left (escaped) and empties the field; a locked one shows only the message', async () => {
    let r: Reply = { status: 400, body: { code: 'PIN_WRONG', message: 'Wrong PIN. <b>4 tries left.' } };
    const t = setup(() => r); t.f.showPinLogin();
    t.type('pin-in', '1999'); await t.f.submitPinLogin();
    expect(t.fields['pin-err'].innerHTML).toContain('&lt;b&gt;4 tries left.');
    expect(t.fields['pin-in'].value).toBe('');
    r = { status: 400, body: { code: 'PIN_LOCKED', message: 'PIN locked after 5 wrong tries. Ask your admin for a new one.' } };
    t.type('pin-in', '1999'); await t.f.submitPinLogin();
    expect(t.sheet.html).toContain('PIN locked after 5 wrong tries.');
    expect(t.sheet.html).not.toContain('pin-in');
    expect(t.f._pinTok()).toBe(null);
  });
  it('a reply after the sheet was closed opens nothing', async () => {
    const t = setup(() => { t.sheet.html = ''; return { status: 200, body: { token: 'NEW' } }; });
    t.f.showPinLogin(); t.type('pin-in', '2580'); await t.f.submitPinLogin();
    expect(t.f._pinTok()).toBe(null);
    expect(t.log).toEqual([]);
  });
  it('already open (the app was closed and reopened): straight in', () => {
    const t = setup(); t.open(); t.f.showPinLogin();
    expect(t.sheet.html).toBe('');
    expect(t.log).toEqual(['go idchecks']);
  });
  it('change: checked here first, then the new token replaces the old one', async () => {
    const t = setup(() => ({ status: 200, body: { token: 'NEW' } })); t.open('OLD'); t.env.S.page = 'idchecks';
    t.f.showPinChange();
    t.type('pin-cur', '2580'); t.type('pin-new', '3691'); t.type('pin-new2', '3692'); await t.f.submitPinChange();
    expect(t.calls).toEqual([]);
    expect(t.fields['pin-err'].innerHTML).toContain('do not match');
    t.type('pin-new2', '3691'); await t.f.submitPinChange();
    expect(t.calls[0]).toMatchObject({ m: 'PUT', p: '/id-checks/pin', auth: 'Bearer shared', body: { current: '2580', next: '3691' } });
    expect(t.f._pinTok()).toBe('NEW');
    expect(t.log).toEqual(['toast PIN changed']);
  });
});

describe('Change PIN while something else happens', () => {
  const run = async (during: (t: ReturnType<typeof setup>) => void) => {
    const t: ReturnType<typeof setup> = setup((m, p) => { if (p === '/id-checks/pin') during(t); return { status: 200, body: { token: 'NEW' } }; });
    t.open('OLD'); t.env.S.page = 'idcheck-edit'; t.draft(); t.f.showPinChange();
    t.type('pin-cur', '2580'); t.type('pin-new', '3691'); t.type('pin-new2', '3691'); await t.f.submitPinChange();
    await new Promise((r) => setTimeout(r, 0));
    return t;
  };
  it('an autosave refused just before the reply: the new PIN session still opens, with no second PIN sheet, and sends the draft', async () => {
    const t = await run((x) => x.f._pinLost('OLD'));
    expect(t.f._pinTok()).toBe('NEW');
    expect(t.sheet.html).toBe('');
    expect(t.log).toContain('toast PIN changed');
    expect(t.store.has(KEY)).toBe(false);
  });
  it('exited meanwhile: stays closed', async () => {
    const t = await run((x) => { x.store.delete('yap_pin'); x.env.S.page = 'leaders'; });
    expect(t.f._pinTok()).toBe(null);
  });
});

describe('Exit and sign-out', () => {
  it('Exit sends what is unsaved, clears it, closes the PIN session and keeps the "I am" pick and queued check-ins', async () => {
    const t = setup((m, p) => ({ status: 200, body: p.includes('/leaders/') ? { entries: [] } : {} })); t.open(); t.env.S.page = 'idcheck-edit'; t.draft();
    t.store.set('yap_leader_id', 'l9'); t.store.set('yap_lk_queue', '[1]');
    t.f._IC.data = { leaders: [1] };
    await t.f.pinExit(null);
    expect(t.calls.some((c) => c.m === 'PUT' && c.pin === 'PINTOK')).toBe(true);
    expect([...t.store.keys()].sort()).toEqual(['yap_leader_id', 'yap_lk_queue']);
    expect(t.f._IC.uid).not.toBe('q1'); // the next open starts empty
    expect(t.env.S.page).toBe('leaders');
    expect(t.log).toEqual(['render']);
    expect(t.env.NAV.stack).toEqual([{ p: 'home' }]); // Back goes where Connect was opened from, never into a closed page
  });
  it('Exit with no connection clears the drafts and says how many were lost, with no PIN sheet', async () => {
    const t = setup(() => needPin); t.open(); t.env.S.page = 'idcheck-edit'; t.draft();
    await t.f.pinExit(null);
    expect(t.store.size).toBe(0);
    expect(t.sheet.html).toBe('');
    expect(t.log).toContain('toast Not sent and deleted: 1 ID check.');
  });
  it('Exit leaves the unsent drafts of another login on this phone alone', async () => {
    const t = setup(() => ({ status: 200, body: { entries: [] } })); t.open();
    t.store.set('ysc.ic.o9.e9', '{"leaderId":"l9"}');
    await t.f.pinExit(null);
    expect([...t.store.keys()]).toEqual(['ysc.ic.o9.e9']);
  });
  it('both sign-out paths drop the PIN session', () => {
    expect(extractFn(HTML, '_sessionDrop')).toContain('_viewDrop()'); // which drops the PIN session
    expect(extractFn(HTML, 'doLogout')).toContain('_sessionDrop()');
    expect(extractFn(HTML, '_handleAuthExpired')).toContain('_sessionDrop()');
  });
  it('the bar names the quad leader (escaped), and the group when no name is set; sign-out forgets it', async () => {
    const t = setup(() => ({ status: 200, body: { set: true, name: '<b>Quinn</b> Sample' } })); t.open();
    expect(t.f._pinBarHtml()).toContain('Quad leader: <strong>Junior Girls</strong>');
    await t.f._loadPinSet();
    expect(t.f._pinBarHtml()).toContain('Quad leader: <strong>&lt;b&gt;Quinn&lt;/b&gt; Sample</strong>');
    expect(extractFn(HTML, '_viewDrop')).toContain("_aS.pinName = ''");
  });
  it('the bar with Change PIN and Exit is on every page of a PIN session and on no other login', () => {
    const t = setup(); t.open();
    expect(t.f._pinBarHtml()).toMatch(/Junior Girls[\s\S]*Change PIN[\s\S]*Exit/);
    t.env.S.user = { id: 'o1', role: 'oversight', quad: 'g79' };
    expect(t.f._pinBarHtml()).toBe('');
    for (const n of ['_icFrame', '_icLeaderHtml', '_icEditHtml']) expect(extractFn(HTML, n), n).toContain('_pinBarHtml()');
  });
});

describe('Connect header', () => {
  it('the button shows only to a Junior/Senior login whose group has a PIN, with the module on', () => {
    const on = () => setup();
    expect(on().f._pinBtnHtml()).toContain('Quad leader login');
    let t = on(); t.env._aS.pinSet = false; expect(t.f._pinBtnHtml()).toBe('');
    t = on(); t.env.S.settings.ministryConfig.modules.idChecks = 'off'; expect(t.f._pinBtnHtml()).toBe('');
    for (const role of ['admin', 'oversight', 'leader', 'checkin']) { t = on(); t.env.S.user = { id: 'x', role, quad: 'g79' }; expect(t.f._pinBtnHtml(), role).toBe(''); }
  });
  it('the header reads + Leader, Excel, then the PIN button', () => {
    expect(extractFn(HTML, 'renderConnectView')).toMatch(/cs-acts[\s\S]*>\+ Leader<[\s\S]*>Excel<[\s\S]*_pinBtnHtml\(\)/);
  });
});

describe('Accounts: the quad login holds both the password and the quad leader PIN', () => {
  const q = { id: 'q1', displayName: 'Junior Girls', email: 'juniorgirls', role: 'quad', quad: 'g79', status: 'active' };
  const admin = (reply?: any, pin: string = 'set') => { const t = setup(reply, { id: 'a1', role: 'admin' }); t.env.S.page = 'admin'; t.env._adminData.users = [{ ...q, pin }]; return t; };
  it('the row shows the PIN state and has no button of its own for it', () => {
    const t = admin();
    for (const [pin, text] of [['none', 'PIN not set'], ['set', 'PIN set'], ['locked', 'PIN locked']]) expect(t.f._accRowHtml({ ...q, pin })).toContain(text);
    expect(t.f._accRowHtml({ ...q, role: 'oversight', pin: undefined })).not.toContain('PIN');
    expect((t.f._accRowHtml({ ...q, pin: 'set' }).match(/<button/g) || []).length).toBe(3); // Preview, Edit, Reset password
  });
  it('only the PIN: the password is left alone', async () => {
    const t = admin(undefined, 'locked'); t.f.showSetPassword('q1'); t.type('u-newpin', '2580'); await t.f.submitSetPassword('q1');
    expect(t.calls.map((c) => [c.m, c.p, c.body])).toEqual([['PUT', '/accounts/users/q1/pin', { pin: '2580' }]]);
    expect(t.env._adminData.users[0].pin).toBe('set');
    expect(t.log).toEqual(['accounts', 'toast PIN saved']);
  });
  it('only the password, and both', async () => {
    const t = admin(); t.f.showSetPassword('q1'); t.type('u-newpw', 'sample-pass-1'); await t.f.submitSetPassword('q1');
    expect(t.calls.map((c) => c.p)).toEqual(['/accounts/users/password']);
    expect(t.sheet.html).toContain('Password Updated');
    const b = admin(undefined, 'none'); b.f.showSetPassword('q1'); b.type('u-newpw', 'sample-pass-1'); b.type('u-newpin', '2580'); await b.f.submitSetPassword('q1');
    expect(b.calls.map((c) => c.p)).toEqual(['/accounts/users/q1/pin', '/accounts/users/password']);
    expect(b.sheet.html).toContain('Password Updated');
  });
  it('the PIN saved but the password refused: says both', async () => {
    const t = admin((_m: string, p: string) => (p.endsWith('/pin') ? { status: 200, body: {} } : { status: 400, body: { code: 'BAD_REQUEST', message: 'Sample refusal' } }));
    t.f.showSetPassword('q1'); t.type('u-newpw', 'sample-pass-1'); t.type('u-newpin', '2580'); await t.f.submitSetPassword('q1');
    expect(t.fields['uerr'].innerHTML).toMatch(/PIN saved\. .*Sample refusal/);
  });
  it('the name is on the row and in the sheet, escaped', () => {
    const t = admin(), u = { ...q, pin: 'set', pinName: '"><b>Quinn' };
    expect(t.f._accRowHtml(u)).toContain('Quad leader: &quot;&gt;&lt;b&gt;Quinn');
    expect(t.f._accRowHtml({ ...q, pin: 'set' })).not.toContain('Quad leader');
    t.env._adminData.users = [u]; t.f.showSetPassword('q1');
    expect(t.sheet.html).toContain('id="u-pinname" type="text" maxlength="60" autocomplete="off" value="&quot;&gt;&lt;b&gt;Quinn"');
  });
  it('the name alone: the PIN and its lock stay; unchanged, it is not sent', async () => {
    const t = admin(undefined, 'locked'); t.f.showSetPassword('q1'); t.type('u-pinname', ' Quinn Sample '); await t.f.submitSetPassword('q1');
    expect(t.calls.map((c) => [c.m, c.p, c.body])).toEqual([['PUT', '/accounts/users/q1/pin', { name: 'Quinn Sample' }]]);
    expect(t.env._adminData.users[0]).toMatchObject({ pin: 'locked', pinName: 'Quinn Sample' });
    expect(t.log).toEqual(['accounts', 'toast Name saved']);
    t.f.showSetPassword('q1'); t.type('u-pinname', 'Quinn Sample'); await t.f.submitSetPassword('q1');
    expect(t.calls.length).toBe(1);
  });
  it('the name and the PIN go in one request; a name with no PIN asks for one', async () => {
    const t = admin(undefined, 'none'); t.f.showSetPassword('q1'); t.type('u-pinname', 'Quinn Sample'); await t.f.submitSetPassword('q1');
    expect(t.calls).toEqual([]);
    expect(t.fields['uerr'].innerHTML).toContain('Set a PIN as well as the name');
    t.type('u-newpin', '2580'); await t.f.submitSetPassword('q1');
    expect(t.calls.map((c) => c.body)).toEqual([{ pin: '2580', name: 'Quinn Sample' }]);
    expect(t.log).toContain('toast PIN and name saved');
  });
  it('a retry after a refused password sends neither the PIN nor the name twice', async () => {
    const t = admin((_m: string, p: string) => (p.endsWith('/pin') ? { status: 200, body: {} } : { status: 400, body: { code: 'BAD_REQUEST', message: 'Sample refusal' } }));
    t.f.showSetPassword('q1'); t.type('u-newpw', 'sample-pass-1'); t.type('u-newpin', '2580'); t.type('u-pinname', 'Quinn Sample');
    await t.f.submitSetPassword('q1');
    expect(t.fields['uerr'].innerHTML).toMatch(/PIN and name saved\. .*Sample refusal/);
    await t.f.submitSetPassword('q1');
    expect(t.calls.map((c) => c.p)).toEqual(['/accounts/users/q1/pin', '/accounts/users/password', '/accounts/users/password']);
  });
  it('nothing typed, or one bad value, sends nothing', async () => {
    for (const [pw, pin] of [['', ''], ['short', '2580'], ['sample-pass-1', '25']] as const) {
      const t = admin(); t.f.showSetPassword('q1'); t.type('u-newpw', pw); t.type('u-newpin', pin); await t.f.submitSetPassword('q1');
      expect(t.calls, pw + '|' + pin).toEqual([]);
      expect(t.fields['uerr'].innerHTML).toContain('al-err');
    }
  });
  it('Clear PIN is there only when a PIN is, and clears it', async () => {
    const t = admin(undefined, 'none'); t.f.showSetPassword('q1'); expect(t.sheet.html).not.toContain('Clear PIN');
    const c = admin(undefined, 'locked'); c.f.showSetPassword('q1'); expect(c.sheet.html).toContain('Clear PIN');
    await c.f.clearAccPin('q1');
    expect(c.calls.map((x) => [x.m, x.p])).toEqual([['DELETE', '/accounts/users/q1/pin']]);
    expect(c.env._adminData.users[0]).toMatchObject({ pin: 'none', pinName: '' });
    const n = admin(); n.env._adminData.users = [{ ...q, pin: 'set', pinName: 'Quinn Sample' }]; n.f.showSetPassword('q1');
    expect(n.sheet.html).toContain('>Clear PIN and name<');
    await n.f.clearAccPin('q1'); expect(n.log).toContain('toast PIN and name cleared');
  });
  it('an oversight login resets the shared password only: its rows carry no PIN state, so no PIN field', () => {
    const t = setup(undefined, { id: 'o1', role: 'oversight', quad: null }); t.env._adminData.users = [{ ...q }];
    t.f.showSetPassword('q1');
    expect(t.sheet.html).toContain('u-newpw');
    expect(t.sheet.html).not.toContain('PIN');
  });
  it('another role still has the plain password sheet', () => {
    const t = admin(); t.env._adminData.users = [{ ...q, role: 'oversight', quad: null }]; t.f.showSetPassword('q1');
    expect(t.sheet.html).not.toContain('PIN');
    expect(t.sheet.html).toContain('Set Password');
  });
});

describe('Assign leaders', () => {
  it('a shared login column is headed by its quad leader name, or its group when none is set; same first names get an initial', () => {
    const g = new Function(`const _gradeWord = () => 'Grade'; ${one('_IC_GROUPS')}\n${['esc', '_icJs', '_icTickKeys', '_icRowMeta', '_icGridHtml'].map((n) => extractFn(HTML, n)).join('\n')}\n return _icGridHtml;`)();
    const h: string = g({ rows: [{ id: 'l1', name: 'Sample Dummyton', grades: [11], gender: 'male' }], ticks: [],
      columns: [{ id: 'o1', name: 'Codeman Sample', role: 'oversight', quad: 'b1012' }, { id: 'q4', name: 'Senior Guys', role: 'quad', quad: 'b1012', leaderName: '' },
        { id: 'q2', name: 'Junior Guys', role: 'quad', quad: 'b79', leaderName: 'Quinn <Dummyton>' }, { id: 'q1', name: 'Junior Girls', role: 'quad', quad: 'g79', leaderName: 'Codeman Ree' }] });
    expect([...h.matchAll(/Tick all for ([^"]+)"/g)].map((m) => m[1])).toEqual(['Codeman S', 'Snr Guys', 'Quinn', 'Codeman R']);
    expect(h).toContain('title="Quinn &lt;Dummyton&gt; (Junior Guys)"');
    expect(h).toContain('aria-label="Quinn &lt;Dummyton&gt; (Junior Guys) for Sample Dummyton"');
  });
});
