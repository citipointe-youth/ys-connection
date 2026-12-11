// Flow steps round, lane C batch 3 (11 Dec 2026): filters, rows, Needs admin, bulk bar, Home. Runs the REAL page source.
import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml, extractFn } from './helpers/extract-fn';

const html = loadIndexHtml();
const NAMES = ['_lkFlowBucket', '_lkFlowShown', '_lkStepBlock', '_lkPeopleFlowFound', '_lkConsentWait', '_lkNotReceived', '_lkDay', 'fmtDay', '_lkFlowFree', '_lkFlowAct', '_lkCap', '_lkCapOff', '_lkCanComplete', '_lkHubOwned',
  '_lkTickable', '_lkSelIds', '_lkFfGet', '_lkFfHtml', '_lkFlowVisible', '_lkStatusTone', '_lkFlowKind', '_lkFlowGroups', '_lkFlowRowHtml', '_lkFlowsHtml', '_lkStatusText', '_lkTellAdmin', '_lkWho',
  '_lkFqGet', '_lkFqHit', '_lkFmGet', '_lkFmPick', '_lkMinePick', '_lkFgGet', '_lkFgOn', '_lkFgAll', '_lkFgPick', '_lkFgHtml', '_lkNeedsHtml', '_lkNeedsToggle', '_lkNeedsDismiss', '_lkNeedsOpen',
  '_lkMyFlowRows', '_lkHomeFlowsHtml', '_lkNotInElvHtml', '_lkNotInElv', '_lkAdmins', '_lkFlowDue', '_lkNeedsReason'];
const PRELUDE = `
  var STORE = {}, SS = {}, ROLE = 'admin', ME = null, QUEUE = [], POSTS = [], IAM = 0, DRAWN = 0, MODALS = [], TOASTS = [];
  var localStorage = { getItem: (k) => (STORE[k] == null ? null : STORE[k]), setItem: (k, v) => { STORE[k] = String(v); } };
  var sessionStorage = { getItem: (k) => (SS[k] == null ? null : SS[k]), setItem: (k, v) => { SS[k] = String(v); } };
  var document = { getElementById: () => null }; function _lkFlowsDraw() { DRAWN++; }
  var S = { get user() { return { role: ROLE }; }, page: 'link-flows' };
  var LINK = { flows: [], fSteps: [], fres: {}, fsel: {}, status: null };
  const LK_FLOW_TYPES = ['completeStep', 'removeFromFlowStep'];
  const LK_FF = [['jg', 'Junior Guys', 'boy'], ['jf', 'Junior Girls', 'girl'], ['sg', 'Senior Guys', 'boy'], ['sf', 'Senior Girls', 'girl']];
  function _ikModuleOn() { return false; }
  function _lkQGet() { return QUEUE.slice(); }
  function _lkBoss() { return ROLE === 'admin' || ROLE === 'oversight'; }
  function getMyLeaderId() { return ME; }
  function _lkIamPick(then) { IAM++; LINK.iamThen = then; }
  function _lkMyName() { return 'Hannah Sample'; }
  function gradeBands() { return { junior: [7, 8, 9], senior: [10, 11, 12] }; }
  function _lkToday() { return '2026-12-11'; }
  function _lkStatusHtml(a) { return 'ST:' + a.status; }
  function _lkLastSeen() { return ''; }
  function _lkTime() { return '7:02 pm'; }
  function _lkOutsideWindow() { return false; }
  function _busGradeChip(g) { return g ? '<chip>' : ''; }
  function dncChip(r) { return r && r.dnc ? '<dnc>' : ''; }
  function icS(k) { return '<i:' + k + '>'; }
  function progBar() { return ''; }
  function _lkSay(a, b) { return ROLE === 'admin' ? a : b; }
  function _lkOpenStep(id) { MODALS.push(id); } function _lkFlowRow(id) { return (LINK.flows || []).find((r) => r.rowId === id); }
  function toast(t) { TOASTS.push(t); }
  function toastErr(t) { TOASTS.push(t); }
  var API = { post: async (p, b) => { POSTS.push([p, b]); return {}; } };
  function esc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function set(o) { if ('role' in o) ROLE = o.role; if ('me' in o) ME = o.me; if ('ss' in o) SS = o.ss; if ('queue' in o) QUEUE = o.queue; }
  function get() { return { POSTS, IAM, DRAWN, MODALS, TOASTS, SS }; }
`;
const f = loadFns(NAMES, PRELUDE, [...NAMES, 'set', 'get', 'LINK']);
const L = f.LINK;
let n = 0;
const R = (o: any = {}) => ({ rowId: o.rowId ?? 'r' + (++n), flowId: 'F1', flowName: 'New People', stepId: 'S1', stepName: 'Call or text', stepOrder: 2,
  personId: 'p' + n, name: 'Zed ' + n, due: '2026-12-12', grade: 8, gender: 'male', mobile: '0412345678', consent: 'ok', dnc: false, consentStep: false, currentLeaderId: null, assignedLeaderId: null, ...o });
