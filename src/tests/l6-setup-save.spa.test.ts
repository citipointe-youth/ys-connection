// L6 T13 (VA-B2, VA-B3, VA-B4, DS-B2, BK-B2 SPA): one Save bar, risk-only confirm, error lines, stale-tab refusal.
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();

function mk() { // the PATCH reply comes from globalThis.__l6patch
  const f = loadFns(['saveMinistrySetup', '_ensureSetupDraft', '_setupPatch', '_setupBaseOf', '_setupState', '_setupErrHtml', '_setupErrLines', '_setupModuleMode', '_nyModeOf'], `
    var _setupDraft = null, _setupBase = null, _setupBaseAt = null, _setupErr = null, _setupClean = null, _setupElv = null, _logoModeOverride = null;
    var _setupServiceMinAttendance = null, _setupTermGapDays = null, _shellReady = false, _adminData = { settings: {}, users: [], history: [] };
    var S = {}, __sent = [], __toasts = [];
    var __patch = globalThis.__l6patch;
    var API = { patch: (p, b) => { __sent.push(b); return __patch(b); }, get: () => Promise.reject(new Error('x')) };
    var Cache = { del() {} }; var applyTheme = () => {}; var _navSig = () => ''; var toast = (t) => __toasts.push(t); var toastErr = (t) => __toasts.push('ERR ' + t);
    var renderAdminView = () => {}; var _setupRerender = () => {}; var _setupIntakeOffConfirm = () => {};
    var busy = (btn, w) => Promise.resolve().then(w); var esc = (s) => String(s);
    function __st() { return { sent: __sent, err: _setupErr, at: _setupBaseAt, toasts: __toasts }; }`,
  ['saveMinistrySetup', '_ensureSetupDraft', '_setupErrHtml', '_setupErrLines', '__st']);
  return f;
}
const ok = (at: string) => async () => ({ ministryConfig: { version: 1 }, updatedAt: at });
const fail = (code: string, message: string) => async () => { const e: any = new Error(message); e.code = code; e.status = code === 'SETTINGS_CHANGED' ? 409 : 400; throw e; };

describe('L6 Youth Setup save path', () => {
  it('one Save control: no bottom button, the bar is always drawn', () => {
    expect(HTML).not.toContain('Save Youth Setup</button>');
    const body = extractFn(HTML, '_youthSetupBody');
    expect(body).toContain('<div class="setup-bar${_setupDirty() ? \' dirty\' : \'\'}">');
    expect(body).toContain('id="setup-save"');
  });
  it('sends expectUpdatedAt from the seeded settings, then from the saved reply', async () => {
    (globalThis as any).__l6patch = ok('2026-12-06T02:00:00.000Z');
    const f = mk();
    f._ensureSetupDraft({ ministryConfig: { version: 1 }, updatedAt: '2026-12-06T01:00:00.000Z' });
    await f.saveMinistrySetup();
    await f.saveMinistrySetup();
    const st = f.__st();
    expect(st.sent.map((b: any) => b.expectUpdatedAt)).toEqual(['2026-12-06T01:00:00.000Z', '2026-12-06T02:00:00.000Z']);
  });
  it('a 409 shows the Reload line, not a toast', async () => {
    (globalThis as any).__l6patch = fail('SETTINGS_CHANGED', 'Setup changed on another device. Reload.');
    const f = mk();
    f._ensureSetupDraft({ ministryConfig: { version: 1 }, updatedAt: 'a' });
    await f.saveMinistrySetup();
    const h = f._setupErrHtml();
    expect(h).toContain('Setup changed on another device. Reload.');
    expect(h).toContain('onclick="_setupReload()"');
    expect(f.__st().toasts).toEqual([]);
  });
  it('a refusal is one line per sentence; an Elvanto one adds Go to Elvanto forms', async () => {
    expect(mk()._setupErrLines('A needs B. Turn A off first. C needs D.')).toEqual(['A needs B.', 'Turn A off first.', 'C needs D.']);
    (globalThis as any).__l6patch = fail('BAD_REQUEST', 'Fill in Elvanto for this location. Then select Check forms.');
    const f = mk();
    f._ensureSetupDraft({ ministryConfig: { version: 1 }, updatedAt: 'a' });
    await f.saveMinistrySetup();
    const h = f._setupErrHtml();
    expect(h.match(/<li>/g)).toHaveLength(2);
    expect(h).toContain('Go to Elvanto forms');
    expect(h).toContain('onclick="_setupGoElvanto()"');
  });
  it('no risky change: Save goes straight through with no sheet; a risky one shows only the risk lines', () => {
    const run = (saved: any, draft: any) => {
      const f = loadFns(['_setupRiskyDiff', 'confirmSaveMinistrySetup'], `
        var _adminData = { settings: { ministryConfig: ${JSON.stringify(saved)} }, users: [] }; var _setupDraft = ${JSON.stringify(draft)};
        var __m = null, __saved = []; function modal(h) { __m = h; } function closeModal() {} function saveMinistrySetup(x) { __saved.push(x); }
        function __r() { return { m: __m, saved: __saved }; }`, ['confirmSaveMinistrySetup', '__r']);
      f.confirmSaveMinistrySetup();
      return f.__r();
    };
    const plain = run({}, { branding: { accent: '#336699' } });
    expect(plain.m).toBeNull();
    expect(plain.saved).toEqual([false]);
    const risky = run({ modules: { prayers: true } }, { modules: { prayers: false } });
    expect(risky.m).toContain('This turns Prayers off for everyone.');
    expect(risky.m).not.toContain('This updates live configuration');
    expect(risky.saved).toEqual([]);
  });
});
