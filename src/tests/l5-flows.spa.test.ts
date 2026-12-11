// L5 T17: Flows short names and a Call button behind the phone gate (CI-Q8, CI-Q9, Y-?6 B). Real functions.
import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml, extractFn } from './helpers/extract-fn';

const html = loadIndexHtml();
const f = loadFns(['_lkFlowShort', '_lkFirstName', '_lkSmsHref', '_lkTextHref', '_smsGreeting', '_lkCallText'],
  `function esc(s) { return String(s); } function fmtPhone(p) { return String(p); } function _lkCatStep() { return false; }`, ['_lkFlowShort', '_lkTextHref', '_smsGreeting', '_lkCallText']);
const row = (x: any = {}) => ({ name: 'Dummyton, Sam', mobile: '0400 000 000', stepName: 'Call or text', ...x });

describe('L5 T17 CI-Q8 flow headers', () => {
  it('drop the site prefix', () => {
    expect(f._lkFlowShort('Brisbane - Youth - New People 2026')).toBe('New People 2026');
    expect(f._lkFlowShort('Other Flow')).toBe('Other Flow');
    expect(f._lkFlowShort('Brisbane - Youth - ')).toBe('Brisbane - Youth - '); // fixer N-2: never an empty header
    expect(extractFn(html, '_lkFlowsHtml')).toContain('esc(_lkFlowShort(f.flowName))');
  });
});

describe('L5 T17 CI-Q9 Call beside Text', () => {
  it('a "Call or text" step with a number: Call (tel:) and Text', () => {
    const r = row(), h = f._lkCallText(r, f._lkTextHref(r));
    expect(h).toContain('href="tel:0400000000">Call</a>');
    expect(h).toContain('>Text</a>');
  });
  it('another step: Text only', () => {
    const r = row({ stepName: 'Welcome text' });
    expect(f._lkCallText(r, f._lkTextHref(r))).not.toContain('tel:');
  });
  it('no number (the gate said no) or DNC: no Call, no Text', () => {
    expect(f._lkTextHref(row({ mobile: null }))).toBe('');
    expect(f._lkTextHref(row({ dnc: true }))).toBe('');
    expect(extractFn(html, '_lkStepHtml')).toContain("href ? _lkCallText(r, href) : '<p class=\"lk-sub\">No mobile number for this person.</p>'");
  });
});

describe('L5 T17 Y-?6 B one column', () => {
  it('max 720, every width', () => {
    expect(extractFn(html, '_lkPaintFlows')).toContain('<div style="max-width:720px;margin:0 auto">');
  });
});
