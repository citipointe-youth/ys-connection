// L4 T3 (HC-X3, HC-?3, DS-Q5, IP-Q7): one grade pick shared by Home and Students.
import { describe, expect, it, vi } from 'vitest';
import { loadFns } from './helpers/extract-fn';

const FNS = ['_vgActive', '_vgLeader', '_vgGrades', '_vgSnap', '_vgSet', '_vgMine', '_vgSave', '_vgBar', '_quadOf', '_seesAll',
  '_gsServer', '_gsAll', '_gsScope', '_chipGrades', '_leaderQuad', '_gsKey', '_gsNorm', '_gsLocal', '_gsGrades', '_gsSet', '_gsMineGrades', '_gsMine', '_gsTap', '_gsBar'];

function mk(opts: { user: any; me?: string | null; leaders?: any[]; preview?: boolean; store?: Record<string, string>; g6?: boolean; students?: any[] | null; trends?: any }) {
  const env = { store: { ...(opts.store ?? {}) } as Record<string, string>, patches: [] as any[], repaints: 0,
    user: opts.user, me: opts.me ?? null, leaders: opts.leaders ?? [], preview: !!opts.preview, g6: !!opts.g6, cache: { '/students': opts.students ?? null, '/trends': opts.trends ?? null } as any };
  (globalThis as any).__l4env = env;
  const f = loadFns(FNS, `
    var __E = globalThis.__l4env; var S = { page: 'students', user: __E.user };
    var _previewStash = __E.preview ? { token: 't' } : null;
    var localStorage = { getItem: (k) => (k in __E.store ? __E.store[k] : null), setItem: (k, v) => { __E.store[k] = String(v); } };
    var API = { patch: async (p, b) => { __E.patches.push([p, b]); return {}; }, get: () => Promise.resolve([]) };
    var Cache = { getStale: (k) => (k === '/leaders' ? __E.leaders : __E.cache[k] ?? null) };
    function getMyLeaderId() { return __E.me; }
    function _vgRepaint() { __E.repaints++; }
    function quadGrades(q) { return /79$/.test(q) ? (__E.g6 ? [6, 7, 8, 9] : [7, 8, 9]) : [10, 11, 12]; }
    function _gradeList() { return __E.g6 ? [6, 7, 8, 9, 10, 11, 12] : [7, 8, 9, 10, 11, 12]; }
    function _gradeWord() { return 'Grade'; }
    function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    function toastErr() {}
    var _vgLocal = {}, _vgTimer = null; var _vgBusy = {}; var _gsMem = {};
  `.replace(/__env/g, '__E'), FNS);
  return { f, env };
}

const pressed = (h: string) => [...h.matchAll(/aria-pressed="true"[^>]*>([^<]+)</g)].map((m) => m[1]);