const reset = (o: any = {}) => { f.set({ role: 'admin', me: null, ss: {}, queue: [], ...o }); Object.assign(L, { flows: [], fSteps: [], fres: {}, fsel: {}, status: null, fm: undefined, fg: undefined, fq: undefined, ff: undefined, fOpen: undefined, fNeeds: undefined, fNeedsOpen: false }); };
const ids = (rows: any[]) => rows.map((r) => r.rowId);

describe('C2/C7/C34 mine, unassigned, everyone', () => {
  const rows = () => [R({ rowId: 'a', currentLeaderId: 'L1', assignedLeaderId: null, assignedTo: 'Hannah Sample' }), R({ rowId: 'b', currentLeaderId: 'L2', assignedLeaderId: 'L1' }), R({ rowId: 'c' })];
  it('C2 mine uses currentLeaderId (the Elvanto assignee counts, an app assignment that lost does not)', () => {
    reset({ role: 'admin', me: 'L1' }); L.flows = rows(); L.fm = 'mine';
    expect(ids(f._lkFlowVisible())).toEqual(['a']);
  });
  it('C34 three way filter: Everyone, Mine strict, Unassigned = no current leader', () => {
    reset({ role: 'oversight', me: 'L1' }); L.flows = rows();
    L.fm = 'all'; expect(ids(f._lkFlowVisible())).toEqual(['a', 'b', 'c']);
    L.fm = 'mine'; expect(ids(f._lkFlowVisible())).toEqual(['a']);
    L.fm = 'none'; expect(ids(f._lkFlowVisible())).toEqual(['c']);
    const h = f._lkFfHtml(['jg', 'jf', 'sg', 'sf']);
    expect(h).toContain('Everyone'); expect(h).toContain('Unassigned'); expect(h).not.toContain('Only mine');
  });
  it('C7 unassigned kept under only mine for a quad login; another leader goes', () => {
    reset({ role: 'junior', me: 'L1' }); L.flows = rows(); L.fm = 'mine';
    expect(ids(f._lkFlowVisible())).toEqual(['a', 'c']);
    L.fm = 'all'; expect(ids(f._lkFlowVisible())).toEqual(['a', 'b', 'c']);
  });
});

describe('C4 only mine default', () => {
  it('on once "I am" is picked and never toggled; off after a toggle; off without "I am"', () => {
    reset({ role: 'junior', me: 'L1' });
    expect(f._lkFmGet()).toBe('mine');
    f._lkMinePick(false);
    expect(f._lkFmGet()).toBe('all');
    L.fm = undefined; // a reload: the stored choice wins
    expect(f._lkFmGet()).toBe('all');
    reset({ role: 'junior', me: null });
    expect(f._lkFmGet()).toBe('all');
    reset({ role: 'admin', me: 'L1' });
    expect(f._lkFmGet()).toBe('all');
    reset({ role: 'admin', me: 'L1', ss: { yap_lk_flowm: '1' } });
    expect(f._lkFmGet()).toBe('mine'); // the old checkbox value
  });
  it('Only mine without "I am" opens the picker', () => {
    reset({ role: 'junior', me: null });
    f._lkMinePick(true);
    expect(f.get().IAM).toBe(1);
  });
});

