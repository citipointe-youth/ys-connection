import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml, extractFnRaw, extractFn } from './helpers/extract-fn';
import { webcrypto } from 'node:crypto';

const prelude = `const crypto = globalThis.__wc; const btoa = (s) => Buffer.from(s, 'binary').toString('base64');`;
(globalThis as any).__wc = webcrypto;

describe('setup generators', () => {
  const f = loadFns(['_genSetupCode', '_genHex32', '_genBase64Key'], prelude);
  it('setup code: 5 groups of 4 from the unambiguous alphabet', () => {
    for (let i = 0; i < 50; i++) expect(f._genSetupCode()).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}(-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}){4}$/);
  });
  it('hex secret is 64 hex chars', () => expect(f._genHex32()).toMatch(/^[0-9a-f]{64}$/));
  it('encryption key is base64 of 32 bytes', () => expect(Buffer.from(f._genBase64Key(), 'base64')).toHaveLength(32));
});

describe('_parseSettingsFile', () => {
  const { _parseSettingsFile } = loadFns(['_parseSettingsFile'], '', ['_parseSettingsFile']);
  it('accepts a file made by exportSettingsFile', () => {
    const r = _parseSettingsFile(JSON.stringify({ kind: 'ys-connection-settings', version: 1, ministryConfig: { branding: { appName: 'X' } }, serviceMinAttendance: 5, termGapDays: 14 }));
    expect(r).toMatchObject({ ministryConfig: { branding: { appName: 'X' } }, serviceMinAttendance: 5, termGapDays: 14 });
  });
  it('drops busMinistry (location-specific)', () => {
    const r = _parseSettingsFile(JSON.stringify({ kind: 'ys-connection-settings', version: 1, ministryConfig: { busMinistry: { churchPlaceId: 'x' } } }));
    expect(r.ministryConfig.busMinistry).toBeUndefined();
  });
  it('returns null for anything else', () => {
    expect(_parseSettingsFile('not json')).toBeNull();
    expect(_parseSettingsFile(JSON.stringify({ kind: 'other' }))).toBeNull();
  });
});

