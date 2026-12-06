import { describe, it, expect } from 'vitest';
import { loadFns } from './helpers/extract-fn';

// Audit 2026-10-12 H2: a grade login could name a leader `<img src=x onerror=...>` and the
// student-detail "Leader Assignments" list rendered it raw, stealing the next admin's token.
const HOSTILE = '<img src=x onerror=alert(1)>';

describe('leader names render inert', () => {
  it('student detail: a hostile leader name is escaped in Leader assignments', () => {
    const f = loadFns(['esc', 'dncBanner', 'consentLine', 'fmtDay', '_sdBodyHtml', '_sdPhonesHtml'],
      `const S = { user: { role: 'admin' } }; let _sdLeaders = []; // L5 T19: Remove reads the leader (IA-78)
       function svcPct() { return null; } function quadChip() { return ''; } function fmtPhone(p) { return p; }
       function fmtBday() { return ''; } function pBar() { return ''; } function L(k) { return k; }
       function icS() { return ''; } function icN() { return ''; } function helpTip() { return ''; } function _prayersOn() { return false; }`,
      ['_sdBodyHtml']);
    const html = f._sdBodyHtml({ id: 's1', firstName: 'Jess', lastName: 'Tran', grade: 9, gender: 'female', grpTotal: 0 }, [{ leaderId: 'L1', leaderName: HOSTILE }]); // L4 T9
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain(HOSTILE);
  });

  it('Connect picker: the "with <leader>" note is escaped', () => {
    const f = loadFns(['esc', 'pickerRow'],
      `function svcPct() { return null; } function isRising() { return false; } function _qualChip() { return ''; }
       function quadChip() { return ''; } function qualChips() { return ''; } function icS() { return ''; } function pBar() { return ''; }`,
      ['pickerRow']);
    const html = f.pickerRow({ id: 's1', firstName: 'Jess', lastName: 'Tran', grade: 9, gender: 'female' }, false, 'with ' + HOSTILE);
    expect(html).not.toContain(HOSTILE);
    expect(html).toContain('&lt;img');
  });
});
