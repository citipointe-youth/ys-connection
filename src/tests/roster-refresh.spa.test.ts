// Rev 36 (25 Dec 2026): Matching's Refresh button. SPA side.
import { describe, it, expect } from 'vitest';
import { loadFns } from './helpers/extract-fn';

const PRELUDE = `var S = { user: { role: 'admin' } };
  var LINK = { status: { console: { online: true, inWindow: false } }, adm: { mf: 'none', rf: {}, roster: [] } };
  var E = globalThis.__rf, API = E.API;
  var setTimeout = (ok) => ok();
  function _lkAdmDraw() { E.draws.push(Object.values(LINK.adm.rf).map((x) => x.s)); }
  function _lkAdmMatchHtml() { return ''; }
  async function _lkAdmLoadRoster() { E.loads++; if (E.after) LINK.adm.roster = E.after; }
  var Cache = { del: (p) => E.cache.push(p) };
  function _lkStatusLoad() { E.status++; }
  function _lkDayTime() { return 'Thu 3:00 pm'; }
  function _lkTime() { return '4:05 pm'; }`;
const ids = (n: number) => Array.from({ length: n }, (_, i) => 'p' + i);
function env(o: { end?: any; steps?: any[]; post?: () => never } = {}) {
  const E: any = { posts: [] as string[][], draws: [] as string[][], loads: 0, status: 0, cache: [] as string[], after: null };
  const steps = [...(o.steps ?? [])];
  E.API = {
    post: async (_p: string, b: { personIds: string[] }) => { o.post?.(); E.posts.push(b.personIds); return { id: 'row' + E.posts.length }; },
    fresh: async () => [steps.length ? steps.shift() : o.end ?? { status: 'sent' }],
  };
  (globalThis as any).__rf = E;
  const f = loadFns(['_lkAdmRefresh', '_lkActPoll', '_lkRfWait'], PRELUDE, ['_lkAdmRefresh', '_lkRfWait', 'LINK']);
  const says = () => Object.values(f.LINK.adm.rf as Record<string, any>).map((x) => x.s);
  return { E, f, says };
}

describe('the waiting words', () => {
  it('say what the church PC is doing', () => {
    const { f } = env();
    expect(f._lkRfWait({ status: 'pending' })).toBe('Waiting for the church PC');
    expect(f._lkRfWait({ status: 'claimed' })).toBe('Reading Elvanto');
    expect(f._lkRfWait({ status: 'pending', reason: 'console-busy' })).toBe('Waiting: the church PC is busy with the service');
    f.LINK.status.console = { online: false, lastSeenAt: '2026-12-24T05:00:00.000Z' };
    expect(f._lkRfWait({ status: 'pending' })).toBe('Waiting: church PC offline since Thu 3:00 pm');
    f.LINK.status.console = { online: true, inWindow: true };
    expect(f._lkRfWait({ status: 'pending' })).toBe('Waiting: the church PC is busy with the service');
  });
});

describe('Refresh', () => {
  it('sends 60 people as 25, 25 and 10, one after another, then reloads each time', async () => {
    const h = env();
    await h.f._lkAdmRefresh(ids(60));
    expect(h.E.posts.map((p: string[]) => p.length)).toEqual([25, 25, 10]);
    expect([h.E.loads, h.E.status, h.E.cache[0]]).toEqual([3, 3, '/students']);
  });
  it('a changed row says Updated with the time; a row that came back the same says No change', async () => {
    const h = env({ steps: [{ status: 'claimed' }] });
    h.f.LINK.adm.roster = [{ personId: 'p0', grade: null, match: 'none' }, { personId: 'p1', grade: 9, match: 'none' }];
    h.E.after = [{ personId: 'p0', grade: 9, match: 'none' }, { personId: 'p1', grade: 9, match: 'none' }];
    await h.f._lkAdmRefresh(['p0', 'p1']);
    expect(h.E.draws.flat()).toContain('Reading Elvanto');
    expect(h.says()).toEqual(['Updated 4:05 pm', 'No change']);
    expect(h.f.LINK.adm.rfNote).toBe('');
  });
  it('someone who leaves the tab is counted on the tab line', async () => {
    const h = env();
    h.f.LINK.adm.roster = [{ personId: 'p0', match: 'none' }, { personId: 'p1', match: 'none' }];
    h.E.after = [{ personId: 'p1', match: 'none' }];
    await h.f._lkAdmRefresh(['p0', 'p1']);
    expect(h.f.LINK.adm.rfNote).toBe('2 updated, 1 paired or gone');
  });
  it('words each refusal', async () => {
    for (const [end, n, text] of [
      [{ status: 'refused', reason: 'too-old' }, 1, 'Not read in time. Refresh again.'],
      [{ status: 'refused', reason: 'console-cannot-read' }, 1, "Couldn't be read from Elvanto. Try again."],
      [{ status: 'refused', reason: 'console-cannot-read' }, 2, "Some couldn't be read. Refresh again."],
      [{ status: 'unclear' }, 1, "Didn't finish. Refresh again."],
    ] as const) {
      const h = env({ end });
      await h.f._lkAdmRefresh(ids(n));
      expect([h.says()[0], h.E.loads]).toEqual([text, 1]);
    }
  });
  it('an old church PC: one line, nothing else sent, the button free again', async () => {
    const h = env({ post: () => { throw Object.assign(new Error('x'), { code: 'LINK_UNAVAILABLE' }); } });
    await h.f._lkAdmRefresh(ids(30));
    expect(new Set(h.says())).toEqual(new Set(['The church PC needs an update.']));
    expect(h.f.LINK.adm.rf.p29.busy).toBe(false);
  });
  it('no answer in three minutes keeps the last waiting words and frees the button', async () => {
    const h = env({ end: { status: 'pending' } });
    await h.f._lkAdmRefresh(ids(1));
    expect(h.f.LINK.adm.rf.p0).toMatchObject({ s: 'Waiting for the church PC', busy: false });
    expect(h.E.loads).toBe(0);
  });
  it('unchanged waiting words never redraw (a redraw closes a grade list the admin has open)', async () => {
    const h = env({ end: { status: 'pending' } });
    await h.f._lkAdmRefresh(ids(1));
    expect(h.E.draws).toHaveLength(2); // asked, then given up
  });
  it('the people after an unanswered part were never asked for, and say so', async () => {
    const h = env({ end: { status: 'pending' } });
    await h.f._lkAdmRefresh(ids(30));
    expect(h.E.posts).toHaveLength(1);
    expect(h.f.LINK.adm.rf.p24.s).toBe('Waiting for the church PC');
    expect(h.f.LINK.adm.rf.p29).toMatchObject({ s: 'Not asked yet. Refresh again.', busy: false });
  });
});

