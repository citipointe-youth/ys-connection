import { describe, it, expect, vi } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';
import { BUS_CAR_COLOURS, chipOrder } from '../services/bus-logic';

// BUS-1: the my-car / own-car calls carry ?date= from these helpers.
const TRIP = ['_busTripQs', '_busTripDate', '_busToday', '_busLocalNow'];

describe('SPA bus helpers', () => {
  it('_busLocalNow formats phone local time', () => {
    const { _busLocalNow } = loadFns(['_busLocalNow']);
    expect(_busLocalNow(new Date(2026, 9, 9, 19, 5))).toBe('2026-10-09T19:05');
  });
  it('_busSuburb mirrors the server helper', () => {
    const { _busSuburb } = loadFns(['_busSuburb']);
    expect(_busSuburb('24 Wynnum Rd, Carina QLD 4152, Australia')).toBe('Carina');
  });
  it('_busDropAtIso rolls a pre-6am time onto the next calendar day', () => {
    const { _busDropAtIso } = loadFns(['_busDropAtIso', '_busTripDate', '_busToday', '_busLocalNow'], "const BUS = { tripDate: '2026-10-09', view: { run: { serviceDate: '2026-10-16' } } };");
    expect(new Date(_busDropAtIso('00:30')).getDate()).toBe(10);
    expect(new Date(_busDropAtIso('21:15')).getDate()).toBe(9);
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
    const { renderBus, __state } = loadFns(['renderBus', 'busRefresh', ...TRIP], prelude, ['renderBus', '__state']);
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
describe('busNewPerson resets a stale gender selection (M3)', () => {
  it('always resets _busNpGender, regardless of what the previous sheet left behind', () => {
    const prelude = `
      const BUS = { search: 'Jamie' };
      let _busNpGender = 'female';
      function modal(h) {}
      function esc(s) { return String(s); }
      function icS(k) { return ''; }
      function _gradeList() { return [7, 8, 9, 10, 11, 12]; }
      function _gradeWord() { return 'Year'; }
      function _busAddressPicker() { return ''; }
      function __state() { return { _busNpGender }; }
    `;
    const { busNewPerson, __state } = loadFns(['busNewPerson'], prelude, ['busNewPerson', '__state']);
    busNewPerson();
    expect(__state()._busNpGender).toBeNull();
  });
});

// Leaders on <car> sheet: the search hides rows but never unticks them, so Save still sends
// every checked leader, including ones filtered out of view.
describe('busEditCarLeaders search filter', () => {
  it('hides non-matching rows case-insensitively and still saves hidden checked leaders', async () => {
    const prelude = `
      const mkRow = (name, id, checked) => ({ dataset: { name }, style: { display: '' }, input: { value: id, checked } });
      const rows = [mkRow('amy lee', 'L1', true), mkRow('bob ray', 'L2', true), mkRow('cara amy', 'L3', false)];
      const __sends = [];
      const document = { querySelectorAll: (sel) => sel === '#rvl-leaders .cbx-row' ? rows
        : sel === '#rvl-leaders input:checked' ? rows.map((r) => r.input).filter((i) => i.checked) : [] };
      async function _busSend(method, path, body) { __sends.push({ method, path, body }); }
      function closeModal() {}
      function toast() {}
      function __state() { return { rows, sends: __sends }; }
    `;
    const { _busFilterChecks, busSaveCarLeaders, __state } = loadFns(['_busFilterChecks', 'busSaveCarLeaders'], prelude, ['_busFilterChecks', 'busSaveCarLeaders', '__state']);
    _busFilterChecks('rvl-leaders', '  AMY ');
    expect(__state().rows.map((r: any) => r.style.display)).toEqual(['', 'none', '']);
    await busSaveCarLeaders('rv1');
    expect(__state().sends[0]).toEqual({ method: 'PATCH', path: '/bus/run/vehicles/rv1', body: { leaderIds: ['L1', 'L2'] } });
    _busFilterChecks('rvl-leaders', '');
    expect(__state().rows.every((r: any) => r.style.display === '')).toBe(true);
  });
  it('renders a search box and fills the sheet height', () => {
    const html = loadIndexHtml();
    expect(html).toContain('placeholder="Search leaders"');
    expect(html).toMatch(/\.mo-box\.bus-fill > \.bus-checks\{[^}]*max-height:none/);
  });
});

describe('SPA escaping (final re-review)', () => {
  it('declares esc() exactly once, so the quote-escaping version is the one bound at runtime', () => {
    expect(loadIndexHtml().match(/function esc\(/g)).toHaveLength(1);
  });
  it('_busAddressPicker shows the suburb from /bus/search results', () => {
    const prelude = 'const BUS = { ac: {} }; const window = {};';
    const { _busAddressPicker } = loadFns(['_busAddressPicker', '_busAddrLabel', '_busSuburb', 'esc', '_busAcField', '_busUuid'], prelude);
    expect(_busAddressPicker([{ id: 'a1', label: 'Home', suburb: 'Carina' }])).toContain('Home · Carina');
  });
  it('_busAddressPicker falls back to the street when the saved address has no label', () => {
    const prelude = 'const BUS = { ac: {} }; const window = {};';
    const { _busAddressPicker } = loadFns(['_busAddressPicker', '_busAddrLabel', '_busSuburb', 'esc', '_busAcField', '_busUuid'], prelude);
    expect(_busAddressPicker([{ id: 'a1', label: '', street: '3 Lindsay Court', suburb: 'Cornubia' }])).toContain('3 Lindsay Court · Cornubia');
  });
  it('BUS-1 B6: a saved label is escaped once (picker and trip sheet), not twice', () => {
    const prelude = 'const BUS = { ac: {} }; const window = {};';
    const f = loadFns(['_busAddressPicker', '_busAddrLabel', '_busSuburb', 'esc', '_busAcField', '_busUuid'], prelude);
    expect(f._busAddrLabel({ label: "Mum's", suburb: 'Carina' })).toBe("Mum's · Carina");
    const html = f._busAddressPicker([{ id: 'a1', label: "<b>Mum's</b>", suburb: 'Carina' }]);
    expect(html).toContain('&lt;b&gt;Mum&#39;s&lt;/b&gt; · Carina');
    expect(html).not.toContain('&amp;');
  });
  it('BUS-1 B6: a typed but unpicked end address is saved (not blocked) and the leader is told', () => {
    const save = extractFn(loadIndexHtml(), 'busSaveOwnCar');
    expect(save).toContain("No address picked — ends at last drop");
    expect(save).not.toMatch(/Pick the address from the suggestions list/);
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
  it('_busLockedBy names the holder only while the lock is live and not our own generate', () => {
    const { _busLockedBy } = loadFns(['_busLockedBy']);
    const now = Date.parse('2026-10-09T09:00:00.000Z');
    const v = (until: string | null) => ({ run: { lockBy: 'Sarah', lockUntil: until } });
    expect(_busLockedBy(v('2026-10-09T09:00:20.000Z'), now, false)).toBe('Sarah');
    expect(_busLockedBy(v('2026-10-09T08:59:59.000Z'), now, false)).toBeNull();
    expect(_busLockedBy(v('2026-10-09T09:00:20.000Z'), now, true)).toBeNull();
    expect(_busLockedBy(v(null), now, false)).toBeNull();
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
describe('operator 2026-10-23: _busRosterHtml sorts tonight riders by first name, then last name, any case', () => {
  it('mixed case and a shared first name: by name only, gender and grade ignored', () => {
    const stubs = `function esc(s) { return String(s); } function icS() { return ''; } function icEmpty() { return ''; }
     function _busSuburb(a) { return a; } function _busWhere(r) { return r.address; } function _busChipRow() { return ''; } function _busConsentChip() { return ''; } function _busConsentHintHtml() { return ''; } function _busConsentStatusHtml() { return ''; } function _busPinChip() { return ''; } function _busCarColour() { return '#000'; }
     function _busHitsHtml() { return ''; } function _busPastHtml() { return ''; } function _busGradeChip() { return ''; }`;
    const riders = [
      { id: 'a', name: 'Zed Ng', gender: 'male', grade: 7 }, { id: 'b', name: 'amy Leefake', gender: 'female', grade: 11 },
      { id: 'c', name: 'Amy Kimfake', gender: 'male', grade: null }, { id: 'd', name: 'Cat Odefake', gender: 'female', grade: 8 },
      { id: 'e', name: 'Al Tranfake', gender: null, grade: 7 }, { id: 'f', name: 'ben Hall', gender: 'male', grade: 7 }];
    const prelude = `${stubs}
      const BUS = { search: '', generating: false, view: { run: { readOnly: false, lockBy: null, lockUntil: null }, riders: ${JSON.stringify(riders)}, vehicles: [] } };`;
    const { _busRosterHtml } = loadFns(['_busRosterHtml', '_busLockedBy'], prelude + "function _gradeWord() { return 'Grade'; }", ['_busRosterHtml']);
    const ids = [..._busRosterHtml().matchAll(/busEditRider\('(\w)'\)/g)].map((m) => m[1]);
    expect(ids).toEqual(['e', 'c', 'b', 'f', 'd', 'a']);
  });
});

describe('R19-U14 #18 + flow S12: the Students vehicle pill sits in the meta line; a bus is a neutral Bus chip', () => {
  it('car = coloured pill inside li-sub; bus = neutral chip, never a car colour (pink read as a girls car)', () => {
    const stubs = `function esc(s) { return String(s); } function icS(k) { return '[' + k + ']'; } function icEmpty() { return ''; }
     function _busSuburb(a) { return a; } function _busWhere(r) { return r.address; } function _busChipRow() { return ''; } function _busConsentChip() { return ''; } function _busConsentHintHtml() { return ''; } function _busConsentStatusHtml() { return ''; } function _busPinChip() { return ''; } function _busCarColour() { return '#f0f'; }
     function _busHitsHtml() { return ''; } function _busPastHtml() { return ''; } function _busGradeChip() { return ''; }`;
    const view = { run: { readOnly: false, lockBy: null, lockUntil: null }, vehicles: [{ id: 'v1', name: 'Van', kind: 'car', running: true, capacity: 4, colourIndex: 1 }, { id: 'b1', name: 'Charter', kind: 'bus', running: true, capacity: 3, colourIndex: 2 }],
      riders: [{ id: 'a', name: 'Amy', gender: 'female', grade: 7, runVehicleId: 'v1', address: 'Carina' }, { id: 'b', name: 'Bo', gender: 'male', grade: 8, runVehicleId: 'b1', address: 'Bus drop off' }] };
    const { _busRosterHtml } = loadFns(['_busRosterHtml', '_busLockedBy'], `${stubs} function _gradeWord() { return 'Grade'; } const BUS = { search: '', generating: false, view: ${JSON.stringify(view)} };`, ['_busRosterHtml']);
    const h = _busRosterHtml();
    expect(h).toMatch(/<div class="li-sub"><span class="car-pill" style="--c:#f0f">Van<\/span> Carina/);
    expect(h).toMatch(/<div class="li-sub"><span class="chip c-neutral">\[bus\] Charter<\/span>  /); // the chip says it: no "Bus drop off" text
    expect(h).not.toContain('Bus drop off');
    expect(h.match(/#f0f/g)).toHaveLength(1);
  });
});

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

describe('_busRosterHtml keeps search/Past riders visible during Generate; only readOnly hides them', () => {
  const stubs = `function esc(s) { return String(s); } function icS() { return ''; } function icEmpty() { return ''; }
     function _busSuburb(a) { return a; } function _busWhere(r) { return r.address; } function _busChipRow() { return ''; } function _busConsentChip() { return ''; } function _busConsentHintHtml() { return ''; } function _busConsentStatusHtml() { return ''; } function _busPinChip() { return ''; } function _busCarColour() { return '#000'; }
     function _busHitsHtml() { return ''; } function _busPastHtml() { return ''; }`;
  const run = (readOnly: boolean, generating: boolean, lockBy: string | null, lockUntil: string | null) => {
    const prelude = `${stubs}
      const BUS = { search: '', generating: ${generating},
        view: { run: { readOnly: ${readOnly}, lockBy: ${JSON.stringify(lockBy)}, lockUntil: ${JSON.stringify(lockUntil)} },
          riders: [{ id: 'r1', name: 'Amy' }], vehicles: [] } };`;
    const { _busRosterHtml } = loadFns(['_busRosterHtml', '_busLockedBy', '_busGradeChip'], prelude + "function _gradeWord() { return 'Grade'; }", ['_busRosterHtml']);
    return _busRosterHtml();
  };
  it('shows the search bar and remove button when nothing is blocking', () => {
    const html = run(false, false, null, null);
    expect(html).toContain('bus-q');
    expect(html).toContain('busConfirmRemove');
  });
  it('keeps the search bar visible while BUS.generating is true, but hides Remove', () => {
    const html = run(false, true, null, null);
    expect(html).toContain('bus-q');
    expect(html).not.toContain('busConfirmRemove');
  });
  it('keeps the search bar visible while another coordinator holds a live lock, but hides Remove', () => {
    const html = run(false, false, 'Sarah', '2099-01-01T00:00:00.000Z');
    expect(html).toContain('bus-q');
    expect(html).not.toContain('busConfirmRemove');
  });
  it('hides the search bar entirely once the run is readOnly (finished)', () => {
    const html = run(true, false, null, null);
    expect(html).not.toContain('bus-q');
    expect(html).not.toContain('busConfirmRemove');
  });
});

describe('_busBlockWrite toasts and blocks only while Generate/lock is active (Task 13)', () => {
  const mk = (generating: boolean, lockBy: string | null, lockUntil: string | null) => {
    const prelude = `
      const BUS = { generating: ${generating}, view: { run: { lockBy: ${JSON.stringify(lockBy)}, lockUntil: ${JSON.stringify(lockUntil)} } } };
      let __msg = null;
      function toast(m) { __msg = m; }
      function __state() { return { msg: __msg }; }
    `;
    return loadFns(['_busBlockWrite', '_busGenLocked', '_busLockedBy'], prelude, ['_busBlockWrite', '__state']);
  };
  it('blocks and toasts while BUS.generating is true', () => {
    const { _busBlockWrite, __state } = mk(true, null, null);
    expect(_busBlockWrite()).toBe(true);
    expect(__state().msg).toBe('Routes are being generated — try again in a moment');
  });
  it('blocks while another device holds a live lock', () => {
    const { _busBlockWrite } = mk(false, 'Sarah', '2099-01-01T00:00:00.000Z');
    expect(_busBlockWrite()).toBe(true);
  });
  it('does not block when nothing is generating/locked', () => {
    const { _busBlockWrite, __state } = mk(false, null, null);
    expect(_busBlockWrite()).toBe(false);
    expect(__state().msg).toBeNull();
  });
});

// B1 (2026-10-20, operator): preferred grades are gone from the vehicle and leader pool sheets.
describe('no preferred grades in bus setup', () => {
  it('the vehicle sheet and the leader pool sheet render no grade choices', () => {
    const prelude = `
      const BUS = { ac: {}, view: { fleet: [{ id: 'v1', name: 'Van', plate: '', seats: 8, prefGrades: [9], endsAt: 'church', endsAddress: '', kind: 'car' }], vehicles: [{ id: 'rv1', vehicleId: 'v1', name: 'Van', seats: 8, endsAt: 'church', leaderIds: [] }],
        leaders: [{ id: 'L1', name: 'Amy', gender: 'female', inPool: true, prefGrades: [9, 10] }] } };
      function esc(s) { return String(s); }
      function icS() { return ''; }
      function _gradeList() { return [7, 8, 9, 10, 11, 12]; }
      function _gradeWord() { return 'Year'; }
      const window = {};
      let __m = [];
      function modal(h) { __m.push(h); }
      function __state() { return __m; }`;
    const f = loadFns(['busEditVehicle', 'busEditPoolSheet', '_busEndsAtField', '_busAcField', '_busUuid'], prelude, ['busEditVehicle', 'busEditPoolSheet', '__state']);
    f.busEditVehicle('v1'); f.busEditPoolSheet();
    const sheets = f.__state() as string[];
    expect(sheets).toHaveLength(2);
    for (const h of sheets) expect(h).not.toMatch(/Preferred grades|Prefers|ve-grades|id="pg-|Year \d/);
    expect(sheets[1]).toContain('Amy');
    expect(loadIndexHtml()).not.toMatch(/busSetLeaderGrades|_busPrefGradesChip|Preferred grades/);
  });
});

// Route preview per car (Task 3): reuses My car's own _busMapsLinks helper; hidden for an
// empty car; opens directly for a single link, offers a small sheet for several.

// Task 1: BUS.myCar being null just means it hasn't loaded yet — don't send the leader to a
// setting that's actually fine. Only the genuinely-empty case says to fix Bus settings.

describe('_busFetchMap times out and handles an expired session (2026-10-06)', () => {
  it('passes an AbortSignal and calls _handleAuthExpired on a 401', async () => {
    const prelude = `
      function _busQs() { return ''; }
      const API = { token: 'tok' };
      let __handled = false;
      function _handleAuthExpired() { __handled = true; }
      const BUS = { version: 1, tab: 'analysis', mapUrl: null };
      const S = { page: 'bus' };
      function renderBus() {}
      let __fetchOpts = null;
      async function fetch(url, opts) { __fetchOpts = opts; return { status: 401, ok: false }; }
      function __state() { return { handled: __handled, fetchOpts: __fetchOpts, BUS }; }
    `;
    const { _busFetchMap, __state } = loadFns(['_busFetchMap'], prelude, ['_busFetchMap', '__state']);
    await expect(_busFetchMap()).rejects.toThrow('Session expired');
    const st = __state();
    expect(st.handled).toBe(true);
    expect(st.fetchOpts.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('Past riders (Tonight tab)', () => {
  const stubs = `function esc(s) { return String(s); }\nfunction icS(k) { return k; }`;
  const past = [{ studentId: 's1', guestId: null, addressId: 'a1', name: 'Jess Tranfake', grade: 9, suburb: 'Carina' }];
  it('renders collapsed by default with a count, and nothing when locked or empty', () => {
    const load = (pastRiders: unknown[], open = false) => loadFns(['_busPastHtml', '_busGradeChip', '_busChipRow', '_busConsentChip', '_busConsentHintHtml', '_busPickupChip'],
      `${stubs}\nconst BUS = { view: { pastRiders: ${JSON.stringify(pastRiders)} }, pastOpen: ${open} };`)._busPastHtml;
    const html = load(past)(false);
    expect(html).toContain('Past riders (1)');
    expect(html).toContain('class="card drop"');
    expect(html).toContain('busAddPast(0)');
    expect(load(past, true)(false)).toContain('class="card drop open"');
    expect(load(past)(true)).toBe('');
    expect(load([])(false)).toBe('');
  });
  it('operator 2026-10-23: a past row has the gender-coloured grade chip and the consent chip, escaped', () => {
    const load = (pastRiders: unknown[]) => loadFns(['_busPastHtml', '_busGradeChip', '_busChipRow', '_busConsentChip', '_busConsentHintHtml', '_busPickupChip'],
      `function esc(s) { return String(s).replace(/</g, '&lt;'); }
function icS(k) { return k; }
const BUS = { view: { pastRiders: ${JSON.stringify(pastRiders)} }, pastOpen: true };`)._busPastHtml;
    const h = load([{ ...past[0], gender: 'female', consent: { year: 2026, current: true } },
      { studentId: 's2', guestId: null, addressId: 'a2', name: 'Sam <b>', grade: 8, gender: 'male', suburb: 'Carina', consent: { year: 2026, current: false } }])(false);
    expect(h).toContain('<span class="chip c-girl">Y9</span>');
    expect(h).toContain('<span class="chip c-boy">Y8</span>');
    expect(h).toMatch(/pill ok[^<]*Consent 2026/);
    expect(h).toMatch(/c-warn[^<]*No bus consent 2026/);
    expect(h).not.toContain('onclick="event.stopPropagation();busConsentForm'); // no rider id on a past row: no tap
    expect(h).toContain('Sam &lt;b>');
  });
  it('a tap opens a confirm sheet with last-used address first; Add posts the chosen address', async () => {
    const sent: unknown[] = [];
    const { busAddPast, busSavePast, __html } = loadFns(['busAddPast', 'busSavePast'], `const BUS = { view: { pastRiders: ${JSON.stringify(past)} } };
      let __m = '';
      function _busBlockWrite() { return false; }
      async function _busGet(path, q) { globalThis.__sent.push(['GET', path, q]); return [{ id: 'a2', label: 'Dad' }, { id: 'a1', label: 'Mum' }]; }
      function _busAddressPicker(addrs) { return addrs.map((a) => a.id).join(','); }
      function _busConsentPickerRow() { return null; }
      function _busConsentUnmatched() { return false; } function _busOverMsg() { return ''; }
      function _busReadAddress() { return { addressId: 'a1' }; }
      function esc(s) { return String(s); }
      function modal(h) { __m = h; } function closeModal() {}
      async function _busSend(m, url, body) { globalThis.__sent.push([m, url, body]); }
      function toast() {} function renderBus() {}
      function __html() { return __m; }`, ['busAddPast', 'busSavePast', '__html']);
    (globalThis as any).__sent = sent;
    await busAddPast(0);
    expect(sent).toEqual([['GET', '/bus/addresses', 'studentId=s1']]);
    expect(__html()).toContain('a1,a2'); // the address they used last time is pre-selected (first)
    await busSavePast(0);
    expect(sent[1]).toEqual(['POST', '/bus/riders', { studentId: 's1', addressId: 'a1' }]);
  });
  it('operator 2026-10-23: a consent-only past rider gets the consent form row pre-selected, and Add posts consentFormId', async () => {
    const sent: unknown[] = [];
    const cp = [{ studentId: 's3', guestId: null, addressId: null, name: 'Riley Kimfake', grade: 10, suburb: 'Brisbane City',
      consent: { year: 2026, current: true, details: { formId: 'f9', address: { line1: '1 Test St', city: 'Brisbane City' } } } }];
    const { busAddPast, busSavePast, __html } = loadFns(['busAddPast', 'busSavePast', '_busAddressPicker', '_busConsentPickerRow', '_busAddrLabel'],
      `const BUS = { view: { pastRiders: ${JSON.stringify(cp)}, vehicles: [] }, ac: {} };
      let __m = '';
      function _busBlockWrite() { return false; }
      async function _busGet(path, q) { globalThis.__sent.push(['GET', path, q]); return []; }
      function _busAcField() { return ''; } function _busUuid() { return 'u'; } function _busSuburb() { return ''; }
      function _busReadAddress() { const m = /value="consent:([^"]+)" checked/.exec(__m); return m ? { consentFormId: m[1] } : null; } // the checked radio
      function _busConsentUnmatched() { return false; } function _busOverMsg() { return ''; }
      function esc(s) { return String(s); } function icS(k) { return k; }
      function modal(h) { __m = h; } function closeModal() {}
      async function _busSend(m, url, body) { globalThis.__sent.push([m, url, body]); }
      function toast() {} function renderBus() {}
      function __html() { return __m; }`, ['busAddPast', 'busSavePast', '__html']);
    (globalThis as any).__sent = sent;
    await busAddPast(0);
    expect(__html()).toMatch(/value="consent:f9" checked/);
    expect(__html()).toContain('Consent form · 1 Test St, Brisbane City');
    expect(__html()).not.toMatch(/value="new" checked/);
    await busSavePast(0);
    expect(sent[1]).toEqual(['POST', '/bus/riders', { studentId: 's3', consentFormId: 'f9' }]);
  });
  // Task 13: a Generate/lock in progress must block the write itself, with a toast, even
  // though the Past riders list stays visible and tappable.
  it('is blocked (with a toast, no POST) while Generate/lock is active', async () => {
    const sent: unknown[] = [];
    const { busAddPast } = loadFns(['busAddPast'], `const BUS = { view: { pastRiders: ${JSON.stringify(past)} } };
      let __msg = null;
      function _busBlockWrite() { __msg = 'Routes are being generated — try again in a moment'; return true; }
      async function _busSend(m, url, body) { globalThis.__sent.push([m, url, body]); }
      function toast() {} function renderBus() {}
      function __state() { return { msg: __msg }; }`, ['busAddPast', '__state']);
    (globalThis as any).__sent = sent;
    await busAddPast(0);
    expect(sent).toEqual([]);
  });
});

// Task 3: a guest with no prior ride is hard-deleted server-side along with their saved
// address once removed — students are never deleted. The confirm sheet should say so, but
// only for a guest.
describe('busConfirmRemove warns about guest deletion only for a guest rider (Task 3)', () => {
  const mk = (riders: unknown[]) => {
    const prelude = `
      const BUS = { view: { riders: ${JSON.stringify(riders)} } };
      function esc(s) { return String(s); }
      let __modal = null;
      function modal(h) { __modal = h; }
      function __state() { return { modalHtml: __modal }; }
    `;
    return loadFns(['busConfirmRemove'], prelude, ['busConfirmRemove', '__state']);
  };
  it('adds the guest-deletion note for a guest', () => {
    const { busConfirmRemove, __state } = mk([{ id: 'r1', name: 'Jess', guestId: 'g1' }]);
    busConfirmRemove('r1');
    expect(__state().modalHtml).toContain("This also deletes their saved address and phone");
  });
  it('omits it for a student (never deleted)', () => {
    const { busConfirmRemove, __state } = mk([{ id: 'r1', name: 'Jess', guestId: null }]);
    busConfirmRemove('r1');
    expect(__state().modalHtml).not.toContain('also deletes');
  });
});

// Task 2: turning off (or archiving) a car that currently has riders would bounce them to
// Unassigned — confirm first; skip the confirm when the car is already empty.
describe('busToggleVeh confirms turning off a car only when it has riders (Task 2)', () => {
  const mk = (riderCount: number) => {
    const riders = Array.from({ length: riderCount }, (_, i) => ({ id: 'r' + i, runVehicleId: 'rv1' }));
    const prelude = `
      const BUS = { view: { vehicles: [{ id: 'rv1', name: 'Van A' }], riders: ${JSON.stringify(riders)} } };
      function esc(s) { return String(s); }
      let __modal = null, __sent = [];
      function modal(h) { __modal = h; }
      function closeModal() {}
      function toast() {}
      async function _busSend(m, p, b) { __sent.push([m, p, b]); }
      function __state() { return { modalHtml: __modal, sent: __sent }; }
    `;
    return loadFns(['busToggleVeh', 'busRunVeh', '_busRidersOnCar'], prelude, ['busToggleVeh', '__state']);
  };
  it('shows a confirm (and re-checks the box) when the car has riders', () => {
    const { busToggleVeh, __state } = mk(3);
    const checkbox = { checked: false };
    busToggleVeh(checkbox, 'rv1', false);
    expect(checkbox.checked).toBe(true);
    expect(__state().modalHtml).toContain('Turn off Van A?');
    expect(__state().modalHtml).toContain('Its 3 students go back to Needs a car.');
    expect(__state().sent).toEqual([]); // not sent yet — waiting on confirm
  });
  it('turns off immediately with no confirm when the car is empty', async () => {
    const { busToggleVeh, __state } = mk(0);
    await busToggleVeh({ checked: false }, 'rv1', false);
    expect(__state().modalHtml).toBeNull();
    expect(__state().sent).toEqual([['PATCH', '/bus/run/vehicles/rv1', { running: false }]]);
  });
  it('never confirms turning a car ON', async () => {
    const { busToggleVeh, __state } = mk(3);
    await busToggleVeh({ checked: true }, 'rv1', true);
    expect(__state().modalHtml).toBeNull();
    expect(__state().sent).toEqual([['PATCH', '/bus/run/vehicles/rv1', { running: true }]]);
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
describe('_busCarsHtml computes the real leader shortfall (Task 10)', () => {
  const mk = (leaderIds: string[]) => {
    const rv = { id: 'rv1', vehicleId: 'v1', running: true, name: 'Van A', plate: '', seats: 8, capacity: 8,
      eligibility: { unknown: false, female: true, male: true }, leaderIds, leaderNames: leaderIds, endsAt: 'church', endsAddress: '' };
    const prelude = `
      const BUS = { generating: false, view: { run: { lockBy: null, lockUntil: null }, fleet: [], vehicles: [${JSON.stringify(rv)}],
        leaders: [], riders: [], availablePoolLeaderIds: [] } };
      function esc(s) { return String(s); }
      function icS(k) { return ''; }
      function _busSuburb(a) { return a; } function _busWhere(r) { return r.address; }
      function getMyLeaderId() { return BUS.me || null; }
    `;
    return loadFns(['_busCarsHtml', '_busBusChips', '_busLockedBy'], prelude, ['_busCarsHtml'])._busCarsHtml();
  };
  it('needs 2 more with no leaders', () => {
    expect(mk([])).toContain('Needs 2 more leaders');
  });
  it('needs 1 more (singular) with exactly 1 leader', () => {
    expect(mk(['L1'])).toContain('Needs 1 more leader<');
  });
  it('shows no chip once the car has 2+ leaders', () => {
    const html = mk(['L1', 'L2']);
    expect(html).not.toContain('more leader');
  });
});

// Task 11: coordinators can remove someone else's own car from Car setup.
describe('busRemoveOwnCarFor names the car owner in ?owner= (Task 11, 2026-10-15)', () => {
  it('deletes using the car owner\'s leader id, not the caller\'s own', async () => {
    const prelude = `
      const BUS = { view: { vehicles: [{ id: 'rv1', name: 'Josh\\'s car', ownerLeaderId: 'L9' }] } };
      function esc(s) { return String(s); }
      function _busQs(extra) { return 'now=x&as=L1' + (extra ? '&' + extra : ''); }
      let __deleted = null;
      function closeModal() {}
      function toast() {}
      async function busRefresh() {}
      const API = { del: async (url) => { __deleted = url; } };
      function __state() { return { deleted: __deleted }; }
    `;
    const { busRemoveOwnCarFor, __state } = loadFns(['busRemoveOwnCarFor'], prelude, ['busRemoveOwnCarFor', '__state']);
    await busRemoveOwnCarFor('rv1');
    expect(__state().deleted).toContain('/bus/run/own-car?');
    expect(__state().deleted).toContain('owner=L9');
    expect(__state().deleted).toContain('as=L1');
  });
  it('does nothing for a car with no owner', async () => {
    const prelude = `
      const BUS = { view: { vehicles: [{ id: 'rv1', ownerLeaderId: null }] } };
      let __deleted = null;
      const API = { del: async (url) => { __deleted = url; } };
      function closeModal() {}
      function toast() {}
      async function busRefresh() {}
      function __state() { return { deleted: __deleted }; }
    `;
    const { busRemoveOwnCarFor, __state } = loadFns(['busRemoveOwnCarFor'], prelude, ['busRemoveOwnCarFor', '__state']);
    await busRemoveOwnCarFor('rv1');
    expect(__state().deleted).toBeNull();
  });
});

// Task 12: phone is optional on New Person; when entered it must have >=8 digits (spaces/
// dashes don't count against it).
describe('busSaveNewPerson: phone is optional, validated by digit count when present (Task 12)', () => {
  const mk = (phone: string) => {
    const fields: Record<string, { value: string }> = {
      'np-first': { value: 'Jess' }, 'np-last': { value: 'Tranfake' }, 'np-grade': { value: '9' }, 'np-phone': { value: phone },
    };
    const prelude = `
      const BUS = { search: '' };
      let _busNpGender = 'female';
      const document = { getElementById: (id) => (${JSON.stringify(fields)})[id] };
      function _busBlockWrite() { return false; }
      function _busReadAddress() { return { addressId: 'a1' }; } function _busOverMsg() { return ''; }
      function _busQs() { return ''; }
      let __posted = null, __sent = [];
      const API = { post: async (url, body) => { __posted = body; return { id: 'g1', name: 'Jess Tranfake' }; } };
      async function _busSend(m, p, b) { __sent.push([m, p, b]); }
      function closeModal() {}
      function toast(m) { globalThis.__toast = m; }
      function renderBus() {}
      function __state() { return { posted: __posted, sent: __sent, toastMsg: globalThis.__toast }; }
    `;
    return loadFns(['busSaveNewPerson'], prelude, ['busSaveNewPerson', '__state']);
  };
  it('saves fine with no phone at all', async () => {
    const { busSaveNewPerson, __state } = mk('');
    await busSaveNewPerson();
    expect(__state().posted.phone).toBeNull();
    expect(__state().sent).toHaveLength(1);
    expect(__state().toastMsg).toBe('Jess Tranfake added'); // I10: the server's tidied name
  });
  it('rejects a phone with fewer than 8 digits', async () => {
    const { busSaveNewPerson, __state } = mk('1234');
    await busSaveNewPerson();
    expect(__state().toastMsg).toBe('Check the phone number');
    expect(__state().sent).toHaveLength(0);
  });
  it('accepts a formatted phone with 8+ digits', async () => {
    const { busSaveNewPerson, __state } = mk('0412 345 678');
    await busSaveNewPerson();
    expect(__state().posted.phone).toBe('0412 345 678');
    expect(__state().sent).toHaveLength(1);
  });
});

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

// Task 15: a plain leader can't reach Bus settings — tell them who to ask instead of sending
// them to a page they have no button for.
describe('_busMyCarHtml church dead-end message depends on who can fix it (Task 15)', () => {
  const mk = (role: string, canCoordinate: boolean) => {
    const prelude = `
      const BUS = { view: { leaders: [{ id: 'L1', name: 'Amy' }], canCoordinate: ${canCoordinate}, driving: { carName: 'Van A', students: 0 } },
        myCar: { vehicle: { id: 'rv1', name: 'Van A', leaderIds: ['L1'], leaderNames: ['Amy'], ownerLeaderId: null, needsFemaleLeader: false },
          churchAddress: '', stops: [] } };
      const S = { user: { role: ${JSON.stringify(role)} } };
      function getMyLeaderId() { return 'L1'; }
      function esc(s) { return String(s); }
      function icS(k) { return ''; }
      function _busMapsLinks() { return []; }
      function _busSuburb(a) { return a; } function _busWhere(r) { return r.address; }
      function _busChipRow() { return ''; } function _busConsentChip() { return ''; } function _busConsentHintHtml() { return ''; } function _busConsentStatusHtml() { return ''; }
      function _busPinnedIcon() { return ''; }
      function _busFmtTime() { return ''; } function _busCarLogHtml() { return ''; }
    `;
    return loadFns(['_busMyCarHtml', 'progBar', ...TRIP], prelude)._busMyCarHtml();
  };
  it('tells a plain leader to ask an admin', () => {
    expect(mk('leader', false)).toContain('Ask an admin to set the church address');
  });
  it('tells a coordinator (no Bus settings button) to ask an admin too', () => {
    expect(mk('leader', true)).toContain('Ask an admin to set the church address');
    expect(mk('quad', true)).toContain('Ask an admin to set the church address');
  });
  it('still points an admin at Bus settings', () => {
    expect(mk('admin', false)).toContain('Set the church address in Bus settings');
  });
});

// Task 9: Leaders-on-car sheet should use the same sticky Cancel+Save row as Edit vehicle.
describe('busEditCarLeaders uses the .bus-sheet-actions Cancel+Save row (Task 9)', () => {
  it('renders Cancel and Save inside .bus-sheet-actions', () => {
    const prelude = `
      const BUS = { view: { vehicles: [{ id: 'rv1', name: 'Van A', leaderIds: [] }], leaders: [{ id: 'L1', name: 'Amy', gender: 'female' }] } };
      function esc(s) { return String(s); }
      function icS(k) { return ''; }
      let __modal = null;
      function modal(h) { __modal = h; }
      function __state() { return { modalHtml: __modal }; }
    `;
    const { busEditCarLeaders, __state } = loadFns(['busEditCarLeaders'], prelude, ['busEditCarLeaders', '__state']);
    busEditCarLeaders('rv1');
    const html = __state().modalHtml;
    expect(html).toContain('class="bus-sheet-actions"');
    expect(html).toContain('onclick="closeModal()"');
    expect(html).toContain("busSaveCarLeaders('rv1')");
  });
});

// Task 5: the Undo button must not be usable while another device holds the lock.

// Task 5: a failed toggle (Turn off / Fit in, etc. via busRunVeh) must snap the UI back
// instead of leaving a checkbox showing a state the server rejected.
describe('busRunVeh calls busRefresh() on failure so a rejected toggle snaps back (Task 5)', () => {
  it('toasts the error and still refreshes', async () => {
    const calls: string[] = [];
    const prelude = `
      async function _busSend() { throw new Error('boom'); }
      function toast(m) { globalThis.__calls.push('toast:' + m); }
      async function busRefresh() { globalThis.__calls.push('busRefresh'); }
    `;
    const { busRunVeh } = loadFns(['busRunVeh'], prelude);
    (globalThis as any).__calls = calls;
    await busRunVeh('rv1', { running: false });
    expect(calls).toEqual(['toast:boom', 'busRefresh']);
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
describe('_busPinChip (Task D)', () => {
  const load = () => loadFns(['_busPinChip'], `function icS(k){return k;}`);
  it('shows "No address" when there is no saved address at all', () => {
    expect(load()._busPinChip({ studentId: 's1', addressId: null, placeId: null })).toContain('No address');
  });
  it('shows "No map pin" for a saved address Google could not locate', () => {
    expect(load()._busPinChip({ studentId: 's1', addressId: 'a1', address: '1 A St', placeId: null })).toContain('No map pin');
  });
  it('is blank when both are present', () => {
    expect(load()._busPinChip({ studentId: 's1', addressId: 'a1', address: '1 A St', placeId: 'P1' })).toBe('');
  });
  it('review E4: redacted (junior) rows get none; Trip logging (soft) is neutral; a bus-only rider is "No address"', () => {
    expect(load()._busPinChip({ studentId: null, guestId: null, addressId: null, address: 'Carina' })).toBe('');
    expect(load()._busPinChip({ studentId: 's1', addressId: null }, true)).toContain('c-neutral');
    expect(load()._busPinChip({ studentId: 's1', addressId: null }, true)).not.toContain('c-warn');
    expect(load()._busPinChip({ studentId: 's1', addressId: 'bus1', address: '', placeId: null })).toContain('No address');
  });
  it('R19-L5/K1: a placed rider with no address (e.g. moved off a bus with no home) is neutral; Unassigned stays a warning', () => {
    const placed = load()._busPinChip({ studentId: 's1', addressId: null, address: '', runVehicleId: 'rv1' });
    expect(placed).toContain('c-neutral');
    expect(placed).toContain('No address');
    expect(load()._busPinChip({ studentId: 's1', addressId: null, address: '', runVehicleId: null })).toContain('c-warn');
  });
});

// Task A (owner, 2026-10-08): "Edit my car" — reorder (↑/↓) and two-tap remove, saved via
// POST /bus/run/my-car/stops.
describe('Task A: Edit my car sheet', () => {
  const mk = (ownerLeaderId: string | null = null) => {
    const prelude = `
      const BUS = { myCar: { vehicle: { id: 'rv1', name: 'Van', ownerLeaderId: ${JSON.stringify(ownerLeaderId)}, leaderIds: ['L1'],
          seats: 5, plate: null, endsAt: 'church', endsAddress: null, endsPlaceId: null },
        stops: [{ id: 'r1', name: 'Jess', address: '1 A St, Carina' }, { id: 'r2', name: 'Sam', address: '2 B St, Bulimba' }] } };
      function getMyLeaderId() { return 'L1'; }
      function esc(s) { return String(s); }
      function icS(k) { return k; }
      function _busSuburb(a) { return a; } function _busWhere(r) { return r.address; }
      let __modal = null;
      function modal(h) { __modal = h; }
      function closeModal() { __modal = null; }
      let __sent = null;
      function toast() {}
      async function _busSend(m, p, b) { __sent = [m, p, b]; }
      function busOwnCarSheet() {}
      function __state() { return { modalHtml: __modal, sent: __sent, order: BUS._emcOrder, removed: BUS._emcRemoved }; }
    `;
    return loadFns(['busEditMyCarSheet', '_busRenderEditMyCar', '_busEmcRemove', 'busSaveMyCarStops', '_busEmcCarDetails', ...TRIP],
      prelude, ['busEditMyCarSheet', '_busEmcRemove', 'busSaveMyCarStops', '__state']);
  };
  it('opens with both stops in server order', () => {
    const { busEditMyCarSheet, __state } = mk();
    busEditMyCarSheet();
    expect(__state().order).toEqual(['r1', 'r2']);
    expect(__state().modalHtml).toContain('1. Jess');
    expect(__state().modalHtml).toContain('2. Sam');
  });
  it('removing a stop is two-tap: first arms, second moves it to the removed list', () => {
    const { busEditMyCarSheet, _busEmcRemove, __state } = mk();
    busEditMyCarSheet();
    const btn: any = { dataset: {}, textContent: '', style: {} };
    _busEmcRemove(btn, 'r1');
    expect(btn.dataset.armed).toBe('1');
    expect(__state().order).toEqual(['r1', 'r2']); // not removed yet
    _busEmcRemove(btn, 'r1');
    expect(__state().order).toEqual(['r2']);
    expect(__state().removed).toEqual(['r1']);
  });
  it('Save posts the current order and removed ids, then closes', async () => {
    const { busEditMyCarSheet, _busEmcRemove, busSaveMyCarStops, __state } = mk();
    busEditMyCarSheet();
    const btn: any = { dataset: {}, textContent: '', style: {} };
    _busEmcRemove(btn, 'r1'); _busEmcRemove(btn, 'r1');
    await busSaveMyCarStops();
    expect(__state().sent).toEqual(['POST', '/bus/run/my-car/stops', { riderIds: ['r2'], removeIds: ['r1'] }]);
    expect(__state().modalHtml).toBeNull();
  });
  it('shows "Car details" only for the leader\'s own (manually added) car', () => {
    const notOwn = mk(null);
    notOwn.busEditMyCarSheet();
    expect(notOwn.__state().modalHtml).not.toContain('Car details');
    const own = mk('L1');
    own.busEditMyCarSheet();
    expect(own.__state().modalHtml).toContain('Car details');
  });
});

// Task C (owner, 2026-10-08): two-tap trash on a "Past riders" row.
describe('Task C: busDeletePastRider (two-tap)', () => {
  const mk = () => {
    const prelude = `
      const BUS = { view: { pastRiders: [{ studentId: 's1', guestId: null, name: 'Jess' }, { studentId: null, guestId: 'g1', name: 'Harper' }] } };
      let __sent = null;
      async function _busSend(method, path, body, extra) { __sent = [method, path, extra]; }
      function toast() {}
      function __state() { return { sent: __sent }; }
    `;
    return loadFns(['busDeletePastRider'], prelude, ['busDeletePastRider', '__state']);
  };
  it('first tap arms the button without calling the server', async () => {
    const { busDeletePastRider, __state } = mk();
    const btn: any = { dataset: {}, textContent: '', style: {} };
    await busDeletePastRider(btn, 0);
    expect(btn.dataset.armed).toBe('1');
    expect(__state().sent).toBeNull();
  });
  it('second tap deletes by studentId, through _busSend (so now=/as= are carried)', async () => {
    const { busDeletePastRider, __state } = mk();
    const btn: any = { dataset: {}, textContent: '', style: {} };
    await busDeletePastRider(btn, 0); await busDeletePastRider(btn, 0);
    expect(__state().sent).toEqual(['DELETE', '/bus/past-riders', 'studentId=s1']);
  });
  it('deletes by guestId when the row has no studentId', async () => {
    const { busDeletePastRider, __state } = mk();
    const btn: any = { dataset: {}, textContent: '', style: {} };
    await busDeletePastRider(btn, 1); await busDeletePastRider(btn, 1);
    expect(__state().sent).toEqual(['DELETE', '/bus/past-riders', 'guestId=g1']);
  });
});

// Task D (owner, 2026-10-08): deleting the CURRENT address reopens the edit sheet (the server
// unassigned the rider); a non-current delete just removes its row, as before.
describe('Task D: busDeleteAddress reopens the sheet for the current address', () => {
  it('reopens busEditRider when the deleted address was the rider\'s current one', async () => {
    const prelude = `
      const BUS = { view: { riders: [{ id: 'r1', addressId: 'a1' }] } };
      const document = { querySelector: () => null, getElementById: () => null };
      async function _busSend() {}
      let __reopened = null;
      function busEditRider(id) { __reopened = id; }
      function toast() {}
      function __state() { return { reopened: __reopened }; }
    `;
    const { busDeleteAddress, __state } = loadFns(['busDeleteAddress'], prelude, ['busDeleteAddress', '__state']);
    await busDeleteAddress('r1', 'a1');
    expect(__state().reopened).toBe('r1');
  });
  it('just removes the row for a non-current address, without reopening', async () => {
    const prelude = `
      const BUS = { view: { riders: [{ id: 'r1', addressId: 'a1' }] } };
      let __removed = false;
      const document = { querySelector: () => null, getElementById: () => ({ remove: () => { __removed = true; } }) };
      async function _busSend() {}
      function busEditRider() { throw new Error('must not reopen'); }
      function toast() {}
      function __state() { return { removed: __removed }; }
    `;
    const { busDeleteAddress, __state } = loadFns(['busDeleteAddress'], prelude, ['busDeleteAddress', '__state']);
    await busDeleteAddress('r1', 'old');
    expect(__state().removed).toBe(true);
  });
});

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


describe('_busCarsHtml header totals (I12)', () => {
  const mk = (riders: number) => {
    const rv = (id: string, seats: number, leaders: number, running = true) => ({ id, vehicleId: 'v' + id, running, name: 'Car ' + id, plate: '',
      seats, capacity: seats - leaders, eligibility: { unknown: false, female: true, male: true },
      leaderIds: Array.from({ length: leaders }, (_, i) => 'L' + i), leaderNames: [], endsAt: 'church', endsAddress: '' });
    const v = { run: { lockBy: null, lockUntil: null }, fleet: [], vehicles: [rv('1', 5, 1), rv('2', 9, 2), rv('3', 8, 2, false)],
      leaders: [], riders: Array.from({ length: riders }, (_, i) => ({ id: 'r' + i, runVehicleId: null, name: 'R' + i })), availablePoolLeaderIds: [] };
    const prelude = `
      const BUS = { generating: false, view: ${JSON.stringify(v)} };
      function esc(s) { return String(s); }
      function icS(k) { return ''; }
      function _busSuburb(a) { return a; } function _busWhere(r) { return r.address; }
      function getMyLeaderId() { return BUS.me || null; }
    `;
    return loadFns(['_busCarsHtml', '_busBusChips', '_busLockedBy'], prelude, ['_busCarsHtml'])._busCarsHtml();
  };
  it('counts youth seats in running cars and riders tonight; no chip when there are enough seats', () => {
    const html = mk(3);
    expect(html).toContain('<b>11</b> seats for youth in 2 cars');
    expect(html).toContain('<b>3</b> students tonight');
    expect(html).not.toContain('short');
  });
  it('shows "needs N more seats" when riders exceed seats', () => {
    expect(mk(12)).toContain('needs 1 more seat</span>');
  });
});

// BUS-1 Trip logging (operator 2026-10-18, RULINGS Session 2).
describe('BUS-1 Trip logging', () => {
  it('opening Bus clears the tab so renderBus lands a driver on My car and everyone else on Board (BB-12)', () => {
    expect(extractFn(loadIndexHtml(), '_navLanding')).toContain('BUS.tab = null');
  });
  it('_busToday uses the 06:00 cutoff', () => {
    const at = (args: string) => `const __RD = globalThis.Date; class Date extends __RD { constructor(...a) { super(...(a.length ? a : [${args}])); } }`;
    expect(loadFns(['_busToday', '_busLocalNow'], at('2026, 9, 10, 0, 40'))._busToday()).toBe('2026-10-09'); // Sat 00:40 -> Friday
    expect(loadFns(['_busToday', '_busLocalNow'], at('2026, 9, 14, 19, 0'))._busToday()).toBe('2026-10-14');
    expect(loadFns(['_busToday', '_busLocalNow'], at('2026, 10, 1, 3, 0'))._busToday()).toBe('2026-10-31'); // month edge
  });
  it('_busTripDate defaults to today; _busTripQs carries it', () => {
    const { _busTripDate, _busTripQs } = loadFns(['_busTripDate', '_busTripQs'], "const BUS = { tripDate: null }; function _busToday() { return '2026-10-14'; }");
    expect(_busTripDate()).toBe('2026-10-14');
    expect(_busTripQs()).toBe('date=2026-10-14');
  });
  it('busSetTripDate stores the day, clears my car + draft, refreshes and repaints', () => {
    const prelude = `const BUS = { tripDate: null, myCar: { x: 1 }, ocDraft: { y: 1 } }; let __r = 0, __p = 0;
      function busRefresh() { __r++; } function renderBus() { __p++; } function __s() { return { b: BUS, r: __r, p: __p }; }`;
    const { busSetTripDate, __s } = loadFns(['busSetTripDate'], prelude, ['busSetTripDate', '__s']);
    busSetTripDate('2026-10-12');
    expect(__s()).toMatchObject({ b: { tripDate: '2026-10-12', myCar: null, ocDraft: null }, r: 1, p: 1 });
    busSetTripDate('');
    expect(__s().b.tripDate).toBeNull();
  });
  // R19-S6: behavioural: drive each trip call through the real _busSend/_busGet/_busQs and read the sent URLs.
  it('every trip write and the my-car read send ?date= for the chosen day; Car setup removal does not', async () => {
    const fns = ['busSaveOwnCar', 'busRemoveOwnCarConfirmed', 'busToggleDropped', 'busSaveDroppedTime', 'busOptimiseMyCar',
      'busSaveMyCarStops', 'busMoveStop', 'busRemoveOwnCarFor', 'busRefresh', '_busSend', '_busGet', '_busQs', '_busDropAtIso', ...TRIP];
    const f = loadFns(fns, `const __urls = [];
      const rec = (m) => async (u) => { __urls.push(m + ' ' + u); return u.startsWith('/bus/run?') ? { run: { id: 'r', version: 1 } } : { skipped: [] }; };
      const API = { post: rec('POST'), patch: rec('PATCH'), del: rec('DELETE'), fresh: rec('GET') };
      const BUS = { tripDate: '2026-10-12', gen: 0, ocDraft: { newRiders: [] }, _emcOrder: ['s1'], _emcRemoved: [],
        myCar: { stops: [{ id: 's1' }, { id: 's2' }] }, view: { vehicles: [{ id: 'rv9', ownerLeaderId: 'L9' }] } };
      const S = { user: null, page: 'x' };
      const __vals = { 'oc-ends': 'last_drop', 'oc-seats': '5', 'oc-name': 'Car', 'bd-time': '21:30' };
      const document = { getElementById: (id) => ({ value: __vals[id] || '' }), querySelectorAll: () => [] };
      function getMyLeaderId() { return 'L1'; } function _busAcValue() { return { address: '', placeId: null }; }
      function _busSkippedMsg() { return ''; } function closeModal() {} function toast() {} function __u() { return __urls; }`,
      [...fns, '__u']);
    const date = (u: string) => new URLSearchParams(u.split('?')[1]).get('date');
    const sent = async (call: () => unknown) => { f.__u().length = 0; await call(); return f.__u().filter((u: string) => !u.startsWith('GET')); };
    for (const call of [() => f.busSaveOwnCar(), () => f.busRemoveOwnCarConfirmed(), () => f.busToggleDropped('s1', true),
      () => f.busSaveDroppedTime('s1'), () => f.busOptimiseMyCar(null), () => f.busSaveMyCarStops(), () => f.busMoveStop(0, 1)]) {
      const w = await sent(call);
      expect(w).toHaveLength(1);
      expect(date(w[0])).toBe('2026-10-12');
    }
    f.__u().length = 0; await f.busRefresh();
    const myCar = f.__u().find((u: string) => u.startsWith('GET /bus/my-car?'));
    expect(date(myCar)).toBe('2026-10-12');
    expect(date(f.__u().find((u: string) => u.startsWith('GET /bus/run?')))).toBeNull(); // the run view is tonight's
    const rm = await sent(() => f.busRemoveOwnCarFor('rv9'));
    expect(rm[0]).toContain('owner=L9');
    expect(date(rm[0])).toBeNull(); // Car setup: tonight
  });
});

// R19-L3 (lane A server: GET /bus/run/version follows ?date=, never creates a run).
describe('R19-L3 poll follows the trip date', () => {
  const poll = (tab: string, tripDate: string | null, versions: Record<string, number>) => loadFns(['_busPollTick', '_busTripQs', '_busTripDate'], `
    const S = { page: 'bus' }; const document = { hidden: false, getElementById: () => null };
    const BUS = { tab: '${tab}', tripDate: ${tripDate ? `'${tripDate}'` : 'null'}, version: 7, view: { run: { serviceDate: '2026-10-16' } } };
    const __urls = []; let __r = 0; const __vv = ${JSON.stringify(versions)};
    async function _busGet(p, extra) { __urls.push(p + (extra ? '?' + extra : '')); return { version: __vv[extra || 'tonight'] }; }
    function _busEditing() { return false; } function busRefresh() { __r++; } function _busToday() { return '2026-10-14'; }
    function __s() { return { urls: __urls, r: __r }; } function __v() { return __vv; }`, ['_busPollTick', '__s', '__v']);
  it('tonight (or another tab) polls the run version with no date, as before', async () => {
    const f = poll('roster', '2026-10-12', { tonight: 8 });
    await f._busPollTick();
    expect(f.__s()).toEqual({ urls: ['/bus/run/version'], r: 1 });
    const t = poll('mycar', '2026-10-16', { tonight: 7 });
    await t._busPollTick();
    expect(t.__s()).toEqual({ urls: ['/bus/run/version'], r: 0 });
  });
  it('a trip on another day polls that date and refreshes only when its own version moves', async () => {
    const f = poll('mycar', null, { 'date=2026-10-14': 3 }); // today (Wed) is not the bus night
    await f._busPollTick(); await f._busPollTick();
    expect(f.__s().urls).toEqual(['/bus/run/version?date=2026-10-14', '/bus/run/version?date=2026-10-14']);
    expect(f.__s().r).toBe(0); // first tick learns the version; tonight's BUS.version (7) is never compared
    f.__v()['date=2026-10-14'] = 4; // someone else edits the trip
    await f._busPollTick(); await f._busPollTick();
    expect(f.__s().r).toBe(1);
  });
});

describe('BUS-1 Log a trip sheet (address optional, 4 taps)', () => {
  const pickPrelude = (addresses: string) => `const BUS = { ocHits: [{ kind: 'student', id: 's1', name: 'Jess Tranfake', addresses: ${addresses} }],
    ocDraft: { car: null, riderIds: [], newRiders: [] }, ocSearch: 'je' };
    let __sheet = 0; function busOwnCarSheet() { __sheet++; } function _busOcSyncDraft() {} function modal() { throw new Error('no modal'); }
    function _busAddrLabel(a) { return a.label; } function __s() { return { d: BUS.ocDraft, sheet: __sheet, q: BUS.ocSearch }; }`;
  it('busOcPick adds the hit straight to the draft with its latest saved address, no picker modal', () => {
    const { busOcPick, __s } = loadFns(['busOcPick'], pickPrelude("[{ id: 'a1', label: 'Home', address: '1 A St, Carina' }]"), ['busOcPick', '__s']);
    busOcPick(0);
    expect(__s().d.newRiders[0]).toMatchObject({ studentId: 's1', addressId: 'a1', addrLabel: 'Home' });
    expect(__s().sheet).toBe(1);
    expect(__s().q).toBe('');
  });
  it('a hit with no saved address is added with no address', () => {
    const { busOcPick, __s } = loadFns(['busOcPick'], pickPrelude('[]'), ['busOcPick', '__s']);
    busOcPick(0);
    const r = __s().d.newRiders[0];
    expect(r).toMatchObject({ studentId: 's1', addrLabel: 'No address' });
    expect(r.addressId).toBeUndefined();
    expect(r.newAddress).toBeUndefined();
  });
  const readPrelude = (pick: string, text: string, placeId: string | null) => `
    let __t = null; function toast(m) { __t = m; }
    const document = { querySelector: () => (${JSON.stringify(pick)} ? { value: ${JSON.stringify(pick)} } : null),
      getElementById: () => ({ value: 'Mum' }) };
    function _busAcValue() { return { address: ${JSON.stringify(text)}, placeId: ${JSON.stringify(placeId)} }; }
    function __t_() { return __t; }`;
  it('_busReadAddress(true): empty New address = no address; typed-but-unpicked still refused', () => {
    let f = loadFns(['_busReadAddress'], readPrelude('new', '', null), ['_busReadAddress', '__t_']);
    expect(f._busReadAddress(true)).toEqual({});
    expect(f._busReadAddress()).toBeNull(); // required path unchanged
    f = loadFns(['_busReadAddress'], readPrelude('new', '1 A St', null), ['_busReadAddress', '__t_']);
    expect(f._busReadAddress(true)).toBeNull();
    expect(f.__t_()).toBe('Pick the address from the suggestions list');
    f = loadFns(['_busReadAddress'], readPrelude('a1', '', null), ['_busReadAddress', '__t_']);
    expect(f._busReadAddress(true)).toEqual({ addressId: 'a1' });
  });
  const sheetPrelude = (tripDate: string, myCar: string) => `
    const BUS = { tripDate: '${tripDate}', ocDraft: null, myCar: ${myCar},
      view: { run: { serviceDate: '2026-10-16' }, leaders: [{ id: 'L1', name: 'Tom Dummyton' }],
        riders: [{ id: 'fr1', name: 'Friday Rider', address: '2 B St, Carina', runVehicleId: null }] } };
    let __html = ''; function modal(h) { __html = h; }
    function esc(s) { return String(s == null ? '' : s); } function fmtDay(d) { return 'DAY ' + d; } function icS() { return ''; }
    function getMyLeaderId() { return 'L1'; } function _busOcHitsHtml() { return ''; } function _busAcField() { return ''; }
    function _busToday() { return '2026-10-14'; }
    function __h() { return __html; } function __d() { return BUS.ocDraft; }`;
  const sheet = (tripDate: string, myCar = 'null') =>
    loadFns(['busOwnCarSheet', '_busEndsAtField', '_busSuburb', '_busTripDate'], sheetPrelude(tripDate, myCar), ['busOwnCarSheet', '__h', '__d']);
  it('busOwnCarSheet hides "students waiting" when the trip date is not tonight', () => {
    const f = sheet('2026-10-14');
    f.busOwnCarSheet();
    expect(f.__h()).toContain('Log a trip · DAY 2026-10-14');
    expect(f.__h()).not.toContain('Friday Rider');
    expect(f.__h()).not.toContain('still waiting');
    const t = sheet('2026-10-16');
    t.busOwnCarSheet();
    expect(t.__h()).toContain('Friday Rider');
    expect(t.__h()).toContain('still waiting');
  });
  it('R19-U14 #17: a picked rider shows the address on a grey line under the name, with no dead checkbox', () => {
    const f = sheet('2026-10-14');
    f.busOwnCarSheet();
    f.__d().newRiders.push({ studentId: 's1', name: 'Liam Anderson', addrLabel: 'No address' });
    f.busOwnCarSheet(true);
    const h = f.__h();
    expect(h).toMatch(/<span class="route-name">Liam Anderson<\/span><span class="route-sub">No address<\/span>/);
    expect(h).not.toContain('disabled>');
    const t = sheet('2026-10-16'); t.busOwnCarSheet();
    expect(t.__h()).toMatch(/<span class="route-name">Friday Rider<\/span><span class="route-sub">Carina<\/span>/);
  });
  it('on another day, the riders already in this trip stay listed (ticked) so a car-details save keeps them', () => {
    const f = sheet('2026-10-14', "{ vehicle: { id: 'rv' }, stops: [{ id: 'w1', name: 'Wed Rider', address: '' }] }");
    f.busOwnCarSheet(false);
    expect(f.__h()).toMatch(/id="oc-riders"[\s\S]*value="w1" checked/);
    expect(f.__h()).not.toContain('Friday Rider');
  });
  it('a new trip defaults to Ends at last drop, 5 seats and a "<first name>s car" name; a remembered car is used', () => {
    const f = sheet('2026-10-14');
    f.busOwnCarSheet();
    expect(f.__h()).toContain('<option value="last_drop" selected');
    expect(f.__h()).toContain('value="5"');
    expect(f.__h()).toContain(`value="Tom's car"`);
    const r = sheet('2026-10-14', "{ vehicle: null, stops: [], ownCarDraft: { car: { name: 'Red Mazda', seats: 4, plate: null, endsAt: 'church', endsAddress: null }, riderIds: [] } }");
    r.busOwnCarSheet();
    expect(r.__h()).toContain('value="Red Mazda"');
    expect(r.__h()).toContain('<option value="church" selected');
  });
  it('new-rider rows get an Address button; busSaveOwnCar no longer forces an end address and strips UI fields', () => {
    const html = loadIndexHtml();
    expect(extractFn(html, 'busOwnCarSheet')).toContain('busOcAddr(${i})');
    const save = extractFn(html, 'busSaveOwnCar');
    expect(save).not.toContain('Pick the address');
    expect(extractFn(html, 'busOcSaveNewPerson')).toContain('_busReadAddress(true)');
  });
  it('busSaveOwnCar posts new riders without the UI-only fields (name, addrLabel, addresses)', async () => {
    const f = loadFns(['busSaveOwnCar'], `let __body = null;
      const BUS = { ocDraft: { newRiders: [{ studentId: 's1', addressId: 'a1', name: 'Jess', addrLabel: 'Home', addresses: [{ id: 'a1' }] }] } };
      const __vals = { 'oc-ends': 'last_drop', 'oc-seats': '5', 'oc-name': "Tom's car", 'oc-plate': '' };
      const document = { getElementById: (id) => ({ value: __vals[id] }), querySelectorAll: () => [] };
      async function _busSend(m, p, b) { __body = b; return { skipped: [] }; } function _busTripQs() { return ''; }
      function _busAcValue() { return { address: '', placeId: null }; } function _busSkippedMsg() { return ''; }
      function closeModal() {} function toast() {} function __b() { return __body; }`, ['busSaveOwnCar', '__b']);
    await f.busSaveOwnCar();
    expect(f.__b().newRiders).toEqual([{ studentId: 's1', addressId: 'a1' }]);
  });
  it('R19-S4: the trip sheet has no Plate field; a remembered plate still saves', async () => {
    const f = sheet('2026-10-14', "{ vehicle: null, stops: [], ownCarDraft: { car: { name: 'Red Mazda', seats: 4, plate: 'ABC123', endsAt: 'church', endsAddress: null }, riderIds: [] } }");
    f.busOwnCarSheet();
    expect(f.__h()).not.toContain('oc-plate');
    expect(f.__h()).not.toContain('Plate');
    const s = loadFns(['busSaveOwnCar'], `let __body = null;
      const BUS = { ocDraft: { car: { plate: 'ABC123' }, newRiders: [] } };
      const __vals = { 'oc-ends': 'last_drop', 'oc-seats': '4', 'oc-name': 'Red Mazda' };
      const document = { getElementById: (id) => (id in __vals ? { value: __vals[id] } : null), querySelectorAll: () => [] };
      async function _busSend(m, p, b) { __body = b; return { skipped: [] }; } function _busTripQs() { return ''; }
      function _busAcValue() { return { address: '', placeId: null }; } function _busSkippedMsg() { return ''; }
      function closeModal() {} function toast() {} function __b() { return __body; }`, ['busSaveOwnCar', '__b']);
    await s.busSaveOwnCar();
    expect(s.__b().car).toMatchObject({ name: 'Red Mazda', seats: 4, plate: 'ABC123' });
  });
  it('busOcConfirmPick(j) replaces row j address', () => {
    const prelude = `const BUS = { ocDraft: { newRiders: [{ studentId: 's1', name: 'J', addresses: [{ id: 'a1', label: 'Home' }, { id: 'a2', label: 'Dad' }], addressId: 'a1', addrLabel: 'Home' }] } };
      let __r = null; function _busReadAddress() { return __r; } function _busAddrLabel(a) { return a.label; } function busOwnCarSheet() {}
      function __set(v) { __r = v; } function __d() { return BUS.ocDraft; }`;
    const f = loadFns(['busOcConfirmPick'], prelude, ['busOcConfirmPick', '__set', '__d']);
    f.__set({ addressId: 'a2' }); f.busOcConfirmPick(0);
    expect(f.__d().newRiders[0]).toMatchObject({ addressId: 'a2', addrLabel: 'Dad' });
    f.__set({ newAddress: { label: '', address: '9 C St', placeId: 'p' } }); f.busOcConfirmPick(0);
    expect(f.__d().newRiders[0].addressId).toBeUndefined();
    expect(f.__d().newRiders[0]).toMatchObject({ newAddress: { address: '9 C St' }, addrLabel: '9 C St' });
  });
  // A saved trip on the Trip logging tab (R19-U11 / U14 harness).
  const tripView = (rv: string, stops = "[{ id: 's1', name: 'Jess Tranfake', address: '', grade: 9 }]", extra = '') => loadFns(['_busMyCarHtml', '_busTripDate', '_busLocalNow', '_busSuburb'], `
    const BUS = { tripDate: '2026-10-14', view: { leaders: [{ id: 'L1', name: 'Amy' }], driving: { carName: 'Car', students: 1 } },
      myCar: { churchAddress: '', vehicle: ${rv}, stops: ${stops} } };
    const S = { user: { role: 'quad', quad: 'b79' } };
    function getMyLeaderId() { return 'L1'; } function esc(s) { return String(s == null ? '' : s); } function icS() { return ''; }
    function _busToday() { return '2026-10-14'; } function dncChip() { return ''; } function _busWhere() { return ''; }
    function _busChipRow() { return ''; } function _busConsentChip() { return ''; } function _busConsentHintHtml() { return ''; } function _busConsentStatusHtml() { return ''; } function _busPinChip() { return ''; } function _busPinnedIcon() { return ''; } function _lkSwitchGuard() {} function _busCarLogHtml() { return ''; } ${extra}`)._busMyCarHtml();
  it('R19-U11: the trip card carries a meta line (seats, where it ends)', () => {
    const own = "{ id: 'rv', name: \"Amy's car\", seats: 5, plate: null, ownerLeaderId: 'L1', leaderIds: ['L1'], leaderNames: ['Amy'], endsAt: 'last_drop', endsAddress: null }";
    expect(tripView(own)).toContain('5 seats · Ends at last drop');
    expect(tripView(own.replace("'last_drop'", "'church'"))).toContain('5 seats · Ends at church');
    expect(tripView(own.replace("'last_drop', endsAddress: null", "'address', endsAddress: '3 Oak St, Carina QLD 4152'"))).toContain('5 seats · Ends at Carina');
    expect(tripView(own.replace("leaderIds: ['L1'], leaderNames: ['Amy']", "leaderIds: ['L1', 'L2'], leaderNames: ['Amy', 'Bo']"))).toContain('5 seats · Ends at last drop · with Bo');
  });
  it('R19-U14 flow S9: "Edit trip" on an own car ("Edit stops" on a fleet car); "Stop order" only over 2+ riders', () => {
    const own = "{ id: 'rv', name: 'Car', seats: 5, plate: null, ownerLeaderId: 'L1', leaderIds: ['L1'], leaderNames: ['Amy'], endsAt: 'church', endsAddress: null }";
    const one = tripView(own);
    expect(one).toContain('Edit trip');
    expect(one).not.toContain('Edit my car');
    expect(one).not.toContain('Stop order');
    const two = tripView(own.replace("ownerLeaderId: 'L1'", 'ownerLeaderId: null'), "[{ id: 's1', name: 'A', address: '' }, { id: 's2', name: 'B', address: '' }]");
    expect(two).toContain('Stop order');
    expect(two).toContain('Edit stops');
  });
});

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
  const view = (over: any = {}) => ({ run: { readOnly: false, lockBy: null, lockUntil: null }, leaders: [], availablePoolLeaderIds: [],
    fleet: [{ id: 'v1', name: 'Charter', kind: 'bus', seats: 3, endsAt: 'address', endsAddress: '9 Hall St, Carina QLD', prefGrades: [] }],
    riders: [{ id: 'r1', runVehicleId: 'rv1' }, { id: 'r2', runVehicleId: 'rv1' }, { id: 'r3', runVehicleId: 'rv1' }],
    vehicles: [{ id: 'rv1', vehicleId: 'v1', name: 'Charter', kind: 'bus', running: true, seats: 3, capacity: 2, leaderIds: ['L1'], leaderNames: ['Tom'],
      eligibility: { female: false, male: true, unknown: false }, endsAt: 'address', endsAddress: '9 Hall St, Carina QLD', colourIndex: 0, ...over }] });
  const cars = (v: any, me = '') => loadFns(['_busCarsHtml', '_busBusChips', '_busLockedBy', '_busSuburb'], `
      const BUS = { generating: false, me: '${me}', view: ${JSON.stringify(v)} };
      function esc(s) { return String(s); }
      function icS(k) { return ''; }
      function getMyLeaderId() { return BUS.me || null; }`, ['_busCarsHtml'])._busCarsHtml();
  it('bus card: Bus chip, Over by N, Drop-off label, no gender chip; leaders unchanged', () => {
    const h = cars(view());
    expect(h).toContain('>Bus</span>');
    expect(h).toContain('Over by 1');
    expect(h).toContain('Drop-off: <b');
    expect(h).toContain('Carina');
    expect(h).not.toContain('Boys');
    expect(h).toContain('Needs 1 more leader');
    expect(h).toContain('>Tom<');
  });
  it('no Over chip at or under capacity; a car keeps its gender chip and Ends at label', () => {
    expect(cars(view({ capacity: 3 }))).not.toContain('Over by');
    const car = cars(view({ kind: 'car' }));
    expect(car).toContain('Boys'); expect(car).toContain('Ends at:'); expect(car).not.toContain('>Bus</span>');
  });
  it('a bus that is off tonight is still badged', () => {
    expect(cars(view({ running: false }))).toContain('>Bus</span>');
  });
  it('review E3: bus overflow is not "short", the noun says "1 bus"; E5: no empty Drop-off label; E13: driving link', () => {
    const h = cars(view());
    expect(h).toContain('<b>3</b> seats for youth in 1 bus ·');
    expect(h).not.toContain('short');
    expect(cars(view({ endsAddress: null }))).not.toContain('Drop-off:');
    expect(h).not.toContain("You're driving");
    expect(cars({ ...view(), run: { serviceDate: '2026-10-23' } }, 'L1')).toContain("You're driving Charter tonight — open");
  });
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
describe('BUS-2 picker', () => {
  const pre = `const BUS = { ac: {}, view: { vehicles: [{ id: 'rv9', vehicleId: 'v9', kind: 'bus', running: true, endsAddress: '9 Hall St, Carina QLD' }] } }; const window = {};`;
  const fns = ['_busAddressPicker', '_busAddrLabel', '_busSuburb', 'esc', '_busAcField', '_busUuid'];
  it('offers the running bus; pre-selects it when it was their last choice', () => {
    const { _busAddressPicker } = loadFns(fns, pre);
    const h = _busAddressPicker([{ id: 'a1', vehicleId: 'v9', label: 'Bus drop off' }, { id: 'a2', vehicleId: null, label: 'Home', suburb: 'Carina' }]);
    expect(h).toMatch(/value="bus:rv9" checked/);
    expect(h).toContain('Bus drop off · 9 Hall St'); // review E8: one "Label · street · suburb" format
    expect(h).not.toContain('value="a1"'); // the bus row is not listed twice
    expect(h).not.toMatch(/value="a2" checked/);
  });
  it('offers the bus unticked when their last choice was a home address', () => {
    const { _busAddressPicker } = loadFns(fns, pre);
    const h = _busAddressPicker([{ id: 'a2', vehicleId: null, label: 'Home' }]);
    expect(h).toContain('value="bus:rv9"'); expect(h).not.toMatch(/value="bus:rv9" checked/); expect(h).toMatch(/value="a2" checked/);
  });
  it('bus not running tonight → no bus option; falls back to the first home address', () => {
    const { _busAddressPicker } = loadFns(fns, pre.replace('running: true', 'running: false'));
    const h = _busAddressPicker([{ id: 'a1', vehicleId: 'v9' }, { id: 'a2', vehicleId: null, label: 'Home' }]);
    expect(h).not.toContain('bus:rv9'); expect(h).toMatch(/value="a2" checked/);
  });
  it('own-car picker never offers the bus', () => {
    const { _busAddressPicker } = loadFns(fns, pre);
    expect(_busAddressPicker([], null, true)).not.toContain('bus:');
  });
  it('_busReadAddress returns busRunVehicleId for the bus option', () => {
    const { _busReadAddress } = loadFns(['_busReadAddress'], `const document = { querySelector: () => ({ value: 'bus:rv9' }) };`);
    expect(_busReadAddress()).toEqual({ busRunVehicleId: 'rv9' });
  });
  it('_busWhere labels bus riders', () => {
    const { _busWhere } = loadFns(['_busWhere', '_busSuburb'], pre);
    expect(_busWhere({ runVehicleId: 'rv9', address: '9 Hall St, Carina QLD' })).toBe('Bus drop off');
    expect(_busWhere({ runVehicleId: null, address: '24 Wynnum Rd, Carina QLD 4152, Australia' })).toBe('Carina');
  });
  it('own-car pickers pass noBus; rider rows use _busWhere', () => {
    const html = loadIndexHtml();
    // rel19: BUS-1's one-tap busOcPick skips bus rows; its Address button (busOcAddr) passes noBus.
    expect(extractFn(html, 'busOcPick')).toContain('.filter((x) => !x.vehicleId)[0]');
    expect(html).toContain('${_busAddressPicker(n.addresses || [], null, true)}');
    expect(html).toContain('${_busAddressPicker([], null, true)}');
    expect(html.match(/esc\(_busWhere\((r|s)\)\)/g)).toHaveLength(1);
    expect(html).toContain("_busWhere(s)].filter(Boolean).join(' · ')");
  });
});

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
  it('My car hides Optimise route on a bus', () => {
    const html = loadIndexHtml();
    expect(html).toContain("rv.kind !== 'bus' && mc.stops.filter((s) => !s.droppedAt).length > 1");
  });
});

// rel19 C1: the Bus header names the day you're looking at — the trip's day on Trip logging.
describe('rel19 header date', () => {
  const head = (tab: string, tripDate: string | null) => loadFns(['_busHeadDate', '_busTripDate', '_busToday', '_busLocalNow'],
    `const BUS = { tab: '${tab}', tripDate: ${tripDate ? `'${tripDate}'` : 'null'} };`)._busHeadDate({ run: { serviceDate: '2026-10-23' } });
  it('Trip logging on a Wed trip shows the Wed', () => { expect(head('mycar', '2026-10-14')).toBe('2026-10-14'); });
  it('other tabs show the bus night', () => { expect(head('routes', '2026-10-14')).toBe('2026-10-23'); });
});

describe('review B: skipped riders are named back', () => {
  it('_busSkippedMsg groups by car; empty → ""', () => {
    const { _busSkippedMsg } = loadFns(['_busSkippedMsg']);
    expect(_busSkippedMsg([])).toBe('');
    expect(_busSkippedMsg([{ name: 'Liam', car: 'Van' }, { name: 'Ben', car: 'Van' }, { name: 'Amy', car: 'Charter' }]))
      .toBe('Saved. Liam, Ben: already in Van; Amy: already in Charter — move them in Assign');
  });
});

describe('review E10: over-full bus toast', () => {
  const load = (riders: number) => loadFns(['_busOverMsg'], `const BUS = { view: { vehicles: [{ id: 'rv9', name: 'Charter', capacity: 2 }],
    riders: Array.from({ length: ${riders} }, () => ({ runVehicleId: 'rv9' })) } };`)._busOverMsg;
  it('names the bus and the overflow; nothing at or under capacity or off the bus', () => {
    expect(load(4)({ busRunVehicleId: 'rv9' })).toBe('. Charter is over by 2');
    expect(load(2)({ busRunVehicleId: 'rv9' })).toBe('');
    expect(load(4)({ addressId: 'a1' })).toBe('');
  });
});

describe('review E11: turning a bus off names riders with no home address', () => {
  it('lists them in the confirm', () => {
    const f = loadFns(['busToggleVeh', '_busRidersOnCar'], `let __m = ''; function modal(h) { __m = h; } function esc(s) { return String(s); } function busRunVeh() {}
      const __get = () => __m;
      const BUS = { view: { vehicles: [{ id: 'rv9', name: 'Charter', kind: 'bus' }], riders: [
        { runVehicleId: 'rv9', name: 'Amelia', noHome: true }, { runVehicleId: 'rv9', name: 'Sophia' }, { runVehicleId: 'rv9', name: 'Isabella', noHome: true }] } };`,
      ['busToggleVeh', '__get']);
    f.busToggleVeh({ checked: false }, 'rv9', false);
    expect(f.__get()).toContain('Its 3 students go back to Needs a car at their home address. Amelia, Isabella have no home address yet.');
  });
});

// Review leftover: behaviour pin for the Past export "Type" column (the old test only matched source text).
describe('busExportHist Type column', () => {
  it('labels a trip night and its rides "Trip", a bus night "Bus night"', async () => {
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
    expect(sheets.Nights.slice(1).map((r: unknown[]) => [r[0], r[1]])).toEqual([['Trip', '2026-10-14'], ['Bus night', '2026-10-16']]);
    expect(sheets.Rides.slice(1).map((r: unknown[]) => [r[0], r[2]])).toEqual([['Trip', 'Jess Tranfake'], ['Bus night', 'Sam Leefake']]);
  });
});

// L7 T9 (VA-B1): Routes with no church, or nobody placed, makes no failed request and says why.

// L7 T10 (G2-1/2/3/11/12, review S2, Review Focus 1/3): My car's Car log card and Dropped elsewhere.
describe('L7 T10 car log card', () => {
  const CL = ['_busCarLogHtml', '_busLogDraftOf', 'busLogDraft', '_busWarnText', '_busShortName', 'esc', '_busFmtTime'];
  const mcOf = (over = '') => `{ vehicle: { id: 'rv1' }, stops: [{ id: 's1', name: 'Sample Dummyton' }, { id: 's2', name: '<img src=x onerror=alert(1)>' }],
    log: null, warnings: [], ${over} }`;
  const card = (mc: string, draft = 'null', me = 'L1') => loadFns(CL, `
    const BUS = { myCar: ${mc}, logDraft: ${draft} };
    function getMyLeaderId() { return '${me}'; } function icS() { return '[!]'; } function _busToday() { return '2026-12-11'; }
    function __b() { return BUS; }`, ['_busCarLogHtml', '__b']);
  it('no log: the before-you-drive line, Notes field and Save car log', () => {
    const f = card(mcOf()); const h = f._busCarLogHtml(f.__b().myCar);
    expect(h).toContain('Car log');
    expect(h).toContain('Save the car log before you drive off.');
    expect(h).toContain('<div class="card-sub" style="margin-bottom:var(--s3)">Who else was in the car, and anything to record.</div>'); // step 7 re-run: a gap above Save
    expect(h).toContain('maxlength="500"');
    expect(h).toContain('busSaveCarLog(this)');
    expect(h).not.toContain('al-warn');
  });
  it('saved: "Saved {time} by {savedBy}" (not loggedBy); stale adds the save-again alert', () => {
    const log = "log: { loggedAt: '2026-12-11T09:00:00Z', loggedBy: 'First Codeman', savedAt: '2026-12-11T09:30:00Z', savedBy: 'Last Codeman', note: 'n', stale: false },";
    const f = card(mcOf(log)); const mc = f.__b().myCar; const h = f._busCarLogHtml(mc);
    expect(h).toContain('Saved ' + new Date('2026-12-11T09:30:00Z').toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + ' by Last Codeman');
    expect(h).not.toContain('First Codeman');
    expect(h).not.toContain('Riders changed');
    mc.log.stale = true;
    expect(f._busCarLogHtml(mc)).toContain('Riders changed since the car log was saved. Save it again.');
  });
  it('one al-warn per warning with the design 4.3 texts; consent names the rider (escaped) with the year', () => {
    const w = "warnings: [{ kind: 'alone', riderId: null, note: null }, { kind: 'female', riderId: null, note: null }, { kind: 'consent', riderId: 's2', note: null }],";
    const f = card(mcOf(w)); const h = f._busCarLogHtml(f.__b().myCar);
    expect(h.match(/class="alert al-warn"/g)).toHaveLength(3);
    expect(h).toContain('1 leader alone with 1 student');
    expect(h).toContain('Girl needs a female leader');
    expect(h).toContain('No bus consent 2026: &lt;img O'); // short name: first name + last initial, escaped
    expect(h).not.toContain('<img');
    expect(h.match(/Log info/g)).toHaveLength(3);
    expect(h).not.toContain('maxlength="300"');
  });
  it('a saved warning note opens its field; notes are escaped', () => {
    const over = "log: { loggedAt: 'x', loggedBy: 'a', savedAt: '2026-12-11T09:30:00Z', savedBy: 'a', note: '<img onerror=1>', stale: false }, warnings: [{ kind: 'alone', riderId: null, note: '<b>x' }],";
    const f = card(mcOf(over)); const h = f._busCarLogHtml(f.__b().myCar);
    expect(h).toContain('maxlength="300"');
    expect(h).toContain('&lt;b&gt;x</textarea>');
    expect(h).toContain('&lt;img onerror=1&gt;</textarea>');
    expect(h).not.toContain('Log info');
  });
  it('the draft wins over mc.log; busLogDraft tags the draft with the "I am" and seeds it from the saved log', () => {
    const over = "log: { loggedAt: 'x', loggedBy: 'a', savedAt: '2026-12-11T09:30:00Z', savedBy: 'a', note: 'saved note', stale: false }, warnings: [{ kind: 'consent', riderId: 's1', note: 'rang mum' }],";
    const f = loadFns(CL, `const BUS = { myCar: ${mcOf(over)}, logDraft: null };
      function getMyLeaderId() { return 'L1'; } function icS() { return ''; } function _busToday() { return '2026-12-11'; } function __b() { return BUS; }`, ['_busCarLogHtml', 'busLogDraft', '__b']);
    f.busLogDraft(null, 'typed');
    expect(f.__b().logDraft).toEqual({ as: 'L1', note: 'typed', warn: { 'consent:s1': 'rang mum' }, base: '2026-12-11T09:30:00Z' });
    f.busLogDraft('alone:', '');
    const h = f._busCarLogHtml(f.__b().myCar);
    expect(h).toContain('>typed</textarea>');
    expect(h).not.toContain('saved note');
    expect(h).toContain('rang mum');
  });
  it('review S2: a draft typed under another "I am" is not shown and is dropped', () => {
    const over = "log: { loggedAt: 'x', loggedBy: 'a', savedAt: '2026-12-11T09:30:00Z', savedBy: 'a', note: 'saved note', stale: false },";
    const f = card(mcOf(over), "{ as: 'L1', note: 'old driver draft', warn: {} }", 'L2');
    const h = f._busCarLogHtml(f.__b().myCar);
    expect(h).toContain('saved note');
    expect(h).not.toContain('old driver draft');
    expect(f.__b().logDraft).toBeNull();
  });
});

describe('L7 T10 busSaveCarLog (DS-Q20, F-25, Review Focus 3)', () => {
  const mk = (fail: boolean) => loadFns(['busSaveCarLog', '_busLogDraftOf', '_busTripQs', '_busTripDate'], `
    const BUS = { tripDate: '2026-12-08', myCar: { vehicle: { id: 'rv1' }, stops: [], log: null, warnings: [{ kind: 'alone', riderId: null, note: null }, { kind: 'consent', riderId: 's1', note: 'saved' }] },
      logDraft: { as: 'L1', note: 'hello', warn: { 'alone:': 'rang' } } };
    let __sent = [], __busy = 0, __work = null, __toast = 0, __rendered = 0;
    function getMyLeaderId() { return 'L1'; } function _busToday() { return '2026-12-11'; }
    function busy(btn, work) { __busy++; __work = Promise.resolve().then(work); return __work; }
    async function _busSend(m, p, b, q) { __sent.push([m, p, b, q]); if (${fail}) throw new Error('net'); return { saved: true }; }
    function toast() { __toast++; } function renderBus() { __rendered++; }
    function __s() { return { BUS, sent: __sent, busy: __busy, work: __work, toast: __toast, rendered: __rendered }; }`, ['busSaveCarLog', '__s']);
  it('posts the draft through busy with the trip date; success stores the reply, clears the draft, repaints, no toast', async () => {
    const f = mk(false);
    await f.busSaveCarLog({});
    const s = f.__s();
    expect(s.busy).toBe(1);
    expect(s.sent).toEqual([['POST', '/bus/my-car/log', { note: 'hello', warnings: [{ kind: 'alone', riderId: null, note: 'rang' }, { kind: 'consent', riderId: 's1', note: '' }] }, 'date=2026-12-08']]);
    expect(s.BUS.myCar).toEqual({ saved: true });
    expect(s.BUS.logDraft).toBeNull();
    expect(s.rendered).toBe(1);
    expect(s.toast).toBe(0);
  });
  it('a failed send rejects with "Car log not saved. Try again." and keeps the draft; no toast, no repaint', async () => {
    const f = mk(true);
    await f.busSaveCarLog({});
    const s = f.__s();
    await expect(s.work).rejects.toThrow('Car log not saved. Try again.');
    expect(s.BUS.logDraft).toEqual({ as: 'L1', note: 'hello', warn: { 'alone:': 'rang' } });
    expect([s.toast, s.rendered]).toEqual([0, 0]);
  });
});

describe('L7 T10 My car vehicle branch, Car setup, Dropped elsewhere', () => {
  const page = (rv: string, stops = "[{ id: 's1', name: 'Sample Dummyton', address: '', grade: 9, droppedElsewhere: null }]") => loadFns(['_busMyCarHtml', '_busTripDate', '_busLocalNow', '_busSuburb'], `
    const BUS = { tripDate: '2026-10-14', view: { leaders: [{ id: 'L1', name: 'Amy' }], driving: { carName: 'Car', students: 1 } },
      myCar: { churchAddress: '', vehicle: ${rv}, stops: ${stops}, log: null, warnings: [] } };
    const S = { user: { role: 'quad', quad: 'b79' } };
    function getMyLeaderId() { return 'L1'; } function esc(s) { return String(s == null ? '' : s).replace(/</g, '&lt;'); } function icS() { return ''; }
    function _busToday() { return '2026-10-14'; } function dncChip() { return ''; } function _busWhere() { return ''; }
    function _busChipRow() { return ''; } function _busPinChip() { return ''; } function _busPinnedIcon() { return ''; } function _lkSwitchGuard() {}
    function _busCarLogHtml() { return '<!--CARLOG-->'; }`)._busMyCarHtml();
  const own = (over = '') => `{ id: 'rv', name: 'Car', seats: 5, plate: null, ownerLeaderId: 'L1', leaderIds: ['L1'], leaderNames: ['Amy'], endsAt: 'church', endsAddress: null, needsFemaleLeader: true, loggedAt: null ${over} }`;
  it('the Car log card sits before "Remove this trip"; no female-leader chip on My car', () => {
    const h = page(own());
    expect(h).toContain('<!--CARLOG-->');
    expect(h.indexOf('<!--CARLOG-->')).toBeLessThan(h.indexOf('Remove this trip'));
    expect(h).not.toContain('No female leader');
  });
  it('a logged car has no "Remove this trip"', () => {
    expect(page(own(", loggedAt: '2026-10-14T09:00:00Z'"))).not.toContain('Remove this trip');
  });
  it('each stop has "Dropped elsewhere" and shows the saved note (escaped)', () => {
    const h = page(own(), "[{ id: 's1', name: 'A', address: '', droppedElsewhere: null }, { id: 's2', name: 'B', address: '', droppedElsewhere: 'Nan <b>' }]");
    expect(h).toContain(`busElsewhereSheet('s1')`);
    expect(h).toContain(`busElsewhereSheet('s2')`);
    expect(h).toContain('Dropped elsewhere: Nan &lt;b>');
    expect(h.match(/Dropped elsewhere:/g)).toHaveLength(1);
  });
  it('Car setup: a logged own car has no remove button', () => {
    const v = (loggedAt: string | null) => ({ run: { readOnly: false, lockBy: null, lockUntil: null }, leaders: [], availablePoolLeaderIds: [], fleet: [], riders: [], canCoordinate: true,
      vehicles: [{ id: 'rv9', vehicleId: null, ownerLeaderId: 'L2', name: 'Own', kind: 'car', running: true, seats: 4, capacity: 3, leaderIds: ['L2'], leaderNames: ['Bo'], loggedAt }] });
    const cars = (x: any) => loadFns(['_busCarsHtml', '_busBusChips', '_busLockedBy', '_busSuburb'], `
      const BUS = { generating: false, view: ${JSON.stringify(x)} }; function esc(s) { return String(s); } function icS() { return ''; } function getMyLeaderId() { return null; }`, ['_busCarsHtml'])._busCarsHtml();
    expect(cars(v(null))).toContain(`busConfirmRemoveOwnCarFor('rv9')`);
    expect(cars(v('2026-10-14T09:00:00Z'))).not.toContain('busConfirmRemoveOwnCarFor');
  });
  it('busElsewhereSheet: titled modal with the hint; busSaveElsewhere posts through busy with the trip date', async () => {
    const f = loadFns(['busElsewhereSheet', 'busSaveElsewhere', '_busTripQs', '_busTripDate'], `
      const BUS = { tripDate: '2026-12-08', myCar: { stops: [{ id: 's1', name: 'Sample <i>', droppedElsewhere: 'Nan' }] } };
      let __m = '', __sent = [], __busy = 0, __closed = 0, __val = '  ';
      function esc(s) { return String(s == null ? '' : s).replace(/</g, '&lt;'); } function _busToday() { return '2026-12-11'; }
      function modal(h) { __m = h; } function closeModal() { __closed++; }
      const document = { getElementById: () => ({ value: __val }) };
      function busy(btn, work) { __busy++; return Promise.resolve().then(work); }
      async function _busSend(m, p, b, q) { __sent.push([m, p, b, q]); return {}; }
      function __s() { return { m: __m, sent: __sent, busy: __busy, closed: __closed }; }`, ['busElsewhereSheet', 'busSaveElsewhere', '__s']);
    f.busElsewhereSheet('s1');
    const m = f.__s().m;
    expect(m).toContain('Dropped elsewhere: Sample &lt;i>');
    expect(m).toContain('Where they were dropped tonight. Their saved address does not change.');
    expect(m).toContain('maxlength="200"');
    expect(m).toContain('>Nan</textarea>');
    await f.busSaveElsewhere('s1', {});
    expect(f.__s().sent).toEqual([['POST', '/bus/riders/s1/elsewhere', { note: null }, 'date=2026-12-08']]);
    expect([f.__s().busy, f.__s().closed]).toEqual([1, 1]);
  });
});

describe('L7 T10 shared phone (Review Focus 1)', () => {
  it('busSetTripDate and _busLogoutReset drop the draft; logout drops my logs and lift', () => {
    const f = loadFns(['busSetTripDate', '_busLogoutReset'], `
      const BUS = {}; function setMyLeaderId() {} function busRefresh() {} function renderBus() {} function _busStopPoll() {}
      const fill = () => Object.assign(BUS, { logDraft: { as: 'L1' }, myLogs: { as: 'L1', logs: [] }, myLogsOpen: true, lift: { day: 'd', ids: new Set(['p']), wait: ['p'] } });
      function __b() { return BUS; }`, ['busSetTripDate', '_busLogoutReset', '__b']);
    const B = f.__b();
    const fill = () => Object.assign(B, { logDraft: { as: 'L1' }, myLogs: { as: 'L1', logs: [] }, myLogsOpen: true, lift: { day: 'd', ids: new Set(['p']), wait: ['p'] } });
    fill(); f.busSetTripDate('2026-12-08');
    expect(B.logDraft).toBeNull();
    fill(); f._busLogoutReset();
    expect([B.logDraft, B.myLogs, B.myLogsOpen, B.lift]).toEqual([null, null, false, { day: null, ids: null, wait: [] }]);
  });
  it('the BUS state starts with the L7 fields', () => {
    const html = loadIndexHtml();
    const bus = html.slice(html.indexOf('const BUS = {'), html.indexOf('tripDate: null }'));
    expect(bus).toContain('logDraft: null, myLogs: null, myLogsOpen: false, lift: { day: null, ids: null, wait: [] }');
  });
});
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
    expect(m).toContain('No bus consent 2026: Sample Dummyton · rang &lt;b&gt;');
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
    expect(h).toContain('2026-12-04 · Van A · 1 rider');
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

// L7 fixer (review-L7-fable, review-L7): SPA side.
describe('L7 fixer: car log save', () => {
  const mk = (err: string) => loadFns(['busSaveCarLog', '_busLogDraftOf', '_busTripQs', '_busTripDate'], `
    const BUS = { tripDate: '2026-12-08', myCar: { stops: [], log: { savedAt: 'T1', savedBy: 'Amy' }, warnings: [] }, logDraft: null };
    let __sent = [], __work = null, __toasts = [], __refreshed = 0;
    function getMyLeaderId() { return 'L1'; } function _busToday() { return '2026-12-11'; }
    function busy(btn, work) { __work = Promise.resolve().then(work); return __work; }
    async function _busSend(m, p, b, q) { __sent.push(b); throw ${err}; }
    async function busRefresh() { __refreshed++; BUS.myCar = { stops: [], log: { savedAt: 'T2', savedBy: 'Ben' }, warnings: [] }; }
    function toastErr(m) { __toasts.push(m); } function renderBus() {}
    function __s() { return { BUS, sent: __sent, work: __work, toasts: __toasts, refreshed: __refreshed }; }`, ['busSaveCarLog', '__s']);
  it('fable #3: sends the savedAt the draft was made from; a 409 shows their save, keeps the draft and rebases it', async () => {
    const f = mk("Object.assign(new Error('Changed by Ben. Check and save again.'), { status: 409 })");
    await f.busSaveCarLog({});
    const s = f.__s();
    expect(s.sent[0].base).toBe('T1');
    await expect(s.work).rejects.toThrow('Changed by Ben. Check and save again.');
    expect([s.refreshed, s.toasts]).toEqual([1, ['Changed by Ben. Check and save again.']]);
    expect(s.BUS.logDraft).toMatchObject({ as: 'L1', base: 'T2' });
  });
  it('review-L7 #3: a refusal (4xx) shows the server reason; a 5xx or no reply says try again', async () => {
    const f = mk("Object.assign(new Error('That bus night is finished'), { status: 400 })");
    await f.busSaveCarLog({});
    await expect(f.__s().work).rejects.toThrow('That bus night is finished');
    const g = mk("Object.assign(new Error('boom'), { status: 502 })");
    await g.busSaveCarLog({});
    await expect(g.__s().work).rejects.toThrow('Car log not saved. Try again.');
    expect(g.__s().refreshed).toBe(0);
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
const S1_CALLERS = ['_busLiftAsk', '_busSearchAdd', 'busSaveNewStudent'];
// Students-tab adds Lane A deletes; until then they post a rider with an address of their own.
const LEGACY_RIDER_POSTS = ['busSavePast', 'busAdd', 'busBulkSave', 'busSaveNewPerson'];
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
  it('only _busAddrConfirm posts a lift or a Board add (the claim in _busLiftAsk and the legacy adds aside)', () => {
    const hits: string[] = [];
    for (const n of fnNames) {
      const body = stripComments(extractFn(html, n));
      if (/API\.post\(\s*'\/bus\/lift/.test(body) && !['_busAddrConfirm', '_busLiftAsk'].includes(n)) hits.push(n);
      if (/(API\.post\(|_busSend\('POST',)\s*'\/bus\/riders[?']/.test(body) && n !== '_busAddrConfirm' && !LEGACY_RIDER_POSTS.includes(n)) hits.push(n);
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
    await f._busAddrConfirm({ personId: 'p1' }, 'Zara', (r: unknown) => done.push(r));
    await f.__s().BUS.addrC.go(btn());
    const s = f.__s();
    expect(s.posts).toEqual([['/bus/lift?now=N', { personId: 'p1', lift: true, addressId: 'a1' }]]);
    expect([s.closed, s.toasts, done]).toEqual([1, ['Zara added · Needs a car'], [{ placed: 'needs', carName: undefined }]]);
  });
  it('a studentId posts the rider add with the new address, never without one', async () => {
    const f = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null }, "{ newAddress: { label: '', address: '2 Test Rd', placeId: 'P2' } }");
    await f._busAddrConfirm({ studentId: 's1' }, 'Zara');
    await f.__s().BUS.addrC.go(btn());
    expect(f.__s().gets[0]).toEqual(['/bus/lift', 'studentId=s1']);
    expect(f.__s().posts).toEqual([['/bus/riders?now=N', { studentId: 's1', newAddress: { label: '', address: '2 Test Rd', placeId: 'P2' } }]]);
  });
  it('a double tap on Confirm sends one POST', async () => {
    const f = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null }); await f._busAddrConfirm({ personId: 'p1' }, 'Zara');
    const b = btn(); const p = f.__s().BUS.addrC.go(b); f.__s().BUS.addrC.go(b); await p;
    expect(f.__s().posts).toHaveLength(1);
  });
  it('a 409 (Generate running) is tried once more after 5 s; a plain failure sends once and keeps the sheet', async () => {
    vi.useFakeTimers();
    try {
      const f = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null }, undefined, "[Object.assign(new Error('busy'), { status: 409 })]");
      await f._busAddrConfirm({ personId: 'p1' }, 'Zara');
      const p = f.__s().BUS.addrC.go(btn());
      await vi.advanceTimersByTimeAsync(4900); expect(f.__s().posts).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(200); await p;
      expect([f.__s().posts.length, f.__s().closed, f.__s().toasts]).toEqual([2, 1, ['Zara added · Needs a car']]);
    } finally { vi.useRealTimers(); }
    const g = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null }, undefined, "[new Error('x')]");
    await g._busAddrConfirm({ personId: 'p1' }, 'Zara');
    await g.__s().BUS.addrC.go(btn());
    expect([g.__s().posts.length, g.__s().closed, g.__s().toasts]).toEqual([1, 0, []]); // busy drew the error line; the sheet stays
  });
  it('a late reply (they moved on): the read opens no sheet; a save does not close the new sheet', async () => {
    const f = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null });
    f.__set(false); await f._busAddrConfirm({ personId: 'p1' }, 'Zara');
    expect(f.__s().sheet).toBeNull();
    const g = mk({ id: 'a1', label: '', address: '1 Sample St', placeId: null }); await g._busAddrConfirm({ personId: 'p1' }, 'Zara');
    g.__set(false); await g.__s().BUS.addrC.go(btn());
    expect([g.__s().closed, g.__s().toasts]).toEqual([0, ['Zara added · Needs a car']]); // the add still happened, and says so
  });
  it('address null (a guest, or no address on file): the place pick opens directly, no radio of an empty address', async () => {
    const f = mk(null); await f._busAddrConfirm({ guestId: 'g1' }, 'Zara');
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
    await f._busAddrConfirm({ personId: 'p1' }, 'Zara');
    expect([f.__s().sheet, f.__s().t]).toEqual([null, ['nope']]);
  });
});

// BB-5: the client chip order matches the server's
describe('_busChipOrder (BB-5)', () => {
  it('returns the same order as chipOrder for a shared fixture', () => {
    const fx = [{ name: 'Sam L', gender: 'male', grade: 9 }, { name: 'Zoe H', gender: 'female', grade: 10 }, { name: 'Zara K', gender: 'female', grade: 8 }, { name: 'Eli W', gender: 'male', grade: 8 }, { name: 'Jess T', gender: 'female', grade: null }, { name: 'Amy Q', gender: 'female', grade: 8 }, { name: 'Kit Z', gender: null, grade: 7 }, { name: 'Bob B', gender: 'male', grade: null }] as any[];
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
    const f = loadFns(['renderBus', '_busSummaryHtml', '_busSwitchHtml', 'esc', 'fmtDay'], `
      const BUS = { view: ${JSON.stringify(view)}, tab: ${JSON.stringify(o.tab ?? null)}, iamAsked: ${!!o.asked}, failed: false, undoTimer: null };
      const S = { page: 'bus', user: { role: '${o.role ?? 'leader'}' }, settings: { ministryConfig: { modules: { busConsentForm: true }, structure: { timeZone: 'Australia/Brisbane' } } } };
      let __html = '', __picks = 0; const document = { querySelector: () => (${!!o.modal} ? {} : null) };
      function _busOn() { return true; } function _busStartPoll() {} function _busEditing() { return false; } function getMyLeaderId() { return ${JSON.stringify(o.iam === undefined ? 'L1' : o.iam)}; }
      function _lkIamPick() { __picks++; } function setApp(h) { __html = h; } function L() { return 'Bus Ministry'; } function icN() { return ''; } function icS() { return ''; } function icEmpty() { return ''; }
      function _modOn() { return true; } function go() {} function _busBoardHtml() { return '<!--BOARD-->'; } function _busMyCarHtml() { return '<!--MYCAR-->'; }
      function _busHistHtml() { return '<!--PAST-->'; } function _busFormsHtml() { return '<!--FORMS-->'; } function busRefresh() {}
      function __s() { return { html: __html, picks: __picks, tab: BUS.tab, iamAsked: BUS.iamAsked }; }`, ['renderBus', '_busSummaryHtml', '__s']);
    return f;
  };
  it('has no Students / Car setup / Assign tab, and no old header buttons', () => {
    const rb = extractFn(loadIndexHtml(), 'renderBus');
    for (const w of ['Students', 'Car setup', 'Assign', 'Routes']) expect(rb, w).not.toContain(`'${w}'`);
    expect(rb).not.toContain('busOpenAnalysis');
  });
  it('title "Bus · Fri 11 Dec", then Board | I\'m driving tonight when not on a car', async () => {
    const f = mk(); await f.renderBus();
    const s = f.__s();
    expect(s.html).toContain('Bus · Fri 11 Dec');
    expect(s.html).toMatch(/>Board<\/button>\s*<button[^>]*onclick="busDrivingSheet\(\)">I'm driving tonight</);
    expect(s.tab).toBe('board');
    expect(s.html).toContain('<!--BOARD-->');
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
    const lead = more('leader'); lead.busMore(); expect(lead.__h()).not.toMatch(/Past|Forms|Bus settings/);
    const ov = more('oversight'); ov.busMore(); expect(ov.__h()).toMatch(/Past/); expect(ov.__h()).not.toContain('Bus settings');
    const ad = more('admin'); ad.busMore(); expect(ad.__h()).toContain('Bus settings'); expect(ad.__h()).toContain('Forms');
  });
});

// A-17 (bus simplify): Board blocks, chips, suburbs toggle, move tray, warning chips (BB-4, BB-6, BB-7, BB-16, CN-4).
describe('Board blocks (BB-4, BB-6, BB-7, BB-16)', () => {
  const car = (o: Record<string, unknown> = {}) => ({ id: 'rv1', vehicleId: 'v1', name: 'Frogs Van', running: true, kind: 'car', capacity: 6, colourIndex: 1, leaderIds: ['L1', 'L2'], leaderNames: ['Zara K', 'Jess T'],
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

  it('Needs a car first, then cars; a block shows dot, name, n/seats, leaders, switch, pencil and chips', () => {
    const f = mk({ vehicles: [car(), car({ id: 'rv2', name: 'YA Van', colourIndex: 2 })], riders: [stu('r1', 'Eli Wells'), stu('r2', 'Zoe Hart', { runVehicleId: null, gender: 'female' })] });
    const h = f._busBoardHtml();
    expect(h.indexOf('Needs a car')).toBeLessThan(h.indexOf('Frogs Van'));
    expect(h.indexOf('Frogs Van')).toBeLessThan(h.indexOf('YA Van'));
    expect(h).toContain('1/6');
    expect(h).toContain('Zara K, Jess T');
    expect(h).toContain('class="car-dot"');
    expect(h).toContain('class="swtch on"');
    expect(h).toContain("busEditVehicle('v1')");
    expect(h).toContain('Eli W');
  });
  it('a zero-student night draws no Needs a car block; zero cars with students keeps them under Needs a car; zero everything does not throw', () => {
    expect(mk({ vehicles: [car()], riders: [], summary: { students: 0, needCar: 0, seatsLeft: 6 } })._busBoardHtml()).not.toContain('Needs a car');
    const only = mk({ vehicles: [], riders: [stu('r1', 'Eli Wells', { runVehicleId: null })], summary: { students: 1, needCar: 1, seatsLeft: 0 } })._busBoardHtml();
    expect(only).toContain('Needs a car'); expect(only).toContain('Eli W');
    expect(() => mk({ vehicles: [], riders: [] })._busBoardHtml()).not.toThrow();
    expect(mk({ vehicles: [], riders: [] })._busBoardHtml()).toContain('No students yet.');
  });
  it('chip reads "Sam L Y9", girls pink outline, guys blue, unknown none; ordered by chipOrder; null grade last; null gender never throws', () => {
    const f = mk({ vehicles: [car()], riders: [stu('b', 'Sam Lee', { grade: 9 }), stu('g', 'Zoe Hart', { gender: 'female', grade: 10 }), stu('n', 'Pat Quill', { gender: null, grade: null }), stu('b2', 'Ari Fox', { grade: null })] });
    const h = f._busBoardHtml();
    expect(h).toContain('Sam L <small>Y9</small>');
    expect(h).toMatch(/bus-kchip F"[^>]*>Zoe H/);
    expect(h).toMatch(/bus-kchip M"[^>]*>Sam L/);
    expect(h).toMatch(/class="bus-kchip"[^>]*>Pat Q/);
    expect(h.indexOf('Zoe H')).toBeLessThan(h.indexOf('Sam L'));
    expect(h.indexOf('Sam L')).toBeLessThan(h.indexOf('Ari F'));
    expect(h.indexOf('Ari F')).toBeLessThan(h.indexOf('Pat Q'));
    expect(f._busShortName('')).toBe(''); expect(f._busShortName(null)).toBe(''); expect(f._busShortName('Cher')).toBe('Cher'); expect(f._busShortName('  Mary  Jane  Watson ')).toBe('Mary W');
  });
  it('warning chips use the exact words; the old strings are gone from the module', () => {
    const f = mk({ vehicles: [car({ leaderIds: ['L1'], needsFemaleLeader: true, noLog: true, eligibility: { female: false, male: true, unknown: false } })],
      riders: [stu('r1', 'Eli Wells', { gender: 'female', consent: { year: 2026, current: false } })] });
    const h = f._busBoardHtml();
    expect(h).toContain('1 leader alone with 1 student');
    expect(h).toContain('Girl needs a female leader');
    expect(h).toContain('No bus consent 2026: Eli W');
    expect(h).toContain('No log');
    const bus = loadIndexHtml().split('/* ── BUS MODULE ── */')[1]!.split('/* ── END BUS MODULE ── */')[0]!;
    for (const old of ['One leader alone with one rider', 'No female adult in the car', 'No consent 2026', 'no bus consent']) expect(bus, old).not.toContain(old);
    expect(bus).not.toMatch(/'No consent ' \+/);
  });
  it('no warnings on a clean car; a bus has none; consent off hides the consent warning; a missing consent year is not a warning', () => {
    expect(mk({ vehicles: [car()], riders: [stu('r1', 'Eli Wells'), stu('r2', 'Sam Lee')] })._busBoardHtml()).not.toContain('bus-wchip');
    expect(mk({ busCharter: true, vehicles: [car({ kind: 'bus', leaderIds: ['L1'], needsFemaleLeader: true, capacity: 40 })], riders: [stu('r1', 'Eli Wells')] })._busBoardHtml()).not.toContain('bus-wchip');
    expect(mk({ vehicles: [car()], riders: [stu('r1', 'Eli Wells', { consent: { year: 2026, current: false } })] }, { consentOn: false })._busBoardHtml()).not.toContain('No bus consent');
    expect(mk({ vehicles: [car()], riders: [stu('r1', 'Eli Wells', { consent: { year: 0, current: false } })] })._busBoardHtml()).not.toContain('No bus consent');
    expect(mk({ vehicles: [car()], riders: [stu('r1', 'Eli Wells', { consent: null })] })._busBoardHtml()).not.toContain('No bus consent');
  });
  it('charter block only with busCharter on; "Over by N" only when N > 0', () => {
    const bus = (n: number) => mk({ busCharter: true, vehicles: [car({ id: 'rv9', kind: 'bus', name: 'Charter', capacity: 2, leaderIds: [], leaderNames: [] })], riders: Array.from({ length: n }, (_, i) => stu('r' + i, 'Eli W' + i, { runVehicleId: 'rv9' })) })._busBoardHtml();
    expect(bus(2)).toContain('Charter'); expect(bus(2)).not.toContain('Over by');
    expect(bus(3)).toContain('Over by 1');
    expect(bus(0)).not.toContain('Over by');
    expect(mk({ busCharter: false, vehicles: [car({ id: 'rv9', kind: 'bus', name: 'Charter' })], riders: [] })._busBoardHtml()).not.toContain('Charter');
  });
  it('suburbs: off by default, persisted in yap_bus_suburbs, a blocked store reads as off', () => {
    const rs = [stu('r1', 'Eli Wells')];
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
      riders: [stu('r1', "D'Arcy Wells", { runVehicleId: 'rv1' }), stu('r2', 'Eli Wells', { runVehicleId: 'rv2' })] });
    f.busChipTap('r1');
    const m = f.__s().modal;
    expect(m).toContain('Move D&#39;Arcy W (Mansfield) to:');
    expect(m).toContain('YA Van'); expect(m).toContain('Full'); expect(m).toMatch(/disabled[^>]*onclick="busMove\('r1','rv2'\)"/);
    expect(m).not.toContain('Dummy Van'); expect(m).not.toContain('Frogs Van'); // off car and the car it is already in
    expect(m).toContain("busMove('r1',null)"); expect(m).toContain('Needs a car'); expect(m).toContain('Cancel');
    expect(m).not.toContain("D'Arcy Wells"); expect(m).not.toMatch(/onclick="[^"]*Sam/);
    const g = mk({ vehicles: [car()], riders: [stu('r1', 'Eli Wells', { runVehicleId: null })] }); g.busChipTap('r1');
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
    const f = mk({ run: { readOnly: true }, vehicles: [car()], riders: [stu('r1', 'Eli Wells')] }); f.busChipTap('r1');
    expect(f.__s().modal).toBe('');
  });
});

// A-18 (bus simplify): search and add through the one confirm sheet (BB-3, AL-3, AL-5).
describe('Board search and add (BB-3, AL-3, AL-5)', () => {
  const hit = (o: Record<string, unknown> = {}) => ({ kind: 'student', id: 's1', studentId: 's1', name: 'Zara Kay', grade: 9, gender: 'female', suburb: 'Mansfield', ...o });
  const mk = (search: string, hits: unknown[], o: { searching?: boolean; err?: string | null; fail?: boolean } = {}) => loadFns(
    ['busSearch', '_busHitsHtml', '_busRodeText', '_busSearchAdd', '_busSearchBoxHtml', '_busShortName', 'busNewStudent', 'busSaveNewStudent', 'esc'],
    `const BUS = { search: ${JSON.stringify(search)}, hits: ${JSON.stringify(hits)}, searching: ${!!o.searching}, searchErr: ${JSON.stringify(o.err || null)} };
     let __gets = [], __confirm = [], __posts = [], __modal = '', __toasts = [], __cleared = 0; const __els = { 'bus-hits': { innerHTML: '' }, 'bus-q': { value: 'x' } };
     const document = { getElementById: (id) => __els[id] || null };
     function _serviceDayName() { return 'Friday'; } function icS(n) { return '<i ' + n + '>'; }
     async function _busGet(p, q) { __gets.push([p, q]); if (${!!o.fail}) throw new Error('offline <b>'); return ${JSON.stringify(hits)}; }
     function _busAddrConfirm(who, name) { __confirm.push([who, name]); } function _busBlockWrite() { return false; } function toast(m) { __toasts.push(m); }
     function modal(h) { __modal = h; } function closeModal() { __cleared++; } function _gradeWord() { return 'Year'; } function _busQs() { return 'now=N'; }
     const API = { post: async (u, b) => { __posts.push([u, b]); return { id: 'g1', name: 'Mia Quill' }; } };
     function busy(btn, work) { return Promise.resolve().then(work); } function busPickGender() {}
     function __s() { return { gets: __gets, confirm: __confirm, posts: __posts, modal: __modal, toasts: __toasts, hitsEl: __els['bus-hits'].innerHTML, q: __els['bus-q'].value, search: BUS.search, hits: BUS.hits, err: BUS.searchErr }; }
     let _busSearchT = null, _busNsGender = null;`,
    ['busSearch', '_busHitsHtml', '_busRodeText', '_busSearchAdd', '_busSearchBoxHtml', 'busNewStudent', 'busSaveNewStudent', '__s']);
  it('the search box wording, and a hit shows name, grade, gender and suburb', () => {
    const f = mk('zar', [hit()]);
    expect(f._busSearchBoxHtml()).toContain('Search a student to add a lift');
    const h = f._busHitsHtml();
    expect(h).toContain('Zara Kay'); expect(h).toContain('Y9'); expect(h).toContain('Girl · Mansfield');
    expect(h).toContain('_busSearchAdd(0)');
  });
  it('recent riders come first, "Rode 3 Fridays ago" / "Rode 1 Friday ago", none for no ride', () => {
    const f = mk('a', []);
    expect(f._busRodeText({ rodeWeeks: 3 })).toBe('Rode 3 Fridays ago'); expect(f._busRodeText({ rodeWeeks: 1 })).toBe('Rode 1 Friday ago');
    expect(f._busRodeText({})).toBe(''); expect(f._busRodeText({ rodeWeeks: 0 })).toBe(''); expect(f._busRodeText(null)).toBe('');
    const g = mk('ab', [hit({ name: 'Old Hand', id: 's9', studentId: 's9' }), hit({ name: 'Rode Two', rodeWeeks: 2 }), hit({ name: 'Rode One', rodeWeeks: 1 })]);
    const h = g._busHitsHtml();
    expect(h.indexOf('Rode One')).toBeLessThan(h.indexOf('Rode Two'));
    expect(h.indexOf('Rode Two')).toBeLessThan(h.indexOf('Old Hand'));
    expect(h).toContain('_busSearchAdd(0)'); // the index still points at the original BUS.hits slot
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
      expect(f.__s().hitsEl).toContain('Zara Kay');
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
    expect(f.__s().confirm).toEqual([[{ studentId: 's1' }, 'Zara K']]);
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
  it('the bar reads Fill empty seats (N), Suggest moves, Map, Suburbs; Fill is disabled at 0', () => {
    const h0 = bar({ fillable: 0 });
    expect(h0).toContain('Fill empty seats (0)'); expect(h0).toMatch(/<button[^>]*disabled[^>]*onclick="busFill\(\)"/);
    for (const w of ['Suggest moves', '>Map<', '>Suburbs<']) expect(h0).toContain(w);
    const h3 = bar({ fillable: 3 });
    expect(h3).toContain('Fill empty seats (3)'); expect(h3).not.toMatch(/disabled[^>]*onclick="busFill\(\)"/);
  });
  it('the Suburbs button reflects the toggle; a past night disables Fill and Suggest but not Map', () => {
    expect(bar({}, true)).toContain('aria-pressed="true"'); expect(bar({}, false)).toContain('aria-pressed="false"');
    const ro = bar({ run: { readOnly: true }, fillable: 4 });
    expect(ro).toContain('Fill empty seats (0)'); expect(ro).toMatch(/disabled[^>]*onclick="busSuggest\(\)"/); expect(ro).not.toMatch(/disabled[^>]*onclick="busMap\(\)"/);
  });
  it('the Board has the bar and no Show/Hide suburbs header button', () => {
    const src = extractFn(loadIndexHtml(), '_busBoardHtml');
    expect(src).toContain('_busBarHtml('); expect(src).not.toContain('Show suburbs'); expect(src).not.toContain('Hide suburbs');
  });
  const fill = (reply: unknown, o: { fail?: boolean; blocked?: boolean } = {}) => loadFns(['busFill', 'busUndo'],
    `const BUS = { filling: false }; const S = { page: 'bus' }; let __sent = [], __toasts = [], __errs = [], __renders = 0;
     function renderBus() { __renders++; } function toast(m, opt) { __toasts.push([m, opt && opt.action ? opt.action.label + ':' + opt.action.onclick : null]); } function toastErr(m) { __errs.push(m); }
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
      let __modal = '', __el = { outerHTML: '' }; const API = { token: 't' }; const S = { user: { role: 'leader' } };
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
  const mv = (o: Record<string, unknown> = {}) => ({ riderId: 'r1', name: 'Eli Wells', grade: 9, fromCarId: 'rv1', toCarId: 'rv2', toCarName: 'YA Van', savedMin: 9, nearName: 'Zoe Hart', nearMin: 3, ...o });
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
  it('the row reads "Move Eli W to YA Van: saves ~9 min. He lives 3 min from Zoe H."; She for a girl; They for no gender', () => {
    const f = mk({ version: 5, moves: [] });
    expect(f._busSgSentence(mv())).toBe('Move <b>Eli W</b> to YA Van: saves ~9 min. He lives 3 min from Zoe H.');
    expect(f._busSgSentence(mv({ riderId: 'r2' }))).toContain('She lives 3 min from Zoe H.');
    expect(f._busSgSentence(mv({ riderId: 'r3' }))).toContain('They live 3 min from Zoe H.');
    expect(f._busSgSentence(mv({ riderId: 'nobody' }))).toContain('They live');
  });
  it('M9: no near student (or no distance) drops the second sentence', () => {
    const f = mk({ version: 5, moves: [] });
    for (const o of [{ nearName: '' }, { nearName: null }, { nearMin: null }, { nearMin: undefined }]) {
      const s = f._busSgSentence(mv(o)); expect(s).toBe('Move <b>Eli W</b> to YA Van: saves ~9 min.'); expect(s).not.toContain('lives');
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
    const u = mk({ version: 5, moves: [], unavailable: true, reason: 'Set the church address in Bus settings first' }); await u.busSuggest();
    expect(u.__s().html).toContain('Set the church address in Bus settings first'); expect(u.__s().html).not.toContain('Looks good');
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
    const f = mk({ version: 5, moves: [mv(), mv({ riderId: 'r2', name: 'Zara Kay', toCarId: 'rv3', toCarName: 'Frogs Van' }), mv({ riderId: 'r3', name: 'Jess Tran' })] });
    await f.busSuggest();
    f.busSuggestHide('r3');
    expect(f._busSuggestHtml()).not.toContain('Jess T');
    await f.busSuggestMove('r1');
    expect(f.__s().sent).toEqual([['POST', '/bus/riders/r1/move', { runVehicleId: 'rv2' }]]);
    const h = f._busSuggestHtml();
    expect(h).toContain('Moved'); expect(h).toContain('The board changed');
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
describe('Add a car, edit sheet, More menu, Cars tonight (BB-9, BB-10, BB-14, BB-15)', () => {
  const leaders = [{ id: 'L1', name: 'Jess Tran', gender: 'female' }, { id: 'L2', name: "Sam O'Neil <b>", gender: 'male' }, { id: 'L3', name: 'No Gender', gender: null }];
  const view = (over: Record<string, unknown> = {}) => ({ run: { readOnly: false }, leaders,
    fleet: [{ id: 'v1', name: 'Frogs Van', plate: 'P1', seats: 5, endsAt: 'church', kind: 'car' }],
    vehicles: [{ id: 'rv1', vehicleId: 'v1', name: 'Frogs Van', kind: 'car', running: true, seats: 5, capacity: 5, endsAt: 'address', endsAddress: '9 Hall St', endsPlaceId: 'P', leaderIds: ['L1'], leaderNames: ['Jess T'], colourIndex: 0 },
      { id: 'rv2', vehicleId: 'v2', name: 'YA Van', kind: 'car', running: false, seats: 4, capacity: 4, leaderIds: [], leaderNames: [], colourIndex: 1 }],
    riders: [], ...over });
  const FN = ['busCarSheet', 'busSaveNewCar', '_busCarLeader', 'busRetryCarLeader', 'busEditVehicle', 'busSaveVehicle', 'busMore', 'busCarsTonight', 'busCarTonight', '_busRidersOnCar', '_busEndsAtField', '_busAcField', '_busUuid', '_once', '_reqId', 'esc'];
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
     const window = {}; function busy(btn, work) { return Promise.resolve().then(work); } async function busRefresh() {} function busToggleVeh() { __calls.push(['toggleVeh']); } function busToggleSuburbs() {}
     const API = { post: async (u, b) => { __calls.push(['POST', u, b]); return { id: 'v9', name: b.name }; }, patch: async (u, b) => { __calls.push(['PATCH', u, b]); return {}; } };
     let __patchFail = ${!!o.patchFail};
     async function _busSend(m, p, b) { __calls.push([m, p, b]); if (__patchFail) throw new Error('Leader not saved <b>'); return ${JSON.stringify(o.patchReply || {})}; }
     function __s() { return { calls: __calls, modal: __modal, toasts: __toasts, errs: __errs, closed: __closed, retry: BUS.carRetry }; }
     function __fixFail(v) { __patchFail = v; }`,
    [...FN, '__s', '__fixFail']);
  it('Add a car sheet: the four fields with the exact words; leaders carry their gender; names are escaped', () => {
    const f = mk(); f.busCarSheet();
    const h = f.__s().modal[0];
    for (const w of ['Add a car', 'Name', 'Seats for students', 'Last stop (optional)', 'Leader', 'No leader yet', 'Jess Tran · female', 'No Gender<']) expect(h, w).toContain(w);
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
    for (const w of ['id="ve-name"', 'id="ve-seats"', 'id="ve-ends"', 'id="ve-leaders"', 'Jess Tran', 'Archive car']) expect(h, w).toContain(w);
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
  it('the Board has + car and More under the blocks, and none of the removed strings', () => {
    const html = loadIndexHtml();
    const board = ['_busBoardHtml', '_busBlockHtml', 'busEditVehicle', 'busCarSheet', 'busCarsTonight'].map((n) => extractFn(html, n)).join('\n');
    expect(board).toContain('busCarSheet()'); expect(board).toContain('busMore()');
    for (const s of ['Leader pool', 'Own cars', 'more leader', 'Charter bus', 've-bus', 'seats for youth', 'busEditPoolSheet']) expect(board, s).not.toContain(s);
  });
  it('More: everyone sees Cars tonight and Log a lift on another day; admin and oversight also Past and Forms; only admin Bus settings', () => {
    const rows = (role: string, modules = 'on') => { const f = mk({ user: { role }, modules }); f.busMore(); return f.__s().modal[0] as string; };
    for (const role of ['leader', 'quad', 'oversight', 'admin']) { const h = rows(role); expect(h).toContain('Cars tonight'); expect(h).toContain('Log a lift on another day'); }
    expect(rows('leader')).not.toMatch(/Past|Forms|Bus settings/); expect(rows('quad')).not.toMatch(/Past|Forms|Bus settings/);
    const ov = rows('oversight'); expect(ov).toContain('>Past<'); expect(ov).toContain('>Forms<'); expect(ov).not.toContain('Bus settings');
    expect(rows('admin')).toContain('Bus settings');
    expect(rows('admin', 'off')).not.toContain('>Forms<');
  });
  it('Cars tonight lists every car with its switch; the switch PATCHes {running}; the server note and pull-back are shown', async () => {
    const f = mk(); f.busCarsTonight();
    const h = f.__s().modal[0];
    expect(h).toContain('Cars tonight'); expect(h).toContain('Frogs Van'); expect(h).toContain('YA Van'); expect(h).toContain("busCarTonight(this,'rv2',this.checked)");
    expect(h).toMatch(/swtch on"><input type="checkbox" checked/);
    const on = mk({ patchReply: { note: 'Add a leader first' } }); await on.busCarTonight({}, 'rv2', true);
    expect(on.__s().calls[0]).toEqual(['PATCH', '/bus/run/vehicles/rv2', { running: true }]); expect(on.__s().toasts).toEqual(['Add a leader first']);
    const pb = mk({ patchReply: { pulledBack: 2 } }); await pb.busCarTonight({}, 'rv2', true);
    expect(pb.__s().toasts).toEqual(['2 students back in YA Van']);
    const one = mk({ patchReply: { pulledBack: 1 } }); await one.busCarTonight({}, 'rv2', true); expect(one.__s().toasts).toEqual(['1 student back in YA Van']);
  });
  it('turning a car with students off asks first (the Board confirm), and a past night disables the switches', async () => {
    const v = view({ riders: [{ id: 'r1', runVehicleId: 'rv1' }] });
    const f = mk({ v }); await f.busCarTonight({}, 'rv1', false);
    expect(f.__s().calls).toEqual([['toggleVeh']]);
    const ro = mk({ v: view({ run: { readOnly: true } }) }); ro.busCarsTonight(); expect(ro.__s().modal[0]).toContain('disabled');
  });
});