describe('C5/C6 search and grade chips for a quad login', () => {
  const rows = () => [R({ rowId: 'a', name: 'Amy Sample', grade: 8 }), R({ rowId: 'b', name: 'Bree Dummyton', grade: 7 }), R({ rowId: 'c', name: 'Cleo Codeman', grade: 9 })];
  it('C5 search all roles', () => {
    reset({ role: 'junior', me: 'L1' }); L.flows = rows(); L.fm = 'all'; L.fq = 'bree';
    expect(ids(f._lkFlowVisible())).toEqual(['b']);
    expect(f._lkFfHtml([])).toContain('Search name');
  });
  it('C6 grade chips: one per grade present, select filters, All clears', () => {
    reset({ role: 'junior', me: 'L1' }); L.flows = rows(); L.fm = 'all';
    const h = f._lkFgHtml();
    expect(h).toContain('>Y7<'); expect(h).toContain('>Y8<'); expect(h).toContain('>Y9<'); expect(h).toContain('>All<'); expect(h).not.toContain('>Y10<');
    f._lkFgPick(8);
    expect(ids(f._lkFlowVisible())).toEqual(['a']);
    f._lkFgPick(9);
    expect(ids(f._lkFlowVisible())).toEqual(['a', 'c']);
    expect(f.get().SS.yap_lk_flowg).toBe('[8,9]');
    f._lkFgPick(0);
    expect(ids(f._lkFlowVisible())).toEqual(['a', 'b', 'c']);
  });
  it('admin and oversight get no grade chips (their quad dropdown does that)', () => {
    reset({ role: 'admin' }); L.flows = rows();
    expect(f._lkFfHtml(['jg', 'jf', 'sg', 'sf'])).not.toContain('>All<');
  });
  it('C24 not you: "<Leader> · Not you?" beside Only mine opens the picker', () => {
    reset({ role: 'junior', me: 'L1' });
    const h = f._lkFfHtml([]);
    expect(h).toContain('Hannah Sample · Not you?'); expect(h).toContain('_lkIamPick(');
    reset({ role: 'junior', me: null });
    expect(f._lkFfHtml([])).not.toContain('Not you?');
  });
});

describe('C21 steps open when filtered', () => {
  const rows = () => [R({ rowId: 'a', currentLeaderId: 'L1' })];
  const open = () => /class="drop( open)?" id="lks-F1-S1"/.exec(f._lkFlowsHtml())![1] === ' open';
  it('open under Only mine, a search, or the Mine / Unassigned filter; closed under plain Everyone; a manual close wins', () => {
    reset({ role: 'junior', me: 'L1' }); L.flows = rows();
    expect(open()).toBe(true); // default mine
    L.fm = 'all'; expect(open()).toBe(false);
    L.fq = 'zed'; expect(open()).toBe(true);
    L.fq = ''; reset({ role: 'admin', me: 'L1' }); L.flows = rows(); L.fm = 'mine'; expect(open()).toBe(true);
    L.fOpen = { 'lks-F1-S1': false }; expect(open()).toBe(false);
    L.fOpen = { 'lks-F1-S1': true }; L.fm = 'all'; expect(open()).toBe(true);
  });
});

