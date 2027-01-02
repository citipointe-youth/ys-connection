// L4 T8 (HC-X1 nav, AD-?6 B, HC-?7 D): one Students tab, Setup is Connect, old routes redirect, Notices out of a quad's More.
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml();
function nav(user: any, checkin = false, prayers = true) {
  (globalThis as any).__l4u = user;
  (globalThis as any).__l4ci = checkin;
  (globalThis as any).__l4pr = prayers;
  return loadFns(['_navItemsBase', 'moreItems', '_navSlots', 'navItems'], `
    var S = { user: globalThis.__l4u, settings: { ministryConfig: { modules: { notices: 'on', idChecks: 'off' } } } };
    function _prayersOn() { return !!globalThis.__l4pr; } function _busOn() { return false; } function _nyOn() { return false; }
    function _linkOn(f) { return !!globalThis.__l4ci && f === 'checkin'; } function _canImport() { return true; } function L(k) { return k; }
    function _isQO(u) { return u.role === 'oversight' && !!u.quad; } function _seesAll(u) { return u.role === 'admin' || (u.role === 'oversight' && !u.quad); }
  `, ['_navItemsBase', 'moreItems', 'navItems']);
}
const ROLES = [{ id: 'a', role: 'admin' }, { id: 'o', role: 'oversight' }, { id: 'q', role: 'quad', quad: 'g79' }, { id: 'l', role: 'leader', leaderId: 'L1' }];

describe('L4 T8 nav', () => {
  it('one Students tab per role', () => {
    for (const u of ROLES) {
      const ids = nav(u)._navItemsBase(u).map((i: any) => i.id).filter((id: string) => ['students', 'at-risk', 'my-students'].includes(id));
      expect(ids, u.role).toEqual(['students']);
    }
  });
  it('Students sits second for every role, the Student leader included', () => {
    for (const u of ROLES) {
      const ids = nav(u)._navItemsBase(u).map((i: any) => i.id);
      expect(ids.indexOf('students'), u.role).toBe(1);
    }
    expect(nav(ROLES[3])._navItemsBase(ROLES[3]).map((i: any) => i.id)).toEqual(['home', 'students']);
  });
  it('Connect label', () => {
    for (const u of ROLES.slice(0, 3)) {
      const it2 = nav(u)._navItemsBase(u).find((i: any) => i.id === 'leaders');
      expect(it2.label).toBe('Connect');
      expect(it2.mbl).toBe('Connect');
    }
  });
  it('IA-105: every nav page is reachable on a phone (bottom 5, More, or the Home Birthdays See all) for quad and quad oversight', () => {
    // The quad Home branch (quad and quad oversight) puts a See all under its Birthdays card.
    const home = extractFn(html, '_renderHomeInner');
    const quadBranch = home.slice(home.indexOf('if (quad) {'), home.indexOf('Connection by grade'));
    expect(quadBranch).toContain(`aria-label="See all birthdays" onclick="go('birthdays')">See all</button>`);
    expect(nav(ROLES[2]).navItems().every((i: any) => i.id !== 'more')).toBe(true); // a quad login has no More, so all of its nav is in the bar
    for (const u of [{ id: 'qo', role: 'oversight', quad: 'g79' }]) {
      const f = nav(u);
      const phone = new Set<string>(f.navItems().slice(0, 5).map((i: any) => i.id));
      for (const m of f.moreItems()) phone.add(m.id);
      phone.add('birthdays'); // the Home See all
      for (const i of f._navItemsBase(u)) expect(phone.has(i.id) || (i.id === 'prayers' && phone.has('more')), u.role + ':' + i.id).toBe(true);
      expect(f.moreItems().map((m: any) => m.id)).not.toContain('birthdays');
    }
  });
  it('2 Jan 2027: a quad login (not quad oversight) bar is Home, Students, Check-in, Connect, Prayers; no More', () => {
    const f = nav(ROLES[2], true);
    expect(f.navItems().slice(0, 5).map((i: any) => i.id)).toEqual(['home', 'students', 'link-checkin', 'leaders', 'prayers']);
    expect(f.navItems()).toHaveLength(5);
  });
  it('2 Jan 2027: with Prayers off the quad bar is exactly four buttons, sharing the width', () => {
    const f = nav(ROLES[2], true, false);
    expect(f.navItems().map((i: any) => i.id)).toEqual(['home', 'students', 'link-checkin', 'leaders']);
    expect(html).toMatch(/\.bot-nav>button\{[^}]*flex:1/);
  });
  it('with Check-in off the quad middle slot is Trends; still no More', () => {
    const f = nav(ROLES[2], false);
    expect(f.navItems().slice(0, 5).map((i: any) => i.id)).toEqual(['home', 'students', 'trends', 'leaders', 'prayers']);
  });
  it('T4: quad oversight, leader and admin navs are unchanged (the Student leader is Home, Students, Check-in)', () => {
    const qo = { id: 'qo', role: 'oversight', quad: 'g79' };
    expect(nav(qo, true)._navItemsBase(qo).map((i: any) => i.id)).toEqual(['home', 'students', 'prayers', 'trends', 'leaders', 'birthdays']);
    expect(nav(ROLES[3], true)._navItemsBase(ROLES[3]).map((i: any) => i.id)).toEqual(['home', 'students', 'link-checkin']);
    expect(nav(ROLES[0], true)._navItemsBase(ROLES[0]).slice(0, 5).map((i: any) => i.id)).toEqual(['home', 'students', 'prayers', 'leaders', 'admin']);
  });
  it('2 Jan 2027: a quad Home draws both by-grade cards only while the pick is All', () => {
    const home = extractFn(html, '_renderHomeInner');
    expect(home).toContain("${gs ? '' : _homeAttTbl(");
    expect(home).toContain('const vg = gs ? [] : (stats');
  });
  it('quad has no Notices in More', () => {
    expect(nav(ROLES[2]).moreItems().map((m: any) => m.id)).not.toContain('notices');
    expect(nav(ROLES[0]).moreItems().map((m: any) => m.id)).toContain('notices');
    expect(extractFn(html, 'render')).toContain("p === 'notices' && (!_noticesOn() || !_noticeSender())");
  });
  it('old routes redirect with view; leader can open students', () => {
    const r = extractFn(html, 'render');
    expect(r).toContain("p==='my-students' || p==='at-risk'");
    expect(r).toContain("p === 'at-risk' ? 'health' : 'mine'");
    expect(r).toMatch(/S\.user\.role === 'leader' && !\['home','students','prayers'/); // the Student leader's page guard (bus and link-groups bounce Home)
    expect(extractFn(html, 'go')).not.toContain('_arNameFilter');
  });
});
