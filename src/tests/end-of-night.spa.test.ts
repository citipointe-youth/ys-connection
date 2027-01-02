// End of night (16 Dec 2026), the Home half: shorter Home rows, the "Who came tonight to connect" card, Overdue, the claim UI gone in
// night mode, Youth Setup's choice, the Friday push route. Runs the REAL page source. Fictional names only.
import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml();

describe('row heights (Home only)', () => {
  it('My flow people and Not seen share the 36 px .hs-r row; the phone button does not stretch it', () => {
    expect(html).toMatch(/\.hs-r\{[^}]*min-height:36px/);
    expect(html).toMatch(/\.fu-row \.ph-num\{min-height:25px\}/);
    expect(html).toContain("hs-r${r.dnc ? ' lk-dnc' : ''}"); expect(html).toContain('class="hs-r fu-row"');
  });
});

describe('_hasAttended: a first visit is not an attended service', () => {
  const { _hasAttended } = loadFns(['_hasAttended']);
  it('lifegroup attendance always counts; service counts unless firstVisit', () => {
    expect(_hasAttended({ svcAttended: 1 })).toBe(true);
    expect(_hasAttended({ svcAttended: 1, firstVisit: true })).toBe(false);
    expect(_hasAttended({ prevSvcAttended: 2, firstVisit: true })).toBe(false);
    expect(_hasAttended({ grpAttended: 1, firstVisit: true })).toBe(true);
    expect(_hasAttended({ prevGrpAttended: 1, firstVisit: true })).toBe(true);
    expect(_hasAttended({})).toBe(false);
  });
});

describe('Friday push opens Home', () => {
  it('_navRoute screen home goes Home and returns true', () => {
    const f = loadFns(['_navRoute'], `var S = { user: { id: 'u1', role: 'quad' } }; const history = { replaceState() {} }; const location = { search: '', pathname: '/' }; const gos = []; const go = (p) => gos.push(p);
      function _noticesOn() { return true; } const toast = () => {};`, ['_navRoute', 'gos']);
    expect(f._navRoute({ type: 'push-nav', screen: 'home' })).toBe(true);
    expect(f.gos).toEqual(['home']);
  });
});

