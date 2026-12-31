// Login activity: signed-in phones and Remove (0080). Fictional data.
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const NAMES = ['esc', '_loginActivityBodyHtml', '_laFilterUsers', '_laOrder', '_laGroup', '_laLastMs', '_laLoginsLast30', '_laFmtBrisbane', '_laRelTime',
  '_laLeadOpen', '_phWhen', '_phRow', '_laAccPaint', '_phLoad', '_phRemove'];
const E = () => (globalThis as any).__ph;
const load = () => {
  (globalThis as any).__ph = { modals: [], asks: [], dels: [], toasts: [], answer: true, fail: null, list: [], hold: null, paints: 0, rows: [] };
  return loadFns(NAMES, `var E = globalThis.__ph; var S = {}; var _laPhones = [], _phGone = new Set(), _laMode = 'all', _laLead = null;
    ${HTML.match(/^const LA_ALERTS = \{[\s\S]*?^\};/m)![0]}
    ${HTML.match(/^const _laQuiet = .*$/m)![0]}
    var _adminData = { users: [] }; var roleBadgeInner = (u) => u.role; var quadLabel = (q) => q; var modal = (h) => E.modals.push(h);
    var toastErr = (m) => E.toasts.push(m);
    var _lkAsk = async (...a) => { E.asks.push(a); return E.answer; };
    var API = { fresh: async (p) => { const l = E.list; if (E.hold) await E.hold; if (E.fail) throw new Error(E.fail); return l; }, del: async (p) => { E.dels.push(p); if (E.fail) throw Object.assign(new Error(E.fail), { status: E.status }); return { ok: true }; } };
    var acc = { set innerHTML(h) { E.paints++; E.html = h; E.rows = [...h.matchAll(/<details class="la-row" data-u="([^"]*)"/g)].map((m) => ({ dataset: { u: m[1] }, open: false })); }, querySelectorAll: () => E.rows };
    var document = { getElementById: (id) => (id === 'la-acc' ? acc : null) };
    var set = (o) => { if (o.phones) _laPhones = o.phones; if (o.mode) _laMode = o.mode; if (o.users) _adminData.users = o.users; if (o.lead) _laLead = o.lead; };
    var phones = () => _laPhones;`, [...NAMES, 'set', 'phones']);
};
const ago = (h: number) => new Date(Date.now() - h * 36e5).toISOString();
const user = (id: string, role: string, o: Record<string, unknown> = {}) => ({ id, displayName: id, role, status: 'active', loginHistory: [ago(2)], loginDevices: [], ...o });
const ph = (id: string, userId: string, o: Record<string, unknown> = {}) =>
  ({ id, userId, login: 'Junior Girls', leaderId: null, leaderName: null, label: 'iPhone · Safari', signedInAt: ago(50), lastUsedAt: ago(2), ...o });
const USERS = [user('admin', 'admin'), user('girls', 'quad'), user('guys', 'quad'), user('dee', 'leader'), user('new', 'leader', { loginHistory: [] })];
const removes = (h: string) => [...h.matchAll(/onclick="_phRemove\('([^']*)'\)"/g)].map((m) => m[1]);
const opened = () => E().rows.filter((r: any) => r.open).map((r: any) => r.dataset.u);
const openRow = (u: string) => { E().rows.find((r: any) => r.dataset.u === u).open = true; };
const row = (h: string, name: string) => h.split('<details').find((x) => x.includes(`class="la-name">${name}<`)) ?? '';

describe("a leader's sheet", () => {
  const lead = { leaders: [{ id: 'L1', name: 'Casey Sample', quad: 'g79', students: 6, picked: true, last: ago(2), alerts: 'on', phones: [{ label: 'Old · Device', login: 'Junior Girls', last: ago(2) }] }] };
  const open = (phones: unknown[]) => { const f = load(); f.set({ lead, phones }); f._laLeadOpen('L1'); return E().modals[0] as string; };

  it("lists only that leader's signed-in phones, each with a small Remove, in place of the plain rows", () => {
    const h = open([ph('p1', 'girls', { leaderId: 'L1', leaderName: 'Casey Sample' }), ph('p2', 'girls', { leaderId: 'L2' }), ph('p3', 'girls')]);
    expect(removes(h)).toEqual(['p1']);
    expect(h).toContain('<div class="aw-row ph-sheet"><span class="aw-l">iPhone · Safari</span><span class="aw-s"><span>Junior Girls</span><span>&nbsp;· 2h ago</span></span><button type="button" class="btn btn-sm btn-secondary" aria-label="Remove iPhone · Safari, Junior Girls · 2h ago"');
    expect(h).not.toContain('Old · Device');
  });
  it("with none signed in, today's rows stay", () => {
    const h = open([ph('p2', 'girls', { leaderId: 'L2' })]);
    expect(h).toContain('Old · Device');
    expect(removes(h)).toEqual([]);
  });
});