describe('L4 T3 shared grade pick', () => {
  it('home and students share', () => {
    const { f } = mk({ user: { id: 'a1', role: 'admin' } });
    f._gsTap(11, 'home');
    expect(f._gsGrades()).toEqual([11]);
    expect(pressed(f._gsBar('students'))).toEqual(['11']);
  });
  it('students and home both multi (tap toggles)', () => {
    const { f } = mk({ user: { id: 'a1', role: 'admin' } });
    f._gsTap(10, 'students'); f._gsTap(12, 'students');
    expect(f._gsGrades()).toEqual([10, 12]);
    f._gsTap(8, 'home');
    expect(f._gsGrades()).toEqual([8, 10, 12]);
    f._gsTap(10, 'home');
    expect(f._gsGrades()).toEqual([8, 12]);
    f._gsSet(null);
    expect(f._gsGrades()).toBeNull();
    expect(pressed(f._gsBar('home'))).toEqual(['All']);
  });
  it('quad oversight scope (L1-SPA S4)', () => {
    expect(mk({ user: { id: 'o1', role: 'oversight', quad: 'g79' } }).f._gsScope()).toEqual([7, 8, 9]);
    const qoBar = mk({ user: { id: 'o1', role: 'oversight', quad: 'g79' } }).f._gsBar('students'); // review-L4 #9: no grade 10-12 chip
    expect(qoBar).toMatch(/>\s*9\s*</);
    for (const g of [10, 11, 12]) expect(qoBar).not.toMatch(new RegExp(`>\\s*${g}\\s*<`));
    expect(mk({ user: { id: 'o1', role: 'oversight', quad: null } }).f._gsScope()).toEqual([7, 8, 9, 10, 11, 12]);
    expect(mk({ user: { id: 'o1', role: 'oversight', quad: null } }).f._gsBar('students')).toMatch(/>\s*12\s*</); // control: the all-quad bar has it
    expect(mk({ user: { id: 'l1', role: 'leader' } }).f._gsScope()).toEqual([]);
    expect(mk({ user: { id: 'l1', role: 'leader' } }).f._gsBar('home')).toBe('');
  });
  it('preview never saves', async () => {
    const { f, env } = mk({ user: { id: 'a1', role: 'admin' }, preview: true });
    f._gsSet([10]);
    expect(env.store).toEqual({});
    expect(f._gsGrades()).toEqual([10]);
    const q = mk({ user: { id: 'q1', role: 'quad', quad: 'b1012' }, me: 'L1', leaders: [{ id: 'L1', grades: [11] }], preview: true });
    vi.useFakeTimers();
    q.f._gsSet([10]);
    vi.advanceTimersByTime(2000);
    vi.useRealTimers();
    expect(q.env.patches).toEqual([]);
    expect(q.env.store).toEqual({});
  });
  it('quad with I am uses the server pick; I am change still resets to My grades', async () => {
    const { f, env } = mk({ user: { id: 'q1', role: 'quad', quad: 'b1012' }, me: 'L1', leaders: [{ id: 'L1', grades: [11] }] });
    expect(f._gsGrades()).toEqual([11]); // My grades by default
    vi.useFakeTimers();
    f._gsSet([10]);
    vi.advanceTimersByTime(700);
    vi.useRealTimers();
    await Promise.resolve();
    expect(env.patches).toEqual([['/leaders/L1/view-grades', { grades: [10] }]]);
    expect(env.store).toEqual({});
    f._vgSnap();
    await Promise.resolve();
    expect(env.patches.at(-1)).toEqual(['/leaders/L1/view-grades', { grades: null }]);
  });
  it('quad without I am uses the device pick (no disabled chips)', () => {
    const { f, env } = mk({ user: { id: 'q1', role: 'quad', quad: 'b1012' } });
    expect(f._gsBar('students')).not.toContain('disabled');
    f._gsSet([12]);
    expect(env.store['yap_grades.q1']).toBe('[12]');
    expect(f._vgGrades()).toEqual([12]); // Connect, Prayers and Birthdays filter by the same pick
  });
  it('out-of-scope saved grade ignored', () => {
    const { f } = mk({ user: { id: 'q1', role: 'quad', quad: 'b1012' }, store: { 'yap_grades.q1': '[7]' } });
    expect(f._gsGrades()).toBeNull();
  });
  it('My grades shows only when the I am leader has grades', () => {
    expect(mk({ user: { id: 'a1', role: 'admin' } }).f._gsBar('students')).not.toContain('My grades');
    const { f } = mk({ user: { id: 'a1', role: 'admin' }, me: 'L1', leaders: [{ id: 'L1', grades: [8, 9] }] });
    expect(f._gsBar('students')).toContain('My grades');
    f._gsMine();
    expect(f._gsGrades()).toEqual([8, 9]);
  });
});

describe('2 Jan 2027: the Grade 6 button hides while no Grade 6 student came this term or last', () => {
  const s = (grade: number, o: any = {}) => ({ id: 's' + grade, grade, svcAttended: 0, prevSvcAttended: 0, grpAttended: 0, prevGrpAttended: 0, ...o });
  const quad = { id: 'q1', role: 'quad', quad: 'g79' };
  const has6 = (o: any) => />6</.test(mk({ user: quad, g6: true, ...o }).f._gsBar('students'));
  it('from the loaded students; any service or lifegroup this term or last counts', () => {
    expect(has6({ students: [s(6), s(7, { svcAttended: 3 })] })).toBe(false);
    for (const k of ['svcAttended', 'prevSvcAttended', 'grpAttended', 'prevGrpAttended']) expect(has6({ students: [s(6, { [k]: 1 })] }), k).toBe(true);
  });
  it('a Student leader has only the trends; nothing loaded yet shows the button', () => {
    expect(has6({ trends: { byGrade: [{ grade: 6, uniqueAttenders: 0, prevUniqueAttenders: 0 }] } })).toBe(false);
    expect(has6({ trends: { byGrade: [{ grade: 6, uniqueAttenders: 0, prevUniqueAttenders: 2 }] } })).toBe(true);
    expect(has6({})).toBe(true);
    // a Student leader's /students is only their own, so it never hides a Grade 6 that comes
    const sl = mk({ user: { id: 'l9', role: 'leader', quad: 'g79' }, g6: true, students: [s(7, { svcAttended: 3 })], trends: { byGrade: [{ grade: 6, uniqueAttenders: 2 }] } });
    expect(sl.f._chipGrades([6, 7, 8, 9])).toContain(6);
  });
  it('a saved Grade 6 pick never traps the leader: it reads as All', () => {
    const { f } = mk({ user: quad, g6: true, students: [s(6)], store: { 'yap_grades.q1': '[6]' } });
    expect(f._gsGrades()).toBeNull();
    expect(pressed(f._gsBar('home'))).toEqual(['All']);
  });
  it('All is saved with Grade 6 in it, so they are not left out once one comes', async () => {
    vi.useFakeTimers();
    const { f, env } = mk({ user: quad, me: 'l1', g6: true, students: [s(6)], leaders: [{ id: 'l1', grades: [7], viewGrades: [7] }] });
    f._gsSet([7, 8, 9]);
    await vi.advanceTimersByTimeAsync(700);
    expect(env.patches[0][1]).toEqual({ grades: [6, 7, 8, 9] });
    vi.useRealTimers();
  });
});
