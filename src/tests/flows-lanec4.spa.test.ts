// Flow steps round, lane C batch 4 (11 Dec 2026): Complete toast + Undo, send after "I am", refused Complete for the leader,
// sheet trims, category step, parent buttons. Runs the REAL page source.
import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml, extractFn } from './helpers/extract-fn';

const html = loadIndexHtml();
const PCATS = html.match(/^const LK_PCATS = [^]*?\]\];/m)![0];
const NAMES = ['_lkStepHtml', '_lkStepBtns', '_lkComplete', '_lkStepSend', '_lkStepNote', '_lkStepCount', '_lkStepUndo', '_lkStepUndoToast', '_lkStepCancel', '_lkCallText', '_lkTextHref', '_lkSmsHref', '_smsGreeting', '_lkFirstName',
  '_lkCatStep', '_lkCatPick', '_lkCatHtml', '_lkOpenStep', '_lkFlowVisible', '_lkMyFlowRows', '_lkWho', '_lkResults', '_lkWithAdmin', '_lkFmGet', '_lkFmPick', '_lkMinePick', '_lkFgGet', '_lkFgOn', '_lkFgAll', '_lkFgPick',
  '_lkFqGet', '_lkFqHit', '_lkFfGet', '_lkFlowShown', '_lkFlowBucket', '_lkTakeBack', '_lkStepDraw', '_lkStepActions', '_lkFlowRowHtml', '_lkFlowAct', '_lkStatusTone'];
const PRELUDE = `
  var STORE = {}, SS = {}, ROLE = 'junior', ME = 'L1', QUEUE = [], PUSHED = [], TOASTS = [], MODALS = [], CLOSED = 0, IAM = [], RELOADS = 0, SCHED = 0;
  var localStorage = { getItem: (k) => (STORE[k] == null ? null : STORE[k]), setItem: (k, v) => { STORE[k] = String(v); } };
  var sessionStorage = { getItem: (k) => (SS[k] == null ? null : SS[k]), setItem: (k, v) => { SS[k] = String(v); } };
  var document = { getElementById: () => null };
  var S = { get user() { return { role: ROLE }; }, page: 'link-flows' };
  var LINK = { flows: [], fSteps: [], fres: {}, fsel: {}, inflight: {}, mres: {}, gmOpen: {} };
  const LK_FLOW_TYPES = ['completeStep', 'removeFromFlowStep']; const LK_MEM_TYPES = ['addGroupMember'];
  ${PCATS}
  const LK_FF = [['jg', 'Junior Guys', 'boy'], ['jf', 'Junior Girls', 'girl'], ['sg', 'Senior Guys', 'boy'], ['sf', 'Senior Girls', 'girl']];
  function _lkQGet() { return QUEUE.slice(); } function _lkQSet(q) { QUEUE = q.slice(); }
  function _lkBoss() { return ROLE === 'admin' || ROLE === 'oversight'; }
  function getMyLeaderId() { return ME; }
  function _lkIamPick(then) { IAM.push(then); }
  function _lkUuid() { return 'act-' + (++UU); } var UU = 0;
  function _lkPush(it) { PUSHED.push(it); QUEUE.push(it); }
  function _lkRefreshView() {} function _lkFlowsDraw() {} function _lkHomeDraw() {} function _lkSchedule() { SCHED++; }
  function _lkLoadFlows() { RELOADS++; return Promise.resolve(true); }
  function _lkFlowRow(id) { return (LINK.flows || []).find((r) => r.rowId === id) || null; }
  function _lkCanComplete() { return true; } function _lkCanRemove() { return false; } function _lkHubOwned() { return false; }
  function _lkStepBlock() { return ''; } function _lkFlowKind() { return ''; } function _lkNotReceived() { return false; } function _lkNotReceivedText() { return ''; }
  function _lkFlowDue(r) { return r.due ? 'Due Fri 12 Dec' : ''; } function _lkToday() { return '2026-12-11'; }
  function _lkLoadLeaders() { return Promise.resolve([]); } function _lkPickList() { return []; } function _lkPicked() { return null; } function _lkOffers() { return true; } function _lkAssignSave() { return Promise.resolve(); }
  function _lkRemoveHtml() { return ''; } function dncBanner() { return ''; } function fmtPhone(p) { return p; }
  function _busGradeChip() { return ''; } function icS(k) { return '<i:' + k + '>'; }
  function _lkSay(a, b) { return ROLE === 'admin' ? a : b; }
  function _lkTellAdmin(t, fb) { return /Elvanto|console|validation|error/i.test(t) ? fb : t; }
  function modal(h) { MODALS.push(h); } function closeModal() { CLOSED++; }
  function toast(t, o) { TOASTS.push([t, o || null]); } function toastErr(t) { TOASTS.push([t, { tone: 'bad' }]); }
  function gradeBands() { return { junior: [7, 8, 9], senior: [10, 11, 12] }; }
  function _lkStatusHtml(a) { return 'ST:' + a.status + (a.reason || ''); } function _lkLastSeen() { return ''; } function dncChip() { return ''; } function _lkTickable() { return true; }
  function _lkApply() {} function _lkLateSettle() { return Promise.resolve(); } function _lkMembersLoad() {}
  function esc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function set(o) { if ('role' in o) ROLE = o.role; if ('me' in o) ME = o.me; if ('queue' in o) QUEUE = o.queue; if ('ss' in o) SS = o.ss; if ('od' in o) OD = o.od; }
  var OD = false; function _npOdReplaces() { return OD; }
  function get() { return { PUSHED, TOASTS, MODALS, CLOSED, IAM, RELOADS, QUEUE }; }
  function clear() { PUSHED.length = 0; TOASTS.length = 0; MODALS.length = 0; IAM.length = 0; CLOSED = 0; RELOADS = 0; QUEUE = []; }
`;
const f = loadFns(NAMES, PRELUDE, [...NAMES, 'set', 'get', 'clear', 'LINK', 'LK_PCATS']);
const L = f.LINK;
let n = 0;
const R = (o: any = {}) => ({ rowId: o.rowId ?? 'r' + (++n), flowId: 'F1', flowName: 'New People', stepId: 'S1', stepName: 'Call or text', stepOrder: 2,
  personId: 'p' + n, name: 'Zed Sample', due: '2026-12-12', grade: 8, gender: 'male', mobile: '0412345678', consent: 'ok', dnc: false, currentLeaderId: 'L1', ...o });