// ── the night card and Overdue ──
const PRE = `
  var S = { user: { id: 'u1', role: 'quad', quad: 'g79' }, settings: { ministryConfig: { modules: { newYouthForms: 'on' } } }, page: 'home' };
  var NP = { sum: null, stats: null, ban: null, leaders: null }; var LINK = { flows: [], fgone: {}, flowsAt: 0 };
  var EL = {}, POSTS = [], TOASTS = [], CDEL = [], QUEUE = [], FAIL = null, HOLD = null, GETF = null, BOSS = false, ACT = null, DRAWS = 0, FLOADS = 0, TODAY = '2026-12-18', NOW = Date.parse('2026-12-18T10:05:00Z'), ME = 'L1';
  var document = { getElementById: (id) => (id in EL ? EL[id] : null), get activeElement() { return ACT; } };
  var Cache = { del: (k) => CDEL.push(k) };
  function esc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function icS(k) { return '<i:' + k + '>'; } function _busGradeChip(g, x) { return '<chip ' + g + ' ' + x + '>'; } function _gradeWord() { return 'Year'; }
  function _nyOn() { return true; } function _leaderEditable() { return true; } function _seesAll() { return true; } function _isQO() { return false; } function _quadOf() { return 'g79'; }
  var API = { post: async (p, b) => { POSTS.push([p, b]); if (HOLD) await HOLD; if (FAIL) throw new Error(FAIL); return {}; }, get: async (p) => (GETF ? GETF(p) : []) };
  function toast(m, o) { TOASTS.push([m, o]); } function toastErr(m) { TOASTS.push(['ERR ' + m]); }
  function _npAssignable(l, quads) { return (l.quads || []).some((q) => (quads || []).includes(q)); }
  function _lkToday() { return TODAY; } function _lkConsentWait(r) { return !!r.wait; } function _lkFlowFree(r) { return !r.busy; } function _lkCanComplete(r) { return r.canComplete !== false; }
  function _lkWho(r) { return 'Nobody'; } function _lkPickList(r) { return [{ id: 'L1', name: 'Mia Sample', personId: 'pidL1' }, { id: 'L2', name: 'Zoe Dummyton', personId: 'pidL2' }]; }
  async function _lkAssignSave(r, l) { POSTS.push(['assign', r.rowId, l && l.id]); if (FAIL) throw new Error(FAIL); r.currentLeaderId = l ? l.id : null; }
  function _lkTextHref(r) { return r.mobile ? 'sms:' + r.mobile : ''; }
  function _lkHubOwned() { return false; } function _lkFlowRow(id) { return LINK.flows.find((r) => r.rowId === id); }
  function getMyLeaderId() { return ME; } function _lkIamPick(then) { POSTS.push(['iam']); } function _lkBoss() { return BOSS; }
  function _lkPush(a, now) { QUEUE.push(a); } function _lkUuid() { return 'uuid'; } function _lkOffers() { return true; } function _lkStepUndoToast() {}
  function _lkLoadFlows() { FLOADS++; return Promise.resolve(true); } function _linkOn() { return true; } function _lkHomeDraw() { _npNightDraw(); } function _npBanRestore() {} function _npHomeCardHtml() { return ''; } function _lkOnPage() { return false; } function _npBanDraw() {} function getNP() { return NP; }
  function _serviceDow() { return 5; }
  const LK_PCATS = [['member', 'Church member'], ['visitor', 'Visitor'], ['inactive', 'Inactive']];
`;
const NAMES = ['_npNight', '_npOd', '_npOdWindow', '_npOdReplaces', '_npNightRow', '_npNightWho', '_npNightLeaders', '_npNightRowHtml', '_npNightHtml', '_npNightSave', '_npNightPick', '_npNightUndo',
  '_npOdRows', '_npOdStepNo', '_lkFirstLast', '_npOdGroups', '_npOdRowHtml', '_npOdHtml', '_npOdToggle', '_npOdAssign', '_npOdComplete', '_npOdTick', '_npOdCat', '_npOdInText', '_npOdInDone',
  '_npNightDraw', '_npHomeDraw', '_npReset', '_srSay', '_npOdToday', '_lkDay', 'fmtDay', '_lkRefreshView', '_npNightLeadersLoad', '_npOdFlowsLoad', '_npNightMs', '_npNightStart', '_npNightStop', '_npNightTick', '_lkComplete'];
const EXTRA = ['NP', 'LINK', 'EL', 'POSTS', 'TOASTS', 'CDEL', 'QUEUE', 'S'];
function mk() {
  const f = loadFns(NAMES, PRE + `function setT(t, now) { TODAY = t; NOW = now; } function setF(v) { FAIL = v; } function setMe(v) { ME = v; } function setBoss(v) { BOSS = v; } function hold(p) { HOLD = p; } function getf(fn) { GETF = fn; } function act(a) { ACT = a; } var __Date = Date.now; Date.now = () => NOW;`, [...NAMES, ...EXTRA, 'setT', 'setF', 'setMe', 'setBoss', 'hold', 'getf', 'act', 'getNP']);
  f.EL['np-night'] = { innerHTML: '', contains: (x: unknown) => x === f.EL['np-night'].sel };
  f.EL['np-slot'] = { innerHTML: '' };
  return f;
}
const night = (rows: any[], tonight = true) => ({ tonight, rows });
const row = (o: any = {}) => ({ id: 'n1', name: 'Avery Sample', grade: 8, gender: 'female', quads: ['g79'], leaderId: null, ...o });
const LD = [{ id: 'L2', fullName: 'Zoe Dummyton', quads: ['g79'] }, { id: 'L1', fullName: 'Mia Sample', quads: ['g79'] }, { id: 'L3', fullName: 'Pat Codeman', quads: ['b79'] }];