describe('Accounts', () => {
  const PHONES = [ph('p1', 'girls', { leaderName: 'Casey Sample' }), ph('p2', 'girls', { label: 'Android · Chrome', lastUsedAt: ago(24 * 40) }),
    ph('p3', 'admin'), ph('p4', 'dee', { leaderName: 'Dee Sample' })];
  const body = (phones: unknown[], mode = 'all') => { const f = load(); f.set({ phones, mode }); return f._loginActivityBodyHtml(USERS) as string; };

  it("a Signed in block above Devices lists that login's phones, with no year on an older date", () => {
    const h = row(body(PHONES), 'girls');
    expect(h).toContain('<b>Signed in</b><div><div class="aw-row"><span class="aw-l">iPhone · Safari · Casey Sample</span><span class="aw-s">2h ago</span>');
    expect(h).toContain('aria-label="Remove iPhone · Safari · Casey Sample, 2h ago"');
    expect(h.indexOf('<b>Signed in</b>')).toBeLessThan(h.indexOf('>Devices</b>'));
    expect(removes(h)).toEqual(['p1', 'p2']);
    expect(h).toMatch(/aria-label="Remove Android · Chrome, \d{1,2} [A-Z][a-z]{2}"/);
    expect(row(body(PHONES), 'new')).not.toContain('Signed in');
  });
  it('every signed-in phone has a Remove button', () => {
    expect(removes(body(PHONES)).sort()).toEqual(['p1', 'p2', 'p3', 'p4']);
  });
  it('a Junior/Senior login is listed only while it has a signed-in phone; the counts stay personal', () => {
    const none = body([]), some = body(PHONES);
    expect([row(none, 'girls'), row(none, 'guys'), row(some, 'guys')]).toEqual(['', '', '']);
    expect(row(some, 'girls')).not.toBe('');
    for (const h of [none, some]) expect(h).toContain('1 of 3 accounts never logged in · 1 quiet for 30+ days');
    for (const mode of ['never', 'quiet']) expect(row(body(PHONES, mode), 'girls'), mode).toBe('');
  });
  it('escapes every name and label, the aria-label too', () => {
    const bad = '<img src=x onerror=a()>"\'';
    const phones = [ph('p1', 'girls', { label: bad, leaderName: bad, leaderId: 'L1', login: bad })];
    const f = load();
    f.set({ phones, lead: { leaders: [{ id: 'L1', name: 'Casey Sample', quad: 'g79', students: 1, picked: true, last: ago(2), alerts: 'on', phones: [] }] } });
    f._laLeadOpen('L1');
    for (const h of [f._loginActivityBodyHtml(USERS) as string, E().modals[0] as string]) {
      expect(h).not.toContain('<img');
      expect(h).toContain('aria-label="Remove &lt;img src=x onerror=a()&gt;&quot;&#39;');
    }
  });
});

describe('Remove', () => {
  const start = () => { const f = load(); f.set({ users: USERS, phones: [ph('p1', 'girls', { leaderName: 'Casey Sample' }), ph('p2', 'girls')] }); return f; };

  it('asks once, deletes, redraws without the phone and leaves the account open', async () => {
    const f = start();
    f._laAccPaint(); openRow('girls');
    await f._phRemove('p1');
    expect(E().asks).toEqual([['iPhone · Safari · Casey Sample', 'Remove', 'Cancel', 'Remove this phone?']]);
    expect(E().dels).toEqual(['/admin/phones/p1']);
    expect(removes(E().html)).toEqual(['p2']);
    expect(opened()).toEqual(['girls']);
  });
  it('with no leader picked, the question names the login', async () => {
    const f = start();
    await f._phRemove('p2');
    expect(E().asks[0][0]).toBe('iPhone · Safari · Junior Girls');
  });
  it('Cancel changes nothing', async () => {
    const f = start();
    E().answer = false;
    await f._phRemove('p1');
    expect([E().dels, E().paints, f.phones().length]).toEqual([[], 0, 2]);
  });
  it('a phone that is already gone (404) is taken off the list with no error', async () => {
    const f = start();
    Object.assign(E(), { fail: 'Phone not found', status: 404 });
    await f._phRemove('p1');
    expect([E().toasts, f.phones().map((x: any) => x.id)]).toEqual([[], ['p2']]);
  });
  it("a failed Remove shows the app's usual error and leaves the row", async () => {
    const f = start();
    E().fail = "Can't reach the server";
    await f._phRemove('p1');
    expect([E().toasts, E().paints, f.phones().length]).toEqual([["Can't reach the server"], 0, 2]);
  });
});

describe('loading the list', () => {
  it('a list asked for before a Remove does not bring the removed phone back', async () => {
    const f = load();
    let go!: () => void;
    f.set({ users: USERS, phones: [ph('p1', 'girls'), ph('p2', 'girls')] });
    E().list = [ph('p1', 'girls'), ph('p2', 'girls'), ph('p3', 'admin')];
    E().hold = new Promise<void>((r) => { go = r; });
    const p = f._phLoad();
    await f._phRemove('p1');
    go(); await p;
    expect(f.phones().map((x: any) => x.id)).toEqual(['p2', 'p3']);
    expect(removes(E().html).sort()).toEqual(['p2', 'p3']);
  });
  it('accounts opened before the list arrives stay open', async () => {
    const f = load();
    f.set({ users: USERS });
    f._laAccPaint(); openRow('dee');
    E().list = [ph('p1', 'girls')];
    await f._phLoad();
    expect([E().paints, opened()]).toEqual([2, ['dee']]);
  });
  it('paints Accounts when the list changes, and not again for the same list (an opened account stays open)', async () => {
    const f = load();
    f.set({ users: USERS });
    E().list = [ph('p1', 'girls')];
    await f._phLoad();
    await f._phLoad();
    expect([E().paints, removes(E().html)]).toEqual([1, ['p1']]);
  });
  it('a failed load says so', async () => {
    const f = load();
    E().fail = 'x';
    await f._phLoad();
    expect(E().toasts).toEqual(["Couldn't load the signed-in phones."]);
  });
  it('the Login activity tab loads it, and Accounts has the box it paints', () => {
    expect(HTML).toMatch(/^let _laPhones = \[\];/m);
    expect(extractFn(HTML, 'renderAdminView')).toContain("if (_adminTab === 'loginActivity') { _phLoad(); if (_laView === 'leaders') _laLeadLoad(); }");
    expect(extractFn(HTML, '_laTabHtml')).toContain('<div id="la-acc">${_loginActivityBodyHtml(users)}</div>');
  });
});
