import { describe, it, expect } from 'vitest';
import { loadFns } from './helpers/extract-fn';

// CY-A1 (review 2026-10-19): the admin settles an unclear row: Landed / Not landed, a confirm sheet,
// then POST /link/admin/unclear/:id { landed }. A 404/409 shows the server's message.
const ROW = { id: 'a1', type: 'checkIn', status: 'unclear', name: 'Amy Adams', leaderName: 'Dana Day', detail: 'lease-lost' };

function env() { // the POST answer comes from globalThis.__post
  return loadFns(['_lkAdmUnclearOpen', '_lkAdmUnclearGo'], `
    const LINK = { adm: { acts: [${JSON.stringify(ROW)}] } };
    const out = { modal: '', toast: '', closed: 0, posts: [], reloads: 0 };
    function esc(s) { return String(s); } function _lkVerb(t) { return t === 'checkIn' ? 'Check in' : t; }
    function modal(h) { out.modal = h; } function closeModal() { out.closed++; } function toast(t) { out.toast = t; }
    const API = { post: (p, b) => { out.posts.push([p, b]); return __post(p, b); } };
    async function _lkAdmLoadActs() { out.reloads++; }
    function __o() { return out; }`, ['_lkAdmUnclearOpen', '_lkAdmUnclearGo', '__o']);
}

describe('CY-A1 admin Landed / Not landed on an unclear row', () => {
  it('opens a confirm naming the action; only the sheet button posts { landed }', async () => {
    let posted: unknown[] = [];
    (globalThis as any).__post = async (p: string, b: unknown) => { posted = [p, b]; return { ok: true, status: 'sent' }; };
    const f = env();
    f._lkAdmUnclearOpen('a1', true);
    const o = f.__o();
    expect(o.modal).toContain('Check in · Amy Adams');
    expect(o.modal).toContain('Is it in Elvanto?');
    expect(o.modal).toContain('Marks it Saved. Nothing is sent.');
    expect(o.modal).toContain('_lkAdmUnclearGo()');
    expect(o.posts).toHaveLength(0);
    await f._lkAdmUnclearGo();
    expect(posted).toEqual(['/link/admin/unclear/a1', { landed: true }]);
    expect(o.reloads).toBe(1);
    expect(o.toast).toBe('Marked: in Elvanto');
  });

  it('Not landed posts landed:false; a 409 shows the server message and still reloads', async () => {
    (globalThis as any).__post = async () => { throw Object.assign(new Error('This is no longer waiting for a check.'), { status: 409 }); };
    const f = env();
    f._lkAdmUnclearOpen('a1', false);
    expect(f.__o().modal).toContain('>Not in Elvanto</button>');
    expect(f.__o().modal).not.toMatch(/Not landed/);
    await f._lkAdmUnclearGo();
    expect(f.__o().posts[0]).toEqual(['/link/admin/unclear/a1', { landed: false }]);
    expect(f.__o().toast).toBe('This is no longer waiting for a check.');
    expect(f.__o().reloads).toBe(1);
  });

  it('Saves to check puts both buttons on each unclear row (ids only in the handler)', () => {
    const { _lkAdmSavesHtml } = loadFns(['_lkAdmSavesHtml', '_lkUmNote', '_lkRcHtml', '_lkRcDone', '_lkRcType'], `
      const _LK_RC = {}; function _lkAge() { return ''; } function fmtDay(d) { return 'day ' + d; }
      const LINK = { status: { console: { lastSeenAt: null }, mirrors: {} }, adm: { acts: [${JSON.stringify(ROW)}], aErr: null } };
      function esc(s) { return String(s); } function icS() { return ''; } function _lkEvents() { return {}; } function _lkWord(a, b) { return b; }
      function _lkRevLine() { return ''; } function _lkVerb(t) { return t; } function progBar() { return ''; } function _lkAt() { return ''; }`);
    const h = _lkAdmSavesHtml();
    expect(h).toContain(`_lkAdmUnclearOpen('a1',true)`);
    expect(h).toContain(`_lkAdmUnclearOpen('a1',false)`);
    expect(h).toContain("It's in Elvanto</button>");
    expect(h).toContain('Not in Elvanto</button>');
    expect(h).not.toMatch(/>Landed<|>Not landed</);
  });

  it('an older unclear row (not in the today list) still gets both buttons, and the load asks for status=unclear', async () => {
    const OLD = { ...ROW, id: 'old1' };
    const f = loadFns(['_lkAdmStatusHtml', '_lkAdmSavesHtml', '_lkRcHtml', '_lkRcDone', '_lkRcType', '_lkUcLeft', '_lkUmNote', '_lkAdmLoadActs', '_lkAdmUnclearOpen'], `
      const _LK_RC = {}; function _lkAge() { return ''; } function fmtDay(d) { return d; } function _attnPaint() {}
      const LINK = { status: { console: { lastSeenAt: null }, mirrors: {} }, adm: { acts: null, aErr: null } };
      const asked = [], out = { modal: '' };
      const API = { fresh: async (p) => { asked.push(p); return p.indexOf('status=unclear') >= 0 ? [${JSON.stringify(OLD)}] : []; } };
      function _lkToday() { return '2026-10-19'; } function _lkAdmDraw() {} function _awPaint() {} function _attnMine() { return {}; } function modal(h) { out.modal = h; }
      function esc(s) { return String(s); } function icS() { return ''; } function _lkEvents() { return {}; } function _lkWord(a, b) { return b; }
      function _lkRevLine() { return ''; } function _lkVerb(t) { return t; } function progBar() { return ''; } function _lkAt() { return ''; }
      function __o() { return { asked, out }; }`, ['_lkAdmSavesHtml', '_lkAdmLoadActs', '_lkAdmUnclearOpen', '__o']);
    await f._lkAdmLoadActs();
    expect(f.__o().asked).toContain('/link/actions?status=unclear');
    expect(f._lkAdmSavesHtml()).toContain(`_lkAdmUnclearOpen('old1',false)`);
    f._lkAdmUnclearOpen('old1', true);
    expect(f.__o().out.modal).toContain('Amy Adams');
  });

  it('two unclear reports for one group read apart by their own dates', () => {
    const rep = (id: string, serviceDate: string) => ({ id, type: 'submitReport', status: 'unclear', name: 'Sample Group', leaderName: 'Dana Day', serviceDate });
    const { _lkAdmSavesHtml } = loadFns(['_lkAdmSavesHtml', '_lkUmNote', '_lkRcHtml', '_lkRcDone', '_lkRcType'], `
      const _LK_RC = {}; function _lkAge() { return ''; } function fmtDay(d) { return 'day ' + d; } function esc(s) { return String(s); } function _lkVerb(t) { return t; }
      const LINK = { status: { console: {} }, adm: { acts: [], unclear: ${JSON.stringify([rep('a1', '2026-11-27'), rep('a2', '2026-12-04')])} } };`);
    const h = _lkAdmSavesHtml();
    expect(h).toContain('submitReport · day 2026-11-27 · Dana Day');
    expect(h).toContain('submitReport · day 2026-12-04 · Dana Day');
  });
});
