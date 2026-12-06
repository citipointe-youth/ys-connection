// L4 T12 (HC-?7 D, HC-Q4, spec 2.4, IA-17, IA-66, lane-seams L4): the header bell, per-device unread dot, system rows always.
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const SRC = loadIndexHtml();
const FNS = ['_bellBtn', '_bellTarget', '_bellKey', '_bellUnread', '_bellPaint', '_bellLoad', '_bellRowsHtml', '_bellTap', 'openBell', 'esc'];
const ROWS = [
  { id: 'n1', kind: 'notice', title: 'Camp', body: 'Bring a hat', createdAt: '2026-12-01T00:00:00Z' },
  { id: 'n2', kind: 'dnc', ref: 's9', title: 'Do not contact: <b>Sample</b>', body: 'The family asked us not to contact them.', createdAt: '2026-12-03T00:00:00Z' },
  { id: 'n3', kind: 'newp', ref: 'r1', title: 'New person', body: 'Dummyton family', createdAt: '2026-12-02T00:00:00Z' },
];
function mk(o: { id?: string; role?: string; noticesOn?: boolean; me?: string | null; np?: boolean; push?: string } = {}) {
  const store: Record<string, string> = {};
  (globalThis as any).__l4b = { calls: [] as any[], store, bell: { outerHTML: '' }, rows: ROWS, sheet: '', np: [] as any[], opened: [] as string[] };
  return loadFns(FNS, `
    var E = globalThis.__l4b; var _bell = { rows: [], shown: [] };
    var S = { user: { id: '${o.id ?? 'u1'}', role: '${o.role ?? 'quad'}' } };
    var localStorage = { getItem: (k) => (k in E.store ? E.store[k] : null), setItem: (k, v) => { E.store[k] = String(v); } };
    var API = { get: async (p, opts) => { E.calls.push([p, opts]); if (E.fail) throw new Error('x'); if (E.gate) await E.gate; return E.rows; } };
    var document = { getElementById: (id) => (id === 'hdr-bell' ? E.bell : null) };
    function getMyLeaderId() { return ${o.me === undefined ? "'L1'" : JSON.stringify(o.me)}; }
    function _noticesOn() { return ${o.noticesOn ?? false}; }
    function _noticeSender() { return ['admin', 'oversight'].includes(S.user.role); }
    function icN() { return ''; } function icS() { return ''; }
    function _relTime() { return 'today'; }
    async function _sheetLoad(head, load) { E.sheet = head + (await load()); }
    function closeModal() { E.calls.push('CLOSE'); }
    function _stuOpen(id) { E.opened.push(id); }
    function _navRoute(p) { if (p.ids.length === 1) _stuOpen(p.ids[0]); else E.opened.push(p.screen + ':' + p.ids.join(',')); } // L2-SPA T-2: dnc rows route here
    function go(p) { E.calls.push('GO:' + p); }
    async function _ntPushEnv() { E.calls.push('PUSHENV'); return {}; }
    var _ntPushLast = null;
    function _ntPushState() { return '${o.push ?? 'on'}'; }
    var window = ${o.np ? '{ _npFeedOpen(r) { E.np.push(r); } }' : '{}'};
    function _setS(u) { S.user = u; }
  `, [...FNS, 'E', '_bell', '_setS']);
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('L4 T12 bell', () => {
  it('bell in header for leader, quad, admin (before Sign out)', () => {
    const shell = extractFn(SRC, '_initShell');
    expect(shell).toMatch(/<div class="hdr-meta">\s*\$\{_bellBtn\(\)\}\s*<button type="button" class="btn-icon" onclick="doLogout\(\)"/);
    for (const role of ['leader', 'quad', 'admin']) {
      const h = mk({ role })._bellBtn();
      expect(h).toContain('aria-label="Notices"');
      expect(h).toContain('id="hdr-bell"');
    }
  });
  it('module off still lists; sends leaderId; quiet', async () => {
    const f = mk({ noticesOn: false });
    await f._bellLoad();
    expect(f.E.calls[0]).toEqual(['/notices?leaderId=L1', { quiet: true }]);
    const g = mk({ me: null });
    await g._bellLoad();
    expect(g.E.calls[0][0]).toBe('/notices');
  });
  it('dot clears on open, per login key', async () => {
    const f = mk();
    await f._bellLoad();
    expect(f._bellBtn()).toContain('bell-dot');
    await f.openBell();
    expect(f.E.store['ys-bell-seen.u1']).toBe('2026-12-03T00:00:00Z');
    expect(f._bellBtn()).not.toContain('bell-dot');
    expect(f.E.bell.outerHTML).not.toContain('bell-dot');
    // another login on this device still sees its dot
    const g = mk({ id: 'u2' });
    g.E.store['ys-bell-seen.u1'] = '2026-12-03T00:00:00Z';
    await g._bellLoad();
    expect(g._bellBtn()).toContain('bell-dot');
    expect(g._bellBtn()).toContain('aria-label="Notices, new"');
  });
  it('rows newest first, everything escaped', async () => {
    const f = mk();
    await f.openBell();
    const h = f.E.sheet;
    expect(h).toContain('<div class="mo-title">Notices</div>');
    expect(h.indexOf('Do not contact')).toBeLessThan(h.indexOf('New person'));
    expect(h.indexOf('New person')).toBeLessThan(h.indexOf('Camp'));
    expect(h).toContain('&lt;b&gt;Sample&lt;/b&gt;');
    expect(h).not.toContain('<b>Sample</b>');
    expect(h).not.toMatch(/onclick="[^"]*s9/); // a ref never sits inside a handler
  });
  it('newp routes to _npFeedOpen when defined, else nothing', async () => {
    const f = mk({ np: true });
    await f.openBell();
    const i = f.E.sheet.match(/onclick="_bellTap\((\d)\)">(?:(?!<\/button>)[\s\S])*New person/)![1];
    f._bellTap(Number(i));
    expect(f.E.np[0]).toMatchObject({ kind: 'newp', ref: 'r1' });
    const g = mk();
    await g.openBell();
    expect(() => g._bellTap(Number(i))).not.toThrow();
    expect(g.E.calls).not.toContain('CLOSE');
  });
  it('dnc row opens the student; a joined ref opens the lift list (L2-SPA T-2)', async () => {
    const f = mk();
    await f.openBell();
    f._bellTap(0);
    expect(f.E.opened).toEqual(['s9']);
    f.E.rows = [{ id: 'x', kind: 'dnc_lift', ref: 's1,s2', title: 't', body: 'b', createdAt: '2026-12-04T00:00:00Z' }];
    await f.openBell();
    f._bellTap(0);
    expect(f.E.opened).toEqual(['s9', 'dnclift:s1,s2']); // L2-SPA T-2: was nothing
  });
  it('Turn on alerts only when off (IA-104); no push call with the module off; Write a notice only for senders with the module on', async () => {
    const off = mk({ push: 'off', noticesOn: true });
    await off.openBell();
    expect(off.E.sheet).toContain('Turn on alerts');
    const on = mk({ push: 'on', noticesOn: true });
    await on.openBell();
    expect(on.E.sheet).not.toContain('Turn on alerts');
    const modOff = mk({ push: 'off', noticesOn: false });
    await modOff.openBell();
    expect(modOff.E.calls).not.toContain('PUSHENV');
    expect(modOff.E.sheet).not.toContain('Turn on alerts');
    const adm = mk({ role: 'admin', noticesOn: true });
    await adm.openBell();
    expect(adm.E.sheet).toContain('Write a notice');
    const q = mk({ role: 'quad', noticesOn: true });
    await q.openBell();
    expect(q.E.sheet).not.toContain('Write a notice');
    const admOff = mk({ role: 'admin', noticesOn: false });
    await admOff.openBell();
    expect(admOff.E.sheet).not.toContain('Write a notice');
  });
  it('failed load shows Couldn\'t load (null), not old rows', async () => {
    const f = mk();
    await f._bellLoad();
    f.E.fail = true;
    await f.openBell();
    expect(f.E.sheet).toMatch(/null$/); // the loader returned null: the real _sheetFill draws "Couldn't load"
    expect(f.E.sheet).not.toContain('Camp');
    expect(f._bell.rows).toEqual([]);
    expect(f._bellBtn()).not.toContain('bell-dot');
  });
  it('a reply that lands after the login changed is dropped', async () => {
    const f = mk();
    let open: () => void = () => {};
    f.E.gate = new Promise<void>((r) => { open = r; });
    const p = f._bellLoad();
    f._setS(null);
    open();
    expect(await p).toBe(false);
    expect(f._bell.rows).toEqual([]);
  });
  it('a tap opens the drawn row even after a background reload re-sorts', async () => {
    const f = mk();
    await f.openBell(); // drawn: s9 (dnc) first
    f.E.rows = [{ id: 'z', kind: 'dnc', ref: 's7', title: 'newer', body: 'b', createdAt: '2026-12-09T00:00:00Z' }, ...ROWS];
    await f._bellLoad();
    f._bellTap(0);
    expect(f.E.opened).toEqual(['s9']);
  });
  it('sign-out clears bell rows, Students search/view/lists and call names (review-L4 #3)', () => {
    expect(extractFn(SRC, '_viewDrop')).toContain('_stuLogoutReset()'); // step-6 I-1: both sign-out paths
    const ss: Record<string, string> = { yap_stu_view: 'health' };
    const f = loadFns(['_stuLogoutReset'], `
      var _bell = { rows: [{ id: 'a' }], shown: [{ id: 'a' }] };
      var _sS = { students: [{ id: 's' }], mine: [{ id: 's' }], search: 'Sam', sel: 's', pane: '<div>x</div>' };
      var _sdStudent = { id: 's' };
      var _callNames = { '0400000000': 'Sam' };
      var sessionStorage = { removeItem: (k) => { delete globalThis.__l4ss[k]; } };
      function _get() { return { _bell, _sS, _sdStudent, _callNames }; }
    `, ['_stuLogoutReset', '_get']);
    (globalThis as any).__l4ss = ss;
    f._stuLogoutReset();
    const g = f._get();
    expect(g._bell.rows).toEqual([]);
    expect(g._bell.shown).toEqual([]);
    expect(g._sS).toMatchObject({ students: [], mine: [], search: '', sel: null, pane: null });
    expect(g._sdStudent).toBeNull();
    expect(g._callNames).toEqual({});
    expect(ss).toEqual({});
  });
  it('not-set-up hidden for quad', () => {
    const f = loadFns(['_ntPushCardHtml', '_ntAlertsCopy', 'esc'], `var S = { user: { role: 'quad' } }; function icS() { return ''; } function getMyLeaderId() { return null; }`);
    expect(f._ntPushCardHtml('not-set-up')).toBe('');
    const a = loadFns(['_ntPushCardHtml', '_ntAlertsCopy', 'esc'], `var S = { user: { role: 'admin' } }; function icS() { return ''; } function getMyLeaderId() { return null; }`);
    expect(a._ntPushCardHtml('not-set-up')).toMatch(/set up yet/);
  });
  it('no Notices card on Home; refresh on prefetch and signal back', () => {
    expect(SRC).not.toContain('_noticeHomeHtml');
    expect(extractFn(SRC, '_initShell')).toMatch(/_prefetch\(\);\s*_bellLoad\(\);/);
    expect(extractFn(SRC, '_onSignalBack')).toContain('_bellLoad()');
  });
});
