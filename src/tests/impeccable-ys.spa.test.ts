// Impeccable review 2026-10-24 (YS SPA UI fixes), run from the REAL page source (extract-and-evaluate).
import { describe, it, expect, vi } from 'vitest';
import { loadFns, loadIndexHtml, extractFn } from './helpers/extract-fn';

const html = loadIndexHtml();

describe('#2 step-0 Complete is off while this year\'s New People flow is missing', () => {
  const NAMES = ['_lkStepBlock', '_lkPeopleFlowFound', '_lkConsentWait', '_lkCanComplete', '_lkTickable', '_lkHubOwned', '_lkFlowFree', '_lkFlowAct', '_lkCap', '_lkCapOff'];
  const PRELUDE = `
    var S = { user: { role: 'admin' }, settings: { ministryConfig: { elvanto: { peopleFlowPrefix: 'Brisbane - Youth - New People' } } } };
    var LINK = { flows: [], fSteps: [], fres: {}, status: null };
    function _ikModuleOn() { return false; }
    function _lkQGet() { return []; }
    function _lkDay(v) { return v; } function _cutoffWords() { return ''; } function _siteInstant() { return 0; } function _consentCutoff() { return ''; }
    function set(o) { if (o.role) S.user.role = o.role; if ('flows' in o) LINK.flows = o.flows; }
  `;
  const f = loadFns(NAMES, PRELUDE, [...NAMES, 'set']);
  const row = (o: any) => ({ rowId: 'r1', flowId: 'F1', flowName: 'Brisbane - Youth - New People 2026', stepId: 'S0', stepName: 'Step 0 - wait 7 days', stepOrder: 1,
    personId: 'p1', name: 'Ava Example', consent: 'ok', dnc: false, consentStep: false, ...o });
  it('found: step 0 can be ticked and completed', () => {
    const r = row({});
    f.set({ role: 'admin', flows: [r] });
    expect(f._lkStepBlock(r)).toBe('');
    expect(f._lkTickable(r)).toBe(true);
  });
  it('missing: step 0 is not tickable and the sheet says why (admin gets the fix, others "Ask the admin.")', () => {
    const r = row({ flowName: 'Follow up - Youth' });
    f.set({ role: 'admin', flows: [r] });
    expect(f._lkTickable(r)).toBe(false);
    expect(f._lkStepBlock(r)).toMatch(/^This year's New People flow wasn't found, so step 0 can't be completed\. In Admin > Youth Setup/);
    f.set({ role: 'oversight' });
    expect(f._lkStepBlock(r)).toMatch(/Ask the admin\.$/);
    f.set({ role: 'admin' });
  });
  it('missing: a later step is unchanged; flows not loaded yet blocks nothing', () => {
    const r = row({ flowName: 'Follow up - Youth', stepName: 'Call' });
    f.set({ flows: [r] });
    expect(f._lkTickable(r)).toBe(true);
    f.set({ flows: null });
    expect(f._lkStepBlock(row({ flowName: 'x' }))).toBe('');
  });
  it('the admin banner and the row gate use the one test', () => {
    expect(extractFn(html, '_lkFlowsHtml')).toContain('if (!_lkPeopleFlowFound()) top +=');
  });
});

describe('#3 sheets are dialogs: focus in, background inert, focus back', () => {
  const run = () => {
    const opener: any = { isConnected: true, focus: () => { log.push('opener'); } };
    const log: string[] = [];
    const title: any = { id: '' };
    const box: any = { attrs: {} as Record<string, string>, setAttribute(k: string, v: string) { this.attrs[k] = v; }, focus: () => log.push('box'), querySelector: () => title };
    const overlay: any = { addEventListener: () => {} };
    const app: any = { style: {}, inert: false };
    const root: any = { _onClose: null, innerHTML: '', querySelector: (s: string) => (s === '.mo-box' ? box : overlay) };
    const document: any = { activeElement: opener, body: {}, getElementById: (id: string) => (id === 'app' ? app : root) };
    // L3 Y10 (Y-?7): modal() draws its close button with icN.
    const fns = new Function('document', 'window', 'setTimeout', 'clearTimeout',
      `${extractFn(html, 'modal')}\n${extractFn(html, 'closeModal')}\nfunction _moFitViewport() {}\nfunction icN() { return ''; }\nreturn { modal, closeModal };`)(document, {}, () => {}, () => {});
    return { fns, log, title, box, app, root, document };
  };
  it('modal() marks the box role=dialog aria-modal, labels it by its title, makes #app inert and focuses the box', () => {
    const t = run();
    t.fns.modal('<div class="mo-title">Pick a service</div>');
    expect(t.root.innerHTML).toContain('role="dialog" aria-modal="true" tabindex="-1"');
    expect(t.title.id).toBe('mo-title');
    expect(t.box.attrs['aria-labelledby']).toBe('mo-title');
    expect(t.app.inert).toBe(true);
    expect(t.log).toEqual(['box']);
  });
  it('closeModal() lifts inert and gives focus back to the opener; a replaced sheet keeps the first opener', () => {
    const t = run();
    t.fns.modal('<p>one</p>');
    t.document.activeElement = { isConnected: true, focus: () => t.log.push('inside') }; // focus moved into the first sheet
    t.fns.modal('<p>two</p>');
    t.fns.closeModal();
    expect(t.app.inert).toBe(false);
    expect(t.log.pop()).toBe('opener');
  });
  it('Esc still closes the open sheet', () => {
    expect(html).toMatch(/if \(e\.key === 'Escape'\) \{\s*const root = document\.getElementById\('modal-root'\);\s*if \(root && root\.innerHTML\) _moDismiss\(\);/);
  });
});

describe('#4 text colours reach 4.5:1', () => {
  const lum = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i]!, 0);
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };
  const tok = (n: string) => html.match(new RegExp(`--${n}:(#[0-9a-f]{6})`))![1]!;
  // L3 DS-X1: the shared token names (ink-3/ink-2/bad on white, page, surface-2 and accent-tint; --line is a border, never a fill under text).
  it('--ink-3, --ink-2 and --bad on white, page, surface-2 and accent-tint', () => {
    for (const fg of ['ink-3', 'ink-2', 'bad']) for (const bg of ['#ffffff', tok('page'), tok('surface-2'), tok('accent-tint')]) {
      if (fg === 'bad' && bg !== '#ffffff' && bg !== tok('page')) continue; // red text sits on cards and the page
      expect(ratio(tok(fg), bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('#6 / #7 touch layout', () => {
  it('#7: Flows / Lifegroup filter chips are 44px tall on touch (a later rule than the 36px one)', () => {
    const i36 = html.indexOf('.lk-ff .fc{min-height:36px'), i44 = html.indexOf('@media(pointer:coarse){.lk-ff .fc{min-height:44px}}');
    expect(i36).toBeGreaterThan(0);
    expect(i44).toBeGreaterThan(i36);
  });
  it('#6: the Bus header row wraps so the settings gear stays on screen', () => {
    expect(html).toContain('<div class="ph bus-head" style="display:flex;');
    expect(html).toMatch(/\.bus-head\{flex-wrap:wrap\}\.bus-head \.bus-head-act\{flex-wrap:wrap;/);
  });
});

describe('#8 form fields have accessible names', () => {
  it('login: Username and Password labels point at their inputs', () => {
    expect(html).toContain('<label class="fl" for="lemail">Username</label><input class="fi" id="lemail"');
    expect(html).toContain('<label class="fl" for="lpw">Password</label><input class="fi" id="lpw"');
  });
  it('every .fl label straight before a field names it with for= (only template-text labels are left)', () => {
    const re = /<label class="fl"( for="([^"]+)")?>((?:(?!<\/label>)[\s\S])*?)<\/label>\s*<(?:input|select|textarea)\b([^>]*)>/g;
    const bad: string[] = [];
    for (let m; (m = re.exec(html));) {
      const id = /\sid="([^"]+)"/.exec(m[4]!), txt = m[3]!;
      if (!m[1] || !id || id[1] !== m[2]) { if (!/^\$\{/.test(txt.trim())) bad.push(txt.slice(0, 40)); }
    }
    expect(bad).toEqual([]);
  });
  it('the Home "Choose your name" pick and the Bus add box have names', () => {
    expect(html).toContain('id="home-leader-pick" aria-label="Choose your name"');
    expect(html).toContain('id="bus-q" aria-label="Search a student to add a lift"');
  });
});

describe('#10 the service worker serves the cached shell after 1 s on a slow network', () => {
  const sw = (fetch: () => Promise<any>, cache: any) => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8');
    const handlers: Record<string, any> = {}, puts: any[] = [], waits: any[] = [];
    const self = { addEventListener: (t: string, f: any) => { handlers[t] = f; } };
    const caches = { match: () => Promise.resolve(cache), open: () => Promise.resolve({ put: (_r: any, v: any) => { puts.push(v); return Promise.resolve(); } }) };
    new Function('self', 'caches', 'fetch', src)(self, caches, fetch);
    let out: any;
    handlers.fetch({ request: { method: 'GET', url: 'https://x.test/' }, respondWith: (p: any) => { out = p; }, waitUntil: (p: any) => waits.push(p) });
    return { out: () => out, puts, waits, src };
  };
  it('Y29: the shell waits 1 s for the network', () => {
    expect(sw(() => Promise.resolve({ ok: false }), null).src).toMatch(/const SHELL_WAIT_MS = 1000;/);
  });
  it('a hung fetch: the cached shell at 1 s; the late network copy is still cached', async () => {
    vi.useFakeTimers();
    let land!: (r: any) => void;
    const net = { ok: true, clone: () => 'fresh-copy' };
    const t = sw(() => new Promise((r) => { land = r; }), 'shell');
    let got: any = null; t.out().then((r: any) => { got = r; });
    await vi.advanceTimersByTimeAsync(900);
    expect(got).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect(got).toBe('shell');
    land(net); await Promise.all(t.waits);
    expect(t.puts).toEqual(['fresh-copy']);
    vi.useRealTimers();
  });
  it('a fast fetch wins; no cached copy keeps waiting for the network', async () => {
    vi.useFakeTimers();
    const net = { ok: true, clone: () => 'c' };
    expect(await sw(() => Promise.resolve(net), 'shell').out()).toBe(net);
    let land!: (r: any) => void;
    const t = sw(() => new Promise((r) => { land = r; }), undefined);
    let got: any = null; t.out().then((r: any) => { got = r; });
    await vi.advanceTimersByTimeAsync(5000);
    expect(got).toBeNull();
    land(net); await vi.advanceTimersByTimeAsync(0);
    expect(got).toBe(net);
    vi.useRealTimers();
  });
  it('the cache version was bumped with the change', () => {
    expect(sw(() => Promise.resolve({ ok: false }), null).src).toMatch(/^const CACHE = 'ysc-v\d+';/);
  });
});

describe('#5 Connection Audit tabs and chips', () => {
  const caSrc = html.slice(html.indexOf('function tabs(page){'));
  it('tabs are the app .tbbtn buttons; chips are .fc buttons with aria-pressed; no clickable spans left', () => {
    expect(extractFn(html, 'tabs')).toContain('<div class="tbbar ca-tabs">');
    expect(extractFn(html, 'caChip')).toContain('<button type="button" class="fc ca-chip2');
    expect(extractFn(html, 'caChip')).toContain('aria-pressed=');
    for (const fn of ['tabs', 'scopeBar', 'quadChips']) expect(extractFn(html, fn)).not.toMatch(/<span[^>]*onclick/);
    expect(caSrc).not.toMatch(/class="ca-tab[ "]/);
  });
  it('touch targets 44px; the scope label, caption and footer are at least the 11px floor', () => {
    expect(html).toContain('@media(pointer:coarse){.ca-tabs .tbbtn,.ca-scope .fc,.ca-quads .fc,.ca-scope-sel{min-height:44px}');
    // L3 DS-Q7: the label size is the shared --f-12.
    expect(html).toMatch(/\.ca-scope-lb\{[^}]*font-size:var\(--f-12\)/);
    // L3 DS-X1: --t-micro / --t-label are --f-12.
    expect(html).toMatch(/\.ca-cap\{font-size:var\(--f-12\)/);
    expect(html).toMatch(/\.ca-foot\{display:block;font-size:var\(--f-12\)/);
    expect(html).not.toMatch(/\.ca-chip2\{[^}]*font-size/);
  });
  it('quick wins: the chevl icon exists; the Term report says "1 person"', () => {
    expect(html).toMatch(/^\s*chevl:\s*'<polyline/m);
    expect(html).toContain("(n=>n+(n===1?' person':' people'))");
  });
});

// Admin health round (10 Dec 2026): System check is a Health row whose state counts the fix rows, so the old reorder is gone.
describe('quick win: Problems never says "All clear" above System check fixes', () => {
  it('the System check row says how many to fix and counts toward the headline', () => {
    const f = extractFn(html, '_awHtml');
    expect(f).toContain("(m.setup.checks || []).filter((c) => c.state === 'fix').length");
    expect(f).toContain("fixes + ' to fix'");
    expect(extractFn(html, 'renderSystemCheck')).not.toContain('insertBefore');
  });
});

describe('UI diff review L2 / L3', () => {
  it('L2: closing a sheet does not refocus a text field opener (no iOS keyboard pop)', () => {
    const log: string[] = [];
    const field: any = { isConnected: true, matches: (s: string) => s.includes('input'), focus: () => log.push('field') };
    const box: any = { setAttribute() {}, focus: () => log.push('box'), querySelector: () => null };
    const app: any = { style: {}, inert: false };
    const root: any = { _onClose: null, innerHTML: '', querySelector: (s: string) => (s === '.mo-box' ? box : { addEventListener() {} }) };
    const document: any = { activeElement: field, body: {}, getElementById: (id: string) => (id === 'app' ? app : root) };
    // L3 Y10 (Y-?7): modal() draws its close button with icN.
    const f = new Function('document', 'window', 'setTimeout', 'clearTimeout',
      `${extractFn(html, 'modal')}\n${extractFn(html, 'closeModal')}\nfunction _moFitViewport() {}\nfunction icN() { return ''; }\nreturn { modal, closeModal };`)(document, {}, () => {}, () => {});
    f.modal('<p>x</p>'); f.closeModal();
    expect(log).toEqual(['box']);
  });
});
