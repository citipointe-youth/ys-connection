import './helpers/clock-2026';
import { describe, it, expect, vi } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';
import { buildContainer } from '../container';
import { buildRoutes } from '../api/http/router';
import { BUS_CAR_COLOURS, chipOrder } from '../services/bus-logic';

// A-22: the SPA sends no ?date= (tonight only); busRefresh still needs the local-day helpers.
const TRIP = ['_busToday', '_busLocalNow'];

describe('SPA bus helpers', () => {
  it('_busLocalNow formats phone local time', () => {
    const { _busLocalNow } = loadFns(['_busLocalNow']);
    expect(_busLocalNow(new Date(2026, 9, 9, 19, 5))).toBe('2026-10-09T19:05');
  });
  it('_busSuburb mirrors the server helper', () => {
    const { _busSuburb } = loadFns(['_busSuburb']);
    expect(_busSuburb('24 Wynnum Rd, Carina QLD 4152, Australia')).toBe('Carina');
  });
  it('module hooks exist and no emoji were introduced', () => {
    const html = loadIndexHtml();
    expect(html).toContain('/* ── BUS MODULE ── */');
    const block = html.slice(html.indexOf('/* ── BUS MODULE ── */'), html.indexOf('/* ── END BUS MODULE ── */'));
    expect(/\p{Extended_Pictographic}/u.test(block)).toBe(false);
  });
});

describe('maps links', () => {
  it('one link up to 9 stops; split above; ends follow the car', () => {
    const { _busMapsLinks } = loadFns(['_busMapsLinks']);
    const stops = Array.from({ length: 11 }, (_, i) => ({ address: `${i + 1} A St, Carina`, placeId: null }));
    const links = _busMapsLinks(stops, '1 Church Rd, Carindale', { endsAt: 'church' });
    expect(links.map((l: { label: string }) => l.label)).toEqual(['Stops 1–9', 'Stops 10–11']);
    expect(links[0].url).toContain('origin=1%20Church%20Rd');
    expect(links[1].url).toContain('destination=1%20Church%20Rd');
    const one = _busMapsLinks(stops.slice(0, 3), '1 Church Rd', { endsAt: 'last_drop' });
    expect(one).toHaveLength(1);
    expect(one[0].label).toBe('Start in Google Maps');
    expect(one[0].url).toContain('destination=3%20A%20St');
    // My car (fromHere): no origin, so Google Maps starts from the phone and shows Start.
    const here = _busMapsLinks(stops.slice(0, 3), '1 Church Rd', { endsAt: 'church' }, 'PC', true);
    expect(here[0].url).not.toContain('origin');
    // Two kids at the same house → one stop.
    const sib = _busMapsLinks([{ address: '1 A St', placeId: 'PA' }, { address: '1 A St', placeId: 'PA' }, { address: '2 B St', placeId: 'PB' }], '1 Church Rd', { endsAt: 'church' }, 'PC', true);
    expect(new URL(sib[0].url).searchParams.get('waypoint_place_ids')).toBe('PA|PB');
  });
});

// Review fix round 1, finding 1: busRefresh() must share one in-flight fetch across concurrent
// callers (not fire a fresh /bus/run + /bus/my-car pair per caller), and must repaint whichever
// screen is actually showing Bus data exactly once per load, not once per caller.
describe('busRefresh concurrency (review fix round 1, finding 1)', () => {
  const mk = (page: string, fail = false) => {
    const prelude = `
      let __fetchCalls = 0;
      const BUS = { view: null, myCar: null, version: -1, loading: null, loadingAs: null, failed: false, gen: 0 };
      const S = { page: ${JSON.stringify(page)}, user: { id: 'u1' } };
      const calls = [];
      function getMyLeaderId() { return null; }
      async function _busGet(path) {
        __fetchCalls++;
        await Promise.resolve(); // force a real async gap so concurrency is meaningful
        if (${fail}) throw new Error('boom');
        if (path === '/bus/run') return { run: { version: 7 } };
        return { ok: true };
      }
      function toast(m) { calls.push('toast:' + m); }
      function renderBus() { calls.push('renderBus'); }
      function renderHome() { calls.push('renderHome'); } function _busHomeUpdate() { return false; }
      function _busEditing() { return false; }
      function __state() { return { fetchCalls: __fetchCalls, calls, BUS }; }
    `;
    return loadFns(['busRefresh', ...TRIP], prelude, ['busRefresh', '__state']);
  };

  it('3 concurrent calls share one fetch pair and repaint once', async () => {
    const { busRefresh, __state } = mk('bus');
    await Promise.all([busRefresh(), busRefresh(), busRefresh()]);
    const st = __state();
    expect(st.fetchCalls).toBe(3); // one /bus/run + one /bus/my-car + one /bus/consent/status, not 9
    expect(st.calls.filter((c: string) => c === 'renderBus')).toHaveLength(1);
    expect(st.BUS.loading).toBeNull(); // cleared once the shared fetch settles
    expect(st.BUS.version).toBe(7);
  });

  it('repaints Home (not Bus) when that is the page actually showing', async () => {
    const { busRefresh, __state } = mk('home');
    await busRefresh();
    expect(__state().calls).toEqual(['renderHome']);
  });

  it('a failed load sets BUS.failed and still clears BUS.loading for the next attempt', async () => {
    const { busRefresh, __state } = mk('home', true);
    await busRefresh();
    const st = __state();
    expect(st.BUS.failed).toBe(true);
    expect(st.BUS.loading).toBeNull();
    expect(st.calls).toContain('renderHome');
  });
});

// Review fix round 2, finding 1: a busRefresh() fetch still in flight at logout must not write
// stale BUS.view/BUS.myCar from the previous session, and must not call renderHome()/renderBus()
// against the logged-out DOM (renderLogin() has already replaced #app, which has no #page-main —
// a stale renderHome() there throws). doLogout() bumps BUS.gen and resets S.user/S.page/BUS.view
// synchronously; busRefresh() captures gen at the start and re-checks it after the fetch settles.
describe('busRefresh ignores stale results after logout (review fix round 2, finding 1)', () => {
  const mk = () => {
    const prelude = `
      let __resolvers = [];
      const BUS = { view: null, myCar: null, version: -1, loading: null, loadingAs: null, failed: false, gen: 0 };
      const S = { page: 'home', user: { id: 'u1' } };
      const calls = [];
      function getMyLeaderId() { return null; }
      function _busGet(path) {
        return new Promise((resolve) => {
          __resolvers.push(() => resolve(path === '/bus/run' ? { run: { version: 9 } } : { ok: true }));
        });
      }
      function toast(m) { calls.push('toast:' + m); }
      function renderBus() { calls.push('renderBus'); }
      function renderHome() { calls.push('renderHome'); } function _busHomeUpdate() { return false; }
      function __resolveAll() { const rs = __resolvers; __resolvers = []; rs.forEach((r) => r()); }
      // Mirrors the real doLogout()'s Bus-related lines: bump gen, reset state, log the user out.
      function __logout() { BUS.gen++; BUS.view = null; BUS.myCar = null; BUS.loading = null; BUS.failed = false; S.user = null; S.page = 'home'; }
      function __state() { return { calls, BUS, S }; }
    `;
    return loadFns(['busRefresh', ...TRIP], prelude, ['busRefresh', '__resolveAll', '__logout', '__state']);
  };

  it('a fetch still in flight at logout is dropped: no repaint, no stale BUS.view write', async () => {
    const { busRefresh, __resolveAll, __logout, __state } = mk();
    const pending = busRefresh(); // starts the fetch; _busGet's promises stay unresolved for now
    __logout(); // simulate logout happening before the in-flight fetch settles
    __resolveAll(); // now let the (now-stale) fetch resolve
    await pending;
    const st = __state();
    expect(st.calls).toEqual([]); // neither renderHome() nor renderBus() ran
    expect(st.BUS.view).toBeNull(); // the stale response did not get written
    expect(st.BUS.failed).toBe(false);
  });

  it('a fresh login after logout gets a normal, un-dropped refresh', async () => {
    const { busRefresh, __resolveAll, __logout, __state } = mk();
    const stalePending = busRefresh();
    __logout();
    __state().S.user = { id: 'u2' }; // simulate logging back in before the stale fetch settles
    // A new session starts before the stale fetch is resolved — same ordering as a quick
    // logout/login — and its own busRefresh() must behave completely normally.
    const freshPending = busRefresh();
    __resolveAll();
    await Promise.all([stalePending, freshPending]);
    const st = __state();
    expect(st.BUS.view).toEqual({ run: { version: 9 } });
    expect(st.calls.filter((c: string) => c === 'renderHome')).toHaveLength(1);
  });
});

// Task 4: busRefresh() deduped concurrent callers by returning the in-flight BUS.loading promise
// — but that promise was dispatched (captured getMyLeaderId() at its first await) under the OLD
// identity. Picking a new "I am" while a load is still in flight must not reattach to that stale
// fetch and show the old identity's car.
describe('busRefresh starts a fresh load when the identity changes mid-flight (Task 4)', () => {
  const mk = () => {
    const prelude = `
      let __resolvers = [];
      let __resolverCount = 0;
      let __as = 'L1';
      const BUS = { view: null, myCar: null, version: -1, loading: null, loadingAs: null, failed: false, gen: 0 };
      const S = { page: 'bus', user: { id: 'u1' } };
      const calls = [];
      function getMyLeaderId() { return __as; }
      function _busGet(path) {
        const as = __as; // captured synchronously at dispatch, same as the real _busQs()
        __resolverCount++;
        return new Promise((resolve) => {
          __resolvers.push(() => resolve(path === '/bus/my-car' ? { vehicle: { id: 'car-for-' + as } } : { run: { version: 7 } }));
        });
      }
      function toast(m) { calls.push('toast:' + m); }
      function renderBus() { calls.push('renderBus'); }
      function renderHome() { calls.push('renderHome'); } function _busHomeUpdate() { return false; }
      function _busEditing() { return false; }
      function __setAs(id) { __as = id; }
      function __resolveAll() { const rs = __resolvers; __resolvers = []; rs.forEach((r) => r()); }
      function __state() { return { calls, BUS, resolverCount: __resolverCount }; }
    `;
    return loadFns(['busRefresh', ...TRIP], prelude, ['busRefresh', '__setAs', '__resolveAll', '__state']);
  };

  it('a new "I am" chosen mid-load starts a fresh fetch instead of reattaching to the old one', async () => {
    const { busRefresh, __setAs, __resolveAll, __state } = mk();
    const staleLoad = busRefresh(); // dispatched while getMyLeaderId() returns 'L1'
    __setAs('L2'); // picks a new identity before the first load settles
    __state().BUS.myCar = null; // mirrors the real onchange handler's BUS.myCar = null
    const freshLoad = busRefresh();
    __resolveAll();
    await Promise.all([staleLoad, freshLoad]);
    // Both busRefresh() calls are async functions, so each returns its OWN promise wrapper
    // regardless — the real proof the second call didn't just reattach to the stale fetch is a
    // second /bus/run + /bus/my-car dispatch (6 resolvers total, not 3) landing L2's car.
    expect(__state().resolverCount).toBe(6);
    expect(__state().BUS.myCar).toEqual({ vehicle: { id: 'car-for-L2' } }); // L2's car, not the stale L1 fetch's
  });

  it('two calls under the SAME identity still share one in-flight fetch (no regression)', async () => {
    const { busRefresh, __resolveAll, __state } = mk();
    const a = busRefresh(), b = busRefresh();
    __resolveAll();
    await Promise.all([a, b]);
    expect(__state().resolverCount).toBe(3); // run + my-car + consent status, not two sets
    expect(__state().BUS.myCar).toEqual({ vehicle: { id: 'car-for-L1' } });
  });
});

// C2: phoneLink feeds Bus walk-in names/phones (user-typed) into a double-quoted onclick
// attribute. Only stripping '/\\ (for the JS-string context) left a literal " free to break
// out of the attribute itself — e.g. a first name of a"onmouseover="... — so esc() must also
// run on both interpolated values.
describe('phoneLink escapes both interpolated values for the onclick attribute (C2)', () => {
  it('a name containing a double quote cannot break out of the onclick attribute', () => {
    const { phoneLink } = loadFns(['phoneLink', 'esc', 'fmtPhone']);
    const html = phoneLink('0412345678', 'a"onmouseover="alert(1)');
    const start = html.indexOf('onclick="') + 'onclick="'.length;
    const end = html.indexOf('"', start);
    const attrValue = html.slice(start, end);
    // Without esc(), the first literal " in the name closes the attribute early and the
    // captured value is truncated mid-string instead of running to the real closing ".
    expect(attrValue).toBe(`callPhone('0412345678','a&quot;onmouseover=&quot;alert(1)',false)`);
  });
});

// C1: on a failing load, busRefresh()'s finally used to clear BUS.loading, call renderBus(),
// which (seeing !BUS.view) called busRefresh() again — a hot loop hammering the DB pooler with
// a toast every time. renderBus() must show a retry card instead when BUS.failed is already
// set, and never call busRefresh() itself from that branch.
describe('renderBus shows a retry card instead of hot-looping busRefresh on a failing load (C1)', () => {
  it('a failing load settles once: the retry card renders, and busRefresh is not re-triggered', async () => {
    const prelude = `
      let __fetchCalls = 0;
      const BUS = { view: null, myCar: null, version: -1, loading: null, loadingAs: null, failed: false, gen: 0, pendingRepaint: false };
      const S = { page: 'bus', user: { id: 'u1' } };
      const appHtml = [];
      function getMyLeaderId() { return null; }
      async function _busGet(path) { __fetchCalls++; await Promise.resolve(); throw new Error('boom'); }
      function toast(m) {}
      function setApp(h) { appHtml.push(h); }
      function _busOn() { return true; }
      function _busEditing() { return false; }
      function esc(s) { return String(s); }
      function L(k) { return k; }
      function icEmpty(k) { return ''; }
      function renderHome() {}
      function __state() { return { fetchCalls: __fetchCalls, appHtml, BUS }; }
    `;
    const { renderBus, __state } = loadFns(['renderBus', 'busRefresh', '_skel', ...TRIP], prelude, ['renderBus', '__state']);
    await renderBus();
    const st = __state();
    expect(st.fetchCalls).toBe(3); // run + my-car + consent status — not repeated
    expect(st.BUS.failed).toBe(true);
    expect(st.appHtml[st.appHtml.length - 1]).toContain('Retry');
  });
});

// I5: a background repaint must not steal focus from (and close the on-screen keyboard for) an
// input/textarea/select the leader is actively using, e.g. #bus-q — it defers the repaint via
// BUS.pendingRepaint instead.
describe('busRefresh skips the repaint while a field inside the page is focused (I5)', () => {
  const mk = () => {
    const prelude = `
      const BUS = { view: null, myCar: null, version: -1, loading: null, loadingAs: null, failed: false, gen: 0, pendingRepaint: false };
      const S = { page: 'bus', user: { id: 'u1' } };
      const calls = [];
      function getMyLeaderId() { return null; }
      let __active = null;
      const document = {
        getElementById: (id) => (id === 'page-main' ? { contains: (el) => el === __active } : null),
        get activeElement() { return __active; },
      };
      async function _busGet(path) { return path === '/bus/run' ? { run: { version: 7 } } : { ok: true }; }
      function toast(m) {}
      function renderBus() { calls.push('renderBus'); }
      function renderHome() { calls.push('renderHome'); } function _busHomeUpdate() { return false; }
      function __setActive(tag, type) { __active = tag ? { tagName: tag, type: type || '' } : null; }
      function __state() { return { calls, BUS }; }
    `;
    return loadFns(['busRefresh', '_busEditing', ...TRIP], prelude, ['busRefresh', '__setActive', '__state']);
  };

  it('repaints normally when nothing is focused', async () => {
    const { busRefresh, __state } = mk();
    await busRefresh();
    const st = __state();
    expect(st.calls).toEqual(['renderBus']);
    expect(st.BUS.pendingRepaint).toBe(false);
  });

  it('defers the repaint and flags pendingRepaint while an input inside the page is focused', async () => {
    const { busRefresh, __setActive, __state } = mk();
    __setActive('INPUT');
    await busRefresh();
    const st = __state();
    expect(st.calls).toEqual([]);
    expect(st.BUS.pendingRepaint).toBe(true);
    expect(st.BUS.view).toEqual({ run: { version: 7 } }); // data still refreshed, just not painted
  });

  it('a focused checkbox or radio does not count as editing', async () => {
    for (const type of ['checkbox', 'radio']) {
      const { busRefresh, __setActive, __state } = mk();
      __setActive('INPUT', type);
      await busRefresh();
      expect(__state().calls).toEqual(['renderBus']);
    }
  });
});

// M3: a cancelled New Person sheet must not leave a stale gender pick for the next one.

// Leaders on <car> sheet: the search hides rows but never unticks them, so Save still sends
// every checked leader, including ones filtered out of view.