describe('setup values: sessionStorage only, one key', () => {
  it('only _setupGenLoad / _setupGenSave touch storage, with one key', () => {
    const src = loadIndexHtml();
    for (const name of ['_genSetupCode', '_genHex32', '_genBase64Key', 'renderSetup', 'setupGenerate', 'submitCreateAdmin']) {
      const m = new RegExp(`function ${name}\\(`).exec(src);
      expect(m, name).not.toBeNull();
    }
    const block = src.slice(src.indexOf('/* ── SETUP MODULE'), src.indexOf('/* ── END SETUP MODULE'));
    expect(block).not.toMatch(/localStorage/);
    let rest = block;
    for (const n of ['_setupGenLoad', '_setupGenSave', '_setupGenDrop']) {
      const fn = extractFnRaw(block, n);
      // review nit: every storage call in the helpers names the one key, whatever the quoting elsewhere
      expect(fn, n).not.toMatch(/(get|set|remove)Item\((?!'ys\.setup\.generated')/);
      rest = rest.replace(fn, '');
    }
    expect(rest).not.toMatch(/sessionStorage|(get|set|remove)Item\(/);
    expect(extractFnRaw(block, 'setupGenerate')).toMatch(/_setupGenSave\(\)/);
    expect(extractFnRaw(block, 'submitCreateAdmin')).toMatch(/_setupGenDrop\(\); SETUP\.status = null;/);
    expect(block).toMatch(/const SETUP = \{[^}]*generated: _setupGenLoad\(\)/);
  });
  it('F1: logout and a boot that needs no admin drop the stored values', () => {
    const src = loadIndexHtml();
    expect(extractFnRaw(src, '_sessionDrop')).toMatch(/_setupGenDrop\(\)/);
    expect(extractFnRaw(src, 'boot')).toMatch(/if \(!settingsFailed && S\.settings && S\.settings\.needsAdmin === false\) _setupGenDrop\(\);/);
    // carry: the forced sign-out (session expired) drops them too
    const exp = extractFnRaw(src, '_handleAuthExpired');
    expect(exp.slice(exp.indexOf('if (typed)'))).toMatch(/_sessionDrop\(\)/);
  });
  it('step-6 I-1: both sign-out paths share one _sessionDrop; the preview switches share its _viewDrop part', () => {
    const src = loadIndexHtml();
    const view = extractFnRaw(src, '_viewDrop');
    const drop = extractFnRaw(src, '_sessionDrop');
    for (const r of ['_busLogoutReset()', '_stuLogoutReset()', '_npReset()', '_PE = null']) expect(view, r).toContain(r);
    expect(drop).toContain('_viewDrop()');
    for (const r of ['nyReset()', '_setupGenDrop()', '_vgReset()', '_lkSoftReset()']) expect(drop, r).toContain(r);
    const out = extractFnRaw(src, 'doLogout');
    const exp = extractFnRaw(src, '_handleAuthExpired');
    const forced = exp.slice(exp.indexOf('if (typed)'));
    expect(out).toContain('_sessionDrop()');
    expect(forced).toContain('_sessionDrop()');
    // a lane adds its reset to the shared drop, never to one path only
    for (const r of ['_busLogoutReset()', '_stuLogoutReset()', '_npReset()', '_PE = null', 'nyReset()', '_setupGenDrop()']) {
      expect(out, r).not.toContain(r);
      expect(forced, r).not.toContain(r);
    }
    for (const n of ['enterPreview', 'exitPreview']) expect(extractFnRaw(src, n), n).toContain('_viewDrop()');
    expect(exp.slice(0, exp.indexOf('if (typed)'))).toContain('_viewDrop()');
  });
});

describe('SU-Q9 generated values', () => {
  const KEY = 'ys.setup.generated';
  const prelude = `
    var __map = new Map(), __throw = false;
    var store = {
      getItem(k) { if (__throw) throw new Error('blocked'); return __map.has(k) ? __map.get(k) : null; },
      setItem(k, v) { if (__throw) throw new Error('blocked'); __map.set(k, String(v)); },
      removeItem(k) { if (__throw) throw new Error('blocked'); __map.delete(k); },
    };
    var sessionStorage = store;
    var S = { user: null, page: 'home' }, POSTFAIL = null;
    var document = { getElementById: (id) => ({ value: id === 'su-code' ? 'c' : 'password1' }) };
    function toast() {} function renderLogin() {} function _offerSaveCredential() {}
    var SETUP = { status: null, generated: {}, error: null, hint: null };
    var ST = null, FAIL = null;
    var API = { fresh: async () => { if (FAIL) throw FAIL; return ST; }, post: async () => { throw POSTFAIL; } };
    function icS(k) { return ''; }
    function ctl(o) { if ('throws' in o) __throw = o.throws; if ('st' in o) ST = o.st; if ('fail' in o) FAIL = o.fail; if ('postFail' in o) POSTFAIL = o.postFail; if (o.clear) __map.clear(); }
  `;
  const f = loadFns(['esc', '_setupGenLoad', '_setupGenSave', '_setupGenDrop', '_loadSetupStatus', '_setupChecklistHtml', 'submitCreateAdmin'], prelude,
    ['_setupGenLoad', '_setupGenSave', '_loadSetupStatus', '_setupChecklistHtml', 'submitCreateAdmin', 'SETUP', 'S', 'store', 'ctl']);
  const reset = () => { f.ctl({ throws: false, st: null, fail: null, postFail: null, clear: true }); f.SETUP.status = null; f.SETUP.generated = {}; f.S.user = null; };
  const put = (v: any, at = Date.now()) => f.store.setItem(KEY, JSON.stringify({ at, v }));
  const stored = () => { const r = f.store.getItem(KEY); return r === null ? null : JSON.parse(r).v; };

  it('load: stored object comes back', () => {
    reset(); put({ setupCode: 'ABCD-EFGH' });
    expect(f._setupGenLoad()).toEqual({ setupCode: 'ABCD-EFGH' });
  });
  it('F2: a value older than one hour is dropped and removed', () => {
    reset(); put({ setupCode: 'v' }, Date.now() - 3600e3 - 1000);
    expect(f._setupGenLoad()).toEqual({});
    expect(f.store.getItem(KEY)).toBeNull();
    f.store.setItem(KEY, '{"setupCode":"v"}'); // the old shape has no time: dropped too
    expect(f._setupGenLoad()).toEqual({});
  });
  it('F5: only the three ids with string values load', () => {
    reset(); put({ sessionSecret: {}, encryptionKey: 'k', setupCode: 7, other: 'x' });
    expect(f._setupGenLoad()).toEqual({ encryptionKey: 'k' });
  });
  it('load: not a plain object reads as {}', () => {
    reset(); expect(f._setupGenLoad()).toEqual({});
    for (const v of ['null', '[1]', '"x"', '{bad', '7', `{"at":${Date.now()},"v":null}`]) { f.store.setItem(KEY, v); expect(f._setupGenLoad(), v).toEqual({}); }
  });
  it('load and save: storage that throws', () => {
    reset(); f.ctl({ throws: true });
    expect(f._setupGenLoad()).toEqual({});
    f.SETUP.status = { needsAdmin: true, checks: [] }; f.SETUP.generated = { setupCode: 'x' };
    expect(() => f._setupGenSave()).not.toThrow();
    expect(f.SETUP.generated).toEqual({ setupCode: 'x' });
  });
  it('save: empty removes the key; one value stores its JSON', () => {
    reset(); f.SETUP.status = { needsAdmin: true, checks: [] };
    put({ a: 'b' }); f._setupGenSave();
    expect(f.store.getItem(KEY)).toBeNull();
    f.SETUP.generated = { setupCode: 'v' }; f._setupGenSave();
    expect(stored()).toEqual({ setupCode: 'v' });
  });
  it('carry: the hour runs from the first store; a later save does not slide it', () => {
    reset(); f.SETUP.status = { needsAdmin: true, checks: [] };
    const first = Date.now() - 50 * 60e3;
    put({ setupCode: 'v' }, first);
    f.SETUP.generated = { setupCode: 'v', encryptionKey: 'k' }; f._setupGenSave();
    expect(JSON.parse(f.store.getItem(KEY)).at).toBe(first);
    expect(stored()).toEqual({ setupCode: 'v', encryptionKey: 'k' });
    put({ setupCode: 'v' }, Date.now() - 3600e3 - 1000); // an expired store restarts the hour
    f._setupGenSave();
    expect(Date.now() - JSON.parse(f.store.getItem(KEY)).at).toBeLessThan(5000);
  });
  it('F3: signed in (DB outage says needsAdmin) -> never stored', () => {
    reset(); f.S.user = { id: 1 }; f.SETUP.status = { needsAdmin: true, checks: [] }; f.SETUP.generated = { setupCode: 'v' };
    f._setupGenSave();
    expect(f.store.getItem(KEY)).toBeNull();
  });
  it('F4: status unknown (Check again in flight) -> storage untouched', () => {
    reset(); put({ encryptionKey: 'k' }); const before = f.store.getItem(KEY);
    f.SETUP.generated = { encryptionKey: 'k', setupCode: 'v' }; f._setupGenSave();
    expect(f.store.getItem(KEY)).toBe(before);
  });
  it('save: an admin exists -> never stored', () => {
    reset(); f.store.setItem(KEY, '{"a":"b"}');
    f.SETUP.status = { needsAdmin: false, checks: [] }; f.SETUP.generated = { setupCode: 'v' };
    f._setupGenSave();
    expect(f.store.getItem(KEY)).toBeNull();
    expect(f.SETUP.generated).toEqual({ setupCode: 'v' });
  });
  it('a fix row keeps its value across Check again', async () => {
    reset(); const v = 'a'.repeat(64);
    f.SETUP.generated = { sessionSecret: v };
    f.ctl({ st: { needsAdmin: true, checks: [{ id: 'sessionSecret', label: 'x', state: 'fix', generate: true }] } });
    expect(await f._loadSetupStatus()).toBe('ok');
    expect(f.SETUP.generated.sessionSecret).toBe(v);
    expect(stored()).toEqual({ sessionSecret: v });
    expect(f._setupChecklistHtml(f.SETUP.status, { generate: true })).toContain(v);
  });
  it('an ok row drops its value', async () => {
    reset(); f.SETUP.generated = { sessionSecret: 'a'.repeat(64) }; put(f.SETUP.generated);
    f.ctl({ st: { needsAdmin: true, checks: [{ id: 'sessionSecret', label: 'x', state: 'ok', generate: true }] } });
    await f._loadSetupStatus();
    expect(f.SETUP.generated).toEqual({});
    expect(f.store.getItem(KEY)).toBeNull();
  });
  it('a failed read keeps values', async () => {
    reset(); const g = { setupCode: 'v' }; f.SETUP.generated = { ...g }; put(g);
    f.ctl({ fail: { status: 500, message: 'down' } });
    expect(await f._loadSetupStatus()).toBe('error');
    expect(f.SETUP.generated).toEqual(g);
    expect(stored()).toEqual(g);
  });
  for (const status of [401, 403]) it(`F1: ${status} from /setup/status (an admin exists) drops the values`, async () => {
    reset(); f.SETUP.generated = { encryptionKey: 'k' }; put(f.SETUP.generated);
    f.ctl({ fail: { status, message: 'no' } });
    expect(await f._loadSetupStatus()).toBe('login');
    expect(f.SETUP.generated).toEqual({});
    expect(f.store.getItem(KEY)).toBeNull();
  });
  it('F1: 409 from create admin (someone else made it) drops the values', async () => {
    reset(); f.SETUP.status = { needsAdmin: true, checks: [] }; f.SETUP.generated = { encryptionKey: 'k' }; put(f.SETUP.generated);
    f.ctl({ postFail: { status: 409, message: 'An admin exists.' } });
    await f.submitCreateAdmin();
    expect(f.SETUP.generated).toEqual({});
    expect(f.store.getItem(KEY)).toBeNull();
  });
});

describe('SU-Q8 link words', () => {
  const { _setupChecklistHtml } = loadFns(['esc', '_setupChecklistHtml'], 'const SETUP = { generated: {} }; function icS(k) { return ""; }', ['_setupChecklistHtml']);
  const st = (row: any) => ({ checks: [row] });
  const base = { id: 'google', label: 'Google: not set up', state: 'optional', link: 'https://example.org/g' };
  it("link text is the row's linkLabel", () => {
    const html = _setupChecklistHtml(st({ ...base, linkLabel: 'Drop home maps setup guide (optional, 30 min)' }), {});
    expect(html).toContain('>Drop home maps setup guide (optional, 30 min)</a>');
    expect(html).not.toContain('GOOGLE-SETUP.md');
  });
  it('no linkLabel falls back to Setup guide', () => {
    expect(_setupChecklistHtml(st(base), {})).toContain('>Setup guide</a>');
  });
  it('linkLabel is escaped', () => {
    const html = _setupChecklistHtml(st({ ...base, linkLabel: '<b>x</b>' }), {});
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).not.toContain('<b>x</b>');
  });
  it('no link, no anchor', () => {
    const { link, ...noLink } = base;
    expect(_setupChecklistHtml(st(noLink), {})).not.toContain('<a ');
  });
});

// Step 7 re-run (setup-page): a gap under the subtitle, and the page's secondary buttons (Check again, Generate, Copy)
// get an edge: on the setup page they are outlined on the white card instead of a pale fill (fill or border, not both).
describe('step 7 setup page look', () => {
  const h = loadIndexHtml();
  it('scoped class, subtitle gap, outlined secondary buttons', () => {
    expect(extractFn(h, 'renderSetup')).toContain('<div class="pg setup-pg" style="max-width:560px;margin:0 auto">');
    expect(h).toContain('.setup-pg>.help-text{margin-bottom:var(--s3)}');
    expect(h).toContain('.setup-pg .btn-secondary{background:var(--surface);border:1px solid var(--line)}');
  });
});
