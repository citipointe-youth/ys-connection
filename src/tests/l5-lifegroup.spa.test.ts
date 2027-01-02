// L5 T16: one Lifegroup result card, a refused report kept, leader filing (CI-Q7, CI-B5, CI-Q10, CI-?4 B, VA-N1).
import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml, extractFn } from './helpers/extract-fn';
import { dedupeKey } from '../services/link-rules';

const html = loadIndexHtml();
const PRE = `var S = { user: { role: 'leader' }, page: 'link-groups' };
  let LINK = { gres: {}, sentAt: {}, ldrs: [{ id: 'L1', fullName: 'Sam Sample' }], gid: 'G1', rf: null, rfKept: {} };
  let Q = [];
  function _lkQGet() { return Q; } function setQ(q) { Q = q; }
  function getMyLeaderId() { return 'L1'; } function esc(s) { return String(s); } function icS() { return ''; }
  function _lkTime(t) { return 'T(' + t + ')'; } function _lkDay(d) { return d; } function _lkToday() { return '2026-12-04'; }
  function _lkCapOff() { return false; } function _lkFirstLast(n) { return n; } function _lkSay(a) { return a; }
  function _lkStatusText(a) { return 'Refused: ' + a.reason; }
  function _lkReportDateFor() { return { state: 'ok', date: '2026-12-04' }; }`;
const f = loadFns(['_lkReports', '_lkReportOn', '_lkWeekReports', '_lkAddDays', '_lkGroupAct', '_lkReportBtn', '_lkWeekBodyHtml', '_lkReportHtml', '_lkRfRestore'], PRE,
  ['_lkWeekBodyHtml', '_lkRfRestore', '_lkReportOn', 'setQ', 'LINK']);
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const W = { start: '2026-11-30', end: '2026-12-06' };
const G = (x: any = {}) => ({ groupId: 'G1', name: 'Grade 9 Guys', meets: 'Friday', members: [], history: [], lastReport: null, openAction: null, ...x });

describe('L5 T16 CI-Q7 one card after Send', () => {
  it('Waiting to send with Undo while queued, then Saved + time from the poll result', () => {
    f.LINK.sentAt.G1 = { at: Date.parse('2026-12-04T09:00:00Z'), by: 'L1', date: '2026-12-04' };
    f.setQ([{ kind: 'action', id: 'a1', type: 'submitReport', payload: { groupId: 'G1', date: '2026-12-04' } }]);
    const sent = text(f._lkWeekBodyHtml(G(), W));
    expect(sent).toContain('Waiting to send');
    expect(sent).toContain('Undo');
    expect(sent).not.toContain('Edit appears');
    f.setQ([]);
    f.LINK.gres.G1 = { id: 'a1', type: 'submitReport', status: 'sent', date: '2026-12-04', resultAt: '2026-12-04T09:01:00Z' };
    const saved = text(f._lkWeekBodyHtml(G(), W));
    expect(saved).toContain('Saved T(2026-12-04T09:01:00Z)');
    expect(saved).not.toContain('Waiting to send');
  });
  it('once the report loads, the same card says Saved and carries Edit', () => {
    delete f.LINK.gres.G1;
    f.LINK.sentAt.G1.savedAt = '2026-12-04T09:01:00Z';
    const r = { reportId: 'R1', date: '2026-12-04', attendees: [], guests: 0, editable: true };
    const h = text(f._lkWeekBodyHtml(G({ lastReport: r }), W));
    expect(h).toContain('Saved T(2026-12-04T09:01:00Z)');
    expect(h).toContain('Edit');
    expect(h.match(/Saved/g)!.length).toBe(1);
  });
  it('the header keeps refused / unclear only (no second signal)', () => {
    expect(extractFn(html, '_lkGroupHtml')).toContain("!['queued', 'pending', 'claimed', 'sent'].includes(a.status)");
  });
});

describe('L5 T16 CI-B5 a refused report opens again', () => {
  it('ticks and note kept, reason shown', () => {
    const kept = { mode: 'submit', date: '2026-12-04', ticks: { P1: true }, note: 'Good night', err: '' };
    f.LINK.rf = null; f.LINK.rfKept.G1 = kept;
    f.LINK.gres.G1 = { id: 'a1', type: 'submitReport', status: 'refused', reason: 'report-exists' };
    expect(f._lkRfRestore('G1')).toBe(true);
    expect(f.LINK.rf.ticks).toEqual({ P1: true });
    expect(f.LINK.rf.note).toBe('Good night');
    expect(f.LINK.rf.err).toBe('Refused: report-exists');
    expect(f._lkRfRestore('G1')).toBe(false); // once
  });
  it('a sent report does not reopen', () => {
    f.LINK.rf = null; f.LINK.rfKept.G1 = { ticks: {} };
    f.LINK.gres.G1 = { id: 'a2', status: 'sent' };
    expect(f._lkRfRestore('G1')).toBe(false);
  });
  it('send keeps the form; the poll and the group open restore it', () => {
    expect(extractFn(html, '_lkReportSend')).toContain('LINK.rfKept');
    expect(extractFn(html, '_lkResultPoll')).toContain('_lkRfRestore(LINK.gid)');
    expect(extractFn(html, '_lkOpenGroup')).toContain('_lkRfRestore(id)');
  });
});

describe('L5 T16 CI-Q10 / CI-?4 B', () => {
  it('"Only staff see this note" under Private?', () => {
    expect(extractFn(html, '_lkFormHtml')).toMatch(/Private\?<\/label><p class="lk-d">Only staff see this note<\/p>/);
  });
  it('a junior leader files for the groups ?leaderId= returns', () => {
    expect(extractFn(html, '_lkLoadGroups')).toContain("'?leaderId=' + encodeURIComponent(getMyLeaderId())");
  });
});

describe('L5 T16 VA-N1 Sat 28 Nov on a Friday group', () => {
  // Not reproduced in YS: the app and the server both match a report by its exact date, so a Fri 27 Nov report does not
  // block a Sat 28 Nov one. A "report-exists" for that date can only come from the console (Elvanto's own check).
  it('a Fri 27 Nov report does not clash with Sat 28 Nov', () => {
    const g = G({ lastReport: { reportId: 'R9', date: '2026-11-27', attendees: [] } });
    expect(f._lkReportOn(g, '2026-11-28')).toBeNull();
    expect(dedupeKey('submitReport', { groupId: 'G1', date: '2026-11-28' })).not.toBe(dedupeKey('submitReport', { groupId: 'G1', date: '2026-11-27' }));
  });
});