describe('C22/C36/C15/C10 rows', () => {
  it('C22 row markup two lines: chip first, one name line, one meta+status line', () => {
    reset({ role: 'admin' });
    L.fres = { x: { status: 'refused', type: 'completeStep' } };
    const r = R({ rowId: 'x', currentLeaderId: 'L2', assignedLeaderName: 'Cody Codeman' });
    const h = f._lkFlowRowHtml(r, '2026-12-11', true);
    expect(h).toContain('<chip><label');
    expect(h.indexOf('<chip>')).toBeLessThan(h.indexOf('lk-tick'));
    expect(h.match(/class="lk-nm"/g)).toHaveLength(1);
    expect(h.match(/class="lk-l2"/g)).toHaveLength(1);
    expect(h).toMatch(/<div class="lk-nm">[^]*<\/div><div class="lk-l2"><span class="lk-l2a">[^]*<\/span><span class="lk-st bad">ST:refused<\/span><\/div><\/div>/);
    expect(h).not.toMatch(/<div class="lk-d">/);
    const css = html.match(/\.lk-l2\{[^}]*\}/)![0];
    expect(css).toContain('display:flex');
    expect(html).toMatch(/\.lk-l2a\{[^}]*text-overflow:ellipsis/);
    expect(html).toMatch(/#lk-flist \.lk-row\{padding:8px 10px/);
  });
  it('C36 console account unassigned: "You" or nobody reads Unassigned on line 2', () => {
    reset({ role: 'junior', me: 'L1' });
    expect(f._lkWho(R({ assignedTo: 'You' }))).toBe('Unassigned');
    expect(f._lkWho(R({ assignedTo: ' you ' }))).toBe('Unassigned');
    expect(f._lkWho(R({ assignedLeaderName: 'Cody Sample', assignedTo: 'You' }))).toBe('Cody Sample');
    expect(f._lkWho(R({ assignedTo: 'Gina Example' }))).toBe('Gina Example');
    expect(f._lkWho(R({}))).toBe('Unassigned');
    expect(f._lkFlowRowHtml(R({ assignedTo: 'You' }), '2026-12-11', false)).toContain('Unassigned');
    expect(html).not.toContain('Console account');
  });
  it('C15 updating state: dimmed "Done, updating", not tickable, no tick box', () => {
    reset({ role: 'oversight' });
    const r = R({ hold: 'updating' });
    expect(f._lkCanComplete(r)).toBe(false);
    expect(f._lkTickable(r)).toBe(false);
    const h = f._lkFlowRowHtml(r, '2026-12-11', true);
    expect(h).toContain('Done, updating'); expect(h).toContain('lk-hold'); expect(h).not.toContain('type="checkbox"');
    expect(html).toMatch(/\.lk-hold\{[^}]*opacity/);
  });
  it('C15 a quad login never draws a held row', () => {
    reset({ role: 'junior', me: 'L1' }); L.fm = 'all';
    L.flows = [R({ rowId: 'a' }), R({ rowId: 'b', hold: 'updating' }), R({ rowId: 'c', hold: 'withAdmin' })];
    expect(ids(f._lkFlowVisible())).toEqual(['a']);
    reset({ role: 'oversight' }); L.fm = 'all';
    L.flows = [R({ rowId: 'a' }), R({ rowId: 'b', hold: 'updating' }), R({ rowId: 'c', hold: 'withAdmin' })];
    expect(ids(f._lkFlowVisible())).toEqual(['a', 'b', 'c']);
  });
  it('C10 leader text: a refused own Complete reads "Done, with admin." for a quad login; admin keeps the reason', () => {
    reset({ role: 'junior', me: 'L1' });
    const a = { type: 'completeStep', status: 'refused', reason: 'step-moved' };
    expect(f._lkStatusText(a)).toBe('Done, with admin.'); expect(f._lkStatusTone(a)).toBe('prac');
    expect(f._lkStatusText({ ...a, code: 'LINK_BUSY_ROW' })).toBe('Already saving. Wait a moment.');
    reset({ role: 'admin' });
    expect(f._lkStatusText(a)).toContain('This step changed in Elvanto');
    expect(f._lkStatusTone(a)).toBe('bad');
  });
});

