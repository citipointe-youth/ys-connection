// L6 T15 (AD-Q10, AD-X4 SPA): the January leader-grades banner and the Elvanto leaders missing from YS.
import { describe, expect, it } from 'vitest';
import { loadFns, extractFn, loadIndexHtml } from './helpers/extract-fn';

const JAN = Date.UTC(2027, 0, 15, 2), FEB = Date.UTC(2027, 1, 1, 2);
function mk(role: string, store: Record<string, string> = {}) {
  (globalThis as any).__l6store = store;
  return loadFns(['_newYearBanner', '_nybClose', '_missingLeadersHtml', '_missingLeaderAdd', '_loadMissingLeaders', '_missingLeaderDecline', '_missingWhy', '_lkAdmDeclHtml', '_lkAdmLoadDecl', '_lkAdmUndecline'], `
    var S = { user: { role: '${role}' }, settings: { ministryConfig: { structure: { timeZone: 'Australia/Brisbane' }, modules: { liveLink: true } } } };
    var localStorage = { getItem: (k) => globalThis.__l6store[k] ?? null, setItem: (k, v) => { globalThis.__l6store[k] = v; } };
    var esc = (s) => String(s); function _icJs(v) { return esc(JSON.stringify(String(v))); } var _aS = { missing: null }; var __calls = [], __add = 0;
    function _lkUuid() { return 'u1'; } function showAddLeader() { __add++; } function renderConnectView() {} function L(k) { return k === 'smallGroup' ? 'Lifegroup' : k; } function fmtDay(v) { return 'Fri ' + v; } var drawn = {}; function _lkAdmDraw(id, h) { drawn[id] = h; } function toast() {}
    var Cache = { del() {} }; async function renderConnect() {}
    var API = { fresh: async (p) => { __calls.push(['FRESH', p]); return { rows: [], more: 0, declined: globalThis.__l6dec || [] }; }, get: async (p) => { __calls.push(['GET', p]); return { rows: [{ personId: 'p1', firstName: 'Jordan', lastName: 'Codeman', gender: 'male', grade: 9, seen: { noGrade: false, flow: true, group: 'leader', checkin: null, category: null } }, { personId: 'p2', firstName: 'Kim', lastName: 'Sample', gender: 'female', grade: null, seen: { noGrade: true, flow: false, group: null, checkin: null, category: null } }], more: 0, declined: globalThis.__l6dec || [] }; },
      post: async (p, b) => { __calls.push(['POST', p, b]); return {}; } };
    function __st() { return { calls: __calls, add: __add, aS: _aS }; }`,
  ['_newYearBanner', '_nybClose', '_missingLeadersHtml', '_missingLeaderAdd', '_loadMissingLeaders', '_missingLeaderDecline', '_missingWhy', '_lkAdmDeclHtml', '_lkAdmLoadDecl', '_lkAdmUndecline', '__st']);
}

describe('L6 January banner', () => {
  it('shows in January for admin and oversight, not in February, not for a leader, not after close', () => {
    expect(mk('admin')._newYearBanner(JAN)).toContain("New year: check each leader's grades.");
    expect(mk('admin')._newYearBanner(JAN)).toContain('class="alert al-info"'); // step 7 re-run: a card, not plain text
    expect(mk('oversight')._newYearBanner(JAN)).toContain('New year');
    expect(mk('admin')._newYearBanner(FEB)).toBe('');
    expect(mk('leader')._newYearBanner(JAN)).toBe('');
    const store: Record<string, string> = {};
    const f = mk('admin', store);
    f._nybClose(2027);
    expect(store['ysc.nyb.2027']).toBe('1');
    expect(f._newYearBanner(JAN)).toBe('');
  });
});

