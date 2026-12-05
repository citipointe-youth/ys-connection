// L1-SPA (round 2026-12): the SPA half of roles, scope and notices. One describe per plan task.
import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml, extractFn } from './helpers/extract-fn';

const BANDS = 'function gradeBands(){ return { junior:[7,8,9], senior:[10,11,12] }; }';
const QO_G = { role: 'oversight', quad: 'g79' };
const QO_B = { role: 'oversight', quad: 'b79' };
const OV = { role: 'oversight', quad: null };
const ADMIN = { role: 'admin' };
const QUAD_B = { role: 'quad', quad: 'b79' };
const LEADER = { role: 'leader' };

describe('T1 role predicates', () => {
  const f = loadFns(['_isQO', '_seesAll', '_quadOf', '_canImport', '_leaderEditable', '_loginGender', 'quadGrades', 'quadGender', 'esc'], 'var S = { user: null }; ' + BANDS);
  it('_isQO', () => {
    expect(f._isQO(QO_G)).toBe(true);
    expect(f._isQO(OV)).toBe(false);
    expect(f._isQO({ role: 'quad', quad: 'g79' })).toBe(false);
  });
  it('_seesAll and _canImport', () => {
    const cases: [any, boolean][] = [[ADMIN, true], [OV, true], [QO_B, false], [QUAD_B, false], [LEADER, false]];
    for (const [u, want] of cases) { expect(f._seesAll(u)).toBe(want); expect(f._canImport(u)).toBe(want); }
  });
  it('_quadOf', () => {
    expect(f._quadOf(QUAD_B)).toBe('b79');
    expect(f._quadOf({ role: 'oversight', quad: 'g1012' })).toBe('g1012');
    expect(f._quadOf(OV)).toBe(null);
    expect(f._quadOf(ADMIN)).toBe(null);
  });
  it('_leaderEditable mirrors assertLeaderInQuadScope (IA-78, IA-96)', () => {
    expect(f._leaderEditable({ gender: 'female', grades: [8] }, QO_G)).toBe(true);
    expect(f._leaderEditable({ gender: 'female', grades: [11] }, QO_G)).toBe(false);
    expect(f._leaderEditable({ gender: 'male', grades: [8] }, QO_G)).toBe(false);
    expect(f._leaderEditable({ gender: null, grades: [] }, QO_G)).toBe(true);
    expect(f._leaderEditable({ gender: 'male', grades: [11] }, OV)).toBe(true);
  });
  it('_loginGender: quad oversight from its quad; no grade branch', () => {
    expect(f._loginGender(QO_G)).toBe('female');
    expect(f._loginGender(OV)).toBe(null);
    expect(f._loginGender({ role: 'grade', email: 'grade9g' })).toBe(null);
  });
  it('esc drops bidi controls only (BK-B6)', () => {
    expect(f.esc('Codeman‮redael Sample')).toBe('Codemanredael Sample');
    expect(f.esc('A‏b⁦c')).toBe('Abc');
    expect(f.esc('\u{1F468}‍\u{1F469}')).toContain('‍');
    expect(f.esc('a‌b')).toBe('a‌b');
    expect(f.esc('<b>')).toBe('&lt;b&gt;');
  });
});
