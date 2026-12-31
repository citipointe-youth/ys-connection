// Perf round 2026-12-26, lane Y3 (PLAN items 12-16). Runs the REAL functions and service worker with stubs.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractFn, extractFnRaw, loadFns, loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml();
const swSrc = readFileSync(join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8');
const sliceTo = (start: string, end: string) => {
  const i = html.indexOf(start);
  if (i < 0) throw new Error('missing ' + start);
  return html.slice(i, html.indexOf(end, i) + end.length);
};
const REAL_API = sliceTo('const API = (() => {', '\n})();');
const REAL_CACHE = sliceTo('const Cache = (() => {', '\n})();');
const SECTION_OF = sliceTo('const SECTION_OF = {', '\n};');
const tick = () => new Promise((r) => setTimeout(r, 0));

/** The real API + Cache over a stub server. */
function apiHarness(serve: (url: string, init: any) => any, bar = { on: 0 }) {
  const calls: { url: string; init: any }[] = [];
  const store: Record<string, string> = { yap_token: 'tok-A' };
  const ended = { n: 0 };
  const env: Record<string, any> = {
    fetch: (url: string, init: any) => { calls.push({ url, init: init || {} }); return Promise.resolve(serve(url, init || {})); },
    localStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } },
    S: { user: null }, _npStart: () => { bar.on++; }, _npDone: () => { bar.on--; }, _errReport: () => {}, _errRoute: () => '', _plainErr: (_m: any, _s: any, _c: any, said: string) => said,
    _validationText: () => null, _handleAuthExpired: () => { ended.n++; }, _moduleOffHit: () => {}, _moduleDisabledRefresh: () => {},
    _lsGet: (k: string) => store[k] ?? null, _isDoor: () => false, _pinTok: () => null, _pinLost: () => {}, render: () => {}, _previewStash: null, _deviceSays: () => ({}),
  };
  const out = new Function(...Object.keys(env), `${SECTION_OF}\n${REAL_CACHE}\n${REAL_API}\nreturn { API, Cache };`)(...Object.values(env));
  return { API: out.API as any, Cache: out.Cache as any, calls, store, ended };
}
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const bad = (status: number) => ({ ok: false, status, statusText: 'no', json: async () => ({ error: 'no' }) });

// ── Item 12: the saved page at once, refreshed behind ──
function swHarness(fetchImpl: () => Promise<any>, cached: any) {
  const handlers: Record<string, any> = {}, puts: any[][] = [], waits: Promise<any>[] = [];
  const self = { addEventListener: (t: string, f: any) => { handlers[t] = f; } };
  const caches = { match: () => Promise.resolve(cached), open: () => Promise.resolve({ put: (k: any, v: any) => { puts.push([k, v]); return Promise.resolve(); } }) };
  new Function('self', 'caches', 'fetch', swSrc)(self, caches, fetchImpl);
  let out: any;
  handlers.fetch({ request: { method: 'GET', url: 'https://x.test/?nav=notices' }, respondWith: (p: any) => { out = p; }, waitUntil: (p: any) => waits.push(p) });
  return { out: out as Promise<any>, puts, waits };
}

describe('item 12 the service worker answers with the saved page at once', () => {
  it('saved copy first, without waiting for the network; the network copy then replaces it under "/"', async () => {
    let land!: (r: any) => void;
    const t = swHarness(() => new Promise((r) => { land = r; }), 'saved');
    expect(await t.out).toBe('saved');
    land({ ok: true, clone: () => 'fresh' });
    await Promise.all(t.waits);
    expect(t.puts).toEqual([['/', 'fresh']]);
  });
  it('nothing saved: the network answer; an error answer is never saved', async () => {
    const net = { ok: true, clone: () => 'c' };
    expect(await swHarness(() => Promise.resolve(net), undefined).out).toBe(net);
    const down = { ok: false, clone: () => 'e' };
    const t = swHarness(() => Promise.resolve(down), 'saved');
    expect(await t.out).toBe('saved');
    await Promise.all(t.waits);
    expect(t.puts).toEqual([]);
  });
});

