// L5 T15: one status wording and a banner by console age (WD-B2, WD-B3, WD-B4, BK-B5, RB-B7, RB-Q4). Real functions.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { loadFns, loadIndexHtml, extractFn } from './helpers/extract-fn';

const html = loadIndexHtml();
const f = loadFns(['_lkBoss', '_lkBanner', '_lkConsoleLine', '_lkTime', '_lkDay', 'fmtDay', '_stHtml'], `
  var S = { user: { role: 'leader' } };
  function role(r) { S.user.role = r; }
  function esc(s) { return String(s); } function icS() { return ''; } function _lkDncText() { return ''; }`, ['_lkBanner', 'role', '_stHtml']);
const text = (h: string) => h.replace(/<[^>]+>/g, '').trim();
const NOW = new Date('2026-12-04T10:00:00Z'); // Fri 8:00 pm Brisbane
const st = (minAgo: number | null, online = false) => ({ console: { online, lastSeenAt: minAgo == null ? null : new Date(NOW.getTime() - minAgo * 60000).toISOString(), capabilities: {}, consoles: 1 } });
afterEach(() => { vi.useRealTimers(); });

describe('L5 T15 banner by console age (RB-Q4, RB-B7, BK-B5)', () => {
  const at = (minAgo: number | null, types: string[], r = 'leader', online = false) => {
    vi.useFakeTimers(); vi.setSystemTime(NOW); f.role(r);
    return text(f._lkBanner(types, st(minAgo, online)));
  };
  it('under 15 min, online, or never seen: nothing', () => {
    expect(at(10, ['checkIn'])).toBe('');
    expect(at(60, ['checkIn'], 'admin', true)).toBe('');
    expect(at(null, ['checkIn'])).toBe('');
  });
  it('15 min to 2 h: since the time, taps send when it is back', () => {
    expect(at(58, ['checkIn'])).toBe('Console offline since 7:02 pm. Taps send when it is back. Use the kiosk tonight.');
    expect(at(58, ['submitReport', 'editReport'])).toBe('Console offline since 7:02 pm. Taps send when it is back.'); // the kiosk is the door's
  });
  it('over 2 h: since the day; the admin checks the PC, everyone else tells the admin', () => {
    expect(at(26 * 60 + 58, ['checkIn'])).toBe('Console offline since Thu 3 Dec. Tell the admin.');
    expect(at(26 * 60 + 58, ['checkIn'], 'oversight')).toBe('Console offline since Thu 3 Dec. Tell the admin.');
    expect(at(26 * 60 + 58, ['checkIn'], 'admin')).toBe('Console offline since Thu 3 Dec. Check the console PC.');
  });
  it('Lifegroups leader gets the banner (and Flows)', () => {
    expect(at(58, ['submitReport', 'editReport'])).toContain('Console offline since');
    expect(at(58, ['completeStep'])).toContain('Console offline since');
  });
  it('never blames the phone', () => {
    for (const m of [20, 200]) for (const r of ['leader', 'admin']) expect(at(m, ['checkIn'], r)).not.toMatch(/phone|No link to Elvanto|shortly/);
  });
});

describe('L5 T15 status words (WD-B2, WD-B3, WD-B4)', () => {
  it('the waiting line names the console', () => {
    expect(text(f._stHtml('wait', 'Waiting to send', { offline: true }))).toBe('Waiting to send · console offline');
  });
  it("no 'Elvanto last reached' and no 'Usually under a minute'", () => {
    expect(html).not.toContain('Elvanto last reached');
    expect(html).not.toContain('Usually under a minute');
  });
  it('a member add says Added then the four-state line, never "syncing to Elvanto"', () => {
    expect(html).not.toContain('syncing to Elvanto');
    expect(extractFn(html, '_lkRfListHtml')).toContain("'<small class=\"lk-addn\">Added</small>' + _lkStatusHtml(r.change, _lkLastSeen())");
  });
});
