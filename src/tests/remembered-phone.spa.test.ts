// Remembered phones, the page's half: a 401 renews the sign-in once and repeats the request; sign out is final.
// The shipped API, Cache, boot, sign-in, sign-out and session-end functions run together against a stub server. Fictional data.
import { describe, expect, it } from 'vitest';
import { extractFn, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const block = (start: string, end: string) => { const i = HTML.indexOf(start); return HTML.slice(i, HTML.indexOf(end, i) + end.length); };
const SRC = [block('const SECTION_OF = {', '\n};'), block('const Cache = (() => {', '\n})();'), block('const API = (() => {', '\n})();')].join('\n');
const FNS = ['_lsGet', 'boot', 'doLogin', 'doLogout', '_isAuthExpired', '_handleAuthExpired', '_reauthOpen', '_reauthGo', '_reauthDrop', '_onSignalBack', '_iamNewLogin', '_pushAgain', '_signOutMark',
  'submitMustChangePassword', '_noticesOn', '_pinTok', '_pinSave', '_pinLost', '_busFetchMap', '_busLoadPastMap'];

type Reply = { status?: number; body?: any } | 'offline';
type Call = { m: string; p: string; auth?: string; pin?: string; type?: string; body: any };
const tok = (userId: string, n = 1) => Buffer.from(JSON.stringify({ userId, n })).toString('base64url') + '.sig';
const OLD = tok('u1', 1), NEW = tok('u1', 2), OTHER = tok('u2', 1);
const LOGIN = { id: 'u1', role: 'quad', quad: 'g79', email: 'sample' };
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };
const later = () => { let go!: (v?: any) => void; const p = new Promise<any>((r) => { go = r; }); return { p, go }; };

/** `serve` answers everything the default server does not want to: undefined = the default. */
function page(o: { token?: string | null; user?: any; store?: Record<string, string>; typed?: boolean; stash?: any; serve?: (c: Call, n: number) => Reply | undefined | Promise<Reply | undefined>; good?: string[]; renew?: Reply; env?: Record<string, any> } = {}) {
  const calls: Call[] = [], log: string[] = [], els: Record<string, any> = {};
  const store = new Map<string, string>(Object.entries(o.store || {}));
  const token = o.token === undefined ? OLD : o.token;
  if (token) store.set('yap_token', token);
  const good = o.good || [NEW]; // the tokens the server takes
  const fetch = async (p: string, init: any = {}) => {
    const h = init.headers || {};
    const c: Call = { m: init.method || 'GET', p, auth: h.Authorization, pin: h['X-Quad-Pin'], type: h['Content-Type'], body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(c);
    let r = o.serve && (await o.serve(c, calls.filter((x) => x.p === p).length));
    if (r === undefined) {
      if (p === '/auth/renew') r = o.renew ?? { body: { token: NEW, user: LOGIN } };
      else if (p === '/auth/login') r = { body: { token: NEW, user: LOGIN } };
      else if (p === '/auth/logout' || p === '/settings') r = { body: { ok: true } };
      else if (good.some((t) => c.auth === 'Bearer ' + t)) r = { body: p === '/auth/me' ? LOGIN : { path: p } };
      else r = { status: 401, body: { code: 'UNAUTHORIZED' } };
    }
    if (r === 'offline') throw new TypeError('Failed to fetch');
    const status = r.status ?? 200, body = r.body ?? {};
    return { ok: status < 400, status, statusText: 'x', json: async () => body, text: async () => JSON.stringify(body), blob: async () => body, headers: { get: () => null } };
  };
  const el = (id: string) => els[id] ?? null;
  const known: Record<string, any> = {
    S: { user: o.user === undefined ? LOGIN : o.user, page: 'home', settings: { ministryConfig: { modules: { notices: 'on', idChecks: 'on' } } } },
    fetch, localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, String(v)); }, removeItem: (k: string) => { store.delete(k); } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { getElementById: el, createElement: () => ({ style: {}, remove() { delete els.reauth; } }), body: { appendChild: (d: any) => { els[d.id] = d; } }, visibilityState: 'visible', documentElement: { classList: { add() {} } } },
    location: { search: '', pathname: '/' }, navigator: {}, window: {},
    _previewStash: o.stash ?? null, _authExpiring: false, _logoutBusy: false, _icLeaving: false, _bootWaiting: false, _shellReady: false,
    _deviceSays: () => ({ deviceId: 'd1', deviceLabel: 'Phone' }), _isDoor: () => false, _doorName: () => '', _errRoute: () => '', _validationText: () => null,
    _plainErr: (_m: string, _s: number, _c: string, said: string) => said, esc: (s: any) => String(s),
    _swTyped: () => !!o.typed, _setupLeaveAsk: () => false, _lkQGet: () => [], _lkLogoutGuard: async () => true, _lkAsk: async () => true,
    _ikQLogout: async () => 0, _icLogout: async () => 0, _logoutLostText: () => '', _settingsFallback: () => ({}),
    _sessionDrop: () => f._pinSave(null), _viewDrop: () => f._pinSave(null),
    render: () => log.push('render ' + (known.S.user ? known.S.user.id : 'sign-in')), go: (p: string) => log.push('go ' + p), toast: (t: string) => log.push('toast ' + t),
    showPinLogin: () => log.push('PIN asked'), _bootOffline: () => log.push('No connection'), _pushLoginMoved: () => log.push('alerts sent'),
    BUS: {}, _busQs: () => '', FileReader: class { result = ''; onload = () => {}; readAsDataURL(b: any) { this.result = 'data:' + b.path; this.onload(); } },
    ...(o.env || {}),
  };
  const env = new Proxy(known, {
    has: (_t, k) => typeof k === 'string',
    get: (t, k) => (typeof k !== 'string' ? undefined : k in t ? t[k] : k in globalThis ? (globalThis as any)[k] : () => {}),
    set: (t, k, v) => { t[k as string] = v; return true; },
  });
  const f = new Function('__env', `with (__env) { ${FNS.map((n) => extractFn(HTML, n)).join('\n')}\n${SRC}\n return { API, Cache, ${FNS.join(', ')} }; }`)(env) as Record<string, any>;
  const n = (p: string) => calls.filter((c) => c.p === p).length;
  const field = (id: string, value = '') => { els[id] = { value, innerHTML: '', disabled: false, addEventListener() {}, remove() { delete els[id]; } }; return els[id]; };
  return { f, S: known.S, known, calls, log, store, els, n, field };
}
const expired = (t: ReturnType<typeof page>) => t.log.some((x) => x.startsWith('toast Signed out')) || !!t.els.reauth;