describe('item 12 /index.html opens from the saved copy too', () => {
  it('the copy is stored under "/" and looked up there, whatever the path or query', async () => {
    for (const url of ['https://x.test/index.html', 'https://x.test/index.html?nav=notices', 'https://x.test/?nav=notices']) {
      const handlers: Record<string, any> = {};
      // only "/" is in the cache, as the worker stores it
      const caches = { match: (k: any) => Promise.resolve(k === '/' ? 'saved' : undefined), open: () => Promise.resolve({ put: () => Promise.resolve() }) };
      new Function('self', 'caches', 'fetch', swSrc)({ addEventListener: (t: string, f: any) => { handlers[t] = f; } }, caches, () => Promise.reject(new Error('offline')));
      let out: any;
      handlers.fetch({ request: { method: 'GET', url }, respondWith: (p: any) => { out = p; }, waitUntil: () => {} });
      expect(await out).toBe('saved');
    }
  });
});

describe('item 12 a release reload never discards typing or a save on its way', () => {
  const idle = (active: any, api?: any) => new Function('document', 'NY', 'S', 'LINK', '_lkQGet', 'API', `${extractFn(html, '_swTyped')}\n${extractFn(html, '_swIdle')}\nreturn _swIdle();`)(
    { activeElement: active, getElementById: () => null, querySelectorAll: () => [] }, { sending: false }, { page: 'students' }, null, () => [], api);
  it('a focused box with text in it holds the reload, a search box too', () => {
    expect(idle({ tagName: 'INPUT', type: 'search', value: 'Sam' })).toBe(false);
    expect(idle({ tagName: 'TEXTAREA', type: 'textarea', value: 'x' })).toBe(false);
    expect(idle({ tagName: 'INPUT', type: 'search', value: '' })).toBe(true);
    expect(idle({ tagName: 'INPUT', type: 'checkbox', value: 'on' })).toBe(true);
    expect(idle({ tagName: 'BUTTON', value: 'x' })).toBe(true);
    expect(idle(null)).toBe(true);
  });
  it('an unsent My car note holds it, even once the 10 s repaint has made the box look untouched', () => {
    const run = (BUS: any) => new Function('document', 'NY', 'S', 'LINK', '_lkQGet', 'BUS', `${extractFn(html, '_swTyped')}\n${extractFn(html, '_swIdle')}\nreturn _swIdle();`)(
      { activeElement: null, getElementById: () => null, querySelectorAll: () => [] }, { sending: false }, { page: 'students' }, null, () => [], BUS);
    const saved = { log: { note: 'Left at 9', savedAt: 's1' } };
    expect(run({ logDraft: { as: 'l1', note: 'Left at 9:15', base: 's1' }, myCar: saved })).toBe(false);
    expect(run({ logDraft: { as: 'l1', note: 'Gate was locked', base: null }, myCar: { log: null } })).toBe(false);
    expect(run({ logDraft: { as: 'l1', note: '', base: 's1' }, myCar: saved })).toBe(false); // clearing the note is an edit too
    expect(run({ logDraft: { as: 'l1', note: 'Left at 9', base: 's1' }, myCar: saved })).toBe(true); // nothing changed
    expect(run({ logDraft: null, myCar: saved })).toBe(true);
  });
  it('a write in flight holds it', async () => {
    let land!: (r: any) => void;
    const h = apiHarness(() => new Promise((r) => { land = r; }));
    expect(h.API.writing).toBe(false);
    const p = h.API.post('/notices', { title: 'x' });
    expect(h.API.writing).toBe(true);
    expect(idle(null, h.API)).toBe(false);
    land(ok({}));
    await p;
    expect(h.API.writing).toBe(false);
  });
  it('a release that took over before the script listened is still noticed', () => {
    expect(html).toContain('<script>window._swCtl = navigator.serviceWorker && navigator.serviceWorker.controller;</script>');
    expect(html).toContain('if (window._swCtl && navigator.serviceWorker.controller !== window._swCtl) _swControllerChange();');
  });
});

const PATHS = ['/overview', '/students', '/leaders', '/connections', '/at-risk', '/trends', '/lifegroups/stats'];
const batches = (h: { calls: { url: string }[] }) => h.calls.filter((c) => c.url.startsWith('/batch')).length;

