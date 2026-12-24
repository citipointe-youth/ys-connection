// Rev 36 (25 Dec 2026): a missing grade or gender is set where it shows: the Needs you sheet and Matching.
import { describe, it, expect } from 'vitest';
import { loadFns } from './helpers/extract-fn';

const PRELUDE = `var S = { user: { role: 'admin' }, settings: null };
  var E = globalThis.__ps, API = E.API;
  var setTimeout = (ok) => ok();
  var LINK = { adm: null, status: E.st };
  function _lkDayTime() { return 'Thu 3:00 pm'; }
  var _aw = { ng: E.ng, ngE: {} };
  function _ngLoad() { E.loads++; }
  var Cache = { del: (p) => E.cache.push(p) };
  var document = { getElementById: (id) => (id === 'aw-ng' ? E.el : null) };
  function _gradeWord() { return E.word || 'Year'; } function _gradeList() { return [7, 8, 9]; }`;
function env(o: { reply?: any; end?: any; ng?: any[]; error?: string; st?: any; students?: any[] } = {}) {
  const E: any = { st: o.st, posts: [] as any[], loads: 0, cache: [] as string[], el: { innerHTML: '' },
    ng: o.ng ?? [{ id: 's1', firstName: 'Ruby', lastName: 'Sample', grade: null, gender: 'female' }] };
  E.API = {
    post: async (p: string, b: any) => { if (o.error) throw new Error(o.error); E.posts.push([p, b]); return o.reply ?? { ys: true, elvanto: 'queued', id: 'a1' }; },
    get: async () => o.students ?? [],
    fresh: async () => [o.end ?? { status: 'sent' }],
  };
  (globalThis as any).__ps = E;
  const f = loadFns(['_ngSet', '_ngKeep', '_ngDraw', '_ngPaint', '_ngField', '_ngHas', '_lkActPoll', '_lkRfWait', 'esc', '_icJs'], PRELUDE, ['_ngSet', '_ngKeep', '_ngPaint', '_aw']);
  return { E, f, said: (k = 's1:grade') => f._aw.ngE[k]?.s as string };
}

describe('the Needs you sheet', () => {
  it('one row per student with a select only for what is missing, escaped', () => {
    const h = env({ ng: [{ id: 's1', firstName: 'Ruby', lastName: 'Sample', grade: null, gender: 'female' },
      { id: 's2', firstName: '<b>', lastName: 'Sample', grade: null, gender: '' }] });
    h.f._ngPaint();
    const [a, b] = h.E.el.innerHTML.split('<div class="li">').slice(1) as [string, string];
    expect(a).toContain('_ngSet(&quot;studentId&quot;,&quot;s1&quot;,&quot;grade&quot;,this.value)');
    expect(a).toContain('<option value="">No grade</option><option value="7">Year 7</option>');
    expect(a).not.toContain('&quot;gender&quot;');
    expect(b).toContain('&lt;b&gt; Sample');
    expect(b).toContain('<option value="">No gender</option><option value="male">Male</option><option value="female">Female</option>');
  });
  it('says where it was saved', async () => {
    for (const [reply, end, text] of [
      [{ ys: true, elvanto: 'notLinked' }, null, 'Saved in YS. Not linked to Elvanto, so not sent.'],
      [{ ys: true, elvanto: 'off' }, null, 'Saved in YS. The Elvanto link is off, so not sent.'],
      [{ ys: true, elvanto: 'needsUpdate' }, null, 'Saved in YS. Not sent: the church PC needs an update.'],
      [null, { status: 'sent' }, 'Saved in YS and Elvanto.'],
      [{ ys: false, elvanto: 'queued', id: 'a1' }, { status: 'sent' }, 'Saved in Elvanto.'],
      [null, { status: 'refused', reason: 'locked', detail: 'Elvanto hides that field.' }, 'Saved in YS. Not saved in Elvanto: Elvanto hides that field.'],
      [null, { status: 'unclear' }, 'Not sure it saved in Elvanto. Check it there.'],
      [null, { status: 'pending' }, 'Saved in YS. Waiting for the church PC.'],
      [null, { status: 'claimed' }, 'Saved in YS. Sending to Elvanto.'],
    ] as const) {
      const h = env({ reply, end });
      await h.f._ngSet('studentId', 's1', 'grade', '8');
      expect(h.said()).toBe(text);
      expect(h.E.posts[0]).toEqual(['/link/admin/profile', { studentId: 's1', field: 'grade', value: '8' }]);
    }
  });
  it('a refusal to save says why', async () => {
    const h = env({ error: 'Still sending the last change.' });
    await h.f._ngSet('studentId', 's1', 'grade', '8');
    expect(h.said()).toBe('Still sending the last change.');
    expect(h.E.loads).toBe(0);
  });
  it('Elvanto holds another value: Replace sends what was seen; Keep sends nothing', async () => {
    const h = env({ end: { status: 'refused', reason: 'value-differs', detail: 'Year <8>' } });
    await h.f._ngSet('studentId', 's1', 'grade', '9');
    h.f._ngPaint();
    expect(h.E.el.innerHTML).toContain('Elvanto has Year &lt;8&gt;.');
    expect(h.E.el.innerHTML).toContain('_ngSet(&quot;studentId&quot;,&quot;s1&quot;,&quot;grade&quot;,&quot;9&quot;,true)">Replace with Year 9</button>');
    expect(h.E.el.innerHTML).toContain('_ngKeep(&quot;s1:grade&quot;)">Keep Elvanto\'s</button>');
    await h.f._ngSet('studentId', 's1', 'grade', '9', true);
    expect(h.E.posts[1][1]).toEqual({ studentId: 's1', field: 'grade', value: '9', seen: 'Year <8>' });
    await h.f._ngKeep('s1:grade');
    expect(h.E.posts).toHaveLength(2);
    expect(h.said()).toBe("Kept Elvanto's.");
  });
  it("Keep when YS could not take Elvanto's value: both values are named", async () => {
    const h = env({ end: { status: 'refused', reason: 'value-differs', detail: 'Year 5' }, students: [{ id: 's1', grade: 9 }] });
    await h.f._ngSet('studentId', 's1', 'grade', '9');
    await h.f._ngKeep('s1:grade');
    expect(h.said()).toBe('YS has Year 9, Elvanto has Year 5.');
    h.E.word = 'Grade'; await h.f._ngSet('studentId', 's1', 'grade', '9'); await h.f._ngKeep('s1:grade'); // one word for both
    expect(h.said()).toBe('YS has Grade 9, Elvanto has Grade 5.');
  });
  it('the church PC offline is said while it waits', async () => {
    const h = env({ end: { status: 'pending' }, st: { console: { online: false, lastSeenAt: 'x' } } });
    await h.f._ngSet('studentId', 's1', 'grade', '8');
    expect(h.said()).toBe('Saved in YS. Waiting: church PC offline since Thu 3:00 pm.');
  });
});

