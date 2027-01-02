// Rev 32 (admin handover Y1-7) + admin health round (10 Dec 2026): Admin > Is it working?, run from the REAL page source.
// _ahRows = the console's health rows (full sentence + short state); _awHtml = the page: headline, Needs you, Health, Tonight, More.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';
import { BACKUP_STALE_MS, FRIDAY_STALE_MS, FUTURE_SKEW_MS } from '../services/console-health';

const NOW = Date.parse('2026-12-08T03:00:00.000Z'); // Tue 1 pm Brisbane
const H = 3600e3, D = 24 * H;
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const ahead = (ms: number) => new Date(NOW + ms).toISOString();
const src = loadIndexHtml();
const CONSTS = src.match(/^const _ahStatusConsts = .*$/m)![0];
const NAMES = ['_ahRows', '_awHtml', '_ncGroups', '_elVisible', '_attnCounts', '_lkDay', '_lkSeen', '_lkTime', '_lkAt', 'fmtDay', '_lkOfflineSince', '_laRelTime', '_laFmtBrisbane', 'esc'];
const env = (role = 'admin') => loadFns(NAMES, `var S = { user: ${role === 'none' ? 'null' : `{ role: '${role}' }`} };\nconst LK_OFFLINE_MS = 15 * 60000;\n${src.match(/^const EL_SETUP = .*$/m)![0]}\n${CONSTS}`);
const health = (st: any) => env()._ahRows(st, NOW) as { rows: { s: string; label: string; text: string; short: string }[]; seen: boolean };
const hrow = (st: any, label: string) => health(st).rows.find((r) => r.label === label);
const SETUP_OK = { checks: [{ id: 'db', state: 'ok' }] };
const model = (o: any = {}) => ({ st: stOf(), attn: attnOf(), now: NOW, errs: [], elErr: null, unsent: [], nc: null, unm: null, setup: SETUP_OK, setupErr: null,
  tn: null, tnErr: false, tonightOn: false, link: true, imp: true, intake: true, ...o });