describe('item 12 the lists are asked for beside the sign-in check', () => {
  const reply = () => ok({ results: { students: [1] } });
  it('the normal prefetch takes the early reply: one request', async () => {
    const h = apiHarness(reply);
    h.API.early(PATHS);
    expect(batches(h)).toBe(1);
    await h.API.batch(PATHS);
    expect(batches(h)).toBe(1);
    expect(h.Cache.get('/students')).toEqual([1]);
    expect(h.calls[0]!.init.headers.Authorization).toBe('Bearer tok-A');
  });
  it('the loading bar shows while the page waits on it', async () => {
    let land!: (r: any) => void;
    const bar = { on: 0 };
    const h = apiHarness(() => new Promise((r) => { land = r; }), bar);
    h.API.early(PATHS);
    expect(bar.on).toBe(0);
    const p = h.API.batch(PATHS);
    expect(bar.on).toBe(1);
    land(reply());
    await p;
    expect(bar.on).toBe(0);
  });
  it('another login on the same phone never gets it', async () => {
    const h = apiHarness((_u, i) => ok({ results: { students: [i.headers.Authorization] } }));
    h.API.early(PATHS);
    h.API.setToken('tok-B');
    await h.API.batch(PATHS);
    expect(batches(h)).toBe(2);
    expect(h.Cache.get('/students')).toEqual(['Bearer tok-B']);
  });
  it('a change made since it was sent means it is not used', async () => {
    const h = apiHarness(reply);
    h.API.early(PATHS);
    h.Cache.del('/students');
    await h.API.batch(PATHS);
    expect(batches(h)).toBe(2);
  });
  it('one left over (an offline start, tried again later) is too old to use', async () => {
    const h = apiHarness(reply);
    vi.useFakeTimers({ toFake: ['Date'] });
    h.API.early(PATHS);
    vi.advanceTimersByTime(30001);
    await h.API.batch(PATHS);
    vi.useRealTimers();
    expect(batches(h)).toBe(2);
  });
  it('an expired sign-in: the early request says nothing; the normal one reports it as before', async () => {
    const h = apiHarness(() => bad(401));
    h.API.early(PATHS);
    await tick(); await tick();
    expect(h.ended.n).toBe(0);
    await h.API.batch(PATHS);
    expect(batches(h)).toBe(2);
    expect(h.calls.filter((c) => c.url === '/auth/renew')).toHaveLength(1); // the normal one tries to renew, once
    expect(h.ended.n).toBe(1);
  });
  it('the flag that allows it goes with the token', () => {
    const h = apiHarness(reply);
    h.store.yap_pf = '1';
    h.API.setToken(null);
    expect(h.store.yap_pf).toBeUndefined();
    expect(extractFn(html, '_initShell')).toMatch(/localStorage\.setItem\('yap_pf', '1'\)[\s\S]*_prefetch\(\);/);
  });
  it('boot asks only with the flag, for exactly the prefetch list, before /auth/me', () => {
    const boot = extractFn(html, 'boot');
    const m = /if \(localStorage\.getItem\('yap_pf'\)\) API\.early\((\[[^\]]*\])\);/.exec(boot);
    expect(m).not.toBeNull();
    expect(boot.indexOf('API.early(')).toBeLessThan(boot.indexOf("API.get('/auth/me')"));
    expect(m![1]).toBe(/API\.batch\((\['\/overview'[^\]]*\])\)/.exec(extractFn(html, '_prefetch'))![1]);
  });
});

