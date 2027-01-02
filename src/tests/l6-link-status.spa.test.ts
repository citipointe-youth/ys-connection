// L6 T7 (HC-Q6): the Elvanto link status is one sentence plus last seen; the table sits under Details.
import { describe, expect, it } from 'vitest';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const NOW = Date.parse('2026-12-04T08:44:00.000Z'); // Fri 6:44 pm Brisbane
const f = loadFns(['_lkStatusLine', '_lkDayTime', '_lkTime'], '');
const st = (lastSeenAt: string | null, extra: Record<string, unknown> = {}) => ({ console: { lastSeenAt, inWindow: true, consoles: 1, capabilities: {} }, mirrors: {}, ...extra });

describe('L6 link status line', () => {
  it('the three sentences', () => {
    expect(f._lkStatusLine(st('2026-12-04T08:42:00.000Z'), NOW)).toBe('Console last seen Fri 6:42 pm. Leader taps reach Elvanto within a few minutes.');
    expect(f._lkStatusLine(st(null), NOW)).toBe('No console seen yet. Leader taps wait on each phone and go to Elvanto later.');
    expect(f._lkStatusLine(st('2026-12-04T08:04:00.000Z'), NOW)).toBe('Console last seen Fri 6:04 pm. Leader taps wait on each phone and go to Elvanto when the PC is back.');
  });
  it('the status block: the line, Check-in opens outside the window, the table under a closed Details, unclear rows in their own block', () => {
    const LINK = { status: { ...st('2026-12-04T08:42:00.000Z'), nextServiceAt: '2026-12-11T08:00:00.000Z' }, adm: { acts: [], unclear: [
      { id: 'a1', type: 'checkIn', status: 'unclear', name: 'Sample Dummyton', createdAt: '2026-12-04T08:00:00.000Z' }] } };
    (LINK.status.console as any).inWindow = false;
    const g = loadFns(['_lkAdmStatusHtml', '_lkAdmSavesHtml', '_lkRcHtml', '_lkRcDone', '_lkRcType', '_lkStatusLine', '_lkDayTime', '_lkTime'],
      `var LINK = ${JSON.stringify(LINK)}; var esc = (s) => String(s); var icS = () => ''; var progBar = () => 'PROGBAR';
       var _lkRevLine = () => ''; var _lkEvents = () => ({}); var _lkWord = (a, b) => b; var _lkAt = (x) => x; var _lkVerb = (x) => x;
       var _lkUmNote = () => ''; var _lkStatusText = () => ''; var _LK_RC = {}; var _lkAge = () => ''; var fmtDay = (x) => x;`);
    const h = g._lkAdmStatusHtml();
    expect(h).toContain('Console last seen Fri 6:42 pm.');
    expect(h).toContain('Check-in opens Fri 6:00 pm');
    const d = h.indexOf('<details'), e = h.indexOf('</details>');
    expect(d).toBeGreaterThan(-1);
    expect(h.slice(d, d + 40)).not.toContain(' open');
    expect(h.indexOf('Consoles running')).toBeGreaterThan(d);
    expect(h.indexOf('Consoles running')).toBeLessThan(e);
    expect(h).not.toContain("It's in Elvanto</button>");
    const s = g._lkAdmSavesHtml();
    expect(s).toContain("It's in Elvanto</button>");
    expect(s).not.toContain('<details');
  });
});