const page = (o: any = {}, role = 'admin') => env(role)._awHtml(model(o)) as string;
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const headline = (html: string) => text(/<div class="aw-hd">.*?<\/div>/.exec(html)![0]);
const hdTone = (html: string) => /<div class="aw-hd"><span class="ah-dot (\w+)"/.exec(html)![1];
interface Row { dot: string; label: string; state: string; click: string }
const rows = (html: string, sec: string): Row[] => {
  const i = html.indexOf(`<div class="aw-sh">${sec}</div>`);
  if (i < 0) return [];
  const j = html.indexOf('<div class="aw-sh">', i + 10), part = html.slice(i, j < 0 ? undefined : j);
  return [...part.matchAll(/<(?:button type="button"|div) class="aw-row"(?: onclick="([^"]*)")?><span class="ah-dot (\w+)"[^>]*><\/span><span class="aw-l">([^<]*)<\/span><span class="aw-s">([^<]*)<\/span>/g)]
    .map((m) => ({ click: m[1] ?? '', dot: m[2]!, label: m[3]!.replace(/&#39;/g, "'"), state: m[4]!.replace(/&#39;/g, "'") }));
};

const seen = ago(60_000);
const GOOD = { lastFriday: { at: ago(3 * D), outcome: 'done', code: null }, digest: { at: ago(D), outcome: 'done', code: null },
  mail: { ok: true, at: ago(H), code: null, since: null }, update: { ok: true, at: ago(2 * H), code: null } };
const stOf = (o: any = {}) => ({ console: { lastSeenAt: seen, online: true, inWindow: true, consoles: 1, ...(o.console ?? {}) }, mirrors: {}, consoleVersion: '11.1@abc1234',
  health: o.health === undefined ? GOOD : o.health, staleLists: 'lists' in o ? o.lists : [], ...(o.consoleVersion !== undefined ? { consoleVersion: o.consoleVersion } : {}) });
const attnOf = (o: any = {}) => ({ uid: 'u', role: 'admin', at: NOW, errors: 0, errorsConsole: 0, unsent: 0, unclear: 0, waiting: 0, offlineAt: null, dnc: false, fix: [], needsYou: 0, ...o });
const err = (o: any = {}) => ({ id: 'e1', code: 'INTERNAL_ERROR', tier: 'now', ignored: false, line1: 'A screen failed', line2: 'x', lastSeen: ago(H), ...o });
let seenText: (iso: string) => string, dayText: (iso: string) => string;

beforeAll(() => {
  vi.useFakeTimers(); vi.setSystemTime(NOW);
  const g = env();
  seenText = g._lkSeen; dayText = (iso) => g._lkDay(new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Brisbane' }).format(new Date(iso)));
});
afterAll(() => { vi.useRealTimers(); });

describe('the five named states (spec 2.4), as one-line rows', () => {
  it('1 all good: headline All good, Needs you says Nothing waiting, seven Health rows all ok', () => {
    const html = page();
    expect(headline(html)).toBe('All good'); expect(hdTone(html)).toBe('ok');
    expect(rows(html, 'Needs you')).toEqual([{ dot: 'ok', label: 'Nothing waiting', state: '', click: '' }]);
    expect(rows(html, 'Health').map((r) => r.label)).toEqual(['Church PC', 'Elvanto lists', 'Friday run', 'Alert email', 'Tuesday digest', 'Console version', 'System check']);
    expect(rows(html, 'Health').every((r) => r.dot === 'ok')).toBe(true);
    expect(html).not.toMatch(/<details|Show all checks|Not working/);
  });
  it('2 email failing alone: 1 problem (not "Not working"); the email is one Health row, not also a Needs you row', () => {
    const since = ago(2 * D);
    const html = page({ st: stOf({ health: { ...GOOD, mail: { ok: false, at: ago(H), code: 'auth', since } } }),
      errs: [err({ code: 'console-mail-failed', line1: "The console can't send alert emails" })] });
    expect(headline(html)).toBe('1 problem'); expect(hdTone(html)).toBe('bad');
    expect(rows(html, 'Health').find((r) => r.label === 'Alert email')).toMatchObject({ dot: 'bad', state: `Failing since ${seenText(since)}`, click: "_awOpen('log','Alert email')" });
    expect(rows(html, 'Needs you').map((r) => r.label)).toEqual(['Nothing waiting']);
    expect(text(html).match(/alert email/gi)).toHaveLength(1);
  });
  it('3 friday run failed: a bad row whose sheet carries the full sentence', () => {
    const at = ago(2 * D);
    const st = stOf({ health: { ...GOOD, lastFriday: { at, outcome: 'failed', code: 'NETWORK' } } });
    expect(headline(page({ st }))).toBe('1 problem');
    expect(hrow(st, 'Friday run')).toMatchObject({ s: 'bad', short: `Failed ${dayText(at)}`, text: `Failed ${dayText(at)}. See the error log.` });
  });
  it('rev 33 Backups: no row while off; green, failed-once, late (red even with the PC off), never', () => {
    const b = (lastOkAt: string | null, ok = true, o = {}) => hrow(stOf({ health: { ...GOOD, backup: { ok, at: ago(H), lastOkAt, code: null } }, ...o }), 'Backups');
    expect(hrow(stOf({ health: { ...GOOD, backup: null } }), 'Backups')).toBeUndefined();
    const d = ago(5 * H), late = ago(60 * H);
    expect(b(d)).toMatchObject({ s: 'ok', short: `Done ${seenText(d)}`, text: `Last good backup ${seenText(d)}.` });
    expect(b(d, false)).toMatchObject({ s: 'warn', short: `Failed, last ${seenText(d)}` });
    expect(b(late)).toMatchObject({ s: 'bad', short: `None since ${seenText(late)}` });
    expect(b(late, true, { console: { lastSeenAt: ago(3 * D), online: false } })).toMatchObject({ s: 'bad', short: `None since ${seenText(late)}` });
    expect(b(null, false)).toMatchObject({ s: 'bad', text: 'No good backup yet.' });
    expect(b(null)).toMatchObject({ s: 'off' });
  });
  it('a form list Elvanto shows only in part: one red row whose sheet says which filter to clear; no row otherwise', () => {
    for (const [kind, label, many] of [['consent', 'Consent form', 'consent forms'], ['child', 'Student form', 'student forms'], ['parent', 'Parent form', 'parent forms']]) {
      const st = stOf({ health: { ...GOOD, formsShort: { kind, n: 2, last: 25 } } });
      expect(hrow(st, label!)).toMatchObject({ s: 'bad', short: 'Clear its filter in Elvanto',
        text: `Elvanto shows 2 of 25 ${many}. Clear the filter on the ${kind === 'consent' ? 'parent consent form' : label!.toLowerCase()} in Elvanto.` });
      expect(headline(page({ st }))).toBe('1 problem');
    }
    const labels = health(stOf({ health: { ...GOOD, formsShort: null } })).rows.map((r) => r.label);
    expect(labels).toEqual(health(stOf()).rows.map((r) => r.label));
    expect(labels.join()).not.toMatch(/ form/);
  });
  it('4 PC offline: Church PC bad and the report rows grey with (old); the sheet sentence says (last report)', () => {
    const last = ago(16 * 60_000), st = stOf({ console: { lastSeenAt: last, online: false } });
    const html = page({ st, attn: attnOf({ offlineAt: last }) });
    expect(headline(html)).toBe('1 problem');
    expect(rows(html, 'Health')[0]).toMatchObject({ dot: 'bad', label: 'Church PC', state: `Offline since ${seenText(last)}`, click: "_awOpen('pc')" });
    expect(hrow(st, 'Elvanto lists')).toMatchObject({ s: 'off', short: 'Not checked' }); // the server judges no list then: never "Up to date"
    for (const l of ['Friday run', 'Alert email', 'Tuesday digest', 'Console version']) {
      const r = hrow(st, l)!;
      expect(r.s, l).toBe('off'); expect(r.text, l).toMatch(/ \(last report\)$/); expect(r.short, l).toMatch(/ \(old\)$/);
    }
  });
  it('5 needs you: each item is its own row opening its sheet; the headline counts them', () => {
    const html = page({ attn: attnOf({ unclear: 1, waiting: 2, needsYou: 3, dnc: true }), unsent: [{ id: 'u' }], unm: [{ name: 'x' }],
      nc: [{ contact: 'unmarked' }, { contact: 'unmarked', nc: { bucket: 'leader' } }], errs: [err()] });
    expect(rows(html, 'Needs you').map((r) => [r.label, r.state, r.click])).toEqual([
      ['A screen failed', '1h ago', "_awOpen('log')"],
      ['New person not sent', '1', "_awOpen('unsent')"],
      ['Drop home forms not matched', '1', "_awOpen('unm')"],
      ['No consent mark', '1 to do', "_awOpen('nc')"],
      ['Families waiting', '3', "_ikOpenNeed();go('link-intake')"],
      ['Saves to check in Elvanto', '1', "go('link-admin')"],
      ['First-timers not in Elvanto', '2', "go('link-admin')"],
      ['Do not contact not fully on', 'Finish Matching', "go('link-admin')"],
    ]);
    expect(headline(html)).toBe('8 problems'); expect(hdTone(html)).toBe('bad');
    expect(headline(page({ unsent: [{ id: 'u' }] }))).toBe('1 problem');
    expect(hdTone(page({ unsent: [{ id: 'u' }] }))).toBe('warn');
  });
});

describe('item 2 (25 Dec 2026): people to match', () => {
  const needs = (matching: any, dnc = false) => rows(page({ st: { ...stOf(), matching }, attn: attnOf({ dnc }) }), 'Needs you').map((r) => [r.label, r.state, r.click]);
  it('one row with the count, opening the tab that has people; none waiting gives no row', () => {
    expect(needs({ none: 0, ambiguous: 0 })).toEqual([['Nothing waiting', '', '']]);
    expect(needs({ none: 1, ambiguous: 0 })).toEqual([['1 person to match', '', "_lkGoMatch('none')"]]);
    expect(needs({ none: 0, ambiguous: 3 })).toEqual([['3 people to match', '', "_lkGoMatch('ambiguous')"]]);
    expect(needs({ none: 2, ambiguous: 3 })).toEqual([['5 people to match', '', "_lkGoMatch('none')"]]);
  });
  it('never both rows: the count replaces the Do not contact row; an old server keeps the old row', () => {
    expect(needs({ none: 2, ambiguous: 0 }, true)).toEqual([['2 people to match', '', "_lkGoMatch('none')"]]);
    expect(needs({ none: 0, ambiguous: 0 }, true)).toEqual([['Do not contact not fully on', 'Finish Matching', "go('link-admin')"]]);
    expect(needs(undefined, true)).toEqual([['Do not contact not fully on', 'Finish Matching', "go('link-admin')"]]);
  });
  it('_lkGoMatch opens Matching on that tab and the page scrolls to it once loaded', async () => {
    const E = { went: [] as string[], scrolled: 0 };
    (globalThis as any).__gm = E;
    const f = loadFns(['_lkGoMatch', 'renderLinkAdmin'], `var LINK = { adm: null }; function _lkAdmFresh() { return { mf: 'none', roster: null }; }
      var S = { page: 'link-admin' }; function go(p) { globalThis.__gm.went.push(p); }
      function setApp() {} function shell(h) { return h; } function icN() { return ''; } function _adminTabsHtml() { return ''; } function _lkPill() { return ''; }
      function _lkTop() { return ''; } function _lkAdminHtml() { return ''; } async function _lkAdmLoadActs() {} async function _lkAdmLoadRoster() {}
      function _lkAdmLoadDecl() {} function _attnLoad() {} function _lkAdmSavesHtml() { return 'saves'; }
      var document = { getElementById: (id) => (id === 'lk-adm-match' ? { scrollIntoView: () => { globalThis.__gm.scrolled++; } } : null) };`, ['_lkGoMatch', 'renderLinkAdmin', 'LINK']);
    f._lkGoMatch('ambiguous');
    await f.renderLinkAdmin();
    await f.renderLinkAdmin(); // a later visit does not jump again
    expect([E.went, E.scrolled, f.LINK.adm.mf]).toEqual([['link-admin'], 1, 'ambiguous']);
  });
});

describe('Needs you: no repeats', () => {
  it('console-*, ignored and later errors are not Needs you rows; unclear and unsent-form errors fold into their own rows', () => {
    const errs = [err({ id: 'a', code: 'console-friday-failed' }), err({ id: 'b', ignored: true }), err({ id: 'c', tier: 'later' }),
      err({ id: 'd', code: 'unclear', line1: 'Check-in sent but Elvanto never confirmed it' }), err({ id: 'e', code: 'STUDENT_FORM_FAILED', line1: 'Elvanto rejected a student form' })];
    const html = page({ errs, attn: attnOf({ unclear: 1 }), unsent: [{ id: 'u' }] });
    expect(rows(html, 'Needs you').map((r) => r.label)).toEqual(['New person not sent', 'Saves to check in Elvanto']);
    expect(rows(page({ errs }), 'Needs you').map((r) => r.label)).toEqual(['Check-in sent but Elvanto never confirmed it', 'Elvanto rejected a student form']);
  });
  it('families waiting need the intake module', () => {
    expect(rows(page({ attn: attnOf({ needsYou: 2 }), intake: false }), 'Needs you').map((r) => r.label)).toEqual(['Nothing waiting']);
  });
});

describe('headline words', () => {
  it("never seen: Can't tell. Waiting for the PC.", () => {
    const html = page({ st: { console: null, mirrors: {}, health: null } });
    expect(headline(html)).toBe("Can't tell. Waiting for the PC."); expect(hdTone(html)).toBe('off');
    expect(rows(html, 'Health')[0]).toMatchObject({ dot: 'off', label: 'Church PC', state: 'Never seen' });
  });
  it("online but no health at all: Can't tell yet; the report rows read Not reported", () => {
    const st = stOf({ health: null }), html = page({ st });
    expect(headline(html)).toBe("Can't tell yet. Waiting for the PC's first report.");
    for (const l of ['Friday run', 'Alert email', 'Console version']) expect(hrow(st, l), l).toMatchObject({ s: 'off', short: 'Not reported', text: 'Not reported yet.' });
    expect(hrow(st, 'Tuesday digest')).toBeUndefined();
  });
  it('M1: no health and the console rev is below 32: the console needs an update; rev 32 or unknown keeps the wait text', () => {
    expect(headline(page({ st: { ...stOf({ health: null }), consoleLinkRev: 31 } }))).toBe("Can't tell yet. The console needs an update to report.");
    expect(headline(page({ st: { ...stOf({ health: null }), consoleLinkRev: 32 } }))).toBe("Can't tell yet. Waiting for the PC's first report.");
    expect(headline(page({ st: { ...stOf({ health: null }), consoleLinkRev: null } }))).toBe("Can't tell yet. Waiting for the PC's first report.");
  });
  it('a problem beats Can\'t tell: never seen with an unsent person reads 1 problem', () => {
    expect(headline(page({ st: { console: null, mirrors: {}, health: null }, unsent: [{ id: 'u' }] }))).toBe('1 problem');
  });
  it('lastFriday null: None yet, and the headline stays All good', () => {
    const st = stOf({ health: { ...GOOD, lastFriday: null } });
    expect(headline(page({ st }))).toBe('All good');
    expect(hrow(st, 'Friday run')).toMatchObject({ s: 'off', short: 'None yet', text: 'No Friday run yet.' });
  });
  it('a System check fix row counts as a problem; no liveLink shows only the System check Health row', () => {
    const fix = { checks: [{ id: 'push', state: 'fix' }, { id: 'db', state: 'ok' }] };
    const html = page({ setup: fix });
    expect(headline(html)).toBe('1 problem');
    expect(rows(html, 'Health').find((r) => r.label === 'System check')).toMatchObject({ dot: 'bad', state: '1 to fix', click: "_awOpen('sys')" });
    const off = page({ st: null, link: false });
    expect(rows(off, 'Health').map((r) => r.label)).toEqual(['System check']);
    expect(headline(off)).toBe('All good');
    expect(rows(page({ setup: null }), 'Health').pop()).toMatchObject({ state: 'Checking…' });
    expect(rows(page({ setup: null, setupErr: 'x' }), 'Health').pop()).toMatchObject({ state: "Couldn't check" });
  });
});

describe('row copy (spec 2.3)', () => {
  it('Friday run: ok, issues (warn), older than 7 d 4 h, exactly 7 d 4 h is still ok', () => {
    const f = (at: string, outcome: string) => hrow(stOf({ health: { ...GOOD, lastFriday: { at, outcome, code: null } } }), 'Friday run')!;
    const a = ago(3 * D);
    expect(f(a, 'done')).toMatchObject({ s: 'ok', short: `Ran ${dayText(a)}`, text: `Ran ${dayText(a)}. All done.` });
    expect(f(a, 'issues')).toMatchObject({ s: 'warn', short: `Problems ${dayText(a)}`, text: `Ran ${dayText(a)} with problems. See the error log.` });
    const old = ago(FRIDAY_STALE_MS + 1);
    expect(f(old, 'done')).toMatchObject({ s: 'bad', short: `None since ${dayText(old)}` });
    expect(f(ago(FRIDAY_STALE_MS), 'done').s).toBe('ok');
  });
  it('Alert email ok: Sent ...', () => {
    expect(hrow(stOf(), 'Alert email')).toMatchObject({ s: 'ok', short: `Sent ${seenText(ago(H))}`, text: `Working. Last sent ${seenText(ago(H))}.` });
  });
  it('Tuesday digest: Sent / Failed; hidden when null or older than 8 days', () => {
    const at = ago(D);
    expect(hrow(stOf(), 'Tuesday digest')!.short).toBe(`Sent ${dayText(at)}`);
    expect(hrow(stOf({ health: { ...GOOD, digest: { at, outcome: 'failed', code: 'NETWORK' } } }), 'Tuesday digest')).toMatchObject({ s: 'bad', short: `Failed ${dayText(at)}` });
    expect(hrow(stOf({ health: { ...GOOD, digest: null } }), 'Tuesday digest')).toBeUndefined();
    expect(hrow(stOf({ health: { ...GOOD, digest: { at: ago(8 * D + 1), outcome: 'done', code: null } } }), 'Tuesday digest')).toBeUndefined();
    expect(hrow(stOf({ health: { ...GOOD, digest: { at: ago(8 * D), outcome: 'done', code: null } } }), 'Tuesday digest')).toBeDefined();
  });
  it('Console version: ok shows the version string, a failed update warns (1 problem), no update journal hides the row', () => {
    expect(hrow(stOf(), 'Console version')).toMatchObject({ s: 'ok', short: '11.1@abc1234', text: '11.1@abc1234. Last update OK.' });
    const w = stOf({ health: { ...GOOD, update: { ok: false, at: ago(H), code: 'swap-failed' } } });
    expect(hrow(w, 'Console version')).toMatchObject({ s: 'warn', short: "Update didn't install", text: "Update didn't install. The console retries by itself." });
    expect(headline(page({ st: w }))).toBe('1 problem'); expect(hdTone(page({ st: w }))).toBe('warn');
    // R-L1 M3: a rolled-back, broken or stage-failed tag is never retried: the copy must not promise a retry
    for (const code of ['rolled-back', 'broken', 'stage-failed']) {
      const t = hrow(stOf({ health: { ...GOOD, update: { ok: false, at: ago(H), code } } }), 'Console version')!;
      expect(t.text).toContain("Update didn't install."); expect(t.text).not.toContain('retries by itself');
    }
    expect(hrow(stOf({ health: { ...GOOD, update: { ok: false, at: ago(H), code: null } } }), 'Console version')!.text).toContain('retries by itself');
    expect(hrow(stOf({ health: { ...GOOD, update: null } }), 'Console version')).toBeUndefined();
  });
  it('_attnCounts still returns errorsConsole for Home (only not-ignored now console-* rows)', () => {
    const errs = { rows: [{ code: 'console-mail-failed', tier: 'now' }, { code: 'console-update-failed', tier: 'later' }, { code: 'console-friday-failed', tier: 'now', ignored: true },
      { code: 'unclear', tier: 'now' }] };
    const a = env()._attnCounts({ uid: 'u', role: 'admin', errs, st: stOf() }, NOW);
    expect(a.errorsConsole).toBe(1); expect(a.errors).toBe(1); // an unclear save is counted once, as a save to check
  });
});

describe('Y4: the Elvanto lists row', () => {
  const list = (kind: string, ms: number) => ({ kind, takenAt: ago(ms) });
  const row = (o: any) => hrow(stOf(o), 'Elvanto lists')!;
  it('second row, after Church PC: nothing old reads Up to date', () => {
    expect(health(stOf()).rows.map((r) => r.label).slice(0, 2)).toEqual(['Church PC', 'Elvanto lists']);
    expect(row({})).toMatchObject({ s: 'ok', short: 'Up to date' });
  });
  it('2 days or more says how old, under that says not updating; one sentence per kind', () => {
    const g = list('groups', 2 * D + 3 * H);
    expect(row({ lists: [g] })).toMatchObject({ s: 'bad', short: 'Lifegroups 2 days old', text: `Lifegroups not updated since ${seenText(g.takenAt)}.` });
    expect(row({ lists: [list('groups', 13 * H)] }).short).toBe('Lifegroups not updating');
    const r = list('roster', 3 * D), f = list('flows', 13 * H);
    expect(row({ lists: [r, f] })).toMatchObject({ short: 'People 3 days old, Flows not updating',
      text: `People not updated since ${seenText(r.takenAt)}. Flows not updated since ${seenText(f.takenAt)}.` });
  });
  it('no staleLists (older server) or a PC never seen reads Not reported', () => {
    expect(row({ lists: undefined })).toMatchObject({ s: 'off', short: 'Not reported' });
    expect(row({ console: { lastSeenAt: null, online: false } })).toMatchObject({ s: 'off', short: 'Not reported' });
  });
  it('a bad row opens the error log sheet with its own sentence, and counts as a problem', () => {
    const html = page({ st: stOf({ lists: [list('groups', 2 * D)] }) });
    expect(rows(html, 'Health')[1]).toMatchObject({ dot: 'bad', click: "_awOpen('log','Elvanto lists')" });
    expect(headline(html)).toBe('1 problem');
  });
});

describe('Y25: students with no grade or gender', () => {
  const s = (firstName: string, o: any = {}) => ({ firstName, lastName: 'Sample', grade: 9, gender: 'female', ...o });
  async function load(students: any, leaders: any = [{ fullName: 'Lee Sample' }]) {
    const E: any = { students, leaders, html: '' };
    (globalThis as any).__ng = E;
    const f = loadFns(['_ngLoad', '_stuListed', '_ngPaint', 'esc'], `var __E = globalThis.__ng; var _aw = { ng: 'before' }; function _awPaint() {}
      const _ROLE_SUFFIX_RE = /\\(\\s*(?:assistant\\s+)?leaders?\\s*\\)/i;
      const API = { get: async (p) => { const x = p === '/students' ? __E.students : __E.leaders; if (!x) throw new Error(p); return x; } };
      var document = { getElementById: (id) => (id === 'aw-ng' ? __E : null) };`, ['_ngLoad', '_ngPaint', '_aw']);
    await f._ngLoad();
    f._ngPaint();
    return { ng: f._aw.ng, html: E.innerHTML as string };
  }
  it('counts by the Students page rule, graduated left out', async () => {
    const { ng } = await load([s('Ada'), s('Ruby', { grade: null }), s('Jay', { gender: null }), s('Gone', { grade: null, graduatedAt: '2026-01-01' }),
      s('Lee', { grade: null }), s('Ari', { grade: null, lastName: 'Sample (Leader)' })]);
    expect(ng.map((x: any) => x.firstName)).toEqual(['Ruby', 'Jay']);
  });
  it('a failed read leaves null', async () => {
    expect((await load(null)).ng).toBeNull();
    expect((await load([s('Ruby', { grade: null })], null)).ng).toBeNull();
  });
  it('the sheet: one row per student, a select for each thing missing, escaped', async () => {
    const { html } = await load([s('Ruby', { grade: null }), s('Jay', { gender: null }), s('<b>', { grade: null, gender: null })]);
    const rows = html.split('<div class="li">').slice(1).map((r) => [/<div class="li-body">(.*?)<\/div>/.exec(r)![1], [...r.matchAll(/<option value="">(.*?)<\/option>/g)].map((m) => m[1])]);
    expect(rows).toEqual([['Ruby Sample', ['No grade']], ['Jay Sample', ['No gender']], ['&lt;b&gt; Sample', ['No grade', 'No gender']]]);
  });
  it('the row: amber, opens the sheet, one and many; none or unread gives no line', () => {
    expect(rows(page({ ng: [{}] }), 'Needs you')).toEqual([{ dot: 'warn', label: '1 student has no grade or gender', state: '', click: "_awOpen('ng')" }]);
    expect(rows(page({ ng: [{}, {}, {}] }), 'Needs you')[0]!.label).toBe('3 students have no grade or gender');
    expect(headline(page({ ng: [{}, {}, {}] }))).toBe('1 problem');
    for (const ng of [[], null]) expect(rows(page({ ng }), 'Needs you')[0]!.label).toBe('Nothing waiting');
  });
  it('the Is it working? tab loads them', () => {
    expect(extractFn(src, 'renderAdminView')).toContain('_ngLoad()');
    expect(extractFn(src, '_awOpen')).toContain("ng: ['No grade or gender', 'aw-ng']");
  });
});

describe('Tonight and More', () => {
  const tn = { t: { checkins: { n: 5, problems: [{ name: 'Sample' }], more: 2 }, reports: { n: 2, problems: [] }, flows: { n: 1, problems: [] } }, np: { n: 2, names: ['Sample'] } };
  it('Tonight: four one-line rows; a kind with problems says N not in and opens them', () => {
    const r = rows(page({ tonightOn: true, tn }), 'Tonight');
    expect(r.map((x) => [x.label, x.state, x.click])).toEqual([
      ['Check-ins · 5', '3 not in', "_awOpen('tn')"], ['New people · 2', '', "_awOpen('tn')"],
      ['Reports · 2', 'All in', ''], ['Flow steps · 1', 'All in', '']]);
    expect(rows(page({ tonightOn: true, tnErr: true }), 'Tonight')[0]).toMatchObject({ state: 'Try again', click: '_tonightLoad()' });
    expect(rows(page({ tonightOn: false, tn }), 'Tonight')).toEqual([]);
  });
  it('Tonight: something still on its way says N waiting, never All in; an empty kind says nothing', () => {
    const w = { t: { checkins: { n: 2, waiting: 2, problems: [] }, reports: { n: 1, waiting: 0, problems: [] }, flows: { n: 0, problems: [] } }, np: null };
    expect(rows(page({ tonightOn: true, tn: w }), 'Tonight').map((x) => x.state)).toEqual(['2 waiting', 'All in', '']);
  });
  it('Tonight draws nothing when every count is zero, and draws when one is not', () => {
    const zero = { t: { checkins: { n: 0, problems: [] }, reports: { n: 0, problems: [] }, flows: { n: 0, problems: [] } }, np: { n: 0, names: [] } };
    expect(rows(page({ tonightOn: true, tn: zero }), 'Tonight')).toEqual([]);
    const one = { ...zero, t: { ...zero.t, reports: { n: 1, problems: [] } } };
    expect(rows(page({ tonightOn: true, tn: one }), 'Tonight').map((r) => r.label)).toContain('Reports · 1');
  });
  it('More: one Error log row with the tier counts, then Import and Start of year', () => {
    const errs = [err({ id: 'a' }), err({ id: 'b', tier: 'later' }), err({ id: 'c', tier: 'later' }), err({ id: 'd', tier: 'fyi', line2: 'Nothing to do if rare.' })];
    expect(rows(page({ errs }), 'More').map((r) => [r.label, r.state, r.click])).toEqual([
      ['Error log', '1 now · 2 later · 1 info', "_awOpen('log')"], ['Import a file', '', "switchAdminTab('import')"], ['Start of year', '', "switchAdminTab('startyear')"]]);
    expect(rows(page({ errs: [] }), 'More')[0]!.state).toBe('Empty');
    expect(rows(page({ errs: null, elErr: 'x' }), 'More')[0]!.state).toBe("Couldn't load");
    expect(rows(page({ link: false, imp: false }), 'More').map((r) => r.label)).toEqual(['Error log', 'Start of year']);
  });
  it('No consent mark with nothing to do sits under More with its no-action count', () => {
    expect(rows(page({ nc: [{ contact: 'unmarked', nc: { bucket: 'leader' } }] }), 'More')[1]).toMatchObject({ label: 'No consent mark', state: '1 no action', click: "_awOpen('nc')" });
  });
});

describe('guards and wiring', () => {
  it('non-admin roles get an empty string', () => {
    for (const role of ['oversight', 'quad', 'leader', 'none']) expect(page({}, role), role).toBe('');
  });
  it('Review Focus 1: a future at or mail.since beyond 24 h reads Not reported (exactly 24 h allowed)', () => {
    const f = (at: string) => hrow(stOf({ health: { ...GOOD, lastFriday: { at, outcome: 'done', code: null } } }), 'Friday run')!;
    expect(f(ahead(FUTURE_SKEW_MS + 1))).toMatchObject({ s: 'off', text: 'Not reported yet.' });
    expect(f(ahead(FUTURE_SKEW_MS)).text).toMatch(/^Ran /);
    const m = (since: string | null, at = ago(H)) => hrow(stOf({ health: { ...GOOD, mail: { ok: false, at, code: 'other', since } } }), 'Alert email')!;
    expect(m(ahead(FUTURE_SKEW_MS + 1))).toMatchObject({ s: 'off', text: 'Not reported yet.' });
    expect(m(ahead(FUTURE_SKEW_MS)).s).toBe('bad');
    expect(m(ago(D), ahead(FUTURE_SKEW_MS + 1)).s).toBe('off');
    expect(hrow(stOf({ health: { ...GOOD, digest: { at: ahead(FUTURE_SKEW_MS + 1), outcome: 'failed', code: null } } }), 'Tuesday digest')).toBeUndefined();
  });
  it('seam review: only Retry-fixed form errors fold into New people not sent; a setting fault counts once; a failed status read says so', () => {
    const err = (code: string) => ({ code, tier: 'now', line1: code + ' line', lastSeen: ago(H) });
    const p = page({ unsent: [{}], errs: [err('STUDENT_FORM_FAILED'), err('ELVANTO_FORM_CHANGED'), err('PARENT_FORM_UNCONFIRMED')] });
    expect(p).not.toContain('STUDENT_FORM_FAILED line');
    expect(p).toContain('ELVANTO_FORM_CHANGED line');
    expect(p).toContain('PARENT_FORM_UNCONFIRMED line');
    const fix = { checks: [{ id: 'sessionSecret', state: 'fix' }] };
    expect(headline(page({ setup: fix, errs: [err('SETUP_INCOMPLETE')] }))).toBe('1 problem');
    expect(headline(page({ errs: [err('SETUP_INCOMPLETE')] }))).toBe('1 problem');
    expect(headline(page({ st: null, stErr: 'x' }))).toBe("Can't tell. Some checks didn't load.");
  });
  it('review fix: unloaded or failed data never reads All good', () => {
    expect(headline(page({ st: null }))).toBe('Checking…');
    expect(headline(page({ errs: null }))).toBe('Checking…');
    expect(headline(page({ setup: null }))).toBe('Checking…');
    expect(headline(page({ errs: null, elErr: 'x' }))).toBe("Can't tell. Some checks didn't load.");
    expect(headline(page({ setup: null, unsent: [{}] }))).toBe('1 problem');
  });
  it('review fix: every sheet kind paints its body when opened (the pc and tn branches are code, not a comment)', () => {
    const calls: string[] = [];
    const g = loadFns(['_awOpen', '_awTnPaint'], `var LINK = { status: null }; var SETUP = { status: {}, error: null }; var _aw = { tn: { t: {}, np: null } };
      var document = { getElementById: () => ({ innerHTML: '' }) };
      function esc(s) { return String(s); } function progBar() { return ''; } function modal() {} function _ahRows() { return { rows: [] }; }
      function _tonightHtml() { __c.push('tn'); return ''; } function _elPaint() { __c.push('log'); } function _usPaint() { __c.push('unsent'); }
      function _unmPaint() { __c.push('unm'); } function _ncPaint() { __c.push('nc'); } function _sysPaint() { __c.push('sys'); }
      function _lkAdmStatusHtml(f) { __c.push('pc' + f); return ''; } function _lkAdmDraw() {} function _ngPaint() { __c.push('ng'); }`.replace(/__c/g, 'globalThis.__awc'));
    (globalThis as any).__awc = calls;
    for (const k of ['log', 'unsent', 'unm', 'nc', 'sys', 'pc', 'tn', 'ng']) g._awOpen(k);
    expect(calls).toEqual(['log', 'unsent', 'unm', 'nc', 'sys', 'pctrue', 'tn', 'ng']);
  });
  it("a health block with no member ({}) reads as no report, never All good", () => {
    expect(headline(page({ st: stOf({ health: {} }) }))).toBe("Can't tell yet. Waiting for the PC's first report.");
  });
  it('no who-to-call text, and values are escaped', () => {
    const bad = stOf({ health: { ...GOOD, mail: { ok: false, at: ago(H), code: 'auth', since: ago(D) }, update: { ok: false, at: ago(H), code: 'broken' } } });
    expect(text(page({ st: bad, attn: attnOf({ unclear: 3 }), unsent: [{}] }))).not.toMatch(/Thomas|\bring\b|\bcall\b/i);
    const html = page({ st: stOf({ consoleVersion: '<img src=x onerror=1>' }), errs: [err({ line1: '<b>x' })] });
    expect(html).not.toMatch(/<img|<b>x/); expect(html).toContain('&lt;img'); expect(html).toContain('&lt;b&gt;x');
  });
  it('one row style, one line each, no 44 px', () => {
    const html = page({ attn: attnOf({ unclear: 1 }), tonightOn: true });
    expect(html).not.toMatch(/<details|btn-full|min-height:44px|lk-sec/);
  });
  it('the old panel is gone; the three repaint sites draw #aw', () => {
    expect(src).not.toMatch(/_ahStatusHtml|id="ah-status"|id="tonight"><\/div><div id="nc-mark"/);
    for (const fn of ['_attnPaint', '_lkRefreshView', '_lkAdmLoadActs']) expect(extractFn(src, fn), fn).toContain('_awPaint()');
    expect(extractFn(src, '_lkRefreshView')).toContain("_lkAdmDraw('lk-status', _lkAdmStatusHtml(true))");
  });
  it('the SPA mirrors FRIDAY_STALE_MS and FUTURE_SKEW_MS from the server', () => {
    const c = new Function(`${CONSTS}\nreturn _ahStatusConsts;`)();
    expect(c.FRIDAY_STALE_MS).toBe(FRIDAY_STALE_MS);
    expect(c.FUTURE_SKEW_MS).toBe(FUTURE_SKEW_MS);
    expect(c.DIGEST_MS).toBe(8 * D);
    expect(c.BACKUP_STALE_MS).toBe(BACKUP_STALE_MS);
  });
});

describe("the Is it working? count after a save is settled on Elvanto link", () => {
  const F = loadFns(["_lkUcLeft"], "let A = { unclear: 2 }; const _aw = { n: 8 }; const _attnMine = () => A, _attnPaint = () => {};", ["_lkUcLeft", "A", "_aw"]);
  it("keeps the page count on a plain load, and drops by one when the last save settles", () => {
    F._lkUcLeft(2); expect(F._aw.n).toBe(8);
    F._lkUcLeft(-1); expect(F._aw.n).toBe(8);
    F._lkUcLeft(-1); expect(F._aw.n).toBe(7);
  });
});