// ── Item 13: Connect ──
async function coldConnect(inactive?: Promise<unknown>, boxThere = false) {
  const E: any = { gets: [] as string[], views: 0, inserted: [] as string[] };
  (globalThis as any).__p13 = E;
  E.inactive = inactive;
  E.boxThere = boxThere;
  const f = loadFns(['renderConnect', 'loadConnectData', '_skel'], `var __E = globalThis.__p13;
    var CONNECT_PATHS = ['/students?crossGrade=1', '/leaders', '/connections?crossGrade=1'];
    var S = { page: 'leaders' }; var _aS = { missing: undefined };
    var Cache = { failed: new Set(), get: () => null, getStale: () => null };
    var API = { get: (p) => { __E.gets.push(p); return (p === '/leaders?inactive=1' && __E.inactive) || Promise.resolve([]); } };
    function _revalidateConnect() {} function _loadPinSet() { return Promise.resolve(false); }
    async function _loadMissingLeaders() { _aS.missing = { rows: [1] }; }
    function _missingLeadersHtml() { return '<details>missing</details>'; }
    function renderConnectView() { __E.views++; __E.atView = __E.gets.slice(); }
    function shell(b) { return b; } function setApp() {} function esc(s) { return s; }
    var document = { getElementById: (id) => (id === 'connect-unalloc' || (id === 'missing-leaders' && __E.boxThere) ? { insertAdjacentHTML: (w, h) => __E.inserted.push(w + ' ' + h) } : null) };`, ['renderConnect']);
  await f.renderConnect();
  await tick();
  return E;
}

describe('item 13 Connect', () => {
  it('a first visit draws once: the inactive leaders are read with the lists, the missing leaders are slotted in', async () => {
    const E = await coldConnect();
    expect(E.atView).toContain('/leaders?inactive=1');
    expect(E.views).toBe(1);
    expect(E.inserted).toEqual(['beforebegin <details>missing</details>']);
  });

  it('a box a redraw has already put on the page is not added twice', async () => {
    expect((await coldConnect(undefined, true)).inserted).toEqual([]);
    expect(extractFn(html, '_missingLeadersHtml')).toContain('id="missing-leaders"');
  });
  it('a slow inactive-leaders read holds the first draw one second at most (the fold joins it and repaints)', async () => {
    vi.useFakeTimers();
    try {
      let E: any;
      const done = coldConnect(new Promise(() => {})).then((x) => { E = x; });
      await vi.advanceTimersByTimeAsync(999);
      expect((globalThis as any).__p13.views).toBe(0);
      await vi.advanceTimersByTimeAsync(2);
      expect((globalThis as any).__p13.views).toBe(1);
      await vi.advanceTimersByTimeAsync(5);
      await done;
      expect(E.views).toBe(1);
    } finally { vi.useRealTimers(); }
  });
  it('a scroll thumb is sized when its list comes on screen, not all at once', () => {
    const src = extractFnRaw(html, 'renderConnectView');
    const tail = src.slice(src.indexOf("const lists = document.querySelectorAll('.connect-students');"), src.lastIndexOf('}'));
    const sized: string[] = [], watched: string[] = [];
    let fire!: (es: any[]) => void;
    class IO { constructor(cb: any) { fire = cb; } observe(el: string) { watched.push(el); } unobserve() {} }
    const run = (Obs: any) => new Function('document', 'IntersectionObserver', '_syncConnectThumb', tail)({ querySelectorAll: () => ['a', 'b'] }, Obs, (el: string) => sized.push(el));
    run(IO);
    expect(watched).toEqual(['a', 'b']);
    expect(sized).toEqual([]);
    fire([{ target: 'b', isIntersecting: true }, { target: 'a', isIntersecting: false }]);
    expect(sized).toEqual(['b']);
    sized.length = 0;
    run(undefined);
    expect(sized).toEqual(['a', 'b']);
  });
  it('a scroll bar is not drawn until it has been sized', () => {
    expect(html).toMatch(/^\.connect-students-track\{[^}]*visibility:hidden\}/m);
    const track: any = { style: {}, clientHeight: 100, classList: { contains: () => true }, firstElementChild: { style: {} } };
    new Function('el', `${extractFnRaw(html, '_syncConnectThumb')}\n_syncConnectThumb(el);`)({ nextElementSibling: track, clientHeight: 100, scrollHeight: 300, scrollTop: 0 });
    expect(track.style.visibility).toBe('visible');
  });
});