describe('Matching', () => {
  it('a row missing both says both', () => {
    (globalThis as any).__ps = { ng: [], el: null };
    const f = loadFns(['_lkAdmMatchHtml', '_ngField', 'esc', '_icJs'], `var S = { settings: null };
      var _aw = { ngE: {} };
      var LINK = { adm: { mf: 'none', roster: [{ personId: 'p1', name: 'Sam Sample', grade: null, gender: null, kind: 'student', match: 'none', noCreate: 'noGender', candidates: [] }] } };
      function _lkLinkBoxHtml() { return ''; } function helpTip() { return ''; } function progBar() { return ''; }
      function _gradeWord() { return 'Year'; } function _gradeList() { return [7, 8, 9]; }`, ['_lkAdmMatchHtml']);
    expect(f._lkAdmMatchHtml()).toContain('No grade or gender in Elvanto.');
  });
  it('a select on Unmatched and Several possible rows that miss a value, posting the Elvanto person; none on Set by hand', () => {
    (globalThis as any).__ps = { ng: [], el: null };
    const f = loadFns(['_lkAdmMatchHtml', '_ngField', 'esc', '_icJs'], `var S = { settings: null };
      var _aw = { ngE: {} };
      var LINK = { adm: { mf: 'none', roster: [
        { personId: 'p1', name: 'Sam Sample', grade: null, gender: 'female', kind: 'student', match: 'none', noCreate: 'badData', candidates: [] },
        { personId: 'p2', name: 'Alex Dummyton', grade: 9, gender: null, kind: 'student', match: 'none', noCreate: 'noGender', candidates: [] },
        { personId: 'p3', name: 'Kit Codeman', grade: null, gender: null, kind: 'student', match: 'ignored', candidates: [] }] } };
      function _lkLinkBoxHtml() { return ''; } function helpTip() { return ''; } function progBar() { return ''; }
      function _gradeWord() { return 'Year'; } function _gradeList() { return [7, 8, 9]; }`, ['_lkAdmMatchHtml', 'LINK']);
    const html = f._lkAdmMatchHtml();
    expect(html).toContain('_ngSet(&quot;personId&quot;,&quot;p1&quot;,&quot;grade&quot;,this.value)');
    expect(html).not.toContain('_ngSet(&quot;personId&quot;,&quot;p1&quot;,&quot;gender&quot;');
    expect(html).toContain('_ngSet(&quot;personId&quot;,&quot;p2&quot;,&quot;gender&quot;,this.value)');
    expect(html).toContain('No gender in Elvanto.');
    expect(html).toContain('No grade in Elvanto.');
    // one line: the selects share the row's buttons and name their field
    expect(html).toMatch(/<div class="lk-acts ng-acts"><select class="fs ng-sel"[^>]*><option value="">Year<\/option>/);
    f.LINK.adm.mf = 'manual';
    expect(f._lkAdmMatchHtml()).not.toContain('_ngSet(');
  });
});