describe('_npNight: the mode', () => {
  it('missing reads night; claims is the only off; needs New person on', () => {
    const f = mk();
    expect(f._npNight()).toBe(true);
    f.S.settings.ministryConfig.modules.newPersonFollowUp = 'claims'; expect(f._npNight()).toBe(false);
    f.S.settings.ministryConfig.modules.newPersonFollowUp = 'night'; expect(f._npNight()).toBe(true);
  });
});

describe('night card', () => {
  it('rows: grade chip, full name, leader dropdown A to Z for this quad only; "N to pick"; No name yet', () => {
    const f = mk(); f.NP.leaders = LD; f.NP.sum = { night: night([row(), row({ id: 'n2', name: '', leaderId: 'L1' })]) };
    const h = f._npNightHtml();
    expect(h).toContain('Who came tonight to connect');
    expect(h).toContain('1 to pick');
    expect(h).toContain('Avery Sample');
    expect(h).toContain('<i>No name yet</i>');
    expect(h).toContain('<chip 8 female>');
    expect(h.indexOf('Mia Sample')).toBeLessThan(h.indexOf('Zoe Dummyton')); // A to Z
    expect(h).not.toContain('Pat Codeman'); // another quad
    expect(h).toContain('npn-sel set'); // the picked row is green
    expect(h).not.toMatch(/on their way|I.m on my way|Connected with|Let go/i);
  });
  it('not tonight: heading changes, and no rows means no card; tonight with no rows says so', () => {
    const f = mk(); f.NP.leaders = LD;
    f.NP.sum = { night: night([row()], false) }; expect(f._npNightHtml()).toContain('New people without a leader');
    f.NP.sum = { night: night([], false) }; expect(f._npNightHtml()).toBe('');
    f.NP.sum = { night: night([], true) }; expect(f._npNightHtml()).toContain('No new people tonight.');
    f.NP.sum = {}; expect(f._npNightHtml()).toBe(''); // absent: draw nothing
  });
  it('a pick saves at once, the row stays, the toast says who is with whom and Undo restores', async () => {
    const f = mk(); f.NP.leaders = LD; f.NP.sum = { night: night([row()]) };
    await f._npNightPick({ value: 'L1' }, 'n1');
    expect(f.POSTS).toContainEqual(['/intake/new-people/n1/assign', { leaderId: 'L1' }]);
    expect(f.NP.sum.night.rows[0].leaderId).toBe('L1');
    expect(f.TOASTS[0][0]).toBe('Avery Sample is with Mia Sample');
    expect(f.TOASTS[0][1].action.label).toBe('Undo');
    expect(f.CDEL).toContain('/intake/new-people');
    await f._npNightUndo('n1', null);
    expect(f.POSTS[1]).toEqual(['/intake/new-people/n1/assign', { leaderId: null }]);
    expect(f.NP.sum.night.rows[0].leaderId).toBe(null);
  });
  it('a failed save puts the old value back and shows the error', async () => {
    const f = mk(); f.NP.leaders = LD; f.NP.sum = { night: night([row({ leaderId: 'L2' })]) }; f.setF('Nope');
    await f._npNightPick({ value: 'L1' }, 'n1');
    expect(f.NP.sum.night.rows[0].leaderId).toBe('L2');
    expect(f.TOASTS.some((t: any) => /ERR Nope/.test(t[0]))).toBe(true);
  });
  it('a nameless row says Year 8 in the toast, never why', async () => {
    const f = mk(); f.NP.leaders = LD; f.NP.sum = { night: night([row({ name: '' })]) };
    await f._npNightPick({ value: 'L1' }, 'n1');
    expect(f.TOASTS[0][0]).toBe('Year 8 is with Mia Sample');
  });
  it('claims mode draws nothing', () => {
    const f = mk(); f.S.settings.ministryConfig.modules.newPersonFollowUp = 'claims'; f.NP.sum = { night: night([row()]) };
    f._npNightDraw(); expect(f.EL['np-night'].innerHTML).toBe('');
  });
});

