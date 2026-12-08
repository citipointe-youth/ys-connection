// Rev 32 (admin handover Y1-7): the Admin > Is it working? status panel, run from the REAL page source (extract-and-evaluate).
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';
import { FRIDAY_STALE_MS, FUTURE_SKEW_MS } from '../services/console-health';

const NOW = Date.parse('2026-12-08T03:00:00.000Z'); // Tue 1 pm Brisbane
const H = 3600e3, D = 24 * H;
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const ahead = (ms: number) => new Date(NOW + ms).toISOString();
const src = loadIndexHtml();
const CONSTS = src.match(/^const _ahStatusConsts = .*$/m)![0];
const NAMES = ['_ahStatusHtml', '_attnCounts', '_attnLines', '_lkDncText', '_lkDay', '_lkSeen', '_lkTime', '_lkAt', 'fmtDay', '_lkOfflineSince', 'esc'];
const run = (st: any, attn: any = null, role = 'admin') => {
  const g = loadFns(NAMES, `var S = { user: ${role === 'none' ? 'null' : `{ role: '${role}' }`} };\nconst LK_OFFLINE_MS = 15 * 60000;\n${CONSTS}`);
  return g._ahStatusHtml(st, attn, NOW) as string;
};
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
interface Row { dot: string; label: string; text: string; folded: boolean }
const rows = (html: string): Row[] => {
  const fold = html.indexOf('<details>');
  return [...html.matchAll(/<div class="ah-row"><span class="ah-dot (\w+)"[^>]*><\/span><div><b>([^<]*)<\/b> ([^<]*)<\/div><\/div>/g)]
    .map((m) => ({ dot: m[1]!, label: m[2]!, text: m[3]!.replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&gt;/g, '>'), folded: fold >= 0 && m.index! > fold }));
};
const header = (html: string) => text(/<div class="ah-hd \w+">(.*?)<\/div>/.exec(html)![0]).replace(/&#39;/g, "'");
const hdClass = (html: string) => /<div class="ah-hd (\w+)">/.exec(html)![1];
const row = (html: string, label: string) => rows(html).find((r) => r.label === label);

const seen = ago(60_000);
const stOf = (o: any = {}) => ({ console: { lastSeenAt: seen, online: true, inWindow: true, consoles: 1, ...(o.console ?? {}) }, mirrors: {}, consoleVersion: '11.1@abc1234',
  health: o.health === undefined ? GOOD : o.health, ...(o.consoleVersion !== undefined ? { consoleVersion: o.consoleVersion } : {}) });
const GOOD = { lastFriday: { at: ago(3 * D), outcome: 'done', code: null }, digest: { at: ago(D), outcome: 'done', code: null },
  mail: { ok: true, at: ago(H), code: null, since: null }, update: { ok: true, at: ago(2 * H), code: null } };
const attnOf = (o: any = {}) => ({ uid: 'u', role: 'admin', at: NOW, errors: 0, errorsConsole: 0, unsent: 0, unclear: 0, waiting: 0, offlineAt: null, dnc: false, fix: [], needsYou: 0, ...o });
let seenText: (iso: string) => string, dayText: (ymd: string) => string;

beforeAll(() => {
  vi.useFakeTimers(); vi.setSystemTime(NOW);
  const g = loadFns(NAMES, `var S = { user: { role: 'admin' } };\nconst LK_OFFLINE_MS = 15 * 60000;\n${CONSTS}`);
  seenText = g._lkSeen; dayText = (iso) => g._lkDay(new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Brisbane' }).format(new Date(iso)));
});
afterAll(() => { vi.useRealTimers(); });

describe('the five named states (spec 2.4)', () => {
  it('1 all good: header All good, six rows folded, fold text', () => {
    const html = run(stOf(), attnOf());
    expect(header(html)).toBe('All good'); expect(hdClass(html)).toBe('ok');
    expect(rows(html).map((r) => r.label)).toEqual(['Church PC', 'Friday run', 'Alert email', 'Tuesday digest', 'Console version', 'Needs you']);
    expect(rows(html).every((r) => r.folded && r.dot === 'ok')).toBe(true);
    expect(html).toContain('Nothing to fix. Show all checks</summary>');
  });
  it('2 email failing: Not working (1 problem), the mail row says Failing since, Needs you ok', () => {
    const since = ago(2 * D);
    const html = run(stOf({ health: { ...GOOD, mail: { ok: false, at: ago(H), code: 'auth', since } } }), attnOf({ errors: 1, errorsConsole: 1 }));
    expect(header(html)).toBe('Not working (1 problem)'); expect(hdClass(html)).toBe('bad');
    expect(row(html, 'Alert email')).toMatchObject({ dot: 'bad', folded: false, text: `Failing since ${seenText(since)}. Alert emails are not arriving.` });
    expect(row(html, 'Needs you')).toMatchObject({ dot: 'ok', folded: true, text: 'Nothing waiting.' }); // the console-* error line has its own row
    expect(html).toContain('Show all checks (5 ok)</summary>');
  });
  it('3 friday run failed', () => {
    const at = ago(2 * D);
    const html = run(stOf({ health: { ...GOOD, lastFriday: { at, outcome: 'failed', code: 'NETWORK' } } }), attnOf());
    expect(header(html)).toBe('Not working (1 problem)');
    expect(row(html, 'Friday run')).toMatchObject({ dot: 'bad', folded: false, text: `Failed ${dayText(at)}. See the error log below.` });
  });
  it('4 PC offline: Church PC bad, the health rows go off with (last report), header Not working (1 problem)', () => {
    const last = ago(16 * 60_000);
    const html = run(stOf({ console: { lastSeenAt: last, online: false } }), attnOf({ offlineAt: last }));
    expect(header(html)).toBe('Not working (1 problem)');
    expect(row(html, 'Church PC')).toMatchObject({ dot: 'bad', text: `The console is offline since ${seenText(last)}.` });
    for (const l of ['Friday run', 'Alert email', 'Tuesday digest', 'Console version']) {
      const r = row(html, l)!;
      expect(r.dot, l).toBe('off'); expect(r.folded, l).toBe(false); expect(r.text, l).toMatch(/ \(last report\)$/);
    }
    expect(row(html, 'Needs you')!.text).toBe('Nothing waiting.'); // the offline line is the Church PC row, not a Needs you line
  });
  it('5 needs you: two lines give 2 things for you', () => {
    const html = run(stOf(), attnOf({ unsent: 1, unclear: 1 }));
    expect(header(html)).toBe('2 things for you'); expect(hdClass(html)).toBe('warn');
    const r = row(html, 'Needs you')!;
    expect(r).toMatchObject({ dot: 'warn', folded: false });
    expect(r.text).toBe("2 things waiting.\n1 new person wasn't sent.\n1 unclear save. See Admin > Elvanto link.");
  });
});

describe('header words', () => {
  it('never seen: Can\'t tell. Waiting for the PC.', () => {
    const html = run({ console: null, mirrors: {}, health: null }, attnOf());
    expect(header(html)).toBe("Can't tell. Waiting for the PC."); expect(hdClass(html)).toBe('off');
    expect(row(html, 'Church PC')).toMatchObject({ dot: 'off', text: 'Never checked in.' });
  });
  it('online but no health at all (old console): Can\'t tell yet, the health rows are off "Not reported yet." and shown', () => {
    const html = run(stOf({ health: null }), attnOf());
    expect(header(html)).toBe("Can't tell yet. Waiting for the PC's first report.");
    for (const l of ['Friday run', 'Alert email', 'Console version']) expect(row(html, l), l).toMatchObject({ dot: 'off', folded: false, text: 'Not reported yet.' });
    expect(row(html, 'Tuesday digest')).toBeUndefined();
  });
  it('M1: no health and the console rev is below 32: the header says the console needs an update; rev 32 or unknown keeps the wait text', () => {
    expect(header(run({ ...stOf({ health: null }), consoleLinkRev: 31 }, attnOf()))).toBe("Can't tell yet. The console needs an update to report.");
    expect(header(run({ ...stOf({ health: null }), consoleLinkRev: 32 }, attnOf()))).toBe("Can't tell yet. Waiting for the PC's first report.");
    expect(header(run({ ...stOf({ health: null }), consoleLinkRev: null }, attnOf()))).toBe("Can't tell yet. Waiting for the PC's first report.");
  });
  it('health present, lastFriday null: "No Friday run yet." shown unfolded and the header stays All good', () => {
    const html = run(stOf({ health: { ...GOOD, lastFriday: null } }), attnOf());
    expect(header(html)).toBe('All good');
    expect(row(html, 'Friday run')).toMatchObject({ dot: 'off', folded: false, text: 'No Friday run yet.' });
  });
  it('singular and plural: 2 problems, 1 thing for you', () => {
    const bad = stOf({ health: { ...GOOD, mail: { ok: false, at: ago(H), code: 'other', since: ago(D) }, lastFriday: { at: ago(D), outcome: 'failed', code: null } } });
    expect(header(run(bad, attnOf()))).toBe('Not working (2 problems)');
    expect(header(run(stOf(), attnOf({ unsent: 1 })))).toBe('1 thing for you');
  });
});

describe('row copy (spec 2.3)', () => {
  it('Friday run: ok, issues (warn), older than 7 d 4 h, exactly 7 d 4 h is still ok', () => {
    const f = (at: string, outcome: string) => row(run(stOf({ health: { ...GOOD, lastFriday: { at, outcome, code: null } } }), attnOf()), 'Friday run')!;
    const a = ago(3 * D);
    expect(f(a, 'done')).toMatchObject({ dot: 'ok', text: `Ran ${dayText(a)}. All done.` });
    expect(f(a, 'issues')).toMatchObject({ dot: 'warn', folded: false, text: `Ran ${dayText(a)} with problems. See the error log below.` });
    const old = ago(FRIDAY_STALE_MS + 1);
    expect(f(old, 'done')).toMatchObject({ dot: 'bad', text: `No Friday run since ${dayText(old)}.` });
    expect(f(ago(FRIDAY_STALE_MS), 'done').dot).toBe('ok');
  });
  it('Alert email ok: Working. Last sent ...', () => {
    const at = ago(H);
    expect(row(run(stOf(), attnOf()), 'Alert email')).toMatchObject({ dot: 'ok', text: `Working. Last sent ${seenText(at)}.` });
  });
  it('Tuesday digest: Sent / Failed; hidden when null or older than 8 days', () => {
    const at = ago(D);
    expect(row(run(stOf(), attnOf()), 'Tuesday digest')!.text).toBe(`Sent ${dayText(at)}.`);
    expect(row(run(stOf({ health: { ...GOOD, digest: { at, outcome: 'failed', code: 'NETWORK' } } }), attnOf()), 'Tuesday digest')).toMatchObject({ dot: 'bad', text: `Failed ${dayText(at)}.` });
    expect(row(run(stOf({ health: { ...GOOD, digest: null } }), attnOf()), 'Tuesday digest')).toBeUndefined();
    expect(row(run(stOf({ health: { ...GOOD, digest: { at: ago(8 * D + 1), outcome: 'done', code: null } } }), attnOf()), 'Tuesday digest')).toBeUndefined();
    expect(row(run(stOf({ health: { ...GOOD, digest: { at: ago(8 * D), outcome: 'done', code: null } } }), attnOf()), 'Tuesday digest')).toBeDefined();
  });
  it('Console version: ok shows the version string, a failed update warns, no update journal hides the row', () => {
    expect(row(run(stOf(), attnOf()), 'Console version')).toMatchObject({ dot: 'ok', text: '11.1@abc1234. Last update OK.' });
    const w = run(stOf({ health: { ...GOOD, update: { ok: false, at: ago(H), code: 'swap-failed' } } }), attnOf());
    expect(row(w, 'Console version')).toMatchObject({ dot: 'warn', folded: false, text: "Update didn't install. The console retries by itself." });
    expect(header(w)).toBe('1 thing for you');
    // R-L1 M3: a rolled-back, broken or stage-failed tag is marked bad and never retried: the copy must not promise a retry
    for (const code of ['rolled-back', 'broken', 'stage-failed']) {
      const t = row(run(stOf({ health: { ...GOOD, update: { ok: false, at: ago(H), code } } }), attnOf()), 'Console version')!;
      expect(t).toMatchObject({ dot: 'warn', folded: false });
      expect(t.text).toContain("Update didn't install.");
      expect(t.text).not.toContain('retries by itself');
    }
    expect(row(run(stOf({ health: { ...GOOD, update: { ok: false, at: ago(H), code: null } } }), attnOf()), 'Console version')!.text).toContain('retries by itself');
    expect(row(run(stOf({ health: { ...GOOD, update: null } }), attnOf()), 'Console version')).toBeUndefined();
  });
  it('Needs you: ok text; attn null omits the row; the error line leaves out console-* rows but keeps the rest', () => {
    expect(row(run(stOf(), attnOf()), 'Needs you')!.text).toBe('Nothing waiting.');
    expect(row(run(stOf(), null), 'Needs you')).toBeUndefined();
    expect(row(run(stOf(), attnOf({ errors: 2, errorsConsole: 2 })), 'Needs you')!.text).toBe('Nothing waiting.');
    expect(row(run(stOf(), attnOf({ errors: 3, errorsConsole: 2 })), 'Needs you')!.text).toBe('1 thing waiting.\n1 problem in the error log.');
  });
  it('_attnCounts returns errorsConsole: only the not-ignored now rows whose code starts console-; errors still counts them (Home unchanged)', () => {
    const g = loadFns(NAMES, `var S = { user: { role: 'admin' } };\n${CONSTS}`);
    const errs = { rows: [{ code: 'console-mail-failed', tier: 'now' }, { code: 'console-update-failed', tier: 'later' }, { code: 'console-friday-failed', tier: 'now', ignored: true },
      { code: 'unclear', tier: 'now' }] };
    const a = g._attnCounts({ uid: 'u', role: 'admin', errs, st: stOf() }, NOW);
    expect(a.errorsConsole).toBe(1); expect(a.errors).toBe(2);
  });
});

describe('guards', () => {
  it('non-admin roles and no status get an empty string', () => {
    for (const role of ['oversight', 'quad', 'leader', 'none']) expect(run(stOf(), attnOf(), role), role).toBe('');
    expect(run(null, attnOf())).toBe('');
  });
  it('Review Focus 1: a future at or mail.since beyond 24 h reads Not reported yet (exactly 24 h allowed)', () => {
    const f = (at: string) => row(run(stOf({ health: { ...GOOD, lastFriday: { at, outcome: 'done', code: null } } }), attnOf()), 'Friday run')!;
    expect(f(ahead(FUTURE_SKEW_MS + 1))).toMatchObject({ dot: 'off', text: 'Not reported yet.' });
    expect(f(ahead(FUTURE_SKEW_MS)).text).toMatch(/^Ran /);
    const m = (since: string | null, at = ago(H)) => row(run(stOf({ health: { ...GOOD, mail: { ok: false, at, code: 'other', since } } }), attnOf()), 'Alert email')!;
    expect(m(ahead(FUTURE_SKEW_MS + 1))).toMatchObject({ dot: 'off', text: 'Not reported yet.' });
    expect(m(ahead(FUTURE_SKEW_MS)).dot).toBe('bad');
    expect(m(ago(D), ahead(FUTURE_SKEW_MS + 1)).dot).toBe('off');
    expect(row(run(stOf({ health: { ...GOOD, update: { ok: false, at: ahead(FUTURE_SKEW_MS + 1), code: 'broken' } } }), attnOf()), 'Console version')).toMatchObject({ dot: 'off', text: 'Not reported yet.' });
    expect(row(run(stOf({ health: { ...GOOD, digest: { at: ahead(FUTURE_SKEW_MS + 1), outcome: 'failed', code: null } } }), attnOf()), 'Tuesday digest')).toBeUndefined();
  });
  it('no who-to-call text anywhere in the panel, in any state', () => {
    const states = [run(stOf(), attnOf()), run(stOf({ health: null }), attnOf()), run({ console: null, health: null }, attnOf()),
      run(stOf({ health: { ...GOOD, mail: { ok: false, at: ago(H), code: 'auth', since: ago(D) }, lastFriday: { at: ago(D), outcome: 'failed', code: null },
        digest: { at: ago(D), outcome: 'failed', code: null }, update: { ok: false, at: ago(H), code: 'broken' } } }), attnOf({ unsent: 2, unclear: 3, errors: 4 })),
      run(stOf({ console: { lastSeenAt: ago(H), online: false } }), attnOf())];
    for (const s of states) expect(text(s)).not.toMatch(/Thomas|\bring\b|\bcall\b/i);
  });
  it('the console version string is escaped', () => {
    const html = run(stOf({ consoleVersion: '<img src=x onerror=1>' }), attnOf());
    expect(html).not.toContain('<img'); expect(html).toContain('&lt;img');
  });
  it('the panel is only in the Is it working? tab: one #ah-status, before #lk-status, none on Home', () => {
    expect(src.match(/id="ah-status"/g)).toHaveLength(1);
    expect(src.indexOf('<div id="ah-status"></div><div id="lk-status"></div>')).toBeGreaterThan(0);
    expect(src.match(/_ahStatusHtml\(/g)!.length).toBe(4); // the definition and its three draw sites (_lkRefreshView, the acts load, _attnPaint)
  });
  it("a health block with no member at all ({}: every member failed validation) reads as no report, never All good", () => {
    const html = run(stOf({ health: {} }), attnOf());
    expect(header(html)).toBe("Can't tell yet. Waiting for the PC's first report.");
    for (const l of ['Friday run', 'Alert email', 'Console version']) expect(row(html, l), l).toMatchObject({ dot: 'off', text: 'Not reported yet.' });
  });
  it('_attnPaint repaints #ah-status (the Needs you row follows the attention cache, R-L1 I-1)', () => {
    expect(extractFn(src, '_attnPaint')).toContain("_ahStatusHtml(LINK.status, _attnMine(), Date.now())");
  });
  it('the SPA mirrors FRIDAY_STALE_MS and FUTURE_SKEW_MS from the server', () => {
    const c = new Function(`${CONSTS}\nreturn _ahStatusConsts;`)();
    expect(c.FRIDAY_STALE_MS).toBe(FRIDAY_STALE_MS);
    expect(c.FUTURE_SKEW_MS).toBe(FUTURE_SKEW_MS);
    expect(c.DIGEST_MS).toBe(8 * D);
  });
});
