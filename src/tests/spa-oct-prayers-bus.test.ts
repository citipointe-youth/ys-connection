import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadFns, loadIndexHtml, extractFn } from './helpers/extract-fn';

const cfg = (mc: any) => `const S = { user: { role: 'admin' }, settings: { ministryConfig: ${JSON.stringify(mc)} } };`;

describe('S2.1 Prayers off', () => {
  it('_prayersOn is true with an empty config and false when modules.prayers is false', () => {
    expect(loadFns(['_prayersOn'], cfg({}))._prayersOn()).toBe(true);
    expect(loadFns(['_prayersOn'], cfg({ modules: { prayers: false } }))._prayersOn()).toBe(false);
  });
  it('moreItems leaves Prayers out when off', () => {
    const pre = (p: boolean) => `${cfg({})}
function _prayersOn() { return ${p}; } function _busOn() { return true; } function _nyOn() { return false; } function _linkOn() { return false; } function _linkAdminOn() { return false; } function L(k) { return k; }`;
    expect(loadFns(['moreItems'], pre(true)).moreItems().map((m: any) => m.id)).toEqual(['prayers', 'bus']);
    expect(loadFns(['moreItems'], pre(false)).moreItems().map((m: any) => m.id)).toEqual(['bus']);
  });
  it('render sends the prayers page home when off', () => {
    const src = extractFn(loadIndexHtml(), 'render');
    expect(src).toMatch(/p === 'prayers' && !_prayersOn\(\)/);
  });
  it('_prefetch drops /prayers when off', () => {
    const calls: string[][] = [];
    (globalThis as any).__c = calls;
    const mk = (on: boolean) => loadFns(['_prefetch'], `const S = { user: { role: 'admin' } }; const API = { batch: (a) => { globalThis.__c.push(a); return Promise.resolve(); } }; let _prefetchP = null; function _noticesOn() { return false; } function _prayersOn() { return ${on}; }`);
    mk(true)._prefetch();
    const on = calls.flat(); calls.length = 0;
    mk(false)._prefetch();
    expect(on).toContain('/prayers');
    expect(calls.flat()).not.toContain('/prayers');
  });
  it('the MODULE_DISABLED handler refetches /settings, rebuilds the shell when the nav changed, then leaves the prayers page', async () => {
    const log: string[] = [];
    (globalThis as any).__log = log;
    const pre = `let sig = 'a'; let S = { page: 'prayers', settings: { old: 1 } }; let _shellReady = true; let _mdBusy = false;
const Cache = { del: (k) => globalThis.__log.push('del ' + k) };
const API = { get: async (p) => { globalThis.__log.push('get ' + p); sig = 'b'; return { fresh: 1 }; } };
function _navSig() { return sig; } function _initShell() { globalThis.__log.push('shell'); } function go(p) { globalThis.__log.push('go ' + p); }
function __s() { return S; }`;
    const f = loadFns(['_moduleDisabledRefresh'], pre, ['_moduleDisabledRefresh', '__s']);
    await f._moduleDisabledRefresh();
    expect(log).toEqual(['del /settings', 'get /settings', 'shell', 'go home']);
    expect(f.__s().settings).toEqual({ fresh: 1, }); expect(f.__s().page).toBe('prayers');
  });
  it('the API wrapper calls the handler on MODULE_DISABLED from a prayers path', () => {
    const html = loadIndexHtml();
    expect(html).toMatch(/e\.code === 'MODULE_DISABLED'\) _moduleOffHit\(path, err\)/);
    expect(html).toMatch(/function _moduleOffHit\(path, err\) \{[^}]*_moduleDisabledRefresh\(\);/);
  });
  it('the Prayers toggle asks to export first and only turns off on confirm', () => {
    const calls: string[] = [];
    (globalThis as any).__k = calls;
    const pre = `function modal(h) { globalThis.__k.push('modal:' + h); } function closeModal() {}
function _setupSet(p, v) { globalThis.__k.push('set ' + p + '=' + v); } function _prayersOn() { return true; }`;
    const f = loadFns(['_setupPrayersToggle', '_setupPrayersOff'], pre);
    const el = { checked: false };
    f._setupPrayersToggle(el);
    expect(el.checked).toBe(true);
    expect(calls.length).toBe(1);
    expect(calls[0]).toContain('Export prayers first?');
    expect(calls[0]).toContain('exportPrayersCSV()');
    f._setupPrayersToggle({ checked: true });
    expect(calls[1]).toBe('set modules.prayers=true');
    f._setupPrayersOff();
    expect(calls[2]).toBe('set modules.prayers=false');
  });
  it('the Modules card has the toggle; My Connections and the profile hide prayer controls', () => {
    const html = loadIndexHtml();
    expect(html).toContain('_setupPrayersToggle(this)');
    // L4 T7: My Connections is a Students view of plain rows; prayers live on the profile.
    expect(html).toMatch(/\$\{_prayersOn\(\) \? `<button class="btn btn-secondary btn-sm" onclick="openPrayerModal/);
  });
  // L6 AD-X1: the New Year wizard (and its Prayers step) is gone; Start of year has no Prayers row.
});

describe('S2.2 _navSlots', () => {
  const base = (role: string) => {
    const mk = (id: string) => ({ id, ic: id, label: id });
    const a = role === 'leader'
      ? ['home', 'students'] // the Student leader's real base: no Prayers slot, so _navSlots never makes a More
      : ['home', 'at-risk', 'prayers', 'leaders', 'admin', 'trends', 'students'];
    return a.map(mk);
  };
  const run = (role: string, o: { prayers: boolean; bus: boolean; ny: boolean; link?: boolean }) => {
    const pre = `const S = { user: { role: '${role}' } }; function L(k) { return k; } function esc(s) { return String(s); }
function _prayersOn() { return ${o.prayers}; } function _busOn() { return ${o.bus}; } function _nyOn() { return ${o.ny}; } function _linkOn() { return ${!!o.link}; } function _linkAdminOn() { return ${!!o.link && role === 'admin'}; }
function _navItemsBase() { return ${JSON.stringify(base(role))}; }`;
    return loadFns(['moreItems', 'navItems', '_navSlots', 'bottomNavItems', 'quickActionItems'], pre);
  };
  const ids = (xs: any[]) => xs.map((x) => x && x.id);
  // Y5 (controller ruling 2026-10-20): a junior leader has no Setup page, so its slot is always More (Change password).
  // r22 U1 (operator): an oversight's More always holds Import, so its slot is always More too.
  it('a Student leader never gets More (Home, Students, Check-in, New person only)', () => {
    for (const o of [{ prayers: true, bus: true, ny: false }, { prayers: false, bus: false, ny: false }]) expect(ids(run('leader', o).navItems()), JSON.stringify(o)).not.toContain('more');
  });
  it('slot rules hold for quad and oversight: the slot is always More (T4 7 Dec: a quad More holds Birthdays)', () => {
    for (const r of ['quad', 'oversight']) for (const o of [{ prayers: true, bus: true, ny: false }, { prayers: true, bus: false, ny: false }, { prayers: false, bus: true, ny: false },
      { prayers: false, bus: false, ny: true }, { prayers: false, bus: false, ny: false }]) expect(ids(run(r, o).navItems()), r + JSON.stringify(o)).toContain('more');
  });
  for (const role of ['grade', 'admin']) {
    it(`slot rules hold for ${role}`, () => {
      expect(ids(run(role, { prayers: true, bus: true, ny: false }).navItems())).toContain('more');
      const alone = run(role, { prayers: true, bus: false, ny: false }).navItems();
      expect(ids(alone)).toContain('prayers');
      expect(ids(alone)).not.toContain('more');
      const bus = run(role, { prayers: false, bus: true, ny: false }).navItems();
      expect(bus.find((x: any) => x.id === 'bus')).toMatchObject({ id: 'bus', ic: 'bus', label: 'busMinistry' });
      expect(ids(bus)).not.toContain('prayers');
      const ny = run(role, { prayers: false, bus: false, ny: true }).navItems();
      expect(ny.find((x: any) => x.id === 'new-youth')).toMatchObject({ ic: 'plus', label: 'New person', action: 'nyOpen()' });
      expect(ids(run(role, { prayers: false, bus: true, ny: true }).navItems())).toContain('more');
    });
  }
  it('Elvanto link merge: with Prayers off, the link entries count toward More', () => {
    for (const role of ['grade', 'quad', 'oversight', 'admin']) {
      const r = run(role, { prayers: false, bus: false, ny: true, link: true });
      expect(ids(r.navItems())).toContain('more');
      expect(ids(r.moreItems())).not.toContain('prayers');
      if (role !== 'quad') expect(ids(r.moreItems())).toContain('link-checkin'); // T4: a quad has Check-in in the bar
      else expect(ids(r.moreItems())).toContain('birthdays');
    }
  });
  it('no slot: bottom bar drops to 4 and the quick actions do not move up', () => {
    const withSlot = run('admin', { prayers: true, bus: false, ny: false });
    const none = run('admin', { prayers: false, bus: false, ny: false });
    expect(none._navSlots()[2]).toBeNull();
    expect(ids(none.bottomNavItems())).toEqual(['home', 'at-risk', 'leaders', 'admin']);
    expect(none.quickActionItems()).toEqual(withSlot.quickActionItems());
    expect(run('grade', { prayers: false, bus: false, ny: false }).bottomNavItems()).toHaveLength(4); // Y5: a leader keeps More instead
  });
});


describe('S2.4 service worker', () => {
  it('CACHE moved off ysc-v89', () => {
    const sw = readFileSync(join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8');
    expect(sw).not.toMatch(/CACHE\s*=\s*'ysc-v89'/);
    expect(sw).toMatch(/CACHE\s*=\s*'ysc-v\d+'/);
  });
});