describe('the Matching rows', () => {
  it('each row has Refresh, the tab line has Refresh all, the words are escaped and a waiting row is off', () => {
    (globalThis as any).__rm = {};
    const f = loadFns(['_lkAdmMatchHtml', 'esc'], `var S = { settings: null };
      var LINK = { adm: { mf: 'none', rf: { 'p<1': { s: '<b>', busy: true } }, rfNote: '1 updated, 1 paired or gone', roster: [
        { personId: 'p<1', name: '<i>Sam', grade: 9, gender: 'female', kind: 'student', match: 'none', candidates: [] },
        { personId: 'p2', name: 'Alex Dummyton', grade: 9, gender: 'male', kind: 'student', match: 'none', candidates: [] }] } };
      function _lkLinkBoxHtml() { return ''; } function helpTip() { return ''; } function progBar() { return ''; } function _gradeWord() { return 'Year'; }
      function _gradeList() { return [7, 8, 9]; }`, ['_lkAdmMatchHtml', 'LINK']);
    const html = f._lkAdmMatchHtml();
    expect(html).not.toContain('<i>Sam');
    expect(html).toContain('&lt;b&gt;');
    expect(html).toContain("_lkAdmRefresh(['p&lt;1'])\" disabled");
    expect(html).toContain("_lkAdmRefresh(['p2'])\">Refresh</button>");
    expect(html).toContain('_lkAdmRefresh(LINK.adm.rfShown)">Refresh all (2)</button>');
    expect(html).toContain('1 updated, 1 paired or gone');
    expect(f.LINK.adm.rfShown).toEqual(['p<1', 'p2']);
  });
  it('a console before rev 36 can do neither, so no Refresh and no grade or gender list; Match and Not in YS stay', () => {
    const f = loadFns(['_lkAdmMatchHtml', '_ngField', 'esc', '_icJs'], `var S = { settings: null }, _aw = { ngE: {} };
      var LINK = { status: { consoleLinkRev: 35 }, adm: { mf: 'none', roster: [
        { personId: 'p1', name: 'Sam Sample', grade: null, gender: 'female', kind: 'student', match: 'none', noCreate: 'badData', candidates: [] },
        { personId: 'p2', name: 'Alex Dummyton', grade: 9, gender: null, kind: 'student', match: 'none', noCreate: 'noGender', candidates: [{ studentId: 's2', name: 'Alex Dummyton', grade: 9 }] }] } };
      function _lkLinkBoxHtml() { return ''; } function helpTip() { return ''; } function progBar() { return ''; }
      function _gradeWord() { return 'Year'; } function _gradeList() { return [7, 8, 9]; }`, ['_lkAdmMatchHtml', 'LINK']);
    const old = f._lkAdmMatchHtml();
    expect(old).not.toMatch(/_lkAdmRefresh|_ngSet|Set it here|Set the grade here/);
    expect(old).toMatch(/_lkAdmMatch\('p2','s2'\)[\s\S]*_lkAdmIgnore\('p2'\)/);
    f.LINK.status.consoleLinkRev = 36;
    expect(f._lkAdmMatchHtml()).toMatch(/_ngSet[\s\S]*_lkAdmRefresh/);
  });
});