describe('a 401 renews the sign-in in the background', () => {
  it('renews once, sending what the phone says as JSON, and repeats the request once with the new token', async () => {
    const t = page();
    expect(await t.f.API.get('/students')).toEqual({ path: '/students' });
    expect(t.calls.map((c) => [c.m, c.p, c.auth])).toEqual([['GET', '/students', 'Bearer ' + OLD], ['POST', '/auth/renew', undefined], ['GET', '/students', 'Bearer ' + NEW]]);
    expect(t.calls[1]).toMatchObject({ type: 'application/json', body: { deviceId: 'd1', deviceLabel: 'Phone' } });
    expect(t.store.get('yap_token')).toBe(NEW);
    expect(t.log).toEqual([]);
  });
  it('a save is repeated with the same body', async () => {
    const t = page();
    await t.f.API.post('/connections', { a: 1 });
    expect(t.calls.filter((c) => c.p === '/connections').map((c) => c.body)).toEqual([{ a: 1 }, { a: 1 }]);
  });
  it('ten 401s together make one renew call; quiet background polls follow the same rule', async () => {
    const t = page();
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => t.f.API.fresh('/x' + i, i % 2 === 0)));
    expect(rs).toHaveLength(10);
    expect(t.n('/auth/renew')).toBe(1);
    expect(t.log).toEqual([]);
  });
  it('a second 401 after a good renew goes to the session handler, with no second renew', async () => {
    const t = page({ good: [] });
    await expect(t.f.API.get('/students')).rejects.toMatchObject({ status: 401 });
    expect([t.n('/auth/renew'), t.n('/students')]).toEqual([1, 2]);
    expect(expired(t)).toBe(true);
  });
  it('a 401 that arrives after the shared renew has finished repeats with the new token and does not renew', async () => {
    const slow = later();
    const t = page({ serve: async (c, n) => { if (c.p === '/b' && n === 1) { await slow.p; return { status: 401 }; } return undefined; } });
    const b = t.f.API.fresh('/b');
    await t.f.API.fresh('/a');
    slow.go();
    expect(await b).toEqual({ path: '/b' });
    expect(t.n('/auth/renew')).toBe(1);
    expect(t.log).toEqual([]);
  });
  it('a later session end renews again: the rule is per request, never a latch', async () => {
    const good = [NEW], t = page({ good });
    await t.f.API.fresh('/a');
    good[0] = tok('u1', 3);
    t.known.fetch = ((was) => async (p: string, i: any) => (p === '/auth/renew' ? { ok: true, status: 200, json: async () => ({ token: good[0], user: LOGIN }) } : was(p, i)))(t.known.fetch);
    expect(await t.f.API.fresh('/b')).toEqual({ path: '/b' });
    expect(t.log).toEqual([]);
  });
  it('a late 401 of an earlier login is not repeated under the next login and does not sign it out', async () => {
    const slow = later();
    const t = page({ serve: async (c) => { if (c.p === '/connections') { await slow.p; return { status: 401 }; } return undefined; } });
    const save = t.f.API.post('/connections', { a: 1 });
    t.f.API.setToken(OTHER); t.S.user = { id: 'u2' };
    slow.go();
    await expect(save).rejects.toMatchObject({ status: 401 });
    expect([t.n('/connections'), t.n('/auth/renew')]).toEqual([1, 0]);
    expect(t.log).toEqual([]);
    expect(t.f.API.token).toBe(OTHER);
  });
  it('the sign-in calls themselves never renew', async () => {
    const t = page({ serve: () => ({ status: 401 }) });
    for (const p of ['/auth/login', '/auth/renew', '/auth/logout']) await t.f.API.post(p, {}).catch(() => {});
    expect(t.calls.map((c) => c.p)).toEqual(['/auth/login', '/auth/renew', '/auth/logout']);
    expect(t.log).toEqual([]);
  });
  it('a sign-out that finished while the renew was out keeps the phone signed out', async () => {
    const slow = later();
    const t = page({ serve: async (c) => { if (c.p === '/auth/renew') await slow.p; return undefined; } });
    const a = t.f.API.fresh('/a').catch((e: any) => e);
    await tick();
    await t.f.doLogout();
    slow.go(); await a;
    expect(t.f.API.token).toBeNull();
    expect(t.store.has('yap_token')).toBe(false);
  });
  it('the saved-list request sent beside /auth/me says nothing and starts no renew of its own', async () => {
    const t = page();
    t.f.API.early(['/students']);
    await t.f.API.get('/auth/me');
    await t.f.API.batch(['/students']);
    expect(t.n('/auth/renew')).toBe(1);
    expect(t.log).toEqual([]);
  });
});