describe('SPA escaping (final re-review)', () => {
  it('declares esc() exactly once, so the quote-escaping version is the one bound at runtime', () => {
    expect(loadIndexHtml().match(/function esc\(/g)).toHaveLength(1);
  });
});

describe('R2 SPA helpers', () => {
  it('_busAcResolve keeps the place ID only while the text is the picked suggestion', () => {
    const { _busAcResolve } = loadFns(['_busAcResolve']);
    const st = { text: '24 Wynnum Rd, Carina', placeId: 'P1' };
    expect(_busAcResolve(st, ' 24 Wynnum Rd, Carina ')).toBe('P1');
    expect(_busAcResolve(st, '24 Wynnum Rd, Carina East')).toBeNull();
    expect(_busAcResolve(undefined, 'x')).toBeNull();
  });
  it('Maps links carry origin/destination/waypoint place IDs', () => {
    const { _busMapsLinks } = loadFns(['_busMapsLinks']);
    const stops = [{ address: '1 A St', placeId: 'PA' }, { address: '2 B St', placeId: 'PB' }];
    const u = new URL(_busMapsLinks(stops, '1 Church Rd', { endsAt: 'church' }, 'PC')[0].url);
    expect([u.searchParams.get('origin_place_id'), u.searchParams.get('destination_place_id'), u.searchParams.get('waypoint_place_ids')])
      .toEqual(['PC', 'PC', 'PA|PB']);
    const d = new URL(_busMapsLinks(stops, '1 Church Rd', { endsAt: 'last_drop' }, 'PC')[0].url);
    expect([d.searchParams.get('destination_place_id'), d.searchParams.get('waypoint_place_ids')]).toEqual(['PB', 'PA']);
    const e = new URL(_busMapsLinks(stops, '1 Church Rd', { endsAt: 'address', endsAddress: '9 End St', endsPlaceId: 'PE' }, 'PC')[0].url);
    expect(e.searchParams.get('destination_place_id')).toBe('PE');
  });
});

describe('R3 SPA', () => {
  it('server and SPA car colours match (the static map paints routes in them)', () => {
    const m = /const BUS_CAR_COLOURS = (\[[^\]]*\]);/.exec(loadIndexHtml())!;
    expect(JSON.parse(m[1]!.replace(/'/g, '"'))).toEqual(BUS_CAR_COLOURS);
  });
});

// 2026-10-06 round-2 fixes: unpin, lone-girl warning, stale routeMin after a move, locked
// roster edits while Generate is running, and a timed-out/401-aware map load.

describe('busMove clears stale routeMin entries for the affected cars', () => {
  const mk = () => {
    const prelude = `
      const BUS = { view: { riders: [{ id: 'r1', runVehicleId: 'carA' }] }, routeMin: { carA: 10, carB: 20 } };
      const __calls = [];
      async function _busSend(method, path, body) { __calls.push({ method, path, body }); }
      function closeModal() {}
      function toast() {}
      function __state() { return { BUS, calls: __calls }; }
    `;
    return loadFns(['busMove', '_busClearRouteMin'], prelude, ['busMove', '__state']);
  };
  it('busMove clears routeMin for both the old and the new car', async () => {
    const { busMove, __state } = mk();
    await busMove('r1', 'carB');
    const st = __state();
    expect(st.BUS.routeMin.carA).toBeUndefined();
    expect(st.BUS.routeMin.carB).toBeUndefined();
    expect(st.calls[0]).toEqual({ method: 'POST', path: '/bus/riders/r1/move', body: { runVehicleId: 'carB' } });
  });
});



// Task 13: Generate (ours or another device's lock) must not hide the whole search UI —
// only readOnly (a finished run) does. Remove stays hidden while a write would be blocked
// (simplest call, and matches the prior pre-Task-13 behaviour for that one button).


describe('R19-U14 flow S11/S13 wording', () => {
  it('Home tile count is singular for 1 ("1 student · 1 car") and names the car a driver is on (BB-12)', () => {
    const tile = (students: number, cars: number, driving: unknown = null) => loadFns(['_busHomeTile'], `
      const BUS = { view: { riders: Array(${students}).fill({}), summary: { students: ${students}, needCar: 0, seatsLeft: 0 }, driving: ${JSON.stringify(driving)}, vehicles: Array(${cars}).fill({ running: true }) } };
      function _busOn() { return true; } function esc(s) { return String(s); } function icN() { return ''; } function L() { return 'Bus'; }
      function icS() { return ''; } function busRefresh() {}`)._busHomeTile();
    expect(tile(1, 1)).toContain('1 student · 1 car<');
    expect(tile(12, 2)).toContain('12 students · 2 cars<');
    const d = tile(5, 2, { carName: 'Frogs Van', students: 5 });
    expect(d).toContain("You're driving Frogs Van · 5 students<");
    expect(d).toContain("BUS.tab='mycar';go('bus')");
    expect(tile(1, 2, { carName: 'YA Van', students: 1 })).toContain("You're driving YA Van · 1 student<");
  });
});


describe('_busBlockWrite toasts and blocks only while another device holds a lock (Task 13)', () => {
  const mk = (lockBy: string | null, lockUntil: string | null) => {
    const prelude = `
      const BUS = { view: { run: { lockBy: ${JSON.stringify(lockBy)}, lockUntil: ${JSON.stringify(lockUntil)} } } };
      let __msg = null;
      function toast(m) { __msg = m; }
      function __state() { return { msg: __msg }; }
    `;
    return loadFns(['_busBlockWrite'], prelude, ['_busBlockWrite', '__state']);
  };
  it('blocks and toasts while another device holds a live lock', () => {
    const { _busBlockWrite, __state } = mk('Sarah', '2099-01-01T00:00:00.000Z');
    expect(_busBlockWrite()).toBe(true);
    expect(__state().msg).toBe('The cars are being set up. Try again in a moment');
  });
  it('does not block when nothing is locked', () => {
    const { _busBlockWrite, __state } = mk(null, null);
    expect(_busBlockWrite()).toBe(false);
    expect(__state().msg).toBeNull();
  });
});

// B1 (2026-10-20, operator): preferred grades are gone from the vehicle and leader pool sheets.

// Route preview per car (Task 3): reuses My car's own _busMapsLinks helper; hidden for an
// empty car; opens directly for a single link, offers a small sheet for several.

// Task 1: BUS.myCar being null just means it hasn't loaded yet — don't send the leader to a
// setting that's actually fine. Only the genuinely-empty case says to fix Drop home settings.

describe('_busFetchMap times out and handles an expired session (2026-10-06)', () => {
  it('passes an AbortSignal and calls _handleAuthExpired on a 401', async () => {
    const prelude = `
      function _busQs() { return ''; }
      var _lsGet = (k) => (k === 'yap_token' ? 'tok' : null), _previewStash = null, _deviceSays = () => ({});
      ${/^const API = \(\(\) => \{[\s\S]*?^\}\)\(\);/m.exec(loadIndexHtml())![0]}
      let __handled = false;
      function _handleAuthExpired() { __handled = true; }
      const BUS = { version: 1, tab: 'analysis', mapUrl: null };
      const S = { page: 'bus' };
      function renderBus() {}
      let __fetchOpts = null;
      async function fetch(url, opts) { if (url !== '/auth/renew') __fetchOpts = opts; return { status: 401, ok: false }; }
      function __state() { return { handled: __handled, fetchOpts: __fetchOpts, BUS }; }
    `;
    const { _busFetchMap, __state } = loadFns(['_busFetchMap'], prelude, ['_busFetchMap', '__state']);
    await expect(_busFetchMap()).rejects.toThrow('Session expired');
    const st = __state();
    expect(st.handled).toBe(true);
    expect(st.fetchOpts.signal).toBeInstanceOf(AbortSignal);
  });
});


// Task 3: a guest with no prior ride is hard-deleted server-side along with their saved
// address once removed — students are never deleted. The confirm sheet should say so, but
// only for a guest.

// Task 2: turning off (or archiving) a car that currently has riders would bounce them to
// Unassigned — confirm first; skip the confirm when the car is already empty.
describe('busCarOff asks first only when the car has students', () => {
  const mk = (riderCount: number) => loadFns(['busCarOff', '_busRidersOnCar'], `
      const BUS = { view: { vehicles: [{ id: 'rv1', name: 'Van A' }], riders: ${JSON.stringify(Array.from({ length: riderCount }, (_, i) => ({ id: 'r' + i, runVehicleId: 'rv1' })))} } };
      let __modal = null, __sent = [], __toasts = [];
      function esc(s) { return String(s); } function modal(h) { __modal = h; } function closeModal() {} function toast(m) { __toasts.push(m); } function toastErr() {}
      async function _once(k, fn) { return fn(); } async function _busSend(m, p, b) { __sent.push([m, p, b]); }
      function __state() { return { modalHtml: __modal, sent: __sent, toasts: __toasts }; }`, ['busCarOff', '__state']);
  it('with students: a question first, nothing sent until Turn off', async () => {
    const { busCarOff, __state } = mk(3);
    await busCarOff('rv1');
    expect(__state().modalHtml).toContain('Turn off Van A?');
    expect(__state().modalHtml).toContain('Its 3 students go back to Needs a car.');
    expect(__state().sent).toEqual([]);
    await busCarOff('rv1', true);
    expect(__state().sent).toEqual([['PATCH', '/bus/run/vehicles/rv1', { running: false }]]);
    expect(__state().toasts).toEqual(['Van A is off for tonight']);
  });
  it('empty: off at once, no question', async () => {
    const { busCarOff, __state } = mk(0);
    await busCarOff('rv1');
    expect(__state().modalHtml).toBeNull();
    expect(__state().sent).toEqual([['PATCH', '/bus/run/vehicles/rv1', { running: false }]]);
  });
});

describe('busConfirmArchiveVehicle confirms only when the car has riders (Task 2)', () => {
  const mk = (riderCount: number) => {
    const riders = Array.from({ length: riderCount }, (_, i) => ({ id: 'r' + i, runVehicleId: 'rv1' }));
    const prelude = `
      const BUS = { view: { fleet: [{ id: 'v1', name: 'Van A' }], vehicles: [{ id: 'rv1', vehicleId: 'v1' }], riders: ${JSON.stringify(riders)} } };
      function esc(s) { return String(s); }
      let __modal = null, __patched = null;
      function modal(h) { __modal = h; }
      function closeModal() {}
      function toast() {}
      function _busQs() { return ''; }
      async function busRefresh() {}
      const API = { patch: async (url, body) => { __patched = { url, body }; } };
      function __state() { return { modalHtml: __modal, patched: __patched }; }
    `;
    return loadFns(['busConfirmArchiveVehicle', 'busArchiveVehicle', '_busRidersOnCar'], prelude, ['busConfirmArchiveVehicle', '__state']);
  };
  it('confirms when the car has riders, and does not archive yet', () => {
    const { busConfirmArchiveVehicle, __state } = mk(2);
    busConfirmArchiveVehicle('v1');
    expect(__state().modalHtml).toContain('Archive Van A?');
    expect(__state().modalHtml).toContain('Its 2 students go back to Needs a car.');
    expect(__state().patched).toBeNull();
  });
  it('archives immediately when the car is empty', async () => {
    const { busConfirmArchiveVehicle, __state } = mk(0);
    await busConfirmArchiveVehicle('v1');
    expect(__state().modalHtml).toBeNull();
    expect(__state().patched?.url).toContain('/bus/vehicles/v1');
    expect(__state().patched?.body.archived).toBe(true);
  });
});

// Task 10: the "Needs N more leader(s)" chip must show the REAL shortfall to the 2-leader
// minimum, not always "1 more".

// Task 11: coordinators can remove someone else's own car from Car setup.

// Task 12: phone is optional on New Person; when entered it must have >=8 digits (spaces/
// dashes don't count against it).

// Task 14: the server ranks phone matches first and flags them with byPhone — the suggestion
// prompt should call that out.
describe('_busNewPeopleCard shows "same phone" for a byPhone suggestion (Task 14)', () => {
  const mk = (byPhone: boolean) => {
    const prelude = `
      const BUS = { view: { pendingNewPeople: 1 }, pending: [{ id: 'p1', name: 'New Kid', grade: 9, phone: '0412345678',
        createdAt: '2026-10-01T00:00:00.000Z', suggestions: [{ name: 'Jess Tranfake', grade: 9, studentId: 's1', byPhone: ${byPhone} }] }] };
      function esc(s) { return String(s); }
      function icS(k) { return ''; }
      function L(k) { return k; }
    `;
    return loadFns(['_busNewPeopleCard', 'fmtDay'], prelude)._busNewPeopleCard();
  };
  it('adds "— same phone" when the match is by phone', () => {
    expect(mk(true)).toContain('Is this Jess Tranfake (Y9) — same phone?');
  });
  it('omits it for a plain name/grade match', () => {
    expect(mk(false)).toContain('Is this Jess Tranfake (Y9)?');
    expect(mk(false)).not.toContain('same phone');
  });
});

// Task 15: a plain leader can't reach Drop home settings — tell them who to ask instead of sending
// them to a page they have no button for.

// Task 9: Leaders-on-car sheet should use the same sticky Cancel+Save row as Edit vehicle.

// Task 5: the Undo button must not be usable while another device holds the lock.

// Task 5: a refused Not driving tonight says why and re-reads, so a stale screen corrects itself.
it('busCarOff on failure toasts the error and still refreshes', async () => {
  const { busCarOff, __c } = loadFns(['busCarOff', '_busRidersOnCar'], `const BUS = { view: { vehicles: [{ id: 'rv1', name: 'Van A' }], riders: [] } }; let calls = [];
    async function _once(k, fn) { return fn(); } async function _busSend() { throw new Error('boom'); } function toastErr(m) { calls.push('toast:' + m); } async function busRefresh() { calls.push('busRefresh'); } function __c() { return calls; }`, ['busCarOff', '__c']);
  await busCarOff('rv1');
  expect(__c()).toEqual(['toast:boom', 'busRefresh']);
});
describe('How to use (2 Jan 2027)', () => {
  const mk = (o: { phone?: boolean; seen?: boolean; sheet?: boolean } = {}) => loadFns(['_busHowToHtml', 'busHowTo', '_busHowToFirst', '_busKChip', '_busShortName', 'esc'], `
    let __m = [], __r = 0; const S = { page: 'bus' }; const st = ${o.seen ? "{ yap_bus_howto: '1' }" : '{}'};
    const localStorage = { getItem: (k) => st[k] || null, setItem: (k, v) => { st[k] = v; } }; const document = { querySelector: () => (${!!o.sheet} ? {} : null) };
    function matchMedia() { return { matches: ${o.phone !== false} }; } function modal(h, cb) { __m.push([h, cb]); } function icS() { return ''; } function _busCarColour() { return '#000'; } function renderBus() { __r++; }
    function setTimeout(fn) { fn(); } function __s() { return { m: __m, r: __r }; }`, ['busHowTo', '_busHowToFirst', '__s']);
  it('opens once on a phone, then only from the button; closing it lets "Who are you?" follow', () => {
    const f = mk(); f._busHowToFirst(); f._busHowToFirst();
    expect(f.__s().m).toHaveLength(1);
    f.__s().m[0][1](); expect(f.__s().r).toBe(1);
    f.busHowTo(); expect(f.__s().m).toHaveLength(2);
  });
  it('never on a wide screen, when already seen, or over an open sheet', () => {
    for (const o of [{ phone: false }, { seen: true }, { sheet: true }]) { const f = mk(o); f._busHowToFirst(); expect(f.__s().m).toHaveLength(0); }
  });
  it('six steps, adding students first and driving fourth; the pictures cannot be tapped and are hidden from screen readers', () => {
    const f = mk(); f.busHowTo(); const h = f.__s().m[0][0];
    expect(h.match(/<li>/g)).toHaveLength(6); expect(h.match(/class="how-pic" inert aria-hidden="true"/g)).toHaveLength(6); expect(h.match(/how-tap/g)).toHaveLength(6);
    for (const w of ["I'm driving tonight", 'Add a car', 'Log &amp; navigate', 'Got it']) expect(h).toContain(w);
    const at = ['add a student', 'Add a car', 'move a student', 'driving tonight', 'navigate', 'when they are home'].map((w) => h.indexOf(w)); expect(at).toEqual([...at].sort((x, y) => x - y)); expect(at[0]).toBeGreaterThan(-1);
  });
});

// Task 7: a run vehicle's endsAt/endsAddress can differ from the fleet default as a
// tonight-only override — Edit vehicle must pre-fill from THAT, not silently show (and risk
// reverting) the fleet default, and start the checkbox checked.

// Task 8: the header Analysis button gets an active/pressed style, and the analysis body
// gets a quick way back to Routes.

// Task D (owner, 2026-10-08): "No address" (addressId missing) vs the pre-existing "No map pin"
// (an address Google can't locate) — both leave a rider out of Generate, but only the chip text
// differs, and "No address" takes priority since placeId is also null in that case.

// Task A (owner, 2026-10-08): "Edit my car" — reorder (↑/↓) and two-tap remove, saved via
// POST /bus/run/my-car/stops.

// Task C (owner, 2026-10-08): two-tap trash on a "Past riders" row.

// Task D (owner, 2026-10-08): deleting the CURRENT address reopens the edit sheet (the server
// unassigned the rider); a non-current delete just removes its row, as before.

describe('past history helpers', () => {
  it('_busPeople aggregates per person, skips not-riding, flags regular/new/guest', () => {
    const { _busPeople } = loadFns(['_busPeople']);
    const r = (date: string, studentId: string | null, guestId: string | null, extra = {}) =>
      ({ date, studentId, guestId, name: studentId ?? guestId, kind: studentId ? 'student' : 'guest', notRiding: false, ...extra });
    const rides = [r('2026-10-02', 's1', null), r('2026-09-25', 's1', null), r('2026-10-02', null, 'g1'),
      r('2026-09-25', 's2', null, { notRiding: true }), r('2026-06-01', 's3', null)];
    const p = _busPeople(rides, 2, '2026-10-09');
    expect(p.map((x: any) => x.key)).toEqual(['s1', 'g1', 's3']);
    expect(p[0]).toMatchObject({ rides: 2, first: '2026-09-25', last: '2026-10-02', regular: true, isNew: true });
    expect(p[1].guest).toBe(true);
    expect(p[2].isNew).toBe(false);
  });
  it('_busPastIso combines night date and time, blank is null, pre-6am rolls over', () => {
    const { _busPastIso } = loadFns(['_busPastIso']);
    expect(_busPastIso('2026-10-02', '')).toBeNull();
    const d = new Date(_busPastIso('2026-10-02', '21:15'));
    expect([d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2, 21, 15]);
    expect(new Date(_busPastIso('2026-10-02', '00:30')).getDate()).toBe(3);
  });
});



// BUS-1 Trip logging (operator 2026-10-18, RULINGS Session 2).

// R19-L3 (lane A server: GET /bus/run/version follows ?date=, never creates a run).


describe('BUS-1 Past + export mark trips', () => {
  const prelude = `
    const BUS = { histErr: '', histSub: 'nights', histPeople: [], hist: { rides: [], nights: [
      { id: 'w', date: '2026-10-14', trip: true, riders: 1, cars: 1 }, { id: 'f', date: '2026-10-09', trip: false, riders: 4, cars: 2 }] } };
    function esc(s) { return String(s); } function icS() { return ''; } function icEmpty() { return ''; } function progBar() { return ''; }
    function _busByRun() { return {}; } function _busNotLogged() { return 0; } function _busHDate(d) { return d; }
    let __chart = null; function colChart(r) { __chart = r; return ''; }
    function statCard(v) { return 'STAT:' + v.join('|'); } function __c() { return __chart; }`;
  it('the Nights list chips a trip; Nights / Avg riders / chart count bus nights only', () => {
    const f = loadFns(['_busHistHtml'], prelude, ['_busHistHtml', '__c']);
    const html = f._busHistHtml();
    expect(html.match(/>Trip</g)).toHaveLength(1);
    expect(html).toContain('STAT:1|4|');
    expect(f.__c().map((x: any) => x.id)).toEqual(['f']);
  });
  it('review E2: a trip row never says "not logged"; with no bus nights the 0/0/0/0 stats are hidden', () => {
    const pre2 = prelude.replace('function _busNotLogged() { return 0; }', 'function _busNotLogged() { return 2; }');
    const html = loadFns(['_busHistHtml'], pre2, ['_busHistHtml'])._busHistHtml();
    expect(html.match(/drop-offs not ticked/g)).toHaveLength(1); // the Fri bus night only (step 7: not "not logged" beside Car log saved)
    expect(html).not.toContain('not logged');
    const onlyTrips = pre2.replace("{ id: 'f', date: '2026-10-09', trip: false, riders: 4, cars: 2 }", '');
    expect(loadFns(['_busHistHtml'], onlyTrips, ['_busHistHtml'])._busHistHtml()).not.toContain('STAT:');
  });
  it('busLoadHist feeds _busPeople bus-night rides and the bus-night count', async () => {
    const pre = `const BUS = {}; let __args = null;
      async function _busGet() { return { nights: [{ id: 'w', trip: true }, { id: 'f', trip: false }, { id: 'g', trip: false }],
        rides: [{ runId: 'w', name: 'A' }, { runId: 'f', name: 'B' }] }; }
      function _busPeople(r, n) { __args = [r.map((x) => x.runId), n]; return []; } function _busLocalNow() { return '2026-10-18T10:00'; }
      function __a() { return __args; }`;
    const f = loadFns(['busLoadHist'], pre + ' function __b() { return BUS; }', ['busLoadHist', '__a', '__b']);
    await f.busLoadHist();
    expect(f.__a()).toEqual([['f'], 2]);
    expect([...f.__b().histTrip]).toEqual(['w']); // R19-S3: the one trip-id set, reused by the export
  });
});

// BUS-2 (charter bus, 2026-10-18): Car setup — bus kind on the vehicle sheet and the card.
describe('BUS-2 Car setup', () => {
  // rel19 C1: the server reads a missing kind as 'car', so EVERY vehicle write must carry it or a bus is demoted.
  it('every PATCH of an existing bus carries kind (edit, tonight-only edit, archive)', async () => {
    const fleet = [{ id: 'v1', name: 'Charter', kind: 'bus', seats: 20, plate: null, prefGrades: [], endsAt: 'address', endsAddress: '9 Hall St', endsPlaceId: 'P' }];
    const run = async (tonight: boolean, fn = 'busSaveVehicle') => {
      const f = loadFns(['busSaveVehicle', 'busArchiveVehicle', '_once', '_reqId'], `const _inFlight = new Set(); function _lkUuid() { return 'u'; }
        const els = { 've-name': { value: 'Charter' }, 've-plate': { value: '' }, 've-seats': { value: '20' }, 've-ends': { value: 'address' }, 've-bus': { checked: true }, 've-tonight': { checked: ${tonight} } };
        const document = { getElementById: (id) => els[id] || null, querySelectorAll: () => [] };
        const BUS = { view: { fleet: ${JSON.stringify(fleet)}, vehicles: [{ id: 'rv1', vehicleId: 'v1' }] } };
        let __c = [];
        function _busAcValue() { return { address: '1 New St', placeId: 'Q' }; }
        function _busQs() { return ''; }
        const API = { patch: async (u, b) => { __c.push([u, b]); return { id: 'v1' }; } };
        async function _busSend(m, u, b) { __c.push([u, b]); }
        async function busRefresh() {}
        function closeModal() {}
        function toast() {}
        function __calls() { return __c; }`, ['busSaveVehicle', 'busArchiveVehicle', '__calls']);
      await f[fn]('v1');
      return f.__calls().filter(([u]: [string]) => u.startsWith('/bus/vehicles/'));
    };
    for (const calls of [await run(false), await run(true), await run(false, 'busArchiveVehicle')]) {
      expect(calls).toHaveLength(1);
      expect(calls[0][1].kind).toBe('bus');
    }
  });
});

// BUS-2: "Bus drop off: <address>" in the address picker (only while a bus runs) + rider labels.

// BUS-2: bus on Assign, the Move sheet, Maps links and My car.
describe('BUS-2 assign + move + maps', () => {
  it('_busMapsLinks: a bus is one stop (church → drop-off)', () => {
    const { _busMapsLinks } = loadFns(['_busMapsLinks']);
    const stops = [1, 2, 3].map(() => ({ address: '9 Hall St, Carina', placeId: 'P_hall' }));
    const links = _busMapsLinks(stops, '1 Church St', { kind: 'bus', endsAt: 'address', endsAddress: '9 Hall St, Carina', endsPlaceId: 'P_hall' }, 'P_ch');
    expect(links).toHaveLength(1);
    expect(links[0].url).toContain('destination=9%20Hall'); expect(links[0].url).not.toContain('waypoints=');
    expect(links[0].url).toContain('origin=1%20Church');
  });
  const mkStubs = `
    function esc(s) { return String(s); }
    function icS(k) { return k; }
    function _busSuburb(a) { return a; }
    function _busChipRow() { return ''; } function _busConsentChip() { return ''; } function _busConsentHintHtml() { return ''; } function _busConsentStatusHtml() { return ''; }
    function _busPinChip() { return ''; }
    function _busCarColour() { return '#000'; }
    function _busPinnedIcon() { return ''; }
    function _busRoutesHead() { return ''; }
    function _busUndoBar() { return ''; }`;
  const bus = (over: any = {}) => ({ id: 'rv1', name: 'Charter', vehicleId: 'v1', kind: 'bus', running: true, colourIndex: 0, capacity: 1, leaderNames: [],
    eligibility: { female: false, male: true, unknown: false }, locked: false, needsFemaleLeader: true, ...over });
  const routes = (vehicles: any[]) => {
    const v = { run: { readOnly: false }, canCoordinate: true, vehicles,
      riders: [{ id: 'r1', runVehicleId: 'rv1', gender: 'female', placeId: 'P' }, { id: 'r2', runVehicleId: 'rv1', gender: 'female', placeId: 'P' }] };
    return loadFns(['_busRoutesHtml', '_busBusChips', '_busGradeChip', '_busWhere'], `${mkStubs}\nconst BUS = { view: ${JSON.stringify(v)}, routeMin: {} };`)._busRoutesHtml();
  };
  const move = (vehicles: any[]) => {
    const { busMoveSheet, __state } = loadFns(['busMoveSheet'], `
      const BUS = { view: { riders: [{ id: 'r1', name: 'Amy', gender: 'female' }, { id: 'r2', runVehicleId: 'rv1' }], vehicles: ${JSON.stringify(vehicles)} } };
      function esc(s) { return String(s); }
      function _busCarColour(i) { return '#000'; }
      let __captured = '';
      function modal(h) { __captured = h; }
      function __state() { return __captured; }`, ['busMoveSheet', '__state']);
    busMoveSheet('r1');
    return __state() as string;
  };
});

// rel19 C1: the Bus header names the day you're looking at — the trip's day on Trip logging.



// Review leftover: behaviour pin for the Past export "Type" column (the old test only matched source text).
describe('busExportHist Type column', () => {
  it('labels a trip night and its rides "Trip", a bus night "Drop home night"', async () => {
    const prelude = `
      const sheets = {};
      const XLSX = { utils: { aoa_to_sheet: (aoa) => ({ aoa, '!ref': 'A1:A1' }), decode_range: () => ({ s: { c: 0 }, e: { c: -1 } }),
        encode_cell: () => 'A1', book_new: () => ({}), book_append_sheet: (wb, ws, name) => { sheets[name] = ws.aoa; } }, writeFile: () => {} };
      const _ensureXlsx = async () => {}; const toast = () => {}; const _busLocalNow = () => '2026-10-18T10:00';
      const BUS = { histPeople: [], histTrip: new Set(['r1']), hist: {
        nights: [{ id: 'r1', date: '2026-10-14', trip: true, leaders: [] }, { id: 'r2', date: '2026-10-16', trip: false, leaders: [] }],
        rides: [{ runId: 'r1', date: '2026-10-14', name: 'Jess Tranfake', leaders: [] }, { runId: 'r2', date: '2026-10-16', name: 'Sam Leefake', leaders: [] }] } };`;
    const { busExportHist, sheets } = loadFns(['busExportHist', '_busByRun', '_busNotLogged', '_busFmtTime'], prelude, ['busExportHist', 'sheets']);
    await busExportHist();
    expect(sheets.Nights.slice(1).map((r: unknown[]) => [r[0], r[1]])).toEqual([['Trip', '2026-10-14'], ['Drop home night', '2026-10-16']]);
    expect(sheets.Rides.slice(1).map((r: unknown[]) => [r[0], r[2]])).toEqual([['Trip', 'Jess Tranfake'], ['Drop home night', 'Sam Leefake']]);
  });
});

// L7 T9 (VA-B1): Routes with no church, or nobody placed, makes no failed request and says why.

// L7 T10 (G2-1/2/3/11/12, review S2, Review Focus 1/3): My car's Car log card and Dropped elsewhere.



// L7 T11 (G2-9, review S2): car logs in Past and "My past car logs" on My car.
describe('L7 T11 Past car logs', () => {
  const T = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const past = (logs: string, rides?: string) => loadFns(['busPastNight', '_busRideRow', '_busLogLines', '_busWarnText', '_busShortName', '_busFmtTime', 'esc'], `
    let __m = ''; function modal(h) { __m = h; } function icS() { return '[!]'; } function _busCarColour() { return '#000'; }
    function _busNotLogged() { return 0; } function _busHDate(d) { return d; } function _busPastMapHtml() { return ''; } function fmtDay(d) { return d; }
    function _busGradeChip() { return ''; } function _busSuburb(a) { return a || ''; }
    const BUS = { hist: { canEdit: false, nights: [{ id: 'n1', date: '2026-12-04', trip: false, riders: 1, cars: 2, seats: 8, edits: [] }],
      rides: ${rides || "[{ runId: 'n1', riderId: 'x1', name: 'Sample Dummyton', runVehicleId: 'A', car: 'Van A', stop: 1, droppedAt: null, droppedElsewhere: 'At <b>Nan' }]"},
      logs: ${logs} } };
    function __m_() { return __m; }`, ['busPastNight', '_busRideRow', '__m_']);
  const logA = (over = '') => `{ runId: 'n1', date: '2026-12-04', runVehicleId: 'A', car: 'Van A', leaders: [], loggedAt: '2026-12-04T09:00:00Z', loggedBy: 'Amy <i>',
    savedAt: '2026-12-04T09:00:30Z', savedBy: 'Amy <i>', note: 'Note <img>', warnings: [{ kind: 'consent', name: 'Sample Dummyton', note: 'rang <b>' }, { kind: 'alone', name: null, note: null }] ${over} }`;
  it('a logged car: saved line, notes, warnings with notes, all escaped; no "changed" within a minute', () => {
    const f = past(`[${logA()}]`); f.busPastNight('n1'); const m = f.__m_();
    expect(m).toContain(`Car log saved ${T('2026-12-04T09:00:00Z')} by Amy &lt;i&gt;`);
    expect(m).not.toContain('changed');
    expect(m).toContain('Note &lt;img&gt;');
    expect(m).toContain('No drop home consent 2026: Sample Dummyton · rang &lt;b&gt;');
    expect(m).toContain('1 leader alone with 1 student');
    expect(m).not.toContain('<img'); expect(m).not.toContain('<i>');
  });
  it('"changed {time} by {savedBy}" when saved again over a minute later by someone else', () => {
    const f = past(`[${logA(", savedAt: '2026-12-04T09:20:00Z', savedBy: 'Bo'")}]`); f.busPastNight('n1');
    expect(f.__m_()).toContain(`changed ${T('2026-12-04T09:20:00Z')} by Bo`);
  });
  it('an unlogged car says "No car log"; a logged car with no riders left still shows', () => {
    const f = past(`[{ runId: 'n1', date: '2026-12-04', runVehicleId: 'A', car: 'Van A', leaders: [], loggedAt: null, loggedBy: null, savedAt: null, savedBy: null, note: '', warnings: [] },
      ${logA(", runVehicleId: 'B', car: 'Van B'")}]`); f.busPastNight('n1'); const m = f.__m_();
    expect(m).toContain('No car log');
    expect(m).toContain('Van B');
  });
  it('_busRideRow shows "Dropped elsewhere: {note}" escaped', () => {
    const f = past('[]'); f.busPastNight('n1');
    expect(f.__m_()).toContain('Dropped elsewhere: At &lt;b&gt;Nan');
  });
  it('the export rides sheet has a "Dropped elsewhere" column', async () => {
    const { busExportHist, sheets } = loadFns(['busExportHist', '_busByRun', '_busNotLogged', '_busFmtTime'], `
      const sheets = {};
      const XLSX = { utils: { aoa_to_sheet: (aoa) => ({ aoa, '!ref': 'A1:A1' }), decode_range: () => ({ s: { c: 0 }, e: { c: -1 } }),
        encode_cell: () => 'A1', book_new: () => ({}), book_append_sheet: (wb, ws, name) => { sheets[name] = ws.aoa; } }, writeFile: () => {} };
      const _ensureXlsx = async () => {}; const toast = () => {}; const _busLocalNow = () => '2026-10-18T10:00';
      const BUS = { histPeople: [], histTrip: new Set(), hist: { nights: [{ id: 'r2', date: '2026-10-16', leaders: [] }],
        rides: [{ runId: 'r2', date: '2026-10-16', name: 'Sam Codeman', leaders: [], droppedElsewhere: 'At Nan' }] } };`, ['busExportHist', 'sheets']);
    await busExportHist();
    const head = sheets.Rides[0] as string[], i = head.indexOf('Dropped elsewhere');
    expect(i).toBeGreaterThan(-1);
    expect(sheets.Rides[1][i]).toBe('At Nan');
  });
});

describe('L7 T11 My past car logs', () => {
  const mk = (myLogs: string, open: boolean, me = 'L1') => loadFns(['_busMyLogsSection', 'busMyLogsToggle', '_busMyLogsLoad', 'busMyLogSheet', '_busLogLines', '_busFmtTime', 'esc'], `
    const BUS = { myLogs: ${myLogs}, myLogsOpen: ${open} };
    let __gets = [], __m = '', __r = 0;
    function getMyLeaderId() { return '${me}'; } function icS() { return ''; } function progBar() { return '<!--loading-->'; } function fmtDay(d) { return d; }
    async function _busGet(p) { __gets.push(p); return { logs: [{ runId: 'n1', date: '2026-12-04', runVehicleId: 'A', car: 'Van A', leaders: [], loggedAt: null, loggedBy: null,
      savedAt: null, savedBy: null, note: '', warnings: [], trip: false, riders: [{ name: 'Sample <i>', grade: 9, droppedAt: null, droppedElsewhere: 'Nan' }] }] }; }
    function renderBus() { __r++; } function modal(h) { __m = h; }
    function __s() { return { BUS, gets: __gets, m: __m, r: __r }; }`, ['_busMyLogsSection', 'busMyLogsToggle', 'busMyLogSheet', '__s']);
  it('closed: one collapsed details "My past car logs" and no fetch', () => {
    const f = mk('null', false); const h = f._busMyLogsSection();
    expect(h.match(/<details class="card bus-allcars"/g)).toHaveLength(1);
    expect(h).toContain('My past car logs');
    expect(h).not.toContain(' open');
    expect(f.__s().gets).toEqual([]);
  });
  it('opening fetches once, tagged with the "I am"; rows show date, car, riders and "No car log"; the sheet is read-only', async () => {
    const f = mk('null', false);
    f.busMyLogsToggle(true); f.busMyLogsToggle(true);
    await new Promise((r) => setTimeout(r, 0));
    const s = f.__s();
    expect(s.gets).toEqual(['/bus/my-logs']);
    expect(s.BUS.myLogs.as).toBe('L1');
    expect(s.BUS.myLogs.logs).toHaveLength(1);
    const h = f._busMyLogsSection();
    expect(h).toContain('2026-12-04 · Van A · 1 student');
    expect(h).toContain('No car log');
    expect(h).toContain('busMyLogSheet(0)');
    f.busMyLogSheet(0); const m = f.__s().m;
    expect(m).toContain('Sample &lt;i&gt;');
    expect(m).toContain('Dropped elsewhere: Nan');
    expect(m).not.toMatch(/<input|<textarea/);
  });
  it('empty: "No past car logs."', () => {
    expect(mk("{ as: 'L1', logs: [] }", true)._busMyLogsSection()).toContain('No past car logs.');
  });
  it('review S2: logs tagged with another "I am" are not shown and are fetched again exactly once', () => {
    const f = mk("{ as: 'L1', logs: [{ date: 'OLD', car: 'Old car', riders: [], loggedAt: null, warnings: [] }] }", true, 'L2');
    const h = f._busMyLogsSection(); f._busMyLogsSection();
    expect(h).not.toContain('Old car');
    expect(f.__s().gets).toEqual(['/bus/my-logs']);
  });
});

// L7 T12 (G2-5, G2-10, G2-8, F-20): the door's "Lift home tonight?" popup. No caller until Task 14.
describe('L7 T12 lift popup', () => {
  const mk = (o: { on?: boolean; ids?: string[]; ask?: boolean; getFail?: boolean; postFail?: boolean; postErr?: string } = {}) => loadFns(['_busLiftAsk', '_busLiftLater', '_busLiftBlocked', '_busDoorName', '_icJs', 'esc'], `
    const BUS = { gen: 1, lift: { day: null, ids: null, wait: [] } }; let __timers = [], __fails = ${o.postFail ? 99 : 0};
    function setTimeout(f) { __timers.push(f); return __timers.length; } function _lkUuid() { return 'tab-0001-uuid'; } function _lkDoorRefocus() {}
    const S = { page: 'link-checkin' }; let __day = '2026-12-11', __open = false, __gets = [], __posts = [], __sheets = [];
    const LINK = { svc: 'v1', people: { v1: { people: [{ personId: 'p1', name: 'Sample <i>' }] } } };
    const document = { querySelector: (q) => (q === '#modal-root .mo' && __open ? {} : null) };
    function _busOn() { return ${o.on !== false}; } function _busToday() { return __day; } function _busQs() { return 'now=N'; }
    async function _busGet(p) { __gets.push(p); if (${!!o.getFail}) throw new Error('x'); return { personIds: ${JSON.stringify(o.ids || ['p1', 'p2'])} }; }
    const API = { post: async (u, b) => { __posts.push([u, b]); if (__fails > 0) { __fails--; throw ${o.postErr || "new Error('x')"}; } return { ask: ${o.ask !== false} }; } };
    let __onClose = []; function modal(h, onClose) { __sheets.push(h); __onClose.push(onClose); } function closeModal() {} function toast() {}
    function __s() { return { BUS, gets: __gets, posts: __posts, sheets: __sheets, timers: __timers, onClose: __onClose }; }
    async function __tick() { const t = __timers; __timers = []; for (const f of t) await f(); }
    function __set(k, v) { if (k === 'open') __open = v; if (k === 'day') __day = v; if (k === 'page') S.page = v; if (k === 'fails') __fails = v; }`, ['_busLiftAsk', '__s', '__set', '__tick']);
  it('module off: no request', async () => {
    const f = mk({ on: false }); await f._busLiftAsk('p1');
    expect([f.__s().gets, f.__s().posts]).toEqual([[], []]);
  });
  it('a candidate: one GET for the night, one claim POST via API.post + _busQs, the sheet on { ask: true }', async () => {
    const f = mk(); await f._busLiftAsk('p1'); await f._busLiftAsk('p9');
    const s = f.__s();
    expect(s.gets).toEqual(['/bus/lift']);
    expect(s.posts).toEqual([['/bus/lift?now=N', { personId: 'p1', claim: 'tab-0001-uuid' }]]);
    expect(s.sheets).toHaveLength(1);
  });
  it('{ ask: false }: no sheet; a non-candidate: no POST', async () => {
    const f = mk({ ask: false }); await f._busLiftAsk('p1');
    expect(f.__s().sheets).toEqual([]);
    const g = mk(); await g._busLiftAsk('zz');
    expect(g.__s().posts).toEqual([]);
  });
  it('a failing GET: no throw, no sheet, no retry', async () => {
    const f = mk({ getFail: true }); await expect(f._busLiftAsk('p1')).resolves.toBeUndefined();
    expect([f.__s().gets.length, f.__s().posts.length, f.__s().sheets.length, f.__s().timers.length]).toEqual([1, 0, 0, 0]);
  });
  it('T14 fable #5a/#5b: a claim that fails or loses its reply is tried again with the same claim, then the sheet', async () => {
    const f = mk({ postFail: true }); f.__set('fails', 2);
    await f._busLiftAsk('p1');
    expect([f.__s().sheets.length, f.__s().BUS.lift.wait]).toEqual([0, ['p1']]);
    await f.__tick(); await f.__tick();
    const s = f.__s();
    expect(s.posts.map((x: any) => x[1])).toEqual(Array(3).fill({ personId: 'p1', claim: 'tab-0001-uuid' }));
    expect([s.sheets.length, s.BUS.lift.wait, s.timers.length]).toEqual([1, [], 0]);
  });
  it('T14: a failing claim is given up after 5 tries; an HTTP 4xx answer is not tried again', async () => {
    const f = mk({ postFail: true });
    await f._busLiftAsk('p1'); for (let i = 0; i < 8; i++) await f.__tick();
    expect([f.__s().posts.length, f.__s().sheets.length, f.__s().BUS.lift.wait, f.__s().timers.length]).toEqual([5, 0, [], 0]);
    const g = mk({ postFail: true, postErr: "Object.assign(new Error('no'), { status: 403 })" });
    await g._busLiftAsk('p1');
    expect([g.__s().posts.length, g.__s().BUS.lift.wait, g.__s().timers.length]).toEqual([1, [], 0]);
  });
  it('T14: a sheet opened during the claim round trip: the id waits (same claim) and is shown when the screen is clear', async () => {
    const f = mk(); await f._busLiftAsk('zz'); // the night's list is loaded, so the next call goes straight to the claim
    const p = f._busLiftAsk('p1'); f.__set('open', true); await p;
    expect([f.__s().sheets.length, f.__s().BUS.lift.wait]).toEqual([0, ['p1']]);
    await f.__tick(); expect(f.__s().sheets.length).toBe(0); // still open: waits again
    f.__set('open', false); await f.__tick();
    expect([f.__s().posts.length, f.__s().sheets.length, f.__s().BUS.lift.wait]).toEqual([2, 1, []]);
  });
  it('T14 fable #6: an id queued behind a sheet is asked when the sheet closes, with no further tap', async () => {
    const f = mk(); f.__set('open', true); await f._busLiftAsk('p1'); await f._busLiftAsk('p2');
    expect(f.__s().timers.length).toBe(1); // one timer, not one per tap
    f.__set('open', false); await f.__tick();
    expect(f.__s().sheets.length).toBe(1);
    expect(f.__s().timers.length).toBe(1); // p2 still waits behind the lift sheet itself
    f.__set('open', true); await f.__tick(); f.__set('open', false); await f.__tick();
    expect([f.__s().posts.map((x: any) => x[1].personId), f.__s().sheets.length]).toEqual([['p1', 'p2'], 2]);
  });
  it('review-T14 I-1: two check-ins during the first fetch of the night: both asked, in order', async () => {
    const f = mk(); const a = f._busLiftAsk('p1'), b = f._busLiftAsk('p2'); await a; await b;
    expect(f.__s().gets).toHaveLength(2);
    await f.__tick();
    expect([f.__s().posts.map((x: any) => x[1].personId), f.__s().sheets.length]).toEqual([['p1', 'p2'], 2]);
  });
  it('review-T14 I-2: after a claim is given up, the ids behind it are still asked', async () => {
    const f = mk({ postFail: true }); f.__set('fails', 5);
    f.__set('open', true); await f._busLiftAsk('p1'); await f._busLiftAsk('p2'); f.__set('open', false);
    for (let i = 0; i < 6; i++) await f.__tick();
    const s = f.__s();
    expect([s.posts.filter((x: any) => x[1].personId === 'p1').length, s.posts.filter((x: any) => x[1].personId === 'p2').length, s.sheets.length]).toEqual([5, 1, 1]);
  });
  it('T14: a logout empties the wait list, so a pending timer sends nothing', async () => {
    const f = mk(); f.__set('open', true); await f._busLiftAsk('p1');
    f.__s().BUS.lift = { day: null, ids: null, wait: [] }; f.__set('open', false); await f.__tick();
    expect([f.__s().gets.length, f.__s().posts.length]).toEqual([1, 0]);
  });
  it('T14: the prompt refocuses the door search after closeModal (setTimeout(_lkDoorRefocus, 0) from onClose)', async () => {
    expect(extractFn(loadIndexHtml(), '_busLiftAsk')).toContain('() => setTimeout(_lkDoorRefocus, 0)');
    const f = mk(); await f._busLiftAsk('p1'); f.__s().onClose[0]();
    expect(f.__s().timers.length).toBe(1);
  });
  it('F-20: a sheet open or away from the door: no POST, the id waits; the next clear tap claims the waiting id once', async () => {
    const f = mk();
    f.__set('open', true); await f._busLiftAsk('p1');
    expect(f.__s().posts).toEqual([]); expect(f.__s().BUS.lift.wait).toEqual(['p1']);
    f.__set('open', false); f.__set('page', 'home'); await f._busLiftAsk('p9');
    expect(f.__s().posts).toEqual([]);
    f.__set('page', 'link-checkin'); await f._busLiftAsk('p9');
    expect(f.__s().posts).toEqual([['/bus/lift?now=N', { personId: 'p1', claim: 'tab-0001-uuid' }]]);
    await f._busLiftAsk('p9');
    expect(f.__s().posts).toHaveLength(1);
  });
  it('a new day refetches and empties the wait list', async () => {
    const f = mk(); f.__set('open', true); await f._busLiftAsk('p1');
    f.__set('day', '2026-12-18'); await f._busLiftAsk('p9');
    expect(f.__s().gets).toHaveLength(2);
    expect(f.__s().BUS.lift.wait).toEqual([]);
  });
  it('AL-1 the prompt: title, the escaped name from the door row, Yes opens S1, No only closes, no 8 weeks line', async () => {
    const f = mk(); await f._busLiftAsk('p1'); const h = f.__s().sheets[0];
    expect(h).toContain('Lift home tonight?');
    expect(h).toContain('Sample &lt;i&gt;');
    expect(h).toContain('_busAddrConfirm({ personId: &quot;p1&quot; })');
    expect(h).toContain('>Yes<'); expect(h).toContain('>No<');
    expect(h).not.toContain('8 weeks');
    expect(h).toMatch(/onclick="closeModal\(\)">No</);
  });
});

// L7 T14 (G2-10): the one door hook line, in L5's single accepted-tap place.
describe('L7 T14 door hook', () => {
  const html = loadIndexHtml();
  it('exactly one _busLiftAsk( outside the bus module: /*BUS-HOOK*/, checkIn only, in _lkCheck after _lkTapToast(', () => {
    // the bus parts: BUS MODULE up to LINK MODULE (nested inside it), and END LINK MODULE up to END BUS MODULE
    const a = html.indexOf('/* ── BUS MODULE ── */'), b = html.indexOf('/* ── END BUS MODULE ── */');
    const la = html.indexOf('/* ── LINK MODULE ──'), lb = html.indexOf('/* ── END LINK MODULE ── */');
    expect(a < la && la < lb && lb < b).toBe(true);
    const outside = html.slice(0, a) + html.slice(la, lb) + html.slice(b);
    const lines = outside.split('\n').filter((l) => l.includes('_busLiftAsk('));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('/*BUS-HOOK*/');
    expect(lines[0]).toContain("type === 'checkIn'");
    const fn = extractFn(html, '_lkCheck');
    expect(fn).toContain(lines[0]!.trim());
    expect(fn.indexOf('_busLiftAsk(')).toBeGreaterThan(fn.indexOf('_lkTapToast('));
    for (const n of ['_lkLeadersSubmit', '_lkUndo', '_lkToastUndo', '_lkTakeBack']) expect(extractFn(html, n)).not.toContain('_busLiftAsk(');
  });
  it('L5 kept the page id link-checkin and _lkDoorRefocus', () => {
    expect(html).toContain("'link-checkin'");
    expect(extractFn(html, '_lkDoorRefocus')).toContain('lk-search');
  });
});

describe('L7 fixer: shared phone and lift', () => {
  it('fable #12: a session that ends (not the sign-in-again sheet) drops the Bus memory, preview expiry too', () => {
    const fn = extractFn(loadIndexHtml(), '_handleAuthExpired');
    const at = fn.indexOf('if (typed)'); // step-6 I-1: preview expiry -> _viewDrop, sign-out -> _sessionDrop -> _viewDrop
    expect(fn.slice(0, at)).toContain('_viewDrop()');
    expect(fn.slice(at)).toContain('_sessionDrop()');
    expect(extractFn(loadIndexHtml(), '_viewDrop')).toContain('_busLogoutReset()');
  });
  it('review-L7 #6: a logout during the candidate fetch drops the reply', async () => {
    const f = loadFns(['_busLiftAsk'], `
      const BUS = { gen: 1, lift: { day: null, ids: null, wait: [] } }; const S = { page: 'link-checkin' };
      const document = { querySelector: () => null };
      function _busOn() { return true; } function _busToday() { return '2026-12-11'; } function _busQs() { return ''; }
      function _busLiftBlocked() { return false; } function modal() {} function _busDoorName() { return 'x'; }
      async function _busGet() { BUS.gen++; BUS.lift = { day: null, ids: null, wait: [] }; return { personIds: ['p1'] }; }
      let __posts = 0; const API = { post: async () => { __posts++; return { ask: true }; } };
      function __s() { return { BUS, posts: __posts }; }`, ['_busLiftAsk', '__s']);
    await f._busLiftAsk('p1');
    expect([f.__s().BUS.lift, f.__s().posts]).toEqual([{ day: null, ids: null, wait: [] }, 0]);
  });
});

describe('L7 fixer: past logs read as saved (fable #7, review-L7 #5)', () => {
  const past = (logs: string, rides: string) => loadFns(['busPastNight', '_busRideRow', '_busLogLines', '_busWarnText', '_busShortName', '_busFmtTime', 'esc'], `
    let __m = '', __col = []; function modal(h) { __m = h; } function icS() { return ''; } function _busCarColour(i) { __col.push(i); return '#000'; }
    function _busNotLogged() { return 0; } function _busHDate(d) { return d; } function _busPastMapHtml() { return ''; } function fmtDay(d) { return d; }
    function _busGradeChip() { return ''; } function _busSuburb(a) { return a || ''; }
    const BUS = { hist: { canEdit: false, nights: [{ id: 'n1', date: '2026-12-04', trip: false, riders: 2, cars: 1, seats: 8, edits: [] }], rides: ${rides}, logs: ${logs} } };
    function __m_() { return { m: __m, col: __col }; }`, ['busPastNight', '__m_']);
  const ride = (id: string, name: string, car: string | null, over = '') => `{ runId: 'n1', riderId: '${id}', name: '${name}', runVehicleId: ${car ? `'${car}'` : 'null'}, car: ${car ? `'Van ${car}'` : 'null'}, carColour: 3, stop: 1, droppedAt: null ${over} }`;
  const log = `{ runId: 'n1', date: '2026-12-04', runVehicleId: 'A', car: 'Van A', colour: 5, riderIds: ['x1', 'x2'], leaders: [], loggedAt: '2026-12-04T09:00:00Z', loggedBy: 'Amy',
    savedAt: '2026-12-04T09:00:00Z', savedBy: 'Amy', note: '', warnings: [] }`;
  it('a logged car lists its saved riders, marks one moved off and one put on since; a log-only car takes the log colour', () => {
    const f = past(`[${log}]`, `[${ride('x1', 'Sample One', 'A')}, ${ride('x2', 'Sample Two', null)}, ${ride('x3', 'Sample Three', 'A')}]`);
    f.busPastNight('n1'); const { m } = f.__m_();
    const card = m.slice(m.indexOf('Van A'));
    expect(card).toContain('Sample One'); expect(card).toContain('Sample Two'); expect(card).toContain('Sample Three');
    expect(card.match(/Moved after the log/g)).toHaveLength(1);
    expect(card.match(/Added after the log/g)).toHaveLength(1);
    const g = past(`[${log.replace("runVehicleId: 'A', car: 'Van A'", "runVehicleId: 'B', car: 'Van B'")}]`, '[]');
    g.busPastNight('n1'); expect(g.__m_().col).toEqual([5]);
  });
  it('My past car log sheet marks a rider moved or added after the log', () => {
    const f = loadFns(['busMyLogSheet', '_busLogLines', '_busWarnText', '_busShortName', '_busFmtTime', 'esc'], `
      const BUS = { myLogs: { logs: [{ date: 'd', car: 'Van', loggedAt: null, warnings: [], riders: [{ name: 'A', grade: 9, since: 'moved' }, { name: 'B', grade: 9, since: 'added' }, { name: 'C', grade: 9, since: null }] }] } };
      let __m = ''; function modal(h) { __m = h; } function fmtDay(d) { return d; } function icS() { return ''; } function __m_() { return __m; }`, ['busMyLogSheet', '__m_']);
    f.busMyLogSheet(0);
    expect(f.__m_()).toContain('Y9 · moved after the log');
    expect(f.__m_()).toContain('Y9 · added after the log');
  });
});

// S1 (bus simplify, L0-6): one address-confirm sheet; later lanes append their callers to S1_CALLERS.
const S1_CALLERS = ['_busLiftAsk', '_busSearchAdd', 'busSaveNewStudent', '_lkDropHome']; // _lkDropHome: B-15, the door's Request drop home
describe('S1 address confirm', () => {
  const html = loadIndexHtml();
  const bus = html.slice(html.indexOf('/* ── BUS MODULE ── */'), html.indexOf('/* ── END BUS MODULE ── */'));
  const fnNames = [...bus.matchAll(/^(?:async )?function (\w+)\(/gm)].map((m) => m[1]!);
  const stripComments = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  it('_busLiftSheet and busLiftYes are gone; _busAddrConfirm exists', () => {
    expect(fnNames).not.toContain('_busLiftSheet');
    expect(fnNames).not.toContain('busLiftYes');
    expect(fnNames).toContain('_busAddrConfirm');
  });
  it('every S1 caller calls _busAddrConfirm', () => {
    for (const n of S1_CALLERS) expect(extractFn(html, n), n).toContain('_busAddrConfirm(');
  });
  it('only _busAddrConfirm posts a lift or a Board add (the claim in _busLiftAsk aside)', () => {
    const hits: string[] = [];
    for (const n of fnNames) {
      const body = stripComments(extractFn(html, n));
      if (/API\.post\(\s*'\/bus\/lift/.test(body) && !['_busAddrConfirm', '_busLiftAsk', '_lkDropUndo'].includes(n)) hits.push(n); // _lkDropUndo (B-15, CI-10): the door's Undo posts {undo:true}, never an add
      if (/(API\.post\(|_busSend\('POST',)\s*'\/bus\/riders[?']/.test(body) && n !== '_busAddrConfirm') hits.push(n);
    }
    expect(hits).toEqual([]);
    // the claim carries no `lift` field: the ask only, never a name-only add
    expect(stripComments(extractFn(html, '_busLiftAsk'))).not.toMatch(/lift: true/);
    const confirm = stripComments(extractFn(html, '_busAddrConfirm'));
    expect(confirm).toContain("API.post('/bus/lift?'");
    expect(confirm).toContain("API.post('/bus/riders?'");
  });
  const mk = (address: object | null, extra = '', replies = '[]') => loadFns(['_busAddrConfirm', '_busAddrChange', 'esc'], `
    const BUS = { ac: {}, acHits: {}, addrC: null, addrOpening: false }; let __sheet = null, __posts = [], __toasts = [], __gets = [], __closed = 0;
    const __replies = ${replies}; const API = { post: async (u, b) => { __posts.push([u, b]); const e = __replies.shift(); if (e) throw e; return { ok: true, placed: 'needs' }; } };
    async function _busGet(p, q) { __gets.push([p, q]); return { name: 'Server <Name>', grade: 9, gender: 'female', checkedIn: true, address: ${JSON.stringify(address)} }; }
    function _busQs() { return 'now=N'; } function _busUuid() { return 'u'; } function _busBlockWrite() { return false; }
    function _busAcField(id) { BUS.ac[id] = {}; return '<input id="' + id + '">'; }
    function _busReadAddress() { return ${extra || "{ addressId: 'a1' }"}; }
    function busy(btn, work) { btn.b = true; return Promise.resolve().then(work).finally(() => { btn.b = false; }); } function busRefresh() {} function _lkDoorRefocus() {}
    let __same = true; function _here() { return { mo: __sheet }; } function _still() { return __same; } function _stillSheet() { return __same; }
    function __set(v) { __same = v; }
    function modal(h) { __sheet = h; } function closeModal() { __closed++; } function toast(m) { __toasts.push(m); } function toastErr(m) { __toasts.push('ERR ' + m); }
    function __s() { return { sheet: __sheet, posts: __posts, toasts: __toasts, gets: __gets, closed: __closed, BUS }; }`, ['_busAddrConfirm', '__s', '__set']);
  const btn = () => ({ b: false, getAttribute(k: string) { return k === 'aria-busy' && this.b ? 'true' : null; } });
  it('reads S3 for exactly the one id, pre-picks the home address as a radio, escapes the name in the title', async () => {
    const f = mk({ id: 'a1', label: 'Home', address: '1 Sample St, Dummyton', placeId: 'P' });
    await f._busAddrConfirm({ personId: 'p1' }, "O'Brien <b>Dummyton");
    const s = f.__s();
    expect(s.gets).toEqual([['/bus/lift', 'personId=p1']]);
    expect(s.sheet).toContain('Confirm O&#39;Brien &lt;b&gt;Dummyton');
    expect(s.sheet).toContain('value="a1" checked');
    expect(s.sheet).toContain('Change address');
    expect(s.sheet).toContain('>Confirm<');
    expect(s.sheet).not.toContain('<b>');
  });
  it('Confirm for a personId posts the lift with the address id; the toast names the need', async () => {
    const f = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null }); const done: unknown[] = [];
    await f._busAddrConfirm({ personId: 'p1' }, 'Codeman', (r: unknown) => done.push(r));
    await f.__s().BUS.addrC.go(btn());
    const s = f.__s();
    expect(s.posts).toEqual([['/bus/lift?now=N', { personId: 'p1', lift: true, addressId: 'a1' }]]);
    expect([s.closed, s.toasts, done]).toEqual([1, [], [{ placed: 'needs', carName: undefined }]]); // B-15 M-5: a caller that asks for the result words the toast itself
  });
  it('without a callback the toast names the need', async () => {
    const f = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null });
    await f._busAddrConfirm({ personId: 'p1' }, 'Codeman');
    await f.__s().BUS.addrC.go(btn());
    expect(f.__s().toasts).toEqual(['Codeman added · Needs a car']);
  });
  it('a studentId posts the rider add with the new address, never without one', async () => {
    const f = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null }, "{ newAddress: { label: '', address: '2 Test Rd', placeId: 'P2' } }");
    await f._busAddrConfirm({ studentId: 's1' }, 'Codeman');
    await f.__s().BUS.addrC.go(btn());
    expect(f.__s().gets[0]).toEqual(['/bus/lift', 'studentId=s1']);
    expect(f.__s().posts).toEqual([['/bus/riders?now=N', { studentId: 's1', newAddress: { label: '', address: '2 Test Rd', placeId: 'P2' } }]]);
  });
  it('a double tap on Confirm sends one POST', async () => {
    const f = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null }); await f._busAddrConfirm({ personId: 'p1' }, 'Codeman');
    const b = btn(); const p = f.__s().BUS.addrC.go(b); f.__s().BUS.addrC.go(b); await p;
    expect(f.__s().posts).toHaveLength(1);
  });
  it('a 409 (Generate running) is tried once more after 5 s; a plain failure sends once and keeps the sheet', async () => {
    vi.useFakeTimers();
    try {
      const f = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null }, undefined, "[Object.assign(new Error('busy'), { status: 409 })]");
      await f._busAddrConfirm({ personId: 'p1' }, 'Codeman');
      const p = f.__s().BUS.addrC.go(btn());
      await vi.advanceTimersByTimeAsync(4900); expect(f.__s().posts).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(200); await p;
      expect([f.__s().posts.length, f.__s().closed, f.__s().toasts]).toEqual([2, 1, ['Codeman added · Needs a car']]);
    } finally { vi.useRealTimers(); }
    const g = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null }, undefined, "[new Error('x')]");
    await g._busAddrConfirm({ personId: 'p1' }, 'Codeman');
    await g.__s().BUS.addrC.go(btn());
    expect([g.__s().posts.length, g.__s().closed, g.__s().toasts]).toEqual([1, 0, []]); // busy drew the error line; the sheet stays
  });
  it('a late reply (they moved on): the read opens no sheet; a save does not close the new sheet', async () => {
    const f = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null });
    f.__set(false); await f._busAddrConfirm({ personId: 'p1' }, 'Codeman');
    expect(f.__s().sheet).toBeNull();
    const g = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null }); await g._busAddrConfirm({ personId: 'p1' }, 'Codeman');
    g.__set(false); await g.__s().BUS.addrC.go(btn());
    expect([g.__s().closed, g.__s().toasts]).toEqual([0, ['Codeman added · Needs a car']]); // the add still happened, and says so
  });
  it('address null (a guest, or no address on file): the place pick opens directly, no radio of an empty address', async () => {
    const f = mk(null); await f._busAddrConfirm({ guestId: 'g1' }, 'Codeman');
    const h = f.__s().sheet as string;
    expect(f.__s().gets[0]).toEqual(['/bus/lift', 'guestId=g1']);
    expect(h).toContain('id="bus-addr-text"');
    expect(h).not.toContain('type="radio"');
    expect(h).not.toContain('Change address');
    expect(h).not.toContain(' hidden>');
  });
  it('a failed read toasts the error and opens no sheet', async () => {
    const f = loadFns(['_busAddrConfirm', 'esc'], `
      const BUS = {}; let __sheet = null, __t = []; function _here() { return {}; }
      async function _busGet() { throw new Error('nope'); } function modal(h) { __sheet = h; } function toastErr(m) { __t.push(m); }
      function __s() { return { sheet: __sheet, t: __t }; }`, ['_busAddrConfirm', '__s']);
    await f._busAddrConfirm({ personId: 'p1' }, 'Codeman');
    expect([f.__s().sheet, f.__s().t]).toEqual([null, ['nope']]);
  });
});