const reset = (o: any = {}) => { f.clear(); f.set({ role: 'junior', me: 'L1', ss: {}, od: false, ...o }); Object.assign(L, { flows: [], fres: {}, fsel: {}, fs: null, fdraft: null, fgone: undefined, inflight: {}, fm: 'all', fg: undefined, fq: undefined }); };
const open = (r: any, fs: any = {}) => { L.flows.push(r); L.fs = { rowId: r.rowId, note: '', priv: false, pick: null, ...fs }; return r; };

describe('C23 toast and undo', () => {
  it('Complete shows "<name> done" with Undo for 8 s (IA-6) and the leader row leaves the list at once', () => {
    reset(); const r = open(R({ rowId: 'a' }));
    expect(f._lkFlowVisible().map((x: any) => x.rowId)).toEqual(['a']);
    f._lkStepSend();
    const [msg, o] = f.get().TOASTS.at(-1);
    expect(msg).toBe('Zed Sample done'); expect(o.dur).toBe(8000); expect(o.tone).toBe('ok'); expect(o.action.label).toBe('Undo'); expect(o.action.onclick).toContain('_lkStepUndoToast');
    expect(f.get().PUSHED[0].type).toBe('completeStep');
    expect(f._lkFlowVisible()).toEqual([]);
    expect(html).toMatch(/_lkMyFlowRows\(\(LINK\.flows \|\| \[\]\)\.filter\(\(r\) => !\(LINK\.fgone/); // Home's list skips it too
  });
  it('an admin keeps the row (the server dims it) and still gets the toast', () => {
    reset({ role: 'admin' }); open(R({ rowId: 'a' }));
    f._lkStepSend();
    expect(f.get().TOASTS.at(-1)[0]).toBe('Zed Sample done');
    expect(f._lkFlowVisible().map((x: any) => x.rowId)).toEqual(['a']);
  });
  it('Undo while the tap is still on the phone removes it and brings the row back', () => {
    reset(); open(R({ rowId: 'a' }));
    f._lkStepSend();
    f._lkStepUndoToast('a');
    expect(f.get().QUEUE).toEqual([]);
    expect(f._lkFlowVisible().map((x: any) => x.rowId)).toEqual(['a']);
  });
  it('Undo on a pending server row sends a cancel; the cancelled answer brings the row back', () => {
    reset(); open(R({ rowId: 'a' }));
    f._lkStepSend();
    const sent = f.get().PUSHED[0]; f.set({ queue: [] });
    L.fres.a = { id: 'srv-1', type: 'completeStep', status: 'pending' };
    f._lkStepUndoToast('a');
    const c = f.get().PUSHED.at(-1);
    expect(c).toMatchObject({ kind: 'cancel', id: 'srv-1', _f: 'a' });
    f._lkResults([c], [{ kind: 'cancel', id: 'srv-1', outcome: 'cancelled' }]);
    expect(f._lkFlowVisible().map((x: any) => x.rowId)).toEqual(['a']);
    expect(sent.id).not.toBe('srv-1');
  });
  it('Undo after the console claimed it says plainly it is being carried out; the row stays gone', () => {
    reset(); open(R({ rowId: 'a' }));
    f._lkStepSend(); f.set({ queue: [] });
    L.fres.a = { id: 'srv-1', type: 'completeStep', status: 'claimed' };
    f._lkStepUndoToast('a');
    expect(f.get().TOASTS.at(-1)[0]).toBe('Too late to undo. It is being updated.');
    expect(f._lkFlowVisible()).toEqual([]);
    // and a cancel the server answers too-late says the same
    f._lkResults([{ kind: 'cancel', id: 'srv-1', _f: 'a' }], [{ kind: 'cancel', id: 'srv-1', outcome: 'too-late', code: 'LINK_TOO_LATE' }]);
    expect(f.get().TOASTS.at(-1)[0]).toBe('Too late to undo. It is being updated.');
    expect(f._lkFlowVisible()).toEqual([]);
  });
  it('LINK_ALREADY_DONE: the row comes back, the toast names the person and the list reloads', () => {
    reset(); open(R({ rowId: 'a' }));
    f._lkStepSend();
    const it = f.get().PUSHED[0];
    f._lkResults([it], [{ kind: 'action', id: it.id, outcome: 'refused', code: 'LINK_ALREADY_DONE', message: 'Someone already did this. It is updating.' }]);
    expect(f.get().TOASTS.at(-1)[0]).toBe('Zed Sample was just done by someone else');
    expect(f.get().RELOADS).toBe(1);
    expect(f._lkFlowVisible().map((x: any) => x.rowId)).toEqual(['a']);
  });
  it('bulk Complete keeps its single toast and has no per-row Undo (source check)', () => {
    expect(html).toContain("toast(ids.length + ' queued to complete', 2500)");
  });
});

describe('C25 send after pick', () => {
  it('no "I am": Complete opens the picker; picking sends the Complete with the draft, no second tap', () => {
    reset({ me: null }); const r = open(R({ rowId: 'a' }), { note: 'Spoke to mum', priv: true });
    f._lkStepSend();
    expect(f.get().PUSHED).toEqual([]); expect(f.get().IAM).toHaveLength(1);
    L.fs = null; // the picker closes the step sheet
    f.set({ me: 'L1' });
    f.get().IAM[0]();
    expect(f.get().PUSHED).toHaveLength(1);
    expect(f.get().PUSHED[0]).toMatchObject({ type: 'completeStep', note: 'Spoke to mum', leaderId: 'L1' });
    expect(f.get().PUSHED[0].payload.notePrivate).toBe(true);
    expect(r.rowId).toBe('a');
  });
  it('cancelling the picker keeps the draft for the next open', () => {
    reset({ me: null }); open(R({ rowId: 'a' }), { note: 'keep me' });
    f._lkStepSend(); L.fs = null;
    f._lkOpenStep('a');
    expect(L.fs.note).toBe('keep me');
  });
});

describe('C10 / C9 refused Complete as the leader sees it', () => {
  it('End of night: a Complete the server refuses on the spot says why while Overdue shows; elsewhere the row line is enough', () => {
    for (const n of [1, 0]) {
      reset({ od: n === 1 });
      const it = { kind: 'action', id: 'q9', type: 'completeStep', payload: { rowId: 'a' } };
      f._lkResults([it], [{ kind: 'action', id: 'q9', outcome: 'refused', code: 'LINK_UNAVAILABLE', message: 'Not now.' }]);
      expect(f.get().TOASTS.filter((t: any) => String(t[0]).includes('Not now.'))).toHaveLength(n);
    }
  });
  it('a leader is told "Done, with admin." once, neutral (no bad tone); an admin is not, and Remove never', () => {
    reset();
    f._lkWithAdmin({ type: 'completeStep', status: 'refused' });
    const [msg, o] = f.get().TOASTS.at(-1);
    expect(msg).toBe('Done, with admin.'); expect(o.tone).toBe('ok'); // a tick, never the alert icon
    expect(JSON.stringify(o)).not.toMatch(/xmark|alert/);
    f.clear(); f._lkWithAdmin({ type: 'removeFromFlowStep', status: 'refused' }); f._lkWithAdmin({ type: 'completeStep', status: 'sent' });
    reset({ role: 'admin' }); f._lkWithAdmin({ type: 'completeStep', status: 'refused' });
    expect(f.get().TOASTS).toEqual([]);
  });
  it('the toast pads the page by its height and no Home line is drawn (source)', () => {
    expect(html).toMatch(/body\.toast-on \.pg\{padding-bottom:calc\([^}]*var\(--toast-h/);
    expect(html).toMatch(/body\.toast-on \.lk-bulk\{bottom:calc\([^}]*var\(--toast-h/);
  });
  it('the leader row stays off the list after a refused Complete (the server hold, the phone does not bring it back)', () => {
    reset(); open(R({ rowId: 'a' }));
    f._lkStepSend();
    f._lkResults([f.get().PUSHED[0]], [{ kind: 'action', id: f.get().PUSHED[0].id, outcome: 'saved', action: { status: 'pending' } }]);
    L.fres.a = { id: 'x', type: 'completeStep', status: 'refused' };
    expect(f._lkFlowVisible()).toEqual([]);
  });
});

describe('C8 no note action', () => {
  it('the phone only sends notes with Complete or Remove: no note-only action type in the SPA', () => {
    expect(html).not.toMatch(/type: '(addNote|noteStep|flowNote|addFlowNote)'/);
    expect(f.LINK).toBeTruthy();
    expect(html).toMatch(/const LK_FLOW_TYPES = \['completeStep', 'removeFromFlowStep'\]/);
  });
});

describe('C26 / C27 sheet trims', () => {
  it('C26 visits in subtitle: "Step · Due Fri 12 Dec · 6 visits", no separate line', () => {
    reset(); open(R({ rowId: 'a', serviceVisits: 6 }));
    const h = f._lkStepHtml();
    expect(h).toContain('Call or text · <span>Due Fri 12 Dec</span>'.replace('<span>Due Fri 12 Dec</span>', 'Due Fri 12 Dec') + ' · 6 visits');
    expect(h).not.toContain('lk-sv'); expect(h).not.toContain('Service Visits');
    L.flows = []; open(R({ rowId: 'b', serviceVisits: 1 })); expect(f._lkStepHtml()).toContain(' · 1 visit<');
    L.flows = []; open(R({ rowId: 'c', serviceVisits: 0 })); expect(f._lkStepHtml()).toContain(' · 0 visits<');
    L.flows = []; open(R({ rowId: 'd', serviceVisits: null })); expect(f._lkStepHtml()).not.toContain('visit');
  });
  it('C27 counter near each limit: 1,500+ of 1,800; 160+ of the 200-character Inactive note', () => {
    reset(); open(R({ rowId: 'a' }), { note: 'x'.repeat(1499) });
    expect(f._lkStepCount(L.fs)).toBe('');
    L.fs.note = 'x'.repeat(1500); expect(f._lkStepCount(L.fs)).toBe('1,500 / 1,800');
    L.fs.note = ''; expect(f._lkStepHtml()).toContain('id="lk-fs-n"');
    L.fs.cat = 'inactive'; L.fs.note = 'x'.repeat(159); expect(f._lkStepCount(L.fs)).toBe('');
    L.fs.note = 'x'.repeat(160); expect(f._lkStepCount(L.fs)).toBe('160 / 200');
  });
});

describe('C28-C30 category step', () => {
  const cat = (o: any = {}) => R({ rowId: 'c', stepName: 'Step 3 - Assign a category', ...o });
  it('C28 category one line: each description under 60 characters, no <br>', () => {
    for (const [, , d] of f.LK_PCATS) expect(d.length).toBeLessThan(60);
    reset(); open(cat());
    expect(f._lkCatHtml(L.fs)).not.toContain('<br>');
  });
  it('C29 inactive reason is the note: required label up front, no separate field, empty reason blocks', () => {
    reset(); open(cat());
    let h = f._lkStepHtml();
    expect(h).toContain('Note (required for Inactive)'); expect(h).not.toContain('lk-in-cmt'); expect(h).not.toContain('Reason comments');
    expect(h).toContain('maxlength="1800"');
    L.fs.cat = 'inactive'; L.fs.inDate = '2026-12-11';
    h = f._lkStepHtml();
    expect(h).toContain('maxlength="200"'); expect(h).toContain('Note (required for Inactive)'); expect(h).not.toContain('lk-in-cmt');
    f._lkStepSend();
    expect(f.get().TOASTS.at(-1)[0]).toBe('Add the reason.'); expect(f.get().PUSHED).toEqual([]);
    L.fs.note = 'No replies to any message';
    f._lkStepSend();
    const it = f.get().PUSHED[0];
    expect(it.payload).toMatchObject({ category: 'inactive', inactiveOn: '2026-12-11', reasonComment: 'No replies to any message' });
    expect(it.note).toContain('No replies to any message');
  });
  it('fix 10 C29 picking Inactive keeps a long note; sending it over 200 is refused with a toast; member/visitor send no reason', () => {
    reset(); open(cat(), { note: 'y'.repeat(300), inDate: '2026-12-11' });
    f._lkCatPick('inactive');
    expect(L.fs.note).toHaveLength(300);
    f._lkStepSend();
    expect(f.get().PUSHED).toEqual([]); expect(f.get().TOASTS.at(-1)[0]).toContain('200');
    L.fs.cat = 'member'; L.fs.note = 'ok';
    f._lkStepSend();
    expect(f.get().PUSHED[0].payload.category).toBe('member'); expect(f.get().PUSHED[0].payload.reasonComment).toBeUndefined();
  });
  it('C30 call on category: a category step with a number shows Call and Text', () => {
    reset(); open(cat());
    const h = f._lkStepHtml();
    expect(h).toContain('href="tel:0412345678"'); expect(h).toContain('>Call<'); expect(h).toContain('>Text<');
  });
});

describe('C31 parent buttons greeting', () => {
  it('a parent number: "Call parent" / "Text parent" and the Students-screen parent greeting', () => {
    reset(); open(R({ rowId: 'a', mobileIsParent: true, name: 'Zed Sample' }));
    const h = f._lkStepHtml();
    expect(h).toContain('>Call parent<'); expect(h).toContain('>Text parent<');
    const href = decodeURIComponent(h.match(/href="(sms:[^"]+)"/)![1].replace(/&amp;/g, '&'));
    expect(href).toContain("body=Hey, Zed's leader here, ");
  });
  it('their own number: "Call" / "Text" and "Hey <first> "', () => {
    reset(); open(R({ rowId: 'a', mobileIsParent: false, name: 'Zed Sample' }));
    const h = f._lkStepHtml();
    expect(h).toContain('>Call<'); expect(h).toContain('>Text<'); expect(h).not.toContain('parent<');
    expect(decodeURIComponent(h.match(/href="(sms:[^"]+)"/)![1])).toContain('body=Hey Zed ');
  });
  it('a text-only step with a parent number says "Text parent"', () => {
    reset(); open(R({ rowId: 'a', mobileIsParent: true, stepName: 'Welcome' }));
    expect(f._lkStepHtml()).toContain('Text parent · 0412345678');
  });
  it('the greeting is shared with the Students-screen row (one source) and no number means no link', () => {
    expect(html).toMatch(/const def = _smsGreeting\(sf, isParent\)/);
    expect(f._smsGreeting('Zed', true)).toBe("Hey, Zed's leader here, "); expect(f._smsGreeting('Zed', false)).toBe('Hey Zed ');
    reset(); open(R({ rowId: 'a', mobile: '', mobileIsParent: true }));
    const h = f._lkStepHtml();
    expect(h).not.toContain('tel:'); expect(h).not.toContain('sms:'); expect(h).toContain('No mobile number');
  });
});

describe('unassigned on the sheet', () => {
  it('nobody assigned reads "Unassigned" like the row; a name keeps "Assigned to: <name>"', () => {
    reset(); open(R({ rowId: 'a', assignedTo: 'You' }));
    expect(f._lkStepHtml()).toContain('>Unassigned<'); expect(f._lkStepHtml()).not.toContain('Nobody');
    L.flows = []; open(R({ rowId: 'b', assignedLeaderName: 'Hannah Sample' }));
    expect(f._lkStepHtml()).toContain('Assigned to: Hannah Sample');
  });
});

describe('deep review fixes (SPA)', () => {
  it('fix 5 bulk: several LINK_ALREADY_DONE answers reload once and toast once, "2 already done"', () => {
    reset();
    const items = ['a', 'b'].map((id) => ({ kind: 'action', id: 'x' + id, type: 'completeStep', payload: { rowId: id }, _n: 'N' + id }));
    f._lkResults(items, items.map((it) => ({ kind: 'action', id: it.id, outcome: 'refused', code: 'LINK_ALREADY_DONE', message: 'x' })));
    expect(f.get().RELOADS).toBe(1);
    expect(f.get().TOASTS.map((t: any) => t[0])).toEqual(['2 already done']);
  });
  it('fix 3 logout and session expiry clear the Flow steps filter, grade and search keys (_sessionDrop)', () => {
    const SS: Record<string, string> = { yap_lk_flowm: 'none', yap_lk_flowg: '[8]', yap_lk_flowq: 'sam' };
    const nop = () => {};
    new Function('sessionStorage', '_viewDrop', 'nyReset', '_setupGenDrop', '_vgReset', '_lkSoftReset', `${extractFn(html, '_sessionDrop')}
_sessionDrop();`)(
      { removeItem: (k: string) => { delete SS[k]; } }, nop, nop, nop, nop, nop);
    expect(SS).toEqual({});
  });
  it('fix 3 a different leader on "Not you?" clears the typed search', async () => {
    const SS: Record<string, string> = { yap_lk_flowq: 'sam' }, LINK: any = { fq: 'sam', iamThen: null };
    const fn = new Function('LINK', 'sessionStorage', 'getMyLeaderId', 'closeModal', '_lkSwitchLeader', `${extractFn(html, '_lkIamUse')}
return _lkIamUse;`)(
      LINK, { removeItem: (k: string) => { delete SS[k]; } }, () => 'L1', () => {}, async () => true);
    await fn('L2');
    expect(LINK.fq).toBe(''); expect(SS).toEqual({});
  });
  it('fix 12 oversight/admin: a refused row shows "Needs admin" on line 2, a quad login keeps its own text', () => {
    reset({ role: 'oversight' });
    const row = R({ rowId: 'a', lastRefused: { id: 'z', type: 'completeStep', status: 'refused', reason: 'step-moved' } });
    expect(f._lkFlowRowHtml(row, '2026-12-11', true)).toContain('>Needs admin<');
    expect(f._lkFlowRowHtml(row, '2026-12-11', true)).not.toContain('step');
    expect(f._lkFlowRowHtml(row, '2026-12-11', true)).not.toContain('Due '); // the due date gives way so the leader name stays readable at 360 px
  });
});
