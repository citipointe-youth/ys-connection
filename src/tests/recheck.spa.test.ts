import { describe, it, expect } from 'vitest';
import { loadFns } from './helpers/extract-fn';
import { ACTION_TYPES, RECHECK_TYPES } from '../core/link-contract';

// L7 (round 2026-10-21, LINK_REV 15): "Check again" on an unclear save. POST /link/admin/unclear/:id/recheck queues a read-only
// re-check on the console; the SPA polls GET /link/admin/recheck/:rid and shows Saved / Not saved / Still unclear in words.
const ROW = { id: 'a1', type: 'checkIn', status: 'unclear', name: 'Amy Adams', leaderName: 'Dana Day', detail: 'lease-lost' };

function env(answers: unknown[], post: (p: string) => unknown = () => ({ id: 'r1' })) {
  return loadFns(['_lkRecheck'], `
    const out = { posts: [], gets: [], els: {}, left: [] };
    function _lkUcLeft(n) { out.left.push(n); }
    const _LK_RC = {};
    function esc(s) { return String(s); }
    const document = { getElementById: (id) => (out.els[id] = out.els[id] || { outerHTML: '', remove() { this.removed = true; } }) };
    const API = { post: async (p, b) => { out.posts.push(p); return (${post.toString()})(p); },
      fresh: async (p) => { out.gets.push(p); const a = __answers.shift(); if (a instanceof Error) throw a; return a; } };
    const __answers = ${JSON.stringify(answers)};
    function setTimeout(fn) { fn(); }
    function __o() { return { out, rc: _LK_RC }; }`, ['_lkRecheck', '_lkRcHtml', '_lkRcDone', '__o']);
}

const SAVES = ['_lkAdmSavesHtml', '_lkUmNote', '_lkRcHtml', '_lkRcDone', '_lkRcType'];
const SAVES_PRE = "const _LK_RC = {}; function _lkAge() { return ''; } function fmtDay(d) { return d; }";

