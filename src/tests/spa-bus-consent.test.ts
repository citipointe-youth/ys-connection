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
  it('sits after the charter bus rows and before saved addresses; reads back as {consentFormId}', () => {
    const { _busAddressPicker } = loadFns(['_busAddressPicker', '_busAddrLabel', '_busAcField', '_busSuburb', '_busUuid'], PRE + " const window = {}; const BUS = { ac: {}, view: { vehicles: [{ id: 'v1', kind: 'bus', running: true, endsAddress: '5 Depot Rd, Carina', vehicleId: 'V' }] } };");
    const h = _busAddressPicker([{ id: 'a1', label: 'Home', street: '9 Other Rd', suburb: 'Carina' }], null, false, { formId: 'f1', line1: '1 Test St', city: 'Brisbane City' });
    const bus = h.indexOf('bus:v1'), consent = h.indexOf('consent:f1'), saved = h.indexOf('value="a1"');
    expect(bus).toBeGreaterThan(-1); expect(consent).toBeGreaterThan(bus); expect(saved).toBeGreaterThan(consent);
    expect(h).toMatch(/Consent form · 1 Test St, Brisbane City/);
  });
  it('a picked consent row is the only pre-checked row', () => {
    const { _busAddressPicker } = loadFns(['_busAddressPicker', '_busAddrLabel', '_busAcField', '_busSuburb', '_busUuid'], PRE + ' const window = {}; const BUS = { ac: {}, view: { vehicles: [] } };');
    const h = _busAddressPicker([{ id: 'a1', label: 'Home', street: '9 Other Rd', suburb: 'Carina' }], null, false, { formId: 'f1', line1: '1 Test St', city: 'B', pick: true });
    expect((h.match(/checked/g) || []).length).toBe(1);
    expect(h).toMatch(/value="consent:f1" checked/);
  });
  it('_busReadAddress returns {consentFormId} for the consent row', () => {
    const { _busReadAddress } = loadFns(['_busReadAddress'], "const document = { querySelector: () => ({ value: 'consent:f1' }) };");
    expect(_busReadAddress()).toEqual({ consentFormId: 'f1' });
  });
  it('an unmatched consent address fills New address from the form it already holds (F7)', () => {
    const { _busConsentUnmatched, els, radio, said } = loadFns(['_busConsentUnmatched'],
      "const els = { 'bus-addr-text': { value: '' } }; const radio = { checked: false }; const said = []; const document = { querySelector: () => radio, getElementById: (id) => els[id] }; const toast = (m) => said.push(m);",
      ['_busConsentUnmatched', 'els', 'radio', 'said']);
    expect(_busConsentUnmatched({ code: 'OTHER' }, null)).toBe(false);
    expect(_busConsentUnmatched({ code: 'CONSENT_ADDRESS_UNMATCHED', message: 'Pick it' }, { details: { address: { line1: '1 Test St', city: 'Brisbane City', state: 'QLD', postcode: '4000' } } })).toBe(true);
    expect(els['bus-addr-text'].value).toBe('1 Test St, Brisbane City QLD 4000');
    expect(radio.checked).toBe(true); expect(said).toEqual(['Pick it']);
  });
  it('no old consent table leftovers in the SPA', () => {
    const html = loadIndexHtml();
    for (const gone of ['_busConsentBox', 'busSaveConsent', "/consent'", 'bc-given', 'bc-note']) expect(html).not.toContain(gone);
  });
});

