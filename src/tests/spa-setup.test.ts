import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml, extractFnRaw } from './helpers/extract-fn';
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
    for (const n of ['_setupGenLoad', '_setupGenSave']) rest = rest.replace(extractFnRaw(block, n), '');
    expect(rest).not.toMatch(/sessionStorage/);
    expect(new Set([...block.matchAll(/'ys\.[\w.]+'/g)].map((m) => m[0]))).toEqual(new Set(["'ys.setup.generated'"]));
    expect(extractFnRaw(block, 'setupGenerate')).toMatch(/_setupGenSave\(\)/);
    expect(extractFnRaw(block, 'submitCreateAdmin')).toMatch(/SETUP\.generated = \{\}; _setupGenSave\(\)/);
    expect(block).toMatch(/const SETUP = \{[^}]*generated: _setupGenLoad\(\)/);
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
    var SETUP = { status: null, generated: {}, error: null, hint: null };
    var ST = null, FAIL = null;
    var API = { fresh: async () => { if (FAIL) throw FAIL; return ST; } };
    function icS(k) { return ''; }
    function ctl(o) { if ('throws' in o) __throw = o.throws; if ('st' in o) ST = o.st; if ('fail' in o) FAIL = o.fail; if (o.clear) __map.clear(); }
  `;
  const f = loadFns(['esc', '_setupGenLoad', '_setupGenSave', '_loadSetupStatus', '_setupChecklistHtml'], prelude,
    ['_setupGenLoad', '_setupGenSave', '_loadSetupStatus', '_setupChecklistHtml', 'SETUP', 'store', 'ctl']);
  const reset = () => { f.ctl({ throws: false, st: null, fail: null, clear: true }); f.SETUP.status = null; f.SETUP.generated = {}; };

  it('load: stored object comes back', () => {
    reset(); f.store.setItem(KEY, '{"setupCode":"ABCD-EFGH"}');
    expect(f._setupGenLoad()).toEqual({ setupCode: 'ABCD-EFGH' });
  });
  it('load: not a plain object reads as {}', () => {
    reset(); expect(f._setupGenLoad()).toEqual({});
    for (const v of ['null', '[1]', '"x"', '{bad', '7']) { f.store.setItem(KEY, v); expect(f._setupGenLoad(), v).toEqual({}); }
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
    f.store.setItem(KEY, '{"a":"b"}'); f._setupGenSave();
    expect(f.store.getItem(KEY)).toBeNull();
    f.SETUP.generated = { setupCode: 'v' }; f._setupGenSave();
    expect(f.store.getItem(KEY)).toBe('{"setupCode":"v"}');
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
    expect(JSON.parse(f.store.getItem(KEY))).toEqual({ sessionSecret: v });
    expect(f._setupChecklistHtml(f.SETUP.status, { generate: true })).toContain(v);
  });
  it('an ok row drops its value', async () => {
    reset(); f.SETUP.generated = { sessionSecret: 'a'.repeat(64) }; f.store.setItem(KEY, JSON.stringify(f.SETUP.generated));
    f.ctl({ st: { needsAdmin: true, checks: [{ id: 'sessionSecret', label: 'x', state: 'ok', generate: true }] } });
    await f._loadSetupStatus();
    expect(f.SETUP.generated).toEqual({});
    expect(f.store.getItem(KEY)).toBeNull();
  });
  it('a failed read keeps values', async () => {
    reset(); const g = { setupCode: 'v' }; f.SETUP.generated = { ...g }; f.store.setItem(KEY, JSON.stringify(g));
    f.ctl({ fail: { status: 500, message: 'down' } });
    expect(await f._loadSetupStatus()).toBe('error');
    expect(f.SETUP.generated).toEqual(g);
    expect(f.store.getItem(KEY)).toBe(JSON.stringify(g));
  });
});

describe('SU-Q8 link words', () => {
  const { _setupChecklistHtml } = loadFns(['esc', '_setupChecklistHtml'], 'const SETUP = { generated: {} }; function icS(k) { return ""; }', ['_setupChecklistHtml']);
  const st = (row: any) => ({ checks: [row] });
  const base = { id: 'google', label: 'Google: not set up', state: 'optional', link: 'https://example.org/g' };
  it("link text is the row's linkLabel", () => {
    const html = _setupChecklistHtml(st({ ...base, linkLabel: 'Bus maps setup guide (optional, 30 min)' }), {});
    expect(html).toContain('>Bus maps setup guide (optional, 30 min)</a>');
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