describe('C11/C12 Needs admin', () => {
  const need = (o: any = {}) => ({ id: 'o1', type: 'completeStep', rowId: 'x', flowId: 'F1', stepId: 'S1', personId: 'p1', name: 'Bree <b>Dummyton</b>', flowName: 'New People', stepName: 'Call or text', grade: 7, gender: 'female',
    leaderName: 'Hannah Sample', at: '2026-12-09T03:00:00Z', reason: 'step-moved', dnc: false, note: 'Spoke to her mum <i>x</i>', ...o });
  const rowsFor = () => [R({ rowId: 'x' })];
  it('C11 chip: count for admin and oversight, none at zero, none for a quad login', () => {
    reset({ role: 'admin' }); L.flows = rowsFor(); L.fNeeds = [need(), need({ id: 'o2' })];
    expect(f._lkFlowsHtml()).toContain('Needs admin (2)');
    L.fNeeds = []; expect(f._lkFlowsHtml()).not.toContain('Needs admin');
    reset({ role: 'junior', me: 'L1' }); L.flows = rowsFor(); L.fNeeds = [need()];
    expect(f._lkFlowsHtml()).not.toContain('Needs admin');
  });
  it('C11 panel lists name, step, leader, reason and the kept note, escaped, with Open and Dismiss', () => {
    reset({ role: 'oversight' }); L.flows = rowsFor(); L.fNeeds = [need()]; L.fNeedsOpen = true;
    const h = f._lkFlowsHtml();
    expect(h).toContain('Bree &lt;b&gt;Dummyton&lt;/b&gt;'); expect(h).toContain('Call or text'); expect(h).toContain('Hannah Sample');
    expect(h).toContain('This step changed'); expect(h).toContain('Spoke to her mum &lt;i&gt;x&lt;/i&gt;');
    expect(h).toContain("_lkNeedsOpen('o1')"); expect(h).toContain("_lkNeedsDismiss('o1')");
    L.fNeedsOpen = false; expect(f._lkFlowsHtml()).not.toContain("_lkNeedsDismiss");
  });
  it('C11 Open prefills the note and opens the step sheet; Dismiss posts and drops the item', async () => {
    reset({ role: 'admin' }); L.flows = rowsFor(); L.fNeeds = [need(), need({ id: 'o2' })];
    f._lkNeedsOpen('o1');
    expect(L.fs.note).toBe('Spoke to her mum <i>x</i>'); expect(f.get().MODALS).toEqual(['x']);
    await f._lkNeedsDismiss('o1');
    expect(f.get().POSTS).toEqual([['/link/flows/dismiss', { id: 'o1' }]]);
    expect(L.fNeeds.map((x: any) => x.id)).toEqual(['o2']);
  });
  it('C12 no home line: Home shows no refused or needs-admin text for any role', () => {
    for (const role of ['admin', 'oversight', 'junior']) {
      reset({ role, me: 'L1' }); L.flows = [R({ currentLeaderId: 'L1', lastRefused: { status: 'refused', type: 'completeStep', reason: 'step-moved' } })]; L.fNeeds = [need()];
      const h = f._lkHomeFlowsHtml();
      expect(h).toContain('My flow people'); expect(h).not.toMatch(/admin|refused|Needs|changed in Elvanto/i);
    }
  });
});

describe('C3/C33/C35 Home mine, pinned bar, select all', () => {
  it('C3 home mine by Elvanto name: currentLeaderId counts, an app assignment that lost does not', () => {
    const rows = [R({ rowId: 'a', currentLeaderId: 'L1' }), R({ rowId: 'b', currentLeaderId: 'L2', assignedLeaderId: 'L1' }), R({ rowId: 'c', currentLeaderId: null })];
    expect(ids(f._lkMyFlowRows(rows, 'L1', '2026-12-11'))).toEqual(['a']);
  });
  it('C33 bulk bar pinned: after the list, sticky above the nav, lifted over the toast', () => {
    reset({ role: 'admin', me: 'L1' }); L.flows = [R({ rowId: 'a' }), R({ rowId: 'b' })]; L.fsel = { a: true };
    const h = f._lkFlowsHtml();
    expect(h).toContain('class="card lk-bulk"'); expect(h.indexOf('lk-bulk')).toBeGreaterThan(h.indexOf('lk-row'));
    expect(html).toMatch(/\.lk-bulk\{[^}]*position:sticky;bottom:calc\(var\(--nav-h\) \+ var\(--safe-b\) \+ 8px\)/);
    expect(html).toMatch(/body\.toast-on \.lk-bulk\{bottom:calc\([^}]*var\(--toast-h/);
  });
  it('C35 select all n of m', () => {
    reset({ role: 'admin', me: 'L1' }); L.flows = [R({ rowId: 'a' }), R({ rowId: 'b' }), R({ rowId: 'c', hold: 'updating' }), R({ rowId: 'd', dnc: true, consent: 'all' })];
    const h = f._lkFlowsHtml();
    expect(h).toMatch(/Select all \(\d of 4\)/);
    expect(h).not.toContain('Select all shown here');
  });
});

describe('C32 merged reassign toast', () => {
  it('one toast carries both halves; the queue answer does not toast again', () => {
    expect(extractFn(html, '_lkReassign')).toContain("'Changes the leader in Elvanto too.'");
    const flush = extractFn(html, '_lkFlush');
    expect(flush).not.toContain("say = say || _lkSay('Changes the leader in Elvanto too.'");
    expect(extractFn(html, '_lkBulkReassignSend')).toContain('Elvanto updating for');
  });
});