describe('consent form sheet (R2, R3, R6)', () => {
  it('banner first, declaration shows the saved text with both links, the child name filled in', () => {
    const { _bcFormHtml } = loadFns(['_bcFormHtml', '_busAcField', '_busUuid'], PRE + ' const window = {}; const BUS = { ac: {} };');
    const h = _bcFormHtml({ first: 'Jess', last: 'Tranfake', grade: 9, gender: 'f', declaration: 'May [child] ride?' });
    expect(h.indexOf('on the parent')).toBeLessThan(h.indexOf('bc-first'));
    expect(h).toContain('May Jess Tranfake ride?');
    expect(h).toContain('https://citipointechurch.com/privacypolicy'); expect(h).toContain('https://citipointechurch.com/parent-info');
  });
  it('every required field is named when missing; line 2 is optional', () => {
    const { _bcMissing } = loadFns(['_bcMissing']);
    const ok = { first: 'J', last: 'T', grade: '9', gender: 'f', mobile: '0400000001', school: 'X', address: { line1: '1 A St', line2: '', postcode: '4000', city: 'B', state: 'QLD' },
      parentName: 'A', parentPhone: '0400000003', pickup: true };
    expect(_bcMissing(ok)).toBeNull();
    for (const [k, label] of [['school', 'school'], ['parentPhone', 'parent phone'], ['pickup', 'picking up']] as const) expect(_bcMissing({ ...ok, [k]: k === 'pickup' ? null : '' })).toMatch(label);
    expect(_bcMissing({ ...ok, address: { ...ok.address, postcode: '' } })).toMatch(/postcode/);
  });
  it('the confirm gate: Submit stays disabled until the tick (R2)', () => {
    const { _bcConfirmHtml } = loadFns(['_bcConfirmHtml'], PRE);
    const h = _bcConfirmHtml('Alex Tranfake');
    expect(h).toMatch(/I read the declaration to Alex Tranfake and they agreed/);
    expect(h).toMatch(/id="bc-submit"[^>]*disabled/);
  });
  it('result text: sent with drop-off; unconfirmed says check Elvanto, never "try again"', () => {
    const { _bcResultText } = loadFns(['_bcResultText'], "var S = { user: { role: 'admin' } };"); // the boss wording
    expect(_bcResultText({ result: 'sent', dropoff: 'Carindale stop' }).lines.join(' ')).toMatch(/Carindale stop/);
    const u = _bcResultText({ result: 'unconfirmed', dropoff: null, queued: true }).lines.join(' ');
    expect(u).toMatch(/Elvanto/); expect(u).not.toMatch(/try again/i);
  });
  it('a rider opens the form by riderId so a redacted login still works (F6)', () => {
    const src = loadIndexHtml();
    expect(src).toContain("'riderId=' + encodeURIComponent(who.riderId)");
  });
  it('SW bumped; reset text no longer promises to delete bus consents', () => {
    const html = loadIndexHtml();
    expect(html).not.toMatch(/deletes bus parent consents/);
    expect(html).toContain('Bus consent forms and the record of who filed them are deleted too (Elvanto keeps the original forms).');
    expect(html).toContain('Bus consent resets on 1 January by itself.'); // L6 AD-X1: Start of year footer
    expect(Number(readFileSync(join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8').match(/const CACHE = 'ysc-v(\d+)'/)![1])).toBeGreaterThanOrEqual(151); // later public/ changes bump it again
  });
});

// F5: the "client default = server default" pin landed at the Task 10 merge.
describe('declaration editor and client defaults', () => {
  it('Bus settings has the declaration textarea, a reset and the patch key; defaults carry the new keys', () => {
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
  it('Youth Setup has the Bus consent form link input (F11)', () => {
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
  it('Admin carries the unmatched card, filled from the status, admin page only', () => {
    const html = loadIndexHtml();
    expect(html).toContain('<div id="bus-unm"></div>'); expect(html).toContain("_modOn('busConsentForm')) _busUnmatchedLoad()");
    const { _busUnmatchedLoad, el } = loadFns(['_busUnmatchedLoad'], "const esc = (s) => String(s).replace(/</g, '&lt;'); const fmtDay = () => '1 Dec'; const el = { innerHTML: '' }; const document = { getElementById: () => el }; const _busGet = async () => ({ unmatched: [{ name: '<i>Zed', submittedAt: 'x' }] });", ['_busUnmatchedLoad', 'el']);
    return _busUnmatchedLoad().then(() => { expect(el.innerHTML).toContain("couldn't match: 1"); expect(el.innerHTML).toContain('&lt;i>Zed'); });
  });
  it('a late _bcRelookup reply is dropped when the sheet was replaced (house late-reply rule)', async () => {
    let sheet: any = { id: 1 };
    const { _bcRelookup, BUS } = loadFns(['_bcRelookup', '_bcQuery'], `
      const BUS = { bc: { p: { declaration: 'd' }, who: { riderId: 'r' } } };
      const _bcRead = () => ({ first: 'Jess', last: 'Tranfake', address: {} });
      const _here = () => ({ mo: 1 }); const _stillSheet = (h) => globalThis.__sheetSame;
      const _busGet = async (p) => p.includes('search') ? [{ kind: 'student', id: 's1' }] : { address: {}, declaration: 'd2' };
      const busConsentForm = () => { globalThis.__rendered = true; };`, ['_bcRelookup', 'BUS']);
    (globalThis as any).__sheetSame = false; (globalThis as any).__rendered = false;
    await _bcRelookup(); expect((globalThis as any).__rendered).toBe(false); expect(BUS.bc.who).toEqual({ riderId: 'r' });
    (globalThis as any).__sheetSame = true; await _bcRelookup(); expect((globalThis as any).__rendered).toBe(true); expect(BUS.bc.who).toEqual({ studentId: 's1' });
    void sheet;
  });
  it('a blank declaration saves as the default', () => {
    expect(loadIndexHtml()).toMatch(/bus-decl'\)\.value\.trim\(\) \|\| MINISTRY_CONFIG_DEFAULTS_CLIENT\.busMinistry\.consentDeclaration/);
  });
});

describe('consent form Address search (operator 2026-10-23)', () => {
  const DOC = `const els = {}; for (const id of ['bc-line1', 'bc-line2', 'bc-city', 'bc-postcode', 'bc-state']) els[id] = { value: 'old', focused: false, focus() { this.focused = true; } };
    const document = { getElementById: (id) => els[id] || null }; const toasts = []; const toast = (m) => toasts.push(m);
    let reply = null, fail = false, same = true, gate = null; const asked = [];
    const BUS = { ac: {} }; const _here = () => ({ mo: 1 }); const _stillSheet = () => same;
    const _busGet = async (p, q) => { asked.push([p, q]); const g = gate; const r = reply; if (g) await g; if (fail) throw new Error('Address search is unavailable'); return r; };
    const _set = (o) => { if ('reply' in o) reply = o.reply; if ('fail' in o) fail = o.fail; if ('same' in o) same = o.same; if ('gate' in o) gate = o.gate; };`;
  const load = () => loadFns(['_bcFillFromPlace'], DOC, ['_bcFillFromPlace', 'els', 'toasts', 'asked', '_set', 'BUS']);
  const LINES = ['bc-line1', 'bc-line2', 'bc-city', 'bc-postcode', 'bc-state'];
  it('the sheet has one Address search at the top of the block, the five lines below it, and a type-it-in path', () => {
    const { _bcFormHtml } = loadFns(['_bcFormHtml', '_busAcField', '_busUuid'], PRE + ' const window = {}; const BUS = { ac: {} };');
    const h = _bcFormHtml({ first: 'J', last: 'T', address: { line1: '1 <b> St', line2: '-', city: 'B', postcode: '4000', state: 'QLD' } });
    const ac = h.indexOf('id="bc-addr"'), l1 = h.indexOf('id="bc-line1"');
    expect(ac).toBeGreaterThan(-1); expect(l1).toBeGreaterThan(ac);
    for (const id of LINES.slice(1)) expect(h.indexOf('id="' + id + '"')).toBeGreaterThan(l1);
    expect(h).toContain("Can't find it? Type it in"); expect(h).toContain("getElementById('bc-line1').focus()");
    expect(h).toContain('1 &#60;b&#62; St'); // prefill unchanged and escaped
    expect(h).toMatch(/id="bc-line2"[^>]*value=""/); // '-' shows blank
  });
  it('picking a suggestion fills all five lines: a unit case and a no-unit case', async () => {
    const f = load();
    f._set({ reply: { line1: '12 Test St', line2: 'Unit 3', city: 'Carina', postcode: '4152', state: 'QLD' } });
    await f._bcFillFromPlace('pl1', 'sess-0001');
    expect(f.asked[0]).toEqual(['/bus/places/details', 'placeId=pl1&session=sess-0001']);
    expect(LINES.map((id) => f.els[id].value)).toEqual(['12 Test St', 'Unit 3', 'Carina', '4152', 'QLD']);
    f._set({ reply: { line1: '5 Other Rd', line2: '', city: 'Testville', postcode: '4000', state: 'QLD' } });
    await f._bcFillFromPlace('pl2', 'sess-0002');
    expect(LINES.map((id) => f.els[id].value)).toEqual(['5 Other Rd', '', 'Testville', '4000', 'QLD']);
  });
  it('a late details reply is dropped: sheet replaced, or a newer pick', async () => {
    const f = load();
    f._set({ reply: { line1: '12 Test St', line2: '', city: 'C', postcode: '4152', state: 'QLD' }, same: false });
    await f._bcFillFromPlace('pl1', 's');
    expect(f.els['bc-line1'].value).toBe('old');
    let release: () => void = () => {};
    f._set({ same: true, reply: { line1: 'STALE', line2: '', city: 'S', postcode: '1', state: 'QLD' }, gate: new Promise<void>((r) => { release = r; }) });
    const first = f._bcFillFromPlace('pl1', 's');
    f._set({ gate: null, reply: { line1: '2 New St', line2: '', city: 'N', postcode: '4001', state: 'QLD' } });
    await f._bcFillFromPlace('pl2', 's');
    release(); await first;
    expect(f.els['bc-line1'].value).toBe('2 New St');
  });
  it('a Google error leaves manual entry: a toast and line 1 focused, nothing overwritten', async () => {
    const f = load(); f._set({ fail: true });
    await f._bcFillFromPlace('pl1', 's');
    expect(f.toasts).toEqual(['Could not fill in that address. Type it in below.']);
    expect(f.els['bc-line1'].focused).toBe(true); expect(f.els['bc-line1'].value).toBe('old');
  });
  it('manual entry still submits: typed lines with no search pass the check and reach the confirm step', () => {
    const vals: Record<string, string> = { 'bc-first': 'Jess', 'bc-last': 'Tranfake', 'bc-grade': '9', 'bc-gender': 'f', 'bc-mobile': '0400000001', 'bc-school': 'X',
      'bc-line1': '7 Typed St', 'bc-line2': '', 'bc-city': 'Carina', 'bc-postcode': '4152', 'bc-state': 'QLD', 'bc-addr': '', 'bc-pname': 'Alex', 'bc-pphone': '0400000003', 'bc-pickup': 'y' };
    const f = loadFns(['busConsentSubmit', '_bcRead', '_bcMissing'], `const __v = ${JSON.stringify(vals)}; const document = { getElementById: (id) => ({ value: __v[id] || '' }) };
      const BUS = { bc: { p: { declaration: 'd' } } }; const toasts = []; const toast = (m) => toasts.push(m); let shown = ''; const modal = (h) => { shown = h; };
      const _bcConfirmHtml = (p) => 'confirm ' + p; const _shown = () => shown;`, ['busConsentSubmit', 'BUS', 'toasts', '_shown']);
    f.busConsentSubmit();
    expect(f.toasts).toEqual([]); expect(f._shown()).toBe('confirm Alex');
    expect(f.BUS.bc.f.address).toEqual({ line1: '7 Typed St', line2: '', postcode: '4152', city: 'Carina', state: 'QLD' });
  });
  it('busAcPick on the consent field asks for details with the session the suggestions used', () => {
    const f = loadFns(['busAcPick'], `const BUS = { ac: { 'bc-addr': { session: 'sess-old1' } }, acHits: { 'bc-addr': [{ placeId: 'pl9', text: '9 A St' }] } };
      const document = { getElementById: () => null }; const _busUuid = () => 'sess-new1'; const calls = []; const _bcFillFromPlace = (p, s) => calls.push([p, s]);`, ['busAcPick', 'calls', 'BUS']);
    f.busAcPick('bc-addr', 0);
    expect(f.calls).toEqual([['pl9', 'sess-old1']]); expect(f.BUS.ac['bc-addr'].session).toBe('sess-new1');
  });
});

describe('pickup-by visibility', () => {
  it('shown only when pickup is No; hidden on Yes and blank', () => {
    const { _bcPickupShown, row, sel } = loadFns(['_bcPickupShown'],
      "const row = { hidden: false }, sel = { value: '' }; const document = { getElementById: (id) => (id === 'bc-pickup' ? sel : row) };", ['_bcPickupShown', 'row', 'sel']);
    const hiddenFor = (v: string) => { sel.value = v; _bcPickupShown(); return row.hidden; };
    expect([hiddenFor('n'), hiddenFor('y'), hiddenFor(''), hiddenFor('n')]).toEqual([false, true, true, false]);
  });
});

describe('pickup chip and profile line (operator 2026-10-23)', () => {
  const chip = () => loadFns(['_busChipRow', '_busConsentChip', '_busConsentHintHtml', '_busPickupChip'], PRE)._busConsentChip;
  it('profile line text for the three states, escaped; nothing without a pickup', () => {
    const { _busConsentDetailsHtml } = loadFns(['_busConsentDetailsHtml', '_busPickupLine'], PRE);
    const det = { formId: 'f1', submittedAt: '2026-10-05T01:00:00Z', source: 'public', parentName: 'Alex', address: {}, school: 'X' };
    expect(_busConsentDetailsHtml({ year: 2026, current: true, pickup: 'parent', details: { ...det, pickup: true, pickupBy: '' } })).toContain('Pickup: parent at bus spot');
    expect(_busConsentDetailsHtml({ year: 2026, current: true, pickup: 'named', details: { ...det, pickup: false, pickupBy: 'Nan <b>' } })).toContain('Pickup: Nan &#60;b&#62;');
    expect(_busConsentDetailsHtml({ year: 2026, current: true, pickup: 'dropHome', details: { ...det, pickup: false, pickupBy: '' } })).toContain('No pickup named: probably needs a drop home');
    expect(_busConsentDetailsHtml({ year: 2026, current: true, details: det })).not.toMatch(/Pickup|pickup/);
  });
});


