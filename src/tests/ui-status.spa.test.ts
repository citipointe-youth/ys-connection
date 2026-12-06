import { describe, it, expect } from 'vitest';
import { loadIndexHtml, loadFns } from './helpers/extract-fn';

// L3 Y21 (DS-X5, DS-Q6, DS-?1): one status line, a dot and text.
const html = loadIndexHtml().replace(/\r\n/g, '\n');
const css = html.slice(0, html.indexOf('</style>'));
const PRE = 'var _siteHHMM = () => "09:14";';

describe('L3 status line', () => {
  const { _stHtml } = loadFns(['_stHtml', 'esc', '_lkTime'], PRE);
  it('wait, offline', () => {
    const h = _stHtml('wait', 'Waiting to send', { offline: true });
    expect(h).toMatch(/^<span class="st st-wait">/);
    expect(h).toContain('Waiting to send · console offline');
  });
  it('L3 fix S7: only the page-level line is live', () => {
    expect(_stHtml('wait', 'x', { live: true })).toBe('<span class="st st-wait" role="status">x</span>');
    expect(html).toMatch(/function _staleNote\(\).*\{ live: true \}/);
    const pill = html.slice(html.indexOf('function _lkPill()'), html.indexOf('function _lkBoot()'));
    expect(pill.match(/_stHtml\('(wait|send)'.*live: true/g)!.length).toBe(3);
  });
  it('ok with a time', () => {
    const h = _stHtml('ok', 'Saved', { at: '2026-12-05T09:14:00Z' });
    expect(h).toContain('Saved');
    expect(h).toContain('9:14');
  });
  it('bad with onclick is a button; text is escaped', () => {
    expect(_stHtml('bad', 'Not sent. Tap to retry.', { onclick: '_lkRetry()' })).toBe('<button type="button" class="st st-bad" onclick="_lkRetry()">Not sent. Tap to retry.</button>');
    expect(_stHtml('send', '<b>')).toContain('&lt;b&gt;');
  });
  it('no lk-pill left; pills are --r-sm', () => {
    expect(html).not.toContain('lk-pill');
    expect(css).toMatch(/\.pill,\.chip,\.lk-tag,\.lk-nl,\.lk-od,\.lk-chip,\.badge\{[^}]*border-radius:var\(--r-sm\)/);
    expect(css).toMatch(/\.st::before\{[^}]*border-radius:50%/);
    expect(css).toMatch(/\.st-send::before\{animation:/);
    // Step 7 CI-Q3: the landed (ok) state is a tick, not a dot.
    expect(css).toMatch(/\.st-ok::before\{content:"\\2713";[^}]*background:none;border-radius:0/);
  });
  function pill(link: any, q: any[] = []) {
    (globalThis as any).__pl = { link, q };
    return loadFns(['_lkPill', '_stHtml', 'esc', '_lkTime'], PRE + ' var LINK = globalThis.__pl.link; var _lkQGet = () => globalThis.__pl.q;')._lkPill();
  }
  it('_lkPill: bad button when red, wait with the count, send while a row is pending', () => {
    expect(pill({ red: true }, [{ kind: 'checkIn' }])).toContain('<button type="button" class="st st-bad" onclick="_lkRetry()">Not sent. Tap to retry.</button>');
    expect(pill({}, [{ kind: 'checkIn' }, { kind: 'checkIn' }])).toContain('class="st st-wait"');
    expect(pill({}, [{ kind: 'checkIn' }, { kind: 'checkIn' }])).toContain('2 waiting to send');
    expect(pill({ people: { s: { people: [{ mine: true, action: { status: 'claimed' } }] } } })).toContain('class="st st-send"');
    expect(pill({})).toBe('');
  });
});

// L3 Y22 (WD-X1, WD-?1, CI-?2): four states for every role; a reason differs only where a boss goes to Elvanto.
describe('L3 one status vocabulary', () => {
  (globalThis as any).__role = 'admin';
  const f = loadFns(['_lkStatusText', '_lkTellAdmin', '_lkStatusHtml', '_lkStatusTone', '_stHtml', 'esc', '_lkTime', '_lkSay', '_lkBoss'],
    PRE + ' var S = { get user() { return { role: globalThis.__role }; } };');
  const rows: [any, string][] = [
    [{ status: 'queued' }, 'Waiting to send'],
    [{ status: 'pending', reason: null }, 'Waiting to send'],
    [{ status: 'pending', reason: 'awaiting-approval' }, 'Waiting for the new-person form to be approved.'],
    [{ status: 'claimed' }, 'Sending…'],
    [{ status: 'sent', type: 'checkIn' }, 'Checked in'], // L5 CI-Q3
    [{ status: 'sent', type: 'removeFromFlowStep' }, 'Saved'],
    [{ status: 'sent', type: 'checkIn', reason: 'already' }, 'Checked in'],
    [{ status: 'mirror' }, 'Checked in'],
  ];
  for (const role of ['admin', 'quad']) {
    for (const [row, want] of rows) {
      it(`${role}: ${row.status}${row.reason ? ' ' + row.reason : ''}${row.type ? ' ' + row.type : ''}`, () => {
        (globalThis as any).__role = role;
        expect(f._lkStatusText(row)).toBe(want);
      });
    }
  }
  it('sent with resultAt shows the time; the html is a .st line', () => {
    expect(f._lkStatusHtml({ status: 'sent', resultAt: '2026-12-05T09:14:00Z' })).toBe('<span class="st st-ok">Saved 9:14 am</span>');
    expect(f._lkStatusHtml({ status: 'claimed' })).toContain('st st-send');
  });
  it('too-old: admin does it in Elvanto, a quad login tells the admin', () => {
    (globalThis as any).__role = 'admin';
    expect(f._lkStatusText({ status: 'refused', reason: 'too-old' })).toBe('Too late to send. Do it in Elvanto.');
    (globalThis as any).__role = 'quad';
    expect(f._lkStatusText({ status: 'refused', reason: 'too-old' })).toBe('Too late to send. Tell the admin.');
  });
  it('no line says "the system" or puts Elvanto on a waiting or success line; the layer is gone', () => {
    const all = ['admin', 'quad'].flatMap((role) => { (globalThis as any).__role = role; return rows.map(([r]) => f._lkStatusText(r)); });
    for (const t of all) expect(t).not.toMatch(/the system|In Elvanto|Waiting for Elvanto|Sending to Elvanto/i);
    expect(html).not.toMatch(/function (_lkSys|_lkPlainStatus|_lkPlainToast)\(/);
    expect(html.slice(html.indexOf('</style>')).replace(/\/\/.*$/gm, '')).not.toMatch(/the system/i);
  });
});
