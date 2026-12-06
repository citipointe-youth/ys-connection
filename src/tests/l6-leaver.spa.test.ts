// L6 T14 (AD-X2, AD-Q3, AD-Q4): a leader leaving hands their students over and offers the shared password change.
import { describe, expect, it } from 'vitest';
import { loadFns } from './helpers/extract-fn';

const LEADERS = [
  { id: 'L1', fullName: 'Chris Dummyton', gender: 'male', grades: [10, 11], active: true },
  { id: 'L2', fullName: 'Robin Sample', gender: 'male', grades: [11], active: true },
  { id: 'L3', fullName: 'Sam Codeman', gender: 'female', grades: [11], active: true },
  { id: 'L4', fullName: 'Alex Sample', gender: 'male', grades: [7], active: true },
  { id: 'L5', fullName: 'Jo Dummyton', gender: 'male', grades: [10], active: false },
];
function mk(o: { allocs?: Record<string, string[]>; cohort?: string; ic?: boolean; role?: string; dup?: string } = {}) {
  const allocs = o.allocs ?? { s1: ['L1'], s2: ['L1'], s3: ['L2'] };
  return loadFns(['confirmDelLeader', 'doDelLeader', '_leaverQuad', 'gradeBands', 'quadLabel'], `
    var _aS = { leaders: ${JSON.stringify(LEADERS)}, allocs: ${JSON.stringify(allocs)} }; var _editLeader = null;
    var S = { user: { role: '${o.role ?? 'admin'}' }, settings: { ministryConfig: { structure: { genderPolicy: 'strict', gradeMin: 7, gradeMax: 12 }, roles: { enabled: {} }, modules: { idChecks: ${o.ic ?? true} } } } };
    function _structure() { return S.settings.ministryConfig.structure; } function _genderPolicy() { return 'strict'; }
    function _cohortModel() { return '${o.cohort ?? 'grades-quads'}'; }
    const QUAD_LABELS = { g79:'Junior Girls', b79:'Junior Guys', g1012:'Senior Girls', b1012:'Senior Guys' }; const SIMPLE_QUAD_LABELS = QUAD_LABELS;
    var esc = (s) => String(s); var __m = '', __calls = [], __undo = null, __pw = null;
    function modal(h) { __m = h; } function closeModal() {} function renderConnect() {} var __toasts = []; function toast(t) { __toasts.push(t); } function toastErr(t) { __calls.push(['ERR', t]); }
    var Cache = { del() {} }; function showUndoToast(_m, fn) { __undo = fn; } function showQuadPasswords(ids) { __pw = ids; }
    var API = { get: async (p) => (${JSON.stringify(LEADERS[0])}), del: async (p) => { __calls.push(['DEL', p]); },
      post: async (p, b) => { if (b && b.studentId === '${o.dup ?? ''}') { const e = new Error('already'); e.status = 409; throw e; } __calls.push(['POST', p, b]); return p === '/leaders' ? { id: 'L1b' } : {}; } };
    function __st() { return { m: __m, calls: __calls, undo: __undo, pw: __pw, toasts: __toasts }; }`, ['confirmDelLeader', 'doDelLeader', '__st']);
}

describe('L6 leader leaving', () => {
  it('the sheet: same-gender, overlapping-grade active leaders; Leave unconnected selected', () => {
    const f = mk();
    f.confirmDelLeader('L1');
    const h = f.__st().m;
    expect(h).toContain('Chris Dummyton has left');
    expect(h).toContain('Their 2 students');
    expect(h).toMatch(/<option value="" selected>Leave unconnected<\/option>/);
    expect(h).toContain('Give to Robin Sample');
    for (const x of ['Sam Codeman', 'Alex Sample', 'Jo Dummyton']) expect(h).not.toContain(x);
    expect(h).toContain('Change the Senior Guys password');
    expect(h).toContain('Everyone on Senior Guys is signed out and needs the new one.');
    expect(h).toContain('ID-check history is kept under Archived leaders.');
    expect(h).toContain('>Remove Chris</button>');
  });
  it('no students: no select; Oversight and leaders: no password tick; ID Checks off: no history line', () => {
    const f = mk({ allocs: {}, cohort: 'none', ic: false });
    f.confirmDelLeader('L1');
    const h = f.__st().m;
    expect(h).not.toContain('students');
    expect(h).not.toContain('password');
    expect(h).not.toContain('ID-check history');
  });
  it('a quad login gets no password tick (it cannot list or change shared passwords)', () => {
    const f = mk({ role: 'quad' });
    f.confirmDelLeader('L1');
    expect(f.__st().m).not.toContain('lv-pw');
  });
  it('Remove with Give to Robin moves the students after the DELETE; Undo puts them back', async () => {
    const f = mk();
    await f.doDelLeader('L1', 'L2', false);
    const st = f.__st();
    expect(st.calls).toEqual([['DEL', '/leaders/L1'], ['POST', '/connections', { studentId: 's1', leaderId: 'L2' }], ['POST', '/connections', { studentId: 's2', leaderId: 'L2' }]]);
    expect(st.pw).toBeNull();
    st.calls.length = 0;
    await st.undo();
    expect(st.calls.map((c: any[]) => c.slice(0, 2).join(' '))).toEqual(['POST /leaders', 'DEL /connections/s1/L2', 'DEL /connections/s2/L2', 'POST /connections', 'POST /connections']);
    expect(st.calls[3][2]).toEqual({ studentId: 's1', leaderId: 'L1b' });
  });
  it('a student already with the new leader (409) counts as handed over, and Undo leaves that connection', async () => {
    const f = mk({ dup: 's2' });
    await f.doDelLeader('L1', 'L2', false);
    const st = f.__st();
    expect(st.toasts.some((t: string) => /could not be handed over/.test(t))).toBe(false);
    st.calls.length = 0;
    await st.undo();
    expect(st.calls.map((c: any[]) => c.slice(0, 2).join(' '))).not.toContain('DEL /connections/s2/L2');
  });
  it('step 7 AD-X2: on Undo a 409 (still connected) counts as reconnected', async () => {
    const f = mk({ dup: 's2' });
    await f.doDelLeader('L1', null, false);
    await f.__st().undo();
    expect(f.__st().toasts.some((t: string) => /could not be reconnected/.test(t))).toBe(false);
  });
  it('changePw opens the passwords sheet with only that login', async () => {
    const f = mk();
    await f.doDelLeader('L1', null, true);
    expect(f.__st().pw).toEqual(['b1012']);
    expect(f.__st().calls).toEqual([['DEL', '/leaders/L1']]);
  });
});
