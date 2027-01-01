// L2-SPA: contact line, contact dot, DNC routing, No consent mark (Tasks 1, 2, 3, 5, 6).
import './helpers/clock-2026';
import { beforeEach, describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const STYLE = loadIndexHtml().match(/<style>([\s\S]*?)<\/style>/)![1];

describe('L2-SPA T1 shared CSS', () => {
  it('style block defines ct-line, ct-dot and its four tones, pe-row', () => {
    for (const c of ['ct-line', 'ct-dot', 'ct-ok', 'ct-wait', 'ct-none', 'ct-dnc', 'pe-row']) {
      expect(STYLE, c).toMatch(new RegExp(`\\.${c}\\b[^{]*\\{`));
    }
    expect(STYLE).not.toMatch(/\.pe-row\{[^}]*min-height:44px/); // 6 Dec: compact UI, no 44 px
  });
});

// ---- Task 2: contact line on the profile (8.1; CH-X3, CH-?5 B, I-2 gap 4) ----

function cl(role = 'leader') {
  const f = loadFns(['esc', 'fmtDay', '_lkDay', 'icS', '_contactLineHtml'],
    `var S = { user: { role: ${JSON.stringify(role)} } }; const IC = {};`, ['_contactLineHtml']);
  return (c: any) => f._contactLineHtml(c === undefined ? {} : { contactDetail: c });
}
const C0 = { until: null, consentOn: null, notReceivedOn: null, dncSince: null, asOf: '2026-12-04T20:30:00Z', stale: false, byName: false };

describe('L2-SPA T2 contact line', () => {
  it('contact line: ok', () => expect(cl()({ ...C0, state: 'ok' })).toContain('OK to contact · as of Sat 5 Dec'));
  it('contact line: assumed', () => expect(cl()({ ...C0, state: 'assumed' })).toContain('OK to contact · assumed (no parent reply) · as of'));
  it('contact line: waiting with until', () => expect(cl()({ ...C0, state: 'waiting', until: '2026-12-11' })).toContain('Consent week: wait until Fri 11 Dec'));
  it('contact line: waiting without until (new person)', () => expect(cl()({ ...C0, state: 'waiting' })).toContain('New person: wait for consent · as of'));
  it('contact line: unmarked', () => expect(cl()({ ...C0, state: 'unmarked' })).toContain('No consent mark yet. Ask the admin. · as of'));
  it('asOf + stale suffix; the site day (not the UTC day) of a timestamp', () => {
    const h = cl()({ ...C0, state: 'ok', stale: true });
    expect(h).toContain('as of Sat 5 Dec (may be out of date)');
    expect(h).toContain('class="ct-line"');
  });
  it('no asOf: no suffix', () => expect(cl()({ ...C0, state: 'ok', asOf: null })).not.toContain('as of'));
  it('contact line: dnc for admin shows since + byName link to Matching', () => {
    const h = cl('admin')({ ...C0, state: 'dnc', dncSince: '2026-12-04T20:30:00Z', byName: true });
    expect(h).toContain('since Sat 5 Dec');
    expect(h).toContain('Matched by name: link them in Matching');
    expect(h).toContain("go('link-admin')");
  });
  it('contact line: dnc for oversight shows since + plain byName text', () => {
    const h = cl('oversight')({ ...C0, state: 'dnc', dncSince: '2026-12-04T20:30:00Z', byName: true });
    expect(h).toContain('since Sat 5 Dec');
    expect(h).toContain('Matched by name: link them in Matching');
    expect(h).not.toContain('go(');
  });
  it('contact line: dnc for a leader shows neither', () => {
    expect(cl('leader')({ ...C0, state: 'dnc', dncSince: '2026-12-04T20:30:00Z', byName: true })).toBe('');
    expect(cl('quad')({ ...C0, state: 'dnc', dncSince: '2026-12-04T20:30:00Z', byName: true })).toBe('');
  });
  it('missing contactDetail (old server) draws nothing', () => expect(cl()(undefined)).toBe(''));
  it('escapes a hostile asOf', () => {
    const h = cl()({ ...C0, state: 'ok', asOf: '<b>x</b>' });
    expect(h).not.toContain('<b>');
  });
  it('profile body calls _contactLineHtml, never consentLine', () => {
    const body = extractFn(loadIndexHtml(), '_sdBodyHtml');
    expect(body).toContain('${_contactLineHtml(s)}');
    expect(body).not.toContain('consentLine(');
    expect(loadIndexHtml()).not.toMatch(/function consentLine\(/);
  });
});

// ---- Task 3: contact dot on Search and My connections rows (8.1) ----
const ROW_PRE = `var S = { user: { role: 'leader' } }; const IC = {};
  function L(k) { return k; } function _lifegroupsOn() { return true; } function _lgAbbr() { return 'LG'; }
  function _streamQual() { return ''; } function _isBirthdayInWeek() { return false; }`;
const dotF = () => loadFns(['esc', 'icS', 'dncChip', '_contactDot', 'studentRow'], ROW_PRE, ['_contactDot', 'studentRow']);
const ROW = { id: 's1', firstName: 'Sample', lastName: 'Dummyton', svcAttended: 1, svcTotal: 2, prevSvcAttended: 0, prevSvcTotal: 0, grpAttended: 0, grpTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0 };

describe('L2-SPA T3 contact dot', () => {
  it('T5: waiting (amber) and dnc (red) draw a dot; ok, assumed and unmarked draw none', () => {
    const { _contactDot } = dotF();
    const want: Record<string, [string, string]> = { waiting: ['ct-wait', 'Consent week'], dnc: ['ct-dnc', 'Do not contact'] };
    for (const [v, [cls, label]] of Object.entries(want)) {
      expect(_contactDot(v)).toBe(`<span class="ct-dot ${cls}" role="img" aria-label="${label}"></span>`);
    }
    for (const v of ['ok', 'assumed', 'unmarked']) expect(_contactDot(v), v).toBe('');
  });
  it('missing or unknown -> nothing', () => {
    const { _contactDot } = dotF();
    expect(_contactDot(undefined)).toBe('');
    expect(_contactDot('later')).toBe('');
  });
  it('a dnc row (Search, line mode) holds L4 chip and the dot, dot before the name', () => {
    const h = dotF().studentRow({ ...ROW, dnc: true, contact: 'dnc' }, 'line');
    expect(h).toContain('DO NOT CONTACT');
    expect(h).toContain('ct-dot ct-dnc');
    expect(h).toMatch(/ct-dnc[^>]*><\/span>Sample Dummyton/);
  });
  it('a My connections row (two-line mode) holds the dot', () => {
    expect(dotF().studentRow({ ...ROW, contact: 'waiting' }, 'reason')).toContain('ct-dot ct-wait');
  });
});

// ---- Task 5: DNC notice taps and pushes open the right list (T-2) ----
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function nav(list: any[] = []) {
  (globalThis as any).__l2n = { calls: [] as any[], list };
  return loadFns(['esc', '_navRoute', '_bdayList', '_bellTarget', '_bellTap'], `
    var E = globalThis.__l2n; var _bell = { rows: [], shown: [] };
    var location = { search: '', pathname: '/' }; var history = { replaceState() {} };
    var API = { get: async () => E.list };
    function _stuOpen(id) { E.calls.push(['stu', id]); }
    function _lgremOpen() { E.calls.push(['lgrem']); } function _cwOpen() { E.calls.push(['cw']); }
    function go(p) { E.calls.push(['go', p]); }
    function toast(t) { E.calls.push(['toast', t]); } function toastErr(t) { E.calls.push(['toastErr', t]); }
    function showStudentDetail(id) { E.calls.push(['detail', id]); }
    function modal(h) { E.calls.push(['modal', h]); } function closeModal() { E.calls.push(['close']); }
    var window = {};
  `, ['_navRoute', '_bdayList', '_bellTarget', '_bellTap', '_bell', 'E']);
}
const flushT5 = () => new Promise((r) => setTimeout(r, 0));
const kid = (n: number) => ({ id: U(n), firstName: 'Sample', lastName: 'Dummyton' + n });

describe('L2-SPA T5 DNC routing', () => {
  it('dnclift with 3 ids opens a "Do not contact lifted" list', async () => {
    const f = nav([kid(1), kid(2), kid(3)]);
    expect(f._navRoute({ screen: 'dnclift', ids: [U(1), U(2), U(3)] })).toBe(true);
    await flushT5();
    const m = f.E.calls.find((c: any[]) => c[0] === 'modal');
    expect(m[1]).toContain('Do not contact lifted');
    expect(m[1]).not.toContain('Birthdays today');
  });
  it('dnc with 2 ids opens a "Do not contact" list', async () => {
    const f = nav([kid(1), kid(2)]);
    f._navRoute({ screen: 'dnc', ids: `${U(1)},${U(2)}` });
    await flushT5();
    expect(f.E.calls.find((c: any[]) => c[0] === 'modal')[1]).toContain('<div class="mo-title">Do not contact</div>');
  });
  it('1 id opens the student', () => {
    const f = nav();
    f._navRoute({ screen: 'dnc', ids: [U(4)] });
    expect(f.E.calls).toEqual([['stu', U(4)]]);
  });
  it('11 ids are rejected as today (notices)', () => {
    const f = nav();
    expect(f._navRoute({ screen: 'dnclift', ids: Array.from({ length: 11 }, (_, i) => U(i + 1)) })).toBe(false);
    expect(f.E.calls).toEqual([['go', 'notices']]);
  });
  it('none visible -> "These students aren\'t on this login." for a DNC title', async () => {
    const f = nav([]);
    await f._bdayList([U(1), U(2)], 'Do not contact');
    expect(f.E.calls).toEqual([['toast', "These students aren't on this login."]]);
  });
  it("screen:'student' (birthday push, old DNC push) still titles Birthdays today", async () => {
    const f = nav([kid(1), kid(2)]);
    f._navRoute({ screen: 'student', ids: [U(1), U(2)] });
    await flushT5();
    expect(f.E.calls.find((c: any[]) => c[0] === 'modal')[1]).toContain('Birthdays today');
    const g = nav([]);
    await g._bdayList([U(1)]);
    expect(g.E.calls).toEqual([['toast', "Today's birthdays aren't on this login."]]);
  });
  it('bell dnc_lift row with ref a,b routes to the lift list', async () => {
    const f = nav([kid(1), kid(2)]);
    f._bell.shown = [{ id: 'n1', kind: 'dnc_lift', ref: `${U(1)},${U(2)}` }];
    expect(f._bellTarget(f._bell.shown[0])).toBe(true);
    f._bellTap(0);
    await flushT5();
    expect(f.E.calls[0]).toEqual(['close']);
    expect(f.E.calls.find((c: any[]) => c[0] === 'modal')[1]).toContain('Do not contact lifted');
  });
  it('bell dnc row with one id opens the student', () => {
    const f = nav();
    f._bell.shown = [{ id: 'n2', kind: 'dnc', ref: U(9) }];
    f._bellTap(0);
    expect(f.E.calls).toEqual([['close'], ['stu', U(9)]]);
  });
  it('bell dnc_lift row with ref null has no tap (never String(null))', () => {
    const f = nav();
    expect(f._bellTarget({ kind: 'dnc_lift', ref: null })).toBe(false);
    f._bell.shown = [{ id: 'n3', kind: 'dnc_lift', ref: null }];
    f._bellTap(0);
    expect(f.E.calls).toEqual([]);
  });
});

// ---- Task 6: "No consent mark (n)" section and the hide switch (7, I-3) ----
const AT = '2026-12-05T01:00:00.000Z';
function nc(o: { role?: string; patch?: (p: string, b: any) => Promise<any> } = {}) {
  (globalThis as any).__l2c = { patches: [] as any[], gets: [] as string[], opened: [] as string[], errs: [] as any[], els: {} as Record<string, any>, renders: 0 };
  return loadFns(['esc', 'icS', '_icJs', 'busy', '_ncGroups', '_ncCur', '_ncLink', '_ncName', '_ncCsvRows', '_ncExport', 'rowsToCsv', '_ncMarkHtml', '_ncHideSave', '_ncMarkLoad', '_ncPaint'], `
    function _siteDay() { return '2026-12-24'; } function _downloadText(...a) { E.dl = a; }
    var E = globalThis.__l2c; const IC = {};
    var S = { user: { role: ${JSON.stringify(o.role ?? 'admin')} }, settings: null };
    var _adminData = { settings: { updatedAt: '${AT}', ministryConfig: { hideUnmarkedPhones: false, elvanto: { baseUrl: 'https://x.elvanto.com.au' } } } };
    var __patch = globalThis.__l2cPatch;
    var API = { patch: (p, b) => { E.patches.push([p, JSON.parse(JSON.stringify(b))]); return __patch(p, b); }, get: async (p) => { E.gets.push(p); return E.list || []; } };
    var Cache = { del() {} };
    function renderAdmin() { E.renders++; }
    var _aw = { nc: null, ncG: null }; function _awPaint() { E.aw = (E.aw || 0) + 1; }
    var document = { getElementById: (id) => E.els[id] || null, createElement: () => ({ className: '', textContent: '', setAttribute() {} }) };
  `, ['_ncMarkHtml', '_ncHideSave', '_ncMarkLoad', '_ncExport', '_aw', 'S', '_adminData', 'E']);
}
function btnEl() {
  const b: any = { innerHTML: '', attrs: {}, after: [] as any[], setAttribute(k: string, v: string) { this.attrs[k] = v; }, removeAttribute(k: string) { delete this.attrs[k]; },
    nextElementSibling: null, insertAdjacentElement(_w: string, el: any) { this.after.push(el); } };
  return b;
}
const stu = (n: number, extra: any = {}) => ({ id: U(n), firstName: 'Sample', lastName: 'Codeman' + n, gender: 'female', grade: 9, contact: 'unmarked', elvantoId: U(100 + n), ...extra });

describe('L2-SPA T6 No consent mark', () => {
  beforeEach(() => { (globalThis as any).__l2cPatch = async (_p: string, b: any) => ({ updatedAt: '2026-12-05T02:00:00.000Z', ministryConfig: b.ministryConfig }); });
  it('non-admin draws nothing', () => {
    for (const role of ['oversight', 'quad', 'leader']) expect(nc({ role })._ncMarkHtml([stu(1)], nc()._adminData.settings)).toBe('');
  });
  it('n = 0 draws nothing', () => expect(nc()._ncMarkHtml([stu(1, { contact: 'ok' })], {})).toBe(''));
  // Admin health round (10 Dec 2026): the No consent mark sheet: counts line, the switch, one chip per group, no folds.
  it('3 unmarked of 5 -> the sheet says 3 to do, with no folds', () => {
    const f = nc();
    const h = f._ncMarkHtml([stu(1), stu(2), stu(3), stu(4, { contact: 'ok' }), stu(5, { contact: 'dnc' })], f._adminData.settings);
    expect(h).toContain('3 to do · 0 no action needed');
    expect(h).not.toContain('<details');
    expect(h).toContain('Hide phones with no consent mark');
    expect(h).not.toContain('min-height:44px'); // 6 Dec: compact UI
  });
  it('60 -> 50 tiles + and 10 more', () => {
    const f = nc();
    const h = f._ncMarkHtml(Array.from({ length: 60 }, (_, i) => stu(i + 1)), f._adminData.settings);
    expect((h.match(/Open in YS/g) || []).length).toBe(50);
    expect(h).toContain('and 10 more');
  });
  it('Open in Elvanto href built and escaped; omitted for a blank baseUrl or no elvantoId', () => {
    const f = nc();
    const h = f._ncMarkHtml([stu(1, { elvantoId: 'a&b' })], f._adminData.settings);
    expect(h).toContain('href="https://x.elvanto.com.au/admin/people/person/?id=a%26b"');
    expect(h).toContain('target="_blank" rel="noopener"');
    expect(f._ncMarkHtml([stu(1)], { ministryConfig: { elvanto: { baseUrl: '' } } })).not.toContain('Open in Elvanto');
    expect(f._ncMarkHtml([stu(1, { elvantoId: null })], f._adminData.settings)).not.toContain('Open in Elvanto');
  });
  it('no phone text on tiles even when the item carries them', () => {
    const f = nc();
    const h = f._ncMarkHtml([stu(1, { mobile: '0400000021', parentPhone: '0400000022', parentName: 'Pat Codeman' })], f._adminData.settings);
    expect(h).not.toContain('0400000021'); expect(h).not.toContain('0400000022'); expect(h).not.toContain('Pat Codeman');
    expect(h).toContain('Sample Codeman1');
  });
  it('switch save body deep-equals { ministryConfig: { hideUnmarkedPhones }, expectUpdatedAt }; reply stored; Saved tick', async () => {
    const f = nc(), b = btnEl();
    await f._ncHideSave(b, true);
    expect(f.E.patches).toEqual([['/settings', { ministryConfig: { hideUnmarkedPhones: true }, expectUpdatedAt: AT }]]);
    expect(f._adminData.settings.updatedAt).toBe('2026-12-05T02:00:00.000Z');
    expect(f.S.settings.updatedAt).toBe('2026-12-05T02:00:00.000Z');
    expect(b.innerHTML).toContain('Saved');
  });
  it('409 draws the server text and a Reload button; no Saved tick', async () => {
    (globalThis as any).__l2cPatch = async () => { const e: any = new Error('Setup changed on another device. Reload.'); e.status = 409; throw e; };
    const f = nc(), b = btnEl();
    f.E.els['nc-hide-err'] = { innerHTML: '' };
    await f._ncHideSave(b, true);
    expect(b.innerHTML).not.toContain('Saved');
    expect(b.after.map((x: any) => x.textContent).join()).toContain('Setup changed on another device. Reload.');
    expect(f.E.els['nc-hide-err'].innerHTML).toContain('Reload');
  });
  it('_ncMarkLoad fills #nc-mark from /students (admin only)', async () => {
    const f = nc();
    f.E.list = [stu(1), stu(2)];
    f.E.els['nc-mark'] = { innerHTML: '' };
    await f._ncMarkLoad();
    expect(f.E.els['nc-mark'].innerHTML).toContain('2 to do · 0 no action needed');
    expect(f.E.gets).toEqual(['/students?nc=1']);
    expect(f.E.aw).toBe(1); // the Is it working? row repaints
  });  it('the Working tab render calls _ncMarkLoad beside renderSystemCheck', () => {
    const v = extractFn(loadIndexHtml(), 'renderAdminView');
    expect(v).toMatch(/renderSystemCheck\(\);\s*_ncMarkLoad\(\);/);
  });
});

// Admin health round (10 Dec 2026): the five rev 30 folds became one dropdown in the sheet (chips until ysc-v231); one group's tiles show at a time.
describe('rev 30 No consent mark groups, Elvanto buttons, profile category', () => {
  const mk = (n: number, bucket: string | null, extra: any = {}) => stu(n, { elvantoId: null, ...(bucket ? { nc: { bucket } } : {}), ...extra });
  const chips = (h: string) => [...h.matchAll(/<option value="[^"]*"[^>]*>([^<]*)<\/option>/g)].map((m) => m[1]);
  const count = (h: string, s: string) => h.split(s).length - 1;
  const html = (rows: any[], cfg?: any, pick?: string) => { const f = nc(); return f._ncMarkHtml(rows, cfg ?? f._adminData.settings, pick) as string; };
  it('groups in order, empty ones hidden; the first group shows; a no-action group says so', () => {
    const rows = [mk(1, 'needsConsent'), mk(2, null), mk(3, 'needsLink'), mk(4, 'inactive'), mk(5, 'notSeen')];
    const h = html(rows);
    expect(h).toContain('3 to do · 2 no action needed');
    expect(chips(h)).toEqual(['Needs consent (2)', 'Needs linking (1)', 'Inactive in Elvanto (1)', 'Not attending (1)']);
    expect(count(h, 'Open in YS')).toBe(2);
    expect(h).not.toContain('<p class="lk-sub">No action needed.</p>');
    expect(h).not.toContain('Leaders (');
    const ina = html(rows, undefined, 'inactive');
    expect(count(ina, 'Open in YS')).toBe(1);
    expect(ina).toContain('No action needed.');
    expect(ina).toContain('Codeman4');
  });
  it('Needs linking has a Link in Matching button only when someone in it has a same-name Elvanto person', () => {
    const go = (nsId?: string, cfg?: any) => html([mk(1, null, { nc: { bucket: 'needsLink', ...(nsId ? { nsId } : {}) } }), mk(2, 'notSeen')], cfg, 'needsLink');
    expect(go(U(300))).toContain("go('link-admin')");
    expect(go()).not.toContain('Link in Matching');
    expect(go(U(300), { ministryConfig: { modules: { liveLink: false } } })).not.toContain('Link in Matching');
    expect(html([mk(1, 'notSeen', { nc: { bucket: 'notSeen', nsId: U(300) } })])).not.toContain('Link in Matching');
  });
  it('a leader group appears with its rows, and counts as no action', () => {
    const h = html([mk(1, 'leader'), mk(2, 'needsConsent')]);
    expect(chips(h)).toContain('Leaders (1)');
    expect(h).toContain('1 to do · 1 no action');
  });
  it('60 rows in one fold -> 50 tiles and "and 10 more"', () => {
    const h = html(Array.from({ length: 60 }, (_, i) => mk(i + 1, 'needsLink')));
    expect(count(h, 'Open in YS')).toBe(50);
    expect(h).toContain('and 10 more');
  });
  it('Elvanto buttons: profile, same name, find by name (escaped), none without an https base', () => {
    expect(html([stu(1, { elvantoId: 'a&b' })])).toContain('href="https://x.elvanto.com.au/admin/people/person/?id=a%26b"');
    expect(html([stu(1, { elvantoId: 'a&b' })])).toContain('>Open in Elvanto<');
    const same = html([mk(1, 'needsLink', { nc: { bucket: 'needsLink', nsId: 'n1' } })]);
    expect(same).toContain('>Same name in Elvanto<');
    expect(same).toContain('?id=n1');
    const find = html([mk(1, 'notSeen', { firstName: 'Sample', lastName: 'Co&deman' })]);
    expect(find).toContain('href="https://x.elvanto.com.au/admin/people/?search=Sample%20Co%26deman"');
    expect(find).toContain('>Find in Elvanto<');
    const none = html([stu(1, { elvantoId: 'a' })], { ministryConfig: { elvanto: { baseUrl: 'http://x' } } });
    expect(none).not.toContain('in Elvanto'); expect(none).not.toContain('Open in Elvanto');
  });
  it('Export: the whole group shown as a CSV (name, gender, grade, Elvanto link), a formula name made safe, no phone; admin only', () => {
    const rows = [mk(1, 'needsConsent'), ...Array.from({ length: 60 }, (_, i) => mk(i + 2, 'needsLink', { mobile: '0400000021', parentPhone: '0400000022' })), mk(70, 'needsLink', { firstName: '=Sample', grade: null, nc: { bucket: 'needsLink', nsId: 'n1' } })];
    const f = nc(); f._aw.nc = rows; f._aw.ncG = 'needsLink'; f._ncExport();
    const [name, csv, mime] = (globalThis as any).__l2c.dl, lines = csv.replace('\ufeff', '').split('\r\n');
    expect([name, mime]).toEqual([`no-consent-mark-needs-linking-${new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Brisbane' }).format(new Date())}.csv`, 'text/csv']);
    expect(lines).toHaveLength(62);
    expect(lines[0]).toBe('"Name","Gender","Grade","Elvanto link"');
    expect(lines[1]).toBe('"Sample Codeman2","female","9","https://x.elvanto.com.au/admin/people/?search=Sample%20Codeman2"');
    expect(lines[61]).toBe('"\'=Sample Codeman70","female","","https://x.elvanto.com.au/admin/people/person/?id=n1"');
    expect(csv).not.toContain('04000000');
    const l = nc({ role: 'leader' }); l._aw.nc = rows; l._ncExport();
    expect((globalThis as any).__l2c.dl).toBeUndefined();
  });
  it('no 44px heights, no phone text', () => {
    const h = html([mk(1, 'needsConsent', { mobile: '0400000021' })]);
    expect(h).not.toContain('min-height:44px'); expect(h).not.toContain('0400000021');
  });
  it('profile line shows the Elvanto category to admin and oversight only, escaped, in unmarked and dnc', () => {
    const cat = '<b>Inactive</b>';
    for (const r of ['admin', 'oversight']) for (const state of ['unmarked', 'dnc'])
      expect(cl(r)({ ...C0, state, category: cat })).toContain('Elvanto: &lt;b&gt;Inactive&lt;/b&gt;');
    for (const r of ['quad', 'leader']) expect(cl(r)({ ...C0, state: 'unmarked', category: cat })).not.toContain('Elvanto:');
    expect(cl('admin')({ ...C0, state: 'ok', category: null })).not.toContain('Elvanto:');
  });
});