// BB-5: the client chip order matches the server's
describe('_busChipOrder (BB-5)', () => {
  it('returns the same order as chipOrder for a shared fixture', () => {
    const fx = [{ name: 'Sam L', gender: 'male', grade: 9 }, { name: 'Sample H', gender: 'female', grade: 10 }, { name: 'Dummyton K', gender: 'female', grade: 8 }, { name: 'Dummyton W', gender: 'male', grade: 8 }, { name: 'Sample T', gender: 'female', grade: null }, { name: 'Amy Q', gender: 'female', grade: 8 }, { name: 'Kit Z', gender: null, grade: 7 }, { name: 'Bob B', gender: 'male', grade: null }] as any[];
    const f = loadFns(['_busChipOrder']);
    expect(f._busChipOrder(fx).map((x: any) => x.name)).toEqual(chipOrder(fx).map((x) => x.name));
    expect(f._busChipOrder([{ name: 'B', gender: null, grade: null }, { name: 'A', gender: null, grade: null }]).map((x: any) => x.name)).toEqual(['A', 'B']);
  });
});

// A-16 (bus simplify): the Board shell, the two-part switch, landing, "I am" (BB-1, BB-2, BB-12, BB-13).
describe('Board shell (BB-1, BB-2, BB-12, BB-13)', () => {
  const run = { id: 'run1', serviceDate: '2026-12-11', version: 1, readOnly: false, lastChangeBy: null, lastChangeAt: null, lockBy: null, lockUntil: null, undoUntil: null };
  const mk = (over: Record<string, unknown> = {}, o: { role?: string; iam?: string | null; tab?: string | null; asked?: boolean; modal?: boolean } = {}) => {
    const view = { run, vehicles: [], riders: [], leaders: [], summary: { students: 0, needCar: 0, seatsLeft: 0 }, driving: null, ...over };
    const f = loadFns(['renderBus', '_busSummaryHtml', '_busSwitchHtml', '_busRoutingLine', 'esc', 'fmtDay'], `
      const BUS = { view: ${JSON.stringify(view)}, tab: ${JSON.stringify(o.tab ?? null)}, iamAsked: ${!!o.asked}, failed: false, undoTimer: null };
      const S = { page: 'bus', user: { role: '${o.role ?? 'leader'}' }, settings: { ministryConfig: { modules: { busConsentForm: true }, structure: { timeZone: 'Australia/Brisbane' } } } };
      let __html = '', __picks = 0; const document = { querySelector: () => (${!!o.modal} ? {} : null) };
      function _busOn() { return true; } function _busStartPoll() {} function _busConsentAuto() {} function _busEditing() { return false; } function getMyLeaderId() { return ${JSON.stringify(o.iam === undefined ? 'L1' : o.iam)}; }
      function _lkIamPick() { __picks++; } function setApp(h) { __html = h; } function L() { return 'Drop Home Ministry'; } function icN() { return ''; } function icS() { return ''; } function icEmpty() { return ''; }
      function _modOn() { return true; } function go() {} function _busSuburbsChipHtml() { return '<!--SUBCHIP-->'; } function _busBoardHtml() { return '<!--BOARD-->'; } function _busMyCarHtml() { return '<!--MYCAR-->'; } function _busHowToFirst() {}
      function _busHistHtml() { return '<!--PAST-->'; } function _busFormsHtml() { return '<!--FORMS-->'; } function busRefresh() {}
      function __s() { return { html: __html, picks: __picks, tab: BUS.tab, iamAsked: BUS.iamAsked }; }`, ['renderBus', '_busSummaryHtml', '__s']);
    return f;
  };
  it('has no Students / Car setup / Assign tab, and no old header buttons', () => {
    const rb = extractFn(loadIndexHtml(), 'renderBus');
    for (const w of ['Students', 'Car setup', 'Assign', 'Routes']) expect(rb, w).not.toContain(`'${w}'`);
    expect(rb).not.toContain('busOpenAnalysis');
  });
  it('title "Drop home · Fri 11 Dec", then All cars | I\'m driving tonight when not on a car', async () => {
    const f = mk(); await f.renderBus();
    const s = f.__s();
    expect(s.html).toContain('Drop home · Fri 11 Dec');
    expect(s.html).toMatch(/>All cars<\/button>\s*<button[^>]*onclick="busDrivingSheet\(\)">I'm driving tonight</);
    expect(s.tab).toBe('board');
    expect(s.html).toContain('<!--BOARD-->');
    expect(s.html).toMatch(/class="bus-last"><span><\/span><!--SUBCHIP-->/); // T8: the Suburbs chip sits on the Last change line, board tab only
  });
  it('a driver lands on My car and sees "My car" in the switch', async () => {
    const f = mk({ driving: { carName: 'Frogs Van', students: 5 } }); await f.renderBus();
    const s = f.__s();
    expect(s.tab).toBe('mycar');
    expect(s.html).toContain('<!--MYCAR-->');
    expect(s.html).toMatch(/>My car<\/button>/);
    expect(s.html).not.toContain("I'm driving tonight");
  });
  it('an old tab value (roster, cars, routes, analysis) lands on Board; Past and Forms stay only for who may see them', async () => {
    for (const old of ['roster', 'cars', 'routes', 'analysis']) { const f = mk({}, { tab: old }); await f.renderBus(); expect(f.__s().tab).toBe(old === '' ? '' : 'board'); }
    const a = mk({}, { tab: 'past', role: 'admin' }); await a.renderBus(); expect(a.__s().tab).toBe('past'); expect(a.__s().html).toContain('<!--PAST-->');
    const b = mk({}, { tab: 'past', role: 'leader' }); await b.renderBus(); expect(b.__s().tab).toBe('board');
    const c = mk({}, { tab: 'forms', role: 'quad' }); await c.renderBus(); expect(c.__s().tab).toBe('board');
  });
  it('an unset "I am" opens the Who are you sheet once, never over an open sheet', async () => {
    const f = mk({}, { iam: null }); await f.renderBus(); await f.renderBus();
    expect(f.__s().picks).toBe(1);
    const g = mk({}, { iam: null, modal: true }); await g.renderBus();
    expect(g.__s().picks).toBe(0);
    const h = mk({}, { iam: 'L1' }); await h.renderBus();
    expect(h.__s().picks).toBe(0);
  });
  it('summary line: counts, singular, and the two empty states', () => {
    const sum = (s: object) => mk({ summary: s })._busSummaryHtml({ summary: s, riders: [] });
    expect(sum({ students: 12, needCar: 3, seatsLeft: 3 })).toContain('<b>12</b> students · <b>3</b> need a car · <b>3</b> seats left');
    expect(sum({ students: 1, needCar: 1, seatsLeft: 1 })).toContain('<b>1</b> student · <b>1</b> needs a car · <b>1</b> seat left');
    expect(sum({ students: 0, needCar: 0, seatsLeft: 0 })).toContain('No students yet.');
    expect(sum({ students: 0, needCar: 0, seatsLeft: 4 })).not.toContain('seats left');
    const ok = sum({ students: 5, needCar: 0, seatsLeft: 2 });
    expect(ok).toContain('Everyone has a car.');
    expect(ok).not.toContain('need a car');
  });
  it('a retired Past/Forms tab is not offered to a plain login in the More menu', () => {
    const more = (role: string) => { let m = ''; return loadFns(['busMore'], `const S = { user: { role: '${role}' } }; function esc(s) { return String(s); } function _modOn() { return true; } function modal(h) { __m = h; } let __m = ''; function __h() { return __m; }`, ['busMore', '__h']); };
    const lead = more('leader'); lead.busMore(); expect(lead.__h()).not.toMatch(/Past|Forms|Drop home settings/);
    const ov = more('oversight'); ov.busMore(); expect(ov.__h()).toMatch(/Past/); expect(ov.__h()).not.toContain('Drop home settings');
    const ad = more('admin'); ad.busMore(); expect(ad.__h()).toContain('Drop home settings'); expect(ad.__h()).toContain('Forms');
  });
});

// A-17 (bus simplify): Board blocks, chips, suburbs toggle, move tray, warning chips (BB-4, BB-6, BB-7, BB-16, CN-4).
describe('Board blocks (BB-4, BB-6, BB-7, BB-16)', () => {
  const car = (o: Record<string, unknown> = {}) => ({ id: 'rv1', vehicleId: 'v1', name: 'Frogs Van', running: true, kind: 'car', capacity: 6, colourIndex: 1, leaderIds: ['L1', 'L2'], leaderNames: ['Dummyton K', 'Sample T'],
    eligibility: { female: true, male: true, unknown: false }, needsFemaleLeader: false, noLog: false, ...o });
  const stu = (id: string, name: string, o: Record<string, unknown> = {}) => ({ id, name, grade: 9, gender: 'male', address: 'Mansfield', runVehicleId: 'rv1', consent: { year: 2026, current: true }, ...o });
  const mk = (view: Record<string, unknown>, o: { suburbs?: boolean; consentOn?: boolean; store?: Record<string, string> | 'throw' } = {}) => loadFns(
    ['_busBoardHtml', '_busBlockHtml', '_busKChip', '_busShortName', '_busCarWarns', '_busWarnText', '_busSuburbsOn', 'busToggleSuburbs', 'busChipTap', '_busChipOrder', '_busSuburb', '_busSummaryHtml', '_busBarHtml', '_busCarColour', '_busSearchBoxHtml', '_busHitsHtml', 'esc'],
    `const BUS = { search: '', hits: [], view: ${JSON.stringify({ run: { readOnly: false }, busCharter: false, summary: { students: 0, needCar: 0, seatsLeft: 0 }, ...view })}, suburbs: ${o.suburbs === undefined ? 'undefined' : o.suburbs} };
     const BUS_CAR_COLOURS = ['#2563eb', '#db2777', '#059669'];
     const __store = ${JSON.stringify(o.store === 'throw' ? {} : o.store || {})}; let __renders = 0, __modal = '';
     const localStorage = ${o.store === 'throw' ? '{ getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } }' : '{ getItem: (k) => (k in __store ? __store[k] : null), setItem: (k, v) => { __store[k] = v; } }'};
     const S = { user: { role: 'admin' }, settings: { ministryConfig: { modules: { busConsentForm: ${o.consentOn === false ? 'false' : 'true'} } } } };
     function renderBus() { __renders++; } function icS(n) { return '<i ' + n + '>'; } function modal(h) { __modal = h; } function closeModal() {}
     function __s() { return { store: __store, renders: __renders, modal: __modal, suburbs: BUS.suburbs }; }`,
    ['_busBoardHtml', '_busShortName', '_busCarWarns', '_busWarnText', '_busSuburbsOn', 'busToggleSuburbs', 'busChipTap', '_busKChip', '__s']);

  it('Needs a car first, then cars; a block shows dot, name, n/seats, leaders, pencil and chips, no switch', () => {
    const f = mk({ vehicles: [car(), car({ id: 'rv2', name: 'YA Van', colourIndex: 2 })], riders: [stu('r1', 'Dummyton Wells'), stu('r2', 'Sample Hart', { runVehicleId: null, gender: 'female' })] });
    const h = f._busBoardHtml();
    expect(h.indexOf('Needs a car')).toBeLessThan(h.indexOf('Frogs Van'));
    expect(h.indexOf('Frogs Van')).toBeLessThan(h.indexOf('YA Van'));
    expect(h).toContain('1/6');
    expect(h).toContain('Dummyton K, Sample T');
    expect(h).toContain('class="car-dot"');
    expect(h).not.toContain('swtch');
    expect(h).toContain("busEditVehicle('v1')");
    expect(h).toContain('Dummyton W');
  });
  it('a car with no leader offers "+ Leader" (opens its edit sheet); a past night keeps the words', () => {
    const none = { leaderIds: [], leaderNames: [] };
    const h = mk({ vehicles: [car(none)], riders: [] })._busBoardHtml();
    expect(h).toMatch(/aria-label="Add a leader to Frogs Van" onclick="busEditVehicle\('v1'\)"/); expect(h).not.toContain('No leader yet');
    expect(h).toContain('onclick="busCarSheet()"'); expect(h).toContain(' Add a car</button>');
    const ro = mk({ run: { readOnly: true }, vehicles: [car(none)], riders: [] })._busBoardHtml();
    expect(ro).toContain('No leader yet'); expect(ro).not.toContain('Add a leader to'); expect(ro).not.toContain('Add a car');
  });
  it('a zero-student night draws no Needs a car block; zero cars with students keeps them under Needs a car; zero everything does not throw', () => {
    expect(mk({ vehicles: [car()], riders: [], summary: { students: 0, needCar: 0, seatsLeft: 6 } })._busBoardHtml()).not.toContain('Needs a car');
    const only = mk({ vehicles: [], riders: [stu('r1', 'Dummyton Wells', { runVehicleId: null })], summary: { students: 1, needCar: 1, seatsLeft: 0 } })._busBoardHtml();
    expect(only).toContain('Needs a car'); expect(only).toContain('Dummyton W');
    expect(() => mk({ vehicles: [], riders: [] })._busBoardHtml()).not.toThrow();
    expect(mk({ vehicles: [], riders: [] })._busBoardHtml()).toContain('No students yet.');
  });
  it('chip reads "Sam L Y9", girls pink outline, guys blue, unknown none; ordered by chipOrder; null grade last; null gender never throws', () => {
    const f = mk({ vehicles: [car()], riders: [stu('b', 'Sam Lee', { grade: 9 }), stu('g', 'Sample Hart', { gender: 'female', grade: 10 }), stu('n', 'Pat Quill', { gender: null, grade: null }), stu('b2', 'Ari Fox', { grade: null })] });
    const h = f._busBoardHtml();
    expect(h).toContain('Sam L <small>Y9</small>');
    expect(h).toMatch(/bus-kchip F"[^>]*>Sample H/);
    expect(h).toMatch(/bus-kchip M"[^>]*>Sam L/);
    expect(h).toMatch(/class="bus-kchip"[^>]*>Pat Q/);
    expect(h.indexOf('Sample H')).toBeLessThan(h.indexOf('Sam L'));
    expect(h.indexOf('Sam L')).toBeLessThan(h.indexOf('Ari F'));
    expect(h.indexOf('Ari F')).toBeLessThan(h.indexOf('Pat Q'));
    expect(f._busShortName('')).toBe(''); expect(f._busShortName(null)).toBe(''); expect(f._busShortName('Cher')).toBe('Cher'); expect(f._busShortName('  Mary  Jane  Watson ')).toBe('Mary W');
  });
  it('warning chips use the exact words; the old strings are gone from the module', () => {
    const f = mk({ vehicles: [car({ leaderIds: ['L1'], needsFemaleLeader: true, noLog: true, eligibility: { female: false, male: true, unknown: false } })],
      riders: [stu('r1', 'Dummyton Wells', { gender: 'female', consent: { year: 2026, current: false } })] });
    const h = f._busBoardHtml();
    expect(h).toContain('1 leader alone with 1 student');
    expect(h).toContain('Girl needs a female leader');
    expect(h).toContain('No drop home consent 2026: Dummyton W');
    expect(h).toContain('No log');
    const bus = loadIndexHtml().split('/* ── BUS MODULE ── */')[1]!.split('/* ── END BUS MODULE ── */')[0]!;
    for (const old of ['One leader alone with one rider', 'No female adult in the car', 'No consent 2026', 'no bus consent']) expect(bus, old).not.toContain(old);
    expect(bus).not.toMatch(/'No consent ' \+/);
  });
  it('no warnings on a clean car; a bus has none; consent off hides the consent warning; a missing consent year is not a warning', () => {
    expect(mk({ vehicles: [car()], riders: [stu('r1', 'Dummyton Wells'), stu('r2', 'Sam Lee')] })._busBoardHtml()).not.toContain('bus-wchip');
    expect(mk({ busCharter: true, vehicles: [car({ kind: 'bus', leaderIds: ['L1'], needsFemaleLeader: true, capacity: 40 })], riders: [stu('r1', 'Dummyton Wells')] })._busBoardHtml()).not.toContain('bus-wchip');
    expect(mk({ vehicles: [car()], riders: [stu('r1', 'Dummyton Wells', { consent: { year: 2026, current: false } })] }, { consentOn: false })._busBoardHtml()).not.toContain('No drop home consent');
    expect(mk({ vehicles: [car()], riders: [stu('r1', 'Dummyton Wells', { consent: { year: 0, current: false } })] })._busBoardHtml()).not.toContain('No drop home consent');
    expect(mk({ vehicles: [car()], riders: [stu('r1', 'Dummyton Wells', { consent: null })] })._busBoardHtml()).not.toContain('No drop home consent');
  });
  it('charter block only with busCharter on; "Over by N" only when N > 0', () => {
    const bus = (n: number) => mk({ busCharter: true, vehicles: [car({ id: 'rv9', kind: 'bus', name: 'Charter', capacity: 2, leaderIds: [], leaderNames: [] })], riders: Array.from({ length: n }, (_, i) => stu('r' + i, 'Dummyton W' + i, { runVehicleId: 'rv9' })) })._busBoardHtml();
    expect(bus(2)).toContain('Charter'); expect(bus(2)).not.toContain('Over by');
    expect(bus(3)).toContain('Over by 1');
    expect(bus(0)).not.toContain('Over by');
    expect(mk({ busCharter: false, vehicles: [car({ id: 'rv9', kind: 'bus', name: 'Charter' })], riders: [] })._busBoardHtml()).not.toContain('Charter');
  });
  it('suburbs: off by default, persisted in yap_bus_suburbs, a blocked store reads as off', () => {
    const rs = [stu('r1', 'Dummyton Wells')];
    expect(mk({ vehicles: [car()], riders: rs })._busBoardHtml()).not.toContain('bus-ksub');
    expect(mk({ vehicles: [car()], riders: rs }, { store: { yap_bus_suburbs: '1' } })._busBoardHtml()).toContain('<span class="bus-ksub">Mansfield</span>');
    const f = mk({ vehicles: [car()], riders: rs }); f.busToggleSuburbs();
    expect(f.__s().store.yap_bus_suburbs).toBe('1'); expect(f.__s().renders).toBe(1);
    f.busToggleSuburbs(); expect(f.__s().store.yap_bus_suburbs).toBe('0');
    const b = mk({ vehicles: [car()], riders: rs }, { store: 'throw' });
    expect(b._busSuburbsOn()).toBe(false);
    expect(() => b.busToggleSuburbs()).not.toThrow();
    expect(b.__s().suburbs).toBe(true);
    expect(extractFn(loadIndexHtml(), '_busSuburbsOn')).toContain('try {');
  });
  it('move tray: title with suburb, a button per running car with seats left, a full car greyed, Needs a car, Cancel; ids not names in onclick', () => {
    const f = mk({ vehicles: [car(), car({ id: 'rv2', name: 'YA Van', capacity: 1 }), car({ id: 'rv3', name: 'Dummy Van', running: false })],
      riders: [stu('r1', "D'Arcy Wells", { runVehicleId: 'rv1' }), stu('r2', 'Dummyton Wells', { runVehicleId: 'rv2' })] });
    f.busChipTap('r1');
    const m = f.__s().modal;
    expect(m).toContain('Move D&#39;Arcy Wells (Mansfield) to:'); // 2 Jan 2027: the sheet always names them in full
    expect(m).toContain('YA Van'); expect(m).toContain('Full'); expect(m).toMatch(/disabled[^>]*onclick="busMove\('r1','rv2'\)"/);
    expect(m).not.toContain('Dummy Van'); expect(m).not.toContain('Frogs Van'); // off car and the car it is already in
    expect(m).toContain("busMove('r1',null)"); expect(m).toContain('Needs a car'); expect(m).toContain('Cancel');
    expect(m).not.toContain("D'Arcy Wells"); expect(m).not.toMatch(/onclick="[^"]*Sam/);
    const g = mk({ vehicles: [car()], riders: [stu('r1', 'Dummyton Wells', { runVehicleId: null })] }); g.busChipTap('r1');
    expect(g.__s().modal).toContain('Frogs Van'); expect(g.__s().modal).toContain('6 left'); expect(g.__s().modal).not.toContain('busMove(\'r1\',null)');
  });
  it('apostrophe and 60+ character names are escaped in chips, blocks and the tray title', () => {
    const long = 'A'.repeat(70) + ' <b>Q</b>';
    const f = mk({ vehicles: [car({ name: "O'Brien <i>Van</i>", leaderNames: ['<script>x</script> K'] })], riders: [stu('r1', "D'Arcy " + long)] });
    const h = f._busBoardHtml();
    expect(h).not.toContain('<i>Van</i>'); expect(h).not.toContain('<script>'); expect(h).not.toContain('<b>Q</b>');
    expect(h).toContain("busChipTap('r1')");
    f.busChipTap('r1'); expect(f.__s().modal).not.toContain('<b>');
  });
  it('a chip tap on a finished night opens nothing', () => {
    const f = mk({ run: { readOnly: true }, vehicles: [car()], riders: [stu('r1', 'Dummyton Wells')] }); f.busChipTap('r1');
    expect(f.__s().modal).toBe('');
  });
});

// A-18 (bus simplify): search and add through the one confirm sheet (BB-3, AL-3, AL-5).
describe('Board search and add (BB-3, AL-3, AL-5)', () => {
  const hit = (o: Record<string, unknown> = {}) => ({ kind: 'student', id: 's1', studentId: 's1', name: 'Dummyton Kay', grade: 9, gender: 'female', suburb: 'Mansfield', ...o });
  const mk = (search: string, hits: unknown[], o: { searching?: boolean; err?: string | null; fail?: boolean } = {}) => loadFns(
    ['busSearch', '_busLookup', '_busHitsHtml', '_busRodeText', '_busSearchAdd', '_busSearchBoxHtml', '_busShortName', 'busNewStudent', 'busSaveNewStudent', 'esc'],
    `const BUS = { search: ${JSON.stringify(search)}, hits: ${JSON.stringify(hits)}, searching: ${!!o.searching}, searchErr: ${JSON.stringify(o.err || null)} };
     let __gets = [], __confirm = [], __posts = [], __modal = '', __toasts = [], __cleared = 0; const __els = { 'bus-hits': { innerHTML: '' }, 'bus-q': { value: 'x' } };
     const document = { getElementById: (id) => __els[id] || null };
     function _serviceDayName() { return 'Friday'; } function icS(n) { return '<i ' + n + '>'; }
     async function _busGet(p, q) { __gets.push([p, q]); if (${!!o.fail}) throw new Error('offline <b>'); return ${JSON.stringify(hits)}; }
     function _busAddrConfirm(who, name) { __confirm.push([who, name]); } function _busBlockWrite() { return false; } function toast(m) { __toasts.push(m); }
     function modal(h) { __modal = h; } function closeModal() { __cleared++; } function _gradeWord() { return 'Year'; } function _busQs() { return 'now=N'; }
     const API = { post: async (u, b) => { __posts.push([u, b]); return { id: 'g1', name: 'Mia Quill' }; } };
     function busy(btn, work) { return Promise.resolve().then(work); } function busPickGender() {} function _gradeList() { return [7, 8, 9, 10, 11, 12]; }
     const _inFlight = new Set();
     function __s() { return { gets: __gets, confirm: __confirm, posts: __posts, modal: __modal, toasts: __toasts, hitsEl: __els['bus-hits'].innerHTML, q: __els['bus-q'].value, search: BUS.search, hits: BUS.hits, err: BUS.searchErr }; }
     let _busSearchT = null, _busNsGender = null;`,
    ['busSearch', '_busLookup', '_busHitsHtml', '_busRodeText', '_busSearchAdd', '_busSearchBoxHtml', 'busNewStudent', 'busSaveNewStudent', '__s']);
  it('the search box wording, and a hit shows name, grade, gender and suburb', () => {
    const f = mk('zar', [hit()]);
    expect(f._busSearchBoxHtml()).toContain('Search a student to add a lift');
    const h = f._busHitsHtml();
    expect(h).toContain('Dummyton Kay'); expect(h).toContain('Y9'); expect(h).toContain('Girl · Mansfield');
    expect(h).toContain('_busSearchAdd(0)');
  });
  it('recent riders come first, "Rode 3 Fridays ago" / "Rode 1 Friday ago", none for no ride', () => {
    const f = mk('a', []);
    expect(f._busRodeText({ rodeWeeks: 3 })).toBe('Rode 3 Fridays ago'); expect(f._busRodeText({ rodeWeeks: 1 })).toBe('Rode 1 Friday ago');
    expect(f._busRodeText({})).toBe(''); expect(f._busRodeText({ rodeWeeks: 0 })).toBe(''); expect(f._busRodeText(null)).toBe('');
    // the server sorts the hits (rode before, then by weeks): the list shows them in the order given, and the index is the BUS.hits slot
    const g = mk('ab', [hit({ name: 'Rode One', rodeWeeks: 1 }), hit({ name: 'Rode Two', rodeWeeks: 2 }), hit({ name: 'Old Hand', id: 's9', studentId: 's9' })]);
    const h = g._busHitsHtml();
    expect(h.indexOf('Rode One')).toBeLessThan(h.indexOf('Rode Two'));
    expect(h.indexOf('Rode Two')).toBeLessThan(h.indexOf('Old Hand'));
    expect(h).toContain('_busSearchAdd(0)'); expect(h).toContain('_busSearchAdd(2)');
  });
  it('the last row is "+ New student"; it is there on an error and while searching, and not under 2 characters', () => {
    expect(mk('zar', [hit()])._busHitsHtml()).toMatch(/busNewStudent\(\)[\s\S]*New student/);
    expect(mk('zar', [], { err: 'No network' })._busHitsHtml()).toContain('New student');
    expect(mk('zar', [], { searching: true })._busHitsHtml()).toContain('New student');
    expect(mk('z', [hit()])._busHitsHtml()).toBe('');
    expect(mk('', [])._busHitsHtml()).toBe('');
    expect(mk('zar', [], { err: '<img src=x>' })._busHitsHtml()).not.toContain('<img');
  });
  it('empty and 1-character queries make no call; 2+ makes one, after the debounce', async () => {
    vi.useFakeTimers();
    try {
      const f = mk('', [hit()]);
      f.busSearch(''); f.busSearch('z'); f.busSearch('  z '); await vi.advanceTimersByTimeAsync(400);
      expect(f.__s().gets).toEqual([]);
      f.busSearch('za'); f.busSearch('zar'); await vi.advanceTimersByTimeAsync(400);
      expect(f.__s().gets).toEqual([['/bus/search', 'q=zar']]);
      expect(f.__s().hitsEl).toContain('Dummyton Kay');
    } finally { vi.useRealTimers(); }
  });
  it('a failed search shows the error (escaped) and keeps New student', async () => {
    vi.useFakeTimers();
    try {
      const f = mk('', [hit()], { fail: true });
      f.busSearch('zar'); await vi.advanceTimersByTimeAsync(400);
      expect(f.__s().hitsEl).toContain('offline &lt;b&gt;'); expect(f.__s().hitsEl).toContain('New student');
      expect(f.__s().hits).toEqual([]);
    } finally { vi.useRealTimers(); }
  });
  it('a tapped student hit calls _busAddrConfirm with the id and the short name; a guest hit uses guestId; the search is cleared', () => {
    const f = mk('zar', [hit(), hit({ kind: 'guest', id: 'g7', guestId: 'g7', studentId: undefined, name: 'Walk Inn' })]);
    f._busSearchAdd(0);
    expect(f.__s().confirm).toEqual([[{ studentId: 's1' }, 'Dummyton K']]);
    expect(f.__s().search).toBe(''); expect(f.__s().hits).toEqual([]); expect(f.__s().q).toBe(''); expect(f.__s().hitsEl).toBe('');
    const g = mk('wal', [hit({ kind: 'guest', id: 'g7', guestId: 'g7', studentId: undefined, name: 'Walk Inn' })]);
    g._busSearchAdd(0); expect(g.__s().confirm).toEqual([[{ guestId: 'g7' }, 'Walk I']]);
    const h = mk('x', []); expect(() => h._busSearchAdd(5)).not.toThrow(); expect(h.__s().confirm).toEqual([]);
  });
  it('+ New student: name, gender and grade are needed; it posts a guest only (never /bus/riders), then opens the confirm sheet on the guest', async () => {
    const f = mk('mia quill', []);
    f.busNewStudent(); expect(f.__s().modal).toContain('New student'); expect(f.__s().modal).toContain('value="mia"'); expect(f.__s().modal).toContain('value="quill"');
    // the sandbox has no form fields, so the empty-name guard is what runs here
    await f.busSaveNewStudent({ getAttribute: () => null });
    expect(f.__s().toasts).toEqual(['Name and gender are needed']); expect(f.__s().posts).toEqual([]);
    const src = extractFn(loadIndexHtml(), 'busSaveNewStudent');
    expect(src).toContain("'/bus/guests?'"); expect(src).not.toContain('/bus/riders'); expect(src).toContain('_busAddrConfirm({ guestId: g.id }');
  });
  it('the Board has no other path that adds a student: no /bus/riders post outside _busAddrConfirm in the new search code', () => {
    for (const n of ['busSearch', '_busHitsHtml', '_busSearchAdd', 'busNewStudent', 'busSaveNewStudent']) expect(extractFn(loadIndexHtml(), n), n).not.toMatch(/\/bus\/riders/);
  });
});

// A-19 (bus simplify): the sticky bar, Fill and Map (BB-8, FL-1, FL-2, FL-4, FL-5, PM-6).
describe('Bottom bar, Fill and Map (BB-8, FL-5, PM-6)', () => {
  const bar = (v: Record<string, unknown>, suburbs = false) => loadFns(['_busBarHtml'], `const BUS = {};`)._busBarHtml({ run: { readOnly: false }, fillable: 0, ...v }, suburbs);
  it('T8: the bar is one row: Fill seats (N), Suggest moves, Map (no Suburbs); Fill is disabled at 0', () => {
    const h0 = bar({ fillable: 0 });
    expect(h0).toContain('Fill seats (0)'); expect(h0).toMatch(/<button[^>]*disabled[^>]*onclick="busFill\(\)"/);
    for (const w of ['>Suggest moves<', '>Map<']) expect(h0).toContain(w);
    expect(h0).not.toContain('Suburbs');
    const h3 = bar({ fillable: 3 });
    expect(h3).toContain('Fill seats (3)'); expect(h3).not.toMatch(/disabled[^>]*onclick="busFill\(\)"/);
  });
  it('the Suburbs chip reflects the toggle; a past night disables Fill and Suggest but not Map', () => {
    const chip = (sub: boolean) => loadFns(['_busSuburbsChipHtml', '_busSuburbsOn'], `const BUS = { suburbs: ${sub} };`)._busSuburbsChipHtml();
    expect(chip(true)).toContain('aria-pressed="true"'); expect(chip(false)).toContain('aria-pressed="false"'); expect(chip(true)).toContain('>Suburbs<');
    const ro = bar({ run: { readOnly: true }, fillable: 4 });
    expect(ro).toContain('Fill seats (0)'); expect(ro).toMatch(/disabled[^>]*onclick="busSuggest\(\)"/); expect(ro).not.toMatch(/disabled[^>]*onclick="busMap\(\)"/);
  });
  it('the Board has the bar and no Show/Hide suburbs header button', () => {
    const src = extractFn(loadIndexHtml(), '_busBoardHtml');
    expect(src).toContain('_busBarHtml('); expect(src).not.toContain('Show suburbs'); expect(src).not.toContain('Hide suburbs');
  });
  const fill = (reply: unknown, o: { fail?: boolean; blocked?: boolean } = {}) => loadFns(['busFill', 'busUndo'],
    `const BUS = { filling: false }; const S = { page: 'bus' }; let __sent = [], __toasts = [], __errs = [], __renders = 0;
     function renderBus() { __renders++; } function toast(m, opt) { __toasts.push([m, opt && opt.action ? opt.action.label + ':' + opt.action.onclick : null]); } function showUndoToast(m, fn) { __toasts.push([m, 'Undo:' + fn.name + '()']); } function toastErr(m) { __errs.push(m); }
     function _busBlockWrite() { return ${!!o.blocked}; }
     async function _busSend(method, path, body) { __sent.push([method, path, body]); if (${!!o.fail}) throw new Error('Cars are full <b>'); return ${JSON.stringify(reply)}; }
     function __s() { return { sent: __sent, toasts: __toasts, errs: __errs, filling: BUS.filling }; }`, ['busFill', 'busUndo', '__s']);
  it('Fill posts /bus/run/fill and toasts "3 placed" with an Undo action that posts /bus/run/undo', async () => {
    const f = fill({ placed: 3, undoUntil: '2026-12-04T10:00:00Z' });
    await f.busFill();
    expect(f.__s().sent).toEqual([['POST', '/bus/run/fill', {}]]);
    expect(f.__s().toasts).toEqual([['3 placed', 'Undo:busUndo()']]); expect(f.__s().filling).toBe(false);
    await f.busUndo();
    expect(f.__s().sent[1]).toEqual(['POST', '/bus/run/undo', undefined]); expect(f.__s().toasts[1][0]).toBe('Undone');
  });
  it('Fill with nobody placed says so with no Undo; an error shows once and clears the busy flag; a held lock sends nothing', async () => {
    const f0 = fill({ placed: 0, undoUntil: null }); await f0.busFill();
    expect(f0.__s().toasts).toEqual([['No one could be placed', null]]);
    const f1 = fill(null, { fail: true }); await f1.busFill();
    expect(f1.__s().errs).toEqual(['Cars are full <b>']); expect(f1.__s().filling).toBe(false);
    const f2 = fill({ placed: 1 }, { blocked: true }); await f2.busFill();
    expect(f2.__s().sent).toEqual([]);
  });
  it('Map fetches /bus/analysis/map for any login and shows the image as a data URL; a failure says Map unavailable', async () => {
    const mk = (status: number) => loadFns(['busMap', '_busFetchMap'], `
      let __modal = '', __el = { outerHTML: '' }; const API = { authed: (u) => fetch(u) }; const S = { user: { role: 'leader' } };
      function _busQs() { return 'now=N'; } function esc(s) { return String(s).replace(/"/g, '&quot;'); } function _handleAuthExpired() {}
      function modal(h) { __modal = h; } function closeModal() {}
      const document = { getElementById: () => __el };
      let __url = '';
      async function fetch(u) { __url = u; return { status: ${status}, ok: ${status === 200}, blob: async () => ({}) }; }
      class FileReader { readAsDataURL() { this.result = 'data:image/png;base64,AAA'; setTimeout(() => this.onload(), 0); } }
      function __s() { return { modal: __modal, el: __el.outerHTML, url: __url }; }`, ['busMap', '__s']);
    const ok = mk(200); await ok.busMap();
    expect(ok.__s().url).toBe('/bus/analysis/map?now=N'); expect(ok.__s().modal).toContain('Loading map'); expect(ok.__s().el).toContain('src="data:image/png;base64,AAA"');
    const bad = mk(500); await bad.busMap(); expect(bad.__s().el).toContain('Map unavailable'); expect(bad.__s().el).not.toContain('<img');
  });
  it('the Routes header button, analysis screen, Re-generate, Unassign all, Lock and Try +N cars are gone from the module', () => {
    const html = loadIndexHtml();
    const mod = html.slice(html.indexOf('/* ── BUS MODULE ── */'), html.indexOf('/* ── END BUS MODULE ── */'));
    for (const s of ['Re-generate', 'Unassign all', 'Try +', 'busGenerate', 'busRoutesMenu', 'busOpenAnalysis', '_busAnalysisHtml', 'busTryCars', 'busLockCar', 'bus-lock-chk', '_busRoutesHtml', '_busRoutesHead', 'Back to Assign'])
      expect(mod, s).not.toContain(s);
    expect(html).not.toMatch(/\/bus\/run\/generate|\/bus\/analysis\/extra-cars|\/bus\/run\/unassign/);
  });
});

// A-20 (bus simplify): the Suggest sheet (SG-1, SG-2, SG-5, M9).
describe('Suggest moves sheet (SG-1, SG-2, SG-5)', () => {
  const mv = (o: Record<string, unknown> = {}) => ({ riderId: 'r1', name: 'Dummyton Wells', grade: 9, fromCarId: 'rv1', toCarId: 'rv2', toCarName: 'YA Van', savedMin: 9, nearName: 'Sample Hart', nearMin: 3, ...o });
  const mk = (reply: unknown, o: { fail?: boolean; moveFail?: boolean; version?: number } = {}) => loadFns(
    ['busSuggest', '_busSuggestHtml', '_busSgSentence', '_busSgDraw', 'busSuggestHide', 'busSuggestMove', '_busShortName', 'esc'],
    `const BUS = { sg: null, view: { run: { readOnly: false, version: ${o.version ?? 5} }, riders: [{ id: 'r1', gender: 'male' }, { id: 'r2', gender: 'female' }, { id: 'r3', gender: null }] } };
     let __gets = 0, __sent = [], __modal = '', __errs = [], __box = { innerHTML: '' }, __blocked = false;
     const document = { getElementById: (id) => (id === 'bus-sg' ? __box : null) };
     function icS(n) { return '<i ' + n + '>'; } function modal(h) { __modal = h; __box.innerHTML = h.includes('id="bus-sg">') ? '' : ''; }
     function closeModal() {} function toastErr(m) { __errs.push(m); } function _busBlockWrite() { return __blocked; }
     async function _busGet(p) { __gets++; if (${!!o.fail}) throw new Error('offline <b>'); return ${JSON.stringify(reply)}; }
     async function _busSend(m, p, b) { __sent.push([m, p, b]); if (${!!o.moveFail}) throw new Error('Car is full'); BUS.view.run.version++; return {}; }
     function __s() { return { gets: __gets, sent: __sent, modal: __modal, html: __box.innerHTML, errs: __errs, sg: BUS.sg }; }
     function __bump() { BUS.view.run.version++; }`,
    ['busSuggest', '_busSuggestHtml', '_busSgSentence', 'busSuggestHide', 'busSuggestMove', '__s', '__bump']);
  it('one GET per tap; the sheet says Suggest moves and "Nothing moves until you tap Move."', async () => {
    const f = mk({ version: 5, moves: [mv()] });
    await f.busSuggest();
    expect(f.__s().gets).toBe(1); expect(f.__s().modal).toContain('Suggest moves');
    expect(f.__s().html).toContain('Nothing moves until you tap Move.');
  });
  it('the row reads "Move Dummyton W to YA Van: saves ~9 min. He lives 3 min from Sample H."; She for a girl; They for no gender', () => {
    const f = mk({ version: 5, moves: [] });
    expect(f._busSgSentence(mv())).toBe('Move <b>Dummyton W</b> to YA Van: saves ~9 min. He lives 3 min from Sample H.');
    expect(f._busSgSentence(mv({ riderId: 'r2' }))).toContain('She lives 3 min from Sample H.');
    expect(f._busSgSentence(mv({ riderId: 'r3' }))).toContain('They live 3 min from Sample H.');
    expect(f._busSgSentence(mv({ riderId: 'nobody' }))).toContain('They live');
  });
  it('M9: no near student (or no distance) drops the second sentence', () => {
    const f = mk({ version: 5, moves: [] });
    for (const o of [{ nearName: '' }, { nearName: null }, { nearMin: null }, { nearMin: undefined }]) {
      const s = f._busSgSentence(mv(o)); expect(s).toBe('Move <b>Dummyton W</b> to YA Van: saves ~9 min.'); expect(s).not.toContain('lives');
    }
  });
  it('names with an apostrophe, 60+ characters or markup are escaped in the sentence', () => {
    const f = mk({ version: 5, moves: [] });
    const long = 'A'.repeat(70);
    const s = f._busSgSentence(mv({ name: "D'Arcy Lee", toCarName: '<img src=x onerror=alert(1)>', nearName: `Zed ${long}` }));
    expect(s).not.toContain('<img'); expect(s).toContain('&lt;img'); expect(s).toContain('D&#39;Arcy L'); expect(s).toContain('Zed A');
    expect(s).not.toContain(long);
  });
  it('empty: "Looks good, no big savings."; unavailable shows the reason and never "Looks good"', async () => {
    const e = mk({ version: 5, moves: [] }); await e.busSuggest(); expect(e.__s().html).toContain('Looks good, no big savings.');
    const u = mk({ version: 5, moves: [], unavailable: true, reason: 'Set the church address in Drop home settings first' }); await u.busSuggest();
    expect(u.__s().html).toContain('Set the church address in Drop home settings first'); expect(u.__s().html).not.toContain('Looks good');
    const u2 = mk({ version: 5, moves: [], unavailable: true }); await u2.busSuggest();
    expect(u2.__s().html).not.toContain('Looks good'); expect(u2.__s().html).toContain('not available');
    const x = mk(null, { fail: true }); await x.busSuggest();
    expect(x.__s().html).toContain('offline &lt;b&gt;'); expect(x.__s().html).not.toContain('Looks good');
  });
  it('copy never promises a number of moves', () => {
    const src = extractFn(loadIndexHtml(), '_busSuggestHtml') + extractFn(loadIndexHtml(), 'busSuggest');
    expect(src).not.toMatch(/\b(3|three) (moves|suggestions)\b/i);
  });
  it('Move posts /bus/riders/:id/move with the target car, then disables the other rows; X hides one locally', async () => {
    const f = mk({ version: 5, moves: [mv(), mv({ riderId: 'r2', name: 'Dummyton Kay', toCarId: 'rv3', toCarName: 'Frogs Van' }), mv({ riderId: 'r3', name: 'Sample Tran' })] });
    await f.busSuggest();
    f.busSuggestHide('r3');
    expect(f._busSuggestHtml()).not.toContain('Sample T');
    await f.busSuggestMove('r1');
    expect(f.__s().sent).toEqual([['POST', '/bus/riders/r1/move', { runVehicleId: 'rv2' }]]);
    const h = f._busSuggestHtml();
    expect(h).toContain('Moved'); expect(h).toContain('The cars changed');
    expect(h).toMatch(/disabled[^>]*onclick="busSuggestMove\('r2'\)"/);
    expect(h).toContain("busSuggestHide('r2')");
  });
  it('Move failure shows the error once and keeps the rows enabled', async () => {
    const f = mk({ version: 5, moves: [mv()] }, { moveFail: true });
    await f.busSuggest(); await f.busSuggestMove('r1');
    expect(f.__s().errs).toEqual(['Car is full']); expect(f._busSuggestHtml()).not.toMatch(/disabled/);
  });
  it('ids only go through onclick, never names; a past night opens nothing', async () => {
    const f = mk({ version: 5, moves: [mv({ name: "O'Neil <b>" })] }); await f.busSuggest();
    const h = f._busSuggestHtml(); expect(h).toContain("busSuggestMove('r1')"); expect(h).not.toMatch(/onclick="[^"]*O'Neil/);
    const ro = loadFns(['busSuggest'], `const BUS = { view: { run: { readOnly: true } } }; let n = 0; async function _busGet() { n++; return {}; } function modal() { n++; } function __n() { return n; }`, ['busSuggest', '__n']);
    await ro.busSuggest(); expect(ro.__n()).toBe(0);
  });
});

// A-21 (bus simplify): "+ car", the pencil sheet, the More menu and Cars tonight (BB-9, BB-10, BB-14, BB-15).
describe('Add a car, edit sheet, More menu (BB-9, BB-10, BB-14, BB-15)', () => {
  const leaders = [{ id: 'L1', name: 'Sample Tran', gender: 'female' }, { id: 'L2', name: "Sam O'Neil <b>", gender: 'male' }, { id: 'L3', name: 'No Gender', gender: null }];
  const view = (over: Record<string, unknown> = {}) => ({ run: { readOnly: false }, leaders,
    fleet: [{ id: 'v1', name: 'Frogs Van', plate: 'P1', seats: 5, endsAt: 'church', kind: 'car' }],
    vehicles: [{ id: 'rv1', vehicleId: 'v1', name: 'Frogs Van', kind: 'car', running: true, seats: 5, capacity: 5, endsAt: 'address', endsAddress: '9 Hall St', endsPlaceId: 'P', leaderIds: ['L1'], leaderNames: ['Sample T'], colourIndex: 0 },
      { id: 'rv2', vehicleId: 'v2', name: 'YA Van', kind: 'car', running: false, seats: 4, capacity: 4, leaderIds: [], leaderNames: [], colourIndex: 1 }],
    riders: [], ...over });
  const FN = ['busCarSheet', 'busNewCarSheet', '_busCarRow', '_busBackText', 'busCarOn', 'busDrivingSheet', 'busDriveCar', 'busSaveNewCar', '_busCarLeader', 'busRetryCarLeader', 'busEditVehicle', 'busSaveVehicle', 'busMore', '_busEndsAtField', '_busAcField', '_busUuid', '_once', '_reqId', 'esc'];
  const mk = (o: { v?: unknown; user?: unknown; fields?: Record<string, string>; placeId?: string | null; patchFail?: boolean; patchReply?: unknown; modules?: string } = {}) => loadFns(FN,
    `const BUS = { ac: {}, carRetry: null, view: ${JSON.stringify(o.v || view())} };
     const S = { user: ${JSON.stringify(o.user || { role: 'admin' })}, settings: { ministryConfig: { modules: { busConsentForm: '${o.modules || 'on'}' } } } };
     const _inFlight = new Set(); function _lkUuid() { return 'req1'; }
     const __f = ${JSON.stringify(o.fields || {})};
     const document = { getElementById: (id) => (id in __f ? { value: __f[id] } : id === 'mo-overlay' ? {} : null), querySelectorAll: () => [{ value: 'L1' }, { value: 'L3' }] };
     let __calls = [], __modal = [], __toasts = [], __errs = [], __closed = 0;
     function icS() { return ''; } function icN() { return ''; } function _busCarColour() { return '#000'; } function _busQs() { return 'now=N'; }
     function _busAcValue() { return { address: ${JSON.stringify((o.fields || {})['ac-last-addr'] || '')}, placeId: ${JSON.stringify(o.placeId ?? null)} }; }
     function modal(h) { __modal.push(h); } function closeModal() { __closed++; } function toast(m) { __toasts.push(m); } function toastErr(m) { __errs.push(m); }
     const window = {}; function busy(btn, work) { return Promise.resolve().then(work); } async function busRefresh() {} function renderBus() {} function getMyLeaderId() { return 'L2'; }
     const API = { post: async (u, b) => { __calls.push(['POST', u, b]); return { id: 'v9', name: b.name }; }, patch: async (u, b) => { __calls.push(['PATCH', u, b]); return {}; } };
     let __patchFail = ${!!o.patchFail};
     async function _busSend(m, p, b) { __calls.push([m, p, b]); if (__patchFail) throw new Error('Leader not saved <b>'); return ${JSON.stringify(o.patchReply || {})}; }
     function __s() { return { calls: __calls, modal: __modal, toasts: __toasts, errs: __errs, closed: __closed, retry: BUS.carRetry, tab: BUS.tab }; }
     function __fixFail(v) { __patchFail = v; }`,
    [...FN, '__s', '__fixFail']);
  it('Add a car lists the saved cars that are off; one tap puts one on and says who came back; none off goes straight to New car', async () => {
    const f = mk(); f.busCarSheet(); const h = f.__s().modal[0];
    expect(h).toContain('YA Van'); expect(h).toContain('4 seats'); expect(h).not.toContain('Frogs Van'); expect(h).toContain("busCarOn('rv2')"); expect(h).toContain("busNewCarSheet('busCarSheet')");
    await f.busCarOn('rv2');
    expect(f.__s().calls).toEqual([['PATCH', '/bus/run/vehicles/rv2', { running: true }]]); expect(f.__s().toasts).toEqual(['YA Van added']); expect(f.__s().closed).toBe(1);
    const pb = mk({ patchReply: { pulledBack: 2 } }); await pb.busCarOn('rv2'); expect(pb.__s().toasts).toEqual(['YA Van added · 2 students back in it']);
    const nl = mk({ patchReply: { note: 'Add a leader first' } }); await nl.busCarOn('rv2'); expect(nl.__s().toasts).toEqual(['YA Van added · Add a leader first']);
    const bad = mk({ patchFail: true }); await bad.busCarOn('rv2'); expect(bad.__s().closed).toBe(0); expect(bad.__s().errs).toHaveLength(1);
    const all = mk({ v: view({ vehicles: [view().vehicles[0]] }) }); all.busCarSheet(); expect(all.__s().modal[0]).toContain('New car'); expect(all.__s().modal[0]).toContain('>Cancel<');
  });
  it("I'm driving tonight lists every saved car, tonight's first; a car that is off goes on with me in one save", async () => {
    const v = view({ vehicles: [view().vehicles[1], view().vehicles[0], { ...view().vehicles[0], id: 'rvB', kind: 'bus', name: 'Charter' }] });
    const f = mk({ v }); f.busDrivingSheet(); const h = f.__s().modal[0];
    expect(h.indexOf('Frogs Van')).toBeLessThan(h.indexOf('YA Van')); expect(h).toContain('Not on tonight'); expect(h).toContain('Sample T'); expect(h).not.toContain('Charter');
    await f.busDriveCar('rv2');
    expect(f.__s().calls).toEqual([['PATCH', '/bus/run/vehicles/rv2', { leaderIds: ['L2'], running: true }]]); expect(f.__s().tab).toBe('mycar');
    const g = mk(); await g.busDriveCar('rv1');
    expect(g.__s().calls).toEqual([['PATCH', '/bus/run/vehicles/rv1', { leaderIds: ['L1', 'L2'] }]]); expect(g.__s().toasts).toEqual([]);
    const n = mk(); n.busNewCarSheet('busDrivingSheet'); expect(n.__s().modal[0]).toContain('value="L2" selected'); expect(n.__s().modal[0]).toContain('onclick="busDrivingSheet()">Back<');
  });
  it('the pencil sheet has Not driving tonight, only for a car that is on', () => {
    const f = mk(); f.busEditVehicle('v1'); expect(f.__s().modal[0]).toMatch(/busCarOff\('rv1'\)">Not driving tonight</);
    const ro = mk({ v: view({ run: { readOnly: true } }) }); ro.busEditVehicle('v1'); expect(ro.__s().modal[0]).not.toContain('Not driving tonight');
  });
  it('New car sheet: the four fields with the exact words; leaders carry their gender; names are escaped', () => {
    const f = mk(); f.busNewCarSheet();
    const h = f.__s().modal[0];
    for (const w of ['New car', 'Name', 'Total seats, leaders included', 'id="ac-seats" type="number" min="1" max="60" value="5"', 'Last stop (optional)', 'Leader', 'No leader yet', 'Sample Tran · female', 'No Gender<']) expect(h, w).toContain(w);
    expect(h).toContain('Sam O&#39;Neil &lt;b&gt; · male'); expect(h).not.toContain('<b>');
    expect(h).not.toMatch(/Charter|plate|Plate/);
  });
  it('+ car with a leader is two calls in order: POST /bus/vehicles (a car, with a request id), then PATCH the run car {leaderIds}', async () => {
    const v = view({ vehicles: [...view().vehicles, { id: 'rv9', vehicleId: 'v9', name: 'Codeman Car', running: true, leaderIds: [] }] });
    const f = mk({ v, fields: { 'ac-name': ' Codeman Car ', 'ac-seats': '4', 'ac-leader': 'L1' } });
    await f.busSaveNewCar({ nodeType: 1 });
    const c = f.__s().calls;
    expect(c[0][0]).toBe('POST'); expect(c[0][1]).toBe('/bus/vehicles?now=N');
    expect(c[0][2]).toMatchObject({ name: 'Codeman Car', seats: 4, kind: 'car', endsAt: 'church', endsAddress: null, endsPlaceId: null, requestId: 'req1' });
    expect(c[1]).toEqual(['PATCH', '/bus/run/vehicles/rv9', { leaderIds: ['L1'] }]);
    expect(f.__s().toasts).toEqual(['Codeman Car added']); expect(f.__s().closed).toBe(1);
  });
  it('+ car with no leader is one call; a last stop needs a picked address; empty name or silly seats stop early', async () => {
    const a = mk({ fields: { 'ac-name': 'Van', 'ac-seats': '6', 'ac-leader': '' } }); await a.busSaveNewCar({ nodeType: 1 });
    expect(a.__s().calls.map((c: unknown[]) => c[0])).toEqual(['POST']);
    const b = mk({ fields: { 'ac-name': 'Van', 'ac-seats': '6', 'ac-leader': '', 'ac-last-addr': '1 A St' }, placeId: null }); await b.busSaveNewCar({ nodeType: 1 });
    expect(b.__s().calls).toEqual([]); expect(b.__s().toasts).toEqual(['Pick the address from the suggestions list']);
    const c = mk({ fields: { 'ac-name': 'Van', 'ac-seats': '6', 'ac-leader': '', 'ac-last-addr': '1 A St' }, placeId: 'PX' }); await c.busSaveNewCar({ nodeType: 1 });
    expect(c.__s().calls[0][2]).toMatchObject({ endsAt: 'address', endsAddress: '1 A St', endsPlaceId: 'PX' });
    for (const fields of [{ 'ac-name': '', 'ac-seats': '4' }, { 'ac-name': 'V', 'ac-seats': '0' }, { 'ac-name': 'V', 'ac-seats': '99' }, { 'ac-name': 'V', 'ac-seats': 'x' }]) {
      const d = mk({ fields: { 'ac-leader': '', ...fields } }); await d.busSaveNewCar({ nodeType: 1 }); expect(d.__s().calls).toEqual([]);
    }
  });
  it('the leader call failing leaves exactly one car and shows Retry on the leader only; Retry sends the PATCH again, never a second car', async () => {
    const v = view({ vehicles: [...view().vehicles, { id: 'rv9', vehicleId: 'v9', name: 'Codeman Car', running: true, leaderIds: [] }] });
    const f = mk({ v, patchFail: true, fields: { 'ac-name': 'Codeman Car', 'ac-seats': '4', 'ac-leader': 'L2' } });
    await f.busSaveNewCar({ nodeType: 1 });
    const posts = () => f.__s().calls.filter((c: unknown[]) => c[0] === 'POST');
    expect(posts()).toHaveLength(1);
    const sheet = f.__s().modal[f.__s().modal.length - 1];
    expect(sheet).toContain('Codeman Car added'); expect(sheet).toContain('The leader was not saved'); expect(sheet).toContain('Leader not saved &lt;b&gt;');
    expect(sheet).toContain("busRetryCarLeader('v9','L2')"); expect(sheet).toContain('Retry leader');
    expect(f.__s().closed).toBe(0);
    f.__fixFail(false);
    f.busRetryCarLeader('v9', 'L2'); await new Promise((r) => setTimeout(r, 0));
    expect(posts()).toHaveLength(1);
    expect(f.__s().calls.filter((c: unknown[]) => c[0] === 'PATCH')).toHaveLength(2);
    expect(f.__s().toasts).toEqual(['Codeman Car added']);
  });
  it('a car that has not reached the board yet also offers Retry instead of throwing', async () => {
    const f = mk({ fields: { 'ac-name': 'Ghost', 'ac-seats': '4', 'ac-leader': 'L1' } });
    await f.busSaveNewCar({ nodeType: 1 });
    expect(f.__s().modal[f.__s().modal.length - 1]).toContain('Retry leader');
  });
  it('the pencil sheet holds name, seats, Ends at and leader checkboxes; no charter tick, no plate, no Tonight only', () => {
    const f = mk(); f.busEditVehicle('v1');
    const h = f.__s().modal[0];
    for (const w of ['id="ve-name"', 'id="ve-seats"', 'id="ve-ends"', 'id="ve-leaders"', 'Sample Tran', 'Archive car']) expect(h, w).toContain(w);
    expect(h).toMatch(/value="L1" checked/); expect(h).not.toMatch(/value="L2" checked/);
    expect(h).not.toMatch(/ve-bus|Charter|ve-plate|ve-tonight|Tonight only/);
    expect(h).toContain('Sam O&#39;Neil &lt;b&gt;'); expect(h).toContain("busSaveVehicle('v1', this)");
    mk().busEditVehicle('nope'); // unknown id: no throw
  });
  it('Save patches the fleet car, then tonight\'s car with Ends at and the ticked leaders', async () => {
    const f = mk({ fields: { 've-name': 'Frogs Van 2', 've-seats': '6', 've-ends': 'church' } });
    await f.busSaveVehicle('v1', { nodeType: 1 });
    expect(f.__s().calls).toEqual([
      ['PATCH', '/bus/vehicles/v1?now=N', { name: 'Frogs Van 2', plate: 'P1', seats: 6, kind: 'car', endsAt: 'church', endsAddress: null, endsPlaceId: null }],
      ['PATCH', '/bus/run/vehicles/rv1', { endsAt: 'church', endsAddress: null, endsPlaceId: null, leaderIds: ['L1', 'L3'] }]]);
    const g = mk({ fields: { 've-name': 'X', 've-seats': '6', 've-ends': 'address' }, placeId: null }); await g.busSaveVehicle('v1', { nodeType: 1 });
    expect(g.__s().calls).toEqual([]); expect(g.__s().toasts).toEqual(['Pick the address from the suggestions list']);
  });
  it('I1: a car whose end address is hidden still saves and archives: the sheet says keep, no end is sent on the run PATCH, none is invented', async () => {
    const hidden = { ...view(), fleet: [{ id: 'v1', name: 'Frogs Van', plate: 'P1', seats: 5, endsAt: 'address', endsAddress: null, endsPlaceId: null, kind: 'car' }],
      vehicles: [{ ...view().vehicles[0], endsAddress: null, endsPlaceId: null }, view().vehicles[1]] };
    const e = mk({ v: hidden }); e.busEditVehicle('v1');
    expect(e.__s().modal[0]).toContain('Leave blank to keep the current address.');
    const f = mk({ v: hidden, fields: { 've-name': 'Frogs Van', 've-seats': '6', 've-ends': 'address' }, placeId: null });
    await f.busSaveVehicle('v1', { nodeType: 1 });
    expect(f.__s().toasts).toEqual(['Saved']);
    expect(f.__s().calls).toEqual([
      ['PATCH', '/bus/vehicles/v1?now=N', { name: 'Frogs Van', plate: 'P1', seats: 6, kind: 'car', endsAt: 'address', endsAddress: '', endsPlaceId: null }],
      ['PATCH', '/bus/run/vehicles/rv1', { leaderIds: ['L1', 'L3'] }]]); // no endsAt / endsAddress / endsPlaceId on the run PATCH
    // a car that ends at the church and is switched to Address with nothing picked is still refused
    const g = mk({ fields: { 've-name': 'X', 've-seats': '6', 've-ends': 'address' }, placeId: null, v: { ...hidden, vehicles: [{ ...hidden.vehicles[0], endsAt: 'church' }, hidden.vehicles[1]] } });
    await g.busSaveVehicle('v1', { nodeType: 1 });
    expect(g.__s().toasts).toEqual(['Pick the address from the suggestions list']);
  });
  it('none of the removed strings', () => {
    const html = loadIndexHtml();
    const board = ['_busBoardHtml', '_busBlockHtml', 'busEditVehicle', 'busCarSheet', 'busNewCarSheet'].map((n) => extractFn(html, n)).join('\n');
    for (const s of ['Leader pool', 'Own cars', 'more leader', 'Charter bus', 've-bus', 'seats for youth', 'busEditPoolSheet', 'busMore()']) expect(board, s).not.toContain(s);
  });
  it('More: everyone sees Log a lift on another day; admin and oversight also Past and Forms; only admin Drop home settings', () => {
    const rows = (role: string, modules = 'on') => { const f = mk({ user: { role }, modules }); f.busMore(); return f.__s().modal[0] as string; };
    for (const role of ['leader', 'quad', 'oversight', 'admin']) { const h = rows(role); expect(h).not.toContain('Cars tonight'); expect(h).toContain('Log a lift on another day'); }
    expect(rows('leader')).not.toMatch(/Past|Forms|Drop home settings/); expect(rows('quad')).not.toMatch(/Past|Forms|Drop home settings/);
    const ov = rows('oversight'); expect(ov).toContain('>Past<'); expect(ov).toContain('>Forms<'); expect(ov).not.toContain('Drop home settings');
    expect(rows('admin')).toContain('Drop home settings');
    expect(rows('admin', 'off')).not.toContain('>Forms<');
  });
});

// A-22 (bus simplify): My car (MC-1 to MC-8).
describe('My car (MC-1 to MC-8)', () => {
  const stop = (i: number, over: Record<string, unknown> = {}) => ({ id: `r${i}`, name: `Sample ${String.fromCharCode(64 + i)}`, address: `${i} Test Rd, Dummyton QLD`, placeId: `P${i}`, mobile: '0400 000 00' + i, droppedAt: null, grade: 9, ...over });
  const mc = (n = 2, over: Record<string, unknown> = {}) => ({ vehicle: { id: 'rv1', name: 'Frogs Van', kind: 'car', leaderIds: ['L1', 'L2'], leaderNames: ['Sample T', 'Sam L'], endsAt: 'church', seats: 5 },
    stops: Array.from({ length: n }, (_, i) => stop(i + 1)), warnings: [], log: null, churchAddress: '1 Church St, Dummyton QLD', churchPlaceId: 'PC', ...over });
  const FN = ['_busMyCarHtml', '_busLogDraftOf', 'busLogNote', '_busWarnText', '_busShortName', 'busLogNav', 'busAllHome', 'busToggleDropped', 'busEditStops', 'busMoveStop', 'busOptimiseMyCar', '_busMapsLinks', '_busSuburb', '_once', '_busFmtTime', 'dncChip', 'esc'];
  const cars = [{ id: 'rv1', name: 'Frogs Van', running: true, kind: 'car', leaderIds: ['L1', 'L2'] }];
  const mk = (o: { myCar?: unknown; driving?: unknown; role?: string; failOn?: number; status?: number; logs?: boolean; cars?: unknown[]; swapping?: boolean } = {}) => loadFns(FN,
    `const BUS = { swapping: ${!!o.swapping}, view: { driving: ${JSON.stringify(o.driving === undefined ? { carName: 'Frogs Van', students: 2 } : o.driving)}, run: {}, vehicles: ${JSON.stringify(o.cars || cars)} }, myCar: ${JSON.stringify(o.myCar === undefined ? mc() : o.myCar)}, logDraft: null };
     const S = { user: { role: '${o.role || 'leader'}' } }; const _inFlight = new Set();
     let __sent = [], __opened = [], __toasts = [], __errs = [], __modal = [], __order = [], __repaints = 0;
     const window = { open: (...a) => { __opened.push(a); __order.push('open'); } }; let __extHandled = false; function _extOpen(ev, u) { return !__extHandled; } function __handled(v) { __extHandled = v; }
     function getMyLeaderId() { return 'L1'; } function _busToday() { return '2026-12-08'; } function icS() { return ''; } function progBar() { return '<!--loading-->'; }
     function _busMyLogsSection() { return '<!--logs-->'; }
     function busy(btn, work) { return Promise.resolve().then(work).catch((e) => { __errs.push(e.message); throw e; }); }
     async function _busSend(m, p, b, q) { __order.push('send'); __sent.push([m, p, b, q]); const n = __sent.length;
       if (${o.failOn || 0} === n) { const e = new Error('Server said no'); e.status = ${o.status || 400}; throw e; }
       if (p === '/bus/my-car/log') { BUS.myCar = { ...BUS.myCar, log: { savedAt: '2026-12-08T09:31:00', savedBy: 'Sample T', note: b.note, stale: false } }; return BUS.myCar; } return { optimised: true }; }
     async function busRefresh() {} function renderBus() { __repaints++; } function toast(m) { __toasts.push(m); } function toastErr(m) { __errs.push(m); }
     function modal(h) { __modal.push(h); } function closeModal() {} function phoneLink() { return ''; }
     function __s() { return { sent: __sent, opened: __opened, toasts: __toasts, errs: __errs, modal: __modal, order: __order, repaints: __repaints, BUS }; }`,
    [...FN, '__s', '__handled']);
  it('_busToday uses the 06:00 cutoff (lift ask, Log a lift, the consent year)', () => {
    const at = (args: string) => `const __RD = globalThis.Date; class Date extends __RD { constructor(...a) { super(...(a.length ? a : [${args}])); } }`;
    expect(loadFns(['_busToday', '_busLocalNow'], at('2026, 9, 10, 0, 40'))._busToday()).toBe('2026-10-09'); // Sat 00:40 -> Friday
    expect(loadFns(['_busToday', '_busLocalNow'], at('2026, 9, 14, 19, 0'))._busToday()).toBe('2026-10-14');
    expect(loadFns(['_busToday', '_busLocalNow'], at('2026, 10, 1, 3, 0'))._busToday()).toBe('2026-10-31'); // month edge
  });
  it('M3: a saved warning note goes back unchanged when the log is saved again', async () => {
    const f = mk({ myCar: mc(2, { warnings: [{ kind: 'consent', riderId: 'r1', note: 'Parent away' }, { kind: 'alone', riderId: null }] }) });
    await f.busLogNav({ nodeType: 1 });
    expect(f.__s().sent[0][2].warnings).toEqual([{ kind: 'consent', riderId: 'r1', note: 'Parent away' }, { kind: 'alone', riderId: null, note: '' }]);
  });
  it('M1: Maps goes through _extOpen: when it takes the link (installed Android app) nothing is opened here, and the log still saves', async () => {
    const f = mk(); f.__handled(true); await f.busLogNav({ nodeType: 1 }, { type: 'click' });
    expect(f.__s().opened).toEqual([]); expect(f.__s().sent).toHaveLength(1);
    const g = mk(); await g.busLogNav({ nodeType: 1 }, { type: 'click' }); expect(g.__s().opened).toHaveLength(1);
  });
  it('header: car name, leaders and one warning line per broken rule; the church line asks the right person', () => {
    const h = mk({ myCar: mc(2, { warnings: [{ kind: 'alone', riderId: null }, { kind: 'consent', riderId: 'r1' }] }) })._busMyCarHtml();
    expect(h).toContain('Frogs Van'); expect(h).toContain('Sample T, Sam L');
    expect(h).toContain('1 leader alone with 1 student'); expect(h).toContain('No drop home consent 2026: Sample A');
    expect(mk({ myCar: mc(2, { churchAddress: null }), role: 'admin' })._busMyCarHtml()).toContain('Set the church address in Drop home settings');
    expect(mk({ myCar: mc(2, { churchAddress: null }) })._busMyCarHtml()).toContain('Ask an admin to set the church address');
  });
  it('Y18: one pill per running car that is not the bus, mine pressed, the leaders under them; no car title', () => {
    const list = [...cars, { id: 'rv2', name: "O'Brien <i>Van</i>", running: true, kind: 'car', leaderIds: [] }, { id: 'rv3', name: 'Off Car', running: false, kind: 'car', leaderIds: [] },
      { id: 'rv4', name: 'Big Bus', running: true, kind: 'bus', leaderIds: ['L1'] }];
    const h = mk({ cars: list })._busMyCarHtml();
    expect(h).toContain('<div class="gs-seg bus-cars" role="group" aria-label="Car">');
    expect(h).toContain(`<button type="button" aria-pressed="true" onclick="busSwapCar('rv1')">Frogs Van</button>`);
    expect(h).toContain(`<button type="button" aria-pressed="false" onclick="busSwapCar('rv2')">O&#39;Brien &lt;i&gt;Van&lt;/i&gt;</button>`);
    expect(h).not.toContain('Off Car'); expect(h).not.toContain('Big Bus'); expect(h).not.toContain('<div class="card-title">Frogs Van');
    expect(h.indexOf('aria-label="Car"')).toBeLessThan(h.indexOf('Sample T, Sam L'));
    const one = mk()._busMyCarHtml(); expect(one.match(/aria-pressed="true"/g)).toHaveLength(1); expect(one).not.toContain('disabled');
  });
  it('Y18: pills are off once the log is saved and while a swap runs; a bus driver keeps the car title', () => {
    const logged = mk({ myCar: mc(2, { log: { savedAt: '2026-12-08T09:31:00', note: '', stale: false } }) })._busMyCarHtml();
    expect(logged).toContain(`aria-pressed="true" disabled onclick="busSwapCar('rv1')"`);
    const swap = mk({ swapping: true })._busMyCarHtml(); expect(swap).toContain(`aria-pressed="true" disabled onclick="busSwapCar('rv1')"`);
    expect(swap).toContain('btn-full" disabled onclick="busLogNav'); expect(logged).toContain('btn-full" onclick="busLogNav'); // no log is saved for the old car mid-swap
    const bus = mk({ myCar: mc(2, { vehicle: { id: 'rv4', name: 'Big Bus', kind: 'bus', leaderIds: ['L1'], leaderNames: [] } }) })._busMyCarHtml();
    expect(bus).toContain('<div class="card-title">Big Bus'); expect(bus).not.toContain('gs-seg');
  });
  it('the stops list has number, name, street, Call as tel: (hidden with no mobile) and a drop tick by id', () => {
    const c = mc(2); (c.stops[1] as Record<string, unknown>).mobile = null;
    const h = mk({ myCar: c })._busMyCarHtml();
    expect(h).toContain('1 Test Rd, Dummyton QLD'); expect(h).toContain('href="tel:0400000001"');
    expect(h.match(/href="tel:/g)).toHaveLength(1);
    expect(h).toContain("busToggleDropped('r1', this.checked)"); expect(h).toContain("busToggleDropped('r2', this.checked)");
  });
  it('a stop name with an apostrophe or markup is escaped; null address and null grade never throw', () => {
    const c = mc(1); Object.assign(c.stops[0] as object, { name: "D'Arcy <b>Lee", address: null, grade: null, mobile: null });
    const h = mk({ myCar: c })._busMyCarHtml();
    expect(h).toContain('D&#39;Arcy &lt;b&gt;Lee'); expect(h).not.toContain('<b>Lee'); expect(h).toContain('No address');
  });
  it('removed from My car: day picker, Dropped elsewhere, edit drop time, Remove trip, Who are you, Not you, All cars', () => {
    const h = mk({ myCar: mc(3, { log: { savedAt: '2026-12-08T09:31:00', note: 'x', stale: false } }) })._busMyCarHtml();
    for (const s of ['Dropped elsewhere', 'Remove this trip', 'Remove trip', 'Who are you', 'Not you', 'All cars', 'type="date"', 'busEditDroppedTime', 'busSetTripDate', 'Car log', 'Save car log']) expect(h, s).not.toContain(s);
    const html = loadIndexHtml(); const mod = html.slice(html.indexOf('/* ── BUS MODULE ── */'), html.indexOf('/* ── END BUS MODULE ── */'));
    for (const s of ['busSetTripDate', '_busTripQs', '_busTripDate', 'BUS.tripDate', 'busElsewhereSheet', 'busEditDroppedTime', 'busRemoveOwnCar', 'busOwnCarSheet', '_busAllCarsSection', 'busCarsRefresh']) expect(mod, s).not.toContain(s);
  });
  it('the rest of the card: Edit stops (2+ stops), All home ✓, the folded note, the More rows (lift + past logs)', () => {
    const h = mk()._busMyCarHtml();
    expect(h).toContain('busEditStops()'); expect(h).toContain('All home ✓'); expect(h).toContain('busAllHome(this)');
    expect(h).toMatch(/<details class="card bus-note"><summary>Add a note<\/summary>/); expect(h).not.toMatch(/bus-note" open/);
    expect(h).toContain('busLogLift()'); expect(h).toContain('Log a lift on another day'); expect(h).toContain('<!--logs-->');
    expect(mk({ myCar: mc(1) })._busMyCarHtml()).not.toContain('busEditStops()');
    const allDone = mc(2); allDone.stops.forEach((s) => ((s as Record<string, unknown>).droppedAt = '2026-12-08T09:50:00'));
    expect(mk({ myCar: allDone })._busMyCarHtml()).not.toContain('All home');
    expect(mk({ myCar: mc(2, { log: { savedAt: 'T', note: 'Nan was sick', stale: false } }) })._busMyCarHtml()).toMatch(/bus-note" open/);
  });
  it('not driving: "You are not driving tonight." with the I am driving button; loading and no-car states do not throw', () => {
    const h = mk({ driving: null })._busMyCarHtml();
    expect(h).toContain("You're not driving tonight."); expect(h).toContain("I'm driving tonight"); expect(h).toContain('busDrivingSheet()');
    expect(mk({ myCar: null })._busMyCarHtml()).toContain('<!--loading-->');
    expect(mk({ myCar: { vehicle: null, stops: [] } })._busMyCarHtml()).toContain('No car assigned.');
  });
  it('Log & navigate is ONE handler: Maps opens in the tap before any await, and the log saves alongside', async () => {
    const f = mk(); const p = f.busLogNav({ nodeType: 1 });
    const s0 = f.__s(); expect(s0.opened).toHaveLength(1); expect(s0.sent).toHaveLength(0); // opened before any microtask ran
    expect(s0.opened[0][0]).toMatch(/^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/); expect(s0.opened[0][0]).not.toContain('origin=');
    await p;
    const s = f.__s(); expect(s.order[0]).toBe('open');
    expect(s.sent).toHaveLength(1); expect(s.sent[0].slice(0, 2)).toEqual(['POST', '/bus/my-car/log']); expect(s.sent[0][2]).toMatchObject({ note: '', base: null, warnings: [] });
    expect(s.sent[0][3]).toBeUndefined(); expect(JSON.stringify(s.sent)).not.toContain('date=');
  });
  it('Y39: the button reads Log & navigate, then Navigate with the time the log was saved; a re-tap saves and navigates again', async () => {
    const f = mk(); await f.busLogNav({ nodeType: 1 });
    expect(f.__s().repaints).toBe(1);
    const h = f.__s().BUS.myCar; expect(f._busMyCarHtml()).toMatch(/Navigate · log saved \d{1,2}:31/);
    expect(mk()._busMyCarHtml()).toContain('Log &amp; navigate');
    await f.busLogNav({ nodeType: 1 });
    expect(f.__s().opened).toHaveLength(2); expect(f.__s().sent).toHaveLength(2); expect(h).toBeTruthy();
  });
  it('a failed save: the error is thrown to busy (the line under the button), the button keeps its label, nothing repaints', async () => {
    const f = mk({ failOn: 1, status: 500 }); await f.busLogNav({ nodeType: 1 });
    expect(f.__s().opened).toHaveLength(1); expect(f.__s().repaints).toBe(0);
    expect(f._busMyCarHtml()).toContain('Log &amp; navigate');
  });
  it('the typed note travels with the save and the draft clears', async () => {
    const f = mk(); f.busLogNote('Nan came too'); await f.busLogNav({ nodeType: 1 });
    expect(f.__s().sent[0][2].note).toBe('Nan came too'); expect(f.__s().BUS.logDraft).toBeNull();
  });
  it('a refusal (4xx) keeps its reason, a 5xx says try again, a 409 rebases the note on the other save', async () => {
    const a = mk({ failOn: 1, status: 400 }); await a.busLogNav({ nodeType: 1 }); expect(a.__s().errs).toEqual(['Server said no']);
    const b = mk({ failOn: 1, status: 500 }); await b.busLogNav({ nodeType: 1 }); expect(b.__s().errs).toEqual(['Log not saved. Try again.']);
    const c = mk({ failOn: 1, status: 409 }); c.busLogNote('mine'); await c.busLogNav({ nodeType: 1 });
    expect(c.__s().errs).toEqual(['Server said no']); expect(c.__s().BUS.logDraft.note).toBe('mine');
  });
  it('more than 9 stops: the first chunk opens on the tap; the chunk buttons show once the log is saved', async () => {
    const f = mk({ myCar: mc(12) });
    expect(f._busMyCarHtml()).not.toContain('Stops 1');
    await f.busLogNav({ nodeType: 1 });
    expect(f.__s().opened).toHaveLength(1); expect(decodeURIComponent(f.__s().opened[0][0])).toContain('Test Rd');
    const h = f._busMyCarHtml(); expect(h).toContain('Stops 1–9'); expect(h).toContain('Stops 10–12'); expect(h.match(/target="_blank"/g)).toHaveLength(2);
  });
  it('no church address: nothing opens, the log still saves', async () => {
    const f = mk({ myCar: mc(2, { churchAddress: null }) }); await f.busLogNav({ nodeType: 1 });
    expect(f.__s().opened).toHaveLength(0); expect(f.__s().sent).toHaveLength(1);
  });
  it('All home ✓ ticks everyone not yet dropped, one call each in order, and stops at the first error', async () => {
    const c = mc(4); (c.stops[1] as Record<string, unknown>).droppedAt = 'T';
    const ok = mk({ myCar: c }); await ok.busAllHome({ nodeType: 1 });
    expect(ok.__s().sent.map((x: unknown[]) => x[1])).toEqual(['/bus/riders/r1/dropped', '/bus/riders/r3/dropped', '/bus/riders/r4/dropped']);
    expect(ok.__s().sent.every((x: unknown[]) => JSON.stringify(x[2]) === '{"dropped":true}')).toBe(true);
    const bad = mk({ myCar: mc(4), failOn: 2 }); await bad.busAllHome({ nodeType: 1 });
    expect(bad.__s().sent.map((x: unknown[]) => x[1])).toEqual(['/bus/riders/r1/dropped', '/bus/riders/r2/dropped']);
  });
  it('a drop tick posts the id and flag with no ?date=; a failure toasts and repaints from the server', async () => {
    const f = mk(); await f.busToggleDropped('r2', true);
    expect(f.__s().sent).toEqual([['POST', '/bus/riders/r2/dropped', { dropped: true }, undefined]]);
    const g = mk({ failOn: 1 }); await g.busToggleDropped('r2', true);
    expect(g.__s().toasts[0]).toContain('Server said no'); expect(g.__s().repaints).toBe(1);
  });
  it('Edit stops sheet: up and down per stop, Optimise (not on a bus), Done; a move saves the new order and redraws', async () => {
    const f = mk(); f.busEditStops();
    const h = f.__s().modal[0];
    expect(h).toContain('Edit stops'); expect(h).toContain('Optimise'); expect(h).toContain('>Done<'); expect(h).toContain('busMoveStop(0,1)'); expect(h).toMatch(/disabled[^>]*onclick="busMoveStop\(0,-1\)"/);
    expect(h).not.toMatch(/Save|Car details|trash/);
    await f.busMoveStop(0, 1);
    expect(f.__s().sent[0]).toEqual(['POST', '/bus/run/my-car/stops', { riderIds: ['r2', 'r1'], removeIds: [] }, undefined]);
    expect(f.__s().modal).toHaveLength(2);
    await f.busMoveStop(1, 1); expect(f.__s().sent).toHaveLength(1); // off the end: no call
    const bus = mc(2); (bus.vehicle as Record<string, unknown>).kind = 'bus';
    const g = mk({ myCar: bus }); g.busEditStops(); expect(g.__s().modal[0]).not.toContain('Optimise');
  });
  it('Optimise posts the optimise route (no ?date=) and says whether Google answered', async () => {
    const f = mk(); await f.busOptimiseMyCar({ innerHTML: 'x', isConnected: true });
    expect(f.__s().sent[0]).toEqual(['POST', '/bus/run/my-car/optimise', null, undefined]); expect(f.__s().toasts).toEqual(['Route optimised']);
  });
  it('degenerate cars never throw: zero stops, no leaders, null warnings', () => {
    const c = mc(0, { warnings: undefined }); (c.vehicle as Record<string, unknown>).leaderNames = [];
    const h = mk({ myCar: c })._busMyCarHtml();
    expect(h).toContain('No leader yet'); expect(h).toContain('No students in this car.'); expect(h).not.toContain('All home');
  });
  it('busRefresh and the poll send no ?date= and the module has no trip helpers left', () => {
    const html = loadIndexHtml();
    expect(extractFn(html, 'busRefresh')).toContain("_busGet('/bus/my-car')");
    expect(extractFn(html, '_busPollTick')).not.toMatch(/trip|date=/i);
  });
});

// A-23 (bus simplify): Log a lift on another day (LL-1).
describe('Log a lift sheet (LL-1)', () => {
  const FN = ['busLogLift', '_busLlChips', 'busLlSearch', '_busLookup', 'busLlAdd', 'busLlDrop', 'busSaveLift', '_busShortName', '_once', 'esc', 'fmtDay', '_lkAddDays'];
  type Opts = { me?: string | null; res?: unknown; fail?: string; hits?: unknown[] };
  const mk = (o: Opts = {}) => loadFns(FN,
    `const BUS = { ll: null, view: { leaders: [{ id: 'L1', name: 'Sample Tran' }, { id: 'L2', name: "Sam O'Neil <b>" }] } };
     const _inFlight = new Set(); let __sent = [], __modal = [], __toasts = [], __closed = 0, __gets = [];
     const els = {}; let _busLlT = null;
     const document = { getElementById: (id) => els[id] || (els[id] = { value: '', innerHTML: '' }) };
     function getMyLeaderId() { return ${JSON.stringify(o.me === undefined ? 'L1' : o.me)}; }
     function _busToday() { return '2026-12-08'; } function _busFmt(d) { return d; } function _siteDay() { return '2026-12-08'; }
     function modal(h) { __modal.push(h); } function closeModal() { __closed++; } function toast(m) { __toasts.push(m); }
     function busy(btn, work) { return Promise.resolve().then(work); }
     async function _busSend(m, p, b) { __sent.push([m, p, b]); ${o.fail ? `throw new Error(${JSON.stringify(o.fail)});` : ''} return ${JSON.stringify(o.res || { ok: true, runVehicleId: 'rv', skipped: [] })}; }
     async function _busGet(p, q) { __gets.push([p, q]); return ${JSON.stringify(o.hits || [])}; }
     function __set(id, v) { els[id] = { value: v, innerHTML: '' }; } function __el(id) { return els[id]; }
     function __s() { return { sent: __sent, modal: __modal, toasts: __toasts, closed: __closed, gets: __gets, ll: BUS.ll }; }`,
    [...FN, '__s', '__set', '__el']);
  const hit = (n: string, id: string | null, extra: Record<string, unknown> = {}) => ({ kind: 'student', id: id || 'g1', studentId: id || undefined, guestId: id ? undefined : 'g1', name: n, grade: 9, gender: 'female', ...extra });
  it('the sheet: Day date input from 14 days back to today, Students, Who drove (I am first), Note, Save', () => {
    const f = mk(); f.busLogLift(); const h = f.__s().modal[0];
    for (const w of ['Log a lift', '>Day<', '>Students<', '>Who drove<', '>Note<', '>Save<', '>Cancel<', '<option value="">I am</option>']) expect(h, w).toContain(w);
    expect(h).toContain('type="date"'); expect(h).toContain('min="2026-11-24"'); expect(h).toContain('max="2026-12-08"'); expect(h).toContain('value="2026-12-07"');
    expect(h).toContain('Sam O&#39;Neil &lt;b&gt;'); expect(h).not.toContain('<b>');
    expect(h).not.toMatch(/Kids|kid|rider|person|adult/i);
    const g = mk({ me: null }); g.busLogLift(); expect(g.__s().modal[0]).toContain('<option value="">Choose who drove</option>');
  });
  it('search shows students only (a walk-in guest is left out), a tap adds a chip, chips drop by index, 15 is the cap', async () => {
    const f = mk({ hits: [hit("D'Arcy <i> Lee", 's1'), hit('Walk In', null)] }); f.busLogLift();
    vi.useFakeTimers(); f.busLlSearch('Da'); vi.advanceTimersByTime(300); vi.useRealTimers(); await new Promise((r) => setTimeout(r, 0));
    expect(f.__s().gets[0]).toEqual(['/bus/search', 'q=Da']);
    const hits = f.__el('ll-hits').innerHTML; expect(hits).toContain('D&#39;Arcy &lt;i&gt; Lee'); expect(hits).not.toContain('Walk In'); expect(hits).toContain('busLlAdd(0)');
    f.busLlAdd(0); expect(f.__s().ll.students).toEqual([{ id: 's1', name: "D'Arcy <i> Lee" }]);
    expect(f.__el('ll-chips').innerHTML).toContain('D&#39;Arcy L'); expect(f.__el('ll-chips').innerHTML).toContain('busLlDrop(0)');
    expect(f.__el('ll-chips').innerHTML).not.toContain('<i>');
    f.busLlDrop(0); expect(f.__s().ll.students).toEqual([]);
    for (let i = 0; i < 15; i++) { f.__s().ll.hits = [{ studentId: 'x' + i, name: 'S' + i }]; f.busLlAdd(0); }
    f.__s().ll.hits = [{ studentId: 'x99', name: 'S99' }]; f.busLlAdd(0);
    expect(f.__s().ll.students).toHaveLength(15); expect(f.__s().toasts).toContain('A lift can hold 15 students at most');
  });
  it('a one-letter query makes no call', async () => {
    const f = mk(); f.busLogLift(); f.busLlSearch('D'); expect(f.__s().gets).toEqual([]);
  });
  it('Save with no student says "Add at least one student." and posts nothing', async () => {
    const f = mk(); f.busLogLift(); await f.busSaveLift({ nodeType: 1 });
    expect(f.__s().toasts).toEqual(['Add at least one student.']); expect(f.__s().sent).toEqual([]);
  });
  it('Save posts /bus/lift-log with date, studentIds, the driver only when chosen and a trimmed note; toast and close', async () => {
    const f = mk(); f.busLogLift(); const d = f.__s().ll;
    d.students.push({ id: 's1', name: 'Dummyton K' }, { id: 's2', name: 'Dummyton W' });
    f.__set('ll-date', '2026-12-01'); f.__set('ll-driver', ''); f.__set('ll-note', '  Dropped at the station  ');
    await f.busSaveLift({ nodeType: 1 });
    expect(f.__s().sent).toEqual([['POST', '/bus/lift-log', { date: '2026-12-01', studentIds: ['s1', 's2'], note: 'Dropped at the station' }]]);
    expect(f.__s().toasts).toEqual(['Lift logged · Tue 1 Dec · 2 students']); expect(f.__s().closed).toBe(1); expect(f.__s().ll).toBeNull();
    const g = mk(); g.busLogLift(); g.__s().ll.students.push({ id: 's1', name: 'Dummyton K' }); g.__set('ll-date', '2026-12-01'); g.__set('ll-driver', 'L2');
    await g.busSaveLift({ nodeType: 1 });
    expect(g.__s().sent[0][2]).toEqual({ date: '2026-12-01', studentIds: ['s1'], driverLeaderId: 'L2' }); expect(g.__s().toasts).toEqual(['Lift logged · Tue 1 Dec · 1 student']);
  });
  it('a student already in another car is named back and not counted; a server refusal keeps the sheet open', async () => {
    const f = mk({ res: { ok: true, runVehicleId: 'rv', skipped: [{ name: 'Dummyton K', car: 'Frogs Van' }] } }); f.busLogLift();
    f.__s().ll.students.push({ id: 's1', name: 'Dummyton K' }, { id: 's2', name: 'Dummyton W' }); f.__set('ll-date', '2026-12-01');
    await f.busSaveLift({ nodeType: 1 });
    expect(f.__s().toasts[0]).toBe('Lift logged · Tue 1 Dec · 1 student. Already in another car that night: Dummyton K (Frogs Van)');
    const g = mk({ fail: 'Use All cars for tonight' }); g.busLogLift(); g.__s().ll.students.push({ id: 's1', name: 'Dummyton K' }); g.__set('ll-date', '2026-12-08');
    await g.busSaveLift({ nodeType: 1 });
    expect(g.__s().closed).toBe(0); expect(g.__s().toasts).toEqual([]); expect(g.__s().ll).not.toBeNull();
  });
  it('the stub is gone; the More menu and My car both open the sheet', () => {
    const html = loadIndexHtml();
    expect(html).not.toContain('Log a lift is coming');
    expect(extractFn(html, 'busMore')).toContain('busLogLift()'); expect(extractFn(html, '_busMyCarHtml')).toContain('busLogLift()');
  });
});

// A-24 (bus simplify): charter switch, Suggest settings, no coordinator picker (CB-2, CB-4, CN-1, PM-2 UI).
describe('Drop home settings and the Charter bus switch', () => {
  it('Setup > Modules has the Charter bus switch, only with Bus on, and the client mirrors carry the keys', () => {
    const html = loadIndexHtml();
    expect(html).toContain("mv('busMinistry') ? _setupSw('busCharter', 'Charter bus', 'One bus to a single drop-off.'");
    expect(html).toMatch(/_SETUP_NEEDS = \{[^\n]*busCharter: \['busMinistry'\]/);
    expect(html).toContain('delete md.busCharter');
    expect(html).toMatch(/busMinistry: false, busCharter: 'off'/);
    expect(html).toMatch(/suggestMinSaveMin: 5, suggestMax: 3/);
  });
  it('the Drop home settings sheet has the two Suggest numbers with the live label and no coordinator picker; Save sends them, not coordinatorLeaderIds', () => {
    const html = loadIndexHtml(), sheet = extractFn(html, 'busSettings'), save = extractFn(html, 'busSaveSettings');
    expect(sheet).toContain('Only suggest moves that save at least <span id="bs-min-n">');
    expect(sheet).toContain('id="bs-min"'); expect(sheet).toContain('id="bs-max"'); expect(sheet).toContain('min="1" max="60"'); expect(sheet).toContain('min="1" max="10"');
    expect(sheet).not.toMatch(/coordinator/i); expect(save).not.toContain('coordinatorLeaderIds');
    expect(save).toContain('suggestMinSaveMin, suggestMax');
  });
  it('Save clamps a bad Suggest number to its default and never posts a value out of range', async () => {
    const f = loadFns(['busSaveSettings'], `
      const vals = { 'bs-min': '0', 'bs-max': '11', 'bus-decl': ' ' }; let sent = null;
      const document = { getElementById: (id) => ({ value: vals[id] }) };
      const MINISTRY_CONFIG_DEFAULTS_CLIENT = { busMinistry: { consentDeclaration: 'D' } };
      function _busAcValue() { return { address: '', placeId: '' }; } function toast() {} function toastErr() {} function closeModal() {} function busRefresh() {}
      const Cache = { clear() {} }; const S = {}; const API = { patch: async (p, b) => { sent = b; return {}; } };
      function __sent() { return sent; } function __set(k, v) { vals[k] = v; }`, ['busSaveSettings', '__sent', '__set']);
    await f.busSaveSettings();
    expect(f.__sent().ministryConfig.busMinistry).toMatchObject({ suggestMinSaveMin: 5, suggestMax: 3 });
    f.__set('bs-min', '12'); f.__set('bs-max', '7'); await f.busSaveSettings();
    expect(f.__sent().ministryConfig.busMinistry).toMatchObject({ suggestMinSaveMin: 12, suggestMax: 7 });
  });
  it('no consent banner, check button or unmatched list on the Board', () => {
    const html = loadIndexHtml(), board = extractFn(html, '_busBoardHtml') + extractFn(html, 'renderBus');
    expect(board).not.toMatch(/_busConsentStatusHtml|Check for new consent|couldn/);
  });
});

// A-25 (bus simplify): the words guard (PM-8 SPA half), removed strings, routes the SPA calls.
describe('Bus words guard and dead strings (A-25)', () => {
  const html = loadIndexHtml();
  const mod = html.slice(html.indexOf('/* ── BUS MODULE ── */'), html.indexOf('/* ── END BUS MODULE ── */'));
  // String literals of a source text, comments left out. Identifiers are never literals, so r.riders and riderIds do not count.
  const lits = (src: string) => {
    const s = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
    return [...s.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
  };
  // What a leader reads: markup, ${...} holes and path-like words are dropped.
  const prose = (l: string) => l.replace(/\$\{[^}]*\}/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\S*\/\S*/g, ' ');
  const NEW_SCREENS = ['_busBarHtml', '_busBlockHtml', '_busBoardHtml', '_busCarLeader', '_busCarWarns', '_busConsentAuto', '_busKChip', '_busLlChips', '_busRodeText', '_busSearchAdd', '_busSearchBoxHtml',
    '_busSgDraw', '_busSgSentence', '_busSuggestHtml', '_busSummaryHtml', '_busSwitchHtml', '_busUnmatchedLoad', '_busWarnText', 'busAllHome', 'busCarOn', 'busCarOff', '_busCarRow', '_busBackText', 'busNewCarSheet', 'busCarSheet', 'busChipTap', 'busDriveCar',
    'busDrivingSheet', 'busEditStops', 'busFill', 'busLlAdd', 'busLlDrop', 'busLlSearch', 'busLogLift', 'busLogNav', 'busLogNote', 'busMore', '_busHowToHtml', 'busNewStudent', 'busRetryCarLeader', 'busSaveLift', 'busSaveNewCar',
    'busSaveNewStudent', 'busSuggest', 'busSuggestHide', 'busSuggestMove', 'busToggleSuburbs', 'busUndo', '_busMyCarHtml', 'busMoveStop', 'busOptimiseMyCar', 'busToggleDropped', 'busMove', 'busEditVehicle',
    '_busHitsHtml', 'busSearch', '_busMyLogsSection'];
  const bad = (src: string) => lits(src).map(prose).filter((t) => /\b(kid|rider|person|adult)s?\b/i.test(t));
  it('the guard sees a bad word (canary) and the new screens say student and leader only', () => {
    expect(bad("toast('Add a kid'); const x = r.riders; fetch('/bus/riders/' + id); // an adult in a comment")).toEqual(['Add a kid']);
    for (const n of NEW_SCREENS) expect(bad(extractFn(html, n)), n).toEqual([]);
  });
  it('the removed Bus words are gone from the module (Past may still show Dropped elsewhere as stored history)', () => {
    const all = lits(mod).map((l) => l.replace(/\$\{[^}]*\}/g, ' '));
    for (const w of [/\bPin\b/, /\bLock\b/, /\bRoutes\b/, /\bRemove trip\b/, /\bMy car only\b/, /\bGenerate all\b/, /\bFit in\b/, /\bCharter bus\b/, /Check for new consent forms/, /couldn.?t match/i]) {
      expect(all.filter((l) => w.test(l)), String(w)).toEqual([]);
    }
    expect(mod).not.toMatch(/LEGACY_RIDER_POSTS|canRoster|_busLiftSheet/);
  });
  it('every /bus/ path the module calls is a route the server has', async () => {
    const { services } = await buildContainer();
    const norm = (p: string) => p.replace(/:\w+/g, ':p');
    const have = new Set(buildRoutes(services).map((r) => norm(r.path)).filter((p) => p.startsWith('/bus')));
    const calls = new Set<string>();
    // 'a/' + id + '/b' and `a/${id}/b`: a hole or an expression becomes :p
    for (const m of mod.matchAll(/(['"`])(\/bus(?:\/[^'"`?]*)?)\1((?:\s*\+\s*[^+;,]+?\s*\+\s*(['"`])[^'"`]*\4)*)(\s*\+\s*[A-Za-z_][\w.()]*)?/g)) {
      let p = m[2]!.replace(/\$\{[^}]*\}/g, ':p');
      const tails = [...(m[3] || '').matchAll(/\+\s*[^+;,]+?\s*\+\s*(['"`])([^'"`]*)\1/g)].map((x) => ':p' + x[2]!.split('?')[0]);
      p = p.replace(/\/$/, m[5] || tails.length ? '/' : '') + tails.join('') + (m[5] && !tails.length ? ':p' : '');
      calls.add(norm(p));
    }
    for (const p of calls) expect(have.has(p), p).toBe(true);
    expect(calls.size).toBeGreaterThan(20);
  });
});

describe('Gate F1: the door toast does not cover a phone sheet', () => {
  it('moves #toast to the top while a sheet is open below 600 px', () => {
    expect(loadIndexHtml()).toMatch(/@media\(max-width:599\.98px\)\{body:has\(#mo-overlay:not\(\.out\)\) #toast\{bottom:auto;top:/);
  });
});

describe('T10 a blocked re-order says so (code review)', () => {
  it('busMove: reorderLimit gives the limit toast, a plain false keeps the Google wording', async () => {
    for (const [res, want] of [[{ reordered: false, reorderLimit: true }, 'monthly routing limit reached'], [{ reordered: false }, 'Google could not be reached']] as const) {
      const f = loadFns(['busMove'], `var BUS = { view: { riders: [] }, routeMin: {} }; var __t = ''; function toast(m) { __t = m; } function toastErr() {} function closeModal() {}
        function _busClearRouteMin() {} async function _busSend() { return ${JSON.stringify(res)}; } function __toast() { return __t; }`, ['busMove', '__toast']);
      await f.busMove('r1', 'v1');
      expect(f.__toast()).toContain(want);
    }
  });
});

describe('T10 Map over the routing limit (thermo M1)', () => {
  it('a 429 shows the server message in the Map modal, escaped, not "Map unavailable"', async () => {
    const f = loadFns(['_busFetchMap', 'busMap'], `
      var esc = (s) => String(s).replace(/</g, '&lt;'); var API = { authed: (u) => fetch(u) }; var __html = '';
      function _handleAuthExpired() {} function _busQs() { return ''; } function _busRoutingRetry() {}
      function modal() {} function closeModal() {}
      var document = { getElementById: () => ({ outerHTML: '' , set outerHTML(v) { __html = v; } }) };
      var fetch = async () => ({ status: 429, ok: false, json: async () => ({ message: 'Monthly free routing limit reached; resets on the 1st <b>' }) });
      var AbortSignal = { timeout: () => undefined };
      function __out() { return __html; }`, ['busMap', '__out']);
    await f.busMap();
    expect(f.__out()).toContain('Monthly free routing limit reached; resets on the 1st &lt;b>');
    expect(f.__out()).not.toContain('Map unavailable');
  });
});

// Y5: one row in the move tray takes a student off tonight; Undo is the restore move.
describe('Y5 Not coming tonight', () => {
  const view = (rider: Record<string, unknown> = {}, readOnly = false) => ({ run: { readOnly }, busCharter: false,
    vehicles: [{ id: 'rv1', name: 'Frogs Van', running: true, kind: 'car', capacity: 6, colourIndex: 1 }],
    riders: [{ id: 'r1', name: 'Sophia Codeman', runVehicleId: 'rv1', address: 'Mansfield', droppedAt: null, ...rider }] });
  const mk = (o: { v?: unknown; fail?: Record<string, string>; moved?: boolean; btn?: boolean; lost?: 'landed' | 'offline'; undoCar?: string | null } = {}) => loadFns(['busChipTap', 'busNotComing', '_busClearRouteMin', '_once', '_busShortName', '_busSuburb', '_busCarColour', 'esc'],
    `const BUS = { view: ${JSON.stringify(o.v || view())}, routeMin: {} }; const BUS_CAR_COLOURS = ['#000']; const _inFlight = new Set();
     let __sent = [], __errs = [], __toast = null, __undo = null, __refresh = 0, __closed = 0, __modal = '', __busy = 0, __same = true; const __fail = ${JSON.stringify(o.fail || {})};
     async function _busSend(m, p, b) { __sent.push([m, p, b]); if (__fail[m]) throw Object.assign(new Error(__fail[m]), { status: 400 });
       if (m === 'DELETE' && '${o.lost || ''}') throw new Error('Cannot reach the server'); if (m === 'DELETE') BUS.view.riders = []; return { runVehicleId: ${JSON.stringify(o.undoCar === undefined ? 'rv1' : o.undoCar)} }; }
     async function _busReread() { __refresh++; BUS.failed = ${o.lost === 'offline'}; if (${o.lost === 'landed'}) BUS.view.riders = []; } function toast(m) { __toast = m; } function toastErr(m) { __errs.push(m); } function showUndoToast(m, f) { __toast = m; __undo = f; }
     function modal(h) { __modal = h; } function closeModal() { __closed++; } function _here() { return {}; } function _stillSheet() { return __same; }
     function busy(btn, work) { __busy++; return work(); }
     function __set(v) { __same = v; } async function __runUndo() { await __undo(); }
     function __s() { return { sent: __sent, errs: __errs, toast: __toast, undo: !!__undo, refresh: __refresh, closed: __closed, modal: __modal, busy: __busy }; }`,
    ['busChipTap', 'busNotComing', '__s', '__set', '__runUndo']);

  it('the tray row sits after Needs a car, above Cancel; none for a student marked home; no tray on a finished night', () => {
    const f = mk(); f.busChipTap('r1'); const m = f.__s().modal;
    expect(m).toContain("busNotComing('r1', this)");
    expect(m.indexOf('Needs a car')).toBeLessThan(m.indexOf('Not coming tonight'));
    expect(m.indexOf('Not coming tonight')).toBeLessThan(m.indexOf('Cancel'));
    const home = mk({ v: view({ droppedAt: '2026-12-22T21:00:00' }) }); home.busChipTap('r1');
    expect(home.__s().modal).toContain('Needs a car'); expect(home.__s().modal).not.toContain('Not coming tonight');
    const done = mk({ v: view({}, true) }); done.busChipTap('r1'); expect(done.__s().modal).toBe('');
  });
  it('one tap: DELETE, the sheet closes, the toast offers Undo; Undo restores the car they had', async () => {
    const f = mk(); await f.busNotComing('r1', { nodeType: 1 });
    expect(f.__s().sent).toEqual([['DELETE', '/bus/riders/r1', undefined]]);
    expect([f.__s().closed, f.__s().toast, f.__s().busy]).toEqual([1, 'Sophia C is not coming tonight', 1]);
    await f.__runUndo();
    expect(f.__s().sent[1]).toEqual(['POST', '/bus/riders/r1/move', { runVehicleId: 'rv1', restore: true }]);
    const none = mk({ v: view({ runVehicleId: null }) }); await none.busNotComing('r1'); await none.__runUndo();
    expect(none.__s().sent[1]![2]).toEqual({ runVehicleId: null, restore: true });
  });
  it('a double tap sends one DELETE', async () => {
    const f = mk(); await Promise.all([f.busNotComing('r1'), f.busNotComing('r1')]);
    expect(f.__s().sent).toHaveLength(1);
  });
  it('a refused DELETE shows the words, refreshes the Board and offers no Undo', async () => {
    const f = mk({ fail: { DELETE: 'Already marked home' } }); await f.busNotComing('r1');
    expect(f.__s().errs).toEqual(['Already marked home']);
    expect([f.__s().refresh, f.__s().undo, f.__s().closed]).toEqual([1, false, 1]);
  });
  it('a refused Undo shows the words and refreshes', async () => {
    const f = mk({ fail: { POST: 'This night is finished' } }); await f.busNotComing('r1'); await f.__runUndo();
    expect(f.__s().errs).toEqual(['This night is finished']); expect(f.__s().refresh).toBe(1);
  });
  it('the reply was lost: the Board says whether it landed. Gone = the usual Undo; still there or no signal = the error', async () => {
    const f = mk({ lost: 'landed' }); await f.busNotComing('r1');
    expect([f.__s().errs, f.__s().toast, f.__s().undo]).toEqual([[], 'Sophia C is not coming tonight', true]);
    const g = mk({ lost: 'offline' }); await g.busNotComing('r1');
    expect([g.__s().errs, g.__s().undo]).toEqual([['Cannot reach the server'], false]);
  });
  it('Undo when their car filled up or went off says they need a car', async () => {
    const f = mk({ undoCar: null }); await f.busNotComing('r1'); await f.__runUndo();
    expect(f.__s().toast).toBe('Sophia C needs a car');
    const g = mk(); await g.busNotComing('r1'); await g.__runUndo(); expect(g.__s().toast).toBe('Sophia C is not coming tonight');
  });
  it('a slow reply never closes a sheet opened since', async () => {
    const f = mk(); f.__set(false); await f.busNotComing('r1');
    expect(f.__s().closed).toBe(0); expect(f.__s().toast).toBe('Sophia C is not coming tonight');
  });
});

// A write must be followed by a read that began after it: joining a poll already in flight leaves the old screen up.
describe('_busSend reads the Board again after the write, not from a poll already in flight', () => {
  it('waits for the poll in flight, then loads again', async () => {
    const f = loadFns(['_busSend', '_busReread', 'busRefresh', ...TRIP], `
      const BUS = { view: null, loading: null, loadingAs: null, gen: 0 }; const S = { page: 'x', user: null };
      let __server = 'old', __release; const __gate = new Promise((r) => { __release = r; });
      let __first = true;
      async function _busGet(p) { const seen = __server; if (p === '/bus/run') { if (__first) { __first = false; await __gate; } return { run: { id: 1, version: 1 }, seen }; } return {}; }
      function getMyLeaderId() { return null; } function _modOn() { return false; } function toastErr() {}
      const API = { del: async () => { __server = 'new'; setTimeout(__release, 0); } };
      function _busQs() { return ''; } function _busRoutingRetry(e) { throw e; }
      function __s() { return BUS.view.seen; }`, ['_busSend', 'busRefresh', '__s']);
    const poll = f.busRefresh();
    await f._busSend('DELETE', '/bus/riders/r1');
    await poll;
    expect(f.__s()).toBe('new');
  });
});

// Y18: the new car first, then the others, so a failure never leaves the leader without a car. Real _busSend and busRefresh
// against a stub server; `fail` names the call that breaks ('GET1' = the first Board read, 'PATCH2' = the second write).
describe('Y18 change car (busSwapCar)', () => {
  type Car = { id: string; running: boolean; kind: string; leaderIds: string[]; loggedAt?: string };
  const car = (id: string, leaderIds: string[], o: Partial<Car> = {}): Car => ({ id, running: true, kind: 'car', leaderIds, ...o });
  const start = () => [car('rv1', ['me', 'sam']), car('rv2', ['kim']), car('rv3', [])];
  const mk = (o: { cars?: Car[]; page?: Car[]; fail?: string; savedAt?: string; join?: boolean; after?: string; polling?: boolean } = {}) => loadFns(['busSwapCar', '_busSend', '_busReread', 'busRefresh', ...TRIP],
    `const __server = ${JSON.stringify(o.cars || start())};
     const BUS = { swapping: false, loading: null, loadingAs: null, gen: 0, failed: false, view: { run: { id: 1 }, vehicles: ${JSON.stringify(o.page || o.cars || start())} }, myCar: { log: null } };
     const S = { page: 'x', user: null }; let __writes = [], __errs = [], __toasts = [], __gets = 0, __patches = 0, __paints = [];
     const __copy = () => JSON.parse(JSON.stringify(__server));
     function getMyLeaderId() { return 'me'; } function _modOn() { return false; } function toast(m) { __toasts.push(m); } function toastErr(m) { __errs.push(m); }
     function renderBus() { __paints.push(BUS.swapping); } function _busQs() { return ''; } function _busRoutingRetry(e) { throw e; }
     async function _busGet(p) { if (p !== '/bus/run') return { log: ${o.savedAt ? `{ savedAt: '${o.savedAt}' }` : 'null'} }; __gets++;
       if ('GET' + __gets === '${o.fail || ''}') throw new Error("Cannot reach the server");
       if (${!!o.polling} && __gets === 1) { const old = __copy(); __server[1].leaderIds.push('late'); await null; return { run: { id: 1, version: 1 }, vehicles: old }; }
       return { run: { id: 1, version: __gets }, vehicles: __copy() }; }
     const API = { patch: async (url, body) => { const id = url.split('/').pop().replace('?', ''); __writes.push([id, body.leaderIds]);
       if ('PATCH' + (++__patches) === '${o.fail || ''}') throw new Error('Server said no');
       __server.find((v) => v.id === id).leaderIds = body.leaderIds;
       if (__patches === 1 && ${!!o.join}) __server.find((v) => v.id === 'rv1').leaderIds.push('jo');
       if (__patches === 1) { ${o.after || ''} } return {}; } };
     function __s() { return { writes: __writes, errs: __errs, toasts: __toasts, gets: __gets, paints: __paints, swapping: BUS.swapping, server: __server.map((v) => v.leaderIds) }; }`,
    ['busSwapCar', 'busRefresh', '__s']);

  it('adds me to the new car, then takes me off the old one, using the Board read between the two', async () => {
    const f = mk({ join: true }); await f.busSwapCar('rv2');
    expect(f.__s().writes).toEqual([['rv2', ['kim', 'me']], ['rv1', ['sam', 'jo']]]);
    expect(f.__s().swapping).toBe(false); expect(f.__s().errs).toEqual([]);
  });
  it('reads the leaders from the refreshed Board, not from the page as first drawn', async () => {
    const f = mk({ cars: [car('rv1', ['me']), car('rv2', ['kim', 'new'])], page: [car('rv1', ['me']), car('rv2', ['kim'])] }); await f.busSwapCar('rv2');
    expect(f.__s().writes[0]).toEqual(['rv2', ['kim', 'new', 'me']]);
  });
  it('listed on two cars already: every other running car loses me', async () => {
    const f = mk({ cars: [car('rv1', ['me', 'sam']), car('rv2', []), car('rv3', ['me'])] }); await f.busSwapCar('rv2');
    expect(f.__s().server).toEqual([['sam'], ['me'], []]);
  });
  it('the pressed pill writes nothing, unless another car lists me too: then only the removals', async () => {
    const f = mk(); await f.busSwapCar('rv1'); expect(f.__s().writes).toEqual([]);
    const g = mk({ cars: [car('rv1', ['me']), car('rv2', ['me', 'kim'])] }); await g.busSwapCar('rv1');
    expect(g.__s().writes).toEqual([['rv2', ['kim']]]);
  });
  it('a double tap swaps once', async () => {
    const f = mk(); await Promise.all([f.busSwapCar('rv2'), f.busSwapCar('rv3')]);
    expect(f.__s().writes.map((w: unknown[]) => w[0])).toEqual(['rv2', 'rv1']);
  });
  it('offline at the first read, or a refused first save: no further write, the words, pills back on', async () => {
    for (const [fail, writes, words] of [['GET1', 0, 'Cannot reach the server'], ['PATCH1', 1, 'Server said no'], ['GET2', 1, 'Cannot reach the server']] as const) {
      const f = mk({ fail }); await f.busSwapCar('rv2');
      expect(f.__s().writes, fail).toHaveLength(writes); expect(f.__s().errs, fail).toContain(words);
      expect(f.__s().swapping, fail).toBe(false); expect(f.__s().server[0], fail).toContain('me');
    }
  });
  it('a refused second save: the words, a fresh read, pills back on, and I am still on a car', async () => {
    const f = mk({ fail: 'PATCH2' }); await f.busSwapCar('rv2');
    expect(f.__s().errs).toEqual(['Server said no']); expect(f.__s().swapping).toBe(false);
    expect(f.__s().server).toEqual([['me', 'sam'], ['kim', 'me'], []]); expect(f.__s().gets).toBe(3);
  });
  it('the new car goes off, or another phone writes over its leaders, before my add shows: I stay on the old car and it says so', async () => {
    for (const after of ['__server[1].running = false;', "__server[1].leaderIds = ['kim', 'jo'];"]) {
      const f = mk({ after }); await f.busSwapCar('rv2');
      expect(f.__s().writes, after).toHaveLength(1); expect(f.__s().server[0], after).toEqual(['me', 'sam']);
      expect(f.__s().toasts, after).toEqual(['Car not changed. Try again.']);
    }
  });
  it('a poll already in flight is not the fresh read: a leader who joined since stays on the car', async () => {
    const f = mk({ polling: true }); const poll = f.busRefresh(); await f.busSwapCar('rv2'); await poll;
    expect(f.__s().writes[0]).toEqual(['rv2', ['kim', 'late', 'me']]);
  });
  it('a car whose log is already saved is on record: joining it writes nothing', async () => {
    const f = mk({ cars: [car('rv1', ['me']), car('rv2', ['kim'], { loggedAt: '2026-12-22T21:31:00' })] }); await f.busSwapCar('rv2');
    expect([f.__s().writes, f.__s().toasts]).toEqual([[], ['The log for that car is saved, so its leaders cannot be changed here']]);
  });
  it('a stale screen: the log was saved, or the car went off, on another phone: nothing is written and it says why', async () => {
    const a = mk({ savedAt: '2026-12-22T21:31:00' }); await a.busSwapCar('rv2');
    expect(a.__s().writes).toEqual([]); expect(a.__s().toasts).toEqual(['The log for this car is saved, so the car cannot be changed here']);
    const b = mk({ cars: [car('rv1', ['me']), car('rv2', [], { running: false })] }); await b.busSwapCar('rv2');
    expect(b.__s().writes).toEqual([]); expect(b.__s().toasts).toEqual(['That car is off for tonight']);
    expect(b.__s().swapping).toBe(false);
  });
});

// Y21: the server kept tonight's row; say so, and never claim the student was added.
describe('Y21 the address was kept', () => {
  const mk = (role: string, kept: boolean) => loadFns(['_busAddrConfirm', 'esc'],
    `const BUS = { ac: {}, acHits: {}, addrC: null, addrOpening: false }; const S = { user: { role: '${role}' } }; let __toasts = [], __closed = 0, __saved = 0;
     const API = { post: async () => ({ ok: true, placed: 'car', carName: 'Frogs Van'${kept ? ', kept: true' : ''} }) };
     async function _busGet() { return { name: 'Zara K', address: { id: 'a1', label: '', address: '1 Sample St' } }; }
     function _busQs() { return 'now=N'; } function _busBlockWrite() { return false; } function _busAcField() { return ''; } function _busReadAddress() { return { addressId: 'a1' }; }
     function busy(btn, work) { return Promise.resolve().then(work); } async function busRefresh() {} function _lkDoorRefocus() {}
     function _here() { return {}; } function _still() { return true; } function _stillSheet() { return true; }
     function modal() {} function closeModal() { __closed++; } function toast(m, o) { __toasts.push([m, o]); } function toastErr() {}
     function __onSaved() { __saved++; } function __s() { return { toasts: __toasts, closed: __closed, saved: __saved, BUS }; }`, ['_busAddrConfirm', '__s', '__onSaved']);
  const go = async (role: string, kept: boolean, name = 'Zara K', withSaved = true) => {
    const f = mk(role, kept); await f._busAddrConfirm({ personId: 'p1' }, name, withSaved ? f.__onSaved : undefined);
    await f.__s().BUS.addrC.go({ getAttribute: () => null }); return f.__s();
  };
  it('a login with the Board is told to search the first name there, for 9 s; no added toast, the sheet closes', async () => {
    for (const role of ['quad', 'oversight', 'admin']) {
      const s = await go(role, true);
      expect(s.toasts, role).toEqual([["Already on tonight's list. To change tonight's stop, search Zara under All cars.", 9000]]);
      expect([s.closed, s.saved], role).toEqual([1, 0]);
    }
    expect((await go('admin', true, "D'Arcy W", false)).toasts[0]![0]).toContain("search D'Arcy under All cars.");
  });
  it('the door and Student leader logins have no Board: tell a Drop Home leader', async () => {
    for (const role of ['checkin', 'leader']) {
      expect((await go(role, true)).toasts, role).toEqual([["Already on tonight's list. Tell a Drop Home leader to change tonight's stop.", 9000]]);
    }
  });
  it('without kept nothing changes', async () => {
    const s = await go('admin', false); expect([s.toasts, s.saved, s.closed]).toEqual([[], 1, 1]);
    expect((await go('admin', false, 'Zara K', false)).toasts[0]![0]).toBe('Zara K added · Frogs Van');
  });
  it('Y9: no screen says Seats for students; Edit car has the total label and the stored number', () => {
    const html = loadIndexHtml();
    expect(html).not.toContain('Seats for students');
    expect(html).toContain('<label class="fl" for="ve-seats">Total seats, leaders included</label><input class="fi" id="ve-seats" type="number" min="1" max="60" value="${esc(String(rv.seats))}">');
  });
});
