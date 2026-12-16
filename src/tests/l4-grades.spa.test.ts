// L4 T3 (HC-X3, HC-?3, DS-Q5, IP-Q7): one grade pick shared by Home and Students.
import { describe, expect, it, vi } from 'vitest';
import { loadFns } from './helpers/extract-fn';

const FNS = ['_vgActive', '_vgLeader', '_vgGrades', '_vgSnap', '_vgSet', '_vgMine', '_vgSave', '_vgBar', '_quadOf', '_seesAll',
  '_gsServer', '_gsScope', '_leaderQuad', '_gsKey', '_gsNorm', '_gsLocal', '_gsGrades', '_gsSet', '_gsMineGrades', '_gsMine', '_gsTap', '_gsBar'];

function mk(opts: { user: any; me?: string | null; leaders?: any[]; preview?: boolean; store?: Record<string, string> }) {
  const env = { store: { ...(opts.store ?? {}) } as Record<string, string>, patches: [] as any[], repaints: 0,
    user: opts.user, me: opts.me ?? null, leaders: opts.leaders ?? [], preview: !!opts.preview };
  (globalThis as any).__l4env = env;
  const f = loadFns(FNS, `
    var __E = globalThis.__l4env; var S = { page: 'students', user: __E.user };
    var _previewStash = __E.preview ? { token: 't' } : null;
    var localStorage = { getItem: (k) => (k in __E.store ? __E.store[k] : null), setItem: (k, v) => { __E.store[k] = String(v); } };
    var API = { patch: async (p, b) => { __E.patches.push([p, b]); return {}; }, get: () => Promise.resolve([]) };
    var Cache = { getStale: (k) => (k === '/leaders' ? __E.leaders : null) };
    function getMyLeaderId() { return __E.me; }
    function _vgRepaint() { __E.repaints++; }
    function quadGrades(q) { return /79$/.test(q) ? [7, 8, 9] : [10, 11, 12]; }
    function _gradeList() { return [7, 8, 9, 10, 11, 12]; }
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