describe('Overdue', () => {
  const FR = (o: any = {}) => ({ rowId: 'r' + Math.random(), flowId: 'F', stepId: 'S', stepName: 'Step 1 - call', stepOrder: 1, personId: 'p', name: 'Dummyton, Sample', due: '2026-12-10', grade: 8, gender: 'male', mobile: '0400', currentLeaderId: null, ...o });
  it('rows: overdue, not waiting, not sent, not held, not DNC, not busy; grouped by step number, first name order, first name first', () => {
    const f = mk();
    f.LINK.fgone = { gone: true };
    f.LINK.flows = [FR({ rowId: 'a', name: 'Zed, Zoe', stepName: 'Step 2 - visit' }), FR({ rowId: 'b', name: 'Sample, Avery' }), FR({ rowId: 'c', name: 'Codeman, Bo' }), FR({ rowId: 'd', due: '2026-12-18' }), FR({ rowId: 'e', wait: true }),
      FR({ rowId: 'gone' }), FR({ rowId: 'h', hold: true }), FR({ rowId: 'i', dnc: true }), FR({ rowId: 'j', busy: true }), FR({ rowId: 'k', stepName: 'Call it', stepOrder: undefined, name: 'Last, Kim' })];
    const g = f._npOdGroups(f._npOdRows());
    expect(g.map((x: any) => x.head)).toEqual(['Step 1', 'Step 2', 'Call it']); // a step with no number is headed by its name, after the numbered ones
    expect(g[0].rows.map((r: any) => r.rowId)).toEqual(['b', 'c']); // Avery, Bo
    expect(f._lkFirstLast('Sample, Avery')).toBe('Avery Sample');
  });
  it('window: the service day from 20:00 site time only', () => {
    const f = mk(); // Fri 18 Dec 2026, Brisbane = UTC+10
    expect(f._npOdWindow(Date.parse('2026-12-18T09:59:00Z'))).toBe(false); // 19:59
    expect(f._npOdWindow(Date.parse('2026-12-18T10:00:00Z'))).toBe(true); // 20:00
    expect(f._npOdWindow(Date.parse('2026-12-18T13:59:00Z'))).toBe(true); // 23:59
    expect(f._npOdWindow(Date.parse('2026-12-18T14:00:00Z'))).toBe(false); // Saturday 00:00
    expect(f._npOdWindow(Date.parse('2026-12-17T10:30:00Z'))).toBe(false); // Thursday night
  });
  it('card: collapsed with a red count; open draws steps, message icon, tick, assignee; no tick when it cannot complete', () => {
    const f = mk(); f.EL['np-night'] = { innerHTML: '' };
    f.LINK.flows = [FR({ rowId: 'b', name: 'Sample, Avery' }), FR({ rowId: 'x', name: 'Zed, Zoe', canComplete: false, mobile: '' })];
    let h = f._npOdHtml();
    expect(h).toContain('npn-n bad'); expect(h).toContain('>2<'); expect(h).not.toContain('Step 1');
    f._npOdToggle(); h = f._npNightDraw() || f.EL['np-night'].innerHTML;
    expect(h).toContain('Step 1'); expect(h).toContain('Avery Sample'); expect(h).toContain('sms:0400');
    expect(h.match(/_npOdTick/g)).toHaveLength(1); // only the one that can complete
    expect(h).toContain('Zoe Dummyton'); // the assignee list
  });
  it('a person Elvanto gave to somebody who is not a YS leader shows that name, not Nobody (EN-40)', () => {
    const f = mk(); f._npOd().open = true;
    f.LINK.flows = [FR({ rowId: 'b', currentLeaderId: null, assignedTo: 'Jane Dummyton' }), FR({ rowId: 'c', currentLeaderId: null, assignedTo: '' }), FR({ rowId: 'd', currentLeaderId: 'L1', assignedLeaderName: 'Mia Sample' })];
    const blank = (f._npOdHtml().match(/<option value="">[^<]*/g) || []).map((x: string) => x.slice(17)).sort();
    expect(blank).toEqual(['Jane Dummyton', 'Nobody', 'Nobody']);
  });
  it('the tick uses the shared Complete: one queue item, Undo toast, same I-am rule', () => {
    const f = mk(); f.LINK.flows = [FR({ rowId: 'b' })];
    f._npOdTick('b');
    expect(f.QUEUE).toHaveLength(1);
    expect(f.QUEUE[0]).toMatchObject({ type: 'completeStep', payload: { rowId: 'b' } });
    expect(f.TOASTS[0][1].action.label).toBe('Undo');
    const g = mk(); g.LINK.flows = [FR({ rowId: 'b' })]; g.setMe(null);
    expect(g._npOdTick('b')).toBe(false); expect(g.QUEUE).toHaveLength(0); expect(g.POSTS).toContainEqual(['iam']);
  });
  it('assignee save puts the old leader back on failure', async () => {
    const f = mk(); f.LINK.flows = [FR({ rowId: 'b', currentLeaderId: 'L1' })]; f.setF('Nope');
    const sel = { value: 'L2' };
    await f._npOdAssign(sel, 'b'); expect(sel.value).toBe('L1');
  });
  it('category step: no message icon; Member completes at once; Inactive opens the reason box and keeps typed text', () => {
    const f = mk(); f.LINK.flows = [FR({ rowId: 'c1', stepName: 'Step 3 - Assign a category' })]; f._npOd().open = true;
    let h = f._npOdHtml();
    expect(h).not.toContain('sms:'); expect(h).toContain('Category…'); expect(h).toContain('Church member'); expect(h).not.toContain('_npOdTick');
    f._npOdCat({ value: 'member' }, 'c1');
    expect(f.QUEUE[0].payload).toMatchObject({ category: 'member' });
    const g = mk(); g.LINK.flows = [FR({ rowId: 'c1', stepName: 'Step 3 - Assign a category' })]; g._npOd().open = true;
    g._npOdCat({ value: 'inactive' }, 'c1');
    expect(g._npOdHtml()).toContain('maxlength="200"');
    expect(g._npOdInDone('c1')).toBe(false); expect(g.QUEUE).toHaveLength(0); // the reason is required
    g._npOdInText({ value: 'Moved away' }); g._npNightDraw();
    expect(g._npOdHtml()).toContain('value="Moved away"'); // a redraw keeps it
    expect(g._npOdInDone('c1')).toBe(true);
    expect(g.QUEUE[0].payload).toMatchObject({ category: 'inactive', inactiveOn: '2026-12-18', reasonComment: 'Moved away' });
  });
  it('no card outside the window or in claims mode', () => {
    const f = mk(); f.LINK.flows = [FR()]; f.setT('2026-12-18', Date.parse('2026-12-18T09:00:00Z'));
    expect(f._npOdHtml()).toBe('');
    f.setT('2026-12-18', Date.parse('2026-12-18T10:30:00Z')); expect(f._npOdHtml()).not.toBe('');
    f.S.settings.ministryConfig.modules.newPersonFollowUp = 'claims'; expect(f._npOdHtml()).toBe('');
  });
});