describe('L6 Elvanto leaders missing from YS', () => {
  it('admin: the fold lists Jordan Codeman with Add; Add posts his names; no grade opens Add Leader', async () => {
    const f = mk('admin');
    await f._loadMissingLeaders();
    const h = f._missingLeadersHtml();
    expect(h).toContain('In Elvanto as a leader, not in YS (2)');
    expect(h).toContain('Jordan Codeman');
    expect(h).toContain('onclick="busy(this, () => _missingLeaderAdd(0))"');
    expect(h).not.toContain('more</div>');
    await f._missingLeaderAdd(0);
    expect(f.__st().calls.find((c: any[]) => c[0] === 'POST')).toEqual(['POST', '/leaders', { requestId: 'u1', fullName: 'Jordan Codeman', gender: 'male', grades: [9] }]);
    expect(await f._missingLeaderAdd(1)).toBe(false); // opens Add Leader: no Saved tick
    expect(f.__st().add).toBe(1);
    f.__st().aS.missing.more = 3;
    expect(f._missingLeadersHtml()).toContain('In Elvanto as a leader, not in YS (5)');
    expect(f._missingLeadersHtml()).toContain('<div class="help-text">and 3 more</div>');
  });
  it('oversight: no fetch, no fold', async () => {
    const f = mk('oversight');
    await f._loadMissingLeaders();
    expect(f.__st().calls).toEqual([]);
    expect(f._missingLeadersHtml()).toBe('');
  });
});

it('L6 T15: Connect draws the banner and the fold above the not-connected list', async () => {
  const { extractFn, loadIndexHtml } = await import('./helpers/extract-fn');
  expect(extractFn(loadIndexHtml(), 'renderConnectView')).toContain('${_newYearBanner(Date.now())}${_missingLeadersHtml()}\n    ${unallocDrop}');
});

// Step 7 AD-X4 / AD-?5: Add Leader from the fold prefills gender; a hand Add re-reads the fold; the header row wraps at 390.
describe('step 7 AD-X4 and AD-?5', () => {
  it('no grade: Add Leader opens with the name and the gender filled in', async () => {
    const els: Record<string, any> = { ln: { value: '' }, lg: { value: '' } };
    (globalThis as any).document = { getElementById: (id: string) => els[id] ?? null };
    try {
      const f = mk('admin'); await f._loadMissingLeaders();
      expect(await f._missingLeaderAdd(1)).toBe(false);
      expect(els.ln.value).toBe('Kim Sample');
      expect(els.lg.value).toBe('female');
    } finally { delete (globalThis as any).document; }
  });
  it('submitAddLeader re-reads the missing list before it redraws, and the Connect header buttons wrap', async () => {
    const { extractFn, loadIndexHtml } = await import('./helpers/extract-fn');
    const html = loadIndexHtml();
    expect(extractFn(html, 'submitAddLeader')).toMatch(/await _loadMissingLeaders\(\);\s*await renderConnect\(\)/);
    expect(extractFn(html, 'submitAddLeader')).toContain("Cache.del('/leaders', '/connections', '/overview', '/link/admin/leaders-missing');"); // re-check: the 30 s cache kept the old fold count
    expect(extractFn(html, 'renderConnectView')).toContain('<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">\n          ${canEdit?');
  });
});

