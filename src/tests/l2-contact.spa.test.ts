// L2-SPA: contact line, contact dot, DNC routing, No consent mark (Tasks 1, 2, 3, 5, 6).
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const STYLE = loadIndexHtml().match(/<style>([\s\S]*?)<\/style>/)![1];

describe('L2-SPA T1 shared CSS', () => {
  it('style block defines ct-line, ct-dot and its four tones, pe-row', () => {
    for (const c of ['ct-line', 'ct-dot', 'ct-ok', 'ct-wait', 'ct-none', 'ct-dnc', 'pe-row']) {
      expect(STYLE, c).toMatch(new RegExp(`\\.${c}\\b[^{]*\\{`));
    }
    expect(STYLE).toMatch(/\.pe-row\{[^}]*min-height:44px/);
  });
});

// ---- Task 2: contact line on the profile (8.1; CH-X3, CH-?5 B, I-2 gap 4) ----

function cl(role = 'leader') {
  const f = loadFns(['esc', 'fmtDay', '_lkDay', 'icS', '_contactLineHtml'],
    `var S = { user: { role: ${JSON.stringify(role)} } }; const IC = {};`, ['_contactLineHtml']);
  return (c: any) => f._contactLineHtml(c === undefined ? {} : { contactDetail: c });
}
const C0 = { until: null, consentOn: null, notReceivedOn: null, dncSince: null, asOf: '2026-12-04T20:30:00Z', stale: false, byName: false };

describe('L2-SPA T2 contact line', () => {
  it('contact line: ok', () => expect(cl()({ ...C0, state: 'ok' })).toContain('OK to contact · as of Sat 5 Dec'));
  it('contact line: assumed', () => expect(cl()({ ...C0, state: 'assumed' })).toContain('OK to contact · assumed (no parent reply) · as of'));
  it('contact line: waiting with until', () => expect(cl()({ ...C0, state: 'waiting', until: '2026-12-11' })).toContain('Consent week: wait until Fri 11 Dec'));
  it('contact line: waiting without until (new person)', () => expect(cl()({ ...C0, state: 'waiting' })).toContain('New person: wait for consent · as of'));
  it('contact line: unmarked', () => expect(cl()({ ...C0, state: 'unmarked' })).toContain('No consent mark yet. Ask the admin. · as of'));
  it('asOf + stale suffix; the site day (not the UTC day) of a timestamp', () => {
    const h = cl()({ ...C0, state: 'ok', stale: true });
    expect(h).toContain('as of Sat 5 Dec (may be out of date)');
    expect(h).toContain('class="ct-line"');
  });
  it('no asOf: no suffix', () => expect(cl()({ ...C0, state: 'ok', asOf: null })).not.toContain('as of'));
  it('contact line: dnc for admin shows since + byName link to Matching', () => {
    const h = cl('admin')({ ...C0, state: 'dnc', dncSince: '2026-12-04T20:30:00Z', byName: true });
    expect(h).toContain('since Sat 5 Dec');
    expect(h).toContain('Matched by name: link them in Matching');
    expect(h).toContain("go('link-admin')");
  });
  it('contact line: dnc for oversight shows since + plain byName text', () => {
    const h = cl('oversight')({ ...C0, state: 'dnc', dncSince: '2026-12-04T20:30:00Z', byName: true });
    expect(h).toContain('since Sat 5 Dec');
    expect(h).toContain('Matched by name: link them in Matching');
    expect(h).not.toContain('go(');
  });
  it('contact line: dnc for a leader shows neither', () => {
    expect(cl('leader')({ ...C0, state: 'dnc', dncSince: '2026-12-04T20:30:00Z', byName: true })).toBe('');
    expect(cl('quad')({ ...C0, state: 'dnc', dncSince: '2026-12-04T20:30:00Z', byName: true })).toBe('');
  });
  it('missing contactDetail (old server) draws nothing', () => expect(cl()(undefined)).toBe(''));
  it('escapes a hostile asOf', () => {
    const h = cl()({ ...C0, state: 'ok', asOf: '<b>x</b>' });
    expect(h).not.toContain('<b>');
  });
  it('profile body calls _contactLineHtml, never consentLine', () => {
    const body = extractFn(loadIndexHtml(), '_sdBodyHtml');
    expect(body).toContain('${_contactLineHtml(s)}');
    expect(body).not.toContain('consentLine(');
    expect(loadIndexHtml()).not.toMatch(/function consentLine\(/);
  });
});

// ---- Task 3: contact dot on Search and My connections rows (8.1) ----
const ROW_PRE = `var S = { user: { role: 'leader' } }; const IC = {};
  function L(k) { return k; } function _lifegroupsOn() { return true; } function _lgAbbr() { return 'LG'; }
  function _streamQual() { return ''; } function _isBirthdayInWeek() { return false; }`;
const dotF = () => loadFns(['esc', 'icS', 'dncChip', '_contactDot', 'studentRow'], ROW_PRE, ['_contactDot', 'studentRow']);
const ROW = { id: 's1', firstName: 'Sample', lastName: 'Dummyton', svcAttended: 1, svcTotal: 2, prevSvcAttended: 0, prevSvcTotal: 0, grpAttended: 0, grpTotal: 0, prevGrpAttended: 0, prevGrpTotal: 0 };

describe('L2-SPA T3 contact dot', () => {
  it('each value -> its tone class and aria-label', () => {
    const { _contactDot } = dotF();
    const want: Record<string, [string, string]> = { ok: ['ct-ok', 'OK to contact'], assumed: ['ct-ok', 'OK to contact'],
      waiting: ['ct-wait', 'Consent week'], unmarked: ['ct-none', 'No consent mark'], dnc: ['ct-dnc', 'Do not contact'] };
    for (const [v, [cls, label]] of Object.entries(want)) {
      expect(_contactDot(v)).toBe(`<span class="ct-dot ${cls}" role="img" aria-label="${label}"></span>`);
    }
  });
  it('missing or unknown -> nothing', () => {
    const { _contactDot } = dotF();
    expect(_contactDot(undefined)).toBe('');
    expect(_contactDot('later')).toBe('');
  });
  it('a dnc row (Search, line mode) holds L4 chip and the dot, dot before the name', () => {
    const h = dotF().studentRow({ ...ROW, dnc: true, contact: 'dnc' }, 'line');
    expect(h).toContain('DO NOT CONTACT');
    expect(h).toContain('ct-dot ct-dnc');
    expect(h).toMatch(/ct-dnc[^>]*><\/span>Sample Dummyton/);
  });
  it('a My connections row (two-line mode) holds the dot', () => {
    expect(dotF().studentRow({ ...ROW, contact: 'waiting' }, 'reason')).toContain('ct-dot ct-wait');
  });
});