// ── Items 10 and 13: only rows of a known height are skipped (scripts/check-scroll.mts proves it in a browser) ──
describe('rows are skipped off screen only where their height is known before drawing', () => {
  const rowClass = (s: any, mode: string) => {
    const none = () => '';
    const env = { _lifegroupsOn: () => true, esc: String, L: () => 'Youth', _lgAbbr: () => 'LG', _streamQual: none, icS: none, _contactDot: none, _isBirthdayInWeek: () => false, dncChip: none };
    const studentRow = new Function(...Object.keys(env), `${extractFnRaw(html, 'studentRow')}\nreturn studentRow;`)(...Object.values(env));
    return /^<div class="([^"]*)">/.exec(studentRow(s, mode))![1];
  };
  const kid = { id: 's', firstName: 'Ava', lastName: 'Sample', svcAttended: 10, svcTotal: 10, grpAttended: 10, grpTotal: 10, prevSvcAttended: 10, prevSvcTotal: 10, prevGrpAttended: 10, prevGrpTotal: 10 };
  const long = { ...kid, firstName: 'Aaliyah-Josephine', lastName: 'Dummyton' };
  it('only a one-line row whose name cannot wrap', () => {
    expect(rowClass(kid, 'line')).toBe('srow-w cv');
    expect(rowClass(long, 'line')).toBe('srow-w');
    expect(rowClass(kid, 'reason')).toBe('srow-w'); // two lines: the height varies with the text and the width
    expect(rowClass(long, 'reason')).toBe('srow-w');
  });
  it('the placeholder is the inside height of the row', () => {
    expect(html).toContain('.srow-w.cv{content-visibility:auto;contain-intrinsic-height:auto 44px}');
  });
  it('check-in rows and Connect cards vary with their text, so they are never skipped', () => {
    const skips = html.split('\n').filter((l) => /content-visibility:auto/.test(l) && !l.startsWith('.srow-w') && !/^\s*(\/\*|\*|\/\/)/.test(l));
    expect(skips).toEqual([]);
  });
});

// ── Item 14: Health groups ──
const health = (search: string) => {
  const _sS: any = { search, sel: null };
  const f = new Function('_sS', '_stuView', '_stuSearchable', '_stuFilter', '_hasAttended', 'attendQual', 'AR_SEC', 'esc', 'icEmpty', '_stuEmptyHtml', 'studentListHtml', '_stuMark',
    `${extractFnRaw(html, '_stuResultsHtml')}\n${extractFnRaw(html, '_stuSecFill')}\nreturn { _stuResultsHtml, _stuSecFill };`)(
    _sS, () => 'health', () => [{ firstName: 'Bo', c: 'stable' }, { firstName: 'Abe', c: 'stable' }, { firstName: 'Cy', c: 'stopped' }], (l: any) => l, () => true,
    (x: any) => ({ category: x.c }), [['stable', 'Stable'], ['stopped', 'Stopped']], String, () => '', () => '', (items: any[]) => `<div class="stu-card">${items.map((x) => x.firstName).join(',')}</div>`, () => {});
  return f as { _stuResultsHtml: () => string; _stuSecFill: (d: any) => void };
};
const fold = (open: boolean, key: string) => { const kids: any[] = [{ dataset: { sec: key } }]; return { open, children: kids, firstElementChild: kids[0], insertAdjacentHTML: (_w: string, h: string) => { kids.push(h); } }; };

describe('item 14 closed Health groups are built when opened', () => {
  it('closed groups carry their count and no rows; a search builds them', () => {
    const shut = health('')._stuResultsHtml();
    expect(shut).toContain('<summary class="sh" data-sec="stable">Stable (2)</summary></details>');
    expect(shut).not.toContain('stu-card');
    expect(health('a')._stuResultsHtml()).toContain('<div class="stu-card">Abe,Bo</div>');
  });
  it('opening builds that group, once, sorted', () => {
    const h = health('');
    h._stuResultsHtml();
    const d = fold(true, 'stable');
    h._stuSecFill(d); h._stuSecFill(d);
    expect(d.children.slice(1)).toEqual(['<div class="stu-card">Abe,Bo</div>']);
    const closed = fold(false, 'stopped');
    h._stuSecFill(closed);
    expect(closed.children.length).toBe(1);
  });
  it('a tap, a key or code opening it all fill it: one captured toggle listener', () => {
    expect(html).toContain("document.addEventListener('toggle', (e) => { if (e.target.classList && e.target.classList.contains('stu-sec')) _stuSecFill(e.target); }, true);");
  });
});