describe('T13 Decline an Elvanto leader', () => {
  const DEC = [{ personId: 'p9', firstName: 'Sam', lastName: 'Dummyton', gender: 'male', grade: 10 }];
  it('every row has Decline; it posts declined true, re-reads the list and redraws', async () => {
    const f = mk('admin'); await f._loadMissingLeaders();
    const h = f._missingLeadersHtml();
    expect(h).toContain('onclick="busy(this, () => _missingLeaderDecline("p1"))">Decline</button>');
    expect(h).toContain('_missingLeaderDecline("p2")');
    expect(h).not.toContain('Show declined');
    await f._missingLeaderDecline('p2');
    expect(f.__st().calls.filter((c: any[]) => c[0] === 'POST')).toEqual([['POST', '/link/admin/leaders-missing/p2', { declined: true }]]);
    expect(f.__st().calls.filter((c: any[]) => c[0] === 'GET')).toHaveLength(2); // re-read
  });
  it('Decline acts by person id: a list that reordered under the button still declines the right leader (L9)', async () => {
    const f = mk('admin'); await f._loadMissingLeaders();
    f.__st().aS.missing.rows.reverse();
    await f._missingLeaderDecline('p1');
    expect(f.__st().calls.find((c: any[]) => c[0] === 'POST')).toEqual(['POST', '/link/admin/leaders-missing/p1', { declined: true }]);
    expect(await f._missingLeaderDecline('gone')).toBe(false);
  });
  it('Connect has no Show declined and no "all handled" card: declined rows are not drawn there', async () => {
    (globalThis as any).__l6dec = DEC;
    try {
      const f = mk('admin'); await f._loadMissingLeaders();
      const h = f._missingLeadersHtml();
      expect(h).not.toContain('declined');
      expect(h).not.toContain('Sam Dummyton');
    } finally { delete (globalThis as any).__l6dec; }
  });
  it('Admin > Elvanto link: Declined Elvanto leaders (N) with Undo; Undo posts declined false and re-reads the list', async () => {
    (globalThis as any).__l6dec = DEC;
    try {
      const f = mk('admin');
      const h = f._lkAdmDeclHtml(DEC);
      expect(h).toContain('Declined Elvanto leaders (1)');
      expect(h).toContain('Sam Dummyton');
      expect(h).toContain('_lkAdmUndecline("p9"))">Undo</button>');
      expect(f._lkAdmDeclHtml([])).toBe('');
      await f._lkAdmUndecline('p9');
      expect(f.__st().calls).toEqual([['POST', '/link/admin/leaders-missing/p9', { declined: false }], ['FRESH', '/link/admin/leaders-missing']]);
    } finally { delete (globalThis as any).__l6dec; }
  });
  it('the fold keeps its open state across the redraw that Decline and Show declined cause', async () => {
    const f = mk('admin'); await f._loadMissingLeaders();
    expect(f._missingLeadersHtml()).toContain('ontoggle="_aS.mlOpen=this.open"');
    expect(f._missingLeadersHtml()).not.toMatch(/<details[^>]* open[ >]/);
    f.__st().aS.mlOpen = true;
    expect(f._missingLeadersHtml()).toMatch(/<details[^>]* open>/);
  });
  it('only declined rows left: Connect draws nothing at all', async () => {
    const f = mk('admin'); await f._loadMissingLeaders();
    f.__st().aS.missing = { rows: [], more: 0, declined: DEC };
    expect(f._missingLeadersHtml()).toBe('');
  });
  it('each name carries a grey reason line from the server seen block', async () => {
    const f = mk('admin'); await f._loadMissingLeaders();
    const h = f._missingLeadersHtml();
    expect(h).toContain('in Flows · leads a Lifegroup');
    expect(h).toContain('No grade in Elvanto · From Elvanto&#39;s youth check-ins'.replace('&#39;', "'"));
    expect(f._missingWhy({ seen: { noGrade: true, flow: false, group: 'member', checkin: '2026-12-04', category: 'Visitor' } }))
      .toBe('No grade in Elvanto · in a Lifegroup · last check-in Fri 2026-12-04 · Category: Visitor');
  });
});

describe('Connect filters and Upcoming Birthdays layout (10 Dec)', () => {
  it('M / F chips share the grade chip row, and search + chips sit in one sticky block', () => {
    const fn = extractFn(loadIndexHtml(), 'renderConnectView');
    expect(fn).toContain('class="lk-sticky cs-sticky"');
    expect(fn).toContain(`<div class="filter-row cs-fr" role="group" aria-label="Filter by grade and gender">\${vgOn ? '' : gChips}\${dChips}</div>`); // review: M/F stay with the view-group bar
    expect(fn).toContain("g === 'male' ? 'M' : 'F'");
    expect(fn).not.toContain('Gender:');
  });
  it('a birthday is one tight row: name, Turns N and the date on line 1; leader and mobile on line 2', () => {
    const fn = extractFn(loadIndexHtml(), 'renderUpcomingBirthdays');
    expect(fn).toMatch(/class="bd-1"[^]*Turns \$\{turns\}[^]*bd-d[^]*class="bd-2"[^]*No leader connected[^]*Mobile:/);
    // 10 Dec phone look: (Gr N) after the name and the leaders in 50% grey, no people icon (it pushed the leaders off the Mobile baseline).
    expect(fn).toContain("<span class=\"bd-g\">${s.grade != null ? `(Gr ${esc(s.grade)})` : ''}</span>");
    expect(fn).toContain("<span class=\"bd-l\">${ls.map(esc).join(', ')}</span>");
    expect(fn).not.toMatch(/bd-l">\$\{icS/);
    expect(fn).not.toContain('class="li"');
  });
});
