import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';
import { MINISTRY_CONFIG_DEFAULTS, DEFAULT_CONSENT_DECLARATION } from '../core/ministry-config';

const PRE = "const esc = (s) => String(s == null ? '' : s).replace(/[&<>\"']/g, (c) => '&#' + c.charCodeAt(0) + ';'); const icS = (n) => '<i data-i=\"' + n + '\"></i>'; const fmtDay = (v) => 'Mon 5 Oct';";


describe('status line (CN-1: no check button, no unmatched list)', () => {
  it('never checked / last checked with new count; no button and no unmatched list whatever the status holds', () => {
    const { _busConsentStatusHtml } = loadFns(['_busConsentStatusHtml'], PRE);
    expect(_busConsentStatusHtml({ lastChecked: '', lastNew: 0, checking: false, canCheck: true, unmatched: [] })).toMatch(/Never checked/);
    const h = _busConsentStatusHtml({ lastChecked: '2026-10-23T04:00:20Z', lastNew: 2, checking: true, canCheck: true, unmatched: [{ name: 'Nobody Known', submittedAt: '2026-10-21T00:00:00Z' }] });
    expect(h).toMatch(/2 new/); expect(h).not.toMatch(/button|Check for new|couldn.{1,6}t match|Nobody/);
  });
});

describe('address picker consent row (R8)', () => {
  it('_busReadAddress returns {consentFormId} for the consent row', () => {
    const { _busReadAddress } = loadFns(['_busReadAddress'], "const document = { querySelector: () => ({ value: 'consent:f1' }) };");
    expect(_busReadAddress()).toEqual({ consentFormId: 'f1' });
  });
  it('no old consent table leftovers in the SPA', () => {
    const html = loadIndexHtml();
    for (const gone of ['_busConsentBox', 'busSaveConsent', "/consent'", 'bc-given', 'bc-note']) expect(html).not.toContain(gone);
  });
});