describe('L7 SPA: Check again', () => {
  it('the button shows only when the console takes recheck; a result shows its words, and Check again stays while still unclear', () => {
    const { _lkRcHtml } = loadFns(['_lkRcHtml', '_lkRcDone'], 'const _LK_RC = { b2: { state: "saved", text: "Saved in Elvanto." }, c3: { state: "unclear", text: "Still unclear: x" } }; function esc(s) { return String(s); }');
    for (const caps of [{}, { recheck: 'off' }]) { // no Check again, but the admin can still settle it by hand
      expect(_lkRcHtml('a1', caps)).not.toContain('_lkRecheck(');
      expect(_lkRcHtml('a1', caps)).toContain("_lkAdmUnclearOpen('a1',true)");
    }
    const h = _lkRcHtml('a1', { recheck: 'live' });
    expect(h).toContain(`onclick="_lkRecheck('a1')"`);
    expect(h).toContain('>Check again<');
    expect(h).toContain('id="lk-rc-a1"');
    const s = _lkRcHtml('b2', { recheck: 'live' });
    expect(s).toContain('Saved in Elvanto.');
    expect(s).not.toContain('Check again');
    expect(_lkRcHtml('c3', { recheck: 'live' })).toContain('Check again');
  });
  it('posts the recheck, polls until an answer, and keeps the answer', async () => {
    const f = env([{ state: 'checking', text: 'Checking Elvanto…' }, { state: 'not-saved', text: 'Not saved in Elvanto. Send it again from the app if it is still needed.' }]);
    await f._lkRecheck('a1');
    const { out, rc } = f.__o();
    expect(out.posts).toEqual(['/link/admin/unclear/a1/recheck']);
    expect(out.gets).toEqual(['/link/admin/recheck/r1', '/link/admin/recheck/r1']);
    expect(rc.a1).toEqual({ state: 'not-saved', text: 'Not saved in Elvanto. Send it again from the app if it is still needed.' });
    expect(out.els['lk-rc-a1'].outerHTML).toContain('Not saved in Elvanto.');
    expect(out.els['lk-rc-a1'].outerHTML).not.toContain('_lkAdmUnclearOpen('); // fix 8: Landed / Not landed go at once
    expect(out.left).toEqual([-1]); // and the badge drops by one
  });
  it('a refused ask (an older console) shows the server words', async () => {
    const f = env([], () => { throw new Error('Do this in Elvanto for now.'); });
    await f._lkRecheck('a1');
    expect(f.__o().rc.a1).toEqual({ state: 'unclear', text: 'Do this in Elvanto for now.' });
  });
  it('no answer after the polls: says so, and Check again can be tapped again', async () => {
    const f = env(Array.from({ length: 70 }, () => ({ state: 'checking', text: 'Checking Elvanto…' })));
    await f._lkRecheck('a1');
    expect(f.__o().rc.a1.state).toBe('unclear');
    expect(f.__o().rc.a1.text).toMatch(/will still check by itself/);
  });
  it('Saves to check puts Check again on each unclear row; the Consents fix line too', () => {
    const { _lkAdmSavesHtml } = loadFns(SAVES, `${SAVES_PRE}
      const LINK = { status: { console: { lastSeenAt: null, capabilities: { recheck: 'live' } }, mirrors: {} }, adm: { acts: [${JSON.stringify(ROW)}], aErr: null } };
      function esc(s) { return String(s); } function icS() { return ''; } function _lkEvents() { return {}; } function _lkWord(a, b) { return b; }
      function _lkRevLine() { return ''; } function _lkVerb(t) { return t; } function progBar() { return ''; } function _lkAt() { return ''; }`);
    const h = _lkAdmSavesHtml();
    expect(h).toContain(`_lkRecheck('a1')`);
    expect(h).toContain(`_lkAdmUnclearOpen('a1',true)`); // the manual way stays
  });
  it('fix 8: a row a re-check settled has no Landed / Not landed (still unclear keeps them)', () => {
    const mk = (st: string) => loadFns(SAVES, `${SAVES_PRE}
      _LK_RC.a1 = { state: '${st}', text: 'x' };
      const LINK = { status: { console: { lastSeenAt: null, capabilities: { recheck: 'live' } }, mirrors: {} }, adm: { acts: [${JSON.stringify(ROW)}], aErr: null } };
      function esc(s) { return String(s); } function icS() { return ''; } function _lkEvents() { return {}; } function _lkWord(a, b) { return b; }
      function _lkRevLine() { return ''; } function _lkVerb(t) { return t; } function progBar() { return ''; } function _lkAt() { return ''; }`)._lkAdmSavesHtml();
    expect(mk('saved')).not.toContain('_lkAdmUnclearOpen(');
    expect(mk('not-saved')).not.toContain('_lkAdmUnclearOpen(');
    expect(mk('unclear')).toContain('_lkAdmUnclearOpen(');
  });
  it('2026-10-22 B3: the Home admin line is short and points at the link page, which explains Check again', async () => {
    const { _attnLines } = loadFns(['_attnLines'], '');
    const l = _attnLines({ role: 'admin', unclear: 1, errors: 0, unsent: 0, waiting: 0, fix: [] }).map((x: string[]) => x[0]);
    expect(l[0]).toBe('1 unclear save. See Admin > Elvanto link.');
    const o = _attnLines({ role: 'admin', unclear: 2, errors: 0, unsent: 0, waiting: 0, fix: [] }).map((x: string[]) => x[0]);
    expect(o[0]).toBe('2 unclear saves. See Admin > Elvanto link.');
  });
  it('YSREL2 fix: no Check again button on an unclear row the console cannot re-check', () => {
    const { _lkAdmSavesHtml } = loadFns(SAVES, `${SAVES_PRE}
      const LINK = { status: { console: { lastSeenAt: null, capabilities: { recheck: 'live' } }, mirrors: {} }, adm: { acts: [${JSON.stringify({ ...ROW, type: 'intakeSave' })}], aErr: null } };
      function esc(s) { return String(s); } function icS() { return ''; } function _lkEvents() { return {}; } function _lkWord(a, b) { return b; }
      function _lkRevLine() { return ''; } function _lkVerb(t) { return t; } function progBar() { return ''; } function _lkAt() { return ''; }`);
    const h = _lkAdmSavesHtml();
    expect(h).not.toContain('_lkRecheck(');
    expect(h).toContain(`_lkAdmUnclearOpen('a1',true)`);
  });
  it('YSREL2 fix: the SPA re-check list is RECHECK_TYPES', () => {
    const { _lkRcType } = loadFns(['_lkRcType'], '');
    for (const t of ACTION_TYPES) expect(_lkRcType(t), t).toBe((RECHECK_TYPES as readonly string[]).includes(t));
  });
});