// ── Item 15: unchanged replies ──
// The stub server of BUILD.md: an ETag on every list reply; 304 with no body when If-None-Match still matches and Cache-Control is max-age=0.
function etagServer() {
  const data: Record<string, any> = {};
  const serve = (url: string, init: any) => {
    const body = JSON.stringify(data[url] ?? { url, v: 1 }), tag = `W/"${body.length}-${body}"`;
    const h = init.headers || {};
    if (h['If-None-Match'] === tag && h['Cache-Control'] === 'max-age=0') return { ok: false, status: 304, statusText: 'Not Modified', headers: { get: () => tag }, json: async () => { throw new Error('no body'); }, text: async () => '' };
    return { ok: true, status: 200, headers: { get: (k: string) => (k === 'etag' ? tag : null) }, json: async () => JSON.parse(body), text: async () => body };
  };
  return { data, serve };
}
const sent = (h: ReturnType<typeof apiHarness>, n: number) => h.calls[n]!.init.headers['If-None-Match'];

describe('item 15 an unchanged list costs no body', () => {
  it('the second read asks "only if changed" and gives the same data from memory', async () => {
    const srv = etagServer(), h = apiHarness(srv.serve);
    const a = await h.API.fresh('/link/checkin?serviceTime=s1');
    const b = await h.API.fresh('/link/checkin?serviceTime=s1');
    expect(sent(h, 0)).toBeUndefined();
    expect(sent(h, 1)).toMatch(/^W\//);
    expect(h.calls[1]!.init.headers['Cache-Control']).toBe('max-age=0');
    expect(h.calls.every((c) => c.init.cache === 'no-store')).toBe(true); // nothing is kept on the phone by the browser either
    expect(b).toEqual(a);
    expect(b).not.toBe(a);
    srv.data['/link/checkin?serviceTime=s1'] = { v: 2 };
    expect(await h.API.fresh('/link/checkin?serviceTime=s1')).toEqual({ v: 2 });
    expect(await h.API.fresh('/link/checkin?serviceTime=s1')).toEqual({ v: 2 });
  });
  it('dropped on a login change, sign-out and preview (all setToken)', async () => {
    const h = apiHarness(etagServer().serve);
    for (const drop of [() => h.API.setToken('tok-B'), () => h.API.setToken(null)]) {
      await h.API.fresh('/students'); drop(); await h.API.fresh('/students');
      expect(sent(h, h.calls.length - 1)).toBeUndefined();
    }
  });
  it('a reply to the old login is never kept', async () => {
    const srv = etagServer();
    let release!: () => void;
    const h = apiHarness((u, i) => (i.headers.Authorization === 'Bearer tok-A' && !release ? new Promise((ok) => { release = () => ok(srv.serve(u, i)); }) : srv.serve(u, i)));
    const old = h.API.fresh('/students');
    h.API.setToken('tok-B');
    release();
    await old;
    await h.API.fresh('/students');
    expect(sent(h, 1)).toBeUndefined();
  });
  it('a /batch with a failed section is never kept, and drops the copy before it', async () => {
    const srv = etagServer(), h = apiHarness(srv.serve), u = '/batch?sections=students';
    await h.API.fresh(u);
    srv.data[u] = { results: {}, errors: { students: 'Sample failure' } };
    expect(await h.API.fresh(u)).toEqual(srv.data[u]); // the page still gets it
    await h.API.fresh(u);
    expect(sent(h, 2)).toBeUndefined();
    srv.data[u] = { results: { students: [] }, errors: {} };
    await h.API.fresh(u); await h.API.fresh(u);
    expect(sent(h, h.calls.length - 1)).toMatch(/^W\//);
  });
  it('only list reads: never bus or account data; a failed read forgets', async () => {
    const srv = etagServer();
    let fail = false;
    const h = apiHarness((u, i) => (fail ? bad(500) : srv.serve(u, i)));
    for (const u of ['/bus/students', '/admin/accounts', '/id-checks', '/students/abc']) { await h.API.fresh(u); await h.API.fresh(u); expect(sent(h, h.calls.length - 1)).toBeUndefined(); }
    await h.API.fresh('/students');
    fail = true; await expect(h.API.fresh('/students')).rejects.toThrow();
    fail = false; await h.API.fresh('/students');
    expect(sent(h, h.calls.length - 1)).toBeUndefined();
  });
});

// ── Item 16 ──
describe('item 16 one link status request at a time', () => {
  it('two askers share the request in flight; the next one after it asks again; another login never shares', async () => {
    const waiting: ((r: any) => void)[] = [];
    const h = apiHarness(() => new Promise((r) => waiting.push(r)));
    const a = h.API.fresh('/link/status', true), b = h.API.fresh('/link/status', true);
    expect(h.calls.length).toBe(1);
    waiting[0]!(ok({ n: 1 }));
    expect(await a).toEqual({ n: 1 });
    expect(await b).toEqual({ n: 1 });
    await tick();
    const c = h.API.fresh('/link/status', true);
    expect(h.calls.length).toBe(2);
    h.API.setToken('tok-B');
    const d = h.API.fresh('/link/status', true);
    expect(h.calls.length).toBe(3);
    waiting[1]!(bad(500)); waiting[2]!(ok({ n: 3 }));
    await expect(c).rejects.toThrow();
    expect(await d).toEqual({ n: 3 });
  });

  it('asked again after a save, it never joins a read that began before the save ended', async () => {
    const waiting: Record<string, ((r: any) => void)[]> = {};
    const h = apiHarness((url: string) => new Promise((r) => (waiting[url] ??= []).push(r)));
    const before = h.API.fresh('/link/status', true);
    const save = h.API.post('/link/match', {});
    const reads = () => waiting['/link/status']!.length;
    waiting['/link/match']![0]!(ok({}));
    await save;
    const after = h.API.fresh('/link/status', true);
    expect(reads()).toBe(2);
    waiting['/link/status']![0]!(ok({ n: 2 })); waiting['/link/status']![1]!(ok({ n: 1 }));
    expect(await before).toEqual({ n: 2 });
    expect(await after).toEqual({ n: 1 });
  });
});

vi.setConfig({ testTimeout: 10000 });

// ── The admin's "In Elvanto as a leader, not in YS" list is the admin's only ──
describe("the admin's missing-leader list never reaches another login or a preview", () => {
  const list = { rows: [{ personId: 'p1', firstName: 'Ava', lastName: 'Sample', gender: 'female', grade: 9 }] };
  const setup = () => {
    const E: any = { S: { user: { id: 'admin-1', role: 'admin' }, page: 'leaders' }, aS: { missing: undefined }, land: null };
    (globalThis as any).__ml = E;
    const f = loadFns(['_loadMissingLeaders', '_missingLeadersHtml', '_viewDrop'], `var __E = globalThis.__ml; var S = __E.S, _aS = __E.aS, _PE = null;
      var API = { get: () => new Promise((ok) => { __E.land = ok; }) }; function _modOn() { return true; } function esc(s) { return s; } function _icJs(s) { return s; }
      function _missingWhy() { return ''; } function _pinSave() {} function _busLogoutReset() {} function _stuLogoutReset() {} function _npReset() {}`, ['_loadMissingLeaders', '_missingLeadersHtml', '_viewDrop']) as any;
    return { E, f };
  };
  it('only an admin is ever shown it, whatever is in memory', () => {
    const { E, f } = setup();
    E.aS.missing = list;
    expect(f._missingLeadersHtml()).toContain('Ava Sample');
    for (const user of [{ id: 'q', role: 'quad' }, { id: 'o', role: 'oversight' }, null]) { E.S.user = user; expect(f._missingLeadersHtml()).toBe(''); }
  });
  it('dropped on sign-out, login change and preview (_viewDrop)', () => {
    const { E, f } = setup();
    E.aS.missing = list;
    f._viewDrop();
    expect(E.aS.missing).toBeUndefined();
  });
  it('a reply that lands after the login changed is not kept', async () => {
    const { E, f } = setup();
    const p = f._loadMissingLeaders();
    E.S.user = { id: 'q', role: 'quad' };
    f._viewDrop();
    E.land(list);
    await p;
    expect(E.aS.missing).toBeUndefined();
  });
});