describe('review B fixes', () => {
  const FR = (o: any = {}) => ({ rowId: 'b', flowId: 'F', stepId: 'S', stepName: 'Step 1 - call', stepOrder: 2, personId: 'p', name: 'Sample, Avery', due: '2026-12-10', grade: 8, gender: 'male', mobile: '0400', currentLeaderId: null, ...o });
  const count = (f: any) => { const m = /npn-n bad">(\d+)</.exec(f.EL['np-night'].innerHTML); return m ? Number(m[1]) : 0; };
  const open = (f: any) => { f._npOd().open = true; f._npNightDraw(true); };
  it('1 a flushed Complete that comes back (undo, cancelled, refused) redraws Home: row and count', () => {
    const f = mk(); f.LINK.flows = [FR({ rowId: 'a' }), FR({ rowId: 'b' })]; open(f);
    f._npOdTick('a'); expect(count(f)).toBe(1);
    f.QUEUE.length = 0; delete f.LINK.fgone.a; // the cancel came back: the row is free again
    f.S.page = 'home'; f._lkRefreshView(); // the shared repaint the cancel and refused handlers end in
    expect(count(f)).toBe(2); expect(f.EL['np-night'].innerHTML).toContain('Complete Avery Sample');
  });
  it('2 an admin tick queues the carry-over assignTo like the step sheet; a non-boss sends none', () => {
    const f = mk(); f.setBoss(true); f.LINK.flows = [FR({ rowId: 'a', currentLeaderId: 'L1' })];
    f._npOdTick('a'); expect(f.QUEUE[0].payload.assignTo).toBe('pidL1');
    const g = mk(); g.LINK.flows = [FR({ rowId: 'a', currentLeaderId: 'L1' })]; g._npOdTick('a'); expect(g.QUEUE[0].payload.assignTo).toBeUndefined();
    const h = mk(); h.setBoss(true); h.LINK.flows = [FR({ rowId: 'a' })]; h._npOdTick('a'); expect(h.QUEUE[0].payload.assignTo).toBeUndefined(); // nobody now, nobody next
  });
  it('3 a background redraw leaves an open picker alone and catches up when it closes; a tap on the card still redraws', () => {
    const f = mk(); f.NP.leaders = LD; f.NP.sum = { night: night([row()]) }; f._npNightDraw();
    const sel: any = { tagName: 'SELECT', addEventListener(_e: string, fn: any) { this.blur = fn; } }; f.EL['np-night'].sel = sel; f.act(sel);
    f.NP.sum.night.rows[0].name = 'Changed Name'; f._npNightDraw();
    expect(f.EL['np-night'].innerHTML).toContain('Avery Sample'); // skipped
    f.act(null); sel.blur(); expect(f.EL['np-night'].innerHTML).toContain('Changed Name'); // caught up
    f.NP.sum.night.rows[0].name = 'Third Name'; f._npNightDraw(true); expect(f.EL['np-night'].innerHTML).toContain('Third Name');
  });
  it('4 a row takes one pick at a time: its select is disabled while the save is out and a second pick is ignored', async () => {
    const f = mk(); f.NP.leaders = LD; f.NP.sum = { night: night([row()]) }; let go: any; f.hold(new Promise((r) => { go = r; }));
    const first = f._npNightPick({ value: 'L1' }, 'n1');
    expect(f.EL['np-night'].innerHTML).toContain('disabled');
    await f._npNightPick({ value: 'L2' }, 'n1'); expect(f.POSTS).toHaveLength(1);
    go(); await first; expect(f.EL['np-night'].innerHTML).not.toContain('disabled'); expect(f.NP.sum.night.rows[0].leaderId).toBe('L1');
  });
  it('5 step header is always Step N: "Step 3 - x", "3 - x", "3. x"; never a bare number; else stepOrder - 1; else the name', () => {
    const f = mk(); const h = (stepName: string, stepOrder?: number) => f._npOdGroups([FR({ stepName, stepOrder })])[0].head;
    expect(h('Step 3 - Assign a category', 4)).toBe('Step 3'); expect(h('3 - Assign', 9)).toBe('Step 3'); expect(h('3. Assign', 9)).toBe('Step 3');
    expect(h('7 day check', 2)).toBe('Step 1'); expect(h('Welcome', 1)).toBe('Step 0'); expect(h('Call within a week', 3)).toBe('Step 2');
    expect(h('Odd one', undefined)).toBe('Odd one');
  });
  it('6 Undo of a pick whose person has left the list says so', async () => {
    const f = mk(); f.NP.leaders = LD; f.NP.sum = { night: night([]) };
    await f._npNightUndo('n1', null); expect(f.POSTS).toHaveLength(0); expect(f.TOASTS[0][0]).toMatch(/Can.t undo/);
  });
  it('7 a late reply after the login changed is dropped (the read and the leaders list)', async () => {
    const f = mk(); let go: any; f.getf(() => new Promise((r) => { go = r; }));
    const a = f._npHomeDraw(); f.S.user = { id: 'u2', role: 'quad', quad: 'g79' }; go({ night: night([row()]) }); await a;
    expect(f.NP.sum).toBe(null);
    const g = mk(); g.getf(() => new Promise((r) => { go = r; }));
    const b = g._npNightLeadersLoad(); g.S.user = { id: 'u2' }; go(LD); await b; expect(g.NP.leaders).toBe(null);
  });
  it('8 logout takes the name toast off the screen', () => {
    const f = mk(); let hid = 0; f.EL.toast = { innerHTML: '<button onclick="_npNightUndo(1)">Undo</button>', onclick: () => hid++ };
    f._npReset(); expect(hid).toBe(1);
    f.EL.toast = { innerHTML: 'Codeman, Bea done<button onclick="_lkStepUndoToast(1)">Undo</button>', onclick: () => hid++ }; f._npReset(); expect(hid).toBe(2); // the Overdue one too
    f.EL.toast = { innerHTML: 'Signed out', onclick: () => hid++ }; f._npReset(); expect(hid).toBe(2); // any other toast stays
  });
  it('9 the window closing clears a half-typed Inactive; the date is the site day, not a stale LINK.today', () => {
    const f = mk(); f.setT('2026-12-11', Date.parse('2026-12-18T14:30:00Z')); // Saturday 00:30 site time, phone says Friday 11th
    f.S.page = 'home'; f._npOd().inact = 'c1'; f._npOd().text = 'half'; f._npNightTick();
    expect(f._npOd().inact).toBe(null); expect(f._npOd().text).toBe('');
    const g = mk(); g.setT('2026-12-11', Date.parse('2026-12-18T10:30:00Z')); g.LINK.flows = [FR({ rowId: 'c1', stepName: 'Step 3 - Assign a category' })];
    g._npOd().open = true; g._npOdCat({ value: 'inactive' }, 'c1'); g._npOdInText({ value: 'Moved' }); g._npOdInDone('c1');
    expect(g.QUEUE[0].payload.inactiveOn).toBe('2026-12-18');
  });
  it('10 a junior leader (role leader) never asks for flows; Q2 the Inactive box says the date and reason Other', () => {
    const f = mk(); f.S.user.role = 'leader'; f._npOdFlowsLoad(); expect(f.LINK.flowsAt).toBe(0);
    const g = mk(); g.LINK.flows = [FR({ rowId: 'c1', stepName: 'Step 3 - Assign a category' })]; g._npOd().open = true; g._npOdCat({ value: 'inactive' }, 'c1');
    expect(g.EL['np-night'].innerHTML).toMatch(/Inactive from .*18.*reason "Other"|Inactive from .*, reason &quot;Other&quot;/);
  });
});

describe('timer', () => {
  it('next change is 20:00, then midnight, site time', () => {
    const f = mk();
    expect(f._npNightMs(Date.parse('2026-12-18T00:00:00Z'))).toBe(10 * 60 * 60000 + 1000); // Fri 10:00 to 20:00 = 10 h
    expect(f._npNightMs(Date.parse('2026-12-18T10:00:30Z'))).toBe(((1440 - 1200) * 60000) - 30000 + 1000); // 20:00:30 to midnight
  });
});

describe('claim UI in night mode', () => {
  const PRE2 = `var S = { user: { id: 'u1', role: 'quad', quad: 'g79' }, settings: { ministryConfig: { modules: { newYouthForms: 'on', newPersonFollowUp: MODE } } } }; var NP = {};
    function esc(s) { return String(s); } function _gradeWord() { return 'Grade'; } function _nyOn() { return true; } function dncChip() { return ''; } function _leaderEditable() { return true; } function _npAssignable() { return true; }
    function getMyLeaderId() { return 'L1'; } function _quadOf() { return 'g79'; }`;
  const card = { id: 'p1', firstName: 'Avery', grade: 8, quads: ['g79'], state: 'sent', onWay: [{ leaderId: 'L9', name: 'Sam' }] };
  const mkc = (mode: string) => loadFns(['_npNight', '_npCardHtml', '_npWho', '_npLeaders'], PRE2.replace('MODE', JSON.stringify(mode)) + 'var Cache = {};');
  it('night: grade and name only, no I am on my way, no on their way line; claims: as before', () => {
    const n = mkc('night')._npCardHtml(card, []);
    expect(n).toContain('Avery'); expect(n).not.toContain('on my way'); expect(n).not.toContain('on their way');
    const c = mkc('claims')._npCardHtml(card, []);
    expect(c).toContain('on my way'); expect(c).toContain('on their way');
  });
});

describe('Youth Setup', () => {
  it('shows the two-option choice; stored claims selects Leader claims; default End of night; mirrors', () => {
    const f = loadFns(['_setupFollowUpHtml', '_setupNeed'], `const esc = (s) => String(s); function _setupSet() {} const _SETUP_NEEDS = { newPersonFollowUp: ['newYouthForms'] }; function _setupModuleMode() { return 'on'; }
      const MINISTRY_CONFIG_DEFAULTS_CLIENT = { modules: {} };`, ['_setupFollowUpHtml']);
    const d = f._setupFollowUpHtml({ newYouthForms: 'on' });
    expect(d).toContain('New person follow-up'); expect(d).toContain('End of night'); expect(d).toContain('Leader claims');
    expect(d.match(/ checked/g)).toHaveLength(1); expect(d).toMatch(/_setupSet\('modules.newPersonFollowUp', 'night'\)"[^>]* checked|checked[^>]*_setupSet\('modules.newPersonFollowUp', 'night'\)/);
    expect(f._setupFollowUpHtml({ newYouthForms: 'on', newPersonFollowUp: 'claims' })).toMatch(/checked[^>]*_setupSet\('modules.newPersonFollowUp', 'claims'\)|_setupSet\('modules.newPersonFollowUp', 'claims'\)[^>]* checked/);
    expect(html).toMatch(/MINISTRY_CONFIG_DEFAULTS_CLIENT[\s\S]*?newPersonFollowUp: 'night'/);
    expect(html).toContain('delete md.newPersonFollowUp');
  });
});

describe('render hook', () => {
  it('Overdue also reaches the junior leader Home (every login that sees overdue rows)', () => {
    expect(html).toMatch(/async function renderLeaderHome\(\)[\s\S]*?<div id="np-night"><\/div><div id="home-flows">[\s\S]*?_npNightStart\(\);/);
  });
  it('leaving Home stops the one timer; sw.js is bumped', () => {
    expect(html).toContain("/*NEWP-NIGHT*/ if (p !== 'home') _npNightStop();");
    expect(loadFns(['_npNightStop'], 'var NP = { t: 0 };')._npNightStop).toBeTypeOf('function');
    expect(require('fs').readFileSync('public/sw.js', 'utf8')).toMatch(/^const CACHE = 'ysc-v242';/);
  });
});