describe('Review Focus 3: no signal or a server error while renewing', () => {
  it.each([['no connection', 'offline'], ['a 500', { status: 500 }], ['a 503', { status: 503 }], ['a 429', { status: 429 }]] as [string, Reply][])('%s: "Can\'t reach the server", the token stays, nobody is signed out', async (_n, renew) => {
    const t = page({ renew, typed: true });
    const e = await t.f.API.get('/students').catch((x: any) => x);
    expect(e.message).toMatch(/^Can't reach the server/);
    expect(e.status).toBeUndefined(); // the queues and drafts read this as "no signal" and keep what they hold
    expect(await t.f.API.renew()).toBe('offline');
    expect(t.store.get('yap_token')).toBe(OLD);
    expect(t.log).toEqual([]);
    expect(t.els.reauth).toBeUndefined();
  });
  it('an older iPhone without AbortSignal.timeout still renews', async () => {
    const t = page({ env: { AbortSignal: {} } });
    expect(await t.f.API.renew()).toBe('ok');
  });
  it('a reply cut off half way counts as no connection', async () => {
    const t = page();
    t.known.fetch = async () => ({ ok: true, status: 200, json: async () => { throw new Error('cut'); } });
    expect(await t.f.API.renew()).toBe('offline');
    expect(t.store.get('yap_token')).toBe(OLD);
  });
  it('the next call after the signal is back renews', async () => {
    let up = false;
    const t = page({ serve: (c) => (c.p === '/auth/renew' && !up ? 'offline' : undefined) });
    await t.f.API.fresh('/a').catch(() => {});
    up = true;
    expect(await t.f.API.fresh('/a')).toEqual({ path: '/a' });
  });
});

describe('a renew the server refuses', () => {
  it.each([401, 403, 404])('%s with nothing typed: sign-in', async (status) => {
    const t = page({ renew: { status } });
    await expect(t.f.API.get('/students')).rejects.toMatchObject({ status: 401 });
    expect(t.S.user).toBeNull();
    expect(t.log).toContain('render sign-in');
    expect(t.store.has('yap_signed_out')).toBe(false); // the person did not sign out
  });
  it('404 (an older server after a rollback) with something typed: the sign-in-again sheet', async () => {
    const t = page({ renew: { status: 404 }, typed: true });
    await expect(t.f.API.get('/students')).rejects.toMatchObject({ status: 401 });
    expect(t.els.reauth.innerHTML).toContain('Sign in again');
    expect(t.S.user).toEqual(LOGIN);
  });
  it('an answer for a different login counts as ended', async () => {
    const t = page({ renew: { body: { token: OTHER, user: { id: 'u2' } } }, good: [OTHER] });
    expect(await t.f.API.renew()).toBe('ended');
    expect(t.f.API.token).toBe(OLD);
    await expect(t.f.API.get('/students')).rejects.toMatchObject({ status: 401 });
    expect(t.calls.some((c) => c.auth === 'Bearer ' + OTHER)).toBe(false);
  });
});

describe('Review Focus 4: Preview is never renewed', () => {
  const stash = { token: NEW, user: { id: 'a1', role: 'admin' } };
  it('a 401 during Preview goes back to the admin session and calls no renew', async () => {
    const t = page({ stash });
    await expect(t.f.API.get('/students')).rejects.toMatchObject({ status: 401 });
    expect(t.n('/auth/renew')).toBe(0);
    expect(t.S.user.id).toBe('a1');
    expect(t.f.API.token).toBe(NEW);
  });
  it('a reload in Preview after the preview token ended keeps the admin token and calls no renew', async () => {
    const t = page({ user: null, stash });
    await t.f.boot();
    expect(t.n('/auth/renew')).toBe(0);
    expect([t.f.API.token, t.store.get('yap_token')]).toEqual([NEW, NEW]);
    expect(t.S.user.id).toBe('a1');
  });
});

describe('the quad leader PIN', () => {
  it('a 401 on /id-checks with a proof stored renews, repeats with the same proof and never asks for the PIN', async () => {
    const t = page({ store: { yap_pin: JSON.stringify({ uid: 'u1', token: 'PROOF' }) } });
    t.S.page = 'idcheck-edit';
    expect(await t.f.API.get('/id-checks')).toEqual({ path: '/id-checks' });
    expect(t.calls.filter((c) => c.p === '/id-checks').map((c) => [c.auth, c.pin])).toEqual([['Bearer ' + OLD, 'PROOF'], ['Bearer ' + NEW, 'PROOF']]);
    expect(t.f._pinTok()).toBe('PROOF');
    expect(t.log).toEqual([]);
  });
});

describe('opening the app', () => {
  it('no saved token: tries renew once and opens signed in', async () => {
    const t = page({ token: null, user: null });
    await t.f.boot();
    expect(t.n('/auth/renew')).toBe(1);
    expect(t.S.user).toEqual(LOGIN);
    expect(t.log).toEqual(['render u1']);
  });
  it.each([['refused', { status: 401 }], ['offline', 'offline'], ['a server error', { status: 500 }]] as [string, Reply][])('no saved token and renew %s: the sign-in page', async (_n, renew) => {
    const t = page({ token: null, user: null, renew });
    await t.f.boot();
    expect(t.n('/auth/renew')).toBe(1);
    expect(t.log).toEqual(['render sign-in']);
  });
  it('an ended saved token: renews and opens signed in', async () => {
    const t = page({ user: null });
    await t.f.boot();
    expect(t.log).toEqual(['render u1']);
    expect(t.store.get('yap_token')).toBe(NEW);
  });
  it('a damaged saved token: renews and opens signed in', async () => {
    const t = page({ user: null, token: 'not a token' });
    await t.f.boot();
    expect(t.log).toEqual(['render u1']);
  });
  it('a saved token and renew offline: "No connection", not sign-in, and the token stays', async () => {
    const t = page({ user: null, renew: 'offline' });
    await t.f.boot();
    expect(t.log).toEqual(['No connection']);
    expect(t.store.get('yap_token')).toBe(OLD);
  });
  it('a saved token whose renew answers for another login counts as ended', async () => {
    const t = page({ user: null, renew: { body: { token: OTHER, user: { id: 'u2' } } }, good: [OTHER] });
    await t.f.boot();
    expect(t.S.user).toBeNull();
    expect(t.log).toContain('render sign-in');
    expect(t.store.has('yap_token')).toBe(false);
  });
});

describe('Review Focus 2: sign out is final', () => {
  const out = { yap_signed_out: '1' };
  it('while the flag is set, renew answers ended with no request (a second tab cannot undo the sign-out)', async () => {
    const t = page({ store: out });
    expect(await t.f.API.renew()).toBe('ended');
    await expect(t.f.API.get('/students')).rejects.toMatchObject({ status: 401 });
    expect(t.n('/auth/renew')).toBe(0);
  });
  it.each([['a saved token', OLD], ['no saved token', null]])('boot with the flag and %s: drops the token, posts the logout, shows sign-in', async (_n, token) => {
    const t = page({ token, user: null, good: [OLD, NEW], store: { ...out, yap_pin: 'x', yap_preview_stash: 'x' }, stash: { token: NEW, user: { id: 'a1' } } });
    await t.f.boot(); await settle();
    expect(t.calls.map((c) => c.p).sort()).toEqual(['/auth/logout', '/settings']);
    expect(t.calls.find((c) => c.p === '/auth/logout')!.type).toBe('application/json');
    expect(t.log).toEqual(['render sign-in']);
    expect([...t.store.keys()]).toEqual([]); // token, PIN proof, preview and (the server said OK) the flag
    expect(t.known._previewStash).toBeNull();
  });
  it.each([['offline', 'offline'], ['a 500', { status: 500 }]] as [string, Reply][])('boot with the flag and the logout failing (%s): sign-in, and the flag stays', async (_n, r) => {
    const t = page({ user: null, store: out, serve: (c) => (c.p === '/auth/logout' ? r : undefined) });
    await t.f.boot(); await settle();
    expect(t.log).toEqual(['render sign-in']);
    expect(t.store.get('yap_signed_out')).toBe('1');
  });
  it('doLogout sets the flag right after the answer, before the drafts are sent; the server OK removes it', async () => {
    const drafts = later(), seen: any[] = [];
    const t = page({ env: { _icLogout: () => { seen.push(t.store.get('yap_signed_out')); return drafts.p; } } });
    const p = t.f.doLogout(); await settle();
    expect(seen).toEqual(['1']);
    expect(t.n('/auth/logout')).toBe(0);
    t.f._onSignalBack(); await settle();
    expect(t.n('/auth/logout')).toBe(0); // the signal coming back does not end the session under the drafts
    drafts.go(0); await p;
    expect(t.n('/auth/logout')).toBe(1);
    expect(t.calls.at(-1)).toMatchObject({ auth: 'Bearer ' + OLD, type: 'application/json' });
    expect(t.store.has('yap_signed_out')).toBe(false);
  });
  it('Stay sets no flag', async () => {
    const t = page({ env: { _lkAsk: async () => false } });
    await t.f.doLogout();
    expect(t.store.has('yap_signed_out')).toBe(false);
  });
  it.each([['offline', 'offline'], ['a 500', { status: 500 }], ['a 401', { status: 401 }]] as [string, Reply][])('doLogout with the logout failing (%s) still shows sign-in and keeps the flag', async (_n, r) => {
    const t = page({ serve: (c) => (c.p === '/auth/logout' ? r : undefined) });
    await t.f.doLogout();
    expect(t.log).toEqual(['render sign-in']);
    expect(t.store.has('yap_token')).toBe(false);
    expect(t.store.get('yap_signed_out')).toBe('1');
  });
  it('Sign out on the sign-in-again sheet sets the flag and posts the logout too', async () => {
    let up = false;
    const t = page({ typed: true, renew: { status: 401 }, serve: (c) => (c.p === '/auth/logout' && !up ? 'offline' : undefined) });
    await t.f.API.get('/students').catch(() => {});
    t.f._reauthDrop(); await settle();
    expect(t.n('/auth/logout')).toBe(1);
    expect(t.store.get('yap_signed_out')).toBe('1');
    expect(t.S.user).toBeNull();
    up = true; t.f._onSignalBack(); await settle(); // and the signal coming back sends it again
    expect(t.n('/auth/logout')).toBe(2);
    expect(t.store.has('yap_signed_out')).toBe(false);
    t.f._onSignalBack(); await settle();
    expect(t.n('/auth/logout')).toBe(2);
  });
  it('a good password sign-in removes the flag, on the page and on the sheet; a refused one does not', async () => {
    for (const where of ['page', 'sheet']) {
      let ok = false;
      const t = page({ store: out, token: null, user: where === 'page' ? null : LOGIN, serve: (c) => (c.p === '/auth/login' && !ok ? { status: 401 } : undefined) });
      for (const id of ['lemail', 'lpw', 'ra-pw']) t.field(id, 'sample');
      for (const id of ['lerr', 'ra-err', 'ra-go', 'reauth']) t.field(id);
      const go = where === 'page' ? t.f.doLogin : t.f._reauthGo;
      await go();
      expect(t.store.get('yap_signed_out'), where).toBe('1');
      ok = true; await go();
      expect(t.store.has('yap_signed_out'), where).toBe(false);
      expect(t.f.API.token, where).toBe(NEW);
    }
  });
  it('a sign-in waits for a logout still on its way: its reply would clear the new cookie', async () => {
    const slow = later();
    const t = page({ store: out, token: null, user: null, serve: async (c) => { if (c.p === '/auth/logout') await slow.p; return undefined; } });
    t.f._onSignalBack(); await settle();
    const p = t.f.API.post('/auth/login', {}); await settle();
    expect(t.n('/auth/login')).toBe(0);
    slow.go(); await p;
    expect(t.calls.map((c) => c.p)).toEqual(['/auth/logout', '/auth/login']);
  });
  it('and no logout is sent again while a sign-in is on its way', async () => {
    const slow = later();
    const t = page({ store: out, token: null, user: null, serve: async (c) => { if (c.p === '/auth/login') await slow.p; return undefined; } });
    const p = t.f.API.post('/auth/login', {}); await settle();
    t.f._onSignalBack(); await settle();
    slow.go(); await p; await settle();
    expect(t.calls.map((c) => c.p)).toEqual(['/auth/login']);
  });
});

describe('alerts after a password sign-in', () => {
  const signIn = async (user: any, store: Record<string, string>) => {
    const t = page({ token: null, user: null, store, serve: (c) => (c.p === '/auth/login' ? { body: { token: NEW, user } } : undefined) });
    t.field('lemail', 'sample'); t.field('lpw', 'x'); t.field('lerr');
    await t.f.doLogin();
    return t.log.filter((x) => x === 'alerts sent').length;
  };
  it('the same login posts its subscription again (the phone has a new record), once', async () => {
    expect(await signIn(LOGIN, { yap_iam_login: 'u1' })).toBe(1);
    expect(await signIn(LOGIN, {})).toBe(1);
  });
  it('a different login still posts it once, not twice', async () => { expect(await signIn(LOGIN, { yap_iam_login: 'u0' })).toBe(1); });
  it('a login that must change its password first posts it after the change (before that the server refuses it, which would turn alerts off)', async () => {
    expect(await signIn({ ...LOGIN, mustChangePassword: true }, { yap_iam_login: 'u1' })).toBe(0);
    const t = page({ user: { ...LOGIN, mustChangePassword: true }, token: NEW });
    for (const id of ['mcp-cur', 'mcp-new', 'mcp-new2']) t.field(id, 'sample-pass');
    t.field('mcperr');
    await t.f.submitMustChangePassword();
    expect(t.log.filter((x) => x === 'alerts sent')).toHaveLength(1);
  });
  it('signing in again on the sheet posts it too', async () => {
    const t = page({ token: null });
    t.field('ra-pw', 'x'); for (const id of ['ra-err', 'ra-go', 'reauth']) t.field(id);
    await t.f._reauthGo();
    expect(t.log.filter((x) => x === 'alerts sent')).toHaveLength(1);
  });
});

describe('the two map images', () => {
  it('renew and repeat like every other call', async () => {
    const t = page();
    expect(await t.f._busFetchMap()).toBe('data:/bus/analysis/map?');
    t.f.API.setToken(OLD);
    await t.f._busLoadPastMap('n1');
    expect(t.known.BUS.pastMaps.n1).toBe('data:/bus/history/n1/map?');
    expect(t.n('/auth/renew')).toBe(2);
    expect(t.log).toEqual([]);
  });
  it('offline while renewing signs nobody out; a refused renew ends the session', async () => {
    const off = page({ renew: 'offline' });
    await expect(off.f._busFetchMap()).rejects.toThrow("Can't reach the server");
    expect(off.log).toEqual([]);
    const gone = page({ renew: { status: 401 } });
    await expect(gone.f._busFetchMap()).rejects.toThrow('Session expired');
    expect(gone.S.user).toBeNull();
  });
});