describe('Start of year and release notes', () => {
  it('SW bumped; reset text no longer promises to delete bus consents', () => {
    const html = loadIndexHtml();
    expect(html).not.toMatch(/deletes bus parent consents/);
    expect(html).toContain('Drop home consent forms and the record of who filed them are deleted too (Elvanto keeps the original forms).');
    expect(html).toContain('Drop home consent resets on 1 January by itself.'); // L6 AD-X1: Start of year footer
    expect(Number(readFileSync(join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8').match(/const CACHE = 'ysc-v(\d+)'/)![1])).toBeGreaterThanOrEqual(151); // later public/ changes bump it again
  });
});

// F5: the "client default = server default" pin landed at the Task 10 merge.
describe('declaration editor and client defaults', () => {
  it('Drop home settings has the declaration textarea, a reset and the patch key; defaults carry the new keys', () => {
    const html = loadIndexHtml();
    expect(html).toContain('id="bus-decl"');
    expect(html).toContain('consentDeclaration: document.getElementById(\'bus-decl\').value.trim()');
    expect(html).toMatch(/consentDeclaration: '[^']+', consentLastChecked: '', consentLastNew: 0/);
  });
  it('client default = server default (F5, Task 10): the whole busMinistry block, declaration included', () => {
    const src = loadIndexHtml();
    const i = src.indexOf('const MINISTRY_CONFIG_DEFAULTS_CLIENT = {');
    const block = src.slice(i, src.indexOf('\n};', i) + 3);
    // eslint-disable-next-line no-new-func
    const client = new Function(`${block}\nreturn MINISTRY_CONFIG_DEFAULTS_CLIENT;`)();
    expect(client.busMinistry.consentDeclaration).toBe(DEFAULT_CONSENT_DECLARATION);
    expect(client.busMinistry).toEqual(MINISTRY_CONFIG_DEFAULTS.busMinistry); // M7: the suggest keys are mirrored too
    expect(client.modules.busCharter).toBe(MINISTRY_CONFIG_DEFAULTS.modules.busCharter);
    expect(client.elvanto.busConsentFormId).toBe(MINISTRY_CONFIG_DEFAULTS.elvanto.busConsentFormId);
  });
  it('Youth Setup has the Drop home consent form link input (F11)', () => {
    expect(loadIndexHtml()).toContain('setup-elv-bus');
  });
});

describe('fix round 1', () => {
  // CN-2 (D6): the quiet check on a Board load.
  const FRI = new Date('2026-12-04T00:00:00Z'); // Friday 10:00 in Brisbane
  const AUTO = (o: { on?: boolean; day?: number; status?: any; fail?: boolean } = {}) => loadFns(['_busConsentAuto', '_busIsServiceDay'],
    `const BUS = { autoAt: 0, consentStatus: null }; const calls = { gets: [], posts: [] };
     var S = { settings: { ministryConfig: { modules: { busConsentForm: ${o.on === false ? 'false' : 'true'} }, structure: { serviceDayOfWeek: ${o.day == null ? 5 : o.day}, timeZone: 'Australia/Brisbane' } } } };
     const _busQs = () => 'now=x'; const API = { post: async (u) => { calls.posts.push(u); return {}; } };
     const _busGet = async (p) => { calls.gets.push(p); ${o.fail ? 'throw new Error("x");' : ''} return ${JSON.stringify(o.status || { lastChecked: '2026-12-03T00:00:00Z', checking: false })}; };`,
    ['_busConsentAuto', 'calls', 'BUS']);
  it('a service-day Board load with an old last check queues one check, and a second load inside 15 minutes asks nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(FRI); const f = AUTO(); await f._busConsentAuto(); await f._busConsentAuto();
    expect(f.calls.gets).toEqual(['/bus/consent/status']); expect(f.calls.posts).toEqual(['/bus/consent/check?now=x']); vi.useRealTimers();
  });
  it('no call when the form is off, when it is not the service day, when checked under 15 minutes ago, or while a check runs', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(FRI);
    for (const f of [AUTO({ on: false }), AUTO({ day: 3 })]) { await f._busConsentAuto(); expect(f.calls.gets).toEqual([]); expect(f.calls.posts).toEqual([]); }
    const g = AUTO({ status: { lastChecked: new Date().toISOString(), checking: false } }); await g._busConsentAuto(); expect(g.calls.posts).toEqual([]);
    const h = AUTO({ status: { lastChecked: '', checking: true } }); await h._busConsentAuto(); expect(h.calls.posts).toEqual([]); vi.useRealTimers();
  });
  it('a failed status read is quiet', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(FRI); const f = AUTO({ fail: true }); await expect(f._busConsentAuto()).resolves.toBeUndefined(); expect(f.calls.posts).toEqual([]); vi.useRealTimers();
  });
  it('the Board load calls it only on the board tab; the manual check button and its poll are gone', () => {
    const html = loadIndexHtml();
    expect(html).toContain("if (BUS.tab === 'board') _busConsentAuto();");
    for (const w of ['busConsentCheck()', '_busConsentPollTick', 'Check for new consent forms']) expect(html, w).not.toContain(w);
  });
  // Admin health round (10 Dec 2026): a Needs you row on Is it working? ("Drop home forms not matched"), the list in its sheet (#bus-unm).
  it('Admin carries the unmatched forms, filled from the status, admin page only', () => {
    const html = loadIndexHtml();
    expect(html).toContain("unm: ['Drop home forms not matched', 'bus-unm']"); expect(html).toContain("_modOn('busConsentForm')) _busUnmatchedLoad()");
    expect(html).toContain("'Drop home forms not matched'");
    const { _busUnmatchedLoad, el, _aw } = loadFns(['_busUnmatchedLoad', '_unmPaint'], "const esc = (s) => String(s).replace(/</g, '&lt;'); const fmtDay = () => '1 Dec'; const el = { innerHTML: '' }; const document = { getElementById: () => el }; const _busGet = async () => ({ unmatched: [{ name: '<i>Zed', submittedAt: 'x' }] }); const _aw = { unm: null }; function _awPaint() {} var S = { settings: null };", ['_busUnmatchedLoad', 'el', '_aw']);
    return _busUnmatchedLoad().then(() => { expect(_aw.unm).toHaveLength(1); expect(el.innerHTML).toContain('&lt;i>Zed · <span style="white-space:nowrap">1 Dec</span>'); });
  });
  it('a blank declaration saves as the default', () => {
    expect(loadIndexHtml()).toMatch(/bus-decl'\)\.value\.trim\(\) \|\| MINISTRY_CONFIG_DEFAULTS_CLIENT\.busMinistry\.consentDeclaration/);
  });
});
